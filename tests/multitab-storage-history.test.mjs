import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => readFileSync(join(root, name), "utf8");
const app = read("app.js");
const guide = read("guide.js");
const sw = read("sw.js");
const css = read("style.css");

test("multi-tab deletions and clear-all are adopted, never resurrected", () => {
  // A removed key adopts empty/default state, not the stale in-memory copy.
  assert.match(app, /function adoptExternalState\(\)/);
  assert.match(app, /const parseExternal = \(raw, fallback, isValidShape\) => \{\s*\n\s*if \(raw === null\) return \{ ok: true, value: fallback \};/);
  assert.doesNotMatch(app, /getJSON\(KEYS\.tasks, tasks\)/);
  assert.doesNotMatch(app, /getJSON\(KEYS\.settings, settings\)/);
  // Storage events and every mutation adopt first.
  assert.match(app, /window\.addEventListener\("storage", \(event\) => \{[\s\S]*?adoptExternalState\(\);/);
  for (const fn of ["addTask", "toggleTask", "deleteTask", "clearCompletedTasks", "selectTask"]) {
    const body = app.slice(app.indexOf(`function ${fn}(`));
    assert.match(body.slice(0, 200), /adoptExternalState\(\)/, `${fn} adopts external state`);
  }
  // Timer actions aimed at stale state abort after adoption.
  assert.match(app, /function startTimer\(\) \{\s*\n\s*if \(adoptExternalState\(\)\.timer\)/);
  assert.match(app, /function pauseTimer\(\) \{\s*\n\s*if \(adoptExternalState\(\)\.timer\)/);
  // Expiry credited in another tab is not credited twice here.
  assert.match(app, /const external = adoptExternalState\(\);\s*\n\s*if \(external\.timer && !\(timerState\.running/);
  // Undo merges into the current list instead of restoring a snapshot.
  assert.doesNotMatch(app, /tasks = previous;/);
  assert.match(app, /removed\.filter\(\(t\) => !present\.has\(t\.id\)\)/);
  // Clear-all does not immediately rewrite a timer key over the clear.
  assert.match(app, /lastPersistedTimerFingerprint = timerFingerprint\(timerState\);\s*\n\s*hideUndo\(\);/);
  assert.match(app, /let removedAll = true;/);
  assert.match(app, /some saved data could not be removed and may reappear on reload/);
});

test("blocked or full storage is reported honestly every time", () => {
  // Warning re-arms after success or dismissal.
  assert.match(app, /if \(ok\) \{ storageWarningShown = false; return true; \}/);
  assert.match(app, /storageWarningShown = false; \/\/ A later failure warns again\./);
  // Settings save stays open and does not claim success when unsaved.
  assert.match(app, /Settings could not be saved because storage is unavailable or full\./);
  assert.match(app, /Settings changed in another tab, so this form was refreshed/);
  // Task add and import announce unsaved state.
  assert.match(app, /Task added on screen but could not be saved\./);
  assert.match(app, /could not be fully saved\. It may be lost on reload/);
  // Unpreserved corrupt originals are never overwritten.
  assert.match(app, /const unpreservedCorruptKeys = new Set\(\);/);
  assert.match(app, /could not preserve a corrupt saved value or save new changes over it/);
  assert.match(app, /will not overwrite the original until storage is freed/);
  // Blocked localStorage getter cannot kill boot.
  assert.match(app, /try \{ rawStorage = window\.localStorage; \} catch \{ rawStorage = null; \}/);
  // Dropped invalid records are preserved and reported, isolated per record.
  assert.match(app, /noteDroppedRecords\(KEYS\.tasks, "some task records"\)/);
  assert.match(app, /noteDroppedRecords\(KEYS\.stats, "some history records"\)/);
});

test("overlay history: Back closes confirm/menu/settings/guide, never leaves", () => {
  // Overlay-to-overlay transitions replace the single entry.
  assert.match(app, /window\.history\.replaceState\(\{ focusforgeOverlay: name \}/);
  assert.match(app, /closeMenu\(\{ returnFocus: false, keepHistory: true \}\)/);
  assert.match(guide, /window\.history\.replaceState\(\{ focusforgeOverlay: "guide" \}/);
  // Confirm owns an entry; Back cancels it and restores any underlying one.
  assert.match(app, /pushOverlayHistory\("confirm"\);/);
  assert.match(app, /closeConfirm\(false, \{ fromPopState: true \}\)/);
  assert.match(app, /if \(fromPopState\) \{\s*\n\s*if \(underlying\) pushOverlayHistory\(underlying\);/);
});

test("shortcuts never fire behind the guide", () => {
  assert.match(app, /modalOpen: guideOpen/);
  assert.match(app, /document\.querySelector\("\.arj-guide-backdrop"\)/);
  assert.match(app, /if \(!els\.settingsModal\.hidden \|\| !els\.confirmModal\.hidden\) return;\s*\n\s*closeMenu\(\{ returnFocus: false, keepHistory: true \}\);/);
});

test("service worker only touches FocusForge caches and shell files", () => {
  assert.match(sw, /key\.startsWith\("focusforge-"\) && key !== CACHE/);
  assert.doesNotMatch(sw, /keys\.filter\(\(key\) => key !== CACHE\)/);
  assert.match(sw, /const cache = await caches\.open\(CACHE\);\s*\n\s*return cache\.match\(request, \{ ignoreSearch: true \}\);/);
  assert.doesNotMatch(sw, /caches\.match\(/);
  assert.match(sw, /if \(!isShellRequest\(url\)\) return;/);
  // Missing binary icons stay optional/best-effort.
  assert.match(sw, /Promise\.allSettled\(OPTIONAL_SHELL\.map\(\(asset\) => cache\.add\(asset\)\)\)/);
});

test("brand and footer touch targets are at least 44px", () => {
  assert.match(css, /\.brand \{\s*\n\s*display: flex;\s*\n\s*align-items: center;\s*\n\s*min-height: 44px;/);
  assert.match(css, /\.footer a \{\s*\n\s*display: inline-flex; align-items: center; min-height: 44px;/);
});

test("live backward clock jump does not extend a running phase", () => {
  assert.match(app, /if \(lastTickAt && now < lastTickAt - 1000 && timerState\.endTime\) \{\s*\n\s*timerState\.endTime \+= now - lastTickAt;/);
});
