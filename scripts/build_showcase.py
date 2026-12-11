"""Package generated public acceptance reports as a buildless review site."""
import argparse
import json
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from atlas_view import build_html
from fullstack_review import build_audit

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--reports',type=Path,required=True)
parser.add_argument('--output',type=Path,required=True)
args=parser.parse_args()
args.output.mkdir(parents=True,exist_ok=True)
css='''<style>.sample-bar{display:flex;align-items:center;gap:18px;flex-wrap:wrap;padding:12px 30px;background:#121b27;border-bottom:1px solid #273241;font-size:13px}.sample-bar span{color:#a4b0c2;font-size:12px;letter-spacing:1px}.sample-bar a{padding:4px 9px;border-radius:5px;color:#a4b0c2}.sample-bar a[aria-current=page]{background:#24414a;color:#68e1e8}.sample-bar .download{margin-left:auto}@media(max-width:720px){.sample-bar{padding:10px 18px;gap:10px}.sample-bar span{width:100%}.sample-bar .download{margin-left:0}}</style>'''
samples=[('relay','index.html','Relay'),('flask','flask.html','Flask')]
if (args.reports/'larp.json').exists(): samples=[('larp','index.html','LARP'),('relay','relay.html','Relay'),('flask','flask.html','Flask')]
if (args.reports/'fullstack.json').exists(): samples.append(('fullstack','fullstack.html','Full stack'))
for name,page,label in samples:
    report=json.loads((args.reports/f'{name}.json').read_text())
    nav='<nav class="sample-bar" aria-label="Acceptance snapshots"><span>REAL REPOSITORY SCANS</span>'
    for target,href,label in samples:
        current=' aria-current="page"' if name==target else ''
        nav+=f'<a href="{href}"{current}>{label}</a>'
    if (args.reports/'fullstack-audit.json').exists():nav+='<a href="fullstack-audit.html">Visibility audit</a>'
    nav+='<span class="download">PINNED EXAMPLES · USE SEARCH GITHUB FOR YOUR OWN</span></nav>'
    html=build_html(report).replace('</head>',css+'</head>',1).replace('</header>','</header>'+nav,1)
    (args.output/page).write_text(html,encoding='utf-8')
    (args.output/f'{name}.json').write_text(json.dumps(report,separators=(',',':')),encoding='utf-8')
if (args.reports/'fullstack-audit.json').exists():
    audit=json.loads((args.reports/'fullstack-audit.json').read_text())
    (args.output/'fullstack-audit.html').write_text(build_audit(audit),encoding='utf-8')
print(f'Showcase written to {args.output}')
