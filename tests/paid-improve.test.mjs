import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (n) => readFileSync(join(root, n), "utf8");

// ISTQB boundary value: report spans, goal, estimate, profile cap.
test("report ranges: boundary spans and totals", () => {
  const today = "2026-12-27";
  const stats = { date: today, sessions: 2, focusMinutes: 50, history: {
    "2026-12-26": { sessions: 4, focusMinutes: 100 },
    "2026-11-28": { sessions: 1, focusMinutes: 25 },
    "2026-11-27": { sessions: 9, focusMinutes: 225 },
  }, hourHistory: { "2026-12-26": Array.from({length:24},(_,h)=>h===9?75:0) } };
  const r30 = Core.reportRange(stats, 30, today);
  assert.equal(r30.rows.length, 30);
  assert.equal(r30.focusMinutes, 175); // 50+100+25, 31st day excluded
  assert.equal(r30.sessions, 7);
  assert.equal(r30.activeDays, 3);
  assert.equal(r30.bestDay.date, "2026-12-26");
  assert.equal(r30.bestHour, 9);
  assert.equal(Core.reportRange(stats, 90, today).focusMinutes, 400);
  assert.equal(Core.reportRange(stats, 365, today).rows.length, 365);
  assert.equal(Core.reportRange(stats, 7, today).days, 30); // invalid span falls back
  assert.equal(Core.reportRange(null, 30, today).bestHour, -1); // never fabricated
  assert.equal(Core.reportRange(null, 30, today).bestDay, null);
});
test("CSV export: header, row count, CRLF, numeric-only cells", () => {
  const csv = Core.reportCsv({ date: "2026-12-27", sessions: 1, focusMinutes: 25, history: {} }, 30, "2026-12-27");
  const lines = csv.trimEnd().split("\r\n");
  assert.equal(lines.length, 31);
  assert.equal(lines[0], "date,sessions,focus_minutes");
  assert.equal(lines[30], "2026-12-27,1,25");
  assert.doesNotMatch(csv, /(^|,)[=+@|%]/m); // no formula-injection surface
});
test("daily goal boundaries 0/720 and validation", () => {
  assert.equal(Core.sanitizeSettings({ dailyGoalMin: -5 }).dailyGoalMin, 0);
  assert.equal(Core.sanitizeSettings({ dailyGoalMin: 9999 }).dailyGoalMin, 720);
  assert.equal(Core.sanitizeSettings({}).dailyGoalMin, 100);
  const base = { focusMin: "25", shortMin: "5", longMin: "15", sessionsBeforeLong: "4" };
  assert.equal(Core.validateSettingsInput({ ...base, dailyGoalMin: "0" }).settings.dailyGoalMin, 0);
  assert.ok(Core.validateSettingsInput({ ...base, dailyGoalMin: "721" }).errors.dailyGoalMin);
  assert.ok(Core.validateSettingsInput({ ...base, dailyGoalMin: "" }).errors.dailyGoalMin);
  assert.equal(Core.validateSettingsInput(base).settings.dailyGoalMin, 100); // legacy caller
});
test("profiles: cap, dedupe, hostile sanitize", () => {
  const many = Array.from({length: 30}, (_, i) => ({ name: `P${i}`, settings: { focusMin: 50 } }));
  assert.equal(Core.sanitizeProfiles(many).length, Core.MAX_PROFILES);
  const dup = Core.sanitizeProfiles([{name:"Deep"},{name:"deep"},{name:"  "},null,"x",{name:"Ok",settings:{focusMin:9999}}]);
  assert.equal(dup.length, 2);
  assert.equal(dup[1].settings.focusMin, 90);
  assert.deepEqual(Core.sanitizeProfiles("nope"), []);
});
test("task tag/estimate sanitized and clamped", () => {
  const [t] = Core.sanitizeTasks([{ id: "1", text: "A", tag: "  work\u202Eproj ", estimateSessions: 500 }]);
  assert.equal(t.tag, "workproj");
  assert.equal(t.estimateSessions, 99);
  const [u] = Core.sanitizeTasks([{ id: "2", text: "B" }]);
  assert.equal(u.tag, ""); assert.equal(u.estimateSessions, 0);
});
test("hour buckets recorded on completion, hostile clamped", () => {
  const at = new Date(2026, 11, 27, 14, 30).getTime();
  const stats = Core.recordFocusSession(null, 25, at);
  assert.equal(stats.hourBuckets[14], 25);
  assert.equal(Core.sanitizeHourBuckets([99999999, "x", -1]).slice(0,3).join(","), "10000000,0,0");
  assert.equal(Core.sanitizeHourBuckets(null).length, 24);
});
// Contract/round-trip: export v3 with profiles; v1/v2 still import.
test("export v3 round-trips profiles/goal/tags; old versions import", () => {
  const exported = Core.buildExport({
    settings: { dailyGoalMin: 150 }, tasks: [{ id: "t1", text: "A", tag: "study", estimateSessions: 4 }],
    selectedTaskId: "t1", stats: {}, theme: "dark",
    profiles: [{ id: "p1", name: "Deep", settings: { focusMin: 50, dailyGoalMin: 200 } }],
  });
  assert.equal(exported.version, 3);
  const back = Core.parseImport(exported);
  assert.equal(back.profiles[0].name, "Deep");
  assert.equal(back.profiles[0].settings.dailyGoalMin, 200);
  assert.equal(back.settings.dailyGoalMin, 150);
  assert.equal(back.tasks[0].tag, "study");
  assert.equal(Core.parseImport({ ...exported, profiles: "x" }), null); // v3 strict
  const v2 = Core.parseImport({ app: "FocusForge", version: 2, settings: {}, tasks: [], stats: {}, theme: "dark" });
  assert.equal(v2.profiles, null); // old backup: preserve current profiles
  const v1 = Core.parseImport({ app: "FocusForge", version: 1, settings: {}, tasks: [] });
  assert.equal(v1.profiles, null);
});
// Property/fuzz: random hostile stats never break report invariants.
test("fuzz: report invariants under hostile history", () => {
  let seed = 42; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let iter = 0; iter < 300; iter++) {
    const history = {};
    for (let i = 0; i < 40; i++) {
      const d = Core.shiftDateKey("2026-12-27", -Math.floor(rnd() * 500));
      history[d] = { sessions: Math.floor(rnd() * 1e6), focusMinutes: Math.floor(rnd() * 1e8) };
    }
    history["2999-01-01"] = { sessions: 5, focusMinutes: 500 }; // future eviction guard
    const r = Core.reportRange({ date: "2026-12-27", sessions: 1, focusMinutes: 25, history,
      hourBuckets: Array.from({length:24},()=>Math.floor(rnd()*1e9)) }, [30,90,365][iter % 3], "2026-12-27");
    assert.equal(r.rows.length, r.days);
    assert.equal(r.focusMinutes, r.rows.reduce((a, x) => a + x.focusMinutes, 0));
    assert.ok(r.activeDays <= r.days);
    assert.ok(r.bestHour >= -1 && r.bestHour < 24);
  }
});
test("UI wiring: reports, profiles, ambient cleanup, goal, task meta", () => {
  const html = read("index.html"), app = read("app.js");
  for (const id of ["goal-fill","report-summary","report-csv","profile-form","profile-list","ambient-toggle","ambient-type","ambient-volume","task-tag","task-estimate","set-goal"])
    assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(app, /Core\.reportCsv/);
  assert.match(app, /stopAmbient/);
  assert.match(app, /pagehide.*stopAmbient|stopAmbient.*pagehide/);
  assert.match(app, /disconnect\(\)/); // no zombie audio graph
  assert.match(app, /createBufferSource/); // synthesised, no download
  assert.doesNotMatch(app, /ambient[^;]*https?:\/\//);
  assert.doesNotMatch(html, /By A\.R\.J/);
  assert.match(html, /© A\.R\.J/);
});
