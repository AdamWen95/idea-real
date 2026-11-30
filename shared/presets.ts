import type { SceneSpec } from "./schema.js";
import type { VisualDataValue } from "./visuals.js";
export const PRESET_VERSION = "canvas-presets-1";
export function presetData(s: SceneSpec): VisualDataValue {
  return {
    title: s.title,
    goal: s.goal,
    narration: s.narration,
    labels: s.items.map((i) => i.label),
    details: s.items.map((i) => i.detail),
    values: s.items.map((i) => i.value ?? 0),
    imageId: s.imageId ?? "",
    duration: s.audio ? s.audio.duration + 0.4 : s.durationHint,
  };
}
const header = `export function render(d,t,v){
d.clear();
const ink=d.theme.colors.ink,accent=d.theme.colors.accent,muted=d.theme.colors.muted; const palette=[accent,d.theme.colors.secondary,muted];
d.text(v.title,120,144,{size:62,weight:700,color:ink});
if(v.goal)d.paragraph(v.goal,120,204,1660,{size:30,maxLines:2,color:muted});
`;
const bodies: Record<SceneSpec["kind"], string> = {
  title: `d.rect(120,300,1680,490,{fill:d.theme.colors.panel,radius:28});
 d.line(165,350,165,700,{color:accent,width:8});
 if(v.labels[0])d.paragraph(v.labels[0],220,422,1480,{size:64,weight:700,maxLines:2});
 if(v.details[0])d.paragraph(v.details[0],220,590,1400,{size:42,maxLines:3,color:muted});`,
  points: `v.labels.forEach((label,i)=>{const col=i%2,row=Math.floor(i/2),x=120+col*850,y=310+row*198;
 d.rect(x,y,800,166,{fill:d.theme.colors.panel,radius:18});d.circle(x+40,y+48,9,{fill:accent});
 d.text(label,x+70,y+60,{size:36,weight:700});d.paragraph(v.details[i]||'',x+32,y+108,735,{size:29,maxLines:2,color:muted});});`,
  comparison: `const width=(1680-(v.labels.length-1)*32)/Math.max(1,v.labels.length);
 v.labels.forEach((label,i)=>{const x=120+i*(width+32);d.rect(x,320,width,520,{fill:d.theme.colors.panel,radius:22});
 d.rect(x,320,width,10,{fill:palette[i%palette.length]});
 d.paragraph(label,x+32,410,width-64,{size:40,weight:700,maxLines:2});
 d.paragraph(v.details[i]||'',x+32,560,width-64,{size:34,maxLines:5,color:muted});});`,
  flow: `v.labels.forEach((label,i)=>{const col=i%3,row=Math.floor(i/3),x=120+col*580,y=325+row*285;
 d.rect(x,y,500,220,{fill:d.theme.colors.panel,radius:20});d.circle(x+38,y+38,20,{fill:accent});
 d.text(String(i+1),x+29,y+48,{size:26,color:d.theme.colors.background,weight:700});
 d.paragraph(label,x+74,y+54,395,{size:34,weight:700,maxLines:2});
 d.paragraph(v.details[i]||'',x+26,y+122,448,{size:28,maxLines:3,color:muted});
 if(col<2&&i<v.labels.length-1)d.connector(x+515,y+110,x+565,y+110,{color:accent,width:5});});`,
  timeline: `const step=1500/Math.max(1,v.labels.length-1);d.line(210,560,1710,560,{color:accent,width:5});
 v.labels.forEach((label,i)=>{const x=210+i*step,above=i%2===0;d.circle(x,560,16,{fill:accent});
 d.line(x,560,x,above?455:655,{color:muted,width:3});
 const left=Math.min(1550,Math.max(120,x-140));d.paragraph(label,left,above?350:710,280,{size:34,weight:700,maxLines:2});
 d.paragraph(v.details[i]||'',left,above?415:800,280,{size:26,maxLines:3,color:muted});});`,
  chart: `d.chart('bar',v.labels.map((label,i)=>({label,value:v.values[i],color:palette[i%palette.length]})),160,330,1560,500,{progress:d.progress(t,0,1),labelSize:32});`,
  image: `if(!v.imageId)throw Error('IMAGE_REQUIRED: 请先选择项目图片');
 d.image(v.imageId,120,290,1100,580,{fit:'contain'});
 if(v.labels[0])d.paragraph(v.labels[0],1280,350,500,{size:40,weight:700,maxLines:2});
 if(v.details[0])d.paragraph(v.details[0],1280,510,500,{size:34,maxLines:6,color:muted});`,
};
export function presetSource(kind: SceneSpec["kind"]) {
  return `${header}${bodies[kind]}\n}`;
}
