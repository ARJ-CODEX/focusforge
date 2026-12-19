import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => readFileSync(join(root, name), "utf8");

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => map.has(k) ? map.get(k) : null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}
function pngSize(name) {
  const buf = readFileSync(join(root, name));
  assert.equal(buf.toString("ascii", 1, 4), "PNG", `${name} must be a PNG`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test("hostile timer state: credited minutes, duration, and deadline are clamped", () => {
  const now = Date.now();
  const credited = Core.sanitizeTimerState(
    { mode: "focus", running: false, remainingMs: 60000, sessionDurationSec: 60, creditedFocusMin: 90 },
    Core.DEFAULT_SETTINGS, now,
  );
  assert.equal(credited.creditedFocusMin, 1);
  const farFuture = Core.sanitizeTimerState(
    { mode: "focus", running: true, endTime: now + 10 * 365 * 864e5, remainingMs: 1500000, sessionDurationSec: 1500, creditedFocusMin: 25 },
    Core.DEFAULT_SETTINGS, now,
  );
  assert.ok(farFuture.endTime <= now + 1500 * 1000);
  assert.ok(Core.remainingMsAt(farFuture, now) <= 1500 * 1000);
  const longBreak = Core.sanitizeTimerState(
    { mode: "short", running: false, remainingMs: 99999999, sessionDurationSec: 99999, creditedFocusMin: 90 },
    Core.DEFAULT_SETTINGS, now,
  );
  assert.equal(longBreak.sessionDurationSec, 30 * 60);
  assert.equal(longBreak.creditedFocusMin, 0);
  // Clock jumps backwards: remaining never exceeds the session length.
  assert.equal(Core.remainingMsAt({ running: true, endTime: now + 99999999, sessionDurationSec: 1500 }, now), 1500000);
});

test("streak survives a future last-focus day (clock or timezone change)", () => {
  const stats = Core.sanitizeStats(
    { date: "2026-12-16", sessions: 1, focusMinutes: 25, streak: 5, lastFocusDay: "2026-12-17" },
    "2026-12-16",
  );
  assert.equal(stats.streak, 5);
});

test("long-break cycle counts cycle sessions, resets after long break, survives midnight", () => {
  const settings = { ...Core.DEFAULT_SETTINGS, autoStartBreaks: false, autoStartFocus: false };
  let stats = Core.sanitizeStats({ date: "2026-12-16", sessions: 7, focusMinutes: 175, cycleSessions: 3 }, "2026-12-16");
  const start = new Date(2026, 11, 16, 23, 30).getTime();
  // Fourth focus session of the cycle completes after midnight.
  const focus = { mode: "focus", running: true, endTime: start + 31 * 60000, remainingMs: 0, sessionDurationSec: 1500, creditedFocusMin: 25 };
  let result = Core.advanceExpiredTimer(focus, settings, stats, start + 32 * 60000);
  assert.equal(result.state.mode, "long");
  assert.equal(result.stats.cycleSessions, 4);
  assert.equal(result.stats.sessions, 1); // new local day counters
  assert.equal(result.stats.history["2026-12-16"].sessions, 7);
  // Completing the long break resets the cycle.
  const longBreak = { mode: "long", running: true, endTime: start + 50 * 60000, remainingMs: 0, sessionDurationSec: 900, creditedFocusMin: 0 };
  result = Core.advanceExpiredTimer(longBreak, settings, result.stats, start + 51 * 60000);
  assert.equal(result.state.mode, "focus");
  assert.equal(result.stats.cycleSessions, 0);
  // Skipping focus before the cycle is complete earns only a short break.
  assert.equal(Core.skipTargetMode("focus", 2, 4), "short");
  assert.equal(Core.skipTargetMode("focus", 4, 4), "long");
});

test("bounded catch-up truncates to a fresh paused focus instead of spinning", () => {
  const settings = { ...Core.DEFAULT_SETTINGS, focusMin: 1, shortMin: 1, longMin: 1, autoStartFocus: true, autoStartBreaks: true };
  const start = new Date(2026, 11, 16, 9).getTime();
  const state = { mode: "focus", running: true, endTime: start + 60000, remainingMs: 0, sessionDurationSec: 60, creditedFocusMin: 1 };
  const result = Core.advanceExpiredTimer(state, settings, null, start + 30 * 864e5);
  assert.equal(result.truncated, true);
  assert.equal(result.state.mode, "focus");
  assert.equal(result.state.running, false);
  assert.equal(result.state.remainingMs, 60000);
  assert.ok(result.completed.length <= 1000);
});

test("history is sanitized, bounded, and weekly view merges today", () => {
  const hostile = {};
  for (let i = 0; i < 500; i++) hostile[Core.shiftDateKey("2026-12-16", -i)] = { sessions: "x", focusMinutes: 99999999 };
  hostile["not-a-date"] = { sessions: 5, focusMinutes: 5 };
  hostile["2026-02-30"] = { sessions: 5, focusMinutes: 5 };
  const stats = Core.sanitizeStats({ date: "2026-12-16", sessions: 2, focusMinutes: 50, history: hostile }, "2026-12-16");
  assert.ok(Object.keys(stats.history).length <= Core.MAX_HISTORY_DAYS);
  assert.equal(stats.history["2026-12-16"].focusMinutes, 50);
  const week = Core.weeklyHistory(stats, "2026-12-16");
  assert.equal(week.length, 7);
  assert.equal(week[6].date, "2026-12-16");
  assert.equal(week[6].sessions, 2);
  // Lost counter fields are recovered from today's history entry.
  const recovered = Core.sanitizeStats({ date: "2026-12-16", history: { "2026-12-16": { sessions: 3, focusMinutes: 75 } } }, "2026-12-16");
  assert.equal(recovered.sessions, 3);
  assert.equal(recovered.focusMinutes, 75);
});

test("settings form validation reports errors instead of silently defaulting", () => {
  const bad = Core.validateSettingsInput({ focusMin: "", shortMin: "0", longMin: "61", sessionsBeforeLong: "2.5" });
  assert.equal(bad.settings, null);
  assert.deepEqual(Object.keys(bad.errors).sort(), ["focusMin", "longMin", "sessionsBeforeLong", "shortMin"]);
  const good = Core.validateSettingsInput({ focusMin: "50", shortMin: "10", longMin: "20", sessionsBeforeLong: "3", soundEnabled: false });
  assert.equal(good.settings.focusMin, 50);
  assert.equal(good.settings.soundEnabled, false);
  assert.equal(good.settings.notificationsEnabled, true);
  assert.equal(Core.sanitizeSettings({ soundEnabled: "yes" }).soundEnabled, true);
});

test("task text strips control and bidirectional-override characters", () => {
  const tasks = Core.sanitizeTasks([{ id: "1", text: "a\u202Eevil\u0007b\u2066c", createdAt: 99999999999999 }]);
  assert.equal(tasks[0].text, "aevilbc");
  assert.equal(tasks[0].createdAt, 0);
  assert.equal(Core.cleanText("  keep  spaces  "), "keep  spaces");
});

test("legacy migration preserves corrupt data and converts raw selected task ids", () => {
  const storage = memoryStorage({
    "focusflow.tasks": "{corrupt",
    "focusflow.selectedTask": "abc123",
    "focusflow.theme": "purple",
    "focusflow.settings": JSON.stringify({ focusMin: 40 }),
  });
  const migrated = Core.migrateLegacyStorage(storage);
  assert.deepEqual(migrated.sort(), ["selectedTask", "settings"]);
  assert.equal(storage.map.get("focusflow.tasks"), "{corrupt"); // only copy preserved
  assert.equal(storage.map.get("focusflow.theme"), "purple");
  assert.equal(JSON.parse(storage.map.get("focusforge.selectedTask")), "abc123");
});

test("export/import round-trips and hostile imports are sanitized", () => {
  const exported = Core.buildExport({
    settings: { focusMin: 50 },
    tasks: [{ id: "a", text: "<b>Task</b>", done: false }],
    selectedTaskId: "a",
    stats: { date: Core.localDateKey(), sessions: 2, focusMinutes: 100, streak: 3, lastFocusDay: Core.localDateKey() },
    theme: "light",
  });
  assert.equal(exported.app, "FocusForge");
  const imported = Core.parseImport(JSON.parse(JSON.stringify(exported)));
  assert.equal(imported.settings.focusMin, 50);
  assert.equal(imported.tasks[0].text, "<b>Task</b>"); // inert text, rendered via textContent
  assert.equal(imported.selectedTaskId, "a");
  assert.equal(imported.theme, "light");
  assert.equal(Core.parseImport({ app: "OtherApp", tasks: [] }), null);
  assert.equal(Core.parseImport("nope"), null);
  assert.equal(Core.parseImport({}), null);
  const hostile = Core.parseImport({ app: "FocusForge", version: 2, theme: "dark", stats: {}, tasks: [{ id: "x", text: "ok" }], selectedTaskId: "missing", settings: { focusMin: 9999 } });
  assert.equal(hostile.selectedTaskId, null);
  assert.equal(hostile.settings.focusMin, 90);
});

test("manifest and document head declare the real icon files exactly", () => {
  const manifest = JSON.parse(read("manifest.webmanifest"));
  const byPurpose = Object.fromEntries(manifest.icons.map((i) => [`${i.sizes}:${i.purpose}`, i]));
  assert.equal(byPurpose["192x192:any"].src, "icon-192.png");
  assert.equal(byPurpose["192x192:any"].type, "image/png");
  assert.equal(byPurpose["512x512:any"].src, "icon-512.png");
  assert.equal(byPurpose["512x512:maskable"].src, "icon-maskable-512.png");
  for (const icon of manifest.icons) assert.ok(existsSync(join(root, icon.src)), `${icon.src} exists`);
  assert.deepEqual(pngSize("icon-192.png"), { width: 192, height: 192 });
  assert.deepEqual(pngSize("icon-512.png"), { width: 512, height: 512 });
  assert.deepEqual(pngSize("icon-maskable-512.png"), { width: 512, height: 512 });
  assert.deepEqual(pngSize("apple-touch-icon.png"), { width: 180, height: 180 });
  const html = read("index.html");
  assert.match(html, /rel="icon" type="image\/png" sizes="192x192" href="icon-192\.png"/);
  assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="apple-touch-icon\.png"/);
  assert.match(html, /rel="icon" href="favicon\.ico"/);
  assert.doesNotMatch(html, /sizes="192x192" href="icon\.svg"/);
});

test("icon.svg is a small flat vector with no embedded raster and no white", () => {
  const svg = read("icon.svg");
  assert.doesNotMatch(svg, /data:image/);
  assert.doesNotMatch(svg, /#fff|#ffffff|white/i);
  assert.ok(statSync(join(root, "icon.svg")).size < 5000);
  assert.match(svg, /<rect/);
  assert.match(svg, /<circle/);
  assert.match(svg, /<path/);
});

test("service worker precaches the complete shell including guide and icons", () => {
  const sw = read("sw.js");
  const shell = sw; // required + optional precache lists
  for (const file of ["index.html", "style.css", "core.js", "app.js", "guide.js", "manifest.webmanifest",
    "icon.svg", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "favicon.ico"]) {
    assert.ok(shell.includes(`"${file}"`), `precache includes ${file}`);
    assert.ok(existsSync(join(root, file)), `${file} exists`);
  }
  assert.match(sw, /status: 503/); // offline navigation fallback response
  assert.match(sw, /cachePut/);
});

test("CSP, confirm/undo/history/data controls, and labelled switches exist", () => {
  const html = read("index.html");
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /script-src 'self'/);
  assert.match(html, /object-src 'none'/);
  for (const id of ["confirm-modal", "undo-toast", "week-bars", "cycle-dots", "ring-fill",
    "export-btn", "import-btn", "import-file", "clear-data-btn", "set-sound", "set-notifications",
    "guide-btn", "storage-warning", "clear-completed", "settings-error"]) {
    assert.match(html, new RegExp(`id="${id}"`), `missing #${id}`);
  }
  for (const id of ["set-autobreak", "set-autofocus", "set-sound", "set-notifications"]) {
    assert.match(html, new RegExp(`<label for="${id}">`), `switch label for ${id}`);
  }
  const app = read("app.js");
  assert.doesNotMatch(app, /innerHTML/);
  assert.match(app, /settingsFormDirty/);
  assert.match(app, /confirmDestructive/);
  assert.match(app, /pageshow/);
  assert.match(app, /serviceWorker\.ready/);
  assert.match(app, /icon: "icon-192\.png"/);
  assert.match(app, /osc\.onended/);
});

test("in-app guide is structured, complete, and in sync with GUIDE.md", () => {
  const guide = read("guide.js");
  const guideMd = read("GUIDE.md");
  assert.doesNotMatch(guide, /innerHTML|createElement\('style'\)|arj-guide-button/);
  assert.match(guide, /span\.textContent = part/);
  for (const heading of ["Start a focus session", "Timer behavior", "Tasks", "Statistics and streaks",
    "Settings", "Sound and notifications", "Navigation and keyboard",
    "Your data: export, import, and clear", "Install and offline use", "Troubleshooting", "Privacy and license"]) {
    assert.ok(guide.includes(heading), `guide.js has ${heading}`);
    assert.ok(guideMd.includes(`## ${heading}`), `GUIDE.md has ${heading}`);
  }
  assert.match(guideMd, /A\.R\.J/);
  assert.doesNotMatch(guideMd, /ARJO|[\u0600-\u06FF]/);
});

test("light-theme contrast and long task wrapping are protected", () => {
  const css = read("style.css");
  assert.match(css, /\[data-theme="light"\] \.phase-label \{ color: #7A4D00; \}/);
  assert.match(css, /\.task-text \{ white-space: normal; overflow-wrap: anywhere; \}/);
  assert.match(css, /\.arj-guide-panel/);
  assert.match(css, /\.week-bar/);
  assert.match(css, /\.cycle-dot\.done/);
});
