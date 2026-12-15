import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const coreSource = readFileSync(join(root, "core.js"), "utf8");
const appSource = readFileSync(join(root, "app.js"), "utf8");
const html = readFileSync(join(root, "index.html"), "utf8");

class FakeClassList {
  constructor(owner) { this.owner = owner; }
  add(...names) { names.forEach((n) => this.owner._classes.add(n)); }
  remove(...names) { names.forEach((n) => this.owner._classes.delete(n)); }
  toggle(name, force) {
    const next = force === undefined ? !this.owner._classes.has(name) : Boolean(force);
    if (next) this.owner._classes.add(name); else this.owner._classes.delete(name);
    return next;
  }
  contains(name) { return this.owner._classes.has(name); }
}
class FakeElement {
  constructor(tagName = "div", id = "") {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this._classes = new Set();
    this.classList = new FakeClassList(this);
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.checked = false;
    this.offsetParent = {};
    this._text = "";
    this.ownerDocument = null;
  }
  get className() { return [...this._classes].join(" "); }
  set className(value) { this._classes = new Set(String(value).split(/\s+/).filter(Boolean)); }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
  set textContent(value) { this._text = String(value); this.children = []; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); if (name === "id") this.id = String(value); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatch(type, event = {}) {
    const evt = { target: this, preventDefault() {}, stopPropagation() {}, ...event };
    for (const fn of this.listeners.get(type) || []) fn(evt);
    return evt;
  }
  click() { this.dispatch("click"); }
  append(...children) { children.forEach((c) => this.appendChild(c)); }
  appendChild(child) {
    if (child?.isFragment) { [...child.children].forEach((c) => this.appendChild(c)); return child; }
    this.children.push(child); return child;
  }
  replaceChildren(...children) { this.children = []; this._text = ""; this.append(...children); }
  querySelectorAll(selector) {
    const all = [];
    const walk = (el) => { for (const child of el.children) { all.push(child); walk(child); } };
    walk(this);
    if (selector.includes("button")) return all.filter((el) => ["BUTTON", "INPUT", "A"].includes(el.tagName) && !el.disabled);
    return all;
  }
  closest(selector) {
    if (selector.includes("button") && this.tagName === "BUTTON") return this;
    if (selector.includes("[data-menu-action]") && this.dataset.menuAction) return this;
    return null;
  }
  contains(other) { return other === this || this.children.some((c) => c.contains?.(other)); }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  scrollIntoView() {}
}

function createHarness(initialStorage = {}) {
  const storageMap = new Map(Object.entries(initialStorage));
  const localStorage = {
    getItem: (k) => storageMap.has(k) ? storageMap.get(k) : null,
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };
  const elements = new Map();
  const documentListeners = new Map();
  const windowListeners = new Map();
  const document = {
    title: "",
    visibilityState: "visible",
    activeElement: null,
    body: new FakeElement("body"),
    documentElement: new FakeElement("html"),
    getElementById(id) {
      if (!elements.has(id)) {
        const tag = id.includes("input") || id.startsWith("set-") ? "input" : id.endsWith("btn") || id.includes("toggle") || id.includes("close") || id.includes("back") ? "button" : "div";
        const el = new FakeElement(tag, id);
        el.ownerDocument = document;
        elements.set(id, el);
      }
      return elements.get(id);
    },
    createElement(tag) { const el = new FakeElement(tag); el.ownerDocument = document; return el; },
    createDocumentFragment() { const el = new FakeElement("fragment"); el.isFragment = true; el.ownerDocument = document; return el; },
    querySelectorAll(selector) { return selector === ".mode-btn" ? modeButtons : []; },
    contains(el) { return Boolean(el) && [...elements.values()].some((candidate) => candidate === el || candidate.contains?.(el)); },
    addEventListener(type, fn) {
      if (!documentListeners.has(type)) documentListeners.set(type, []);
      documentListeners.get(type).push(fn);
    },
  };
  document.body.ownerDocument = document;
  document.documentElement.ownerDocument = document;
  // Pre-create every id in the real HTML so missing-id regressions surface.
  for (const match of html.matchAll(/id="([^"]+)"/g)) document.getElementById(match[1]);
  document.getElementById("app-menu").hidden = true;
  document.getElementById("settings-modal").hidden = true;
  const modeButtons = ["focus", "short", "long"].map((mode) => {
    const btn = new FakeElement("button"); btn.ownerDocument = document; btn.dataset.mode = mode; return btn;
  });
  let intervalCallback = null;
  const history = {
    state: null,
    pushState(state) { this.state = state; },
    back() {
      this.state = null;
      for (const fn of windowListeners.get("popstate") || []) fn({});
    },
  };
  const sandbox = {
    console, document, localStorage, history,
    navigator: {},
    location: { href: "http://localhost/", hostname: "localhost" },
    isSecureContext: false,
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (fn) => { fn(); return 1; },
    cancelAnimationFrame: () => {},
    setInterval: (fn) => { intervalCallback = fn; return 1; },
    clearInterval: () => { intervalCallback = null; },
    setTimeout, clearTimeout,
    Notification: class { static permission = "granted"; constructor() { throw new TypeError("Illegal constructor"); } },
    AudioContext: class {
      constructor() { this.state = "running"; this.currentTime = 0; this.destination = {}; }
      resume() { return Promise.resolve(); }
      createOscillator() { return { type: "", frequency: {}, connect: () => ({ connect: () => {} }), start() {}, stop() {} }; }
      createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: () => ({ connect: () => {} }) }; }
    },
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(coreSource, sandbox);
  vm.runInContext(appSource, sandbox);
  return { sandbox, document, elements, storageMap, documentListeners, windowListeners, getInterval: () => intervalCallback };
}

test("DOM smoke: boot, menu/back, settings focus, task add, shortcut scoping", () => {
  const h = createHarness();
  const $ = (id) => h.document.getElementById(id);
  assert.equal($("time-display").textContent, "25:00");
  assert.equal($("menu-btn").getAttribute("aria-expanded"), null);

  $("menu-btn").click();
  assert.equal($("app-menu").hidden, false);
  assert.equal($("menu-btn").getAttribute("aria-expanded"), "true");
  assert.equal(h.document.activeElement, $("menu-close"));
  $("menu-back").click();
  assert.equal($("app-menu").hidden, true);

  $("settings-btn").click();
  assert.equal($("settings-modal").hidden, false);
  assert.equal(h.document.activeElement, $("settings-back"));
  const keydown = h.documentListeners.get("keydown")[0];
  keydown({ key: "Escape", target: $("settings-back"), preventDefault() {} });
  assert.equal($("settings-modal").hidden, true);

  $("task-input").value = "  Write heavy tests  ";
  $("task-form").dispatch("submit");
  assert.equal($("task-list").children.length, 1);
  assert.match($("task-list").textContent, /Write heavy tests/);
  const persisted = JSON.parse(h.storageMap.get("focusforge.tasks"));
  assert.equal(persisted[0].text, "Write heavy tests");

  // Space on a focused button must remain native button behavior.
  keydown({ code: "Space", key: " ", target: $("start-btn"), preventDefault() { throw new Error("shortcut hijacked button"); } });
  assert.equal(JSON.parse(h.storageMap.get("focusforge.timer")).running, false);
});

test("DOM smoke: start/pause persists deadline and remaining time", () => {
  const h = createHarness();
  const $ = (id) => h.document.getElementById(id);
  $("start-btn").click();
  let timer = JSON.parse(h.storageMap.get("focusforge.timer"));
  assert.equal(timer.running, true);
  assert.ok(timer.endTime > Date.now());
  assert.equal($("start-btn").textContent, "Pause");
  $("start-btn").click();
  timer = JSON.parse(h.storageMap.get("focusforge.timer"));
  assert.equal(timer.running, false);
  assert.ok(timer.remainingMs <= 25 * 60 * 1000);
  assert.match($("start-btn").textContent, /^(Start|Resume)$/);
});

test("DOM smoke: expired restored timer catches up even if Notification constructor throws", () => {
  const now = Date.now();
  const h = createHarness({
    "focusforge.timer": JSON.stringify({
      mode: "focus", running: true, endTime: now - 1000, remainingMs: 0,
      sessionDurationSec: 1500, creditedFocusMin: 25,
    }),
  });
  const stats = JSON.parse(h.storageMap.get("focusforge.stats"));
  const timer = JSON.parse(h.storageMap.get("focusforge.timer"));
  assert.equal(stats.sessions, 1);
  assert.equal(stats.focusMinutes, 25);
  assert.equal(timer.mode, "short");
});

test("DOM smoke: legacy data migrates and hostile task text stays inert", () => {
  const h = createHarness({
    "focusflow.tasks": JSON.stringify([{ id: "x", text: "<img src=x onerror=alert(1)>", done: false }]),
    "focusflow.settings": JSON.stringify({ focusMin: 40 }),
  });
  assert.equal(h.document.getElementById("time-display").textContent, "40:00");
  assert.equal(h.storageMap.has("focusflow.tasks"), false);
  assert.match(h.document.getElementById("task-list").textContent, /<img/);
});
