import sys,json,re,base64
from pathlib import Path
def rd(p):return Path(p).read_text()
def inline(s):return re.sub(r'</script',r'<\\/script',s,flags=re.I)
def js(x):return inline(json.dumps(x,ensure_ascii=False,separators=(',',':')))
page=rd('index.html').replace('Run 06 · Hybrid','JS 2.0.0').replace('<span id="mode">','<select aria-label="Model" id="model"><option value="Full">V2 · Full</option></select><span id="mode">')
page=re.sub('<div id="offlineinfo">.*?</div>','',page)
page=page.replace('<input type="file"','<input id="sourceURL" type="url" placeholder="Source URL (optional)" aria-label="Optional source URL"><input type="file"')
page=page.replace('Inputs stay on this computer and are never saved.', 'Inference runs here, in your browser. The optional URL supplies context and is never fetched.')
page=page.replace('<link rel="stylesheet" href="/style.css">','<style>'+rd('style.css')+'\n#model,#sourceURL{font:inherit;border:1px solid var(--border);padding:7px;border-radius:7px;background:white;color:var(--ink)}#sourceURL{display:block;width:100%;margin:12px 0}#model{font-size:13px;color:var(--violet);font-weight:600} #mode{font-variant-numeric:tabular-nums}.fieldbtn{overflow-wrap:anywhere} .opt{overflow-wrap:anywhere}</style>')
app=rd('app.js').replace("const offline=typeof SNAPSHOT!=='undefined';","let engine='Full',customURL=null;")
app=app[:app.index('    let result;')]+"""    const row=item.id==='custom'?{html:custom,ref:null}:await unpack(item.pack);
    if(ticket!==version)return;
    const result=await globalThis[engine].run(row.html,row.ref,item.id==='custom'?customURL:item.url);
    if(item.checks&&Object.keys(result.checks).some(k=>item.checks[k]!==result.checks[k])){item.checks=result.checks;browse()}
"""+app[app.index('    if(ticket!==version)return;'):]
app=app.replace("(offline?'Recorded':'Live')","'Live'").replace('JSON.stringify(data.pred,null,2)','JSON.stringify(data.raw,null,2)').replace('45%',"' + pct(limits[engine].author) + '").replace('57.5%',"' + pct(limits[engine].body) + '").replace('65%',"' + pct(limits[engine].article) + '")
app=app.replace("if(e.target.classList.contains('region')","if(e.target.classList.contains('region')").replace("'INPUT','TEXTAREA'","'INPUT','TEXTAREA','SELECT'")
app=app.replace('Titles ignore case and punctuation. Author names are compared as normalized sets. Body text needs token F1 of at least 90%.','Title and body need at least 90% token F1. Normalized author sets need at least 90% F1.')
app=app.replace("  custom=$('paste').value;","  customURL=$('sourceURL').value.trim()||null;\n  custom=$('paste').value;")
app=app.replace("new Set(pages.map(p=>p.company))","new Set(pages.map(p=>p.site))")
app=app[:app.index('async function start(){')]+"""
function switchModel(){
  engine=$('model').value;
  for(const p of [...pages,...trials])Object.assign(p,stats[engine][p.id])
  $('mode').textContent=pages.filter(valid).length+'/'+pages.length+' pass · Live JS';
}
$('model').onchange=()=>{
 switchModel();filter='all';browse();run(current,true)
};
async function start(){
  [pages,trials]=SAMPLES;
  switchModel();
"""+app[app.index('  const featured='):]
engines=['Full']
if '--tiny' in sys.argv:
 engines+=['Tiny']
 page=page.replace('<button data-filter="miss">Miss</button>','<button data-filter="miss">Miss</button><button data-filter="diff" title="Pages where the models pass different checks">Diff</button>').replace('</style>','.segments{grid-template-columns:repeat(4,1fr);gap:1px}.segments button{padding:6px 1px;font-size:11px} .contrast{border:1px solid var(--border);border-radius:8px;margin:8px 0 12px;padding:10px;font-size:12px;line-height:1.6;color:var(--muted)} .contrast button {border:none;background:none;padding:0;color:var(--violet);font-size:12px} .contrast .delta{color:var(--amber)}</style>')
 page=page.replace('</select>','<option value="Tiny">V2 · Tiny</option></select>')
limits={'Full':dict(body=.55,article=.5,author=.55)}
if len(engines)>1:limits['Tiny']=json.loads(rd('limits.json'))
if len(engines)>1:
 app=app.replace('function browse(){', '''function differs(p){
 const a=stats.Full[p.id].checks,b=stats.Tiny[p.id].checks;
 return Object.keys(a).some(k=>a[k]!==b[k]);
}
function comparison(){
 if(!data.checks)return '';
 const alt=engine==='Full'?'Tiny':'Full', other=stats[alt][current.id],changes=Object.keys(names).filter(k=>data.checks[k]!==other.checks[k]);
 return '<div class="contrast"><button id="swap">'+alt+' · '+count(other)+'/5 checks ↗</button><div class="'+(changes.length?'delta':'')+'">'+(changes.length?'Different checks · '+changes.map(k=>names[k]).join(', '):'Both models pass the same checks.')+'</div></div>'
}
function browse(){''').replace("miss:'Miss '+(found.length-hits)","miss:'Miss '+(found.length-hits),diff:'Diff '+found.filter(differs).length").replace("found.filter(p=>filter==='all'||(filter==='pass')===valid(p))","found.filter(p=>filter==='diff'?differs(p):filter==='all'||(filter==='pass')===valid(p))").replace("switchModel();filter='all';", "switchModel();if(filter!=='diff')filter='all';")
 app=app.replace("    Object.keys(names).filter(k=>p.is_article", "    comparison()+Object.keys(names).filter(k=>p.is_article").replace("  const el=event.target.closest('[data-id]", "  if(event.target.id==='swap'){$('model').value=engine==='Full'?'Tiny':'Full';$('model').onchange();return}\n  const el=event.target.closest('[data-id]")
stats={k:json.loads(rd(k+'.json')) for k in engines}
src='globalThis.__weights="'+base64.b64encode(Path('runtime/v2-model.weights.bin').read_bytes()).decode()+'";\n'+''.join(inline(rd(k+'.js'))+'\n' for k in engines)+'delete globalThis.__weights;\nconst SAMPLES='+inline(rd('samples.json'))+',stats='+js(stats)+',limits='+js(limits)+';\n'+inline(app)
page=page.replace('<script src="/app.js"></script>','<script>'+src+'</script>')
assert page.count('</script>')==1
Path('ui.js').write_text(app)
notices=rd('dist/THIRD_PARTY_LICENSES.txt')+'\n'+rd('tiny/THIRD_PARTY_LICENSES.txt')
import html
page=page.replace('</body>','<template id="licenses">'+html.escape(notices)+'</template></body>')
Path('../V2-Playground.html').write_text(page)
