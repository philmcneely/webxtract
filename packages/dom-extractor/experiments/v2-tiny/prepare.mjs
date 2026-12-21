// Build the first-stage training matrices. Never read the test labels here.
import fs from 'node:fs'
import {moduleFor,examples} from './inputs.mjs'
const {parseHtml,extractBlocks}=await moduleFor('html-tree')
const {buildPageContext,extractBodyFeatures,extractTitleCandidates,extractDateCandidates}=await moduleFor('candidates')
const {extractMetadata}=await moduleFor('metadata')
const {buildBodyWindowFeatures:windowFeatures,buildCandidateRelFeatures:relative}=await moduleFor('inference')
const files={}
fs.mkdirSync('.work',{recursive:true})
const meta=fs.openSync('.work/index.jsonl','w')
function write(k,x){
 const fd=files[k]??=fs.openSync('.work/'+k+'.f32','w')
 fs.writeSync(fd,Buffer.from(x.buffer,x.byteOffset,x.byteLength))
}
for(const {p,label:y,html} of examples(['train','validation'])){
 const root=parseHtml(html),blocks=extractBlocks(root),m=extractMetadata(root)
 const ctx=buildPageContext(root,blocks,m,p.url)
 const b=extractBodyFeatures(root,blocks,m,p.url,ctx)
 write('article',b.pageFeatures)
 const row={site:p.website,id:p.page_id,split:p.split,article:y.is_article}
 if(y.is_article){
  const t=extractTitleCandidates(root,blocks,m,p.url,ctx)
  const d=extractDateCandidates(root,blocks,m,null,p.url,ctx)
  write('title',relative(t.features,t.candidates.length,44))
  write('date',relative(d.features,d.candidates.length,52))
  write('body',windowFeatures(b.blockFeatures,blocks.length,69,b.pageFeatures,24))
  const keep=new Set(y.body_block_ids)
  Object.assign(row,{title:t.candidates.map(c=>c.text),gold:y.title,date:d.candidates.map(c=>+(c.iso===y.published_at)),body:blocks.map(b=>+keep.has(b.blockId))})
 }
 fs.writeSync(meta,JSON.stringify(row)+'\n')
}
