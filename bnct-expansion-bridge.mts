import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {ingestFromFullText} from './src/Services/Ingestion/Ingestion.ts';
import {batchEmbedChunk} from './src/Services/Ingestion/EmbeddingWriter.ts';
const root='../bnct/';
const rows=JSON.parse(readFileSync(root+'expansion-ingest-input.json','utf8'));
const output=root+'expansion-bridge-audit.json';
const audit=existsSync(output)?JSON.parse(readFileSync(output,'utf8')):[];
for(const row of rows){
 if(audit.some((a:any)=>a.doi===row.metadata.doi&&a.status==='ready'))continue;
 try{
  const r=await ingestFromFullText(row,'lib-4dd15ae6c14e');
  for(let i=0;i<r.pendingEmbeddings.length;i+=32)await batchEmbedChunk(r.pendingEmbeddings.slice(i,i+32));
  audit.push({id:r.workId,doi:row.metadata.doi,duplicate:r.isDuplicate,objects:r.objectCount,source:row.metadata.sourceUrl,status:'ready'});
  console.log(audit.length,row.metadata.doi,r.objectCount,'objects');
 }catch(e){audit.push({id:row.workId,doi:row.metadata.doi,status:'error',error:String(e)});console.error('FAILED',row.metadata.doi,String(e));}
 writeFileSync(output,JSON.stringify(audit,null,2));
}
process.exit(0);
