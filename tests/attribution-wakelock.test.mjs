import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const Core = createRequire(import.meta.url)(join(root, "core.js"));
const app = readFileSync(join(root, "app.js"), "utf8");
const html = readFileSync(join(root, "index.html"), "utf8");
const guide = readFileSync(join(root, "GUIDE.md"), "utf8");
const guideJs = readFileSync(join(root, "guide.js"), "utf8");

test("per-task attribution fields are sanitized and clamped", () => {
  const [a, b] = Core.sanitizeTasks([
    { id: "a", text: "A", focusMinutes: 999999999, focusSessions: -3 },
    { id: "b", text: "B", focusMinutes: "x", focusSessions: 2.6 },
    { id: "c", text: "C" },
  ]);
  assert.equal(a.focusMinutes, 10000000);
  assert.equal(a.focusSessions, 0);
  assert.equal(b.focusMinutes, 0);
  assert.equal(b.focusSessions, 3);
  assert.equal(Core.sanitizeTasks([{ id: "c", text: "C" }])[0].focusMinutes, 0);
});

test("creditCompletedTasks credits only captured focus tasks, bounded", () => {
  const tasks = [
    { id: "a", text: "A", focusMinutes: 25, focusSessions: 1 },
    { id: "b", text: "B", focusMinutes: 0, focusSessions: 0 },
  ];
  const out = Core.creditCompletedTasks(tasks, [
    { mode: "focus", taskId: "a", creditedFocusMin: 25 },
    { mode: "focus", taskId: "a", creditedFocusMin: 9999 },
    { mode: "short", taskId: "b", creditedFocusMin: 5 },
    { mode: "focus", taskId: "deleted", creditedFocusMin: 25 },
    { mode: "focus", taskId: null, creditedFocusMin: 25 },
    "junk",
  ]);
  assert.equal(out[0].focusMinutes, 25 + 25 + 90);
  assert.equal(out[0].focusSessions, 3);
  assert.equal(out[1].focusMinutes, 0);
  assert.deepEqual(Core.creditCompletedTasks(tasks, "junk").map((t) => t.focusMinutes), [25, 0]);
});

test("catch-up carries attribution through breaks into auto-started focus only", () => {
  const settings = { ...Core.DEFAULT_SETTINGS, focusMin: 1, shortMin: 1, longMin: 1, autoStartBreaks: true, autoStartFocus: true, sessionsBeforeLong: 2 };
  const start = Date.now();
  const state = { ...Core.freshTimerState("focus", settings, "task-a"), running: true, started: true, endTime: start + 1000, remainingMs: 1000, sessionDurationSec: 60, creditedFocusMin: 1 };
  // 2.5 minutes later: focus, short break, focus completed; in long break.
  const result = Core.advanceExpiredTimer(state, settings, null, start + 150000);
  const focusDone = result.completed.filter((c) => c.mode === "focus");
  assert.equal(focusDone.length, 2);
  assert.ok(focusDone.every((c) => c.taskId === "task-a"));
  assert.equal(result.state.mode, "long");
  assert.equal(result.state.taskId, "task-a");
  const credited = Core.creditCompletedTasks([{ id: "task-a", text: "A" }], result.completed);
  assert.equal(credited[0].focusMinutes, 2);
  assert.equal(credited[0].focusSessions, 2);

  // Without auto-start focus, the paused focus phase captures at Start: null.
  const manual = { ...settings, autoStartFocus: false };
  const breakState = { ...Core.freshTimerState("short", manual, "task-a"), running: true, started: true, endTime: start + 1000, remainingMs: 1000 };
  const afterBreak = Core.advanceExpiredTimer(breakState, manual, null, start + 2000);
  assert.equal(afterBreak.state.mode, "focus");
  assert.equal(afterBreak.state.running, false);
  assert.equal(afterBreak.state.taskId, null);

  // Hostile persisted taskId is cleaned.
  const hostile = Core.sanitizeTimerState({ mode: "focus", taskId: "a\u202Eb" }, settings, start);
  assert.equal(hostile.taskId, "ab");
});

test("export v2 round-trips attribution; v1 imports default to zero", () => {
  const exported = Core.buildExport({
    settings: { keepScreenAwake: false },
    tasks: [{ id: "a", text: "A", focusMinutes: 75, focusSessions: 3 }],
    selectedTaskId: "a",
    stats: { date: Core.localDateKey(), sessions: 3, focusMinutes: 75, history: { [Core.localDateKey()]: { sessions: 3, focusMinutes: 75 } } },
  });
  assert.equal(exported.version, 2);
  const imported = Core.parseImport(JSON.parse(JSON.stringify(exported)));
  assert.equal(imported.tasks[0].focusMinutes, 75);
  assert.equal(imported.tasks[0].focusSessions, 3);
  assert.equal(imported.settings.keepScreenAwake, false);
  const v1 = Core.parseImport({ app: "FocusForge", version: 1, tasks: [{ id: "x", text: "Old" }], settings: {} });
  assert.equal(v1.tasks[0].focusMinutes, 0);
  assert.equal(v1.settings.keepScreenAwake, true);
});

function fakeSentinel() {
  const listeners = [];
  return {
    released: false,
    releaseCalls: 0,
    addEventListener(type, fn) { if (type === "release") listeners.push(fn); },
    fireRelease() { this.released = true; listeners.forEach((fn) => fn()); },
    release() { this.releaseCalls += 1; this.fireRelease(); return Promise.resolve(); },
  };
}

test("wake lock: acquire, system release, reacquire, manual release", async () => {
  let wanted = true;
  const sentinels = [];
  const changes = [];
  const ctl = Core.createWakeLockController({
    navigator: { wakeLock: { request: async () => { const s = fakeSentinel(); sentinels.push(s); return s; } } },
    document: { visibilityState: "visible" },
    isWanted: () => wanted,
    onChange: (held) => changes.push(held),
  });
  assert.equal(await ctl.sync(), true);
  assert.equal(ctl.held, true);
  assert.equal(await ctl.sync(), true);
  assert.equal(sentinels.length, 1); // no duplicate request while held
  sentinels[0].fireRelease(); // browser released it (page hidden / battery)
  assert.equal(ctl.held, false);
  assert.equal(await ctl.sync(), true); // visibility return re-requests
  assert.equal(sentinels.length, 2);
  wanted = false;
  assert.equal(await ctl.sync(), false);
  assert.equal(sentinels[1].releaseCalls, 1);
  assert.equal(ctl.held, false);
  assert.equal(changes.at(-1), false);
});

test("wake lock: late-resolving request after stop is released, no zombie", async () => {
  let wanted = true;
  let resolveRequest;
  const sentinel = fakeSentinel();
  const ctl = Core.createWakeLockController({
    navigator: { wakeLock: { request: () => new Promise((r) => { resolveRequest = () => r(sentinel); }) } },
    document: { visibilityState: "visible" },
    isWanted: () => wanted,
  });
  const pendingSync = ctl.sync();
  wanted = false;
  ctl.release(); // timer paused before the request resolved
  resolveRequest();
  assert.equal(await pendingSync, false);
  assert.equal(sentinel.releaseCalls, 1);
  assert.equal(ctl.held, false);
});

test("wake lock: unsupported, hidden, and rejected requests fall back silently", async () => {
  const unsupported = Core.createWakeLockController({ navigator: {}, document: { visibilityState: "visible" }, isWanted: () => true });
  assert.equal(unsupported.supported(), false);
  assert.equal(await unsupported.sync(), false);

  let requests = 0;
  const hidden = Core.createWakeLockController({
    navigator: { wakeLock: { request: async () => { requests += 1; return fakeSentinel(); } } },
    document: { visibilityState: "hidden" },
    isWanted: () => true,
  });
  assert.equal(await hidden.sync(), false);
  assert.equal(requests, 0);

  const rejected = Core.createWakeLockController({
    navigator: { wakeLock: { request: async () => { throw new Error("NotAllowedError"); } } },
    document: { visibilityState: "visible" },
    isWanted: () => true,
  });
  assert.equal(await rejected.sync(), false);
  assert.equal(rejected.held, false);
});

test("app wiring: capture at start, credit on completion, wake lock cleanup", () => {
  assert.match(app, /timerState\.mode === "focus" && !timerState\.started/);
  assert.match(app, /timerState\.taskId = selectedTaskId/);
  assert.equal((app.match(/creditCompletedTasks\(tasks, advanced\.completed\)/g) || []).length, 2);
  assert.match(app, /createWakeLockController/);
  assert.match(app, /wakeLock\.release\(\)/);
  assert.match(html, /id="set-wakelock"/);
  assert.match(html, /id="wake-lock-status"/);
  assert.match(guide, /per-task|task.*focus minutes/i);
  assert.match(guide, /Keep screen awake/);
  assert.match(guideJs, /Keep screen awake/);
  assert.match(html, /press Start to focus without a task/);
  assert.match(html, /Tap a task to work on it/);
  assert.match(html, /github\.com\/ARJ-CODEX"/); // icon link only, no duplicate text link
});
