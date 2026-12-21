"""Attach an unrelated credit to matched signed and unsigned training pages."""
from pathlib import Path
import hashlib,sys,json,re
root=Path(sys.argv[1])
rows=json.loads((root/'manifest.json').read_text())
bykey={p['key']:p for p in rows}
templates=json.loads(Path(__file__).with_name('templates.json').read_text())
assert len(templates)==8
for r in list(rows):
 if r['kind']!='masked':continue
 orig=bykey[r['key'].removesuffix('-masked')]
 n=int(hashlib.sha256(orig['key'].encode()).hexdigest(),16)%len(templates)
 for page in [r,orig]:
    html=(root/(page['key']+'.html')).read_text(errors='replace')
    if n in (0,1,5,7):html=re.sub(r'(<body\b[^>]*>)',r'\1'+templates[n],html,count=1,flags=re.I)
    else:html=re.sub('</body>',templates[n]+'</body>',html,count=1,flags=re.I)
    key=page['key']+'-decoy'
    (root/(key+'.html')).write_text(html)
    rows.append(dict(page,kind='decoy' if page['label'] else 'masked',key=key))
(root/'manifest.json').write_text(json.dumps(rows))
