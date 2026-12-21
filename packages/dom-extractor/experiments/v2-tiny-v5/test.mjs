import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {gzipSync} from 'node:zlib'
import {extractV2} from './tiny.mjs'
import {chooseAuthors} from './src/selection.js'
test('combined gzip budget',()=>{
 const n=['tiny.bin','tiny.mjs'].map(file=>gzipSync(readFileSync(new URL(file,import.meta.url)),{level:9}).length)
 assert.ok(n[0]+n[1]<100000)
})
test('keep a credited person while excluding high scoring topics',()=>{
 const x=new Float32Array(160)
 x[2]=1
 x[80+4]=1
 const names=['Tae Kim','#Productivity'].map(name=>({name,normKey:name.toLowerCase(),blockIndices:[1]}))
 assert.deepEqual([...chooseAuthors(names,x,[.9,.95],.55)],[0])
})
test('a high score without credit evidence can return no authors',()=>{
 assert.equal(chooseAuthors([{name:'Open Source'}],new Float32Array(80),[.9],.55).size,0)
})
test('recover a corroborated person despite a low score',()=>{
 const x=new Float32Array(80)
 for(const i of [0,16,19])x[i]=1
 assert.deepEqual([...chooseAuthors([{name:'Tae Kim'}],x,[.01],.55)],[0])
})
test('one document, no mutable state across calls',async()=>{
 const html='<html><head><title>Testing the article extractor</title></head><body><article><h1>Testing the article extractor</h1><time datetime="2024-03-14">March 14, 2024</time><p>By Ada Lovelace</p>'+('<p>We built a new system to run these tests and evaluate the results under load. This is the first published set of results.</p>'.repeat(12))+'</article></body></html>'
 const a=await extractV2(html)
 assert.equal(a.isArticle,true)
 assert.equal(a.title,'Testing the article extractor')
 assert.ok(a.bodyText.includes('under load'))
 await extractV2('<nav>Back</nav>')
 assert.deepEqual(await extractV2(html),a)
 await assert.rejects(extractV2(''))
})
