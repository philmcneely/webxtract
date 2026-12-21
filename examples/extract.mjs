import { readFile } from 'node:fs/promises'
import { extract } from '../packages/dom-extractor/dist/index.js'

const html = await readFile(new URL('./article.html', import.meta.url), 'utf8')
const url = 'https://example.org/blog/batched-writes'
const { title, authors, publishedAt, bodyText } = await extract(html, { url })

console.log(JSON.stringify({ title, authors, publishedAt, bodyText }, null, 2))
