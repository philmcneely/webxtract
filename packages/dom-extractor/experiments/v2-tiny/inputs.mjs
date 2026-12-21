import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
export const source=path.resolve(process.env.V2_SRC||'../../src/v2')
export const data=path.resolve(process.env.V2_DATA||'../../../../data/learned_extraction/v2_semantic')
export function moduleFor(name){return import(pathToFileURL(path.join(source,name+'.js')))}
export function* examples(splits){
 for(const p of JSON.parse(fs.readFileSync(path.join(data,'manifest.json'))).pages){
  if(!splits.includes(p.split))continue
  const label=JSON.parse(fs.readFileSync(path.join(data,p.label_path)))
  yield {p,label,html:fs.readFileSync(path.join(data,p.html_path),'utf8')}
 }
}
