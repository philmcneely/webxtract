import {source} from './inputs.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {gzipSync,brotliCompressSync} from 'node:zlib'
const nm=path.resolve(process.env.V2_MODULES||'../../node_modules')
const {build}=await import(pathToFileURL(nm+'/esbuild/lib/main.js'))
const dir=path.resolve('.work/runtime'),v2=dir+'/v2'
fs.mkdirSync(v2,{recursive:true})
const read=p=>fs.readFileSync(p,'utf8')
for(const f of ['index','author-text','metadata','candidates','inference','html-tree','dates']){
 let src=read(source+'/'+f+'.js')
 if(f==='index')src=src.replace('from "./inference.js"','from "./compact.js"')
 if(f==='html-tree')src=src.replace('from "htmlparser2"','from '+JSON.stringify(nm+'/htmlparser2/dist/esm/Parser.js'))
 if(f==='metadata'){
  const sub=nm+'/htmlparser2/node_modules/entities'
  src=src.replace('from "entities"','from '+JSON.stringify((fs.existsSync(sub)?sub:nm+'/entities')+'/dist/esm/decode.js'))
 }
 if(f==='candidates')src=src.replace('import { hashTextBatch } from "./text-hash.js";','function hashTextBatch(){return null}')
 fs.writeFileSync(v2+'/'+f+'.js',src)
}
fs.copyFileSync('compact.js',v2+'/compact.js')
fs.writeFileSync(dir+'/index.js',`import {extractWithBundle} from "./v2/index.js"
import {limits} from "./v2/compact.js"
const model={manifest:{gbdt_groups:["date"],author_uses_stage1:true,thresholds:limits}}
export async function extractV2(html,{url=null}={}){
 if(typeof html!=="string"||!html.trim()||new TextEncoder().encode(html).length>10485760||!/<[a-zA-Z][^>]*>/u.test(html))throw Error("Expected HTML up to 10 MB")
 return {modelVersion:"v2-tiny-1",...extractWithBundle(html,model,{url})}
}`)
const r=await build({entryPoints:[dir+'/index.js'],bundle:true,platform:'node',target:'node20',format:'esm',charset:'utf8',minify:true,write:false,legalComments:'none'})
fs.writeFileSync('tiny.mjs',r.outputFiles[0].contents)
for(const f of ['tiny.mjs','tiny.bin'])if(fs.existsSync(f)){
 const x=fs.readFileSync(f)
 console.log(f,x.length,gzipSync(x,{level:9}).length,brotliCompressSync(x).length)
}
