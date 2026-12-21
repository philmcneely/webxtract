import {build} from 'esbuild'
import fs from 'node:fs'
import {gunzipSync} from 'node:zlib'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {extractV2} from './dist/index.js'
const read=p=>fs.readFileSync(p,'utf8')
const tiny=process.argv.includes('--tiny')
const src=tiny?'tiny':'runtime',name=tiny?'Tiny':'Full'
const js=await build({entryPoints:['trace.mjs'],bundle:true,globalName:name,format:'iife',target:'es2022',platform:'browser',minify:true,charset:'utf8',write:false,plugins:[{name:'inspect',setup(b){
 b.onLoad({filter:/trace\.mjs$/},()=>({contents:read('trace.mjs').replaceAll('./runtime/', './'+src+'/'),resolveDir:process.cwd()}))
 b.onLoad({filter:/\/v2\/index\.js$/},({path})=>({contents:read(path).replace('const thresholds =','Object.assign(globalThis.__trace,{blocks,blockProbs});const thresholds =').replace('const authorThresh =','Object.assign(globalThis.__trace,{ti,titleProbs,ai,authorProbs,di,dateProbs});const authorThresh =')}))
 b.onLoad({filter:/\/runtime\/index\.js$/},({path})=>({contents:read(path).replace('Buffer.byteLength(html, "utf8")','new TextEncoder().encode(html).byteLength')}))
 b.onLoad({filter:/v2-model.generated.js$/},({path})=>({contents:'const bytes=Uint8Array.from(atob(globalThis.__weights),c=>c.charCodeAt(0));\n'+read(path).slice(read(path).indexOf('const buf ='))}))
}}]})
const code=js.outputFiles[0].text
fs.writeFileSync(name+'.js',code)
if(!tiny)globalThis.__weights=fs.readFileSync('runtime/v2-model.weights.bin').toString('base64')
vm.runInThisContext(code)
const [pages,trials]=JSON.parse(read('samples.json')),gold=JSON.parse(read('oracle.json'))
const reference=tiny?(await import(process.env.A+"/tiny.mjs")).extractV2:extractV2
let ok=0,exact=0,passed=0
const info={}
for(const p of [...pages,...trials]){
 const {html,ref}=JSON.parse(gunzipSync(Buffer.from(p.pack,'base64')))
 const r=await globalThis[name].run(html,ref,p.url)
 const x=r.raw
 {const a=await reference(html,{url:ref?.url||p.url});assert.deepEqual(x,a);ok++}
 if(ref){
 if(JSON.stringify([x.isArticle,x.title,x.authors,x.publishedAt,x.bodyText])===JSON.stringify(gold[p.id]))exact++
 info[p.id]={checks:r.checks}
 if(Object.values(r.checks).every(Boolean))passed++
 }else{
 const c=r.candidates.author?.find(c=>c.text===p.target)
 info[p.id]={score:c?.score??null,chosen:c?.selected??false,block:c?.blocks[0]??null}
 }
}
console.log({name,ok,exact,passed,trials:trials.map(p=>info[p.id])})
fs.writeFileSync(name+'.json',JSON.stringify(info))
