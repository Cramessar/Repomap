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
    require(sys.version_info >= (3,14),'This acceptance snapshot requires Python 3.14 or newer; older runtimes are covered by parser-gap regression tests')
    require(git_value(root,'rev-parse','HEAD')==SHA,'Full-stack snapshot must match the pinned source')
    require(not git_value(root,'status','--porcelain'),'Acceptance target must be an unchanged checkout')
    # Expectations were read independently from the target, before scanner changes.
    facts=[(UI,5,'UsersService'),(UI,15,'UsersService.readUsers'),
        ('frontend/tsconfig.json',22,'"@/*": ["./src/*"]'),
        ('frontend/src/client/index.ts',3,'UsersService'),(SDK,105,'public static readUsers'),(SDK,109,"url: '/api/v1/users/'"),(SDK,106,'return (options?.client ?? client).get'),
        (API,29,'prefix="/users"'),(API,34,'Depends(get_current_active_superuser)'),(API,37,'def read_users'),
        (API,46,'select(User)'),(API,48,'session.exec(statement)'),(API,68,'crud.create_user'),
        (AUTH,36,'except InvalidTokenError, ValidationError:'),(AUTH,52,'def get_current_active_superuser'),
        (AUTH,41,'session.get(User'),(AUTH,49,'Depends(get_current_user)'),(AUTH,53,'current_user.is_superuser'),
        ('backend/app/crud.py',14,'session.add(db_obj)'),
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
    require(not any(e['source']==sdk['id'] and e['target']==api['id'] for e in g['edges']),'HTTP contracts stay separate from ordinary function calls')
    require(not any(s['file']=='backend/app/models.py' and s['name']=='User' for s in g['symbols']),'Database model is not misrepresented as a function')
    require(not any('Python' in n['message'] for n in a['notices']),'Compatible interpreter parses every eligible Python file')
    d=a['diagnostics']; all_nodes={n['id']:n for n in g['symbols']+d['nodes']}; edges=g['edges']+d['edges']
    def diagnostic(kind,name):
        found=[n for n in d['nodes'] if n['kind']==kind and n['qualified_name']==name]
        require(len(found)==1,f'One diagnostic node for {kind} {name}');return found[0]
    def connected(source,target,kind,line=None):
        return any(e['source']==source['id'] and e['target']==target['id'] and e['kind']==kind and (line is None or e['line']==line) for e in d['edges'])
    request=diagnostic('request','GET /api/v1/users/');route=diagnostic('endpoint','GET /api/v1/users/')
    guard=symbol(AUTH,'get_current_active_superuser');identity=symbol(AUTH,'get_current_user');user=diagnostic('model','User');field=diagnostic('field','User.is_superuser')
    require(connected(sdk,request,'requests',106),'SDK sends request at its actual call site')
    require(connected(request,route,'http'),'SDK request reaches its registered route')
    require(connected(route,api,'handles',32),'Route reaches exact read_users handler')
    require(connected(route,guard,'injects',34),'Decorator guard is an injected dependency')
    require(connected(guard,identity,'injects',49),'Annotated CurrentUser resolves to identity provider')
    require(connected(identity,user,'reads',41),'Typed session.get reads User')
    require(connected(api,user,'reads',48),'User list executes a typed User query')
    require(connected(crud,user,'writes',14),'User creation stages its typed model write')
    require(connected(guard,field,'field_read',53),'Permission helper reads inherited is_superuser field')
    require(any(e['kind']=='tests' and e['target']==route['id'] and e['file']=='backend/tests/api/routes/test_users.py' and e['line']==192 for e in d['edges']),'Typed endpoint test reaches the same contract')
    reached={guard['id']}; changed=True
    while changed:
        previous=len(reached)
        reached.update(e['source'] for e in edges if e['target'] in reached and e['kind']!='tests')
        changed=len(reached)!=previous
    protected={all_nodes[id]['qualified_name'] for id in reached if all_nodes[id]['kind']=='endpoint'}
    expected={'GET /api/v1/users/','POST /api/v1/users/','PATCH /api/v1/users/{user_id}','DELETE /api/v1/users/{user_id}','POST /api/v1/utils/test-email/','POST /api/v1/password-recovery-html-content/{email}'}
    require(protected==expected,'Permission impact reaches exactly the six source-protected routes')
    require(sum(all_nodes[id]['kind']=='request' for id in reached)==6,'Permission impact reaches six generated requests')
    require(any(all_nodes[id]['file']==UI for id in reached),'Permission impact reaches the React admin screen')
    require(sum(e['kind']=='http' for e in d['edges'])==23,'All 23 generated requests match routes')
    require(sum(n['kind']=='model' for n in d['nodes'])==2,'User and Item tables are indexed')
    require(any(f['category']=='conditional-route' for f in d['findings']),'Development-only route remains qualified')
    require(any(f['category']=='dependency-unresolved' for f in d['findings']),'Implicit external provider remains a review item')
    diagnostic_metrics={kind:sum(n['kind']==kind for n in d['nodes']) for kind in ['endpoint','request','model','field','provider']}
    diagnostic_metrics.update({kind:sum(e['kind']==kind for e in d['edges']) for kind in ['http','injects','reads','writes','field_read','field_write','tests']})
    diagnostic_metrics.update({'guard_routes':len(protected),'guard_requests':6,'review_items':len(d['findings'])})
    # Exercise the exact shared browser scanner on the same eligible source fixture.
    files=[{'path':n['id'],'text':(root/n['id']).read_text()} for n in a['nodes']]
    code="const fs=require('node:fs'),core=require('./web/scan-core.js');const i=JSON.parse(fs.readFileSync(0,'utf8'));process.stdout.write(JSON.stringify(core.buildAtlas(i.files,i.repository)));"
    result=subprocess.run(['node','-e',code],cwd=Path(__file__).resolve().parents[1],input=json.dumps({'files':files,'repository':{'name':'Full Stack FastAPI','url':URL,'revision':SHA}}),text=True,capture_output=True,check=True,timeout=60)
    browser=json.loads(result.stdout)
    require(sum(s['file']==SDK and s['kind']=='method' for s in browser['call_graph']['symbols'])==23,'Browser scanner indexes the same generic SDK methods')
    require(not any(s['language']=='Python' for s in browser['call_graph']['symbols']),'Browser coverage must not claim Python AST definitions')
    require(len(browser['diagnostics']['nodes'])==23,'Browser indexes all 23 client request sites without inventing server nodes')
    require(not any(e['kind']=='http' for e in browser['diagnostics']['edges']),'Browser discloses missing server parser')
    require(any('Python files inventoried' in n['message'] for n in browser['notices']),'Browser Python coverage gap is explicit')
    baseline=json.loads((Path(__file__).resolve().parents[1]/'docs/fixtures/fullstack-baseline.json').read_text())
    require(baseline['revision']==SHA,'Before/after uses the identical target snapshot')
    audit={'repository':URL,'revision':SHA,'python_version':sys.version.split()[0],'before':baseline['metrics'],'after':m,
        'baseline_scanner_revision':baseline['scanner_revision'],'checks':'passed','browser_scanner':metrics(browser),
        'symbols':{'sdk_read_users':sdk,'api_read_users':api,'api_create_user':create,'crud_create_user':crud,'guard':guard,'user_model':user,'user_request':request,'user_route':route},
        'diagnostics':diagnostic_metrics,
        'source_facts':[{'file':f,'line':line,'expected':text} for f,line,text in facts],
        'remaining_gaps':[
            {'id':'configuration','title':'Runtime configuration and overrides','detail':'API prefixes and generated client options use source defaults. Base URLs, proxies and dependency overrides can change runtime behavior.','next':'Verify deployment settings and runtime telemetry alongside these source paths.','file':'backend/app/core/config.py','line':22},
            {'id':'conditional','title':'Development-only route','detail':'The private user-creation route is registered conditionally. Its edges are marked conditional; availability in production is not established.','next':'Review the environment condition before treating this route as reachable.','file':'backend/app/api/main.py','line':1},
            {'id':'implicit-provider','title':'Implicit external dependency','detail':'OAuth2PasswordRequestForm uses Depends() without an explicit local provider. The parameter remains in the review queue.','next':'Add an annotation-aware external-provider adapter without inventing library internals.','file':'backend/app/api/routes/login.py','line':25},
            {'id':'data-limits','title':'Database runtime and migrations','detail':'Typed SQLModel reads, staged writes and field access are connected. Raw SQL, migration effects, transaction success and schema compatibility are not established.','next':'Add dialect-specific schema evidence and use actual database/test results for runtime validation.','file':'backend/app/models.py','line':51},
            {'id':'browser-python','title':'Python in browser scans','detail':'Fresh GitHub scans index client requests, but Python route, dependency and data analysis needs a saved CLI report.','next':'Scan with a compatible interpreter and use Open report. This snapshot requires Python 3.14 or newer.','file':'backend/pyproject.toml','line':5},
        ]}
    output.mkdir(parents=True,exist_ok=True)
    report={'atlas':a}
    (output/'fullstack.json').write_text(json.dumps(report,indent=2))
    (output/'fullstack.html').write_text(build_html(report))
    (output/'fullstack-audit.json').write_text(json.dumps(audit,indent=2))
    print(json.dumps({'checks':'passed','revision':SHA,'before':audit['before'],'after':m,'diagnostics':diagnostic_metrics,'remaining_gaps':[g['id'] for g in audit['remaining_gaps']]},indent=2))

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--repo',type=Path,required=True);parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args();check(args.repo.resolve(),args.output.resolve())
