import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {gzipSync} from 'node:zlib'
import {extractV2} from './tiny.mjs'
test('combined gzip budget',()=>{
 const n=['tiny.bin','tiny.mjs'].map(file=>gzipSync(readFileSync(new URL(file,import.meta.url)),{level:9}).length)
 assert.ok(n[0]+n[1]<100000)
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
