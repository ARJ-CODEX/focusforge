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
  });
  const MODES = Object.freeze(["focus", "short", "long"]);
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
  function sanitizeSettings(input) {
    const raw = isPlainObject(input) ? input : {};
    return {
      focusMin: clampInt(raw.focusMin, 1, 90, DEFAULT_SETTINGS.focusMin),
      shortMin: clampInt(raw.shortMin, 1, 30, DEFAULT_SETTINGS.shortMin),
      longMin: clampInt(raw.longMin, 1, 60, DEFAULT_SETTINGS.longMin),
      sessionsBeforeLong: clampInt(raw.sessionsBeforeLong, 2, 8, DEFAULT_SETTINGS.sessionsBeforeLong),
      autoStartBreaks: typeof raw.autoStartBreaks === "boolean" ? raw.autoStartBreaks : DEFAULT_SETTINGS.autoStartBreaks,
      autoStartFocus: typeof raw.autoStartFocus === "boolean" ? raw.autoStartFocus : DEFAULT_SETTINGS.autoStartFocus,
    };
  }
  function sanitizeTasks(input) {
    if (!Array.isArray(input)) return [];
    const seen = new Set();
    const out = [];
    for (const item of input.slice(0, 500)) {
      if (!isPlainObject(item)) continue;
      const text = typeof item.text === "string" ? item.text.trim().slice(0, 120) : "";
      if (!text) continue;
      let id = typeof item.id === "string" && item.id ? item.id.slice(0, 80) : "";
      if (!id || seen.has(id)) id = `task-${out.length + 1}-${Math.abs(hashCode(text + out.length))}`;
      seen.add(id);
      out.push({
        id,
        text,
        done: item.done === true,
        createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : 0,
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
    };
    if (stats.date !== today) {
      stats = { ...stats, date: today, sessions: 0, focusMinutes: 0 };
    }
    return normalizeStreak(stats, today);
  }
  function normalizeStreak(stats, today = localDateKey()) {
    const yesterday = shiftDateKey(today, -1);
    if (stats.lastFocusDay !== today && stats.lastFocusDay !== yesterday) {
      return { ...stats, streak: 0 };
    }
    return { ...stats };
  }
  function recordFocusSession(inputStats, creditedMinutes, completedAt = Date.now()) {
    const completionDay = localDateKey(new Date(completedAt));
    let stats = sanitizeStats(inputStats, completionDay);
    // If completion happened on an earlier day than the stored "today" counters,
    // sanitizeStats has already reset counters for that completion day.
    stats.sessions += 1;
    stats.focusMinutes += clampInt(creditedMinutes, 0, 90, 0);
    if (stats.lastFocusDay !== completionDay) {
      stats.streak = stats.lastFocusDay === shiftDateKey(completionDay, -1) ? stats.streak + 1 : 1;
      stats.lastFocusDay = completionDay;
    }
    return stats;
  }
  function durationSeconds(settings, mode) {
    const s = sanitizeSettings(settings);
    return (mode === "short" ? s.shortMin : mode === "long" ? s.longMin : s.focusMin) * 60;
  }
  function nextModeAfterFocus(sessionsCompleted, sessionsBeforeLong) {
    const cycle = clampInt(sessionsBeforeLong, 2, 8, DEFAULT_SETTINGS.sessionsBeforeLong);
    return sessionsCompleted > 0 && sessionsCompleted % cycle === 0 ? "long" : "short";
  }
  function skipTargetMode(mode, sessionsCompleted, sessionsBeforeLong) {
    return mode === "focus" ? nextModeAfterFocus(sessionsCompleted, sessionsBeforeLong) : "focus";
  }
  function sanitizeTimerState(input, settings) {
    if (!isPlainObject(input)) return null;
    const mode = MODES.includes(input.mode) ? input.mode : "focus";
    const fallbackDuration = durationSeconds(settings, mode);
    const sessionDurationSec = clampInt(input.sessionDurationSec, 1, 90 * 60, fallbackDuration);
    const creditedFocusMin = clampInt(input.creditedFocusMin, 0, 90, mode === "focus" ? Math.round(sessionDurationSec / 60) : 0);
    const running = input.running === true;
    const endTime = Number.isFinite(Number(input.endTime)) && Number(input.endTime) > 0 ? Number(input.endTime) : null;
    let remainingMs = Number(input.remainingMs);
    if (!Number.isFinite(remainingMs)) remainingMs = sessionDurationSec * 1000;
    remainingMs = Math.min(sessionDurationSec * 1000, Math.max(0, Math.round(remainingMs)));
    if (running && !endTime) return { mode, running: false, endTime: null, remainingMs, sessionDurationSec, creditedFocusMin };
    return { mode, running, endTime: running ? endTime : null, remainingMs, sessionDurationSec, creditedFocusMin };
  }
  function freshTimerState(mode, settings) {
    const sessionDurationSec = durationSeconds(settings, mode);
    return {
      mode,
      running: false,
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
   * the next full phase.
   */
  function advanceExpiredTimer(inputState, inputSettings, inputStats, now = Date.now(), maxTransitions = 1000) {
    const settings = sanitizeSettings(inputSettings);
    let state = sanitizeTimerState(inputState, settings);
    let stats = sanitizeStats(inputStats, localDateKey(new Date(now)));
    const completed = [];
    if (!state || !state.running || !state.endTime || state.endTime > now) {
      return { state, stats, completed, changed: false };
    }
    let guard = 0;
    while (state.running && state.endTime && state.endTime <= now && guard < maxTransitions) {
      guard += 1;
      const completedMode = state.mode;
      const completedAt = state.endTime;
      const creditedFocusMin = state.creditedFocusMin;
      if (completedMode === "focus") {
        stats = recordFocusSession(stats, creditedFocusMin, completedAt);
      }
      completed.push({ mode: completedMode, completedAt, creditedFocusMin });
      const nextMode = completedMode === "focus"
        ? nextModeAfterFocus(stats.sessions, settings.sessionsBeforeLong)
        : "focus";
      const shouldAutoStart = completedMode === "focus" ? settings.autoStartBreaks : settings.autoStartFocus;
      const next = freshTimerState(nextMode, settings);
      if (shouldAutoStart) {
        next.running = true;
        next.endTime = completedAt + next.sessionDurationSec * 1000;
        next.remainingMs = Math.max(0, next.endTime - now);
      }
      state = next;
      if (!shouldAutoStart) break;
    }
    if (state.running && state.endTime) state.remainingMs = Math.max(0, state.endTime - now);
    // Present stats for the actual current local day after historical catch-up.
    stats = sanitizeStats(stats, localDateKey(new Date(now)));
    return { state, stats, completed, changed: completed.length > 0 };
  }
  function remainingMsAt(state, now = Date.now()) {
    if (!state) return 0;
    if (state.running && state.endTime) return Math.max(0, state.endTime - now);
    return Math.max(0, Number(state.remainingMs) || 0);
  }
  function formatTime(totalSeconds) {
    const safe = Math.max(0, Math.ceil(Number(totalSeconds) || 0));
    return `${pad2(Math.floor(safe / 60))}:${pad2(safe % 60)}`;
  }
  function shouldHandleShortcut(event, targetInfo = {}) {
    if (!event || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return false;
    if (targetInfo.modalOpen || targetInfo.menuOpen) return false;
    if (targetInfo.editable || targetInfo.interactive) return false;
    return event.code === "Space" || ["r", "s"].includes(String(event.key || "").toLowerCase());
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
  function migrateLegacyStorage(storage) {
    const safe = createSafeStorage(storage);
    const migrated = [];
    for (const name of Object.keys(LEGACY_KEYS)) {
      const nextKey = STORAGE_KEYS[name];
      const legacyKey = LEGACY_KEYS[name];
      if (safe.get(nextKey) !== null) continue;
      const legacyValue = safe.get(legacyKey);
      if (legacyValue === null) continue;
      if (safe.set(nextKey, legacyValue)) {
        safe.remove(legacyKey);
        migrated.push(name);
      }
    }
    return migrated;
  }
  return {
    DEFAULT_SETTINGS, MODES, STORAGE_KEYS, LEGACY_KEYS,
    clampInt, sanitizeSettings, sanitizeTasks, sanitizeStats, sanitizeTimerState,
    localDateKey, parseDateKey, shiftDateKey, normalizeStreak, recordFocusSession,
    durationSeconds, nextModeAfterFocus, skipTargetMode, freshTimerState,
    advanceExpiredTimer, remainingMsAt, formatTime, shouldHandleShortcut,
    createSafeStorage, migrateLegacyStorage,
  };
});
