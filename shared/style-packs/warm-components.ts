// Original IdeaReel assets. Executed only by the existing isolated drawing SDK.
// Component source is copied into each immutable FilmKit, so later changes do not
// silently change a saved film. Positions are local and motion is supplied by callers.
export const warmComponents = [
  {
    name: "warmDesk",
    description: "桌面：x/y为左上角，width默认1500；桌沿和桌腿组成场景基底。",
    sample: { x: 180, y: 770, width: 1500 },
    source: `export function render(d,t,v){
const x=v.x??180,y=v.y??770,w=v.width??1500,c=d.theme.colors;
d.group({x,y},()=>{
 d.rect(0,0,w,28,{fill:c.secondary,radius:12});
 d.rect(36,28,w-72,12,{fill:c.ink,radius:4});
 d.line(80,40,60,132,{color:c.ink,width:12});
 d.line(w-80,40,w-60,132,{color:c.ink,width:12});
});
}`,
  },
  {
    name: "warmTimer",
    description: "圆形计时器：x/y为中心，radius默认180，progress=0..1控制指针；label为短标签。",
    sample: { x: 960, y: 535, radius: 180, progress: 0.7, label: "专注" },
    source: `export function render(d,t,v){
const c=d.theme.colors,r=v.radius??180,p=Math.max(0,Math.min(1,v.progress??0));
d.group({x:v.x??960,y:v.y??535},()=>{
 d.group({opacity:0.12},()=>d.rect(-r*0.8,r*0.93,r*1.6,16,{fill:c.ink,radius:8}));
 d.rect(-r*0.13,-r*1.18,r*0.26,r*0.22,{fill:c.ink,radius:8});
 d.circle(0,0,r,{fill:c.accent});
 d.circle(0,0,r*0.83,{fill:c.background,stroke:c.ink,width:3});
 for(let i=0;i<12;i++){
  const a=i*Math.PI/6-Math.PI/2;
  d.line(Math.cos(a)*r*0.68,Math.sin(a)*r*0.68,Math.cos(a)*r*0.74,Math.sin(a)*r*0.74,{color:c.muted,width:3});
 }
 const a=p*Math.PI*2-Math.PI/2;
 d.line(0,0,Math.cos(a)*r*0.56,Math.sin(a)*r*0.56,{color:c.ink,width:7});
 d.circle(0,0,10,{fill:c.ink});
 if(v.label)d.text(v.label,0,r*0.47,{size:32,weight:700,align:'center',color:c.ink});
});
}`,
  },
  {
    name: "warmNotebook",
    description: "任务本：x/y为左上角，width≥240默认440，height≥220默认350；label单行短标题，lines最多3行正文，reveal=0..1依次显示正文；checkLabel勾选框右侧文字，progress=0..1画框内勾号。横线、文字和勾选框由组件统一排版，不再在外部贴文字。小尺寸会减少空白横线，正文放不下则报错。",
    sample: { x: 640, y: 350, width: 440, height: 350, label: "写下提纲", progress: 1 },
    source: `export function render(d,t,v){
const c=d.theme.colors,w=v.width??440,h=v.height??350,p=Math.max(0,Math.min(1,v.progress??0));
if(w<240||h<220)throw Error('任务本至少需要240×220的绘图空间');
const left=62,right=w-32,boxY=h-62,boxSize=28;
const capacity=Math.min(3,Math.max(0,Math.floor((boxY-24-144)/48)+1));
const lines=Array.isArray(v.lines)?v.lines:[];
if(lines.length>capacity)throw Error('任务本正文放不下，请增大高度或减少正文行数');
const count=lines.length||capacity,reveal=Math.max(0,Math.min(1,v.reveal??1));
d.group({x:v.x??640,y:v.y??350},()=>{
 d.rect(10,12,w,h,{fill:c.line,radius:16});
 d.rect(0,0,w,h,{fill:c.panel,stroke:c.ink,width:3,radius:16});
 d.rect(0,0,32,h,{fill:c.secondary,radius:10});
 for(let i=0;i<4;i++)d.line(-10,44+i*(h-88)/3,16,44+i*(h-88)/3,{color:c.ink,width:6});
 if(v.label)d.paragraph(v.label,left,72,right-left,{size:34,weight:700,maxLines:1});
 for(let i=0;i<count;i++){
  const baseline=132+i*48;
  d.line(left,baseline+12,right,baseline+12,{color:c.line,width:3});
  if(lines[i])d.group({opacity:Math.max(0,Math.min(1,reveal*count-i))},()=>d.paragraph(lines[i],left,baseline,right-left,{size:32,weight:700,maxLines:1}));
 }
 d.rect(left,boxY,boxSize,boxSize,{fill:c.panel,stroke:c.secondary,width:3,radius:4});
 if(v.checkLabel)d.paragraph(v.checkLabel,left+boxSize+16,boxY+boxSize/2+12,right-left-boxSize-16,{size:32,maxLines:1});
 const k=Math.min(1,p*2),q=Math.max(0,p*2-1);
 if(p>0)d.line(left+6,boxY+14,left+6+6*k,boxY+14+6*k,{color:c.accent,width:4});
 if(q>0)d.line(left+12,boxY+20,left+12+10*q,boxY+20-14*q,{color:c.accent,width:4});
});
}`,
  },
  {
    name: "warmCup",
    description: "杯子：x/y为杯口中心，size默认150，steam=0..1；适合表示休息，不自带循环动画。",
    sample: { x: 960, y: 500, size: 150, steam: 1 },
    source: `export function render(d,t,v){
const c=d.theme.colors,s=(v.size??150)/150,k=Math.max(0,Math.min(1,v.steam??0));
d.group({x:v.x??960,y:v.y??500,scale:s},()=>{
 d.circle(85,53,44,{fill:c.background,stroke:c.ink,width:9});
 d.rect(-88,0,176,135,{fill:c.panel,stroke:c.ink,width:4,radius:28});
 d.rect(-86,42,172,46,{fill:c.accent,radius:5});
 d.rect(-110,139,220,13,{fill:c.secondary,radius:6});
 d.group({opacity:k},()=>{
  d.path('M -35 -18 Q -60 -48 -35 -78 Q -10 -108 -35 -138',{stroke:c.muted,width:5,bounds:{x:-60,y:-138,width:50,height:120}});
  d.path('M 30 -18 Q 5 -48 30 -78 Q 55 -108 30 -138',{stroke:c.muted,width:5,bounds:{x:5,y:-138,width:50,height:120}});
 });
});
}`,
  },
  {
    name: "warmPlant",
    description: "幼苗：x/y为土面中心，size默认180，growth=0..1；用于表现积累变化。",
    sample: { x: 960, y: 700, size: 180, growth: 1 },
    source: `export function render(d,t,v){
const c=d.theme.colors,s=(v.size??180)/180,g=Math.max(0,Math.min(1,v.growth??1));
d.group({x:v.x??960,y:v.y??700,scale:s},()=>{
 d.rect(-82,0,164,100,{fill:c.accent,radius:20});
 d.rect(-96,-10,192,24,{fill:c.ink,radius:8});
 d.line(0,-12,0,-30-160*g,{color:c.secondary,width:9});
 if(g>0)d.group({x:0,y:-30-110*g,scale:g},()=>{
  d.path('M 0 0 Q -110 -90 -112 -10 Q -80 38 0 0',{fill:c.secondary,bounds:{x:-112,y:-90,width:112,height:128}});
  d.path('M 0 -30 Q 110 -130 112 -50 Q 80 0 0 -30',{fill:c.secondary,bounds:{x:0,y:-130,width:112,height:130}});
 });
});
}`,
  },
] as const;

export const warmComponentNames = ["warmDesk", "warmTimer", "warmNotebook", "warmCup", "warmPlant"] as const;
