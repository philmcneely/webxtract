import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
const home=path.resolve(process.env.V2_MODULES||'node_modules')
const {build}=await import(pathToFileURL(home+'/esbuild/lib/main.js'))
const entities=fs.existsSync(home+'/htmlparser2/node_modules/entities')?home+'/htmlparser2/node_modules/entities':home+'/entities'
const dir=process.argv[2]
const file=dir+'/trace.mjs'
await build({entryPoints:['entry.mjs'],platform:'node',format:'esm',bundle:true,
 alias:{htmlparser2:home+'/htmlparser2/dist/esm/Parser.js',entitiesDirect:entities+'/dist/esm/decode.js'},
 plugins:[{name:'training-only',setup(b){b.onResolve({filter:/parameters\.js$/},()=>({path:'parameters',namespace:'fit'}))
  b.onLoad({filter:/.*/,namespace:'fit'},()=>({contents:'export default {bias:1,cols:[],coef:[]}'}))
  b.onLoad({filter:/src\/index\.js$/},({path})=>{
  const s=fs.readFileSync(path,'utf8')
  return {contents:'import {evidence as traceEvidence} from "./presence.js";\n'+s.replace(/const chosen = chooseAuthors.*;/,'$&\n globalThis.trace = traceEvidence(s2Features,authorProbs,chosen);')}
 })}}],outfile:file})
fs.copyFileSync('tiny.bin',dir+'/tiny.bin')
const {extractV2}=await import(pathToFileURL(path.resolve(file)))
const rows=JSON.parse(fs.readFileSync(dir+'/manifest.json'))
for(const row of rows){
 globalThis.trace=null
 const result=await extractV2(fs.readFileSync(dir+'/'+row.key+'.html','utf8'),{url:row.url})
 row.features=globalThis.trace
 row.predicted=result.authors.length>0
}
fs.writeFileSync(dir+'/features.json', JSON.stringify(rows))
