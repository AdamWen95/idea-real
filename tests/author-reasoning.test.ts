import test from 'node:test';
import assert from 'node:assert/strict';
import {DirectorRoles} from '../shared/director.js';
import {DirectorService} from '../server/agent/service.js';
import {buildDirectorRequest} from '../server/agent/protocol.js';
import {allowedTools} from '../server/agent/tools.js';
import {qualityBody} from '../server/quality/protocol.js';
import {qualityKey} from '../server/production/cache.js';
import {VisualRepository} from '../server/visuals/repository.js';
import {fixture,brief} from './helpers/director.js';

test('old roles retain absent reasoning configuration; explicit author reasoning is sent only to authors',()=>{
 const f=fixture();try{
  const old=DirectorRoles.parse({});assert.equal(Object.hasOwn(old.author,'reasoningEffort'),false);
  const roles=DirectorRoles.parse({author:{model:'fixture',tools:true,reasoningEffort:'none'}});
  const service=new DirectorService(f.store),r=service.create(f.project.id,{requestId:crypto.randomUUID(),revision:f.project.revision,brief,budget:{maxCalls:1}});
  r.roles=roles;
  const director=buildDirectorRequest(r,'fixture',{}).body;
  assert.equal('reasoning_effort' in director,false);
  const author=buildDirectorRequest({...r,phase:'visuals'},'fixture',{}).body as any;
  assert.equal(author.reasoning_effort,'none');
  const review=qualityBody(roles,'fixture',4096,'review',[]).body as any;
  const repair=qualityBody(roles,'fixture',4096,'repair',[],'author').body as any;
  assert.equal('reasoning_effort' in review,false);assert.equal(repair.reasoning_effort,'none');
 }finally{f.clean();}
});
test('author reasoning unsupported by the selected wire protocol is rejected explicitly',()=>{
 assert.throws(()=>DirectorRoles.parse({protocol:'responses',author:{reasoningEffort:'none'}}),/Chat Completions/);
 assert.throws(()=>DirectorRoles.parse({author:{reasoningEffort:'invented'}}));
});
test('director offers material reading only when this run contains selected materials',()=>{
 const f=fixture();try{
  const service=new DirectorService(f.store),r=service.create(f.project.id,{requestId:crypto.randomUUID(),revision:f.project.revision,brief,budget:{maxCalls:0}});
  assert.equal(allowedTools(r).includes('read_material'),false);
  r.materials=[{id:crypto.randomUUID(),name:'资料',kind:'text',pages:[]}];
  assert.equal(allowedTools(r).includes('read_material'),true);
 }finally{f.clean();}
});
test('director and reviewer reasoning options are isolated and reviewer changes invalidate visual QA cache',()=>{
 const f=fixture();try{
  const roles=DirectorRoles.parse({director:{reasoningEffort:'low'},reviewer:{reasoningEffort:'none'}});
  const service=new DirectorService(f.store),r=service.create(f.project.id,{requestId:crypto.randomUUID(),revision:f.project.revision,brief,budget:{maxCalls:0}});
  r.roles=roles;
  assert.equal((buildDirectorRequest(r,'fixture',{}).body as any).reasoning_effort,'low');
  assert.equal((buildDirectorRequest({...r,phase:'visuals'},'fixture',{}).body as any).reasoning_effort,undefined);
  assert.equal((qualityBody(roles,'fixture',4096,'review',[]).body as any).reasoning_effort,'none');
  assert.equal((qualityBody(roles,'fixture',4096,'repair',[],'author').body as any).reasoning_effort,undefined);
  const program=new VisualRepository(f.store).project(f.project.id).scenes[0].draft,old=f.store.setting<any>('director.roles'),key=qualityKey(f.store,program,'runtime',true);
  f.store.setSetting('director.roles',{...old,reviewer:{...old.reviewer,reasoningEffort:'none'}});
  assert.notEqual(qualityKey(f.store,program,'runtime',true),key);
  f.store.setSetting('director.roles',{...old,author:{...old.author,reasoningEffort:'none'}});
  assert.equal(qualityKey(f.store,program,'runtime',true),key);
 }finally{f.clean();}
});
