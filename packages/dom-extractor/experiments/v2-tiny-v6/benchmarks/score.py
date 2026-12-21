import json,sys,csv
from pathlib import Path
from eng_universe.extraction.v2.candidates import token_f1
from eng_universe.extraction.v2.author_text import normalize_author_key,parse_author_names
from eng_universe.extraction.v2.dates import parse_date_string

def keys(a):
    return {normalize_author_key(s) for s in a if normalize_author_key(s)}
archive,root=map(Path,sys.argv[1:])
body=json.loads((archive/'ground-truth.json').read_text())
refs=json.loads(Path(__file__).with_name('reference.json').read_text())
pred=json.loads((root/'predictions.json').read_text())
summary={}
with (root/'scores.csv').open('w',newline='') as file:
    writer=csv.writer(file)
    writer.writerow('site model gold_authors pred_authors title_f1 author_exact expected_date predicted_date body_f1 all_pass error'.split())
    for model in ['T','V','C','L','J']:
        scores=[]
        for ref,page in zip(refs,pred,strict=True):
            p=page[model]
            names=p.get('a') or []
            day=p.get('d')
            if model in ('L','J'):
                names=parse_author_names(names) if names else []
                date=parse_date_string(day.strip()) if day and day.strip() else None
                day=date.iso if date else None
            ok='error' not in p
            a=ok and keys(names)==keys(ref['authors'])
            t=token_f1(ref['title'],p.get('t'))
            b=token_f1(body[ref['id']]['articleBody'],p.get('b'))
            flags=[ok and t>=.9,a,ok and day==ref['day'],ok and b>=.9]
            present=bool(ref['authors'])
            scores.append([*flags,all(flags),a and present,a and not present,not ok])
            writer.writerow([ref['site'],model,'|'.join(ref['authors']),'|'.join(names),t,a,ref['day'],day,b,all(flags),p.get('error','')])
            if model=='C' and (p.get('veto') or not a): print(ref['site'],ref['authors'],names[:3],p.get('veto'))
        summary[model]=list(map(sum,zip(*scores)))
print(summary,'uncredited',sum(not p['authors'] for p in refs))
(root/'summary.json').write_text(json.dumps(summary))
