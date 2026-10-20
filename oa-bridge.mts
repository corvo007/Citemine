import {readFileSync,writeFileSync} from 'node:fs';
import {ingestFromFullText} from './src/Services/Ingestion/Ingestion.ts';
import {batchEmbedChunk} from './src/Services/Ingestion/EmbeddingWriter.ts';
const root='../bnct/';const rows=JSON.parse(readFileSync(root+'oa-ingest-input.json','utf8'));const audit=[];
for(const row of rows){const r=await ingestFromFullText(row,'lib-4dd15ae6c14e');for(let i=0;i<r.pendingEmbeddings.length;i+=32)await batchEmbedChunk(r.pendingEmbeddings.slice(i,i+32));audit.push({id:r.workId,duplicate:r.isDuplicate,objects:r.objectCount,source:row.metadata.sourceUrl});writeFileSync(root+'oa-bridge-audit.json',JSON.stringify(audit,null,2));console.log(r.workId,r.objectCount,'objects');}
process.exit(0);
