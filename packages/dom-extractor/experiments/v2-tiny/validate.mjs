import {moduleFor,examples} from './inputs.mjs'
import fs from 'node:fs'
import {gzipSync} from 'node:zlib'
const {normalizeAuthorKey:key}=await moduleFor('author-text')
const mode=process.argv[2],refit=mode==='refit'||mode==='finish',stage=refit?'refit':'tune'
const file='.work/choice.json'
const settings=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):{}
const jsSize=gz(fs.readFileSync('tiny.mjs'))
function gz(x){return gzipSync(x,{level:9}).length}
function checkpoint(c,authors=true){
 const cutoffs=Buffer.alloc(16)
 ;[.5,c.block,c.missing,c.cut].forEach((v,i)=>cutoffs.writeFloatLE(v,i*4))
 const part=(k,i)=>fs.readFileSync('.work/'+stage+'-'+k+i+'.bin')
 return Buffer.concat([cutoffs,part('article',0),part('title',c.title),part('date',c.date),part('body',c.body),...(authors?[part('a',c.author),part('b',c.author)]:[Buffer.alloc(12)])])
}
function f1(a,b){
 const toks=s=>s?.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]
 const x=toks(a),y=toks(b),m=new Map()
 for(const t of x)m.set(t,(m.get(t)||0)+1)
 let n=0
 for(const t of y)if(m.get(t)>0){m.set(t,m.get(t)-1);n++}
 return x.length+y.length?2*n/(x.length+y.length):1
}
async function running(c,authors=false){
 const bytes=checkpoint(c,authors)
 fs.writeFileSync('.work/tiny.bin',bytes)
 const name='.work/probe.mjs'
 fs.writeFileSync(name,fs.readFileSync('tiny.mjs'))
 return (await import('./'+name+'?'+Math.random())).extractV2
}
if(mode==='select'){
 const scores=[]
 for(const i of [0,1]){
  const fn=await running({title:i,date:i,body:i,block:.55,missing:.74,cut:.55})
  const totals={title:0,date:0,body:0,article:0}
  for(const {p,html,label:r} of examples(['validation'])){
   const a=await fn(html,{url:p.url})
   totals.article+=+(a.isArticle===r.is_article)
   if(!r.is_article)continue
   totals.title+=+(f1(a.title,r.title)>=.9)
   totals.date+=+(a.publishedAt===r.published_at)
   totals.body+=+(f1(a.bodyText,r.body_text)>=.9)
  }
  console.log(i,totals)
  scores.push(totals)
 }
 const c={article:0,block:.55,missing:.74,cut:.55,stageScores:scores}
 for(const k of ['title','date','body'])c[k]=+(scores[1][k]>scores[0][k])
 fs.writeFileSync(file,JSON.stringify(c))
}else if(mode==='columns'||mode==='refit'){
 // Attach the predicted first-stage information to each author's row.
 const dir='.work/runtime/v2'
 const src=fs.readFileSync(dir+'/index.js','utf8').replace('const authorProbs =','globalThis.captured=[s2Features,ai.candidates];const authorProbs =')
 fs.writeFileSync(dir+'/capture.mjs',src)
 fs.writeFileSync(dir+'/tiny.bin',checkpoint(settings,false))
 const {extractWithBundle}=await import('./'+dir+'/capture.mjs')
 const {limits}=await import('./'+dir+'/compact.js')
 const {buildCandidateRelFeatures:rel}=await moduleFor('inference')
 const model={manifest:{thresholds:limits,author_uses_stage1:true,gbdt_groups:['date']}}
 const out=fs.openSync('.work/'+stage+'-authors.jsonl','w')
 for(const {p,html,label:y} of examples(['train','validation'])){
  globalThis.captured=null
  const a=extractWithBundle(html,model,{url:p.url})
  const [x,c]=globalThis.captured||[[],[]],gold=new Set(y.authors.map(n=>key(n)).filter(Boolean))
  const good=a.isArticle===y.is_article&&f1(y.title,a.title)>=.9&&a.publishedAt===y.published_at&&f1(y.body_text,a.bodyText)>=.9
  const row={site:p.website,split:p.split,good,article:y.is_article,gold:[...gold],keys:c.map(v=>key(v.name)),bl:c.map(v=>v.blockIndices),x:[...rel(x,c.length,80)]}
  fs.writeSync(out,JSON.stringify(row)+'\n')
 }
}else if(mode==='finish'){
 const raw=checkpoint(settings)
 console.log({jsSize,model:gz(raw),total:jsSize+gz(raw)})
 if(jsSize+gz(raw)>=100000)throw Error('Size gate')
 fs.writeFileSync('tiny.bin',raw)
 fs.copyFileSync(file,'selection.json')
}
