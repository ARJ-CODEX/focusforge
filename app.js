/* FocusForge — polished Pomodoro timer and task tracker.
   Vanilla JavaScript, local-first data, no tracking. */
"use strict";

const Core = window.FocusForgeCore;
// Accessing localStorage itself can throw in blocked/opaque contexts; the
// app must still boot and warn honestly instead of dying on the getter.
let rawStorage = null;
try { rawStorage = window.localStorage; } catch { rawStorage = null; }
const storage = Core.createSafeStorage(rawStorage);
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
const unpreservedLabels = [];
// Keys whose corrupt original could not be quarantined (e.g. storage full).
// Writes to such a key are refused until quarantine succeeds, so the only
// copy is never silently overwritten.
const unpreservedCorruptKeys = new Set();
// Last raw value this tab knows storage held, per key. Comparing before
// every mutation lets a stale tab adopt another tab's writes (including
// deletions and clear-all, where the key is simply gone) instead of
// clobbering or resurrecting them.
const lastKnownRaw = {};
let settingsOpenedRaw = undefined;
let lastTickAt = 0;
let entitlement = Core.sanitizeEntitlementState(null);
let profiles = [];
let reportDays = 30;
let ambient = null;
let ambientGeneration = 0; // guards async start against stop/type-change/pagehide races
let tagFilter = "";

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
  goalFill: $("goal-fill"), goalPct: $("goal-pct"), goalSummary: $("goal-summary"), goalWrap: $("goal-ring-wrap"),
  reportSummary: $("report-summary"), profileList: $("profile-list"), profilesCount: $("profiles-count"),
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
function noteStorageResult(ok, message) {
  if (ok) { storageWarningShown = false; return true; }
  // Warn on every failure episode: a success or a dismissal re-arms the
  // warning, so a later failure is never hidden by an earlier one.
  if (!storageWarningShown) {
    storageWarningShown = true;
    showStorageWarning(message
      || "Storage is unavailable or full. Changes may not be saved on this device. Export a backup from Settings, then free browser storage.");
  }
  return false;
}
// Single write path: refuses to overwrite an unpreserved corrupt original,
// tracks the last known raw value for multi-tab adoption, and reports
// failure honestly to the caller.
function persistJSON(key, value) {
  if (unpreservedCorruptKeys.has(key)) {
    if (Core.quarantineCorruptValue(rawStorage, key)) unpreservedCorruptKeys.delete(key);
    else {
      return noteStorageResult(false,
        "Storage is full, so FocusForge could not preserve a corrupt saved value or save new changes over it. Export a backup, free browser storage, then try again.");
    }
  }
  const ok = storage.setJSON(key, value);
  // Record exactly what we wrote; re-reading could capture another tab's
  // interleaved write as "known" and hide it from adoption.
  if (ok) lastKnownRaw[key] = JSON.stringify(value);
  return noteStorageResult(ok);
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
  const ok = persistJSON(KEYS.timer, timerState);
  if (ok) {
    timerSyncUpdatedAt = timerState.updatedAt;
    lastPersistedTimerFingerprint = fingerprint;
  }
  return ok;
}
function persistTasks() {
  const a = persistJSON(KEYS.tasks, tasks);
  const b = persistJSON(KEYS.selectedTask, selectedTaskId);
  return a && b;
}
function persistStats() { return persistJSON(KEYS.stats, stats); }
function persistSettings() { return persistJSON(KEYS.settings, settings); }
function persistProfiles() { return persistJSON(KEYS.profiles, profiles); }
function persistEntitlement() {
  // Persist only sanitized plan/status metadata. A license key is never stored.
  const { plan, status, verified, source, updatedAt } = entitlement;
  return persistJSON(KEYS.entitlement, { plan, status, verified, source, updatedAt });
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
    // write can overwrite the only copy, and tell the user plainly. If
    // preservation itself fails (storage full), say so and refuse later
    // writes over the original until preservation succeeds.
    const preserved = Core.quarantineCorruptValue(rawStorage, key);
    if (!preserved) {
      unpreservedCorruptKeys.add(key);
      if (!unpreservedLabels.includes(label)) unpreservedLabels.push(label);
    }
    if (!corruptLabels.includes(label)) corruptLabels.push(label);
    return fallback;
  }
  return value;
}
const isPlainObjectValue = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function noteDroppedRecords(key, label) {
  // Individual invalid records were isolated; preserve the original raw
  // value before any later write can erase them, and warn like corruption.
  const preserved = Core.quarantineCorruptValue(rawStorage, key);
  if (!preserved) {
    unpreservedCorruptKeys.add(key);
    if (!unpreservedLabels.includes(label)) unpreservedLabels.push(label);
  }
  if (!corruptLabels.includes(label)) corruptLabels.push(label);
}
function loadState() {
  Core.migrateLegacyStorage(rawStorage);
  settings = Core.sanitizeSettings(readStoredJSON(KEYS.settings, {}, "settings", isPlainObjectValue));
  const rawTasks = readStoredJSON(KEYS.tasks, [], "tasks", Array.isArray);
  tasks = Core.sanitizeTasks(rawTasks);
  if (Array.isArray(rawTasks) && rawTasks.length > tasks.length && !corruptLabels.includes("tasks")) {
    noteDroppedRecords(KEYS.tasks, "some task records");
  }
  const selected = readStoredJSON(KEYS.selectedTask, null, "selected task", (v) => typeof v === "string" || v === null);
  // Stored null is an explicit deselection; only a missing/invalid id
  // falls back to the first undone task.
  selectedTaskId = tasks.some((t) => t.id === selected && !t.done) ? selected
    : (selected === null && storage.get(KEYS.selectedTask) !== null ? null
      : (tasks.find((t) => !t.done)?.id ?? null));
  const rawStats = readStoredJSON(KEYS.stats, {}, "statistics", isPlainObjectValue);
  stats = Core.sanitizeStats(rawStats);
  if (isPlainObjectValue(rawStats) && isPlainObjectValue(rawStats.history)
    && Object.entries(rawStats.history).some(([k, v]) => !Core.parseDateKey(k) || !isPlainObjectValue(v))
    && !corruptLabels.includes("statistics")) {
    noteDroppedRecords(KEYS.stats, "some history records");
  }
  entitlement = Core.sanitizeEntitlementState(readStoredJSON(KEYS.entitlement, null, "license check state", (v) => v === null || isPlainObjectValue(v)));
  profiles = Core.sanitizeProfiles(readStoredJSON(KEYS.profiles, [], "focus profiles", Array.isArray));
  const restored = Core.sanitizeTimerState(readStoredJSON(KEYS.timer, null, "timer", (v) => v === null || isPlainObjectValue(v)), settings);
  if (restored) {
    timerSyncUpdatedAt = restored.updatedAt || 0;
    lastPersistedTimerFingerprint = timerFingerprint(restored);
  }
  const storedTheme = storage.get(KEYS.theme);
  if (storedTheme !== null && storedTheme !== "dark" && storedTheme !== "light") {
    if (!Core.quarantineCorruptValue(rawStorage, KEYS.theme)) {
      unpreservedCorruptKeys.add(KEYS.theme);
      if (!unpreservedLabels.includes("theme")) unpreservedLabels.push("theme");
    }
    if (!corruptLabels.includes("theme")) corruptLabels.push("theme");
  }
  for (const key of Object.values(KEYS)) lastKnownRaw[key] = storage.get(key);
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
    const preservedLabels = corruptLabels.filter((l) => !unpreservedLabels.includes(l));
    const parts = [];
    if (preservedLabels.length) {
      parts.push(`Some saved FocusForge data (${preservedLabels.join(", ")}) could not be read and was preserved as a backup copy in this browser instead of being deleted.`);
    }
    if (unpreservedLabels.length) {
      parts.push(`Some saved FocusForge data (${unpreservedLabels.join(", ")}) could not be read, and storage is too full or blocked to preserve a backup copy, so FocusForge will not overwrite the original until storage is freed.`);
    }
    showStorageWarning(`${parts.join(" ")} FocusForge started those parts fresh; export a backup from Settings once you have checked your data.`);
  }
}

/*
 * Adopt another tab's writes before acting on possibly stale state.
 * A missing key means that data was deleted or cleared in the other tab:
 * adopt the empty/default state, never the stale in-memory copy (that is
 * what used to resurrect cleared tasks). Returns what changed so callers
 * can abort an action the user aimed at the old state.
 */
function adoptExternalState() {
  const changed = { timer: false, tasks: false, settings: false, stats: false, profiles: false, any: false };
  const parseExternal = (raw, fallback, isValidShape) => {
    if (raw === null) return { ok: true, value: fallback };
    try {
      const value = JSON.parse(raw);
      return isValidShape(value) ? { ok: true, value } : { ok: false, value: fallback };
    } catch { return { ok: false, value: fallback }; }
  };
  const noteExternalCorrupt = (key, label) => {
    if (!Core.quarantineCorruptValue(rawStorage, key)) unpreservedCorruptKeys.add(key);
    showStorageWarning(`Saved FocusForge data (${label}) changed in another tab but could not be read. It was preserved as a backup copy where possible and this tab kept its current ${label}.`);
    storageWarningShown = true;
  };
  // Timer first: settings adoption below must not re-derive its duration.
  const rawTimer = storage.get(KEYS.timer);
  if (rawTimer !== lastKnownRaw[KEYS.timer]) {
    lastKnownRaw[KEYS.timer] = rawTimer;
    if (rawTimer === null) {
      timerState = Core.freshTimerState("focus", settings);
      timerSyncUpdatedAt = 0;
      lastPersistedTimerFingerprint = timerFingerprint(timerState);
      changed.timer = true;
    } else {
      const stored = readStoredTimer();
      if (stored && timerFingerprint(stored) !== timerFingerprint(timerState)) {
        timerState = stored;
        timerSyncUpdatedAt = stored.updatedAt || 0;
        lastPersistedTimerFingerprint = timerFingerprint(stored);
        changed.timer = true;
      } else if (!stored) noteExternalCorrupt(KEYS.timer, "timer");
    }
  }
  const rawSettings = storage.get(KEYS.settings);
  if (rawSettings !== lastKnownRaw[KEYS.settings]) {
    lastKnownRaw[KEYS.settings] = rawSettings;
    const parsed = parseExternal(rawSettings, {}, isPlainObjectValue);
    if (parsed.ok) { settings = Core.sanitizeSettings(parsed.value); changed.settings = true; }
    else noteExternalCorrupt(KEYS.settings, "settings");
  }
  const rawTasks = storage.get(KEYS.tasks);
  const rawSelected = storage.get(KEYS.selectedTask);
  if (rawTasks !== lastKnownRaw[KEYS.tasks] || rawSelected !== lastKnownRaw[KEYS.selectedTask]) {
    lastKnownRaw[KEYS.tasks] = rawTasks;
    lastKnownRaw[KEYS.selectedTask] = rawSelected;
    const parsedTasks = parseExternal(rawTasks, [], Array.isArray);
    const parsedSelected = parseExternal(rawSelected, null, (v) => typeof v === "string" || v === null);
    if (parsedTasks.ok) {
      tasks = Core.sanitizeTasks(parsedTasks.value);
      const selected = parsedSelected.ok ? parsedSelected.value : null;
      selectedTaskId = tasks.some((t) => t.id === selected && !t.done) ? selected
        : (selected === null && rawSelected !== null ? null
          : (tasks.find((t) => !t.done)?.id ?? null));
      changed.tasks = true;
    } else noteExternalCorrupt(KEYS.tasks, "tasks");
  }
  const rawStats = storage.get(KEYS.stats);
  if (rawStats !== lastKnownRaw[KEYS.stats]) {
    lastKnownRaw[KEYS.stats] = rawStats;
    const parsed = parseExternal(rawStats, {}, isPlainObjectValue);
    if (parsed.ok) { stats = Core.sanitizeStats(parsed.value); changed.stats = true; }
    else noteExternalCorrupt(KEYS.stats, "statistics");
  }
  const rawEntitlement = storage.get(KEYS.entitlement);
  if (rawEntitlement !== lastKnownRaw[KEYS.entitlement]) {
    lastKnownRaw[KEYS.entitlement] = rawEntitlement;
    const parsed = parseExternal(rawEntitlement, null, (v) => v === null || isPlainObjectValue(v));
    if (parsed.ok) entitlement = Core.sanitizeEntitlementState(parsed.value);
  }
  const rawProfiles = storage.get(KEYS.profiles);
  if (rawProfiles !== lastKnownRaw[KEYS.profiles]) {
    lastKnownRaw[KEYS.profiles] = rawProfiles;
    const parsed = parseExternal(rawProfiles, [], Array.isArray);
    if (parsed.ok) { profiles = Core.sanitizeProfiles(parsed.value); changed.profiles = true; }
    else noteExternalCorrupt(KEYS.profiles, "focus profiles");
  }
  const rawTheme = storage.get(KEYS.theme);
  if (rawTheme !== lastKnownRaw[KEYS.theme]) {
    lastKnownRaw[KEYS.theme] = rawTheme;
    applyTheme(preferredTheme(), false);
  }
  if (changed.settings) syncWakeLock();
  changed.any = changed.timer || changed.tasks || changed.settings || changed.stats || changed.profiles;
  if (changed.any) {
    // An undo aimed at state another tab replaced must not resurrect it:
    // timer changes and a task list emptied elsewhere invalidate undo.
    if (changed.timer || (changed.tasks && tasks.length === 0)) hideUndo();
    if (changed.timer) applyTimerState();
    renderTasks();
    renderActiveTask();
    renderStats();
    renderProfiles();
    renderProSupport();
    syncModeButtons();
    setPhaseLabel();
    scheduleRender();
  }
  return changed;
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
  renderGoal();
  renderReport();
}
function renderGoal() {
  const goal = settings.dailyGoalMin || 0;
  const done = stats.focusMinutes;
  const pct = goal > 0 ? Math.min(100, Math.round((done / goal) * 100)) : 0;
  if (els.goalPct) els.goalPct.textContent = goal > 0 ? `${pct}%` : "—";
  if (els.goalFill) {
    const c = 2 * Math.PI * 34;
    els.goalFill.style.strokeDasharray = String(c);
    els.goalFill.style.strokeDashoffset = String(c * (1 - pct / 100));
  }
  if (els.goalSummary) {
    els.goalSummary.textContent = goal <= 0
      ? `Today: ${done} focus minutes in ${stats.sessions} session${stats.sessions === 1 ? "" : "s"}. Set a daily goal in Settings to track progress.`
      : done >= goal
        ? `Goal reached: ${done} of ${goal} focus minutes today in ${stats.sessions} sessions. End-of-day summary: streak ${stats.streak} day${stats.streak === 1 ? "" : "s"}.`
        : `${done} of ${goal} focus minutes today (${goal - done} to go) in ${stats.sessions} session${stats.sessions === 1 ? "" : "s"}.`;
  }
  if (els.goalWrap) els.goalWrap.setAttribute("aria-label", goal > 0 ? `Daily goal ${pct}% complete, ${done} of ${goal} minutes` : "Daily goal is off");
}
const WEEKDAY_NAMES = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
function renderReport() {
  if (!els.reportSummary) return;
  const r = Core.reportRange(stats, reportDays);
  const parts = [`Last ${r.days} days: ${r.focusMinutes} focus minutes in ${r.sessions} sessions across ${r.activeDays} active day${r.activeDays === 1 ? "" : "s"}`];
  if (r.activeDays) parts.push(`average ${r.averagePerActiveDay} minutes per active day`);
  if (r.bestDay) parts.push(`best day ${r.bestDay.date} (${r.bestDay.focusMinutes} minutes)`);
  if (r.bestWeekday >= 0) parts.push(`strongest weekday ${WEEKDAY_NAMES[r.bestWeekday]}`);
  parts.push(r.bestHour >= 0 ? `best focus hour ${String(r.bestHour).padStart(2,"0")}:00` : "best focus hour will appear after new sessions complete");
  els.reportSummary.textContent = parts.join(" · ") + ".";
  document.querySelectorAll(".report-range").forEach((btn) => {
    const active = Number(btn.dataset.days) === reportDays;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}
function renderProfiles() {
  if (!els.profileList) return;
  if (els.profilesCount) els.profilesCount.textContent = `${profiles.length}/${Core.MAX_PROFILES}`;
  const fragment = document.createDocumentFragment();
  for (const profile of profiles) {
    const li = document.createElement("li"); li.className = "profile-item";
    const label = document.createElement("span"); label.className = "profile-label";
    label.textContent = `${profile.name} · ${profile.settings.focusMin}/${profile.settings.shortMin}/${profile.settings.longMin} min`;
    const apply = document.createElement("button"); apply.type = "button";
    apply.className = "btn btn-ghost btn-small"; apply.textContent = "Apply";
    apply.setAttribute("aria-label", `Apply profile ${profile.name}`);
    apply.addEventListener("click", () => applyProfile(profile.id));
    const del = document.createElement("button"); del.type = "button";
    del.className = "btn btn-ghost btn-small"; del.textContent = "Delete";
    del.setAttribute("aria-label", `Delete profile ${profile.name}`);
    del.addEventListener("click", () => deleteProfile(profile.id));
    li.append(label, apply, del); fragment.appendChild(li);
  }
  els.profileList.replaceChildren(fragment);
}
function applyProfile(id) {
  adoptExternalState();
  const profile = profiles.find((p) => p.id === id);
  if (!profile) return;
  if (timerState.running || timerHasProgress()) {
    announce("Finish or reset the current phase before applying a profile, so its credited minutes stay exact.");
    return;
  }
  settings = Core.sanitizeSettings(profile.settings);
  const saved = persistSettings();
  timerState = Core.freshTimerState(timerState.mode, settings, timerState.taskId);
  applyTimerState({ announceMessage: saved ? `Profile ${profile.name} applied.` : `Profile ${profile.name} applied for this visit but could not be saved.` });
  renderStats();
}
function deleteProfile(id) {
  adoptExternalState();
  const profile = profiles.find((p) => p.id === id);
  if (!profile) return;
  profiles = profiles.filter((p) => p.id !== id);
  const saved = persistProfiles(); renderProfiles();
  announce(saved ? `Profile ${profile.name} deleted.` : "Profile deleted on screen but could not be saved.");
}
function saveProfile(name) {
  adoptExternalState();
  const clean = Core.cleanText(String(name || ""), 40);
  if (!clean) { announce("Give the profile a name first."); return false; }
  if (profiles.some((p) => p.name.toLowerCase() === clean.toLowerCase())) { announce("A profile with that name already exists."); return false; }
  if (profiles.length >= Core.MAX_PROFILES) { announce(`Profile list is full at ${Core.MAX_PROFILES}. Delete one first.`); return false; }
  profiles = Core.sanitizeProfiles([...profiles, {
    id: `profile-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: clean, settings: { ...settings },
  }]);
  const saved = persistProfiles(); renderProfiles();
  announce(saved ? `Profile ${clean} saved.` : "Profile saved on screen but could not be stored.");
  return true;
}
// Ambient sound: noise synthesised on-device (no downloads). Every node is
// stopped and disconnected on toggle-off, type change, or page hide, so no
// zombie audio graph survives.
function stopAmbient() {
  ambientGeneration++; // invalidate any in-flight startAmbient()
  if (!ambient) { const btn=$("ambient-toggle"); const status=$("ambient-status"); if(btn){btn.textContent="Play";btn.setAttribute("aria-pressed","false");} if(status)status.textContent="Off"; return; }
  const nodes = ambient; ambient = null;
  try { nodes.source.stop(); } catch { /* already stopped */ }
  try { nodes.lfo && nodes.lfo.stop(); } catch { /* already stopped */ }
  for (const node of [nodes.source, nodes.filter, nodes.gain, nodes.lfo, nodes.lfoGain]) {
    try { node && node.disconnect(); } catch { /* already disconnected */ }
  }
  const btn = $("ambient-toggle"); const status = $("ambient-status");
  if (btn) { btn.textContent = "Play"; btn.setAttribute("aria-pressed", "false"); }
  if (status) status.textContent = "Off";
}
async function startAmbient() {
  stopAmbient();
  const generation = ambientGeneration;
  if (!unlockAudio() || !audioCtx) { announce("Ambient sound is unavailable in this browser."); return; }
  try { if (audioCtx.state !== "running") await audioCtx.resume(); } catch { /* judged below */ }
  if (generation !== ambientGeneration) return; // stopped/superseded while resuming: stay off
  if (!audioCtx || audioCtx.state !== "running") { announce("Ambient sound could not start in this browser."); return; }
  const type = Core.AMBIENT_TYPES.includes($("ambient-type")?.value) ? $("ambient-type").value : "rain";
  const volume = Math.min(100, Math.max(0, Number($("ambient-volume")?.value) || 0)) / 100;
  const seconds = 2;
  const buffer = audioCtx.createBuffer(1, audioCtx.sampleRate * seconds, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    const white = Math.random() * 2 - 1;
    if (type === "brown") { last = (last + 0.02 * white) / 1.02; data[i] = last * 3.5; }
    else if (type === "pink") { last = 0.98 * last + 0.02 * white; data[i] = (last * 3 + white * 0.25); }
    else data[i] = white * 0.6;
  }
  const source = audioCtx.createBufferSource(); source.buffer = buffer; source.loop = true;
  const filter = audioCtx.createBiquadFilter(); filter.type = "lowpass";
  filter.frequency.value = type === "rain" ? 1400 : type === "brown" ? 420 : 900;
  const gain = audioCtx.createGain(); gain.gain.value = volume * 0.5;
  let lfo = null, lfoGain = null;
  if (type === "rain") {
    lfo = audioCtx.createOscillator(); lfo.frequency.value = 0.13;
    lfoGain = audioCtx.createGain(); lfoGain.gain.value = volume * 0.12;
    lfo.connect(lfoGain); lfoGain.connect(gain.gain); lfo.start();
  }
  source.connect(filter); filter.connect(gain); gain.connect(audioCtx.destination);
  source.start();
  ambient = { source, filter, gain, lfo, lfoGain, type };
  const btn = $("ambient-toggle"); const status = $("ambient-status");
  if (btn) { btn.textContent = "Stop"; btn.setAttribute("aria-pressed", "true"); }
  if (status) status.textContent = volume > 0 ? "Playing" : "Playing (muted)";
  announce(volume > 0 ? "Ambient sound playing." : "Ambient sound playing but muted; raise the volume to hear it.");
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
  lastTickAt = 0; // Clock-jump correction only within one running phase.
  stopInterval();
  syncModeButtons();
  setPhaseLabel();
  lastRenderedSecond = null;
  lastProgress = null;
  lastStartLabel = null;
  if (timerState.running) {
    timerId = window.setInterval(tick, 250);
  }
  const saved = persistTimer();
  syncWakeLock();
  render();
  startRenderLoop();
  renderStats();
  if (announceMessage) announce(announceMessage);
  return saved;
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
function phaseIdentity() {
  return `${timerState.mode}:${timerState.endTime}:${timerState.started}:${timerState.sessionDurationSec}`;
}
function requestSetMode(mode, announceMessage = "") {
  if (adoptExternalState().timer) { announce("Timer updated in another tab."); return; }
  catchUpTimer();
  if (mode === timerState.mode && !timerHasProgress() && !timerState.running) return;
  if (timerState.running || timerHasProgress()) {
    const identity = phaseIdentity();
    confirmDestructive(
      "Discard current phase?",
      `The current ${timerState.mode === "focus" ? "focus session" : "break"} has progress that will be lost. Completed sessions and statistics are not affected.`,
      "Discard and switch",
      () => {
        // The phase may have completed while the confirm was open; never
        // discard the new phase under a confirmation naming the old one.
        if (phaseIdentity() !== identity) { announce("The phase changed, so nothing was discarded."); return; }
        setMode(mode, announceMessage);
      },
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
      if (result && typeof result.then === "function") {
        result.then(() => {
          if (audioCtx && audioCtx.state !== "running" && settings.soundEnabled && !alertLimitAnnounced) {
            alertLimitAnnounced = true;
            announce("Sound could not be unlocked in this browser, so the completion chime may not play.");
          }
        }).catch(() => {});
      }
      return true; // Resume is in flight from a user gesture; judged async.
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
    if (result && typeof result.then === "function") {
      result.then((permission) => {
        if (permission === "denied" && !alertLimitAnnounced) {
          alertLimitAnnounced = true;
          announce("Notifications were blocked, so FocusForge cannot alert you when a phase ends. The timer still records completion and catches up when you return.");
        }
      }).catch(() => {});
    }
    return "";
  } catch { return ""; /* Permission prompts must never block the timer. */ }
}
function startTimer() {
  if (adoptExternalState().timer) { announce("Timer updated in another tab."); return; }
  if (timerState.running) return;
  const soundReady = settings.soundEnabled ? unlockAudio() : true;
  const notificationLimit = requestNotifications();
  const alertLimit = notificationLimit
    || (settings.soundEnabled && !soundReady
      ? "Sound could not be unlocked in this browser, so the completion chime may not play. The timer still records completion and catches up when you return."
      : "");
  const remainingMs = Core.remainingMsAt(timerState);
  if (remainingMs <= 0 && timerState.started) {
    // A started phase at 00:00 must complete and be credited, not reset.
    timerState.running = true;
    timerState.endTime = Date.now();
    completeExpiredTimer();
    return;
  }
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
  if (adoptExternalState().timer) { announce("Timer updated in another tab."); return; }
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
  const now = Date.now();
  // Live backward clock jump: shift the deadline by the same delta so the
  // phase keeps the remaining time it had, instead of gaining the jump.
  if (lastTickAt && now < lastTickAt - 1000 && timerState.endTime) {
    timerState.endTime += now - lastTickAt;
    timerState.remainingMs = Core.remainingMsAt(timerState, now);
    persistTimer();
  }
  lastTickAt = now;
  if (timerState.endTime && timerState.endTime <= now) {
    completeExpiredTimer();
    return;
  }
  scheduleRender();
}
function completeExpiredTimer() {
  const beforeMode = timerState.mode;
  const beforeEndTime = timerState.endTime;
  // Another tab may already have credited this expiry; adopt its result
  // instead of crediting the same session twice. If the adopted state is
  // still this same expired phase, credit it here exactly once.
  const external = adoptExternalState();
  if (external.timer && !(timerState.running && timerState.mode === beforeMode
    && timerState.endTime === beforeEndTime && timerState.endTime <= Date.now())) {
    return;
  }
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
  renderStats(); // Today/streak must roll over at midnight on return.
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
function addTask(text, tag = "", estimateSessions = 0) {
  adoptExternalState();
  const clean = Core.cleanText(String(text || ""), 120);
  if (!clean) return false;
  if (tasks.length >= Core.MAX_TASKS) {
    announce(`Task list is full at ${Core.MAX_TASKS} tasks. Complete or delete a task first.`);
    return false;
  }
  const task = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    text: clean, done: false, focusMinutes: 0, focusSessions: 0, createdAt: Date.now(),
    tag: Core.cleanText(String(tag || ""), 32), estimateSessions: Core.clampInt(estimateSessions, 0, 99, 0),
  };
  const wasEmpty = tasks.length === 0;
  tasks.unshift(task);
  if (wasEmpty && !selectedTaskId) selectedTaskId = task.id;
  enteredTaskId = task.id;
  const saved = persistTasks(); renderTasks(); renderActiveTask();
  if (!saved) announce("Task added on screen but could not be saved. It will be lost on reload unless storage is freed and you change it again.");
  return true;
}
function toggleTask(id) {
  adoptExternalState();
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
  adoptExternalState();
  const index = tasks.findIndex((t) => t.id === id);
  if (index < 0) return;
  const [removed] = tasks.splice(index, 1);
  const previousSelected = selectedTaskId;
  if (selectedTaskId === id) selectedTaskId = tasks.find((t) => !t.done)?.id ?? null;
  persistTasks(); renderTasks(); renderActiveTask();
  showUndo("Task deleted.", () => {
    // Merge into the current list: tasks added or removed in another tab
    // since the delete are kept, never replaced by a stale snapshot.
    adoptExternalState();
    if (tasks.some((t) => t.id === removed.id)) return;
    enteredTaskId = removed.id;
    tasks.splice(Math.min(index, tasks.length), 0, removed);
    if (previousSelected === removed.id && !selectedTaskId) selectedTaskId = removed.id;
    persistTasks(); renderTasks(); renderActiveTask();
    announce("Task restored.");
  });
}
function clearCompletedTasks() {
  adoptExternalState();
  const removed = tasks.map((t, index) => ({ t, index })).filter(({ t }) => t.done);
  if (!removed.length) return;
  tasks = tasks.filter((t) => !t.done);
  persistTasks(); renderTasks(); renderActiveTask();
  showUndo(`${removed.length} completed task${removed.length === 1 ? "" : "s"} cleared.`, () => {
    adoptExternalState();
    const present = new Set(tasks.map((t) => t.id));
    for (const { t, index } of removed) {
      if (!present.has(t.id)) tasks.splice(Math.min(index, tasks.length), 0, t);
    }
    persistTasks(); renderTasks(); renderActiveTask();
    announce("Completed tasks restored.");
  });
}
function selectTask(id) {
  adoptExternalState();
  const task = tasks.find((t) => t.id === id);
  if (!task || task.done) return;
  selectedTaskId = selectedTaskId === id ? null : id;
  persistTasks(); renderTasks(); renderActiveTask();
}
function renderTagTools() {
  const sel = $("tag-filter"); if (!sel) return;
  const tags = Core.listTags(tasks);
  if (tagFilter && !tags.some((t) => t.toLowerCase() === tagFilter.toLowerCase())) tagFilter = "";
  const current = tagFilter;
  const mkOpt = (label, value) => { const o = document.createElement("option"); o.textContent = label; o.value = value; return o; };
  sel.replaceChildren(mkOpt("All tags", ""), ...tags.map((t) => mkOpt(`#${t}`, t)));
  sel.value = current;
  const has = Boolean(tagFilter);
  for (const id of ["tag-rename","tag-rename-btn","tag-delete-btn"]) { const el = $(id); if (el) el.disabled = !has; }
}
function renderTasks() {
  const active = document.activeElement;
  const focusKey = active && active.dataset && active.dataset.taskId
    ? `${active.dataset.taskId}:${active.dataset.taskRole}` : null;
  renderTagTools();
  const visibleTasks = tagFilter ? tasks.filter((t) => t.tag.toLowerCase() === tagFilter.toLowerCase()) : tasks;
  const fragment = document.createDocumentFragment();
  for (const task of visibleTasks) {
    const li = document.createElement("li");
    li.className = `task-item${task.done ? " done" : ""}${task.id === selectedTaskId ? " selected" : ""}${task.id === enteredTaskId ? " task-item-enter" : ""}`;

    const check = document.createElement("button");
    check.type = "button";
    check.className = "task-check";
    check.textContent = "✓";
    check.setAttribute("aria-pressed", String(task.done));
    check.dataset.taskId = task.id; check.dataset.taskRole = "check";
    check.setAttribute("aria-label", `${task.done ? "Mark not done" : "Mark done"}: ${task.text}`);
    check.addEventListener("click", () => toggleTask(task.id));

    const select = document.createElement("button");
    select.type = "button";
    select.className = "task-select";
    select.disabled = task.done;
    select.dataset.taskId = task.id; select.dataset.taskRole = "select";
    select.setAttribute("aria-pressed", String(task.id === selectedTaskId));
    select.setAttribute("aria-label", task.done ? `Completed task: ${task.text}` : `Focus on task: ${task.text}`);
    const text = document.createElement("span");
    text.className = "task-text";
    text.textContent = task.text; // textContent keeps task text inert.
    select.appendChild(text);
    if (task.tag || task.estimateSessions > 0) {
      const meta = document.createElement("span");
      meta.className = "task-focus";
      meta.textContent = [task.tag ? `#${task.tag}` : "",
        task.estimateSessions > 0 ? `${task.focusSessions}/${task.estimateSessions} est. sessions` : ""].filter(Boolean).join(" · ");
      select.appendChild(meta);
    }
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
    del.dataset.taskId = task.id; del.dataset.taskRole = "delete";
    del.setAttribute("aria-label", `Delete task: ${task.text}`);
    del.addEventListener("click", () => deleteTask(task.id));

    li.append(check, select, del);
    fragment.appendChild(li);
  }
  enteredTaskId = null; // Enter animation plays once, not on every re-render.
  els.taskList.replaceChildren(fragment);
  if (focusKey) {
    const [fid, role] = focusKey.split(/:(check|select|delete)$/).filter(Boolean);
    const target = els.taskList.querySelector(`[data-task-id="${CSS.escape(fid)}"][data-task-role="${role}"]`)
      || els.taskList.querySelector(`[data-task-id="${CSS.escape(fid)}"]`);
    if (target && !target.disabled) target.focus({ preventScroll: true });
  }
  const doneCount = tasks.filter((t) => t.done).length;
  els.taskCounter.textContent = `${doneCount}/${tasks.length} done`;
  els.taskEmpty.hidden = visibleTasks.length > 0;
  els.taskEmpty.textContent = tasks.length && tagFilter ? `No tasks with tag #${tagFilter}.` : "No tasks yet. Add one above, or just press Start to focus without a task.";
  if (els.clearCompleted) els.clearCompleted.hidden = doneCount === 0;
}

function preferredTheme() {
  const stored = storage.get(KEYS.theme);
  if (stored === "dark" || stored === "light") return stored;
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}
function applyTheme(theme, persist = false) {
  const safe = theme === "light" ? "light" : "dark";
  let saved = true;
  document.documentElement.dataset.theme = safe;
  els.themeIcon.textContent = safe === "dark" ? "☀️" : "🌙";
  els.themeToggle.setAttribute("aria-label", safe === "dark" ? "Switch to light theme" : "Switch to dark theme");
  if (persist) {
    if (unpreservedCorruptKeys.has(KEYS.theme) && !Core.quarantineCorruptValue(rawStorage, KEYS.theme)) {
      saved = noteStorageResult(false);
    } else {
      unpreservedCorruptKeys.delete(KEYS.theme);
      const ok = storage.set(KEYS.theme, safe);
      if (ok) lastKnownRaw[KEYS.theme] = safe;
      saved = noteStorageResult(ok);
    }
  }
  return saved;
}
function toggleTheme() {
  applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark", true);
}

function pushOverlayHistory(name) {
  try {
    const current = window.history.state && window.history.state.focusforgeOverlay;
    if (current === name) return;
    if (current && typeof window.history.replaceState === "function") {
      // Overlay-to-overlay transition (menu -> settings/guide/confirm):
      // replace the single overlay entry instead of history.back() plus a
      // push, whose async traversal used to lose the new entry entirely
      // and make browser Back leave the app.
      window.history.replaceState({ focusforgeOverlay: name }, "", window.location.href);
    } else {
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
  if (!container.contains(document.activeElement)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return;
  }
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
}
function syncScrollLock() {
  document.body.classList.toggle("modal-open",
    overlayOpen() || !els.menu.hidden);
}
function openMenu() {
  if (!els.menu.hidden) return;
  menuFocusReturn = document.activeElement;
  els.menu.hidden = false;
  syncScrollLock();
  els.menuButton.setAttribute("aria-expanded", "true");
  pushOverlayHistory("menu");
  window.requestAnimationFrame(() => $("menu-close")?.focus());
}
function closeMenu({ fromPopState = false, returnFocus = true, keepHistory = false } = {}) {
  if (els.menu.hidden) return;
  els.menu.hidden = true;
  syncScrollLock();
  els.menuButton.setAttribute("aria-expanded", "false");
  if (!fromPopState && !keepHistory) clearOverlayHistory("menu");
  if (returnFocus && menuFocusReturn && document.contains(menuFocusReturn)) menuFocusReturn.focus();
}
function readSettingsForm() {
  return {
    focusMin: $("set-focus").value,
    shortMin: $("set-short").value,
    longMin: $("set-long").value,
    sessionsBeforeLong: $("set-cycle").value,
    dailyGoalMin: $("set-goal") ? $("set-goal").value : settings.dailyGoalMin,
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
function fillSettingsForm() {
  $("set-focus").value = settings.focusMin;
  $("set-short").value = settings.shortMin;
  $("set-long").value = settings.longMin;
  $("set-cycle").value = settings.sessionsBeforeLong;
  if ($("set-goal")) $("set-goal").value = settings.dailyGoalMin;
  $("set-autobreak").checked = settings.autoStartBreaks;
  $("set-autofocus").checked = settings.autoStartFocus;
  $("set-sound").checked = settings.soundEnabled;
  $("set-notifications").checked = settings.notificationsEnabled;
  $("set-wakelock").checked = settings.keepScreenAwake;
  settingsSnapshot = JSON.stringify(readSettingsForm());
  settingsOpenedRaw = lastKnownRaw[KEYS.settings];
}
function openSettings() {
  adoptExternalState();
  const fromMenu = !els.menu.hidden;
  closeMenu({ returnFocus: false, keepHistory: true });
  lastFocusReturn = fromMenu ? els.menuButton : document.activeElement;
  fillSettingsForm();
  $("settings-error").hidden = true;
  $("data-error").hidden = true;
  els.settingsModal.hidden = false;
  syncScrollLock();
  suspendUndo();
  pushOverlayHistory("settings");
  window.requestAnimationFrame(() => $("settings-back")?.focus());
}
function forceCloseSettings({ fromPopState = false } = {}) {
  if (els.settingsModal.hidden) return;
  els.settingsModal.hidden = true;
  syncScrollLock();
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
  const errorEl = $("settings-error");
  // Another tab saved settings while this form was open: never silently
  // overwrite theirs with values based on the old settings.
  const external = adoptExternalState();
  if (external.settings || lastKnownRaw[KEYS.settings] !== settingsOpenedRaw) {
    fillSettingsForm();
    errorEl.textContent = "Settings changed in another tab, so this form was refreshed with the newest values instead of overwriting them. Review and save again if needed.";
    errorEl.hidden = false;
    return;
  }
  const { settings: next, errors } = Core.validateSettingsInput(readSettingsForm());
  if (!next) {
    errorEl.textContent = Object.values(errors)[0];
    errorEl.hidden = false;
    const firstField = { focusMin: "set-focus", shortMin: "set-short", longMin: "set-long", sessionsBeforeLong: "set-cycle", dailyGoalMin: "set-goal" }[Object.keys(errors)[0]];
    if (firstField) $(firstField)?.focus();
    return;
  }
  errorEl.hidden = true;
  settings = next;
  stats = { ...stats, cycleSessions: Math.min(stats.cycleSessions || 0, settings.sessionsBeforeLong) };
  const savedSettings = persistSettings();
  const savedStats = persistStats();
  if (savedSettings) settingsOpenedRaw = lastKnownRaw[KEYS.settings];
  if (!savedSettings || !savedStats) {
    // Stay open and say so: closing with "Settings saved" would be a lie
    // when storage is blocked or full.
    errorEl.textContent = "Settings could not be saved because storage is unavailable or full. They apply for this visit only and will be lost on reload unless you free browser storage and save again.";
    errorEl.hidden = false;
    settingsSnapshot = JSON.stringify(readSettingsForm());
    return;
  }
  settingsSnapshot = JSON.stringify(readSettingsForm());
  settingsOpenedRaw = lastKnownRaw[KEYS.settings];
  forceCloseSettings();
  const remainingMs = Core.remainingMsAt(timerState);
  const untouched = !timerState.running && !timerState.started && remainingMs >= timerState.sessionDurationSec * 1000;
  if (untouched) {
    timerState = Core.freshTimerState(timerState.mode, settings, timerState.taskId);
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
  syncScrollLock();
  suspendUndo();
  // The confirm owns the overlay history entry (replacing an underlying
  // settings/menu entry, or pushing its own), so browser Back cancels the
  // confirm instead of leaving the app.
  pushOverlayHistory("confirm");
  window.requestAnimationFrame(() => $("confirm-cancel")?.focus());
}
function closeConfirm(confirmed, { fromPopState = false } = {}) {
  if (els.confirmModal.hidden) return;
  els.confirmModal.hidden = true;
  syncScrollLock();
  window.setTimeout(resumeUndo, 0);
  const callback = confirmCallback;
  confirmCallback = null;
  if (confirmed && callback) callback();
  else if (confirmFocusReturn && document.contains(confirmFocusReturn)) confirmFocusReturn.focus();
  confirmFocusReturn = null;
  // Settle history after the callback, which may have closed the
  // underlying overlay: hand the entry back to a still-open overlay,
  // restore its entry after a Back press, or consume the confirm entry.
  const underlying = !els.settingsModal.hidden ? "settings" : (!els.menu.hidden ? "menu" : null);
  if (fromPopState) {
    if (underlying) pushOverlayHistory(underlying);
  } else if (window.history.state && window.history.state.focusforgeOverlay === "confirm") {
    if (underlying) pushOverlayHistory(underlying);
    else clearOverlayHistory("confirm");
  }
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
  adoptExternalState();
  renderStats();
  if (!els.settingsModal.hidden && settingsFormDirty()) {
    announce("Exporting saved settings; unsaved Settings edits are not included.");
  }
  const payload = Core.buildExport({
    settings, tasks, selectedTaskId, stats, profiles,
    theme: document.documentElement.dataset.theme,
  });
  downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }), "focusforge-backup.json");
  announce("FocusForge backup downloaded.");
}
function applyImportedData(imported) {
  hideUndo(); // Undo must never resurrect pre-import data over the backup.
  settings = imported.settings;
  tasks = imported.tasks;
  selectedTaskId = imported.selectedTaskId;
  stats = imported.stats;
  if (imported.profiles !== null) profiles = Core.sanitizeProfiles(imported.profiles); // old backups have no profiles: keep current
  timerState = Core.freshTimerState("focus", settings);
  const saved = [persistSettings(), persistTasks(), persistStats(), persistProfiles()];
  saved.push(applyTheme(imported.theme, true));
  saved.push(applyTimerState());
  renderTasks(); renderActiveTask(); renderProfiles(); renderStats();
  announce(saved.every(Boolean)
    ? "FocusForge data imported."
    : "FocusForge data imported on screen but could not be fully saved. It may be lost on reload unless storage is freed and you import again.");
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
    body: `Importing replaces settings, ${tasks.length} current task(s), statistics, and theme with the backup (${imported.tasks.length} task(s)), and discards the current timer phase. ${imported.profiles === null ? `This older backup contains no focus profiles, so your ${profiles.length} current profile(s) will be kept.` : `Your ${profiles.length} current focus profile(s) will be replaced by ${imported.profiles.length} profile(s) from the backup.`} Export first if you need the current data.`,
    okLabel: "Replace data",
    cancelLabel: "Keep current data",
    onConfirm: () => { applyImportedData(imported); settingsSnapshot = null; forceCloseSettings(); },
  });
}
function clearAllData() {
  openConfirm({
    title: "Clear all FocusForge data?",
    body: `Settings, tasks, statistics, theme, timer state, license check state, and ${profiles.length} saved focus profile(s)${profiles.length ? ` (${profiles.map((p) => p.name).join(", ")})` : ""} stored in this browser will be removed. This cannot be undone.`,
    okLabel: "Clear all data",
    cancelLabel: "Keep my data",
    onConfirm: () => {
      let removedAll = true;
      for (const key of Object.values(KEYS)) {
        removedAll = storage.remove(key) && removedAll;
        for (const suffix of [".corrupt-backup", ".corrupt-backup-2", ".corrupt-backup-3"]) {
          removedAll = storage.remove(`${key}${suffix}`) && removedAll;
        }
      }
      for (const key of Object.values(Core.LEGACY_KEYS)) {
        removedAll = storage.remove(key) && removedAll;
        for (const suffix of [".corrupt-backup", ".corrupt-backup-2", ".corrupt-backup-3"]) {
          removedAll = storage.remove(`${key}${suffix}`) && removedAll;
        }
      }
      unpreservedCorruptKeys.clear();
      for (const key of Object.values(KEYS)) lastKnownRaw[key] = storage.get(key);
      settings = { ...Core.DEFAULT_SETTINGS };
      tasks = [];
      selectedTaskId = null;
      stats = Core.sanitizeStats(null);
      profiles = [];
      stopAmbient();
      entitlement = Core.sanitizeEntitlementState(null);
      if (els.licenseInput) els.licenseInput.value = "";
      timerState = Core.freshTimerState("focus", settings);
      // Do not immediately rewrite a timer key over the clear: the fresh
      // state is the known fingerprint, and the sync stamp makes the
      // hide/close guard treat a missing key as cleared, not stale.
      timerSyncUpdatedAt = Date.now();
      lastPersistedTimerFingerprint = timerFingerprint(timerState);
      hideUndo();
      applyTheme(preferredTheme(), false);
      settingsSnapshot = null;
      forceCloseSettings();
      applyTimerState({
        announceMessage: removedAll
          ? "All FocusForge data cleared."
          : "FocusForge data was cleared on screen, but storage is blocked so some saved data could not be removed and may reappear on reload.",
      });
      if (!removedAll) {
        storageWarningShown = true;
        showStorageWarning("Storage is blocked, so some FocusForge data could not be removed and may reappear on reload. Check browser site-data settings, then clear again.");
      }
      renderTasks(); renderActiveTask(); renderProSupport(); renderProfiles(); renderStats();
    },
  });
}

function playChime() {
  if (!settings.soundEnabled) return;
  if (typeof navigator.vibrate === "function") navigator.vibrate([120, 60, 120]);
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
  } catch { /* Best effort only. */ }
}
async function notify(body) {
  try {
    if (!settings.notificationsEnabled) return false;
    if (!("Notification" in window) || Notification.permission !== "granted") return false;
    const options = { body, icon: "icon-192.png", badge: "icon-192.png", tag: "focusforge-session", renotify: true };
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
  adoptExternalState();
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
  if (typeof canvas.toBlob === "function") {
    canvas.toBlob((blob) => {
      if (blob) { downloadBlob(blob, "focusforge-stats.png"); announce("Stats card downloaded."); }
      else announce("Stats card could not be created in this browser.");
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
  if (!els.settingsModal.hidden || !els.confirmModal.hidden) return;
  closeMenu({ returnFocus: false, keepHistory: true });
  suspendUndo(); // The toast must not expire unseen behind the guide.
  window.dispatchEvent(new window.CustomEvent("focusforge:open-guide"));
}
window.addEventListener("focusforge:guide-closed", () => window.setTimeout(resumeUndo, 0));

els.start.addEventListener("click", () => timerState.running ? pauseTimer() : startTimer());
els.skip.addEventListener("click", () => {
  if (adoptExternalState().timer) { announce("Timer updated in another tab."); return; }
  catchUpTimer();
  const target = Core.skipTargetMode(timerState.mode, stats.cycleSessions, settings.sessionsBeforeLong);
  const identity = phaseIdentity();
  const applySkip = () => {
    if (phaseIdentity() !== identity) { announce("The phase changed, so nothing was skipped."); return; }
    // Snapshot for Undo: restoring resumes the skipped phase with the time
    // it had left at the skip moment, so undoing neither gains nor loses
    // session time, and cycle/statistics return to their pre-skip values.
    const snapshot = {
      state: { ...timerState, remainingMs: Core.remainingMsAt(timerState) },
      stats: JSON.parse(JSON.stringify(stats)),
    };
    if (timerState.mode === "long" && (timerState.running || timerHasProgress())) {
      stats = { ...stats, cycleSessions: 0 };
      persistStats();
    }
    // Skipping to a break keeps attribution for an auto-started next focus;
    // skipping to focus captures the selected task at Start instead.
    setMode(target, target === "focus" ? "Skipped to focus." : "Skipped to break.",
      target === "focus" ? null : timerState.taskId);
    showUndo("Phase skipped.", () => {
      // If another tab changed the timer/statistics since the skip, undo
      // would clobber that newer state; refuse instead.
      const external = adoptExternalState();
      if (external.timer || external.stats) {
        announce("Skip can no longer be undone because the timer changed in another tab.");
        return;
      }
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
  if (addTask(text, $("task-tag")?.value || "", $("task-estimate")?.value || 0)) {
    els.taskInput.value = "";
    if ($("task-tag")) $("task-tag").value = "";
    if ($("task-estimate")) $("task-estimate").value = "";
    els.taskInput.focus();
  }
});
if (els.clearCompleted) els.clearCompleted.addEventListener("click", clearCompletedTasks);
document.querySelectorAll(".report-range").forEach((btn) => {
  btn.addEventListener("click", () => { reportDays = Number(btn.dataset.days) || 30; renderReport(); });
});
$("report-csv")?.addEventListener("click", () => {
  adoptExternalState(); renderStats();
  downloadBlob(new Blob([Core.reportCsv(stats, reportDays)], { type: "text/csv" }), `focusforge-report-${reportDays}d.csv`);
  announce(`${reportDays}-day report CSV downloaded.`);
});
$("profile-form")?.addEventListener("submit", (event) => {
  event.preventDefault();
  if (saveProfile($("profile-name")?.value || "")) $("profile-name").value = "";
});
$("ambient-toggle")?.addEventListener("click", () => { if (ambient) { stopAmbient(); announce("Ambient sound stopped."); } else startAmbient(); });
$("ambient-type")?.addEventListener("change", () => { if (ambient) startAmbient(); });
$("ambient-volume")?.addEventListener("input", (event) => {
  if (ambient) { const v = Math.min(100, Math.max(0, Number(event.target.value) || 0)) / 100; ambient.gain.gain.value = v * 0.5; if (ambient.lfoGain) ambient.lfoGain.gain.value = v * 0.12; const st = $("ambient-status"); if (st) st.textContent = v > 0 ? "Playing" : "Playing (muted)"; }
});
$("tag-filter")?.addEventListener("change", (e) => { tagFilter = e.target.value; renderTasks(); });
$("tag-rename-btn")?.addEventListener("click", () => { adoptExternalState(); const to = $("tag-rename")?.value || ""; const r = Core.renameTag(tasks, tagFilter, to); if (!r.changed) { announce("Enter a new tag name different from the current one."); return; } tasks = r.tasks; tagFilter = Core.cleanText(to, 32); persistTasks(); if ($("tag-rename")) $("tag-rename").value = ""; renderTasks(); announce(`Tag renamed on ${r.changed} task(s).`); });
$("tag-delete-btn")?.addEventListener("click", () => { adoptExternalState(); const tag = tagFilter; if (!tag) return; openConfirm({ title: "Delete tag?", body: `Remove tag #${tag} from all tasks? The tasks themselves are kept.`, okLabel: "Delete tag", cancelLabel: "Keep tag", onConfirm: () => { adoptExternalState(); const r = Core.deleteTag(tasks, tag); tasks = r.tasks; tagFilter = ""; persistTasks(); renderTasks(); announce(`Tag #${tag} removed from ${r.changed} task(s).`); } }); });
window.addEventListener("pagehide", stopAmbient);
$("undo-btn")?.addEventListener("click", () => {
  const restore = undoState?.restore;
  hideUndo();
  if (restore) restore();
});
$("undo-close")?.addEventListener("click", hideUndo);
$("storage-warning-close")?.addEventListener("click", () => {
  els.storageWarning.hidden = true;
  storageWarningShown = false; // A later failure warns again.
});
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
  const removed = storage.remove(KEYS.entitlement);
  if (removed) lastKnownRaw[KEYS.entitlement] = null;
  renderProSupport();
  announce(removed
    ? "License check state cleared. Current plan: Free."
    : "License check state cleared on screen, but storage is blocked so the saved state could not be removed. Current plan: Free.");
  if (!removed) noteStorageResult(false);
  els.licenseInput?.focus();
});
$("brand-home")?.addEventListener("click", (event) => {
  event.preventDefault();
  document.querySelector(".app")?.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
  els.timerCard.setAttribute("tabindex", "-1");
  els.timerCard.focus({ preventScroll: true });
});
$("settings-btn").addEventListener("click", openSettings);
$("settings-close").addEventListener("click", () => closeSettings());
$("settings-back").addEventListener("click", () => closeSettings());
$("settings-cancel").addEventListener("click", () => closeSettings());
$("settings-save").addEventListener("click", saveSettings);
els.settingsModal.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target && event.target.tagName === "INPUT") {
    event.preventDefault();
    saveSettings();
  }
});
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
  else if (name === "share") { closeMenu({ returnFocus: false }); shareStats(); els.menuButton.focus(); }
  else if (name === "export") { closeMenu({ returnFocus: false }); exportData(); els.menuButton.focus(); }
  else if (name === "theme") { closeMenu({ returnFocus: false }); toggleTheme(); els.menuButton.focus(); }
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
  if (!els.confirmModal.hidden) closeConfirm(false, { fromPopState: true });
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
  const interactive = Boolean(target && target.closest && target.closest('button, a, [role="button"], [role="tab"], [tabindex]:not([tabindex="-1"])'));
  // The guide is a modal too: shortcuts must not start/skip/reset the
  // timer behind it when focus is on its text.
  const guideOpen = typeof document.querySelector === "function"
    && Boolean(document.querySelector(".arj-guide-backdrop"));
  if (!Core.shouldHandleShortcut(event, { editable, interactive, modalOpen: guideOpen })) return;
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
  // Adopt the other tab's state, including deletions: a removed key means
  // empty/default data, never this tab's stale copy. Adoption never writes
  // back, so tabs cannot ping-pong or resurrect cleared data.
  adoptExternalState();
});
function init() {
  loadState();
  if (window.matchMedia) {
    const scheme = window.matchMedia("(prefers-color-scheme: light)");
    if (typeof scheme.addEventListener === "function") {
      scheme.addEventListener("change", () => {
        if (!storage.get(KEYS.theme)) applyTheme(preferredTheme(), false);
      });
    }
  }
  applyTheme(preferredTheme(), false);
  applyTimerState();
  renderTasks();
  renderActiveTask();
  renderProfiles();
  renderProSupport();
  registerServiceWorker();
}
init();

/* ---- Back law (2026-12-17) ----
   Internal Back is immediate unless unsaved data or a running operation
   would be lost. Back on the root screen (Android) and closing the desktop
   window ask Stay/Exit first. The Android shell calls __arjBack(); the
   desktop shell calls __arjRequestExit() and closes only if it resolves
   true. */
(function () {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  var NAME = "FocusForge", RED_DOMINANT = false;
  var open = false, settle = null, backdropEl = null, lastFocus = null;

  function warning() {
    try {
      var parts = [];
      if (timerState.running) parts.push("A focus timer is running. Its state is saved on this device, but exiting closes the app.");
      if (!els.settingsModal.hidden && settingsFormDirty()) parts.push("Settings have unsaved changes that will be lost.");
      if (els.taskInput && els.taskInput.value.trim()) parts.push("An unsubmitted task will be lost.");
      if (els.licenseInput && els.licenseInput.value.trim()) parts.push("An unsubmitted license key will be lost.");
      return parts.length ? parts.join(" ") : null;
    } catch (e) { return null; }
  }
  function flush() { try { persistTimer({ guardStale: true, force: true }); } catch (e) { /* best effort before exit */ } }
  function closeDialog(result) {
    if (!open) return;
    open = false;
    if (backdropEl) { backdropEl.remove(); backdropEl = null; }
    document.body.classList.remove("modal-open");
    if (lastFocus && lastFocus.focus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
    var s = settle; settle = null;
    if (s) s(result);
  }
  function exitNow() {
    flush();
    closeDialog(true);
    try {
      if (window.ArjNative && window.ArjNative.exitApp) { window.ArjNative.exitApp(); return; }
      var cap = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      if (cap && cap.exitApp) { cap.exitApp(); return; }
    } catch (e) { /* fall through to browser close */ }
    try { window.close(); } catch (e) { /* plain browser tabs may refuse */ }
  }
  function showDialog(title, body, stayLabel, exitLabel, onExit) {
    if (open) return Promise.resolve(false);
    open = true;
    lastFocus = document.activeElement;
    return new Promise(function (resolve) {
      settle = resolve;
      var gold = "#f5c542", red = "#e8102e";
      backdropEl = document.createElement("div");
      backdropEl.setAttribute("role", "alertdialog");
      backdropEl.setAttribute("aria-modal", "true");
      backdropEl.setAttribute("aria-label", title);
      backdropEl.style.cssText = "position:fixed;inset:0;z-index:2147483000;display:flex;" +
        "align-items:center;justify-content:center;padding:20px;box-sizing:border-box;" +
        "background:rgba(0,0,0,.66);backdrop-filter:blur(3px)";
      var panel = document.createElement("div");
      panel.style.cssText = "max-width:420px;width:100%;box-sizing:border-box;border-radius:18px;" +
        "padding:24px;color:#fff;font:inherit;border:1px solid " + gold + ";" +
        "box-shadow:0 24px 60px rgba(0,0,0,.65),inset 0 1px 0 rgba(255,255,255,.25);" +
        "background:" + (RED_DOMINANT
          ? "linear-gradient(150deg,#5c0a12 0%,#a30d20 34%,#160507 72%,#0b0b0f 100%)"
          : "linear-gradient(150deg,#26262e 0%,#0b0b0f 55%,#1a0508 100%)");
      var h = document.createElement("h2");
      h.textContent = title;
      h.style.cssText = "margin:0 0 10px;font-size:1.35rem;line-height:1.25;color:" + gold;
      var p = document.createElement("p");
      p.textContent = body;
      p.style.cssText = "margin:0 0 20px;line-height:1.55;font-size:1rem";
      var row = document.createElement("div");
      row.style.cssText = "display:flex;gap:12px;flex-wrap:wrap;justify-content:flex-end";
      function button(label, primary) {
        var b = document.createElement("button");
        b.type = "button"; b.textContent = label;
        b.style.cssText = "min-height:48px;padding:12px 26px;border-radius:999px;cursor:pointer;" +
          "font:inherit;font-weight:700;font-size:1rem;" +
          (primary
            ? "border:1px solid " + gold + ";color:#fff;background:linear-gradient(180deg,#ff3350," + red + " 55%,#8f0a1d);box-shadow:0 8px 22px rgba(232,16,46,.45),inset 0 1px 0 rgba(255,255,255,.5)"
            : "border:1px solid " + gold + ";color:" + gold + ";background:linear-gradient(180deg,#2c2c34,#0b0b0f);box-shadow:inset 0 1px 0 rgba(255,255,255,.25)");
        return b;
      }
      var stay = button(stayLabel, false), exit = button(exitLabel, true);
      stay.addEventListener("click", function () { closeDialog(false); });
      exit.addEventListener("click", function () { onExit(); });
      backdropEl.addEventListener("mousedown", function (e) { if (e.target === backdropEl) closeDialog(false); });
      document.addEventListener("keydown", function (e) {
        if (!open) return;
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeDialog(false); }
        if (e.key === "Tab") {
          e.preventDefault();
          (document.activeElement === stay ? exit : stay).focus();
        }
      });
      row.appendChild(stay); row.appendChild(exit);
      panel.appendChild(h); panel.appendChild(p); panel.appendChild(row);
      backdropEl.appendChild(panel);
      document.body.appendChild(backdropEl);
      document.body.classList.add("modal-open");
      stay.focus();
    });
  }
  function showExit() {
    var w = warning();
    return showDialog("Exit " + NAME + "?",
      w ? w + " Exit anyway, or stay?" : "You are on the main screen. Exit " + NAME + ", or stay?",
      "Stay", "Exit", exitNow);
  }
  function showDiscard(onDiscard) {
    return showDialog("Discard unsaved changes?",
      "These settings have not been saved. Discard them, or keep editing?",
      "Keep editing", "Discard changes", function () { closeDialog(true); onDiscard(); });
  }
  window.__arjRequestExit = function () {
    // Desktop close with an overlay open routes through Back logic first:
    // close/discard-confirm the overlay, exit prompt only at root.
    if (open) { closeDialog(false); return Promise.resolve(false); }
    if (document.querySelector(".arj-guide-backdrop") || !els.confirmModal.hidden
      || !els.settingsModal.hidden || !els.menu.hidden) {
      window.__arjBack();
      return Promise.resolve(false);
    }
    return showExit();
  };
  window.__arjBack = function () {
    if (open) { closeDialog(false); return true; }
    if (document.querySelector(".arj-guide-backdrop")) { try { history.back(); } catch (e) {} return true; }
    if (!els.confirmModal.hidden) { closeConfirm(false); return true; }
    if (!els.settingsModal.hidden) { closeSettings(); return true; }
    if (!els.menu.hidden) { closeMenu(); return true; }
    showExit();
    return true;
  };
})();

