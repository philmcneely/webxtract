from pathlib import Path
import os,shutil,json,base64,struct
a=Path(os.environ['A'])
for f in ['index.js','v2/compact.js','v2/index.js']:
 shutil.copyfile(a/'.work/runtime'/f,Path('tiny')/f)
raw=(a/'tiny.bin').read_bytes()
Path('tiny/v2/tiny.bin').write_bytes(raw)
article,body,date,author=struct.unpack('<ffff',raw[:16])
Path('limits.json').write_text(json.dumps(dict(article=round(article,3),body=round(body,3),author=round(author,3))))
p=Path('tiny/v2/compact.js')
s=p.read_text()
p.write_text(s[:s.index('import {readFileSync')]+'''const bytes=Uint8Array.from(atob("'''+base64.b64encode(raw).decode()+'''"),c=>c.charCodeAt(0))
'''+s[s.index('const view='):])
