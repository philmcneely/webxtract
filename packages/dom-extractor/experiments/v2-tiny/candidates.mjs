import {examples,moduleFor} from './inputs.mjs'
import {gzipSync} from 'node:zlib'
import fs from 'node:fs'
const {normalizeAuthorKey:key}=await moduleFor('author-text')
const gz=x=>gzipSync(x,{level:9}).length
const js=gz(fs.readFileSync('tiny.mjs'))
function f1(a,b){
 const tokens=s=>s?.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]
 const x=tokens(a),y=tokens(b),left=new Map()
 let n=0
 for(const z of x)left.set(z,(left.get(z)||0)+1)
 for(const z of y)if(left.get(z)>0){n++;left.set(z,left.get(z)-1)}
 return x.length+y.length?2*n/(x.length+y.length):1
}
const tag=process.argv[2]
const bytes=fs.readFileSync('.work/'+tag+'.bin')
fs.writeFileSync('.work/tiny.bin',bytes)
fs.copyFileSync('tiny.mjs','.work/probe.mjs')
const {extractV2}=await import('./.work/probe.mjs')
let n=0
const out={type:0,title:0,author:0,body:0,date:0,passed:0}
for(const {p,html,label:y} of examples(['test'])){
 const x=await extractV2(html,{url:p.url})
 if(!y.is_article){console.log('listing rejected',!x.isArticle);continue}
 n++
 const a=new Set(y.authors.map(s=>key(s)).filter(Boolean)),b=new Set(x.authors.map(s=>key(s)).filter(Boolean))
 const row={title:f1(x.title,y.title)>=.9,type:x.isArticle,body:f1(x.bodyText,y.body_text)>=.9,date:x.publishedAt===y.published_at,author:2*[...a].filter(z=>b.has(z)).length>=.9*(a.size+b.size)}
 for(const [k,v] of Object.entries(row))out[k]+=+v
 out.passed+=+Object.values(row).every(Boolean)
}
console.log(tag,n,js+gz(bytes),out)
