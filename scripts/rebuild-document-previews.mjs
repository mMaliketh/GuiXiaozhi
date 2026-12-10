// Rebuild presentation-only artifacts for existing files without embedding,
// reclassification, model requests, or rewriting the original knowledge files.
import {readFileSync} from 'node:fs';
import {join,extname,resolve} from 'node:path';
import {connect} from '@lancedb/lancedb';
import {buildDocumentPreview,readDocumentPreview} from '../lib/document-preview.mjs';

const directory=resolve(process.argv[2]||'data');
const root=join(directory,'file-knowledge');
const manifest=JSON.parse(readFileSync(join(root,'manifest.json'),'utf8'));
const safe=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(value);
const files=manifest.filter(doc=>doc.processing?.run==='DONE'&&!/\.html?$/i.test(doc.filename||'')&&safe(doc.id)&&safe(doc.revision));
const table=await (await connect(join(root,'lancedb'))).openTable('passages');
const tally={documents:files.length,built:0,reused:0,failed:0,pages:0,nativePages:0,tables:0,uncertainTables:0};
for(const [index,doc] of files.entries()){
  try{
    let preview=readDocumentPreview(root,doc);
    if(preview&&!process.argv.includes('--force'))tally.reused++;
    else{
      const rows=await table.query().where("document_id = '"+doc.id+"' AND revision = '"+doc.revision+"'").select(['content','page','kind','ordinal']).toArray();
      if(!rows.length||rows.length!==doc.processing.chunkCount)throw Error('indexed document is incomplete');
      rows.sort((a,b)=>a.ordinal-b.ordinal);
      preview=await buildDocumentPreview({root,record:doc,chunks:rows,originalPath:join(root,'originals',doc.id+extname(doc.filename).toLowerCase())});
      if(!preview)throw Error('preview could not be generated');tally.built++;
    }
    for(const key of ['pages','nativePages','tables','uncertainTables'])tally[key]+=preview.summary[key];
  }catch(error){tally.failed++;console.error('Preview failed:',doc.id,error.message);}
  if((index+1)%10===0||index===files.length-1)console.log(`${index+1}/${files.length} ${JSON.stringify(tally)}`);
}
console.log('PREVIEW_RESULT '+JSON.stringify(tally));if(tally.failed)process.exitCode=1;
