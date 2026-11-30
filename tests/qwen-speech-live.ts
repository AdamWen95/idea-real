import {createServer} from 'node:http';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {buildApp} from '../server/app.js';
import {browserPath,probe} from '../server/media.js';
import {assetPath} from '../server/assets.js';
const folder='.local/cloud-tts';await mkdir(folder,{recursive:true});
let requests=0;
const remote=createServer(async(req,res)=>{
  requests++;let text='';for await(const b of req)text+=b;
  const body=JSON.parse(text);assert.equal(body.model,'qwen3-tts-flash');assert.equal(body.input.voice,'Cherry');assert.equal(body.input.language_type,'Chinese');assert.equal(req.headers.authorization,'Bearer synthetic-qwen-test-key');
  const pcm=Buffer.alloc(24000);for(let i=0;i<12000;i++)pcm.writeInt16LE(Math.round(12000*Math.sin(2*Math.PI*440*i/24000)),i*2);
  res.writeHead(200,{'content-type':'text/event-stream'});
  res.end('data: '+JSON.stringify({request_id:'mock-speech-'+requests,output:{finish_reason:'stop',audio:{data:pcm.toString('base64')}},usage:{characters:[...body.input.text].length}})+'\n\n');
});
await new Promise<void>(r=>remote.listen(0,'127.0.0.1',r));
const url=`http://127.0.0.1:${(remote.address() as any).port}/api/v1`;
const root=resolve(`${folder}/mock-${Date.now()}`),ctx=await buildApp(root,4345);
let browser:Awaited<ReturnType<typeof chromium.launch>>|undefined;
try{
  await ctx.app.listen({host:'127.0.0.1',port:4345});
  browser=await chromium.launch({executablePath:browserPath(),headless:true});
  const page=await browser.newPage({viewport:{width:1450,height:1100}}),errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:4345');await page.getByRole('button',{name:'服务设置',exact:false}).click();
  await page.getByRole('button',{name:'填入芊悦配置（北京）',exact:true}).click();
  const card=page.locator('section').filter({has:page.getByRole('heading',{name:'云端配音',exact:true})});
  await card.getByLabel('API 基础地址',{exact:true}).fill(url);
  await page.getByLabel('云端配音 API Key',{exact:true}).fill('synthetic-qwen-test-key');
  await card.getByLabel('启用',{exact:true}).check();await page.getByRole('button',{name:'保存服务设置',exact:true}).click();
  await page.getByRole('status').filter({hasText:'设置已保存'}).waitFor();
  const settings=await(await fetch('http://127.0.0.1:4345/api/settings')).json();
  assert.equal(settings.speech.protocol,'dashscope');assert.equal(settings.speech.voice,'Cherry');assert.equal(settings.speech.hasKey,true);assert.equal(settings.speech.inputPrice,80);assert.doesNotMatch(JSON.stringify(settings),/synthetic-qwen-test-key/);
  await page.getByLabel('新项目默认配音方式',{exact:true}).selectOption('cloud');await page.getByLabel('默认成片节奏',{exact:true}).selectOption('1.2');await page.getByRole('button',{name:'保存默认设置',exact:true}).click();await page.getByRole('status').filter({hasText:'默认声音方式和节奏已保存'}).waitFor();
  const defaults=await(await fetch('http://127.0.0.1:4345/api/creation-defaults')).json();assert.deepEqual(defaults,{speechMode:'cloud',playbackRate:1.2});
  const localToken=(await(await fetch('http://127.0.0.1:4345/api/bootstrap')).json()).token;const newResponse=await fetch('http://127.0.0.1:4345/api/projects',{method:'POST',headers:{'content-type':'application/json','x-ideareel-token':localToken},body:JSON.stringify({title:'默认声音检验'})});assert.equal(newResponse.ok,true);assert.equal((await newResponse.json()).speech.mode,'cloud');assert.equal(requests,0);
  let p=ctx.store.create({title:'芊悦原生协议模拟',speech:{mode:'cloud',voice:'',rate:0},scenes:[{id:crypto.randomUUID(),kind:'title',title:'模拟',narration:'队列先进先出。栈后进先出。'}]});p=ctx.store.replace({...p,approved:true},p.revision);
  async function speech(){const job=ctx.store.enqueue(p.id,p.revision,'speech',{});ctx.runner.kick();for(let i=0;i<300;i++){const j=ctx.store.job(job.id);if(j.status==='completed'){p=ctx.store.project(p.id);return;}if(!['queued','running'].includes(j.status))throw Error(j.message);await new Promise(r=>setTimeout(r,50));}throw Error('speech timeout');}
  await speech();assert.equal(requests,2);const clips=p.scenes[0].audio!.clips;assert.equal(clips.length,2);const metadata=await probe(assetPath(ctx.store,clips[0].assetId));assert.ok(metadata.streams.some(s=>s.codec_type==='audio'&&s.sample_rate==='48000'));
  await speech();assert.equal(requests,2);assert.deepEqual(p.scenes[0].audio!.clips,clips);
  assert.equal(ctx.store.calls(p.id).length,2);assert.ok(ctx.store.calls(p.id).every(c=>c.status==='completed'&&c.requestId?.startsWith('mock-speech-')));
  await page.reload();await page.getByRole('button',{name:'服务设置',exact:false}).click();await page.getByRole('heading',{name:'云端配音',exact:true}).waitFor();assert.equal(await page.getByLabel('云端配音 API Key',{exact:true}).inputValue(),'');assert.equal(await page.getByLabel('默认成片节奏',{exact:true}).inputValue(),'1.2');assert.equal(await page.getByLabel('新项目默认配音方式',{exact:true}).inputValue(),'cloud');
  await page.screenshot({path:folder+'/settings-browser.png',fullPage:true});assert.deepEqual(errors,[]);
  await writeFile(folder+'/mock-result.json',JSON.stringify({checkedAt:new Date().toISOString(),dataRoot:root,requests,provider:'local mock only',realProviderVerified:false,voice:'Cherry',normalizedSampleRate:48000,cachedReplayRequests:0,browserErrors:errors,encryptedKeyRoundtrip:true},null,2));console.log({passed:true,mockRequests:requests,cachedReplayRequests:0,browserErrors:errors.length});
}finally{await browser?.close();await ctx.app.close();remote.closeAllConnections();await new Promise<void>(r=>remote.close(()=>r()));}
