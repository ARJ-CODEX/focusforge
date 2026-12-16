import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => readFileSync(join(root, name), "utf8");

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test("three-day absence cannot fabricate 267 sessions or a fake streak", () => {
  const settings = { ...Core.DEFAULT_SETTINGS, autoStartBreaks: true, autoStartFocus: true };
  const start = new Date(2026, 0, 1, 12).getTime();
  const state = {
    mode: "focus", running: true, started: true, endTime: start,
    remainingMs: 0, sessionDurationSec: 1500, creditedFocusMin: 25,
  };
  const result = Core.advanceExpiredTimer(state, settings, null, start + 3 * 864e5);
  assert.ok(result.completed.length <= 8, `transitions bounded, got ${result.completed.length}`);
  assert.ok(result.completed.filter((c) => c.mode === "focus").length <= 4);
  assert.equal(result.truncated, true);
  assert.equal(result.state.mode, "focus");
  assert.equal(result.state.running, false);
  // Missed days mean no streak survives, and none is invented.
  assert.equal(result.stats.streak, 0);
  assert.equal(result.stats.sessions, 0); // today is three days later
  // Even 1-minute phases with both auto-starts stay within one cycle.
  const fast = { ...settings, focusMin: 1, shortMin: 1, longMin: 1 };
  const fastResult = Core.advanceExpiredTimer(
    { ...state, sessionDurationSec: 60, creditedFocusMin: 1 }, fast, null, start + 3 * 864e5,
  );
  assert.ok(fastResult.completed.length <= 8);
  assert.equal(fastResult.truncated, true);
  // A short absence still chains normally.
  const short = Core.advanceExpiredTimer(state, settings, null, start + 31 * 60000);
  assert.equal(short.truncated, false);
  assert.equal(short.completed.length, 3); // focus + break + focus
  assert.equal(short.state.mode, "short");
  assert.equal(short.state.running, true);
});

test("backward clock never wipes an earned streak", () => {
  const stats = {
    date: "2026-01-10", sessions: 2, focusMinutes: 50, streak: 5,
    lastFocusDay: "2026-01-10",
    history: { "2026-01-10": { sessions: 2, focusMinutes: 50 } },
  };
  const back = Core.recordFocusSession(stats, 25, new Date(2026, 0, 9, 12).getTime());
  assert.equal(back.streak, 5);
  assert.equal(back.lastFocusDay, "2026-01-10");
  assert.equal(back.sessions, 1); // the backward day counts its own session
  assert.equal(back.history["2026-01-10"].sessions, 2); // future day preserved
  // Clock returns: the future day's counters are adopted again, streak intact.
  const forward = Core.sanitizeStats(back, "2026-01-10");
  assert.equal(forward.sessions, 2);
  assert.equal(forward.streak, 5);
});

test("backward clock cannot extend a running phase beyond saved remaining", () => {
  const now = new Date(2026, 0, 10, 12).getTime();
  // Deadline is an hour ahead after the clock moved back, but only ten
  // minutes remained when the state was saved.
  const state = Core.sanitizeTimerState(
    { mode: "focus", running: true, endTime: now + 3600000, remainingMs: 600000, sessionDurationSec: 1500, creditedFocusMin: 25 },
    Core.DEFAULT_SETTINGS, now,
  );
  assert.equal(state.endTime, now + 600000);
  assert.equal(Core.remainingMsAt(state, now), 600000);
});

test("corrupt stored data is reported and quarantined, never silently dropped", () => {
  const storage = memoryStorage({ "focusforge.tasks": "{corrupt", "focusforge.stats": "[1,2" });
  const safe = Core.createSafeStorage(storage);
  const reported = [];
  assert.deepEqual(safe.getJSON("focusforge.tasks", [], (key, raw) => reported.push([key, raw])), []);
  assert.deepEqual(reported, [["focusforge.tasks", "{corrupt"]]);
  assert.equal(Core.quarantineCorruptValue(storage, "focusforge.tasks"), true);
  assert.equal(storage.map.get("focusforge.tasks.corrupt-backup"), "{corrupt");
  // First preserved copy wins; later junk cannot replace the evidence.
  storage.map.set("focusforge.tasks", "{newer junk");
  assert.equal(Core.quarantineCorruptValue(storage, "focusforge.tasks"), true);
  assert.equal(storage.map.get("focusforge.tasks.corrupt-backup"), "{corrupt");
  // App wiring: shape checks, quarantine, and a visible warning.
  const app = read("app.js");
  assert.match(app, /readStoredJSON\(KEYS\.tasks, \[\], "tasks", Array\.isArray\)/);
  assert.match(app, /quarantineCorruptValue\(window\.localStorage, key\)/);
  assert.match(app, /preserved as a backup copy/);
  assert.match(read("index.html"), /id="storage-warning-text"/);
});

test("multi-tab guard: stale tab cannot overwrite newer timer state", () => {
  const app = read("app.js");
  assert.match(app, /const tabId = /);
  assert.match(app, /stored\.updatedAt > timerSyncUpdatedAt && stored\.ownerId !== tabId/);
  assert.match(app, /persistTimer\(\{ guardStale: true, force: true \}\)/);
  assert.match(app, /window\.addEventListener\("storage"/);
  // Echo writes are suppressed by the fingerprint guard.
  assert.match(app, /fingerprint === lastPersistedTimerFingerprint/);
  // Core round-trips the sync metadata and clamps hostile values.
  const state = Core.sanitizeTimerState(
    { mode: "focus", running: false, remainingMs: 1000, sessionDurationSec: 1500, updatedAt: 123456789, ownerId: "tab-x" },
    Core.DEFAULT_SETTINGS, Date.now(),
  );
  assert.equal(state.updatedAt, 123456789);
  assert.equal(state.ownerId, "tab-x");
  const hostile = Core.sanitizeTimerState(
    { mode: "focus", updatedAt: "99999999999999999", ownerId: "a\u202Eb" },
    Core.DEFAULT_SETTINGS, Date.now(),
  );
  assert.equal(hostile.updatedAt, 0);
  assert.equal(hostile.ownerId, "ab");
});

test("skip can be undone with phase, remaining time, and cycle restored", () => {
  const app = read("app.js");
  const skip = app.slice(app.indexOf('els.skip.addEventListener'), app.indexOf('els.reset.addEventListener'));
  assert.match(skip, /const snapshot = \{/);
  assert.match(skip, /showUndo\("Phase skipped\."/);
  assert.match(skip, /timerState\.endTime = Date\.now\(\) \+ timerState\.remainingMs/);
  assert.match(skip, /Skip undone\. Previous phase restored\./);
});

test("undo toast pauses behind guide/dialogs instead of expiring unseen", () => {
  const app = read("app.js");
  assert.match(app, /function suspendUndo\(\)/);
  assert.match(app, /function resumeUndo\(\)/);
  assert.match(app, /focusforge:guide-closed/);
  assert.match(read("guide.js"), /focusforge:guide-closed/);
  const css = read("style.css");
  // Toast wraps within the viewport and stays below the guide layer.
  assert.match(css, /\.undo-toast \{\s*\n\s*width: min\(560px, calc\(100vw - 24px\)\);/);
  assert.match(css, /z-index: 70;/);
  assert.match(css, /\.arj-guide-backdrop \{\s*\n\s*position: fixed; inset: 0; z-index: 80;/);
});

test("service worker tolerates a missing optional icon", () => {
  const sw = read("sw.js");
  assert.match(sw, /const REQUIRED_SHELL = \[/);
  assert.match(sw, /const OPTIONAL_SHELL = \[/);
  assert.match(sw, /await cache\.addAll\(REQUIRED_SHELL\);/);
  assert.match(sw, /Promise\.allSettled\(OPTIONAL_SHELL\.map\(\(asset\) => cache\.add\(asset\)\)\)/);
  for (const file of ["index.html", "style.css", "core.js", "app.js", "guide.js", "manifest.webmanifest",
    "icon.svg", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "favicon.ico"]) {
    assert.ok(sw.includes(`"${file}"`), `precache lists ${file}`);
    assert.ok(existsSync(join(root, file)), `${file} exists`);
  }
  assert.match(sw, /ignoreSearch: true/);
});

test("ring/bar paint is throttled and no infinite animation runs", () => {
  const app = read("app.js");
  assert.match(app, /timestamp - lastRenderAt >= 50/);
  assert.match(app, /Math\.abs\(progress - lastProgress\) >= 0\.0005/);
  const css = read("style.css");
  assert.match(css, /\.timer-card\.running \.ring-bolt \{ animation: none; \}/);
});

test("small-screen and large-font overflow guards exist", () => {
  const css = read("style.css");
  assert.match(css, /grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
  assert.match(css, /grid-template-columns: repeat\(7, minmax\(0, 1fr\)\);/);
  assert.match(css, /\.mode-btn \{ flex: 1 1 0; min-width: 0;/);
  assert.match(css, /\.time-display \{ font-size: clamp\(2\.4rem, 17vw, 4\.4rem\);/);
  assert.match(css, /@media \(max-width: 360px\)/);
  assert.match(css, /\.task-input \{ flex: 1 1 140px; min-width: 0; \}/);
  assert.match(css, /overflow-wrap: anywhere;/);
});

test("notification and sound limits are stated honestly", () => {
  const html = read("index.html");
  assert.match(html, /id="alert-limits"/);
  assert.match(html, /cannot ring an\s*\n?\s*alarm while the browser or device is fully closed/);
  const app = read("app.js");
  assert.match(app, /Notifications are unavailable or blocked/);
  for (const doc of [read("GUIDE.md"), read("guide.js")]) {
    assert.match(doc, /cannot guarantee an alarm while the browser or device is fully closed/);
  }
});
