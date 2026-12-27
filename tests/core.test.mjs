import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Core = require("../core.js");

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.has(k) ? map.get(k) : null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}

test("local date keys use local calendar fields, not UTC", () => {
  assert.equal(Core.localDateKey(new Date(2026, 0, 2, 0, 30)), "2026-01-02");
  assert.equal(Core.localDateKey(new Date(2026, 11, 31, 23, 59)), "2026-12-31");
  assert.equal(Core.shiftDateKey("2026-03-01", -1), "2026-02-28");
  assert.equal(Core.shiftDateKey("2024-03-01", -1), "2024-02-29");
  assert.equal(Core.parseDateKey("2026-02-30"), null);
});

test("settings sanitization clamps hostile and malformed values", () => {
  assert.deepEqual(Core.sanitizeSettings(null), Core.DEFAULT_SETTINGS);
  assert.deepEqual(Core.sanitizeSettings({ focusMin: 9999, shortMin: -4, longMin: "x", sessionsBeforeLong: 1, autoStartBreaks: "yes" }), {
    focusMin: 90, shortMin: 1, longMin: 15, sessionsBeforeLong: 2, autoStartBreaks: true, autoStartFocus: false,
    soundEnabled: true, notificationsEnabled: true, keepScreenAwake: true, dailyGoalMin: 100,
  });
});

test("task sanitization drops malformed entries, trims, caps, and dedupes ids", () => {
  const tasks = Core.sanitizeTasks([
    null, "x", { id: "a", text: "  Ship it  ", done: true },
    { id: "a", text: "Second" }, { text: "" }, { text: "<img src=x onerror=alert(1)>" },
  ]);
  assert.equal(tasks.length, 3);
  assert.equal(tasks[0].text, "Ship it");
  assert.notEqual(tasks[0].id, tasks[1].id);
  assert.match(tasks[2].text, /<img/); // Stored as inert text; UI must use textContent.
  assert.deepEqual(Core.sanitizeTasks({ nope: true }), []);
});

test("stats reset on a new local day and stale streaks expire", () => {
  const stats = Core.sanitizeStats({ date: "2026-12-14", sessions: 8, focusMinutes: 200, streak: 9, lastFocusDay: "2026-12-14" }, "2026-12-16");
  assert.deepEqual(stats, {
    date: "2026-12-16", sessions: 0, focusMinutes: 0, streak: 0, lastFocusDay: "2026-12-14",
    cycleSessions: 0, creditedPhases: [], history: { "2026-12-14": { sessions: 8, focusMinutes: 200 } }, hourBuckets: Array(24).fill(0), hourHistory: {},
  });
  assert.equal(Core.sanitizeStats({ date: "2026-12-16", streak: 4, lastFocusDay: "2026-12-15" }, "2026-12-16").streak, 4);
});

test("recording focus credits captured minutes and maintains streak once per day", () => {
  const at = new Date(2026, 11, 16, 10).getTime();
  let stats = Core.recordFocusSession({ date: "2026-12-16", sessions: 0, focusMinutes: 0, streak: 2, lastFocusDay: "2026-12-15" }, 25, at);
  assert.deepEqual(stats, {
    date: "2026-12-16", sessions: 1, focusMinutes: 25, streak: 3, lastFocusDay: "2026-12-16",
    cycleSessions: 1, creditedPhases: [], history: { "2026-12-16": { sessions: 1, focusMinutes: 25 } }, hourBuckets: Array.from({length:24},(_,h)=>h===10?25:0), hourHistory: { "2026-12-16": Array.from({length:24},(_,h)=>h===10?25:0) },
  });
  stats = Core.recordFocusSession(stats, 50, at + 1000);
  assert.equal(stats.sessions, 2);
  assert.equal(stats.focusMinutes, 75);
  assert.equal(stats.streak, 3);
});

test("timer state sanitization bounds remaining time and running deadlines", () => {
  const state = Core.sanitizeTimerState({ mode: "nope", running: true, endTime: "bad", remainingMs: 999999999, sessionDurationSec: 60 }, Core.DEFAULT_SETTINGS);
  assert.equal(state.mode, "focus");
  assert.equal(state.running, false);
  assert.equal(state.remainingMs, 60000);
  assert.equal(Core.sanitizeTimerState("bad", Core.DEFAULT_SETTINGS), null);
});

test("expired focus advances before alerts and records stats", () => {
  const start = new Date(2026, 11, 16, 9).getTime();
  const state = { mode: "focus", running: true, endTime: start + 1000, remainingMs: 1000, sessionDurationSec: 1500, creditedFocusMin: 25 };
  const result = Core.advanceExpiredTimer(state, Core.DEFAULT_SETTINGS, { date: "2026-12-16", sessions: 0, focusMinutes: 0, streak: 0, lastFocusDay: null }, start + 2000);
  assert.equal(result.changed, true);
  assert.equal(result.completed.length, 1);
  assert.equal(result.stats.sessions, 1);
  assert.equal(result.stats.focusMinutes, 25);
  assert.equal(result.state.mode, "short");
  assert.equal(result.state.running, true); // auto-start breaks default
});

test("long break cadence and skip target respect completed sessions", () => {
  assert.equal(Core.nextModeAfterFocus(3, 4), "short");
  assert.equal(Core.nextModeAfterFocus(4, 4), "long");
  assert.equal(Core.skipTargetMode("focus", 4, 4), "long");
  assert.equal(Core.skipTargetMode("short", 4, 4), "focus");
});

test("catch-up chains auto-started phases deterministically and is bounded", () => {
  const settings = { ...Core.DEFAULT_SETTINGS, focusMin: 1, shortMin: 1, longMin: 1, autoStartBreaks: true, autoStartFocus: true };
  const start = new Date(2026, 11, 16, 9).getTime();
  const state = { mode: "focus", running: true, endTime: start, remainingMs: 0, sessionDurationSec: 60, creditedFocusMin: 1 };
  const result = Core.advanceExpiredTimer(state, settings, null, start + 5 * 60 * 1000, 20);
  assert.equal(result.completed.length, 6); // focus/break alternating through the boundary
  assert.equal(result.stats.sessions, 3);
  const bounded = Core.advanceExpiredTimer(state, settings, null, start + 365 * 864e5, 25);
  // Callers cannot raise the anti-phantom bound: one cycle (4 sessions)
  // of transitions at most, however long the absence.
  assert.equal(bounded.completed.length, 8);
  assert.equal(bounded.truncated, true);
});

test("non-auto-start catch-up stops at the next full phase", () => {
  const settings = { ...Core.DEFAULT_SETTINGS, autoStartBreaks: false };
  const now = Date.now();
  const result = Core.advanceExpiredTimer(
    { mode: "focus", running: true, endTime: now - 1000, remainingMs: 0, sessionDurationSec: 1500, creditedFocusMin: 25 },
    settings, null, now,
  );
  assert.equal(result.state.mode, "short");
  assert.equal(result.state.running, false);
  assert.equal(result.state.remainingMs, 5 * 60 * 1000);
});

test("remaining time derives from deadline and pause cannot gain time", () => {
  const state = { running: true, endTime: 10000, remainingMs: 9000 };
  assert.equal(Core.remainingMsAt(state, 2500), 7500);
  assert.equal(Core.remainingMsAt({ ...state, running: false, remainingMs: 7500 }, 999999), 7500);
  assert.equal(Core.formatTime(0), "00:00");
  assert.equal(Core.formatTime(61), "01:01");
  assert.equal(Core.formatTime(90 * 60), "90:00");
});

test("shortcut scoping ignores modifiers, typing, interactive focus, overlays, repeats", () => {
  const base = { code: "Space", key: " " };
  assert.equal(Core.shouldHandleShortcut(base, {}), true);
  assert.equal(Core.shouldHandleShortcut({ ...base, ctrlKey: true }, {}), false);
  assert.equal(Core.shouldHandleShortcut({ ...base, metaKey: true }, {}), false);
  assert.equal(Core.shouldHandleShortcut({ ...base, altKey: true }, {}), false);
  assert.equal(Core.shouldHandleShortcut({ ...base, repeat: true }, {}), false);
  assert.equal(Core.shouldHandleShortcut(base, { editable: true }), false);
  assert.equal(Core.shouldHandleShortcut(base, { interactive: true }), false);
  assert.equal(Core.shouldHandleShortcut(base, { modalOpen: true }), false);
  assert.equal(Core.shouldHandleShortcut(base, { menuOpen: true }), false);
  assert.equal(Core.shouldHandleShortcut({ code: "KeyR", key: "R" }, {}), true);
  assert.equal(Core.shouldHandleShortcut({ code: "KeyX", key: "x" }, {}), false);
});

test("safe storage survives throwing and malformed storage", () => {
  const throwing = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("quota"); }, removeItem() { throw new Error("blocked"); } };
  const safe = Core.createSafeStorage(throwing);
  assert.equal(safe.get("x"), null);
  assert.equal(safe.set("x", "y"), false);
  assert.equal(safe.setJSON("x", { a: 1 }), false);
  assert.deepEqual(safe.getJSON("x", { fallback: true }), { fallback: true });
  const malformed = Core.createSafeStorage(memoryStorage({ x: "{bad" }));
  assert.equal(malformed.getJSON("x", 42), 42);
});

test("legacy storage migrates once without overwriting new data", () => {
  const storage = memoryStorage({
    "focusflow.settings": JSON.stringify({ focusMin: 40 }),
    "focusflow.tasks": JSON.stringify([{ id: "1", text: "Legacy" }]),
    "focusforge.theme": "light",
    "focusflow.theme": "dark",
  });
  const migrated = Core.migrateLegacyStorage(storage);
  assert.deepEqual(migrated.sort(), ["settings", "tasks"]);
  assert.equal(JSON.parse(storage.map.get("focusforge.settings")).focusMin, 40);
  assert.equal(storage.map.get("focusforge.theme"), "light");
  assert.equal(storage.map.has("focusflow.settings"), false);
  assert.deepEqual(Core.migrateLegacyStorage(storage), []);
});

test("performance: core catch-up and sanitization stay fast under load", () => {
  const started = performance.now();
  const manyTasks = Array.from({ length: 5000 }, (_, i) => ({ id: String(i), text: `Task ${i}` }));
  for (let i = 0; i < 200; i++) Core.sanitizeTasks(manyTasks);
  const settings = { ...Core.DEFAULT_SETTINGS, focusMin: 1, shortMin: 1, autoStartFocus: true };
  for (let i = 0; i < 200; i++) {
    Core.advanceExpiredTimer(
      { mode: "focus", running: true, endTime: 0, remainingMs: 0, sessionDurationSec: 60, creditedFocusMin: 1 },
      settings, null, 10 * 60 * 1000, 20,
    );
  }
  assert.ok(performance.now() - started < 3000, "core operations should remain comfortably interactive");
});
