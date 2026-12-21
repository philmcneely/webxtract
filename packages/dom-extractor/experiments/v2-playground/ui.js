'use strict';
const $=id=>document.getElementById(id);
let engine='Full',customURL=null;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pct=n=>n==null?'':(n*100).toFixed(2).replace(/\.00$/,'')+'%';
const names={article:'Page type',title:'Title',author:'Authors',date:'Published',body:'Body'};
const badge=k=>'<span class="tag '+k+'">'+names[k]+'</span>';
const words=s=>s?.match(/\S+/g)?.length||0;
const valid=p=>Object.values(p.checks).every(Boolean), count=p=>Object.values(p.checks).filter(Boolean).length;
const first='test-canva-333d8f-002';
let pages=[],trials=[],filtered=[],filter='all',current=null,view='article',active='',data=null,version=0,custom=null;
function differs(p){
 const a=stats.Full[p.id].checks,b=stats.Tiny[p.id].checks;
 return Object.keys(a).some(k=>a[k]!==b[k]);
}
function comparison(){
 if(!data.checks)return '';
 const alt=engine==='Full'?'Tiny':'Full', other=stats[alt][current.id],changes=Object.keys(names).filter(k=>data.checks[k]!==other.checks[k]);
 return '<div class="contrast"><button id="swap">'+alt+' · '+count(other)+'/5 checks ↗</button><div class="'+(changes.length?'delta':'')+'">'+(changes.length?'Different checks · '+changes.map(k=>names[k]).join(', '):'Both models pass the same checks.')+'</div></div>'
}
function browse(){
  const term=$('query').value.toLowerCase().trim();
  const found=pages.filter(p=>(p.company+' '+p.title+' '+p.id).toLowerCase().includes(term));
  const hits=found.filter(valid).length;
  $('count').textContent=pages.length+' · '+new Set(pages.map(p=>p.site)).size+' sites';
  for(const b of $('filters').children){
    const f=b.dataset.filter;
    b.textContent=({all:'All '+found.length,pass:'Pass '+hits,miss:'Miss '+(found.length-hits),diff:'Diff '+found.filter(differs).length})[f];
    b.classList.toggle('on',f===filter);
    b.setAttribute('aria-pressed',f===filter);
  }
  filtered=found.filter(p=>filter==='diff'?differs(p):filter==='all'||(filter==='pass')===valid(p));
  $('list').innerHTML=filtered.map(p=>'<button class="item'+(p.id===current?.id?' current':'')+'" data-id="'+esc(p.id)+'" title="'+esc(p.title)+'"><span class="site">'+esc(p.company)+'<span class="status '+(valid(p)?'':'miss')+'">'+count(p)+'/5</span></span><span class="clip">'+esc(p.title)+'</span></button>').join('')||'<div class="note">No matching pages.</div>';
  $('prev').disabled=$('next').disabled=!filtered.length;
}
async function unpack(encoded){
  const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
}
async function run(item,focus=false){
  const ticket=++version;
  current=item;
  active=item.target?'author':'';
  data=null;
  $('canvas').innerHTML='<div class="note">Loading document…</div>';
  $('details').textContent='';$('latency').textContent='';$('rerun').disabled=true;$('copy').disabled=true;
  for(const b of $('list').children)b.classList.toggle('current',b.dataset.id===item.id);
  if(focus)$('list').querySelector('.current')?.scrollIntoView({block:'nearest',inline:'nearest'});
  try{
    const row=item.id==='custom'?{html:custom,ref:null}:await unpack(item.pack);
    if(ticket!==version)return;
    const result=await globalThis[engine].run(row.html,row.ref,item.id==='custom'?customURL:item.url);
    if(item.checks&&Object.keys(result.checks).some(k=>item.checks[k]!==result.checks[k])){item.checks=result.checks;browse()}
    if(ticket!==version)return;
    data=result;$('latency').textContent=result.ms.toFixed(1)+' ms';
    $('latency').title='Live'+' model inference time, excluding page display';
    $('copy').disabled=false;
    if(item.target)view='article';
    render();inspect();
  }catch(err){if(ticket===version)$('canvas').textContent='Could not load the result. '+err.message}
  finally{if(ticket===version)$('rerun').disabled=false}
}
function step(delta){
  if(!filtered.length)return;
  const i=filtered.findIndex(p=>p.id===current?.id);
  run(filtered[i<0?(delta===1?0:filtered.length-1):(i+delta+filtered.length)%filtered.length],true);
}
function trialBox(){
  if(!current.target)return '';
  return '<div class="trial"><div class="flex"><h2>Name test</h2><div class="spacer"></div><small>Canva · modified examples</small></div><p>Can a rare name still look like an author? Compare the same two names in different places. The cutoff is ' + pct(limits[engine].author) + '.</p>'+
    trials.map((t,i)=>'<button data-trial="'+i+'" class="'+(t.id===current.id?'on':'')+'">'+['Original','Byline','Acknowledgments','Invented name'][i]+' · '+pct(t.score)+'</button>').join('')+
    '<p>'+esc(current.note)+'</p><div class="flex"><button data-jump="'+current.block+'">Inspect '+esc(current.target)+' in block '+current.block+' ↗</button><span class="check '+(current.chosen?'':'miss')+'">'+(current.chosen?'Selected':'Rejected')+'</span></div></div>';
}
function source(){
  const url=data.ref?.url;
  let label=esc(current.target?'Canva · name test':current.title);
  if(url&&/^https?:\/\//i.test(url)){
    const host=new URL(url).hostname;
    label='<a href="'+esc(url)+'" rel="noopener noreferrer" target="_blank">'+esc(host)+' ↗</a>';
  }
  return '<div class="source">'+label+'<span>'+data.blocks.length+' DOM blocks</span></div>';
}
function region(k,text){
  return '<div class="region '+k+(active===k?' active':'')+'" data-field="'+k+'" role="button" tabindex="0">'+badge(k)+text+'</div>';
}
function article(){
  const p=data.pred;
  if(!p.is_article)return '<div class="paper">'+source()+'<h2>Non-article page</h2><p class="note">The page classifier stopped extraction before the field models ran.</p><br><button data-tab="blocks">See discarded blocks</button></div>';
  const body=data.blocks.filter(b=>b.fields.includes('body')).map(b=>{
    const tag=/^h[1-6]$/.test(b.tag)?'h4':/^(pre|code)$/.test(b.tag)?'pre':'p';
    return '<'+tag+' title="Block '+b.id+' · '+pct(b.score)+'">'+esc(b.text)+'</'+tag+'>';
  }).join('');
  return '<article class="paper">'+source()+region('title','<h3>'+esc(p.title||'No title found')+'</h3>')+
    '<div class="byline">'+region('author','<span class="data">'+esc(p.authors.join(', ')||'None found')+'</span>')+
    region('date','<span class="data">'+esc(p.published_at||'None found')+'</span>')+'</div>'+
    region('body','<div class="prose">'+(body||'<p>No body found.</p>')+'</div>')+'</article>';
}
function blocks(){
  return '<div class="note">Parsed HTML in source order. Colored tags show the selected candidates and body blocks. Multiple mentions can point to the same field.</div><br>'+
    data.blocks.map(b=>'<div class="block '+(b.fields.length?'kept '+b.fields[0]:'')+'" id="b'+b.id+'"><div class="flex"><code>#'+b.id+' &lt;'+esc(b.tag)+'&gt;</code>'+b.fields.map(badge).join('')+'<span class="score">Body '+pct(b.score)+'</span></div>'+esc(b.text)+'</div>').join('');
}
function render(){
  if(!data)return;
  for(const btn of $('tabs').children){btn.classList.toggle('on',btn.dataset.tab===view);btn.setAttribute('aria-pressed',btn.dataset.tab===view)}
  const box=$('canvas');
  if(view==='html'||view==='json'){
    box.innerHTML='<pre class="code"></pre>';
    box.firstChild.textContent=view==='html'?data.html:JSON.stringify(data.raw,null,2);
  }else box.innerHTML=view==='blocks'?blocks():trialBox()+article();
  box.scrollTop=0;
}
function jump(n){
  if(view!=='blocks'){view='blocks';render()}
  const el=$('b'+n);
  $('canvas').querySelector('.focused')?.classList.remove('focused');
  if(el){el.classList.add('focused');el.scrollIntoView({block:'center'})}
}
function simple(k,p){
  return ({article:p.is_article?'Article':'Non-article',title:p.title||'None found',author:p.authors.join(', ')||'None found',date:p.published_at||'None found',body:words(p.body_text).toLocaleString()+' words'})[k];
}
function extra(k){
  if(k==='body'){
    return '<div class="detail"><p class="note">'+(data.ref?'Body token F1 '+pct(data.bodyF1)+'. ':'')+'The model keeps blocks with a score of at least ' + pct(limits[engine].body) + ', or the top block if none pass.</p>'+
      (data.pred.body_block_ids.length?'<button data-jump="'+data.pred.body_block_ids[0]+'">First body block ↗</button>':'')+
      '<details><summary>Extracted text</summary><div class="full">'+esc(data.pred.body_text)+'</div></details></div>';
  }
  if(k==='article')return '<div class="detail"><p class="note">The article cutoff is ' + pct(limits[engine].article) + '. Below that, the extractor skips all other fields.</p></div>';
  const items=data.candidates[k]||[];
  return '<div class="detail"><div class="note">'+items.length+' candidates · '+({author:'' + pct(limits[engine].author) + ' cutoff',title:'highest ranked title',date:'publication date'})[k]+'</div>'+
    items.map(c=>'<button class="opt '+(c.selected?'selected':'')+'" '+(c.blocks.length?'data-jump="'+c.blocks[0]+'"':'disabled')+'><span>'+esc(c.text)+'<br><small>'+[c.selected?'Selected':'Rejected',c.meta?'Metadata':'',c.blocks.length?'#'+c.blocks[0]+' ↗':''].filter(Boolean).join(' · ')+'</small></span><span class="score">'+pct(c.score)+'</span></button>').join('')+'</div>';
}
function inspect(){
  const p=data.pred,r=data.ref,checks=data.checks;
  const n=checks?count(data):0;
  const scores={article:p.is_article_confidence,title:p.title_confidence,author:p.author_confidences.length?Math.min(...p.author_confidences):null,date:p.published_at_confidence,body:p.body_confidence};
  const show=(k)=>'<div class="field '+k+(active===k?' active':'')+'"><button class="fieldbtn" data-field="'+k+'" aria-expanded="'+(active===k)+'"><span class="flex">'+badge(k)+'<span class="score">'+(k==='author'&&p.authors.length>1?'min ':'')+pct(scores[k])+'</span>'+(checks?'<span class="check '+(checks[k]?'':'miss')+'">'+(checks[k]?'Pass':'Miss')+'</span>':'')+'</span>'+esc(simple(k,p))+
    (k==='body'?'<div class="sub">'+p.body_block_ids.length+' of '+data.blocks.length+' blocks kept</div>':'')+'</button>'+
    (r&&!checks[k]?'<div class="expected">Expected '+esc(simple(k,r))+'</div>':'')+
    (active===k?extra(k):'')+'</div>';
  $('details').innerHTML='<div class="summary '+(checks&&n<5?'miss':'')+'"><span class="indicator"></span>'+(checks?n+' of 5 checks passed':current.target?'Name test':'Custom HTML')+'<small>'+(r?'Test split':'Unscored')+'</small></div>'+
    comparison()+Object.keys(names).filter(k=>p.is_article||k==='article'||(checks&&!checks[k])).map(show).join('')+
    '<p class="note">Click a field to see its evidence. Scores reflect model confidence. Pass and miss compare predictions with saved labels.</p>'+
    (r?'<details class="note"><summary>Reference labels</summary>'+Object.keys(names).map(k=>'<div class="full">'+names[k]+' · '+esc(k==='body'?r.body_text||'None':simple(k,r))+'</div>').join('')+'</details>':'')+
    '<details class="note"><summary>How scoring works</summary><p class="note">Page type and date must match. Title and body need at least 90% token F1. Normalized author sets need at least 90% F1. Missing values count as correct when both sides are empty. The author score shows the lowest selected score and the body score is the average of kept blocks. Scores are uncalibrated.</p></details>';
}
function choose(k,fromPaper){
  if(!data)return;
  active=active===k&&!fromPaper?'':k;
  inspect();
  if(active&&view==='blocks'){
    const block=data.blocks.find(b=>b.fields.includes(k));if(block)jump(block.id);
  }else if(view==='article'){
    for(const el of $('canvas').querySelectorAll('.region'))el.classList.toggle('active',el.dataset.field===active);
    if(active&&!fromPaper)$('canvas').querySelector('.region.'+k)?.scrollIntoView({block:'nearest'});
  }
  if(active)$('details').querySelector('.active .fieldbtn')?.scrollIntoView({block:'nearest'});
}
document.addEventListener('click',event=>{
  if(event.target.id==='swap'){$('model').value=engine==='Full'?'Tiny':'Full';$('model').onchange();return}
  const el=event.target.closest('[data-id],[data-filter],[data-tab],[data-field],[data-jump],[data-trial]');
  if(!el)return;
  const x=el.dataset;
  if(x.id)run(pages.find(p=>p.id===x.id));
  if(x.filter){filter=x.filter;browse();if(filtered.length&&!filtered.includes(current))run(filtered[0])}
  if(x.tab){view=x.tab;render()}
  if(x.field)choose(x.field,el.classList.contains('region'));
  if(x.jump)jump(x.jump);
  if(x.trial)run(trials[+x.trial]);
});
document.addEventListener('keydown',e=>{
  if($('dialog').open||['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)||e.ctrlKey||e.altKey||e.metaKey)return;
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();step(e.key==='ArrowLeft'?-1:1)}
  if(e.target.classList.contains('region')&&['Enter',' '].includes(e.key)){e.preventDefault();e.target.click()}
});
$('query').oninput=browse;
$('prev').onclick=()=>step(-1);$('next').onclick=()=>step(1);
$('copy').onclick=async()=>{
  if(!data)return;
  const text=view==='html'?data.html:view==='json'?JSON.stringify(data.raw,null,2):view==='blocks'?$('canvas').innerText:[data.pred.title,data.pred.authors.join(', '),data.pred.published_at,data.pred.body_text].filter(Boolean).join('\n\n');
  try{await navigator.clipboard.writeText(text);$('copy').textContent='Copied'}catch{
    const field=document.createElement('textarea');field.value=text;document.body.append(field);field.select();
    $('copy').textContent=document.execCommand('copy')?'Copied':'Select text';field.remove();
  }
  setTimeout(()=>$('copy').textContent='Copy',1400);
};
$('try').onclick=()=>run(trials[1]);$('rerun').onclick=()=>run(current);
$('upload').onclick=()=>$('dialog').showModal();$('close').onclick=()=>$('dialog').close();
$('file').onchange=async()=>{
  const file=$('file').files[0];if(!file)return;
  $('error').textContent='';$('paste').value='';
  if(file.size>10485760){$('error').textContent='Maximum size is 10 MB.';return}
  $('paste').value=await file.text();
};
$('submit').onclick=()=>{
  customURL=$('sourceURL').value.trim()||null;
  custom=$('paste').value;
  if(!custom.trim()||new Blob([custom]).size>10485760){$('error').textContent='Enter valid HTML up to 10 MB.';return}
  $('dialog').close();view='article';run({id:'custom',title:$('file').files[0]?.name||'Pasted HTML'});
};

function switchModel(){
  engine=$('model').value;
  for(const p of [...pages,...trials])Object.assign(p,stats[engine][p.id])
  $('mode').textContent=pages.filter(valid).length+'/'+pages.length+' pass · Live JS';
}
$('model').onchange=()=>{
 switchModel();if(filter!=='diff')filter='all';browse();run(current,true)
};
async function start(){
  [pages,trials]=SAMPLES;
  switchModel();
  const featured=[first,'meta-engineering-001','test-deliveroo-380e09-002','test-discord-c8e8f9-004','test-stitch-fix-7bc94b-003','test-jane-street-102fa1-004','meta-engineering-listing','test-gitlab-938437-001'];
  const rank=p=>featured.includes(p.id)?featured.indexOf(p.id):999;
  pages.sort((a,b)=>rank(a)-rank(b)||a.company.localeCompare(b.company));
  browse();await run(pages[0]);
}
start().catch(err=>$('canvas').textContent=err.message);
