import fs from 'node:fs'
import {resolve} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
const [archive,libs,dest]=process.argv.slice(2).map(x=>resolve(x))
const rows=JSON.parse(fs.readFileSync(new URL('./reference.json',import.meta.url)))
const content=rows.map(({id,sha256})=>{
 const raw=gunzipSync(fs.readFileSync(archive+'/html/'+id+'.html.gz'))
 if(createHash('sha256').update(raw).digest('hex')!==sha256)throw Error(id)
 return raw.toString()
})
const models={}
for(const [key,folder] of Object.entries({T:'v2-tiny',V:'v2-tiny-v5',C:'v2-tiny-v6'})){
 const {extractV2}=await import(new URL('../../'+folder+'/tiny.mjs',import.meta.url))
 models[key]=(html,url)=>extractV2(html,{url})
}
models.L=(await import(libs+'/light-min/index.mjs')).extract
models.J=(await import(libs+'/readability-min/index.cjs')).extract
const names=Object.keys(models),times=Object.fromEntries(names.map(k=>[k,[]]))
const results=rows.map(()=>({}))
for(let pass=-1;pass<names.length;pass++){
 for(let i=0;i<(pass<0?20:rows.length);i++){
  for(let j=0;j<names.length;j++){
   const k=names[(i+j+pass+names.length)%names.length]
   let out,error
   const t=performance.now()
   try{out=await models[k](content[i],rows[i].url)}catch(e){error=String(e)}
   if(pass<0)continue
   times[k].push(performance.now()-t)
   const parsed=error?{error}:['L','J'].includes(k)?
    {t:out?.title,a:out?.byline,b:out?.textContent,d:out?.publishedTime}:
    {t:out.title,a:out.authors,b:out.bodyText,d:out.publishedAt,veto:out.bylineSuppressed}
   if(pass && JSON.stringify(parsed)!==JSON.stringify(results[i][k]))throw Error('Unstable output '+k+' '+i)
   results[i][k]=parsed
  }
 }
}
fs.mkdirSync(dest,{recursive:true})
fs.writeFileSync(dest+'/timings.json',JSON.stringify(times))
fs.writeFileSync(dest+'/predictions.json',JSON.stringify(results))
for(const [k,s] of Object.entries(times)){
 s.sort((a,b)=>a-b)
 console.log(k,[.5,.95].map(p=>s[Math.floor(s.length*p)].toFixed(3)))
}
