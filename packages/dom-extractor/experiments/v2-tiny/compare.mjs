import {examples,moduleFor} from './inputs.mjs'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {readFileSync,writeFileSync} from 'node:fs'
import {gzipSync,brotliCompressSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {extractV2 as tiny} from './tiny.mjs'
const dist=resolve(process.env.V2_DIST||'../../dist')
const {extractV2:full}=await import(pathToFileURL(dist+'/index.js'))
const {normalizeAuthorKey}=await moduleFor('author-text')
const src=[...examples(['test'])]
assert.equal(src.length,151)
const programs={full,tiny}
const bytes={full:[dist+'/index.js',dist+'/v2-model.weights.bin'],tiny:['tiny.mjs','tiny.bin']}
const report={},perPage={}
function f1(a,b){
 const tokens=s=>s?.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]
 const x=tokens(a),y=tokens(b),left=new Map()
 let n=0
 for(const z of x)left.set(z,(left.get(z)||0)+1)
 for(const z of y)if(left.get(z)>0){n++;left.set(z,left.get(z)-1)}
 return x.length+y.length?2*n/(x.length+y.length):1
}
function authorF1(x,y){
 const norm=a=>new Set(a.map(v=>normalizeAuthorKey(v)).filter(Boolean))
 const a=norm(x),b=norm(y)
 return a.size+b.size?2*[...a].filter(v=>b.has(v)).length/(a.size+b.size):1
}
function size(file){
 const buf=readFileSync(file)
 return {file:file.split('/').pop(),sha256:createHash('sha256').update(buf).digest('hex'),raw:buf.length,gzip:gzipSync(buf,{level:9}).length,brotli:brotliCompressSync(buf).length}
}
const times={full:[],tiny:[]}
for(const {p,html} of src.slice(0,10))for(const fn of Object.values(programs))await fn(html,{url:p.url})
for(let pass=0;pass<3;pass++){
 for(const [i,{p,html,label:r}] of src.entries()){
  const id=p.page_id
  const result=perPage[id]??={site:p.website,article:r.is_article}
  for(const k of ((pass+i)%2?['tiny','full']:['full','tiny'])){
   const t=performance.now()
   const a=await programs[k](html,{url:p.url})
   const ms=performance.now()-t
   if(r.is_article)times[k].push(ms)
   const scores={type:a.isArticle===r.is_article,title:f1(a.title,r.title),author:authorF1(a.authors,r.authors),date:a.publishedAt===r.published_at,body:f1(a.bodyText,r.body_text)}
   scores.pass=Object.values(scores).every(x=>+x>=.9)
   if(pass)assert.deepEqual(result[k],scores)
   result[k]=scores
  }
 }
}
const all=Object.values(perPage),rows=all.filter(x=>x.article)
for(const k of Object.keys(programs)){
 const files=bytes[k].map(size)
 const t=times[k].sort((a,b)=>a-b)
 report[k]={files,total:Object.fromEntries(['raw','gzip','brotli'].map(f=>[f,files.reduce((a,b)=>a+b[f],0)])),articles:rows.length,sites:new Set(rows.map(r=>r.site)).size,pass:Object.fromEntries(['title','author','date','body','pass'].map(f=>[f,rows.filter(r=>+r[k][f]>=.9).length])),authorsExact:rows.filter(r=>r[k].author===1).length,all151:all.filter(r=>r[k].pass).length,medianMs:+((t[t.length/2-1]+t[t.length/2])/2).toFixed(3),p95Ms:+t[Math.ceil(.95*t.length)-1].toFixed(3)}
}
report.paired={lost:rows.filter(r=>r.full.pass&&!r.tiny.pass).length,gained:rows.filter(r=>!r.full.pass&&r.tiny.pass).length}
assert.ok(report.tiny.total.gzip<100000)
console.log(JSON.stringify(report))
writeFileSync('comparison.json',JSON.stringify(report,null,2)+'\n')
writeFileSync('pages.csv','id,site,article,model,type,title_f1,author_f1,date,body_f1,pass\n'+Object.entries(perPage).flatMap(([id,r])=>['full','tiny'].map(k=>[id,r.site,r.article,k,...Object.values(r[k])].join(','))).join('\n')+'\n')
