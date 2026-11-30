import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {buildApp} from "../server/app.js";
test("completed videos support byte ranges for seeking while unfinished files stay private",async()=>{
 const root=mkdtempSync(join(tmpdir(),"ideareel-range-"));const {app,store}=await buildApp(root);
 try{
  const p=store.create({title:"范围读取",scenes:[{id:crypto.randomUUID(),kind:"title",title:"测试"}]});
  const job=store.enqueue(p.id,p.revision,"preview",{}),folder=join(root,"exports",job.id);
  mkdirSync(folder,{recursive:true});writeFileSync(join(folder,"video.mp4"),Buffer.from("0123456789abcdef"));
  const options={url:`/api/exports/${job.id}/video.mp4`,headers:{host:"127.0.0.1:4327",range:"bytes=4-9"}};
  assert.equal((await app.inject(options)).statusCode,404);
  store.saveJob({...job,status:"completed"});
  const result=await app.inject(options);assert.equal(result.statusCode,206);assert.equal(result.body,"456789");
  assert.equal(result.headers["content-range"],"bytes 4-9/16");assert.equal(result.headers["content-length"],"6");
  assert.equal((await app.inject({...options,headers:{...options.headers,range:"bytes=30-40"}})).statusCode,416);
 }finally{await app.close();rmSync(root,{recursive:true,force:true})}
});
