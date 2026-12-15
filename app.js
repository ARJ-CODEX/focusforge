/* FocusForge — polished Pomodoro timer and task tracker.
   Vanilla JavaScript, local-first data, no tracking. */
"use strict";

const Core = window.FocusForgeCore;
const storage = Core.createSafeStorage(window.localStorage);
const KEYS = Core.STORAGE_KEYS;
const PHASE_LABELS = { focus: "Ready to focus", short: "Short break", long: "Long break" };

let settings = { ...Core.DEFAULT_SETTINGS };
let timerState = Core.freshTimerState("focus", settings);
let timerId = null;
let renderFrame = null;
let lastRenderedSecond = null;
let lastProgress = null;
let audioCtx = null;
let serviceWorkerRegistration = null;
let tasks = [];
let selectedTaskId = null;
let stats = Core.sanitizeStats(null);
let lastFocusReturn = null;
let menuFocusReturn = null;
let suppressNextPopState = false;

const $ = (id) => document.getElementById(id);
const els = {
  time: $("time-display"), phase: $("phase-label"), progress: $("progress-fill"),
  timerCard: $("timer-card"), start: $("start-btn"), skip: $("skip-btn"), reset: $("reset-btn"),
  activeTask: $("active-task"), taskForm: $("task-form"), taskInput: $("task-input"),
  taskList: $("task-list"), taskCounter: $("task-counter"), taskEmpty: $("task-empty"),
  themeToggle: $("theme-toggle"), themeIcon: $("theme-icon"),
  statSessions: $("stat-sessions"), statMinutes: $("stat-minutes"), statStreak: $("stat-streak"),
  settingsModal: $("settings-modal"), menu: $("app-menu"), menuButton: $("menu-btn"),
  live: $("live-region"),
};

function announce(message) {
  if (!els.live) return;
  els.live.textContent = "";
  window.requestAnimationFrame(() => { els.live.textContent = message; });
}
function persistTimer() {
  timerState.remainingMs = Core.remainingMsAt(timerState);
  storage.setJSON(KEYS.timer, timerState);
}
function persistTasks() {
  storage.setJSON(KEYS.tasks, tasks);
  storage.setJSON(KEYS.selectedTask, selectedTaskId);
}
function persistStats() { storage.setJSON(KEYS.stats, stats); }
function persistSettings() { storage.setJSON(KEYS.settings, settings); }

function loadState() {
  Core.migrateLegacyStorage(window.localStorage);
  settings = Core.sanitizeSettings(storage.getJSON(KEYS.settings, {}));
  tasks = Core.sanitizeTasks(storage.getJSON(KEYS.tasks, []));
  const selected = storage.getJSON(KEYS.selectedTask, null);
  selectedTaskId = tasks.some((t) => t.id === selected && !t.done) ? selected : (tasks.find((t) => !t.done)?.id ?? null);
  stats = Core.sanitizeStats(storage.getJSON(KEYS.stats, {}));
  const restored = Core.sanitizeTimerState(storage.getJSON(KEYS.timer, null), settings);
  timerState = restored || Core.freshTimerState("focus", settings);
  const advanced = Core.advanceExpiredTimer(timerState, settings, stats, Date.now());
  if (advanced.changed) {
    timerState = advanced.state;
    stats = advanced.stats;
    persistStats();
    window.setTimeout(() => announce("Your timer finished while you were away. FocusForge has caught up."), 0);
  }
  persistTimer();
}

function syncModeButtons() {
  document.body.dataset.mode = timerState.mode;
  document.querySelectorAll(".mode-btn").forEach((btn) => {
    const active = btn.dataset.mode === timerState.mode;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}
function stopInterval() {
  if (timerId !== null) window.clearInterval(timerId);
  timerId = null;
  if (renderFrame !== null) window.cancelAnimationFrame(renderFrame);
  renderFrame = null;
}
function scheduleRender() {
  if (renderFrame !== null) return;
  renderFrame = window.requestAnimationFrame(() => {
    renderFrame = null;
    render();
  });
}
function render() {
  const remainingMs = Core.remainingMsAt(timerState);
  const seconds = Math.ceil(remainingMs / 1000);
  if (seconds !== lastRenderedSecond) {
    lastRenderedSecond = seconds;
    els.time.textContent = Core.formatTime(seconds);
    document.title = `${Core.formatTime(seconds)} · ${timerState.mode === "focus" ? "FocusForge" : "Break — FocusForge"}`;
  }
  const totalMs = Math.max(1, timerState.sessionDurationSec * 1000);
  const progress = Math.min(1, Math.max(0, 1 - remainingMs / totalMs));
  if (lastProgress === null || Math.abs(progress - lastProgress) > 0.0005) {
    lastProgress = progress;
    // Transform-only progress keeps animation on the compositor.
    els.progress.style.transform = `scaleX(${progress})`;
  }
  els.start.textContent = timerState.running ? "Pause" : (remainingMs < totalMs && remainingMs > 0 ? "Resume" : "Start");
  els.timerCard.classList.toggle("running", timerState.running);
}
function renderStats() {
  stats = Core.sanitizeStats(stats);
  els.statSessions.textContent = String(stats.sessions);
  els.statMinutes.textContent = String(stats.focusMinutes);
  els.statStreak.textContent = String(stats.streak);
}
function setPhaseLabel() {
  els.phase.textContent = timerState.running
    ? (timerState.mode === "focus" ? "Focusing…" : "Recharging…")
    : PHASE_LABELS[timerState.mode];
}
function applyTimerState({ announceMessage = "" } = {}) {
  stopInterval();
  syncModeButtons();
  setPhaseLabel();
  lastRenderedSecond = null;
  lastProgress = null;
  if (timerState.running) {
    timerId = window.setInterval(tick, 250);
  }
  persistTimer();
  render();
  renderStats();
  if (announceMessage) announce(announceMessage);
}
function setMode(mode, announceMessage = "") {
  timerState = Core.freshTimerState(mode, settings);
  applyTimerState({ announceMessage });
}
function unlockAudio() {
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    audioCtx = audioCtx || new AudioCtor();
    if (audioCtx.state === "suspended") {
      const result = audioCtx.resume();
      if (result && typeof result.catch === "function") result.catch(() => {});
    }
  } catch { /* Audio is an enhancement, never a blocker. */ }
}
function requestNotifications() {
  try {
    if (!("Notification" in window) || Notification.permission !== "default") return;
    const result = Notification.requestPermission();
    if (result && typeof result.catch === "function") result.catch(() => {});
  } catch { /* Permission prompts must never block the timer. */ }
}
function startTimer() {
  if (timerState.running) return;
  unlockAudio();
  requestNotifications();
  const remainingMs = Core.remainingMsAt(timerState);
  if (remainingMs <= 0) timerState = Core.freshTimerState(timerState.mode, settings);
  timerState.running = true;
  timerState.endTime = Date.now() + Core.remainingMsAt(timerState);
  timerState.remainingMs = Core.remainingMsAt(timerState);
  applyTimerState({ announceMessage: timerState.mode === "focus" ? "Focus session started." : "Break started." });
}
function pauseTimer() {
  if (!timerState.running) return;
  // Recompute from the deadline first: pausing must not grant extra time.
  timerState.remainingMs = Core.remainingMsAt(timerState);
  timerState.running = false;
  timerState.endTime = null;
  applyTimerState({ announceMessage: "Timer paused." });
}
function tick() {
  if (!timerState.running) return;
  if (timerState.endTime && timerState.endTime <= Date.now()) {
    completeExpiredTimer();
    return;
  }
  scheduleRender();
}
function completeExpiredTimer() {
  const beforeMode = timerState.mode;
  const advanced = Core.advanceExpiredTimer(timerState, settings, stats, Date.now());
  if (!advanced.changed) { scheduleRender(); return; }
  timerState = advanced.state;
  stats = advanced.stats;
  // Record and transition first. Sound/notifications are best-effort only.
  persistStats();
  applyTimerState();
  const message = beforeMode === "focus" ? "Focus session complete. Time for a break." : "Break complete. Ready to focus.";
  announce(message);
  playChime();
  void notify(message);
}
function catchUpTimer() {
  if (timerState.running && timerState.endTime && timerState.endTime <= Date.now()) completeExpiredTimer();
  else scheduleRender();
}

function renderActiveTask() {
  const task = tasks.find((t) => t.id === selectedTaskId);
  const show = Boolean(task && !task.done);
  els.activeTask.hidden = !show;
  els.activeTask.textContent = show ? `Working on: ${task.text}` : "";
}
function addTask(text) {
  const clean = String(text || "").trim().slice(0, 120);
  if (!clean) return;
  const task = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    text: clean, done: false, createdAt: Date.now(),
  };
  tasks.unshift(task);
  if (!selectedTaskId) selectedTaskId = task.id;
  persistTasks(); renderTasks(); renderActiveTask();
}
function toggleTask(id) {
  const task = tasks.find((t) => t.id === id);
  if (!task) return;
  task.done = !task.done;
  if (task.done && selectedTaskId === id) selectedTaskId = tasks.find((t) => !t.done)?.id ?? null;
  persistTasks(); renderTasks(); renderActiveTask();
}
function deleteTask(id) {
  tasks = tasks.filter((t) => t.id !== id);
  if (selectedTaskId === id) selectedTaskId = tasks.find((t) => !t.done)?.id ?? null;
  persistTasks(); renderTasks(); renderActiveTask();
}
function selectTask(id) {
  const task = tasks.find((t) => t.id === id);
  if (!task || task.done) return;
  selectedTaskId = selectedTaskId === id ? null : id;
  persistTasks(); renderTasks(); renderActiveTask();
}
function renderTasks() {
  const fragment = document.createDocumentFragment();
  for (const task of tasks) {
    const li = document.createElement("li");
    li.className = `task-item${task.done ? " done" : ""}${task.id === selectedTaskId ? " selected" : ""}`;

    const check = document.createElement("button");
    check.type = "button";
    check.className = "task-check";
    check.textContent = "✓";
    check.setAttribute("aria-pressed", String(task.done));
    check.setAttribute("aria-label", `${task.done ? "Mark not done" : "Mark done"}: ${task.text}`);
    check.addEventListener("click", () => toggleTask(task.id));

    const select = document.createElement("button");
    select.type = "button";
    select.className = "task-select";
    select.disabled = task.done;
    select.setAttribute("aria-pressed", String(task.id === selectedTaskId));
    select.setAttribute("aria-label", task.done ? `Completed task: ${task.text}` : `Focus on task: ${task.text}`);
    const text = document.createElement("span");
    text.className = "task-text";
    text.textContent = task.text; // textContent keeps task text inert.
    select.appendChild(text);
    select.addEventListener("click", () => selectTask(task.id));

    const del = document.createElement("button");
    del.type = "button";
    del.className = "task-delete";
    del.textContent = "✕";
    del.setAttribute("aria-label", `Delete task: ${task.text}`);
    del.addEventListener("click", () => deleteTask(task.id));

    li.append(check, select, del);
    fragment.appendChild(li);
  }
  els.taskList.replaceChildren(fragment);
  const doneCount = tasks.filter((t) => t.done).length;
  els.taskCounter.textContent = `${doneCount}/${tasks.length} done`;
  els.taskEmpty.hidden = tasks.length > 0;
}

function preferredTheme() {
  const stored = storage.get(KEYS.theme);
  if (stored === "dark" || stored === "light") return stored;
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}
function applyTheme(theme, persist = false) {
  const safe = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = safe;
  els.themeIcon.textContent = safe === "dark" ? "☀️" : "🌙";
  els.themeToggle.setAttribute("aria-label", safe === "dark" ? "Switch to light theme" : "Switch to dark theme");
  if (persist) storage.set(KEYS.theme, safe);
}
function toggleTheme() {
  applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark", true);
}

function pushOverlayHistory(name) {
  try {
    if (!window.history.state || window.history.state.focusforgeOverlay !== name) {
      window.history.pushState({ focusforgeOverlay: name }, "", window.location.href);
    }
  } catch { /* History is progressive enhancement. */ }
}
function clearOverlayHistory(name) {
  try {
    if (window.history.state && window.history.state.focusforgeOverlay === name) {
      suppressNextPopState = true;
      window.history.back();
    }
  } catch { suppressNextPopState = false; }
}
function focusableIn(container) {
  return [...container.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter((el) => !el.hidden && el.offsetParent !== null);
}
function openMenu() {
  if (!els.menu.hidden) return;
  menuFocusReturn = document.activeElement;
  els.menu.hidden = false;
  els.menuButton.setAttribute("aria-expanded", "true");
  pushOverlayHistory("menu");
  window.requestAnimationFrame(() => $("menu-close")?.focus());
}
function closeMenu({ fromPopState = false, returnFocus = true } = {}) {
  if (els.menu.hidden) return;
  els.menu.hidden = true;
  els.menuButton.setAttribute("aria-expanded", "false");
  if (!fromPopState) clearOverlayHistory("menu");
  if (returnFocus && menuFocusReturn && document.contains(menuFocusReturn)) menuFocusReturn.focus();
}
function openSettings() {
  closeMenu({ returnFocus: false });
  lastFocusReturn = document.activeElement;
  $("set-focus").value = settings.focusMin;
  $("set-short").value = settings.shortMin;
  $("set-long").value = settings.longMin;
  $("set-cycle").value = settings.sessionsBeforeLong;
  $("set-autobreak").checked = settings.autoStartBreaks;
  $("set-autofocus").checked = settings.autoStartFocus;
  els.settingsModal.hidden = false;
  pushOverlayHistory("settings");
  window.requestAnimationFrame(() => $("settings-back")?.focus());
}
function closeSettings({ fromPopState = false } = {}) {
  if (els.settingsModal.hidden) return;
  els.settingsModal.hidden = true;
  if (!fromPopState) clearOverlayHistory("settings");
  if (lastFocusReturn && document.contains(lastFocusReturn)) lastFocusReturn.focus();
}
function saveSettings() {
  const previous = settings;
  settings = Core.sanitizeSettings({
    focusMin: $("set-focus").value,
    shortMin: $("set-short").value,
    longMin: $("set-long").value,
    sessionsBeforeLong: $("set-cycle").value,
    autoStartBreaks: $("set-autobreak").checked,
    autoStartFocus: $("set-autofocus").checked,
  });
  persistSettings();
  closeSettings();
  const remainingMs = Core.remainingMsAt(timerState);
  const untouched = !timerState.running && remainingMs >= timerState.sessionDurationSec * 1000;
  if (untouched) {
    timerState = Core.freshTimerState(timerState.mode, settings);
  }
  // Mid-session: sessionDurationSec/creditedFocusMin stay captured, so new
  // settings cannot distort progress or credited minutes for this session.
  void previous;
  applyTimerState({ announceMessage: "Settings saved." });
}

function playChime() {
  try {
    unlockAudio();
    if (!audioCtx) return;
    const ctx = audioCtx;
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = ctx.currentTime + i * 0.18;
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.2, start + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.5);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.55);
    });
  } catch { /* Best effort only. */ }
}
async function notify(body) {
  try {
    if (!("Notification" in window) || Notification.permission !== "granted") return false;
    const options = { body, icon: "icon.svg", badge: "icon.svg", tag: "focusforge-session" };
    // Persistent service-worker notifications are the portable mobile path;
    // the page constructor throws on some mobile browsers.
    if (serviceWorkerRegistration && typeof serviceWorkerRegistration.showNotification === "function") {
      await serviceWorkerRegistration.showNotification("FocusForge", options);
      return true;
    }
    if ("serviceWorker" in navigator) {
      const registration = await navigator.serviceWorker.ready;
      if (registration && typeof registration.showNotification === "function") {
        await registration.showNotification("FocusForge", options);
        return true;
      }
    }
    new Notification("FocusForge", options);
    return true;
  } catch {
    return false;
  }
}

function shareStats() {
  const w = 900, h = 500;
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const x = canvas.getContext("2d");
  if (!x) return;
  const font = (weight, size) => `${weight} ${size}px 'Segoe UI', system-ui, sans-serif`;
  const bg = x.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, "#16161B"); bg.addColorStop(0.55, "#0A0A0C"); bg.addColorStop(1, "#2A0508");
  x.fillStyle = bg; x.fillRect(0, 0, w, h);
  const glow = x.createRadialGradient(w / 2, h / 2, 60, w / 2, h / 2, 560);
  glow.addColorStop(0, "rgba(229,9,20,0.22)"); glow.addColorStop(1, "rgba(0,0,0,0)");
  x.fillStyle = glow; x.fillRect(0, 0, w, h);
  const frame = x.createLinearGradient(0, 0, w, h);
  frame.addColorStop(0, "#FFD75E"); frame.addColorStop(0.5, "#C9962C"); frame.addColorStop(1, "#FF1E3C");
  x.strokeStyle = frame; x.lineWidth = 4; x.strokeRect(24, 24, w - 48, h - 48);
  x.textAlign = "left"; x.font = font(800, 44); x.fillStyle = "#F5F5F7";
  x.fillText("⚡ Focus", 56, 96);
  x.fillStyle = "#E50914"; x.fillText("Forge", 56 + x.measureText("⚡ Focus").width, 96);
  x.fillStyle = "#C9962C"; x.font = font(700, 16);
  x.fillText("D A I L Y   D I S C I P L I N E   S T A T S", 56, 132);
  const items = [
    { v: stats.sessions, label: "SESSIONS TODAY", gold: false },
    { v: stats.focusMinutes, label: "FOCUS MINUTES", gold: false },
    { v: stats.streak, label: "DAY STREAK", gold: true },
  ];
  const bw = (w - 112) / 3;
  items.forEach((item, i) => {
    const cx = 56 + i * bw;
    if (item.gold) {
      const g = x.createLinearGradient(cx, 210, cx + 170, 210);
      g.addColorStop(0, "#FFD75E"); g.addColorStop(1, "#C9962C"); x.fillStyle = g;
    } else x.fillStyle = "#F5F5F7";
    x.font = font(800, 84); x.fillText(String(item.v), cx, 300);
    x.fillStyle = "#9A9AA8"; x.font = font(700, 15); x.fillText(item.label, cx, 340);
  });
  x.fillStyle = "#9A9AA8"; x.font = font(600, 16);
  x.fillText("arj-codex.github.io/focusforge", 56, h - 70);
  x.fillStyle = "#FFC93C"; x.font = font(700, 16);
  x.fillText("By A.R.J", 56, h - 44);
  const link = document.createElement("a");
  link.download = "focusforge-stats.png";
  link.href = canvas.toDataURL("image/png");
  link.click();
  announce("Stats card downloaded.");
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  if (!window.isSecureContext && window.location.hostname !== "localhost") return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").then((registration) => {
      serviceWorkerRegistration = registration;
    }).catch(() => { /* Offline support is progressive enhancement. */ });
  }, { once: true });
}

els.start.addEventListener("click", () => timerState.running ? pauseTimer() : startTimer());
els.skip.addEventListener("click", () => {
  const target = Core.skipTargetMode(timerState.mode, stats.sessions, settings.sessionsBeforeLong);
  setMode(target, target === "focus" ? "Skipped to focus." : "Skipped to break.");
});
els.reset.addEventListener("click", () => setMode(timerState.mode, "Timer reset."));
document.querySelectorAll(".mode-btn").forEach((btn) => {
  btn.addEventListener("click", () => setMode(btn.dataset.mode));
});
els.taskForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = els.taskInput.value.trim();
  if (!text) return;
  addTask(text);
  els.taskInput.value = "";
  els.taskInput.focus();
});
els.themeToggle.addEventListener("click", toggleTheme);
$("share-btn").addEventListener("click", shareStats);
$("settings-btn").addEventListener("click", openSettings);
$("settings-close").addEventListener("click", () => closeSettings());
$("settings-back").addEventListener("click", () => closeSettings());
$("settings-cancel").addEventListener("click", () => closeSettings());
$("settings-save").addEventListener("click", saveSettings);
els.settingsModal.addEventListener("click", (event) => {
  if (event.target === els.settingsModal) closeSettings();
});
els.menuButton.addEventListener("click", () => els.menu.hidden ? openMenu() : closeMenu());
$("menu-close").addEventListener("click", () => closeMenu());
$("menu-back").addEventListener("click", () => closeMenu());
els.menu.addEventListener("click", (event) => {
  const action = event.target.closest("[data-menu-action]");
  if (!action) return;
  const name = action.dataset.menuAction;
  if (name === "settings") openSettings();
  else if (name === "share") { closeMenu({ returnFocus: false }); shareStats(); }
  else if (name === "theme") { closeMenu({ returnFocus: false }); toggleTheme(); }
  else {
    closeMenu({ returnFocus: false });
    const target = document.getElementById(name);
    if (target) {
      target.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
      target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    }
  }
});
document.addEventListener("click", (event) => {
  if (!els.menu.hidden && !els.menu.contains(event.target) && !els.menuButton.contains(event.target)) closeMenu();
});
window.addEventListener("popstate", () => {
  if (suppressNextPopState) { suppressNextPopState = false; return; }
  if (!els.settingsModal.hidden) closeSettings({ fromPopState: true });
  else if (!els.menu.hidden) closeMenu({ fromPopState: true });
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") persistTimer();
  else catchUpTimer();
});
window.addEventListener("beforeunload", persistTimer);
window.addEventListener("pagehide", persistTimer);

document.addEventListener("keydown", (event) => {
  if (!els.settingsModal.hidden) {
    if (event.key === "Escape") { event.preventDefault(); closeSettings(); return; }
    if (event.key === "Tab") {
      const focusable = focusableIn(els.settingsModal);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    return;
  }
  if (!els.menu.hidden) {
    if (event.key === "Escape") { event.preventDefault(); closeMenu(); }
    return;
  }
  const target = event.target;
  const editable = Boolean(target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName || "")));
  const interactive = Boolean(target && target.closest && target.closest('button, a, [role="button"], [role="tab"], [tabindex]'));
  if (!Core.shouldHandleShortcut(event, { editable, interactive })) return;
  event.preventDefault();
  if (event.code === "Space") timerState.running ? pauseTimer() : startTimer();
  else if (event.key.toLowerCase() === "r") setMode(timerState.mode, "Timer reset.");
  else if (event.key.toLowerCase() === "s") els.skip.click();
});

function init() {
  loadState();
  applyTheme(preferredTheme(), false);
  applyTimerState();
  renderTasks();
  renderActiveTask();
  registerServiceWorker();
}
init();
