import {build} from 'esbuild'
import fs from 'node:fs'
import {resolve} from 'node:path'
const dir=resolve(process.argv[2])
const adapters=[
 ['light-min/index.mjs','esm',`import {Readability} from "@mozilla/readability";import {parseHTML} from "linkedom";export function extract(html,url){const {document}=parseHTML(html);Object.defineProperty(document,"documentURI",{value:url});Object.defineProperty(document,"baseURI",{value:url});return new Readability(document).parse()}`],
 ['readability-min/index.cjs','cjs',`import {Readability} from "@mozilla/readability";import {JSDOM,VirtualConsole} from "jsdom";export function extract(html,url){const d=new JSDOM(html,{url,virtualConsole:new VirtualConsole()});try{return new Readability(d.window.document).parse()}finally{d.window.close()}}`]
]
for(const [file,format,contents] of adapters){
 await build({bundle:true,minify:true,platform:'node',target:'node20',legalComments:'none',format,
  stdin:{contents,resolveDir:process.cwd()},outfile:resolve(dir,file),external:['canvas']})
}
const helper='node_modules/jsdom/lib/jsdom/living/xhr/xhr-sync-worker.js'
if(fs.existsSync(helper))await build({bundle:true,minify:true,platform:'node',target:'node20',legalComments:'none',format:'cjs',entryPoints:[helper],outfile:resolve(dir,'readability-min/xhr-sync-worker.js'),external:['canvas']})
