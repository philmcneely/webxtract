import {examples,moduleFor,source} from './inputs.mjs'
import {pathToFileURL} from 'node:url'
import fs from 'node:fs'
const {parseHtml,extractBlocks}=await moduleFor('html-tree')
const {buildPageContext,extractBodyFeatures,extractTitleCandidates,extractDateCandidates}=await moduleFor('candidates')
const {extractMetadata}=await moduleFor('metadata')
const {runBodyHybrid,runDateHybrid,runRanker,buildBodyWindowFeatures:windowFeatures,buildCandidateRelFeatures:rel}=await moduleFor('inference')
const {default:b}=await import(pathToFileURL(source+'/../v2-model.generated.js'))
const files={}
function add(k,x,y){
 const f=files[k]??=fs.openSync('.work/distill-'+k+'.f32','w')
 for(const a of [new Float32Array([y.length]),y,x])fs.writeSync(f,Buffer.from(a.buffer,a.byteOffset,a.byteLength))
}
for(const {p,html} of examples(['train','validation'])){
 const root=parseHtml(html),blocks=extractBlocks(root),m=extractMetadata(root)
 const ctx=buildPageContext(root,blocks,m,p.url)
 const bi=extractBodyFeatures(root,blocks,m,p.url,ctx)
 const {blockProbs,isArticleProb}=runBodyHybrid(b,bi.blockFeatures,bi.blockTextTokens,bi.pageFeatures,blocks.length)
 add('article',bi.pageFeatures,new Float32Array([isArticleProb]))
 if(blocks.length)add('body',windowFeatures(bi.blockFeatures,blocks.length,69,bi.pageFeatures,24),blockProbs)
 if(isArticleProb<.5)continue
 const t=extractTitleCandidates(root,blocks,m,p.url,ctx),nt=t.candidates.length
 if(nt)add('title',rel(t.features,nt,44),runRanker(b,'title','title',t.features,t.textTokens,nt).slice(0,nt))
 const d=extractDateCandidates(root,blocks,m,null,p.url,ctx),nd=d.candidates.length
 if(nd)add('date',rel(d.features,nd,52),runDateHybrid(b,d.features,d.contextTokens,nd).slice(0,nd))
}
