import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import {extractV2} from '../tiny.mjs'
const pages=JSON.parse(readFileSync(new URL('./independent.json',import.meta.url)))
const models={C: (html,url)=>extractV2(html,{url}).then(x=>x.authors)}
if(process.env.TINY_ORIGINAL){
 const original=await import(resolve(process.env.TINY_ORIGINAL))
 models.T=(html,url)=>original.extractV2(html,{url}).then(x=>x.authors)
}
if(process.argv.includes('--compare')){
 const {Readability}=await import('@mozilla/readability')
 const {parseHTML}=await import('linkedom')
 const {JSDOM,VirtualConsole}=await import('jsdom')
 models.L=(html,url)=>{
  const {document}=parseHTML(html)
  for(const key of ['documentURI','baseURI'])Object.defineProperty(document,key,{value:url})
  return new Readability(document).parse()?.byline
 }
 models.J=(html,url)=>{
  const dom=new JSDOM(html,{url,virtualConsole:new VirtualConsole()})
  try{return new Readability(dom.window.document).parse()?.byline}finally{dom.window.close()}
 }
}
for(const page of pages){
 const content=readFileSync(resolve(process.argv[2],page.htmlPath))
 if(createHash('sha256').update(content).digest('hex')!==page.sha256)throw Error(page.url)
 for(const [key,fn] of Object.entries(models)){
  const row={url:page.url,model:key,expected:page.authors}
  try{row.authors=await fn(content.toString(),page.url)??null}catch(e){row.error=String(e)}
  console.log(JSON.stringify(row))
 }
}
