from pathlib import Path
import os,json,base64,gzip,sys
sys.path.insert(0,'oracle')
from eng_universe.extraction.v2.runtime import V2Extractor
d=Path(os.environ['D'])
e=V2Extractor(Path(os.environ['R'])/'eng_universe/extraction/checkpoints/v2_semantic_bundle.npz')
def enc(obj):
 return base64.b64encode(gzip.compress(json.dumps(obj,ensure_ascii=False,separators=(',',':')).encode(),6,mtime=0)).decode()
items=[];oracle={}
for p in json.loads((d/'manifest.json').read_text())['pages']:
 if p['split']!='test':continue
 r=json.loads((d/p['label_path']).read_text())
 html=(d/p['html_path']).read_bytes().decode()
 a=e.extract(html,url=p['url'])
 key=p['page_id']
 oracle[key]=[a.is_article,a.title,a.authors,a.published_at,a.body_text]
 items.append(dict(id=key,title=r['title'] or 'Non-article page',company=p['company'],site=p['website'],pack=enc(dict(html=html,ref=r))))
trials=json.loads(Path('../trials.json').read_text())
saved=json.loads(Path('../trials.js').read_text().split('=',1)[1].rstrip(';\n'))
for t in trials:
 obj=json.loads(gzip.decompress(base64.b64decode(saved[t['id']])))
 t['pack']=enc(dict(html=obj['html'],ref=None))
 t['url']=next(p['url'] for p in json.loads((d/'manifest.json').read_text())['pages'] if p['page_id']=='test-canva-333d8f-002')
Path('samples.json').write_text(json.dumps([items,trials],ensure_ascii=False))
Path('oracle.json').write_text(json.dumps(oracle))
print(len(items))
