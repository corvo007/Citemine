import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.CITEMINE_DATA_DIR=mkdtempSync(join(tmpdir(),'citemine-s2-auth-'));
let calls:Record<string,string>[]=[];let replies:number[]=[];let direction='references';let abortOnReject:AbortController|undefined;
const paper={paperId:'paper-id',externalIds:{DOI:'10.1234/ref'},title:'Reference paper',authors:[{name:'Author'}],year:2020,citationCount:5,isOpenAccess:false,openAccessPdf:null,abstract:null,journal:null};
mock.module('../src/Lib/HttpClient.ts',{namedExports:{http:{fetch:async(_url:string,opts:any)=>{
  calls.push(opts.headers);const status=replies.shift()??200;
  if(status===403)abortOnReject?.abort();
  return new Response(JSON.stringify(status===200?{data:[{[direction==='references'?'citedPaper':'citingPaper']:paper}]}:{message:'Forbidden'}),{status});
}}}});
// Skip backoff in these HTTP/credential boundary tests; inspect structured errors.
mock.module('../src/Lib/Retry.ts',{namedExports:{withRetry:async(fn:()=>Promise<unknown>)=>fn()}});
const {getS2References,getS2Citations}=await import('../src/Providers/Search/SemanticScholar');
for(const d of ['references','citations']){
 for(const firstStatus of [200,401,403])test(`${d}: keyed ${firstStatus}`,async()=>{
  direction=d;calls=[];replies=[firstStatus,200];abortOnReject=undefined;
  const result=await (d==='references'?getS2References:getS2Citations)('DOI:10.1234/test',3,'test-invalid-key');
  assert.equal(result[0]?.title,'Reference paper');assert.deepEqual(calls,firstStatus===200?[{'x-api-key':'test-invalid-key'}]:[{'x-api-key':'test-invalid-key'},{}]);
 });
}
test('anonymous 403 is a structured nonretryable provider error, not an empty reference list',async()=>{
 direction='references';calls=[];replies=[403];
 await assert.rejects(getS2References('paper'),(e:any)=>e.code==='PROVIDER_ERROR'&&e.status===502&&e.retryable===false&&e.details.upstreamStatus===403);
 assert.deepEqual(calls,[{}]);
});
test('both keyed and public access denied retains the external-service cause',async()=>{
 calls=[];replies=[403,403];
 await assert.rejects(getS2References('paper',3,'key'),(e:any)=>e.code==='PROVIDER_ERROR'&&/public access/.test(e.message));assert.equal(calls.length,2);
});
test('rate limit does not switch to anonymous access',async()=>{
 calls=[];replies=[429];await assert.rejects(getS2References('paper',3,'key'),(e:any)=>e.code==='RATE_LIMITED'&&e.retryable===true);assert.equal(calls.length,1);
});
test('server failure does not switch to anonymous access',async()=>{
 calls=[];replies=[503];await assert.rejects(getS2References('paper',3,'key'),(e:any)=>e.code==='PROVIDER_ERROR'&&e.retryable===true);assert.equal(calls.length,1);
});
test('cancellation after key rejection prevents public retry',async()=>{
 calls=[];replies=[403];abortOnReject=new AbortController();
 await assert.rejects(getS2References('paper',3,'key',abortOnReject.signal),/abort/i);assert.equal(calls.length,1);abortOnReject=undefined;
});
