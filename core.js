/* FocusForge core logic: pure, dependency-free, and testable in Node. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FocusForgeCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DEFAULT_SETTINGS = Object.freeze({
    focusMin: 25,
    shortMin: 5,
    longMin: 15,
    sessionsBeforeLong: 4,
    autoStartBreaks: true,
    autoStartFocus: false,
    soundEnabled: true,
    notificationsEnabled: true,
    keepScreenAwake: true,
  });
  const MODES = Object.freeze(["focus", "short", "long"]);
  const MODE_MAX_MINUTES = Object.freeze({ focus: 90, short: 30, long: 60 });
  const MAX_TASKS = 500;
  // Catch-up bounds: after an absence, auto-start chaining may credit at
  // most one full long-break cycle (2 transitions per session in the cycle,
  // so at most 16) and only phases ending within four hours of the first
  // expiry. Anything beyond that is unattended time, not focus: catch-up
  // truncates to a fresh paused focus phase instead of fabricating days of
  // sessions and streak. A timer left running for three days therefore
  // credits at most one cycle, never hundreds of phantom sessions.
  const MAX_CATCHUP_TRANSITIONS = 16;
  const MAX_CATCHUP_WINDOW_MS = 4 * 60 * 60 * 1000;
  const MAX_HISTORY_DAYS = 366;
  const STORAGE_KEYS = Object.freeze({
    settings: "focusforge.settings",
    tasks: "focusforge.tasks",
    selectedTask: "focusforge.selectedTask",
    stats: "focusforge.stats",
    theme: "focusforge.theme",
    timer: "focusforge.timer",
    entitlement: "focusforge.entitlement",
  });
  /*
   * Pro/Support architecture. Current FocusForge features stay free.
   * Planned Pro features are feature-flagged off until A.R.J configures a
   * real payment provider and a license verifier. Sponsor and crypto values
   * are deliberate null placeholders: no wallet address, checkout, or sponsor
   * link is published in this build, and the UI must say so plainly.
   */
  const SUPPORT_CONFIG = Object.freeze({
    sponsorUrl: null,
    cryptoCheckoutUrl: null,
    cryptoWalletAddress: null,
    paymentProvider: null,
    licenseVerifierConfigured: false,
  });
  const FEATURE_FLAGS = Object.freeze({
    timer: Object.freeze({ tier: "free", available: true }),
    tasks: Object.freeze({ tier: "free", available: true }),
    statistics: Object.freeze({ tier: "free", available: true }),
    history7Day: Object.freeze({ tier: "free", available: true }),
    exportImport: Object.freeze({ tier: "free", available: true }),
    wakeLock: Object.freeze({ tier: "free", available: true }),
    advancedReports: Object.freeze({ tier: "pro", available: false }),
    focusProfiles: Object.freeze({ tier: "pro", available: false }),
    extendedInsights: Object.freeze({ tier: "pro", available: false }),
  });
  const LICENSE_KEY_PATTERN = /^FF-PRO-([A-Z0-9]{4})-([A-Z0-9]{4})-([A-Z0-9]{4})-([A-Z0-9]{4})$/;
  const LEGACY_KEYS = Object.freeze({
    settings: "focusflow.settings",
    tasks: "focusflow.tasks",
    selectedTask: "focusflow.selectedTask",
    stats: "focusflow.stats",
    theme: "focusflow.theme",
  });

  function clampInt(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
  }
  function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  // Strip C0/C1 controls and bidirectional overrides so stored or imported
  // text cannot spoof its own display (Trojan-source style attacks).
  function cleanText(value, maxLength = 120) {
    if (typeof value !== "string") return "";
    const cleaned = value
      .replace(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
      .trim();
    // Slice by code points so a surrogate pair is never split at the cap.
    return [...cleaned].slice(0, maxLength).join("");
  }
  function sanitizeSettings(input) {
    const raw = isPlainObject(input) ? input : {};
    const bool = (v, fallback) => (typeof v === "boolean" ? v : fallback);
    return {
      focusMin: clampInt(raw.focusMin, 1, 90, DEFAULT_SETTINGS.focusMin),
      shortMin: clampInt(raw.shortMin, 1, 30, DEFAULT_SETTINGS.shortMin),
      longMin: clampInt(raw.longMin, 1, 60, DEFAULT_SETTINGS.longMin),
      sessionsBeforeLong: clampInt(raw.sessionsBeforeLong, 2, 8, DEFAULT_SETTINGS.sessionsBeforeLong),
      autoStartBreaks: bool(raw.autoStartBreaks, DEFAULT_SETTINGS.autoStartBreaks),
      autoStartFocus: bool(raw.autoStartFocus, DEFAULT_SETTINGS.autoStartFocus),
      soundEnabled: bool(raw.soundEnabled, DEFAULT_SETTINGS.soundEnabled),
      notificationsEnabled: bool(raw.notificationsEnabled, DEFAULT_SETTINGS.notificationsEnabled),
      keepScreenAwake: bool(raw.keepScreenAwake, DEFAULT_SETTINGS.keepScreenAwake),
    };
  }
  // Strict validation for the settings form: empty or out-of-range input is
  // reported to the user instead of being silently replaced with a default.
  function validateSettingsInput(input) {
    const raw = isPlainObject(input) ? input : {};
    const errors = {};
    const fields = [
      ["focusMin", 1, 90, "Focus minutes must be a whole number from 1 to 90."],
      ["shortMin", 1, 30, "Short break must be a whole number from 1 to 30."],
      ["longMin", 1, 60, "Long break must be a whole number from 1 to 60."],
      ["sessionsBeforeLong", 2, 8, "Sessions before a long break must be a whole number from 2 to 8."],
    ];
    const values = {};
    for (const [name, min, max, message] of fields) {
      const text = String(raw[name] ?? "").trim();
      const n = Number(text);
      if (!text || !Number.isInteger(n) || n < min || n > max) errors[name] = message;
      else values[name] = n;
    }
    if (Object.keys(errors).length) return { settings: null, errors };
    return {
      settings: sanitizeSettings({
        ...values,
        autoStartBreaks: raw.autoStartBreaks === true,
        autoStartFocus: raw.autoStartFocus === true,
        soundEnabled: raw.soundEnabled !== false,
        notificationsEnabled: raw.notificationsEnabled !== false,
        keepScreenAwake: raw.keepScreenAwake !== false,
      }),
      errors,
    };
  }
  function sanitizeTasks(input) {
    if (!Array.isArray(input)) return [];
    const seen = new Set();
    const out = [];
    for (const item of input) {
      if (out.length >= MAX_TASKS) break;
      if (!isPlainObject(item)) continue;
      const text = cleanText(item.text, 120);
      if (!text) continue;
      let id = cleanText(item.id, 80);
      if (!id || seen.has(id)) {
        let n = out.length + 1;
        do { id = `task-${n}-${Math.abs(hashCode(text + n))}`; n += 1; } while (seen.has(id));
      }
      seen.add(id);
      const created = Number(item.createdAt);
      out.push({
        id,
        text,
        done: item.done === true,
        // Per-task focus attribution, clamped like every other stored total.
        focusMinutes: clampInt(item.focusMinutes, 0, 10000000, 0),
        focusSessions: clampInt(item.focusSessions, 0, 100000, 0),
        createdAt: Number.isFinite(created) && created > 0 && created < 4102444800000 ? created : 0,
      });
    }
    return out;
  }
  function hashCode(text) {
    let hash = 0;
    for (let i = 0; i < text.length; i++) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
    return hash;
  }
  // Credit completed focus phases to the task captured when each phase
  // started. Pure and total: unknown/deleted task ids and non-focus phases
  // are ignored, minutes are clamped per session, and totals stay bounded,
  // so catch-up after a long absence can never inflate a task beyond the
  // sessions statistics already credited.
  function creditCompletedTasks(inputTasks, completed) {
    const tasks = sanitizeTasks(inputTasks);
    if (!Array.isArray(completed)) return tasks;
    const byId = new Map(tasks.map((t) => [t.id, t]));
    for (const entry of completed) {
      if (!isPlainObject(entry) || entry.mode !== "focus" || entry.alreadyCredited) continue;
      const task = typeof entry.taskId === "string" ? byId.get(entry.taskId) : undefined;
      if (!task) continue;
      task.focusMinutes = Math.min(10000000, task.focusMinutes + clampInt(entry.creditedFocusMin, 0, 90, 0));
      task.focusSessions = Math.min(100000, task.focusSessions + 1);
    }
    return tasks;
  }
  function pad2(n) { return String(n).padStart(2, "0"); }
  function localDateKey(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return localDateKey(new Date());
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  function parseDateKey(key) {
    if (typeof key !== "string") return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return localDateKey(d) === key ? d : null;
  }
  function shiftDateKey(key, days) {
    const d = parseDateKey(key) || new Date();
    d.setDate(d.getDate() + days);
    return localDateKey(d);
  }
  function sanitizeHistory(input, today) {
    const out = {};
    if (!isPlainObject(input)) return out;
    // Future-dated entries (clock travel / hostile import) must not evict
    // real history from the bounded window.
    const realToday = localDateKey();
    const keys = Object.keys(input).filter((k) => parseDateKey(k) && k <= realToday).sort();
    for (const key of keys.slice(-MAX_HISTORY_DAYS)) {
      const entry = isPlainObject(input[key]) ? input[key] : {};
      const sessions = clampInt(entry.sessions, 0, 100000, 0);
      const focusMinutes = clampInt(entry.focusMinutes, 0, 10000000, 0);
      if (sessions > 0 || focusMinutes > 0) out[key] = { sessions, focusMinutes };
    }
    return out;
  }
  function sanitizeStats(input, today = localDateKey()) {
    const raw = isPlainObject(input) ? input : {};
    const date = parseDateKey(raw.date) ? raw.date : today;
    const lastFocusDay = parseDateKey(raw.lastFocusDay) ? raw.lastFocusDay : null;
    let stats = {
      date,
      sessions: clampInt(raw.sessions, 0, 100000, 0),
      focusMinutes: clampInt(raw.focusMinutes, 0, 10000000, 0),
      streak: clampInt(raw.streak, 0, 100000, 0),
      lastFocusDay,
      // Completed focus sessions in the current long-break cycle. Legacy
      // records without the field start a fresh cycle rather than guessing.
      cycleSessions: clampInt(raw.cycleSessions, 0, 8, 0),
      // Idempotency journal: phase keys already credited, so a partial
      // write (stats saved, timer not) can never credit a session twice.
      creditedPhases: Array.isArray(raw.creditedPhases)
        ? raw.creditedPhases.filter((k) => typeof k === "string" && k.length <= 64).slice(-64)
        : [],
      history: sanitizeHistory(raw.history, today),
    };
    if (stats.date !== today) {
      // Preserve the finished day in history before resetting today counters.
      if ((stats.sessions > 0 || stats.focusMinutes > 0) && !stats.history[stats.date]) {
        stats.history[stats.date] = { sessions: stats.sessions, focusMinutes: stats.focusMinutes };
        stats.history = sanitizeHistory(stats.history, today);
      }
      stats = { ...stats, date: today, sessions: 0, focusMinutes: 0 };
    }
    // Adopt today's history counters if the counter fields were lost.
    if (stats.sessions === 0 && stats.focusMinutes === 0 && stats.history[today]) {
      stats.sessions = stats.history[today].sessions;
      stats.focusMinutes = stats.history[today].focusMinutes;
    }
    // Keep history for today in sync with the authoritative counters.
    if (stats.sessions > 0 || stats.focusMinutes > 0) {
      stats.history[today] = { sessions: stats.sessions, focusMinutes: stats.focusMinutes };
    }
    return normalizeStreak(stats, today);
  }
  function normalizeStreak(stats, today = localDateKey()) {
    const yesterday = shiftDateKey(today, -1);
    // A future last-focus day means a clock/timezone change; keep the streak.
    if (stats.lastFocusDay && stats.lastFocusDay > today) return { ...stats };
    if (stats.lastFocusDay !== today && stats.lastFocusDay !== yesterday) {
      return { ...stats, streak: 0 };
    }
    return { ...stats };
  }
  function recordFocusSession(inputStats, creditedMinutes, completedAt = Date.now()) {
    const completionDay = localDateKey(new Date(completedAt));
    let stats = sanitizeStats(inputStats, completionDay);
    const credited = clampInt(creditedMinutes, 0, 90, 0);
    stats.sessions = Math.min(100000, stats.sessions + 1);
    stats.focusMinutes = Math.min(10000000, stats.focusMinutes + credited);
    stats.cycleSessions = Math.min(8, stats.cycleSessions + 1);
    stats.history[completionDay] = { sessions: stats.sessions, focusMinutes: stats.focusMinutes };
    if (stats.lastFocusDay && stats.lastFocusDay > completionDay) {
      // Clock moved backwards (or timezone travel): the earned streak and
      // its last-focus day are in the future relative to this completion.
      // Count the session, but never wipe or rewind the streak.
    } else if (stats.lastFocusDay !== completionDay) {
      stats.streak = stats.lastFocusDay === shiftDateKey(completionDay, -1) ? stats.streak + 1 : 1;
      stats.lastFocusDay = completionDay;
    }
    return stats;
  }
  function weeklyHistory(inputStats, today = localDateKey()) {
    const stats = sanitizeStats(inputStats, today);
    const days = [];
    for (let offset = 6; offset >= 0; offset--) {
      const date = shiftDateKey(today, -offset);
      const entry = date === today
        ? { sessions: stats.sessions, focusMinutes: stats.focusMinutes }
        : (stats.history[date] || { sessions: 0, focusMinutes: 0 });
      days.push({ date, sessions: entry.sessions, focusMinutes: entry.focusMinutes });
    }
    return days;
  }
  function durationSeconds(settings, mode) {
    const s = sanitizeSettings(settings);
    return (mode === "short" ? s.shortMin : mode === "long" ? s.longMin : s.focusMin) * 60;
  }
  // cycleSessions counts completed focus sessions since the last long break.
  function nextModeAfterFocus(cycleSessions, sessionsBeforeLong) {
    const cycle = clampInt(sessionsBeforeLong, 2, 8, DEFAULT_SETTINGS.sessionsBeforeLong);
    return clampInt(cycleSessions, 0, 100000, 0) >= cycle ? "long" : "short";
  }
  function skipTargetMode(mode, cycleSessions, sessionsBeforeLong) {
    return mode === "focus" ? nextModeAfterFocus(cycleSessions, sessionsBeforeLong) : "focus";
  }
  function sanitizeTimerState(input, settings, now = Date.now()) {
    if (!isPlainObject(input)) return null;
    const mode = MODES.includes(input.mode) ? input.mode : "focus";
    const fallbackDuration = durationSeconds(settings, mode);
    const sessionDurationSec = clampInt(input.sessionDurationSec, 1, MODE_MAX_MINUTES[mode] * 60, fallbackDuration);
    // Credited minutes can never exceed the captured session length.
    const maxCredited = mode === "focus" ? Math.max(1, Math.ceil(sessionDurationSec / 60)) : 0;
    const creditedFocusMin = clampInt(input.creditedFocusMin, 0, maxCredited,
      mode === "focus" ? Math.min(maxCredited, Math.round(sessionDurationSec / 60)) : 0);
    const running = input.running === true;
    let endTime = Number.isFinite(Number(input.endTime)) && Number(input.endTime) > 0 ? Number(input.endTime) : null;
    // A deadline further away than the session length is corrupt or a clock
    // jump; clamp it so the timer can never be stuck for years.
    if (endTime !== null && endTime > now + sessionDurationSec * 1000) {
      endTime = now + sessionDurationSec * 1000;
    }
    let remainingMs = Number(input.remainingMs);
    if (!Number.isFinite(remainingMs)) remainingMs = sessionDurationSec * 1000;
    remainingMs = Math.min(sessionDurationSec * 1000, Math.max(0, Math.round(remainingMs)));
    // Backward clock jump: the saved remaining time caps how far the
    // deadline may lie ahead, so moving the clock back cannot grant a
    // fresh full session on top of the time already elapsed.
    if (running && endTime !== null && remainingMs > 0) {
      endTime = Math.min(endTime, now + remainingMs);
    }
    // Multi-tab sync metadata: when this state was written and by which tab.
    const updatedAtRaw = Number(input.updatedAt);
    const updatedAt = Number.isFinite(updatedAtRaw) && updatedAtRaw > 0 && updatedAtRaw < 4102444800000 ? updatedAtRaw : 0;
    const ownerId = cleanText(input.ownerId, 80) || null;
    const started = input.started === true || running || remainingMs < sessionDurationSec * 1000;
    // Task captured for attribution; hostile ids are cleaned like task ids.
    const taskId = cleanText(input.taskId, 80) || null;
    if (running && !endTime) return { mode, running: false, started, endTime: null, remainingMs, sessionDurationSec, creditedFocusMin, taskId, updatedAt, ownerId };
    return { mode, running, started, endTime: running ? endTime : null, remainingMs, sessionDurationSec, creditedFocusMin, taskId, updatedAt, ownerId };
  }
  function freshTimerState(mode, settings, taskId = null) {
    const sessionDurationSec = durationSeconds(settings, mode);
    return {
      mode,
      running: false,
      started: false,
      endTime: null,
      remainingMs: sessionDurationSec * 1000,
      sessionDurationSec,
      creditedFocusMin: mode === "focus" ? sanitizeSettings(settings).focusMin : 0,
      taskId: cleanText(taskId, 80) || null,
      updatedAt: 0,
      ownerId: null,
    };
  }
  /*
   * Advance an expired running timer. This is deterministic and bounded, so a
   * tab restored after hours/days cannot loop forever. Auto-start chains use
   * each phase's scheduled end time; without auto-start, advancement stops at
   * the next full phase. If the bound is exhausted while still expired, the
   * timer stops at a fresh paused focus phase (truncated: true) instead of
   * crediting unbounded sessions or spinning at 00:00.
   */
  function advanceExpiredTimer(inputState, inputSettings, inputStats, now = Date.now(), maxTransitions = MAX_CATCHUP_TRANSITIONS) {
    const settings = sanitizeSettings(inputSettings);
    let state = sanitizeTimerState(inputState, settings, now);
    let stats = sanitizeStats(inputStats, localDateKey(new Date(now)));
    const completed = [];
    if (!state || !state.running || !state.endTime || state.endTime > now) {
      return { state, stats, completed, changed: false, truncated: false };
    }
    // One cycle of transitions at most, and only within the catch-up
    // window after the first expiry. Callers may lower the bound, never
    // raise it past the anti-phantom limits.
    const cycleBound = Math.min(MAX_CATCHUP_TRANSITIONS, 2 * settings.sessionsBeforeLong);
    const bound = Math.max(1, Math.min(cycleBound, clampInt(maxTransitions, 1, MAX_CATCHUP_TRANSITIONS, cycleBound)));
    const windowEnd = state.endTime + MAX_CATCHUP_WINDOW_MS;
    let guard = 0;
    while (state.running && state.endTime && state.endTime <= now && state.endTime <= windowEnd && guard < bound) {
      guard += 1;
      const completedMode = state.mode;
      const completedAt = state.endTime;
      const creditedFocusMin = state.creditedFocusMin;
      const phaseKey = `${completedMode}:${completedAt}`;
      const alreadyCredited = Array.isArray(stats.creditedPhases) && stats.creditedPhases.includes(phaseKey);
      if (!alreadyCredited) {
        if (completedMode === "focus") {
          stats = recordFocusSession(stats, creditedFocusMin, completedAt);
        } else if (completedMode === "long") {
          stats = { ...stats, cycleSessions: 0 };
        }
        stats = { ...stats, creditedPhases: [...(stats.creditedPhases || []), phaseKey].slice(-64) };
      }
      completed.push({ mode: completedMode, completedAt, creditedFocusMin, taskId: state.taskId || null, alreadyCredited });
      const nextMode = completedMode === "focus"
        ? nextModeAfterFocus(stats.cycleSessions, settings.sessionsBeforeLong)
        : "focus";
      const shouldAutoStart = completedMode === "focus" ? settings.autoStartBreaks : settings.autoStartFocus;
      // Attribution carries through a break into an auto-started focus phase
      // (no user moment to re-pick a task). A paused focus phase captures the
      // selected task when the user actually presses Start, so it starts null.
      const carryTaskId = nextMode !== "focus" || shouldAutoStart ? state.taskId : null;
      const next = freshTimerState(nextMode, settings, carryTaskId);
      if (shouldAutoStart) {
        next.running = true;
        next.started = true;
        next.endTime = completedAt + next.sessionDurationSec * 1000;
        next.remainingMs = Math.max(0, next.endTime - now);
      }
      state = next;
      if (!shouldAutoStart) break;
    }
    let truncated = false;
    if (state.running && state.endTime && state.endTime <= now) {
      // Still expired after the bound/window: the rest was unattended time.
      truncated = true;
      state = freshTimerState("focus", settings);
      stats = { ...stats, cycleSessions: 0 };
    }
    if (state.running && state.endTime) state.remainingMs = Math.max(0, state.endTime - now);
    // Present stats for the actual current local day after historical catch-up.
    stats = sanitizeStats(stats, localDateKey(new Date(now)));
    return { state, stats, completed, changed: completed.length > 0, truncated };
  }
  function remainingMsAt(state, now = Date.now()) {
    if (!state) return 0;
    const cap = Number.isFinite(Number(state.sessionDurationSec)) && Number(state.sessionDurationSec) > 0
      ? Number(state.sessionDurationSec) * 1000
      : Infinity;
    if (state.running && state.endTime) return Math.min(cap, Math.max(0, state.endTime - now));
    return Math.min(cap, Math.max(0, Number(state.remainingMs) || 0));
  }
  function formatTime(totalSeconds) {
    const safe = Math.max(0, Math.ceil(Number(totalSeconds) || 0));
    return `${pad2(Math.floor(safe / 60))}:${pad2(safe % 60)}`;
  }
  function shouldHandleShortcut(event, targetInfo = {}) {
    if (!event || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return false;
    if (targetInfo.modalOpen || targetInfo.menuOpen) return false;
    if (targetInfo.editable || targetInfo.interactive) return false;
    return event.code === "Space" || ["r", "s", "g"].includes(String(event.key || "").toLowerCase());
  }
  function createSafeStorage(storage) {
    return {
      get(key) {
        try { return storage ? storage.getItem(key) : null; } catch { return null; }
      },
      set(key, value) {
        try { if (!storage) return false; storage.setItem(key, value); return true; } catch { return false; }
      },
      remove(key) {
        try { if (!storage) return false; storage.removeItem(key); return true; } catch { return false; }
      },
      getJSON(key, fallback, onCorrupt) {
        const raw = this.get(key);
        if (raw === null) return fallback;
        try { return JSON.parse(raw); } catch {
          // Never silently discard corrupt data: report it so the caller
          // can preserve the raw value and warn the user.
          if (typeof onCorrupt === "function") { try { onCorrupt(key, raw); } catch { /* caller UI only */ } }
          return fallback;
        }
      },
      setJSON(key, value) {
        try { return this.set(key, JSON.stringify(value)); } catch { return false; }
      },
    };
  }
  /*
   * Preserve a corrupt stored value under a quarantine key before any
   * fallback overwrites the original. Distinct corrupt values rotate
   * through bounded quarantine keys so newer data is preserved too.
   * Returns true when a preserved copy exists afterwards.
   */
  function quarantineCorruptValue(storage, key) {
    const safe = createSafeStorage(storage);
    const raw = safe.get(key);
    if (raw === null) return false;
    // Preserve THIS corrupt value: an older backup of a different value
    // does not count. Rotate through a bounded set of quarantine keys.
    for (const suffix of [".corrupt-backup", ".corrupt-backup-2", ".corrupt-backup-3"]) {
      const existing = safe.get(`${key}${suffix}`);
      if (existing === raw) return true;
      if (existing === null) return safe.set(`${key}${suffix}`, raw);
    }
    return false;
  }
  function isValidLegacyValue(name, value) {
    if (name === "theme") return value === "dark" || value === "light";
    if (name === "selectedTask") {
      // Older builds may have stored the raw id instead of JSON.
      try { const parsed = JSON.parse(value); return typeof parsed === "string" || parsed === null; }
      catch { return cleanText(value, 80).length > 0; }
    }
    try {
      const parsed = JSON.parse(value);
      return name === "tasks" ? Array.isArray(parsed) : isPlainObject(parsed);
    } catch { return false; }
  }
  function migrateLegacyStorage(storage) {
    const safe = createSafeStorage(storage);
    const migrated = [];
    for (const name of Object.keys(LEGACY_KEYS)) {
      const nextKey = STORAGE_KEYS[name];
      const legacyKey = LEGACY_KEYS[name];
      if (safe.get(nextKey) !== null) continue;
      const legacyValue = safe.get(legacyKey);
      if (legacyValue === null) continue;
      // Never destroy the only copy of legacy data: corrupt values stay put
      // for manual recovery instead of being copied over and deleted.
      if (!isValidLegacyValue(name, legacyValue)) continue;
      let valueToStore = legacyValue;
      if (name === "selectedTask") {
        try { JSON.parse(legacyValue); } catch { valueToStore = JSON.stringify(cleanText(legacyValue, 80)); }
      }
      if (safe.set(nextKey, valueToStore)) {
        safe.remove(legacyKey);
        migrated.push(name);
      }
    }
    return migrated;
  }
  /*
   * Screen Wake Lock controller (MDN / Chrome capabilities guidance):
   * request only while wanted and visible, keep the sentinel, release on
   * stop, and re-request on visibility return because the browser releases
   * the lock when the page hides. Unsupported API, insecure context, low
   * battery, or a rejected request are silent fallbacks: the timer is never
   * blocked. A generation counter ensures a request that resolves after the
   * timer stopped is released immediately instead of leaking a zombie lock.
   */
  function createWakeLockController(options = {}) {
    const nav = options.navigator || null;
    const doc = options.document || null;
    const isWanted = typeof options.isWanted === "function" ? options.isWanted : () => false;
    const onChange = typeof options.onChange === "function" ? options.onChange : () => {};
    let sentinel = null;
    let pending = false;
    let generation = 0;
    function notify() { try { onChange(Boolean(sentinel && !sentinel.released)); } catch { /* UI only */ } }
    function supported() {
      return Boolean(nav && nav.wakeLock && typeof nav.wakeLock.request === "function");
    }
    function releaseSentinel(lock) {
      try {
        const result = lock && lock.release();
        if (result && typeof result.catch === "function") result.catch(() => {});
      } catch { /* Already released by the system. */ }
    }
    function release() {
      generation += 1;
      const lock = sentinel;
      sentinel = null;
      if (lock) releaseSentinel(lock);
      notify();
    }
    function sync() {
      const visible = !doc || doc.visibilityState === "visible";
      if (!isWanted() || !visible || !supported()) { release(); return Promise.resolve(false); }
      if (sentinel && !sentinel.released) return Promise.resolve(true);
      if (pending) return Promise.resolve(false);
      pending = true;
      const gen = generation;
      let request;
      try { request = nav.wakeLock.request("screen"); }
      catch { pending = false; notify(); return Promise.resolve(false); }
      return Promise.resolve(request).then((lock) => {
        pending = false;
        const stillVisible = !doc || doc.visibilityState === "visible";
        if (gen !== generation || !isWanted() || !stillVisible) {
          releaseSentinel(lock);
          notify();
          // A release+re-want during the pending request must not leave
          // the screen unheld until the next visibility event.
          if (isWanted() && stillVisible) return sync();
          return false;
        }
        sentinel = lock;
        if (lock && typeof lock.addEventListener === "function") {
          lock.addEventListener("release", () => {
            // System release (hide, low battery): clear only our own sentinel
            // and do not re-request in a loop; visibility return re-syncs.
            if (sentinel === lock) { sentinel = null; notify(); }
          });
        }
        notify();
        return true;
      }).catch(() => { pending = false; notify(); return false; });
    }
    return {
      sync, release, supported,
      get held() { return Boolean(sentinel && !sentinel.released); },
    };
  }
  function normalizeLicenseKey(value) {
    if (typeof value !== "string") return "";
    return value.replace(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
      .trim().toUpperCase().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 64);
  }
  function licenseChecksum(payload) {
    // Format checksum only. It catches typing errors; it is not proof of
    // purchase and must never grant an entitlement by itself.
    const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let sum = 0;
    for (let i = 0; i < payload.length; i++) {
      const value = alphabet.indexOf(payload[i]);
      if (value < 0) return "";
      sum = (sum + value * (i + 3)) % 36;
    }
    return alphabet[sum];
  }
  function validateLicenseKeyFormat(value) {
    const key = normalizeLicenseKey(value);
    if (!key) return { valid: false, code: "empty", normalized: key };
    const match = LICENSE_KEY_PATTERN.exec(key);
    if (!match) return { valid: false, code: "invalid_format", normalized: key };
    const payload = match.slice(1).join("");
    if (licenseChecksum(payload.slice(0, -1)) !== payload.at(-1)) {
      return { valid: false, code: "invalid_checksum", normalized: key };
    }
    return { valid: true, code: "format_valid", normalized: key };
  }
  function entitlementFeatures(plan) {
    const features = {};
    for (const [name, flag] of Object.entries(FEATURE_FLAGS)) {
      features[name] = flag.available && (flag.tier === "free" || plan === "pro");
    }
    return features;
  }
  function sanitizeEntitlementState(input, config = SUPPORT_CONFIG) {
    const raw = isPlainObject(input) ? input : {};
    const verifierConfigured = isPlainObject(config) && config.licenseVerifierConfigured === true;
    // Stored local state is not trusted proof of purchase. Without a
    // configured verifier, every stored Pro claim is downgraded to Free.
    const verifiedPro = verifierConfigured && raw.plan === "pro" && raw.status === "active" && raw.verified === true;
    const allowedStatuses = ["not_activated", "format_valid_unverified", "invalid_format", "invalid_checksum", "empty"];
    let status = allowedStatuses.includes(raw.status) ? raw.status : "not_activated";
    if (verifiedPro) status = "active";
    else if (raw.plan === "pro" || raw.status === "active") status = "format_valid_unverified";
    const updatedAt = Number(raw.updatedAt);
    return {
      plan: verifiedPro ? "pro" : "free",
      status,
      verified: verifiedPro,
      source: verifiedPro ? "license" : "free",
      updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 && updatedAt < 4102444800000 ? updatedAt : 0,
      features: entitlementFeatures(verifiedPro ? "pro" : "free"),
    };
  }
  function hasFeature(entitlement, feature) {
    return sanitizeEntitlementState(entitlement).features[feature] === true;
  }
  function attemptLicenseActivation(value, config = SUPPORT_CONFIG, now = Date.now()) {
    const validation = validateLicenseKeyFormat(value);
    if (!validation.valid) {
      return {
        ok: false,
        code: validation.code,
        entitlement: sanitizeEntitlementState({ status: validation.code, updatedAt: now }, config),
      };
    }
    if (!isPlainObject(config) || config.licenseVerifierConfigured !== true) {
      return {
        ok: false,
        code: "verifier_not_configured",
        entitlement: sanitizeEntitlementState({ status: "format_valid_unverified", updatedAt: now }, config),
      };
    }
    // A future verifier must cryptographically verify the signed key or ask
    // an A.R.J service before this branch may return an active entitlement.
    return {
      ok: false,
      code: "verification_required",
      entitlement: sanitizeEntitlementState({ status: "format_valid_unverified", updatedAt: now }, config),
    };
  }
  function buildExport(data, exportedAt = new Date().toISOString()) {
    const raw = isPlainObject(data) ? data : {};
    return {
      app: "FocusForge",
      version: 2,
      exportedAt,
      settings: sanitizeSettings(raw.settings),
      tasks: sanitizeTasks(raw.tasks),
      selectedTaskId: typeof raw.selectedTaskId === "string" ? raw.selectedTaskId : null,
      stats: sanitizeStats(raw.stats),
      theme: raw.theme === "light" ? "light" : "dark",
    };
  }
  function parseImport(input, today = localDateKey()) {
    if (!isPlainObject(input)) return null;
    // A backup must identify itself and carry every section its version
    // promises; a partial or foreign JSON must never wipe missing
    // sections back to defaults.
    if (input.app !== "FocusForge") return null;
    if (input.version !== 1 && input.version !== 2) return null;
    if (!isPlainObject(input.settings) || !Array.isArray(input.tasks)) return null;
    if (input.version === 2 && (!isPlainObject(input.stats)
      || (input.theme !== "dark" && input.theme !== "light"))) return null;
    const tasks = sanitizeTasks(input.tasks);
    const selected = typeof input.selectedTaskId === "string" ? input.selectedTaskId : null;
    return {
      settings: sanitizeSettings(input.settings),
      tasks,
      selectedTaskId: tasks.some((t) => t.id === selected && !t.done) ? selected : null,
      stats: sanitizeStats(input.stats, today),
      theme: input.theme === "light" ? "light" : "dark",
    };
  }
  return {
    DEFAULT_SETTINGS, MODES, STORAGE_KEYS, LEGACY_KEYS, MAX_TASKS, MAX_HISTORY_DAYS,
    MAX_CATCHUP_TRANSITIONS, MAX_CATCHUP_WINDOW_MS,
    clampInt, cleanText, sanitizeSettings, validateSettingsInput, sanitizeTasks,
    sanitizeStats, sanitizeTimerState,
    localDateKey, parseDateKey, shiftDateKey, normalizeStreak, recordFocusSession,
    weeklyHistory, durationSeconds, nextModeAfterFocus, skipTargetMode, freshTimerState,
    advanceExpiredTimer, remainingMsAt, formatTime, shouldHandleShortcut,
    createSafeStorage, migrateLegacyStorage, quarantineCorruptValue, buildExport, parseImport,
    creditCompletedTasks, createWakeLockController,
    SUPPORT_CONFIG, FEATURE_FLAGS, normalizeLicenseKey, validateLicenseKeyFormat,
    sanitizeEntitlementState, hasFeature, attemptLicenseActivation,
  };
});
