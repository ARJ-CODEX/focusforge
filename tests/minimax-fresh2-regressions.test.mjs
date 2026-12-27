import test from "node:test"; import assert from "node:assert/strict";
import { readFileSync } from "node:fs"; import { dirname, join } from "node:path"; import { fileURLToPath } from "node:url"; import { createRequire } from "node:module";
const Core = createRequire(import.meta.url)("../core.js");
const root = join(dirname(fileURLToPath(import.meta.url)), ".."); const read=(n)=>readFileSync(join(root,n),"utf8");
test("old import preserves profiles (null), v3 replaces, disclosure in UI",()=>{
  for(const v of [1,2]){const imp=Core.parseImport({app:"FocusForge",version:v,settings:{},tasks:[],stats:{},theme:"dark"});assert.equal(imp.profiles,null);}
  const v3=Core.parseImport({app:"FocusForge",version:3,settings:{},tasks:[],stats:{},theme:"dark",profiles:[]});assert.deepEqual(v3.profiles,[]);
  const app=read("app.js");assert.match(app,/imported\.profiles !== null/);assert.match(app,/will be kept/);assert.match(app,/will be replaced/);
});
test("best hour is range-scoped dated data, legacy undated excluded",()=>{
  const today="2026-12-27";const mk=(d,h,v)=>({[d]:Array.from({length:24},(_,i)=>i===h?v:0)});
  const stats={date:today,sessions:0,focusMinutes:0,history:{},hourBuckets:Array.from({length:24},(_,i)=>i===3?999:0),hourHistory:{...mk("2026-10-01",14,100),...mk("2026-12-26",9,50)}};
  assert.equal(Core.reportRange(stats,30,today).bestHour,9);
  assert.equal(Core.reportRange(stats,365,today).bestHour,14);
  assert.equal(Core.reportRange({date:today,history:{},hourBuckets:stats.hourBuckets},30,today).bestHour,-1);
  const rec=Core.recordFocusSession(null,25,new Date(2026,11,27,14,30).getTime());
  assert.equal(rec.hourHistory["2026-12-27"][14],25);
  assert.deepEqual(Core.sanitizeHourHistory({"2999-01-01":[5],"2020-01-01":[5],"2026-12-27":[7]},today),{"2026-12-27":Array.from({length:24},(_,i)=>i===0?7:0)});
});
test("ambient: LFO stopped, Playing only when running, muted disclosed",()=>{
  const app=read("app.js");assert.match(app,/nodes\.lfo && nodes\.lfo\.stop\(\)/);
  assert.match(app,/await audioCtx\.resume\(\)/);assert.match(app,/audioCtx\.state !== "running"/);
  assert.match(app,/Playing \(muted\)/);assert.match(app,/ambient\.lfoGain\.gain\.value/);
});
test("tag filter/rename/delete core + UI wiring",()=>{
  const tasks=[{id:"1",text:"A",tag:"Work"},{id:"2",text:"B",tag:"work"},{id:"3",text:"C",tag:"study"}];
  assert.deepEqual(Core.listTags(tasks),["study","Work"]);
  const r=Core.renameTag(tasks,"work","job");assert.equal(r.changed,2);assert.equal(r.tasks[0].tag,"job");
  const d=Core.deleteTag(r.tasks,"JOB");assert.equal(d.changed,2);assert.equal(d.tasks.length,3);assert.equal(d.tasks[0].tag,"");
  assert.equal(Core.renameTag(tasks,"work","Work").changed,1); // case-normalize counts
  const html=read("index.html"),app=read("app.js");
  for(const id of ["tag-filter","tag-rename","tag-rename-btn","tag-delete-btn"])assert.match(html,new RegExp(`id="${id}"`));
  assert.match(app,/visibleTasks/);assert.match(app,/Core\.renameTag/);assert.match(app,/Core\.deleteTag/);
});
test("fuzz hourHistory/report invariants",()=>{
  let seed=7;const rnd=()=>(seed=(seed*1103515245+12345)%2147483648)/2147483648;
  for(let i=0;i<200;i++){const hh={};for(let j=0;j<20;j++)hh[Core.shiftDateKey("2026-12-27",-Math.floor(rnd()*500))]=Array.from({length:24},()=>Math.floor(rnd()*1e9));
    const r=Core.reportRange({date:"2026-12-27",history:{},hourHistory:hh},[30,90,365][i%3],"2026-12-27");
    assert.ok(r.bestHour>=-1&&r.bestHour<24);}
});
test("pre-release: ambient async-start guard + profile names in clear-all/privacy",()=>{
  const app=read("app.js"), guide=read("guide.js");
  assert.match(app,/let ambientGeneration = 0/);
  assert.match(app,/ambientGeneration\+\+; \/\/ invalidate any in-flight startAmbient/);
  assert.match(app,/const generation = ambientGeneration/);
  assert.match(app,/if \(generation !== ambientGeneration\) return; \/\/ stopped\/superseded/);
  // guard must sit after the resume await, before node creation
  assert.ok(app.indexOf("generation !== ambientGeneration") > app.indexOf("await audioCtx.resume()"));
  assert.ok(app.indexOf("generation !== ambientGeneration") < app.indexOf("createBufferSource"));
  assert.match(app,/saved focus profile\(s\)/);
  assert.match(app,/profiles\.map\(\(p\) => p\.name\)\.join/);
  assert.match(guide,/Saved focus profile names and their settings are stored only on this device/);
  assert.match(guide,/removed by Clear all data/);
  assert.match(guide,/confirmation lists the profile names being removed/);
});
