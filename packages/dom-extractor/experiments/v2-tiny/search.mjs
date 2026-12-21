
import fs from 'node:fs'
import {gzipSync} from 'node:zlib'
import {execFileSync} from 'node:child_process'
const read=f=>JSON.parse(fs.readFileSync(f))
const path='.work/choice.json', choice=read(path)
const configPath='.work/configs.json'
const gz=b=>gzipSync(b,{level:9}).length
const js=gz(fs.readFileSync('tiny.mjs'))
const configs=[[[85,15,9,.13,.6,1.6],[50,10,9,.13,.6,1.35]]]
const val=fs.readFileSync('.work/tune-authors.jsonl','utf8').trim().split('\n').map(s=>JSON.parse(s)).filter(r=>r.split==='validation')
const scores=[]
function score(i){
 const bin=(k,v)=>fs.readFileSync('.work/tune-'+k+v+'.bin')
 const header=Buffer.alloc(16)
 ;[.5,choice.block,choice.missing,.55].forEach((v,i)=>header.writeFloatLE(v,i*4))
 const raw=Buffer.concat([header,bin('article',0),bin('title',choice.title),bin('date',choice.date),bin('body',choice.body),bin('a',i),bin('b',i)])
 fs.writeFileSync('.work/runtime/v2/tiny.bin',raw)
 return import('./.work/runtime/v2/compact.js?i='+i).then(({runAuthorHybrid})=>{
  for(const row of val){
   const n=row.keys.length
   const x=Float32Array.from(row.x)
   const a=new Float32Array(n*80)
   for(let j=0;j<n;j++)a.set(x.subarray(j*242,j*242+80),j*80)
   row.probs=runAuthorHybrid(null,a,null,null,row.bl,n)
  }
  for(const cut of [.25,.35,.45,.5,.55,.65,.75]){
   let all=0,correct=0
   const sites=new Map()
   for(const row of val){
    const pred=new Set(row.keys.filter((k,j)=>row.probs[j]>=Math.fround(cut)&&k))
    const hits=row.gold.filter(k=>pred.has(k)).length
    const exact=hits===pred.size&&hits===row.gold.length
    const ok=row.good&&(exact||2*hits>=.9*(pred.size+row.gold.length))
    const pair=sites.get(row.site)||[0,0];pair[0]+=+ok;pair[1]++;sites.set(row.site,pair)
    all+=+ok
    correct+=+exact
   }
   raw.writeFloatLE(cut,12)
   scores.push({author:i,cut,all,correct,siteMean:+([...sites.values()].reduce((sum,[a,b])=>sum+a/b,0)/sites.size).toFixed(5),gzip:js+gz(raw)})
  }
 })
}
function best(){
 return scores.filter(x=>x.gzip<99600).sort((a,b)=>b.all-a.all||b.siteMean-a.siteMean||b.correct-a.correct||Math.abs(a.cut-.5)-Math.abs(b.cut-.5)||a.gzip-b.gzip)[0]
}
async function round(variants){
 const ids=variants.map(v=>configs.push(v)-1)
 if(!ids.length)ids.push(0)
 fs.writeFileSync(configPath,JSON.stringify(configs))
 execFileSync('sh',['py.sh','authors.py','tune',...ids.map(String)],{stdio:'inherit'})
 for(const i of ids)await score(i)
 console.log('Leader',best())
}
await round([])
const [a,b]=configs[best().author]
await round([[[65,12,6,.145,.3,1],b],[[82,13,10,.14,.85,2.5],b],[a,[42,8,12,.14,.35,1]]])
const [c,d]=configs[best().author]
await round([[c,[52,9,7,.125,.8,2]],[[...c.slice(0,4),0,1],d],[[70,14,14,.15,.55,2],d]])
const lead=best()
fs.writeFileSync(path,JSON.stringify({...choice,author:lead.author,cut:lead.cut,configs,validation:scores},null,2)+'\n')
