import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { runtimeConfig } from "../../server/sandbox/config.js";
import { executeSandbox } from "../../server/sandbox/execute.js";
import { SandboxRequest } from "../../shared/sandbox.js";
import { warmComponents } from "../../shared/style-packs/warm-components.js";
import { inspectFrame } from "../../server/quality/analyze.js";

test("notebook small, default and scaled layouts keep rules above check rows and ticks inside boxes", async () => {
  const config = await runtimeConfig();
  const cases = [
    { id: "large", x: 120, width: 480, height: 410, scale: 1, lines: ["受众：讲给谁", "重点：记住什么", "时长：讲多久"] },
    { id: "short", x: 750, width: 350, height: 232, scale: 1, lines: [] },
    { id: "scaled", x: 1320, width: 280, height: 230, scale: .9, lines: [] },
  ];
  const source = `export function render(d){d.clear();${cases.map(c => `d.element({id:'${c.id}',role:'content'},()=>d.group({x:${c.x},y:280,scale:${c.scale}},()=>d.component('warmNotebook',${JSON.stringify({x:0,y:0,width:c.width,height:c.height,label:"任务本",lines:c.lines,checkLabel:"完成",progress:1})})));`).join("")}}`;
  const result = await executeSandbox(config, SandboxRequest.parse({ source, times: [0], seed: 27, data: {}, render: {
    width:1920,height:1080,style:"warm",images:[],components:warmComponents.filter(c=>c.name==='warmNotebook').map(({name,source,sample})=>({name,source,sample})),
  }}), [], {owner:"notebook-alignment-"+randomUUID(),signal:new AbortController().signal});
  const metrics = result.frames[0].metrics;
  assert.deepEqual(inspectFrame(metrics,0).filter(i=>i.severity==='error'),[]);
  for(const c of cases){
    const nodes=metrics.filter(n=>n.elementId===c.id);
    const box=nodes.find(n=>n.kind==='rect'&&Math.abs(n.width-31*c.scale)<.01&&Math.abs(n.height-31*c.scale)<.01)!;
    assert(box,c.id+' checkbox');
    const label=nodes.find(n=>n.kind==='text'&&n.text==='完成')!;
    assert(Math.abs(label.y+label.height/2-(box.y+box.height/2))<=2*c.scale,c.id+' text visual center');
    const ticks=nodes.filter(n=>n.kind==='line'&&n.width<25*c.scale&&n.y>box.y-5*c.scale);
    assert.equal(ticks.length,2,c.id+' tick strokes');
    for(const tick of ticks)assert(tick.x>box.x&&tick.y>box.y&&tick.x+tick.width<box.x+box.width&&tick.y+tick.height<box.y+box.height,c.id+' tick containment');
    const rules=nodes.filter(n=>n.kind==='line'&&n.width>100*c.scale);
    assert.equal(rules.length,c.id==='large'?3:1,c.id+' row capacity');
    for(const rule of rules)assert(rule.y+rule.height<box.y-10*c.scale,c.id+' rules clear checkbox');
    for(const text of nodes.filter(n=>n.kind==='text'))assert(text.x>=c.x&&text.x+text.width<=c.x+c.width*c.scale,c.id+' text inside notebook');
  }
  const evidence=".local/visual-story-upgrade-20261110/alignment";
  await mkdir(evidence,{recursive:true});
  await writeFile(evidence+"/notebooks.png",result.frames[0].png);
  await writeFile(evidence+"/notebooks.json",JSON.stringify({checkedAt:new Date().toISOString(),cases:cases.length,passed:true},null,2));
});
