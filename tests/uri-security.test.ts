import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const ajvRequire=createRequire(require.resolve('ajv'));
const copies=[['Fastify/serializer',require('fast-uri')],['AJV',ajvRequire('fast-uri')]] as const;
for(const [label,uri] of copies){
 const normalized=(input:string,options?:unknown)=>{try{return uri.normalize(input,options) as string;}catch{return undefined;}};
 test(`${label}: encoded schemes cannot become executable schemes`,()=>{
  for(const input of ['%6Aavascript:alert(1)','%u006Aavascript:alert(1)']){
   const value=normalized(input);
   assert.ok(value===undefined||!/^javascript:/i.test(value));
  }
  assert.equal(uri.equal('%68ttp://a/','http://a/'),false);
 });
 test(`${label}: malformed authority is not silently accepted as another host`,()=>{
  for(const input of ['http://a@b@evil.example/','http://exa\tmple.test/']){
   let rejected=false;try{rejected=Boolean(uri.parse(input).error);}catch{rejected=true;}
   assert.equal(rejected,true);
  }
  assert.equal(uri.parse('https://example.test/a').host,'example.test');
 });
 test(`${label}: normalization preserves relative reference resolution`,()=>{
  const base='https://example.test/dir/file';
  for(const ref of ['../x','a/../b'])assert.equal(uri.resolve(base,uri.normalize(ref)),uri.resolve(base,ref));
  assert.equal(uri.resolve(base,'../ok'),'https://example.test/ok');
 });
 test(`${label}: suffix output does not introduce a scheme`,()=>{
  for(const input of ['javascript:alert(1)','data:text/plain,hello','vbscript:hello']){
   // Explicit scheme makes suffix parsing treat input as a path without authority.
   // See upstream reserved-path-normalization.test.js for GHSA-333x-w4r6-6crp.
   const value=normalized(input,{reference:'suffix',scheme:'x'});
   assert.ok(value===undefined||!/^(javascript|data|vbscript):/i.test(value));
   assert.ok(!/^(javascript|data|vbscript):/i.test(uri.serialize({scheme:'x',path:input},{reference:'suffix'})));
  }
 });
}
