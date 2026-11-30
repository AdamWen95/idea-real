import type { WorkflowRun } from '../../shared/sandbox.js';
export function nextRender(queued:WorkflowRun[],active:{kind:string}[],limit:number){
 if(active.some(r=>r.kind==='sandbox-video')||active.length>=Math.max(1,Math.min(2,limit)))return;
 const next=queued[0];if(next?.kind==='sandbox-video'&&active.length)return;
 return next;
}
