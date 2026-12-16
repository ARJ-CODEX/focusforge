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
  });
  const MODES = Object.freeze(["focus", "short", "long"]);
  const MODE_MAX_MINUTES = Object.freeze({ focus: 90, short: 30, long: 60 });
  const MAX_TASKS = 500;
  const MAX_HISTORY_DAYS = 366;
  const STORAGE_KEYS = Object.freeze({
    settings: "focusforge.settings",
    tasks: "focusforge.tasks",
    selectedTask: "focusforge.selectedTask",
    stats: "focusforge.stats",
    theme: "focusforge.theme",
    timer: "focusforge.timer",
  });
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
    return value
      .replace(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
      .trim()
      .slice(0, maxLength);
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
      }),
      errors,
    };
  }
  function sanitizeTasks(input) {
    if (!Array.isArray(input)) return [];
    const seen = new Set();
    const out = [];
    for (const item of input.slice(0, MAX_TASKS)) {
      if (!isPlainObject(item)) continue;
      const text = cleanText(item.text, 120);
      if (!text) continue;
      let id = cleanText(item.id, 80);
      if (!id || seen.has(id)) id = `task-${out.length + 1}-${Math.abs(hashCode(text + out.length))}`;
      seen.add(id);
      const created = Number(item.createdAt);
      out.push({
        id,
        text,
        done: item.done === true,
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
    const keys = Object.keys(input).filter((k) => parseDateKey(k)).sort();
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
    stats.sessions += 1;
    stats.focusMinutes += credited;
    stats.cycleSessions = Math.min(8, stats.cycleSessions + 1);
    stats.history[completionDay] = { sessions: stats.sessions, focusMinutes: stats.focusMinutes };
    if (stats.lastFocusDay !== completionDay) {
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
    const started = input.started === true || running || remainingMs < sessionDurationSec * 1000;
    if (running && !endTime) return { mode, running: false, started, endTime: null, remainingMs, sessionDurationSec, creditedFocusMin };
    return { mode, running, started, endTime: running ? endTime : null, remainingMs, sessionDurationSec, creditedFocusMin };
  }
  function freshTimerState(mode, settings) {
    const sessionDurationSec = durationSeconds(settings, mode);
    return {
      mode,
      running: false,
      started: false,
      endTime: null,
      remainingMs: sessionDurationSec * 1000,
      sessionDurationSec,
      creditedFocusMin: mode === "focus" ? sanitizeSettings(settings).focusMin : 0,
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
  function advanceExpiredTimer(inputState, inputSettings, inputStats, now = Date.now(), maxTransitions = 1000) {
    const settings = sanitizeSettings(inputSettings);
    let state = sanitizeTimerState(inputState, settings, now);
    let stats = sanitizeStats(inputStats, localDateKey(new Date(now)));
    const completed = [];
    if (!state || !state.running || !state.endTime || state.endTime > now) {
      return { state, stats, completed, changed: false, truncated: false };
    }
    let guard = 0;
    while (state.running && state.endTime && state.endTime <= now && guard < maxTransitions) {
      guard += 1;
      const completedMode = state.mode;
      const completedAt = state.endTime;
      const creditedFocusMin = state.creditedFocusMin;
      if (completedMode === "focus") {
        stats = recordFocusSession(stats, creditedFocusMin, completedAt);
      } else if (completedMode === "long") {
        stats = { ...stats, cycleSessions: 0 };
      }
      completed.push({ mode: completedMode, completedAt, creditedFocusMin });
      const nextMode = completedMode === "focus"
        ? nextModeAfterFocus(stats.cycleSessions, settings.sessionsBeforeLong)
        : "focus";
      const shouldAutoStart = completedMode === "focus" ? settings.autoStartBreaks : settings.autoStartFocus;
      const next = freshTimerState(nextMode, settings);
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
      getJSON(key, fallback) {
        const raw = this.get(key);
        if (raw === null) return fallback;
        try { return JSON.parse(raw); } catch { return fallback; }
      },
      setJSON(key, value) {
        try { return this.set(key, JSON.stringify(value)); } catch { return false; }
      },
    };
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
  function buildExport(data, exportedAt = new Date().toISOString()) {
    const raw = isPlainObject(data) ? data : {};
    return {
      app: "FocusForge",
      version: 1,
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
    if (input.app !== undefined && input.app !== "FocusForge") return null;
    if (!("settings" in input) && !("tasks" in input) && !("stats" in input)) return null;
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
    clampInt, cleanText, sanitizeSettings, validateSettingsInput, sanitizeTasks,
    sanitizeStats, sanitizeTimerState,
    localDateKey, parseDateKey, shiftDateKey, normalizeStreak, recordFocusSession,
    weeklyHistory, durationSeconds, nextModeAfterFocus, skipTargetMode, freshTimerState,
    advanceExpiredTimer, remainingMsAt, formatTime, shouldHandleShortcut,
    createSafeStorage, migrateLegacyStorage, buildExport, parseImport,
  };
});
