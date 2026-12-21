from pathlib import Path
p=Path('assemble.py')
s=p.read_text()
s=s.replace("page=page.replace('</select>'", """page=page.replace('<button data-filter="miss">Miss</button>','<button data-filter="miss">Miss</button><button data-filter="diff" title="Pages where the models pass different checks">Diff</button>').replace('</style>','.segments{grid-template-columns:repeat(4,1fr);gap:1px}.segments button{padding:6px 1px;font-size:11px} .contrast{border:1px solid var(--border);border-radius:8px;margin:8px 0 12px;padding:10px;font-size:12px;line-height:1.6;color:var(--muted)} .contrast button {border:none;background:none;padding:0;color:var(--violet);font-size:12px} .contrast .delta{color:var(--amber)}</style>')
 page=page.replace('</select>'""")
s=s.replace('stats={k:json.loads',""" app=app.replace('function browse(){', '''function differs(p){
 const a=stats.Full[p.id].checks,b=stats.Tiny[p.id].checks;
 return Object.keys(a).some(k=>a[k]!==b[k]);
}
function comparison(){
 if(!data.checks)return '';
 const alt=engine==='Full'?'Tiny':'Full', other=stats[alt][current.id],changes=Object.keys(names).filter(k=>data.checks[k]!==other.checks[k]);
 return '<div class="contrast"><button id="swap">'+alt+' · '+count(other)+'/5 checks ↗</button><div class="'+(changes.length?'delta':'')+'">'+(changes.length?'Different checks · '+changes.map(k=>names[k]).join(', '):'Both models pass the same checks.')+'</div></div>'
}
function browse(){''').replace("miss:'Miss '+(found.length-hits)","miss:'Miss '+(found.length-hits),diff:'Diff '+found.filter(differs).length").replace("found.filter(p=>filter==='all'||(filter==='pass')===valid(p))","found.filter(p=>filter==='diff'?differs(p):filter==='all'||(filter==='pass')===valid(p))").replace("switchModel();filter='all';", "switchModel();if(filter!=='diff')filter='all';")
 app=app.replace("    Object.keys(names).filter(k=>p.is_article", "    comparison()+Object.keys(names).filter(k=>p.is_article").replace("  const el=event.target.closest('[data-id]", "  if(event.target.id==='swap'){$('model').value=engine==='Full'?'Tiny':'Full';$('model').onchange();return}\\n  const el=event.target.closest('[data-id]")
stats={k:json.loads""")
p.write_text(s)
