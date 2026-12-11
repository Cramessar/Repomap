"""Source-checked full-stack visibility audit; never imports or starts the target."""
from __future__ import annotations
import argparse
import json
from pathlib import Path
import subprocess
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from atlas import build_atlas,git_value
from atlas_view import build_html

URL='https://github.com/fastapi/full-stack-fastapi-template'
SHA='a79cf1cd4c4b3884b24a9361844726736ae423fb'
UI='frontend/src/routes/_layout/admin.tsx'
SDK='frontend/src/client/sdk.gen.ts'
API='backend/app/api/routes/users.py'
AUTH='backend/app/api/deps.py'

def require(ok,message):
    if not ok:raise AssertionError(message)

def metrics(a):
    g=a['call_graph']
    return {'readable_files':len(a['nodes']),'file_relationships':len(a['edges']),
        'functions_and_methods':sum(s['kind']!='module' for s in g['symbols']),
        'call_and_reference_sites':len(g['edges']),
        'generated_sdk_methods':sum(s['file']==SDK and s['kind']=='method' for s in g['symbols']),
        'frontend_aliases_external':sum(e['specifier'].startswith('@/') for e in a['external_imports']),
        'backend_app_imports_external':sum(e['specifier'].startswith('app') for e in a['external_imports']),
        'python_parse_notices':sum('Python' in n['message'] for n in a['notices'])}

def check(root,output):
    require(git_value(root,'rev-parse','HEAD')==SHA,'Full-stack snapshot must match the pinned source')
    require(not git_value(root,'status','--porcelain'),'Acceptance target must be an unchanged checkout')
    # Expectations were read independently from the target, before scanner changes.
    facts=[(UI,5,'UsersService'),(UI,15,'UsersService.readUsers'),
        ('frontend/tsconfig.json',22,'"@/*": ["./src/*"]'),
        ('frontend/src/client/index.ts',3,'UsersService'),(SDK,105,'public static readUsers'),(SDK,109,"url: '/api/v1/users/'"),
        (API,29,'prefix="/users"'),(API,34,'Depends(get_current_active_superuser)'),(API,37,'def read_users'),
        (API,46,'select(User)'),(API,48,'session.exec(statement)'),(API,68,'crud.create_user'),
        (AUTH,36,'except InvalidTokenError, ValidationError:'),(AUTH,52,'def get_current_active_superuser'),
        ('backend/app/core/config.py',22,'API_V1_STR: str = "/api/v1"'),
        ('backend/app/core/db.py',7,'engine = create_engine'),('backend/app/models.py',51,'class User(UserBase, table=True)'),
        ('backend/tests/api/routes/test_users.py',192,'client.get')]
    for file,line,text in facts:require(text in (root/file).read_text().splitlines()[line-1],f'Independent source fact: {file}:{line}')
    a=build_atlas(root,URL,SHA);a['repository']['name']='Full Stack FastAPI'
    g=a['call_graph'];by_id={s['id']:s for s in g['symbols']}
    def symbol(file,name):
        found=[s for s in g['symbols'] if s['file']==file and s['qualified_name']==name]
        require(len(found)==1,f'One exact definition for {file}:{name}');return found[0]
    sdk=symbol(SDK,'UsersService.readUsers');api=symbol(API,'read_users')
    create=symbol(API,'create_user');crud=symbol('backend/app/crud.py','create_user')
    require(any(e['source']==UI and e['target']=='frontend/src/client/index.ts' and e['method']=='tsconfig-path' for e in a['edges']),'Frontend alias resolves to its local barrel')
    require(any(e['target']==sdk['id'] and by_id[e['source']]['file']==UI and e['line']==15 and e['kind']=='call' for e in g['edges']),'UI callback resolves through alias and barrel to the generic static method')
    require(any(e['source']==create['id'] and e['target']==crud['id'] and e['line']==68 and e['kind']=='call' for e in g['edges']),'Backend route calls exact CRUD function')
    m=metrics(a)
    require(m['generated_sdk_methods']==23,'All 23 generated SDK methods are indexed')
    require(m['frontend_aliases_external']==0 and m['backend_app_imports_external']==0,'Known local imports are no longer classified as external')
    require(not any(e['source']==sdk['id'] and e['target']==api['id'] for e in g['edges']),'HTTP boundary stays unlinked until contract evidence is supported')
    require(not any(s['file']=='backend/app/models.py' and s['name']=='User' for s in g['symbols']),'Database model is not misrepresented as a function')
    parse_gaps=[n for n in a['notices'] if n['file']==AUTH]
    if sys.version_info<(3,14):
        require(bool(parse_gaps),'Older Python must disclose unsupported syntax in the authorization file')
        require(not any(s['file']==AUTH for s in g['symbols']),'No fabricated authorization definitions after a parse failure')
    # Exercise the exact shared browser scanner on the same eligible source fixture.
    files=[{'path':n['id'],'text':(root/n['id']).read_text()} for n in a['nodes']]
    code="const fs=require('node:fs'),core=require('./web/scan-core.js');const i=JSON.parse(fs.readFileSync(0,'utf8'));process.stdout.write(JSON.stringify(core.buildAtlas(i.files,i.repository)));"
    result=subprocess.run(['node','-e',code],cwd=Path(__file__).resolve().parents[1],input=json.dumps({'files':files,'repository':{'name':'Full Stack FastAPI','url':URL,'revision':SHA}}),text=True,capture_output=True,check=True,timeout=60)
    browser=json.loads(result.stdout)
    require(sum(s['file']==SDK and s['kind']=='method' for s in browser['call_graph']['symbols'])==23,'Browser scanner indexes the same generic SDK methods')
    require(not any(s['language']=='Python' for s in browser['call_graph']['symbols']),'Browser coverage must not claim Python AST definitions')
    require(any('Python files inventoried' in n['message'] for n in browser['notices']),'Browser Python coverage gap is explicit')
    baseline=json.loads((Path(__file__).resolve().parents[1]/'docs/fixtures/fullstack-baseline.json').read_text())
    require(baseline['revision']==SHA,'Before/after uses the identical target snapshot')
    audit={'repository':URL,'revision':SHA,'python_version':sys.version.split()[0],'before':baseline['metrics'],'after':m,
        'baseline_scanner_revision':baseline['scanner_revision'],'checks':'passed','browser_scanner':metrics(browser),
        'symbols':{'sdk_read_users':sdk,'api_read_users':api,'api_create_user':create,'crud_create_user':crud},
        'source_facts':[{'file':f,'line':line,'expected':text} for f,line,text in facts],
        'remaining_gaps':[
            {'id':'http','title':'HTTP boundary','detail':'The generated GET /api/v1/users/ request and FastAPI read_users handler are source-verified, but there is no automatic connection across HTTP.','next':'Add API contract edges from method + normalized route, router mounts and base-path evidence. Preserve dynamic prefixes as unresolved.','file':SDK,'line':109},
            {'id':'authorization','title':'Injected authorization','detail':'Depends(get_current_active_superuser) is outside the handler body. Ordinary call tracing does not model this guard or Annotated dependency chains.','next':'Add FastAPI Depends/Annotated and router-level dependency adapters, with a distinct injected-dependency edge.','file':API,'line':34},
            {'id':'data','title':'Database model and table impact','detail':'read_users queries the User SQLModel through session.exec. Model fields, table relationships and migrations are outside the function graph.','next':'Index model/table/field nodes and read/write evidence; resolve SQLModel operations without guessing session receiver types.','file':'backend/app/models.py','line':51},
            {'id':'tests','title':'Endpoint test reachability','detail':'The API tests call URLs through TestClient, so their relationship to route handlers is not represented as a direct function call.','next':'Reuse API contract matching for test requests; show test-to-endpoint evidence separately from executed coverage.','file':'backend/tests/api/routes/test_users.py','line':192},
            {'id':'browser-python','title':'Python in browser scans','detail':'Live browser scans inventory Python files but do not parse their functions. This saved full-stack example was produced by the CLI.','next':'Provide a versioned Python parser in the browser or a separate opt-in scanning service; preserve offline CLI reports.','file':'backend/pyproject.toml','line':5},
        ]}
    if parse_gaps:audit['remaining_gaps'].insert(0,{'id':'parser-version','title':'Python parser version','detail':parse_gaps[0]['message']+' This source is valid Python 3.14 (PEP 758).','next':'Run the CLI with Python 3.14 now; add project-version detection and a compatible parser selection path.','file':AUTH,'line':36})
    output.mkdir(parents=True,exist_ok=True)
    report={'atlas':a}
    (output/'fullstack.json').write_text(json.dumps(report,indent=2))
    (output/'fullstack.html').write_text(build_html(report))
    (output/'fullstack-audit.json').write_text(json.dumps(audit,indent=2))
    print(json.dumps({'checks':'passed','revision':SHA,'before':audit['before'],'after':m,'remaining_gaps':[g['id'] for g in audit['remaining_gaps']]},indent=2))

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--repo',type=Path,required=True);parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args();check(args.repo.resolve(),args.output.resolve())
