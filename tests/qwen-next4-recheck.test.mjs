import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Core = require("../core.js");
const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

test("completed phase credit is idempotent across a partial write", () => {
  const settings = Core.DEFAULT_SETTINGS;
  const end = Date.now() - 1000;
  const state = { ...Core.freshTimerState("focus", settings, "a"), running: true, started: true, endTime: end, remainingMs: 0 };
  const first = Core.advanceExpiredTimer(state, settings, Core.sanitizeStats(null), Date.now());
  assert.equal(first.stats.sessions, 1);
  // Stats were saved but the timer write was lost: advancing the same
  // expired phase against the saved stats must not credit it again.
  const second = Core.advanceExpiredTimer(state, settings, first.stats, Date.now());
  assert.equal(second.stats.sessions, 1);
  assert.equal(second.stats.focusMinutes, first.stats.focusMinutes);
  assert.equal(second.completed[0].alreadyCredited, true);
  const tasks = Core.creditCompletedTasks([{ id: "a", text: "A" }], second.completed);
  assert.equal(tasks[0].focusSessions, 0);
});

test("import requires a complete identified FocusForge backup", () => {
  assert.equal(Core.parseImport({ tasks: [] }), null);
  assert.equal(Core.parseImport({ app: "FocusForge", version: 999, settings: {}, tasks: [], stats: {}, theme: "dark" }), null);
  assert.equal(Core.parseImport({ app: "FocusForge", version: 2, settings: {}, tasks: [] }), null);
  assert.ok(Core.parseImport({ app: "FocusForge", version: 1, settings: {}, tasks: [] }));
  assert.ok(Core.parseImport({ app: "FocusForge", version: 2, settings: {}, tasks: [], stats: {}, theme: "light" }));
});

test("quarantine preserves each distinct corrupt value", () => {
  const map = new Map([["k", "CORRUPT-1"]]);
  const storage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
  assert.equal(Core.quarantineCorruptValue(storage, "k"), true);
  map.set("k", "CORRUPT-2-NEWER");
  assert.equal(Core.quarantineCorruptValue(storage, "k"), true);
  assert.equal(map.get("k.corrupt-backup"), "CORRUPT-1");
  assert.equal(map.get("k.corrupt-backup-2"), "CORRUPT-2-NEWER");
});

test("sanitizers: valid tasks after invalid ones, future history, surrogates", () => {
  const tasks = Core.sanitizeTasks([...Array(500).fill(null), { id: "real", text: "Real" }]);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].id, "real");
  const stats = Core.sanitizeStats({
    date: Core.localDateKey(), sessions: 1, focusMinutes: 25,
    history: { "2999-01-01": { sessions: 9, focusMinutes: 9 } },
  });
  assert.equal(stats.history["2999-01-01"], undefined);
  const cleaned = Core.cleanText(`${"a".repeat(119)}😀b`, 120);
  assert.equal([...cleaned].length, 120);
  assert.ok(!/[\uD800-\uDBFF]$/.test(cleaned));
});

test("wiring: clock reset, undo invalidation, stale confirm, deselect, SW shell", () => {
  const app = read("app.js");
  assert.match(app, /function applyTimerState[\s\S]{0,120}lastTickAt = 0/);
  assert.match(app, /function applyImportedData\(imported\) \{\s*\n\s*hideUndo\(\)/);
  assert.match(app, /phaseIdentity\(\) !== identity/);
  assert.match(app, /selected === null && storage\.get\(KEYS\.selectedTask\) !== null/);
  assert.match(app, /freshTimerState\(timerState\.mode, settings, timerState\.taskId\)/);
  const sw = read("sw.js");
  assert.match(sw, /"locale-en\.js"/);
  assert.match(sw, /focusforge-v16/);
});
