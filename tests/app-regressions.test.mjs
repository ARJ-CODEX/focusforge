import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => readFileSync(join(root, name), "utf8");
const html = read("index.html");
const app = read("app.js");
const core = read("core.js");
const css = read("style.css");
const readme = read("README.md");
const license = read("LICENSE");
const sw = read("sw.js");

test("brand and language rules: English, FORGE only, proprietary A.R.J license", () => {
  for (const [name, text] of Object.entries({ html, app, css, readme, license })) {
    assert.doesNotMatch(text, /FocusFlow|focusflow(?!e)/, `${name} must not show legacy branding`);
    assert.doesNotMatch(text, /ARJO/, `${name} must not mix ARJO into a FORGE app`);
    assert.doesNotMatch(text, /[\u0600-\u06FF]/, `${name} must be English`);
  }
  assert.match(core, /LEGACY_KEYS/); // Invisible migration keys only; never visible branding.
  assert.match(license, /A\.R\.J Proprietary License/);
  assert.match(license, /All rights reserved/);
  assert.doesNotMatch(license, /You MAY|free to use|Brand License \(FBL\)/i);
  assert.match(readme, /A\.R\.J Proprietary License/);
  assert.doesNotMatch(readme, /PRs welcome|Contributions are welcome|focusflow/);
});

test("completion records/transitions before best-effort alerts", () => {
  const complete = app.slice(app.indexOf("function completeExpiredTimer"), app.indexOf("function catchUpTimer"));
  assert.ok(complete.indexOf("persistStats()") < complete.indexOf("playChime()"));
  assert.ok(complete.indexOf("applyTimerState()") < complete.indexOf("void notify"));
  assert.match(app, /showNotification/);
  assert.match(app, /catch \{\s*return false;/);
});

test("timer persistence, visibility catch-up, and unload persistence are wired", () => {
  assert.match(app, /KEYS\.timer/);
  assert.match(app, /advanceExpiredTimer/);
  assert.match(app, /visibilitychange/);
  assert.match(app, /beforeunload/);
  assert.match(app, /pagehide/);
  assert.match(app, /remainingMs = Core\.remainingMsAt\(timerState\)/);
});

test("settings changes cannot distort an in-progress session", () => {
  assert.match(app, /sessionDurationSec\/creditedFocusMin stay captured/);
  assert.match(core, /creditedFocusMin/);
  assert.doesNotMatch(app, /focusMinutes \+= settings\.focusMin/);
});

test("task rendering is XSS-inert and keyboard operable", () => {
  assert.match(app, /text\.textContent = task\.text/);
  assert.doesNotMatch(app, /innerHTML\s*=\s*`[^`]*\$\{task/);
  assert.match(app, /document\.createElement\("button"\)/);
  assert.match(app, /aria-pressed/);
  assert.match(css, /\.task-delete \{[^}]*opacity:\.78/s);
  assert.doesNotMatch(css, /\.task-delete \{[^}]*opacity:\s*0;/s);
});

test("menus, Back/Close, Escape, browser Back, and modal focus management exist", () => {
  for (const id of ["menu-btn", "app-menu", "menu-back", "menu-close", "settings-back", "settings-close"]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(app, /aria-expanded/);
  assert.match(app, /popstate/);
  assert.match(app, /event\.key === "Escape"/);
  assert.match(app, /event\.key === "Tab"/);
  assert.match(app, /lastFocusReturn/);
  assert.match(app, /menuFocusReturn/);
});

test("PWA manifest, SVG icon, and service worker are complete", () => {
  assert.ok(existsSync(join(root, "manifest.webmanifest")));
  assert.ok(existsSync(join(root, "icon.svg")));
  const manifest = JSON.parse(read("manifest.webmanifest"));
  assert.equal(manifest.name, "FocusForge");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.theme_color, "#0A0A0C");
  assert.match(html, /rel="manifest"/);
  assert.match(app, /serviceWorker\.register\("sw\.js"\)/);
  assert.match(sw, /notificationclick/);
  assert.match(sw, /request\.mode === "navigate"/);
  assert.match(sw, /focusforge-v16/);
});

test("theme follows system first and README claims match implementation", () => {
  assert.match(app, /prefers-color-scheme: light/);
  assert.match(readme, /first visit follows the system preference/);
  assert.match(readme, /share card/i);
  assert.match(readme, /arj-codex\.github\.io\/focusforge/);
  assert.match(readme, /progress ring/); // daily-goal ring is real in this build
});

test("glossy FORGE graphics and smooth compositor-friendly motion", () => {
  assert.match(css, /--gold-gradient/);
  assert.match(css, /--red-gradient/);
  assert.match(css, /--black-gradient/);
  assert.match(css, /@keyframes menu-in/);
  assert.match(css, /@keyframes modal-in/);
  assert.match(css, /@keyframes view-in/);
  assert.match(css, /transform: scaleX/);
  assert.doesNotMatch(css, /transition:\s*width/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(app, /requestAnimationFrame/);
  assert.match(app, /lastRenderedSecond/);
});

test("touch targets, focus visibility, and mobile input zoom protections", () => {
  assert.match(css, /\.icon-btn \{ width:44px; height:44px/);
  assert.match(css, /\.mode-btn \{ min-height:44px/);
  assert.match(css, /\.task-check \{\s*width:44px; height:44px/s);
  assert.match(css, /\.task-delete \{\s*width:44px; height:44px/s);
  assert.match(css, /:focus-visible/);
  assert.match(css, /\.task-input \{ min-height:48px; font-size:16px/);
  assert.match(css, /flex-wrap:wrap/);
});

test("audio unlocks on start and notification permission is guarded", () => {
  const start = app.slice(app.indexOf("function startTimer"), app.indexOf("function pauseTimer"));
  assert.match(start, /unlockAudio\(\)/);
  assert.match(start, /requestNotifications\(\)/);
  assert.match(app, /result\.catch/);
});

test("no runtime CDN dependencies break offline or privacy", () => {
  assert.doesNotMatch(html, /<script[^>]+src="https?:/);
  assert.doesNotMatch(html, /<link[^>]+href="https?:[^"]+\.css/);
  assert.doesNotMatch(app, /fetch\(|XMLHttpRequest|sendBeacon/);
});
