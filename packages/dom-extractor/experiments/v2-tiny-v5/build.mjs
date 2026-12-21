import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {gzipSync,brotliCompressSync} from 'node:zlib'
const nm=path.resolve(process.env.V2_MODULES||'node_modules')
const {build}=await import(pathToFileURL(nm+'/esbuild/lib/main.js'))
const entities=fs.existsSync(nm+'/htmlparser2/node_modules/entities')?nm+'/htmlparser2/node_modules/entities':nm+'/entities'
const alias={htmlparser2:nm+'/htmlparser2/dist/esm/Parser.js',entitiesDirect:entities+'/dist/esm/decode.js'}
const built=await build({entryPoints:['entry.mjs'],bundle:true,alias,platform:'node',target:'node20',format:'esm',charset:'utf8',minify:true,write:false,legalComments:'none'})
fs.writeFileSync('tiny.mjs',built.outputFiles[0].contents)
function size(f){
 const b=fs.readFileSync(f)
 return [b.length,gzipSync(b,{level:9}).length,brotliCompressSync(b).length]
}
const a=size('tiny.mjs'),b=size('tiny.bin')
console.log('raw, gzip, brotli',a.map((x,i)=>x+b[i]))
