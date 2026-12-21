import {extractV2} from './runtime/index.js'
import {normalizeAuthorKey} from './runtime/v2/author-text.js'
function f1(x,y){
 const tokens=s=>s?.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]
 const a=tokens(x),b=tokens(y),m=new Map()
 for(const z of a)m.set(z,(m.get(z)||0)+1)
 let hits=0
 for(const z of b)if(m.get(z)>0){hits++;m.set(z,m.get(z)-1)}
 return a.length+b.length?2*hits/(a.length+b.length):1
}
function setF1(a,b){
 const keys=x=>new Set(x.map(v=>normalizeAuthorKey(v)).filter(Boolean))
 const u=keys(a),v=keys(b)
 return u.size+v.size?2*[...u].filter(t=>v.has(t)).length/(u.size+v.size):1
}
export async function run(html,ref,url){
 let trace=globalThis.__trace={}
 const start=performance.now()
 const raw=await extractV2(html,{url:ref?.url||url||null})
 const ms=performance.now()-start
 const {blocks:bs,blockProbs}=trace
 const blocks=bs.map((b,i)=>({id:b.blockId,tag:b.tag,text:b.text,score:blockProbs[i],fields:[]}))
 const candidates={}
 if(raw.isArticle){
  for(const [field,items,scores] of [['title',trace.ti,trace.titleProbs],['date',trace.di,trace.dateProbs],['author',trace.ai,trace.authorProbs]]){
   candidates[field]=items.candidates.map((c,i)=>{
    const title=field==='title',author=field==='author'
    const text=title?c.text:author?c.name:c.iso
    const selected=title?raw.title===text:author?raw.authors.includes(text):raw.publishedAt===text
    const ids=(title?[c.blockIdx]:c.blockIndices).filter(j=>Number.isInteger(j)&&blocks[j])
    if(selected)for(const j of ids)if(!blocks[j].fields.includes(field))blocks[j].fields.push(field)
    return {text,score:scores[i],selected,meta:title?c.seenInHead:c.seenInMeta,blocks:ids}
   }).sort((a,b)=>b.score-a.score)
  }
  for(const i of raw.bodyBlockIds)blocks[i].fields.push('body')
 }
 globalThis.__trace=null
 const pred=Object.fromEntries(Object.entries(raw).map(([k,v])=>[k.replace(/[A-Z]/g,c=>'_'+c.toLowerCase()),v]))
 const bodyF1=ref?f1(ref.body_text,raw.bodyText):null
 const checks=ref?{article:raw.isArticle===ref.is_article,title:f1(ref.title,raw.title)>=.9,author:setF1(ref.authors,raw.authors)>=.9,date:raw.publishedAt===ref.published_at,body:bodyF1>=.9}:null
 return {pred,raw,ms,blocks,candidates,ref,checks,bodyF1,html}
}
