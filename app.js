/* FocusForge — polished Pomodoro timer and task tracker.
   Vanilla JavaScript, local-first data, no tracking. */
"use strict";

const Core = window.FocusForgeCore;
const storage = Core.createSafeStorage(window.localStorage);
const KEYS = Core.STORAGE_KEYS;
const PHASE_LABELS = { focus: "Ready to focus", short: "Short break", long: "Long break" };
const RING_CIRCUMFERENCE = 2 * Math.PI * 54;

let settings = { ...Core.DEFAULT_SETTINGS };
let timerState = Core.freshTimerState("focus", settings);
let timerId = null;
let renderFrame = null;
let lastRenderedSecond = null;
let lastProgress = null;
let lastStartLabel = null;
let lastRunningClass = null;
let enteredTaskId = null;
let audioCtx = null;
let serviceWorkerRegistration = null;
let tasks = [];
let selectedTaskId = null;
let stats = Core.sanitizeStats(null);
let lastFocusReturn = null;
let menuFocusReturn = null;
let suppressNextPopState = false;
let storageWarningShown = false;
let settingsSnapshot = null;
let confirmCallback = null;
let confirmFocusReturn = null;
let undoState = null;
let undoTimerId = null;
let undoRemainingMs = 0;
let undoDeadline = 0;
let undoSuspended = false;
let alertLimitAnnounced = false;
// Multi-tab identity and sync baseline. Every persisted timer state carries
// updatedAt + ownerId; a tab only overwrites storage it knows is current,
// and adopts newer state written by another tab instead of clobbering it
// when this (older) tab hides or closes.
const tabId = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
let timerSyncUpdatedAt = 0;
let lastPersistedTimerFingerprint = null;
const corruptLabels = [];
let entitlement = Core.sanitizeEntitlementState(null);

const $ = (id) => document.getElementById(id);
const els = {
  time: $("time-display"), phase: $("phase-label"), progress: $("progress-fill"),
  ring: $("ring-fill"), cycleDots: $("cycle-dots"), timerProgress: $("timer-progress"),
  timerCard: $("timer-card"), start: $("start-btn"), skip: $("skip-btn"), reset: $("reset-btn"),
  activeTask: $("active-task"), taskForm: $("task-form"), taskInput: $("task-input"),
  taskList: $("task-list"), taskCounter: $("task-counter"), taskEmpty: $("task-empty"),
  clearCompleted: $("clear-completed"),
  themeToggle: $("theme-toggle"), themeIcon: $("theme-icon"),
  statSessions: $("stat-sessions"), statMinutes: $("stat-minutes"), statStreak: $("stat-streak"),
  weekBars: $("week-bars"), weekTotal: $("week-total"),
  settingsModal: $("settings-modal"), menu: $("app-menu"), menuButton: $("menu-btn"),
  confirmModal: $("confirm-modal"), storageWarning: $("storage-warning"),
  undoToast: $("undo-toast"), undoText: $("undo-text"),
  live: $("live-region"), wakeStatus: $("wake-lock-status"),
  planBadge: $("plan-badge"), licenseForm: $("license-form"),
  licenseInput: $("license-key-input"), licenseStatus: $("license-status"),
  licenseReset: $("license-reset"), proSupport: $("pro-support-section"),
};
// Screen Wake Lock: held only while a phase runs, the page is visible, and
// the user left "Keep screen awake" on. Every failure path is a silent
// fallback (see Core.createWakeLockController); the timer never depends on it.
const wakeLock = Core.createWakeLockController({
  navigator: window.navigator,
  document,
  isWanted: () => settings.keepScreenAwake && timerState.running,
  onChange: (held) => { if (els.wakeStatus) els.wakeStatus.hidden = !held; },
});
function syncWakeLock() { void wakeLock.sync(); }

function announce(message) {
  if (!els.live) return;
  els.live.textContent = "";
  window.requestAnimationFrame(() => { els.live.textContent = message; });
}
function showStorageWarning(message) {
  if (els.storageWarning) {
    const text = $("storage-warning-text");
    if (text && message) text.textContent = message;
    els.storageWarning.hidden = false;
  }
  if (message) announce(message);
}
function noteStorageResult(ok) {
  if (ok || storageWarningShown) return ok;
  storageWarningShown = true;
  showStorageWarning("Storage is unavailable or full. Changes may not be saved on this device.");
  return ok;
}
function timerFingerprint(state) {
  // remainingMs is derived from endTime while running, and updatedAt /
  // ownerId change on every write; none of them signal a real change.
  const { remainingMs, updatedAt, ownerId, ...rest } = state;
  return JSON.stringify(state.running ? rest : { ...rest, remainingMs });
}
function readStoredTimer() {
  const raw = storage.get(KEYS.timer);
  if (raw === null) return null;
  try { return Core.sanitizeTimerState(JSON.parse(raw), settings); } catch { return null; }
}
function persistTimer({ guardStale = false, force = false } = {}) {
  if (guardStale) {
    // Hide/close path: if another tab wrote newer timer state since this
    // tab last synced, adopt it silently instead of overwriting it with
    // this tab's stale copy. If the key was cleared elsewhere, do not
    // resurrect it from a closing tab.
    const storedRaw = storage.get(KEYS.timer);
    if (storedRaw === null && timerSyncUpdatedAt > 0) return true;
    const stored = readStoredTimer();
    if (stored && stored.updatedAt > timerSyncUpdatedAt && stored.ownerId !== tabId) {
      timerState = stored;
      timerSyncUpdatedAt = stored.updatedAt;
      lastPersistedTimerFingerprint = timerFingerprint(stored);
      return true;
    }
  }
  timerState.remainingMs = Core.remainingMsAt(timerState);
  const fingerprint = timerFingerprint(timerState);
  if (!force && fingerprint === lastPersistedTimerFingerprint) return true;
  timerState.updatedAt = Math.max(Date.now(), timerSyncUpdatedAt + 1);
  timerState.ownerId = tabId;
  const ok = storage.setJSON(KEYS.timer, timerState);
  if (ok) {
    timerSyncUpdatedAt = timerState.updatedAt;
    lastPersistedTimerFingerprint = fingerprint;
  }
  return noteStorageResult(ok);
}
function persistTasks() {
  const a = storage.setJSON(KEYS.tasks, tasks);
  const b = storage.setJSON(KEYS.selectedTask, selectedTaskId);
  return noteStorageResult(a && b);
}
function persistStats() { return noteStorageResult(storage.setJSON(KEYS.stats, stats)); }
function persistSettings() { return noteStorageResult(storage.setJSON(KEYS.settings, settings)); }
function persistEntitlement() {
  // Persist only sanitized plan/status metadata. A license key is never stored.
  const { plan, status, verified, source, updatedAt } = entitlement;
  return noteStorageResult(storage.setJSON(KEYS.entitlement, { plan, status, verified, source, updatedAt }));
}
function licenseStatusMessage() {
  if (entitlement.plan === "pro" && entitlement.verified) return "Current plan: Pro. License verified.";
  if (entitlement.status === "format_valid_unverified") {
    return "Key format looks valid, but activation is not available in this build because A.R.J has not configured a license verifier yet. Current plan remains Free; no Pro entitlement was granted and nothing was charged.";
  }
  if (entitlement.status === "invalid_checksum") {
    return "That key has a checksum error. Check for typing mistakes. Current plan remains Free.";
  }
  if (entitlement.status === "invalid_format") {
    return "That key does not match the expected format: FF-PRO-XXXX-XXXX-XXXX-XXXX. Current plan remains Free.";
  }
  if (entitlement.status === "empty") return "Enter a license key first. Current plan remains Free.";
  return "Current plan: Free. No license is active.";
}
function renderProSupport() {
  entitlement = Core.sanitizeEntitlementState(entitlement);
  if (els.planBadge) els.planBadge.textContent = entitlement.plan === "pro" ? "Pro plan" : "Free plan";
  if (els.licenseStatus) {
    els.licenseStatus.textContent = licenseStatusMessage();
    els.licenseStatus.dataset.state = entitlement.status;
  }
  if (els.licenseReset) els.licenseReset.hidden = entitlement.status === "not_activated";
  if (els.licenseInput) {
    const invalid = ["empty", "invalid_format", "invalid_checksum"].includes(entitlement.status);
    els.licenseInput.setAttribute("aria-invalid", String(invalid));
  }
}

function readStoredJSON(key, fallback, label, isValidShape) {
  let corrupt = false;
  const value = storage.getJSON(key, fallback, () => { corrupt = true; });
  if (!corrupt && storage.get(key) !== null && typeof isValidShape === "function" && !isValidShape(value)) {
    corrupt = true; // Valid JSON, wrong shape: still not data we may silently drop.
  }
  if (corrupt) {
    // Preserve the raw value under a quarantine key before any fallback
    // write can overwrite the only copy, and tell the user plainly.
    Core.quarantineCorruptValue(window.localStorage, key);
    if (!corruptLabels.includes(label)) corruptLabels.push(label);
    return fallback;
  }
  return value;
}
const isPlainObjectValue = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function loadState() {
  Core.migrateLegacyStorage(window.localStorage);
  settings = Core.sanitizeSettings(readStoredJSON(KEYS.settings, {}, "settings", isPlainObjectValue));
  tasks = Core.sanitizeTasks(readStoredJSON(KEYS.tasks, [], "tasks", Array.isArray));
  const selected = readStoredJSON(KEYS.selectedTask, null, "selected task", (v) => typeof v === "string" || v === null);
  selectedTaskId = tasks.some((t) => t.id === selected && !t.done) ? selected : (tasks.find((t) => !t.done)?.id ?? null);
  stats = Core.sanitizeStats(readStoredJSON(KEYS.stats, {}, "statistics", isPlainObjectValue));
  entitlement = Core.sanitizeEntitlementState(readStoredJSON(KEYS.entitlement, null, "license check state", (v) => v === null || isPlainObjectValue(v)));
  const restored = Core.sanitizeTimerState(readStoredJSON(KEYS.timer, null, "timer", (v) => v === null || isPlainObjectValue(v)), settings);
  if (restored) {
    timerSyncUpdatedAt = restored.updatedAt || 0;
    lastPersistedTimerFingerprint = timerFingerprint(restored);
  }
  const storedTheme = storage.get(KEYS.theme);
  if (storedTheme !== null && storedTheme !== "dark" && storedTheme !== "light") {
    Core.quarantineCorruptValue(window.localStorage, KEYS.theme);
    if (!corruptLabels.includes("theme")) corruptLabels.push("theme");
  }
  timerState = restored || Core.freshTimerState("focus", settings);
  const advanced = Core.advanceExpiredTimer(timerState, settings, stats, Date.now());
  if (advanced.changed) {
    timerState = advanced.state;
    stats = advanced.stats;
    tasks = Core.creditCompletedTasks(tasks, advanced.completed);
    persistStats();
    persistTasks();
    window.setTimeout(() => announce("Your timer finished while you were away. FocusForge has caught up."), 0);
  }
  persistTimer();
  if (corruptLabels.length) {
    storageWarningShown = true;
    showStorageWarning(
      `Some saved FocusForge data (${corruptLabels.join(", ")}) could not be read and was preserved as a backup copy in this browser instead of being deleted. FocusForge started those parts fresh; export a backup from Settings once you have checked your data.`,
    );
  }
}

function syncModeButtons() {
  document.body.dataset.mode = timerState.mode;
  document.querySelectorAll(".mode-btn").forEach((btn) => {
    const active = btn.dataset.mode === timerState.mode;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}
const reducedMotionQuery = typeof window.matchMedia === "function"
  ? window.matchMedia("(prefers-reduced-motion: reduce)")
  : null;
function reducedMotion() { return Boolean(reducedMotionQuery && reducedMotionQuery.matches); }
function stopRenderLoop() {
  if (renderFrame !== null) window.cancelAnimationFrame(renderFrame);
  renderFrame = null;
}
function stopInterval() {
  if (timerId !== null) window.clearInterval(timerId);
  timerId = null;
  stopRenderLoop();
}
// Smooth timer rendering: while a phase runs and the page is visible, a
// requestAnimationFrame loop interpolates the progress bar and ring from the
// saved deadline. render() only writes to the DOM when the displayed second
// changes or progress moved enough to see, so long phases do not repaint at
// 60 fps. The 250 ms interval remains only as the expiry detector (it also
// covers hidden-tab throttling via the visibility catch-up). With reduced
// motion there is no loop at all: progress steps once per second instead.
let lastRenderAt = 0;
function renderLoop(timestamp) {
  renderFrame = null;
  if (!timerState.running || document.hidden || reducedMotion()) return;
  // At most ~20 progress writes per second: sub-pixel steps on the ring and
  // bar even for a 1-minute phase, without repainting at display rate for a
  // 25-minute phase. The displayed second still updates on time because
  // 50 ms granularity is far below one second.
  if (typeof timestamp !== "number" || timestamp - lastRenderAt >= 50) {
    lastRenderAt = typeof timestamp === "number" ? timestamp : 0;
    render();
  }
  // A synchronous rAF polyfill without a timestamp would recurse forever;
  // render that single frame and let the interval drive further updates.
  if (typeof timestamp === "number") {
    renderFrame = window.requestAnimationFrame(renderLoop);
  }
}
function startRenderLoop() {
  if (renderFrame !== null || !timerState.running || document.hidden || reducedMotion()) return;
  renderFrame = window.requestAnimationFrame(renderLoop);
}
function scheduleRender() {
  if (renderFrame !== null) return; // The render loop already covers this.
  renderFrame = window.requestAnimationFrame(() => {
    renderFrame = null;
    render();
  });
}
if (reducedMotionQuery && typeof reducedMotionQuery.addEventListener === "function") {
  reducedMotionQuery.addEventListener("change", () => {
    if (reducedMotion()) { stopRenderLoop(); scheduleRender(); }
    else startRenderLoop();
  });
}
function render() {
  const remainingMs = Core.remainingMsAt(timerState);
  const seconds = Math.ceil(remainingMs / 1000);
  const totalMs = Math.max(1, timerState.sessionDurationSec * 1000);
  const progress = Math.min(1, Math.max(0, 1 - remainingMs / totalMs));
  // Toggle the running class before writing progress: while running there is
  // no CSS transition (the rAF loop interpolates), while a reset/pause/mode
  // change eases to its final value exactly once.
  if (timerState.running !== lastRunningClass) {
    lastRunningClass = timerState.running;
    els.timerCard.classList.toggle("running", timerState.running);
  }
  const secondChanged = seconds !== lastRenderedSecond;
  if (secondChanged) {
    lastRenderedSecond = seconds;
    els.time.textContent = Core.formatTime(seconds);
    document.title = `${Core.formatTime(seconds)} · ${timerState.mode === "focus" ? "FocusForge" : "Break — FocusForge"}`;
    if (els.timerProgress) els.timerProgress.setAttribute("aria-valuenow", String(Math.round(progress * 100)));
  }
  // Ring and bar move together. 0.0005 of progress is a fraction of a pixel
  // on both (ring circumference 339 units, bar under 520 px), so writes
  // stay smooth without repainting the ring's stroke every frame of a long
  // phase. Reduced motion writes only on the second change.
  const progressMoved = lastProgress === null
    || (!reducedMotion() && Math.abs(progress - lastProgress) >= 0.0005);
  if (secondChanged || progressMoved) {
    lastProgress = progress;
    // Transform-only progress keeps animation on the compositor.
    els.progress.style.transform = `scaleX(${progress})`;
    if (els.ring) {
      els.ring.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - progress));
      els.ring.style.opacity = progress <= 0.001 ? "0" : "1";
    }
  }
  const startLabel = timerState.running ? "Pause" : (remainingMs < totalMs && remainingMs > 0 ? "Resume" : "Start");
  if (startLabel !== lastStartLabel) {
    lastStartLabel = startLabel;
    els.start.textContent = startLabel;
  }
}
function renderCycleDots() {
  if (!els.cycleDots) return;
  const total = settings.sessionsBeforeLong;
  const done = Math.min(total, stats.cycleSessions || 0);
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < total; i++) {
    const dot = document.createElement("span");
    dot.className = `cycle-dot${i < done ? " done" : ""}`;
    dot.setAttribute("aria-hidden", "true");
    fragment.appendChild(dot);
  }
  els.cycleDots.replaceChildren(fragment);
  els.cycleDots.setAttribute("aria-label", `Session cycle: ${done} of ${total} focus sessions before a long break`);
}
function renderStats() {
  stats = Core.sanitizeStats(stats);
  els.statSessions.textContent = String(stats.sessions);
  els.statMinutes.textContent = String(stats.focusMinutes);
  els.statStreak.textContent = String(stats.streak);
  renderCycleDots();
  renderWeek();
}
function renderWeek() {
  if (!els.weekBars) return;
  const days = Core.weeklyHistory(stats);
  const max = Math.max(1, ...days.map((d) => d.focusMinutes));
  const total = days.reduce((sum, d) => sum + d.focusMinutes, 0);
  if (els.weekTotal) els.weekTotal.textContent = `${total} focus minute${total === 1 ? "" : "s"}`;
  const fragment = document.createDocumentFragment();
  for (const day of days) {
    const col = document.createElement("div");
    col.className = "week-day";
    const bar = document.createElement("span");
    bar.className = "week-bar";
    bar.style.transform = `scaleY(${Math.max(0.04, day.focusMinutes / max)})`;
    const value = document.createElement("span");
    value.className = "week-value";
    value.textContent = String(day.focusMinutes);
    const label = document.createElement("span");
    label.className = "week-label";
    label.textContent = new Date(`${day.date}T12:00:00`).toLocaleDateString("en-US", { weekday: "narrow" });
    col.append(value, bar, label);
    fragment.appendChild(col);
  }
  els.weekBars.replaceChildren(fragment);
  els.weekBars.setAttribute("aria-label",
    `Focus minutes for the last seven days: ${days.map((d) => `${d.date} ${d.focusMinutes}`).join(", ")}`);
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
  lastStartLabel = null;
  if (timerState.running) {
    timerId = window.setInterval(tick, 250);
  }
  persistTimer();
  syncWakeLock();
  render();
  startRenderLoop();
  renderStats();
  if (announceMessage) announce(announceMessage);
}
function setMode(mode, announceMessage = "", taskId = null) {
  timerState = Core.freshTimerState(mode, settings, taskId);
  applyTimerState({ announceMessage });
}
function timerHasProgress() {
  const remainingMs = Core.remainingMsAt(timerState);
  return remainingMs > 0 && (timerState.started === true || remainingMs < timerState.sessionDurationSec * 1000);
}
function confirmDestructive(title, body, okLabel, action) {
  openConfirm({ title, body, okLabel, cancelLabel: "Keep current session", onConfirm: action });
}
function requestSetMode(mode, announceMessage = "") {
  catchUpTimer();
  if (mode === timerState.mode && !timerHasProgress() && !timerState.running) return;
  if (timerState.running || timerHasProgress()) {
    confirmDestructive(
      "Discard current phase?",
      `The current ${timerState.mode === "focus" ? "focus session" : "break"} has progress that will be lost. Completed sessions and statistics are not affected.`,
      "Discard and switch",
      () => setMode(mode, announceMessage),
    );
    return;
  }
  setMode(mode, announceMessage);
}
function unlockAudio() {
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return false;
    audioCtx = audioCtx || new AudioCtor();
    if (audioCtx.state === "suspended") {
      const result = audioCtx.resume();
      if (result && typeof result.catch === "function") result.catch(() => {});
    }
    return audioCtx.state === "running";
  } catch { return false; /* Audio is an enhancement, never a blocker. */ }
}
// Returns a plain-language alert limit when alerts cannot arrive, so the
// caller can state it once instead of pretending an alert will come. A web
// app cannot ring an alarm while the browser/device is fully closed.
function requestNotifications() {
  try {
    if (!settings.notificationsEnabled) return "";
    if (!("Notification" in window) || Notification.permission === "denied") {
      return "Notifications are unavailable or blocked in this browser, so FocusForge cannot alert you when a phase ends. The timer still records completion and catches up when you return.";
    }
    if (Notification.permission !== "default") return "";
    const result = Notification.requestPermission();
    if (result && typeof result.catch === "function") result.catch(() => {});
    return "";
  } catch { return ""; /* Permission prompts must never block the timer. */ }
}
function startTimer() {
  if (timerState.running) return;
  const soundReady = settings.soundEnabled ? unlockAudio() : true;
  const notificationLimit = requestNotifications();
  const alertLimit = notificationLimit
    || (settings.soundEnabled && !soundReady
      ? "Sound could not be unlocked in this browser, so the completion chime may not play. The timer still records completion and catches up when you return."
      : "");
  const remainingMs = Core.remainingMsAt(timerState);
  if (remainingMs <= 0) timerState = Core.freshTimerState(timerState.mode, settings);
  // Capture attribution when a focus phase first starts. Resuming after a
  // pause keeps the original task even if the selection changed meanwhile;
  // an auto-started phase already carries its task from the previous phase.
  if (timerState.mode === "focus" && !timerState.started) {
    timerState.taskId = selectedTaskId;
  }
  timerState.running = true;
  timerState.started = true;
  timerState.endTime = Date.now() + Core.remainingMsAt(timerState);
  timerState.remainingMs = Core.remainingMsAt(timerState);
  const startedMessage = timerState.mode === "focus" ? "Focus session started." : "Break started.";
  if (alertLimit && !alertLimitAnnounced) {
    alertLimitAnnounced = true;
    applyTimerState({ announceMessage: `${startedMessage} ${alertLimit}` });
  } else {
    applyTimerState({ announceMessage: startedMessage });
  }
}
function pauseTimer() {
  if (!timerState.running) return;
  // An expired phase must complete and be credited, never pause at 00:00.
  if (timerState.endTime && timerState.endTime <= Date.now()) { completeExpiredTimer(); return; }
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
  tasks = Core.creditCompletedTasks(tasks, advanced.completed);
  // Record and transition first. Sound/notifications are best-effort only.
  persistStats();
  persistTasks();
  applyTimerState();
  renderTasks();
  renderActiveTask();
  const message = advanced.truncated
    ? "FocusForge caught up after a long absence and paused at a fresh focus session."
    : beforeMode === "focus" ? "Focus session complete. Time for a break." : "Break complete. Ready to focus.";
  announce(message);
  playChime();
  void notify(message);
}
function catchUpTimer() {
  if (timerState.running && timerState.endTime && timerState.endTime <= Date.now()) completeExpiredTimer();
  else { startRenderLoop(); scheduleRender(); }
}

function renderActiveTask() {
  const task = tasks.find((t) => t.id === selectedTaskId);
  const show = Boolean(task && !task.done);
  els.activeTask.hidden = !show;
  const totals = task && task.focusMinutes > 0
    ? ` · ${task.focusMinutes} focus minute${task.focusMinutes === 1 ? "" : "s"} in ${task.focusSessions} session${task.focusSessions === 1 ? "" : "s"}`
    : "";
  els.activeTask.textContent = show ? `Working on: ${task.text}${totals}` : "";
  els.activeTask.title = show ? task.text : "";
}
function addTask(text) {
  const clean = Core.cleanText(String(text || ""), 120);
  if (!clean) return false;
  if (tasks.length >= Core.MAX_TASKS) {
    announce(`Task list is full at ${Core.MAX_TASKS} tasks. Complete or delete a task first.`);
    return false;
  }
  const task = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    text: clean, done: false, focusMinutes: 0, focusSessions: 0, createdAt: Date.now(),
  };
  tasks.unshift(task);
  if (!selectedTaskId) selectedTaskId = task.id;
  enteredTaskId = task.id;
  persistTasks(); renderTasks(); renderActiveTask();
  return true;
}
function toggleTask(id) {
  const task = tasks.find((t) => t.id === id);
  if (!task) return;
  task.done = !task.done;
  if (task.done && selectedTaskId === id) selectedTaskId = tasks.find((t) => !t.done)?.id ?? null;
  persistTasks(); renderTasks(); renderActiveTask();
}
function overlayOpen() {
  return Boolean(
    (els.settingsModal && !els.settingsModal.hidden)
    || (els.confirmModal && !els.confirmModal.hidden)
    || (typeof document.querySelector === "function" && document.querySelector(".arj-guide-backdrop")),
  );
}
function armUndoTimer() {
  if (undoTimerId !== null) window.clearTimeout(undoTimerId);
  undoTimerId = null;
  if (!undoState || undoSuspended) return;
  undoDeadline = Date.now() + undoRemainingMs;
  undoTimerId = window.setTimeout(hideUndo, undoRemainingMs);
}
function suspendUndo() {
  if (!undoState || undoSuspended) return;
  undoSuspended = true;
  undoRemainingMs = Math.max(1000, undoDeadline - Date.now());
  if (undoTimerId !== null) window.clearTimeout(undoTimerId);
  undoTimerId = null;
}
function resumeUndo() {
  if (!undoState || !undoSuspended || overlayOpen()) return;
  undoSuspended = false;
  armUndoTimer();
}
function showUndo(message, restore) {
  hideUndo();
  undoState = { restore };
  undoRemainingMs = 8000;
  undoSuspended = overlayOpen();
  els.undoText.textContent = message;
  els.undoToast.hidden = false;
  armUndoTimer();
}
function hideUndo() {
  if (undoTimerId !== null) window.clearTimeout(undoTimerId);
  undoTimerId = null;
  undoState = null;
  undoSuspended = false;
  undoRemainingMs = 0;
  if (els.undoToast) els.undoToast.hidden = true;
}
function deleteTask(id) {
  const index = tasks.findIndex((t) => t.id === id);
  if (index < 0) return;
  const [removed] = tasks.splice(index, 1);
  const previousSelected = selectedTaskId;
  if (selectedTaskId === id) selectedTaskId = tasks.find((t) => !t.done)?.id ?? null;
  persistTasks(); renderTasks(); renderActiveTask();
  showUndo("Task deleted.", () => {
    enteredTaskId = removed.id;
    tasks.splice(Math.min(index, tasks.length), 0, removed);
    selectedTaskId = previousSelected;
    persistTasks(); renderTasks(); renderActiveTask();
    announce("Task restored.");
  });
}
function clearCompletedTasks() {
  const removed = tasks.filter((t) => t.done);
  if (!removed.length) return;
  const previous = tasks;
  tasks = tasks.filter((t) => !t.done);
  persistTasks(); renderTasks(); renderActiveTask();
  showUndo(`${removed.length} completed task${removed.length === 1 ? "" : "s"} cleared.`, () => {
    tasks = previous;
    persistTasks(); renderTasks(); renderActiveTask();
    announce("Completed tasks restored.");
  });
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
    li.className = `task-item${task.done ? " done" : ""}${task.id === selectedTaskId ? " selected" : ""}${task.id === enteredTaskId ? " task-item-enter" : ""}`;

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
    if (task.focusMinutes > 0 || task.focusSessions > 0) {
      const badge = document.createElement("span");
      badge.className = "task-focus";
      badge.textContent = `${task.focusMinutes} min · ${task.focusSessions} session${task.focusSessions === 1 ? "" : "s"}`;
      select.appendChild(badge);
      select.setAttribute("aria-label",
        `${task.done ? "Completed task" : "Focus on task"}: ${task.text}. ${task.focusMinutes} focus minutes in ${task.focusSessions} sessions so far.`);
    }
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
  enteredTaskId = null; // Enter animation plays once, not on every re-render.
  els.taskList.replaceChildren(fragment);
  const doneCount = tasks.filter((t) => t.done).length;
  els.taskCounter.textContent = `${doneCount}/${tasks.length} done`;
  els.taskEmpty.hidden = tasks.length > 0;
  if (els.clearCompleted) els.clearCompleted.hidden = doneCount === 0;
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
  if (persist) noteStorageResult(storage.set(KEYS.theme, safe));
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
function trapTab(event, container) {
  const focusable = focusableIn(container);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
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
function readSettingsForm() {
  return {
    focusMin: $("set-focus").value,
    shortMin: $("set-short").value,
    longMin: $("set-long").value,
    sessionsBeforeLong: $("set-cycle").value,
    autoStartBreaks: $("set-autobreak").checked,
    autoStartFocus: $("set-autofocus").checked,
    soundEnabled: $("set-sound").checked,
    notificationsEnabled: $("set-notifications").checked,
    keepScreenAwake: $("set-wakelock").checked,
  };
}
function settingsFormDirty() {
  return settingsSnapshot !== null && JSON.stringify(readSettingsForm()) !== settingsSnapshot;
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
  $("set-sound").checked = settings.soundEnabled;
  $("set-notifications").checked = settings.notificationsEnabled;
  $("set-wakelock").checked = settings.keepScreenAwake;
  $("settings-error").hidden = true;
  $("data-error").hidden = true;
  settingsSnapshot = JSON.stringify(readSettingsForm());
  els.settingsModal.hidden = false;
  suspendUndo();
  pushOverlayHistory("settings");
  window.requestAnimationFrame(() => $("settings-back")?.focus());
}
function forceCloseSettings({ fromPopState = false } = {}) {
  if (els.settingsModal.hidden) return;
  els.settingsModal.hidden = true;
  window.setTimeout(resumeUndo, 0);
  settingsSnapshot = null;
  if (!fromPopState) clearOverlayHistory("settings");
  if (lastFocusReturn && document.contains(lastFocusReturn)) lastFocusReturn.focus();
}
function closeSettings({ fromPopState = false } = {}) {
  if (els.settingsModal.hidden) return;
  if (settingsFormDirty()) {
    openConfirm({
      title: "Discard settings changes?",
      body: "You changed settings but did not save them. Discard those changes, or keep editing?",
      okLabel: "Discard changes",
      cancelLabel: "Keep editing",
      onConfirm: () => forceCloseSettings({ fromPopState }),
    });
    return;
  }
  forceCloseSettings({ fromPopState });
}
function saveSettings() {
  const { settings: next, errors } = Core.validateSettingsInput(readSettingsForm());
  const errorEl = $("settings-error");
  if (!next) {
    errorEl.textContent = Object.values(errors)[0];
    errorEl.hidden = false;
    const firstField = { focusMin: "set-focus", shortMin: "set-short", longMin: "set-long", sessionsBeforeLong: "set-cycle" }[Object.keys(errors)[0]];
    if (firstField) $(firstField)?.focus();
    return;
  }
  errorEl.hidden = true;
  settings = next;
  stats = { ...stats, cycleSessions: Math.min(stats.cycleSessions || 0, settings.sessionsBeforeLong) };
  persistSettings();
  persistStats();
  settingsSnapshot = JSON.stringify(readSettingsForm());
  forceCloseSettings();
  const remainingMs = Core.remainingMsAt(timerState);
  const untouched = !timerState.running && !timerState.started && remainingMs >= timerState.sessionDurationSec * 1000;
  if (untouched) {
    timerState = Core.freshTimerState(timerState.mode, settings);
  }
  // Mid-session: sessionDurationSec/creditedFocusMin stay captured, so new
  // settings cannot distort progress or credited minutes for this session.
  applyTimerState({ announceMessage: "Settings saved." });
}

function openConfirm({ title, body, okLabel, cancelLabel, onConfirm }) {
  confirmCallback = onConfirm;
  confirmFocusReturn = document.activeElement;
  $("confirm-title").textContent = title;
  $("confirm-body").textContent = body;
  $("confirm-ok").textContent = okLabel;
  $("confirm-cancel").textContent = cancelLabel;
  els.confirmModal.hidden = false;
  suspendUndo();
  window.requestAnimationFrame(() => $("confirm-cancel")?.focus());
}
function closeConfirm(confirmed) {
  if (els.confirmModal.hidden) return;
  els.confirmModal.hidden = true;
  window.setTimeout(resumeUndo, 0);
  const callback = confirmCallback;
  confirmCallback = null;
  if (confirmed && callback) callback();
  else if (confirmFocusReturn && document.contains(confirmFocusReturn)) confirmFocusReturn.focus();
  confirmFocusReturn = null;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportData() {
  renderStats();
  const payload = Core.buildExport({
    settings, tasks, selectedTaskId, stats,
    theme: document.documentElement.dataset.theme,
  });
  downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }), "focusforge-backup.json");
  announce("FocusForge backup downloaded.");
}
function applyImportedData(imported) {
  settings = imported.settings;
  tasks = imported.tasks;
  selectedTaskId = imported.selectedTaskId ?? (tasks.find((t) => !t.done)?.id ?? null);
  stats = imported.stats;
  timerState = Core.freshTimerState("focus", settings);
  persistSettings(); persistTasks(); persistStats();
  applyTheme(imported.theme, true);
  applyTimerState();
  renderTasks(); renderActiveTask();
  announce("FocusForge data imported.");
}
async function importDataFile(file) {
  const errorEl = $("data-error");
  const fail = (message) => { errorEl.textContent = message; errorEl.hidden = false; };
  errorEl.hidden = true;
  if (!file) return;
  if (file.size > 1024 * 1024) { fail("Import file is larger than 1 MB and was not read."); return; }
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    fail("Import file is not valid JSON. Nothing was changed.");
    return;
  }
  const imported = Core.parseImport(parsed);
  if (!imported) { fail("Import file is not a FocusForge backup. Nothing was changed."); return; }
  openConfirm({
    title: "Replace current data?",
    body: `Importing replaces settings, ${tasks.length} current task(s), and statistics with the backup (${imported.tasks.length} task(s)). Export first if you need the current data.`,
    okLabel: "Replace data",
    cancelLabel: "Keep current data",
    onConfirm: () => { applyImportedData(imported); settingsSnapshot = null; forceCloseSettings(); },
  });
}
function clearAllData() {
  openConfirm({
    title: "Clear all FocusForge data?",
    body: "Settings, tasks, statistics, theme, timer state, and license check state stored in this browser will be removed. This cannot be undone.",
    okLabel: "Clear all data",
    cancelLabel: "Keep my data",
    onConfirm: () => {
      for (const key of Object.values(KEYS)) { storage.remove(key); storage.remove(`${key}.corrupt-backup`); }
      for (const key of Object.values(Core.LEGACY_KEYS)) storage.remove(key);
      timerSyncUpdatedAt = 0;
      lastPersistedTimerFingerprint = null;
      settings = { ...Core.DEFAULT_SETTINGS };
      tasks = [];
      selectedTaskId = null;
      stats = Core.sanitizeStats(null);
      entitlement = Core.sanitizeEntitlementState(null);
      if (els.licenseInput) els.licenseInput.value = "";
      timerState = Core.freshTimerState("focus", settings);
      hideUndo();
      applyTheme(preferredTheme(), false);
      settingsSnapshot = null;
      forceCloseSettings();
      applyTimerState({ announceMessage: "All FocusForge data cleared." });
      renderTasks(); renderActiveTask(); renderProSupport();
    },
  });
}

function playChime() {
  if (!settings.soundEnabled) return;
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
      osc.onended = () => { try { osc.disconnect(); gain.disconnect(); } catch { /* already released */ } };
      osc.start(start);
      osc.stop(start + 0.55);
    });
    if (typeof navigator.vibrate === "function") navigator.vibrate([120, 60, 120]);
  } catch { /* Best effort only. */ }
}
async function notify(body) {
  try {
    if (!settings.notificationsEnabled) return false;
    if (!("Notification" in window) || Notification.permission !== "granted") return false;
    const options = { body, icon: "icon-192.png", badge: "icon-192.png", tag: "focusforge-session" };
    // Persistent service-worker notifications are the portable mobile path;
    // the page constructor throws on some mobile browsers.
    if (serviceWorkerRegistration && typeof serviceWorkerRegistration.showNotification === "function") {
      await serviceWorkerRegistration.showNotification("FocusForge", options);
      return true;
    }
    if ("serviceWorker" in navigator) {
      // serviceWorker.ready never settles when registration failed; bound it.
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((resolve) => window.setTimeout(() => resolve(null), 2000)),
      ]);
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
  renderStats();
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
  x.fillText("D A I L Y   F O C U S   S T A T S", 56, 132);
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
    const text = String(item.v);
    x.font = font(800, text.length > 4 ? 56 : 84);
    x.fillText(text, cx, 300, bw - 16);
    x.fillStyle = "#9A9AA8"; x.font = font(700, 15); x.fillText(item.label, cx, 340);
  });
  x.fillStyle = "#9A9AA8"; x.font = font(600, 16);
  x.fillText("arj-codex.github.io/focusforge", 56, h - 70);
  x.fillStyle = "#FFC93C"; x.font = font(700, 16);
  x.fillText("By A.R.J", 56, h - 44);
  if (typeof canvas.toBlob === "function") {
    canvas.toBlob((blob) => {
      if (blob) downloadBlob(blob, "focusforge-stats.png");
      announce("Stats card downloaded.");
    }, "image/png");
  } else {
    const link = document.createElement("a");
    link.download = "focusforge-stats.png";
    link.href = canvas.toDataURL("image/png");
    document.body.appendChild(link);
    link.click();
    link.remove();
    announce("Stats card downloaded.");
  }
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  if (!window.isSecureContext && window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1") return;
  const register = () => {
    navigator.serviceWorker.register("sw.js").then((registration) => {
      serviceWorkerRegistration = registration;
    }).catch(() => { /* Offline support is progressive enhancement. */ });
  };
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}
function scrollToSection(target) {
  if (!target) return;
  target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
  // Closing an overlay calls history.back(); its popstate/scroll restoration
  // cancels an immediate smooth scroll, so scroll after it settles.
  window.setTimeout(() => {
    target.scrollIntoView({
      behavior: reducedMotion() ? "auto" : "smooth",
      block: "start",
    });
  }, 120);
}
function openGuide() {
  closeMenu({ returnFocus: false });
  suspendUndo(); // The toast must not expire unseen behind the guide.
  window.dispatchEvent(new window.CustomEvent("focusforge:open-guide"));
}
window.addEventListener("focusforge:guide-closed", () => window.setTimeout(resumeUndo, 0));

els.start.addEventListener("click", () => timerState.running ? pauseTimer() : startTimer());
els.skip.addEventListener("click", () => {
  catchUpTimer();
  const target = Core.skipTargetMode(timerState.mode, stats.cycleSessions, settings.sessionsBeforeLong);
  const applySkip = () => {
    // Snapshot for Undo: restoring resumes the skipped phase with the time
    // it had left at the skip moment, so undoing neither gains nor loses
    // session time, and cycle/statistics return to their pre-skip values.
    const snapshot = {
      state: { ...timerState, remainingMs: Core.remainingMsAt(timerState) },
      stats: JSON.parse(JSON.stringify(stats)),
    };
    if (timerState.mode === "long") {
      stats = { ...stats, cycleSessions: 0 };
      persistStats();
    }
    // Skipping to a break keeps attribution for an auto-started next focus;
    // skipping to focus captures the selected task at Start instead.
    setMode(target, target === "focus" ? "Skipped to focus." : "Skipped to break.",
      target === "focus" ? null : timerState.taskId);
    showUndo("Phase skipped.", () => {
      stats = Core.sanitizeStats(snapshot.stats);
      timerState = { ...snapshot.state };
      if (timerState.running) timerState.endTime = Date.now() + timerState.remainingMs;
      persistStats();
      applyTimerState({ announceMessage: "Skip undone. Previous phase restored." });
    });
  };
  if (timerState.running || timerHasProgress()) {
    confirmDestructive(
      "Skip this phase?",
      "Progress in the current phase will be discarded and no session will be credited for it.",
      "Skip phase",
      applySkip,
    );
  } else applySkip();
});
els.reset.addEventListener("click", () => requestSetMode(timerState.mode, "Timer reset."));
document.querySelectorAll(".mode-btn").forEach((btn) => {
  btn.addEventListener("click", () => requestSetMode(btn.dataset.mode));
});
els.taskForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = els.taskInput.value.trim();
  if (!text) return;
  if (addTask(text)) {
    els.taskInput.value = "";
    els.taskInput.focus();
  }
});
if (els.clearCompleted) els.clearCompleted.addEventListener("click", clearCompletedTasks);
$("undo-btn")?.addEventListener("click", () => {
  const restore = undoState?.restore;
  hideUndo();
  if (restore) restore();
});
$("undo-close")?.addEventListener("click", hideUndo);
$("storage-warning-close")?.addEventListener("click", () => { els.storageWarning.hidden = true; });
els.themeToggle.addEventListener("click", toggleTheme);
$("guide-btn")?.addEventListener("click", openGuide);
$("footer-guide")?.addEventListener("click", openGuide);
$("footer-pro-support")?.addEventListener("click", () => {
  scrollToSection(els.proSupport);
});
els.licenseForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  const result = Core.attemptLicenseActivation(els.licenseInput?.value || "");
  entitlement = result.entitlement;
  persistEntitlement();
  renderProSupport();
  announce(licenseStatusMessage());
  if (["empty", "invalid_format", "invalid_checksum"].includes(result.code)) els.licenseInput?.focus();
});
els.licenseReset?.addEventListener("click", () => {
  entitlement = Core.sanitizeEntitlementState(null);
  if (els.licenseInput) els.licenseInput.value = "";
  storage.remove(KEYS.entitlement);
  renderProSupport();
  announce("License check state cleared. Current plan: Free.");
  els.licenseInput?.focus();
});
$("brand-home")?.addEventListener("click", (event) => {
  event.preventDefault();
  window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
  els.timerCard.setAttribute("tabindex", "-1");
  els.timerCard.focus({ preventScroll: true });
});
$("settings-btn").addEventListener("click", openSettings);
$("settings-close").addEventListener("click", () => closeSettings());
$("settings-back").addEventListener("click", () => closeSettings());
$("settings-cancel").addEventListener("click", () => closeSettings());
$("settings-save").addEventListener("click", saveSettings);
$("export-btn")?.addEventListener("click", exportData);
$("import-btn")?.addEventListener("click", () => $("import-file")?.click());
$("import-file")?.addEventListener("change", (event) => {
  const file = event.target.files && event.target.files[0];
  event.target.value = "";
  void importDataFile(file);
});
$("clear-data-btn")?.addEventListener("click", clearAllData);
$("confirm-ok")?.addEventListener("click", () => closeConfirm(true));
$("confirm-cancel")?.addEventListener("click", () => closeConfirm(false));
$("confirm-close")?.addEventListener("click", () => closeConfirm(false));
$("confirm-back")?.addEventListener("click", () => closeConfirm(false));
els.confirmModal?.addEventListener("click", (event) => {
  if (event.target === els.confirmModal) closeConfirm(false);
});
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
  else if (name === "guide") openGuide();
  else if (name === "share") { closeMenu({ returnFocus: false }); shareStats(); }
  else if (name === "export") { closeMenu({ returnFocus: false }); exportData(); }
  else if (name === "theme") { closeMenu({ returnFocus: false }); toggleTheme(); }
  else {
    closeMenu({ returnFocus: false });
    scrollToSection(document.getElementById(name));
  }
});
document.addEventListener("click", (event) => {
  if (!els.menu.hidden && !els.menu.contains(event.target) && !els.menuButton.contains(event.target)) closeMenu();
});
window.addEventListener("popstate", () => {
  if (suppressNextPopState) { suppressNextPopState = false; return; }
  if (!els.confirmModal.hidden) closeConfirm(false);
  else if (!els.settingsModal.hidden) closeSettings({ fromPopState: true });
  else if (!els.menu.hidden) closeMenu({ fromPopState: true });
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    stopRenderLoop();
    persistTimer({ guardStale: true, force: true });
    // The browser releases the lock on hide anyway; release explicitly so
    // no sentinel or status indicator outlives the visible page.
    wakeLock.release();
  } else {
    catchUpTimer();
    syncWakeLock();
  }
});
window.addEventListener("focus", catchUpTimer);
window.addEventListener("pageshow", (event) => {
  // Back/forward-cache restores freeze timers; catch up and re-arm the tick.
  if (event.persisted) applyTimerState();
  catchUpTimer();
  startRenderLoop();
});
window.addEventListener("beforeunload", () => persistTimer({ guardStale: true, force: true }));
window.addEventListener("pagehide", () => {
  stopRenderLoop();
  persistTimer({ guardStale: true, force: true });
  wakeLock.release();
  hideUndo();
  if (audioCtx && audioCtx.state === "running") {
    const result = audioCtx.suspend();
    if (result && typeof result.catch === "function") result.catch(() => {});
  }
});

document.addEventListener("keydown", (event) => {
  if (!els.confirmModal.hidden) {
    if (event.key === "Escape") { event.preventDefault(); closeConfirm(false); return; }
    if (event.key === "Tab") trapTab(event, els.confirmModal);
    return;
  }
  if (!els.settingsModal.hidden) {
    if (event.key === "Escape") { event.preventDefault(); closeSettings(); return; }
    if (event.key === "Tab") trapTab(event, els.settingsModal);
    return;
  }
  if (!els.menu.hidden) {
    if (event.key === "Escape") { event.preventDefault(); closeMenu(); return; }
    if (event.key === "Tab") trapTab(event, els.menu);
    return;
  }
  const target = event.target;
  const editable = Boolean(target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName || "")));
  const interactive = Boolean(target && target.closest && target.closest('button, a, [role="button"], [role="tab"], [tabindex]'));
  if (!Core.shouldHandleShortcut(event, { editable, interactive })) return;
  event.preventDefault();
  if (event.code === "Space") timerState.running ? pauseTimer() : startTimer();
  else if (event.key.toLowerCase() === "r") requestSetMode(timerState.mode, "Timer reset.");
  else if (event.key.toLowerCase() === "s") els.skip.click();
  else if (event.key.toLowerCase() === "g") openGuide();
});

/*
 * Multi-tab sync: another tab's writes are adopted, never fought. Timer
 * state is adopted when newer; tasks/settings/stats/theme/entitlement are
 * re-read and re-rendered. Adopting never writes back (the fingerprint
 * guard in persistTimer suppresses echo writes), so tabs cannot ping-pong.
 */
window.addEventListener("storage", (event) => {
  if (!event || (event.key !== null && !Object.values(KEYS).includes(event.key))) return;
  if (event.key === KEYS.timer || event.key === null) {
    if (event.newValue === null) {
      // Cleared in another tab: mirror the reset without resurrecting data.
      timerState = Core.freshTimerState("focus", settings);
      timerSyncUpdatedAt = 0;
      lastPersistedTimerFingerprint = timerFingerprint(timerState);
      applyTimerState();
    } else {
      const stored = readStoredTimer();
      if (stored && stored.updatedAt >= timerSyncUpdatedAt
        && timerFingerprint(stored) !== timerFingerprint(timerState)) {
        timerState = stored;
        timerSyncUpdatedAt = stored.updatedAt;
        lastPersistedTimerFingerprint = timerFingerprint(stored);
        applyTimerState();
      }
    }
    if (event.key === KEYS.timer) return;
  }
  settings = Core.sanitizeSettings(storage.getJSON(KEYS.settings, settings));
  tasks = Core.sanitizeTasks(storage.getJSON(KEYS.tasks, tasks));
  const selected = storage.getJSON(KEYS.selectedTask, selectedTaskId);
  selectedTaskId = tasks.some((t) => t.id === selected && !t.done) ? selected : (tasks.find((t) => !t.done)?.id ?? null);
  stats = Core.sanitizeStats(storage.getJSON(KEYS.stats, stats));
  entitlement = Core.sanitizeEntitlementState(storage.getJSON(KEYS.entitlement, null));
  applyTheme(preferredTheme(), false);
  renderTasks();
  renderActiveTask();
  renderStats();
  renderProSupport();
  syncModeButtons();
  setPhaseLabel();
  scheduleRender();
});

function init() {
  loadState();
  applyTheme(preferredTheme(), false);
  applyTimerState();
  renderTasks();
  renderActiveTask();
  renderProSupport();
  registerServiceWorker();
}
init();
