import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const app = readFileSync(join(root, "app.js"), "utf8");
const css = readFileSync(join(root, "style.css"), "utf8");

test("timer progress and ring are interpolated by rAF, not CSS transitions", () => {
  assert.match(app, /function renderLoop\(timestamp\)/);
  assert.match(app, /function startRenderLoop\(\)/);
  assert.match(app, /function stopRenderLoop\(\)/);
  // Ring and bar are written in the same render pass, gated by a sub-pixel
  // progress threshold so long phases do not repaint every frame.
  const render = app.slice(app.indexOf("function render()"), app.indexOf("function renderCycleDots"));
  assert.match(render, /Math\.abs\(progress - lastProgress\) >= 0\.0001/);
  assert.match(render, /els\.progress\.style\.transform/);
  assert.match(render, /els\.ring\.style\.strokeDashoffset/);
  assert.ok(render.indexOf("scaleX") < render.indexOf("strokeDashoffset"));
  // No transition fights the rAF writes while running; a single ease remains
  // for pause/reset/mode changes, and will-change is held only while moving.
  assert.doesNotMatch(css, /^\.progress-fill \{[^}]*transition:/ms);
  assert.doesNotMatch(css, /^\.ring-fill \{[^}]*transition:/ms);
  assert.match(css, /\.timer-card:not\(\.running\) \.progress-fill \{ transition: transform/);
  assert.match(css, /\.timer-card:not\(\.running\) \.ring-fill \{ transition: stroke-dashoffset/);
  assert.match(css, /\.timer-card\.running \.progress-fill \{ will-change: transform; \}/);
  assert.equal((css.match(/will-change/g) || []).length, 2); // comment + running rule
});

test("render loop lifecycle leaves no orphaned frames", () => {
  // Started from applyTimerState, stopped with the interval, on hide, and on
  // pagehide; restarted on pageshow/visibility return via catchUpTimer.
  assert.match(app, /render\(\);\s*\n\s*startRenderLoop\(\);/);
  assert.match(app, /function stopInterval\(\) \{[^}]*stopRenderLoop\(\);/s);
  const visibility = app.slice(app.indexOf("visibilitychange"), app.indexOf("window.addEventListener(\"focus\""));
  assert.match(visibility, /stopRenderLoop\(\)/);
  const pagehide = app.slice(app.indexOf("pagehide"), app.indexOf("document.addEventListener(\"keydown\""));
  assert.match(pagehide, /stopRenderLoop\(\)/);
  assert.match(app, /cancelAnimationFrame\(renderFrame\)/);
  // A synchronous rAF polyfill must not recurse.
  assert.match(app, /typeof timestamp === "number"/);
  // The expiry interval stays, so hidden-tab completion still works.
  assert.match(app, /setInterval\(tick, 250\)/);
});

test("reduced motion disables continuous timer animation", () => {
  assert.match(app, /matchMedia\("\(prefers-reduced-motion: reduce\)"\)/);
  // Loop refuses to start or continue under reduced motion, and render()
  // writes progress only when the displayed second changes.
  assert.match(app, /if \(!timerState\.running \|\| document\.hidden \|\| reducedMotion\(\)\) return;/);
  assert.match(app, /!reducedMotion\(\) && Math\.abs\(progress - lastProgress\)/);
  // Live OS setting changes are honored mid-session.
  assert.match(app, /reducedMotionQuery\.addEventListener\("change"/);
  // Smooth scrolling falls back to instant jumps.
  assert.match(app, /behavior: reducedMotion\(\) \? "auto" : "smooth"/);
  assert.doesNotMatch(app, /behavior: "smooth"/);
  // CSS: global kill-switch plus the infinite bolt pulse explicitly off.
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^}]*animation-duration:0\.01ms !important;/s);
  assert.match(css, /\.timer-card\.running \.ring-bolt[^{]*\{ animation: none !important; \}/);
});

test("no paint-heavy or replaying animations", () => {
  // No box-shadow keyframe pulse on the whole timer card.
  assert.doesNotMatch(css, /@keyframes pulse/);
  assert.doesNotMatch(css, /animation: pulse/);
  // Backdrop blur only on the modal overlay, not on every card.
  assert.equal((css.match(/(?<!-webkit-)backdrop-filter: blur/g) || []).length, 1);
  // No `transition: all` (animates layout properties by accident).
  assert.doesNotMatch(css, /transition:\s*all/);
  // Task rows do not replay their entrance on every list re-render; only the
  // newly added/restored row carries the enter class, consumed after render.
  assert.doesNotMatch(css, /\.task-item \{[^}]*animation:/s);
  assert.match(css, /\.task-item-enter \{ animation: fade-up/);
  assert.match(app, /enteredTaskId = task\.id;/);
  assert.match(app, /enteredTaskId = null; \/\/ Enter animation plays once/);
  // Hover lifts do not stick after a tap on touch devices.
  assert.match(css, /@media \(hover: none\)/);
});

test("interactive motion stays transform/opacity based", () => {
  for (const name of ["menu-in", "modal-in", "view-in", "toast-in", "fade-up", "fade-in", "bolt-pulse"]) {
    const block = css.match(new RegExp(`@keyframes ${name} \\{[^}]*\\}[^}]*\\}`));
    assert.ok(block, `${name} keyframes exist`);
    assert.doesNotMatch(block[0], /(width|height|top|left|margin|padding|box-shadow)\s*:/,
      `${name} must not animate layout/paint properties`);
  }
});
