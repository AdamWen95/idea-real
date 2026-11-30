// A worked composition, not a template for user content. Cue IDs belong to the
// fixture supplied by tests; production authors use their actual action bindings.
export const warmExampleSource = `export function render(d,t,v){
d.clear();
const c=d.theme.colors;
d.text('给一件事留出时间',130,150,{size:64,weight:700});
d.text('先选任务，再开始专注',132,214,{size:32,color:c.muted});
d.component('warmDesk',{x:150,y:780,width:1620});
const task=d.action('write-task'),focus=d.action('start-focus');
const ease=p=>1-Math.pow(1-p,3);
d.component('warmNotebook',{x:270,y:380,width:480,height:370,label:'写下提纲',progress:ease(task.progress)});
d.component('warmTimer',{x:1190,y:550,radius:200,progress:ease(focus.progress)*0.75,label:'专注'});
if(focus.started){
 d.group({opacity:ease(focus.progress)},()=>{
  d.text('现在，只做这一件',1190,300,{size:38,weight:700,align:'center',color:c.accent});
 });
}
}`;
