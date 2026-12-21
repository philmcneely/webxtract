"""Generate byline-removed variants exclusively from the training split."""
import gzip,json,re,sys,unicodedata
from pathlib import Path
from bs4 import BeautifulSoup
from urllib.parse import urlsplit
base,archive,out=map(Path,sys.argv[1:])
out.mkdir(exist_ok=True)
rows=[]
def add(url,key,html,positive,kind,split):
    (out/(key+'.html')).write_bytes(html)
    rows.append(dict(url=url,key=key,label=int(positive),kind=kind,split=split,host=urlsplit(url).hostname))
def norm(x):
    return ''.join(c for c in unicodedata.normalize('NFKD',x.lower()) if c.isalnum())
def unsigned(html,names):
    s=BeautifulSoup(html.decode('utf-8','replace'),'lxml')
    for n in s.select('script[type*="ld+json"],meta[name*="author" i],meta[property*="author" i],meta[name*="creator" i],meta[name^="twitter:data" i]'):
        n.decompose()
    keys=[norm(x) for x in names if len(norm(x))>=3]
    if not keys:return
    for n in s.select('[rel=author],[itemprop=author],[class*="byline" i],[class*="author" i],a[href*="/author/"]'):
        if n.parent and len(n.get_text())<850:n.decompose()
    for v in list(s.find_all(string=True)):
        if not v.parent or v.parent.name in ['script','style'] or len(v)>360:continue
        if any(k in norm(v) for k in keys):v.extract()
    plain=norm(s.get_text(' ',strip=True))
    if len(plain)<600 or any(k in plain for k in keys):return
    return str(s).encode()
for p in json.loads((base/'manifest.json').read_text())['pages']:
    if p['split']!='train' or not p['is_article']:continue
    names=json.loads((base/p['label_path']).read_text())['authors']
    html=(base/p['html_path']).read_bytes()
    add(p['url'],p['page_id'],html,bool(names),'original','train')
    if names:
        variant=unsigned(html,names)
        if variant:add(p['url'],p['page_id']+'-masked',variant,False,'masked','train')
for p in json.loads(Path(__file__).with_name('supplement.json').read_text()):
    html=gzip.decompress((archive/'html'/(p['id']+'.html.gz')).read_bytes())
    add(p['url'],p['id'],html,p['label'],'supplement','train')
(out/'manifest.json').write_text(json.dumps(rows))
print(len(rows),'examples')
