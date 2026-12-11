"""Run pinned, source-checked acceptance against real repositories (no target execution)."""
from __future__ import annotations
import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from atlas import build_atlas, git_value, impact_of
from atlas_view import build_html
from symbol_graph import build_symbol_graph

RELAY_SHA = 'd586f76d514086466fd0043f625c45857b29769b'
LARP_SHA = 'e2123dc75c32af4c8ecf2e87f56f3d5c790072e0'
FLASK_SHA = '49943b5a94413a530761350f04e896f76e8d620e'


def require(condition, description):
    if not condition: raise AssertionError(description)


def check_relay(checkout: Path):
    require(git_value(checkout,'rev-parse','HEAD')==RELAY_SHA, 'Relay commit must match the accepted snapshot')
    root=checkout/'relay'
    require('from \'./engine.js\'' in (root/'app.js').read_text().splitlines()[0], 'Independent source check: app imports engine on line 1')
    require("from '../engine.js'" in (root/'tests/engine.test.mjs').read_text().splitlines()[2], 'Independent source check: test imports engine on line 3')
    require('src="./app.js"' in (root/'index.html').read_text().splitlines()[16], 'Independent source check: HTML loads app on line 17')
    a=build_atlas(root,'https://github.com/Cramessar/cramessar.github.io',RELAY_SHA,'relay')
    expected={('index.html','app.js','loads',17),('index.html','styles.css','styles',10),('index.html','favicon.svg','loads',9),('app.js','engine.js','imports',1),('tests/engine.test.mjs','engine.js','imports',3),('README.md','docs/PRODUCTION_DESIGN.md','links',63)}
    require({(e['source'],e['target'],e['kind'],e['line']) for e in a['edges']}==expected,'All six expected relationships and source lines match')
    require(len(a['nodes'])==10 and not a['unresolved'],'Ten files, no unresolved local references')
    require([s['file'] for s in a['reading_path']]==['README.md','index.html','app.js','engine.js','tests/engine.test.mjs'],'Reading path reaches UI, logic, and tests')
    require({(i['file'],i['distance']) for i in impact_of(a,'engine.js')}=={('app.js',1),('tests/engine.test.mjs',1),('index.html',2)},'Engine impact reaches the two importers and HTML entry')
    symbols=build_symbol_graph(root,a)['symbols']
    approve=next(s for s in symbols if s['name']=='approve')
    require(approve['defined_in']=='engine.js' and approve['line']==121 and approve['used_in']==['app.js','tests/engine.test.mjs'],'Approval symbol points to exact definition and named import sites')
    require(all('/blob/'+RELAY_SHA+'/relay/' in n['url'] for n in a['nodes']),'Source permalinks include the exact revision and subdirectory')
    g=a['call_graph']; named={s['id']:s for s in g['symbols']}
    approve_fn=next(s for s in g['symbols'] if s['file']=='engine.js' and s['name']=='approve')
    evaluate_fn=next(s for s in g['symbols'] if s['file']=='engine.js' and s['name']=='evaluate')
    require(any(e['source']==approve_fn['id'] and e['target']==evaluate_fn['id'] and e['kind']=='call' and e['line']==126 for e in g['edges']), 'Relay approve calls evaluate at line 126')
    require(any(e['target']==approve_fn['id'] and named[e['source']]['file']=='app.js' and e['kind']=='call' and e['line']==208 for e in g['edges']), 'Relay UI callback calls approve at line 208')
    a['repository']['name']='Relay'
    return a, {'target':'Relay','revision':RELAY_SHA,'files':len(a['nodes']),'relationships':len(a['edges']),'unresolved':len(a['unresolved']),'checks':'passed','engine_dependents':3,'named_imported_symbols':len(symbols)}


def check_flask(checkout: Path):
    require(git_value(checkout,'rev-parse','HEAD')==FLASK_SHA,'Flask commit must match the accepted snapshot')
    # Expectations were read from the pinned source, independently of the resolver.
    checks=[('src/flask/__init__.py',2,'from .app import Flask'),
            ('src/flask/app.py',43,'from .sansio.app import App'),
            ('tests/test_basic.py',24,'import flask'),
            ('examples/tutorial/flaskr/__init__.py',3,'from flask import Flask')]
    for path,line,text in checks:
        require(text in (checkout/path).read_text().splitlines()[line-1],f'Source check {path}:{line}')
    a=build_atlas(checkout,'https://github.com/pallets/flask',FLASK_SHA)
    edges={(e['source'],e['target'],e['line']) for e in a['edges']}
    expected={('src/flask/__init__.py','src/flask/app.py',2),
              ('src/flask/app.py','src/flask/sansio/app.py',43),
              ('tests/test_basic.py','src/flask/__init__.py',24),
              ('examples/tutorial/flaskr/__init__.py','src/flask/__init__.py',3)}
    require(expected <= edges,'Public exports, relative modules, src-layout test imports, and example imports resolve')
    require(not a['notices'],'All inventoried Python files parse')
    require(a['unresolved'] and all(e['reason']=='dynamic-template' for e in a['unresolved']),'Template URLs remain explicitly unresolved')
    require(all('werkzeug' not in e['target'] for e in a['edges']),'External Werkzeug imports are not mapped to unrelated local symbols')
    require(a['entry_points'][0]['file']=='src/flask/__init__.py','Primary package surface wins over tutorial entry candidates')
    require(a['reading_path'][2]['file']=='src/flask/app.py','Reading path reaches the application implementation')
    impacts=impact_of(a,'src/flask/app.py')
    require(next(i['path'] for i in impacts if i['file']=='tests/test_basic.py')==['tests/test_basic.py','src/flask/__init__.py','src/flask/app.py'],'Test-to-package-to-implementation path is exact')
    symbols=build_symbol_graph(checkout,a)['symbols']
    flask=next(s for s in symbols if s['name']=='Flask' and s['defined_in']=='src/flask/app.py')
    require(flask['line']==108 and 'src/flask/__init__.py' in flask['used_in'],'Flask class has the correct definition and import evidence')
    require(all('/blob/'+FLASK_SHA+'/' in n['url'] for n in a['nodes']),'Source links pin the Flask snapshot')
    g=a['call_graph']; named={s['id']:s for s in g['symbols']}
    for caller,target,line in [('Flask.wsgi_app','Flask.full_dispatch_request',1658),('Flask.full_dispatch_request','Flask.dispatch_request',1051)]:
        require(('self.'+target.split('.')[-1]+'(') in (checkout/'src/flask/app.py').read_text().splitlines()[line-1],f'Flask method source check at {line}')
        require(any(named[e['source']]['qualified_name']==caller and named[e['target']]['qualified_name']==target and e['kind']=='call' and e['line']==line for e in g['edges']),f'Flask method path: {caller} to {target}')
    a['repository']['name']='Flask'
    roles={n['id']:n['role'] for n in a['nodes']}
    return a, {'target':'Flask','revision':FLASK_SHA,'files':len(a['nodes']),'relationships':len(a['edges']),'unresolved':len(a['unresolved']),'checks':'passed','app_dependents':len(impacts),'reachable_test_files':sum(roles[i['file']]=='test' for i in impacts),'named_imported_symbols':len(symbols)}



def check_larp(checkout: Path):
    require(git_value(checkout,'rev-parse','HEAD')==LARP_SHA,'LARP commit must match the accepted snapshot')
    checks=[('apps/larp/src/main.rs',6,'mod advisor;'),
            ('apps/larp/src/main.rs',62,'larp_gpu::Counting'),
            ('apps/larp/Cargo.toml',18,'larp-gpu.workspace = true'),
            ('crates/larp-gpu/src/lib.rs',18,'mod submitzones;'),
            ('shaders/replace/07c93bfb77fecebb.compute.hlsl',23,'#include "view_heap_layout.hlsli"'),
            ('shaders/replace/07c93bfb77fecebb.compute.hlsl',46,'#include "trace_shadow_rays.hlsli"')]
    for path,line,text in checks:
        require(text in (checkout/path).read_text().splitlines()[line-1],f'Source check {path}:{line}')
    a=build_atlas(checkout,'https://github.com/larpcity/larp',LARP_SHA)
    expected={('apps/larp/src/main.rs','apps/larp/src/advisor.rs','module',6),
              ('apps/larp/src/main.rs','crates/larp-gpu/src/lib.rs','imports',62),
              ('apps/larp/Cargo.toml','crates/larp-gpu/Cargo.toml','manifest',18),
              ('crates/larp-gpu/src/lib.rs','crates/larp-gpu/src/submitzones.rs','module',18),
              ('shaders/replace/07c93bfb77fecebb.compute.hlsl','shaders/replace/view_heap_layout.hlsli','includes',23),
              ('shaders/replace/07c93bfb77fecebb.compute.hlsl','shaders/replace/trace_shadow_rays.hlsli','includes',46)}
    require(expected <= {(e['source'],e['target'],e['kind'],e['line']) for e in a['edges']},'Rust module, Cargo dependency, qualified crate reference and shader includes match source lines')
    require(len(a['nodes'])==546 and len(a['edges'])==5945,'Pinned LARP inventory and relationship counts match')
    require(a['excluded'].get('oversized_files')==28,'Large source files are explicitly excluded')
    require(a['entry_points'][0]['file']=='apps/larp/src/main.rs','LARP executable is the first entry candidate')
    require([s['file'] for s in a['reading_path']][:3]==['README.md','Cargo.toml','apps/larp/src/main.rs'],'Reading path starts with project, workspace, executable')
    require({e['specifier'] for e in a['unresolved'] if e['kind']=='module'}=={'host','lower'},'Oversized Rust module targets remain unresolved')
    require(all('/blob/'+LARP_SHA+'/' in n['url'] for n in a['nodes']),'Source links pin the LARP snapshot')
    require(not any('relationships are unavailable' in n['message'] for n in a['notices']),'Shared native resolver ran successfully')
    graph=a['call_graph']; symbols={s['id']:s for s in graph['symbols']}
    functions=[s for s in graph['symbols'] if s['file']=='crates/larp-gpu/src/resource.rs' and s['kind']!='module']
    require(len(functions)==145,'All 145 resource.rs functions and methods are indexed')
    chosen=functions[31]
    require(chosen['qualified_name']=='Memory::for_resource' and chosen['line']==1104,'Function 32 is Memory::for_resource at line 1104')
    wanted=[('crates/larp-gpu/src/resource.rs',2796,'Memory::for_resource'),('crates/larp-gpu/src/resource.rs',1106,'Memory::new'),('crates/larp-gpu/src/resource.rs',1110,'resource_attributes'),('crates/larp-gpu/src/descriptor/host.rs',208,'crate::resource::element')]
    for path,line,text in wanted:
        require(text in (checkout/path).read_text().splitlines()[line-1],f'Function source check {path}:{line}')
    require(any(e['target']==chosen['id'] and symbols[e['source']]['name']=='committed' and e['line']==2796 and e['kind']=='call' for e in graph['edges']),'committed calls the selected method at line 2796')
    require({symbols[e['target']]['qualified_name'] for e in graph['edges'] if e['source']==chosen['id'] and e['kind']=='call'}=={'Memory::new','resource_attributes'},'Method 32 has the two source-verified dependencies')
    require(any(symbols[e['source']]['qualified_name']=='view_stride' and symbols[e['target']]['qualified_name']=='element' and e['line']==208 and e['kind']=='call' for e in graph['edges']),'Cross-file function call resolves to resource::element')
    return a, {'target':'LARP','revision':LARP_SHA,'files':len(a['nodes']),'relationships':len(a['edges']),'unresolved':len(a['unresolved']),'checks':'passed','excluded_oversized':28,'core_dependents':len(impact_of(a,'crates/larp-core/src/lib.rs'))}

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--relay',type=Path,required=True,help='Portfolio checkout at the pinned commit')
    parser.add_argument('--flask',type=Path,help='Optional Flask checkout at the pinned commit; checked after Relay')
    parser.add_argument('--larp',type=Path,help='Optional LARP checkout at the pinned commit')
    parser.add_argument('--output',type=Path,default=Path('/tmp/repomap-acceptance'))
    args=parser.parse_args()
    args.output.mkdir(parents=True,exist_ok=True)
    cases=[('relay',check_relay,args.relay)]
    if args.flask: cases.append(('flask',check_flask,args.flask))
    if args.larp: cases.append(('larp',check_larp,args.larp))
    results=[]
    for name,check,checkout in cases:
        atlas,result=check(checkout)
        report={'repo_url':atlas['repository']['url'],'atlas':atlas}
        (args.output/f'{name}.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
        (args.output/f'{name}.html').write_text(build_html(report),encoding='utf-8')
        results.append(result)
        print(json.dumps(result,indent=2))
    (args.output/'acceptance.json').write_text(json.dumps(results,indent=2),encoding='utf-8')

if __name__=='__main__':main()
