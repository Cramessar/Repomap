import json
from pathlib import Path
import tempfile
import unittest
from atlas import build_atlas
from diagnostics import route_match


class DiagnosticTests(unittest.TestCase):
    def scan(self, files):
        with tempfile.TemporaryDirectory() as tmp:
            for path, text in files.items():
                p=Path(tmp)/path;p.parent.mkdir(parents=True,exist_ok=True);p.write_text(text)
            a=build_atlas(Path(tmp))
        self.graph=a['diagnostics']
        self.nodes={n['id']:n for n in a['call_graph']['symbols']+self.graph['nodes']}
        return a

    def connections(self, kind):
        return {(self.nodes[e['source']]['qualified_name'],self.nodes[e['target']]['qualified_name']) for e in self.graph['edges'] if e['kind']==kind}

    def test_http_handler_guard_and_annotated_dependency_form_one_path(self):
        self.scan({'api.py':'''from fastapi import FastAPI, Depends
from typing import Annotated
app=FastAPI()
def identity(): pass
def restricted(user: Annotated[str, Depends(identity)]): pass
@app.get('/accounts', dependencies=[Depends(restricted)])
def accounts(): return []
''','ui.ts':"export async function load(){ return fetch('/accounts'); }"})
        self.assertEqual(self.connections('http'),{('GET /accounts','GET /accounts')})
        self.assertIn(('GET /accounts','accounts'),self.connections('handles'))
        self.assertIn(('GET /accounts','restricted'),self.connections('injects'))
        self.assertIn(('restricted','identity'),self.connections('injects'))
        self.assertEqual(self.connections('requests'),{('load','GET /accounts')})

    def test_nested_mounts_source_defaults_and_all_dependency_levels(self):
        self.scan({'app.py':'''from fastapi import FastAPI, APIRouter, Depends
class Settings:
    PREFIX='/v1'
settings=Settings()
def global_guard(): pass
def router_guard(): pass
def mount_guard(): pass
app=FastAPI(dependencies=[Depends(global_guard)])
router=APIRouter(prefix='/users', dependencies=[Depends(router_guard)])
@router.get('/')
def users(): pass
app.include_router(router,prefix=settings.PREFIX,dependencies=[Depends(mount_guard)])
'''})
        endpoint=next(n for n in self.graph['nodes'] if n['kind']=='endpoint')
        self.assertEqual(endpoint['route'],'/v1/users/')
        self.assertEqual(endpoint['confidence'],'source-default')
        self.assertEqual({b for a,b in self.connections('injects')},{'global_guard','router_guard','mount_guard'})
        self.assertTrue(any('source default' in p['note'] for e in self.graph['edges'] for p in e['evidence']))

    def test_dynamic_prefix_does_not_create_an_http_link(self):
        self.scan({'a.py':'''from fastapi import FastAPI, APIRouter
app=FastAPI();router=APIRouter()
@router.get('/accounts')
def accounts(): pass
app.include_router(router,prefix=unknown())
''','ui.js':"function run(){ fetch('/accounts'); }"})
        self.assertFalse(self.connections('http'))
        self.assertTrue(any(f['category']=='route-unresolved' for f in self.graph['findings']))

    def test_two_applications_with_the_same_contract_remain_ambiguous(self):
        self.scan({'one.py':"from fastapi import FastAPI\napp=FastAPI()\n@app.get('/x')\ndef one(): pass",'two.py':"from fastapi import FastAPI\napp=FastAPI()\n@app.get('/x')\ndef two(): pass",'ui.js':"function run(){fetch('/x');}"})
        self.assertFalse(self.connections('http'))
        self.assertEqual(len(next(f for f in self.graph['findings'] if f['category']=='http-unresolved')['candidates']),2)

    def test_known_router_order_resolves_static_path_before_parameter(self):
        self.scan({'a.py':"from fastapi import FastAPI\napp=FastAPI()\n@app.get('/users/me')\ndef me(): pass\n@app.get('/users/{id}')\ndef user(): pass",'ui.js':"function run(){fetch('/users/me');}"})
        edge=next(e for e in self.graph['edges'] if e['kind']=='http')
        self.assertEqual(self.nodes[edge['target']]['handler'],'a.py#L4:1')
        self.assertTrue(any('first matching declaration' in p['note'] for p in edge['evidence']))

    def test_typed_data_operations_inherit_fields_without_guessing_receivers(self):
        self.scan({'a.py':'''from sqlmodel import SQLModel, Session, select
class Base(SQLModel):
    allowed: bool
class Account(Base, table=True):
    id: int
def read(session: Session):
    statement=select(Account)
    return session.exec(statement).all()
def write(session: Session, account: Account):
    account.allowed=False
    session.add(account)
def unknown(db):
    db.get(Account,1)
'''})
        self.assertEqual(self.connections('reads'),{('read','Account')})
        self.assertEqual(self.connections('writes'),{('write','Account')})
        self.assertIn(('write','Account.allowed'),self.connections('field_write'))
        self.assertEqual({b for a,b in self.connections('contains')},{'Account.allowed','Account.id'})

    def test_rebound_model_and_session_names_do_not_acquire_guessed_types(self):
        self.scan({'a.py':'''from sqlmodel import SQLModel, Session
class Account(SQLModel, table=True):
    id: int
def rebound(session: Session, account: Account):
    account=unknown()
    session.add(account)
def shadow(session: Session, Account):
    session.add(Account())
def replaced(session: Session):
    session=unknown()
    session.get(Account,1)
'''})
        self.assertFalse(self.connections('writes'));self.assertFalse(self.connections('reads'))
        self.assertEqual(len([f for f in self.graph['findings'] if f['category']=='data-unresolved']),2)

    def test_only_typed_testclient_requests_link_to_endpoints(self):
        self.scan({'a.py':'''from fastapi import FastAPI
from fastapi.testclient import TestClient
app=FastAPI()
@app.get('/items/{id}')
def item(): pass
def test_item(client: TestClient, item_id: str):
    client.get(f'/items/{item_id}')
def unrelated(client):
    client.get('/items/42')
'''})
        self.assertEqual(self.connections('tests'),{('test_item','GET /items/{id}')})

    def test_conditionally_registered_routes_are_disclosed(self):
        self.scan({'a.py':'''from fastapi import FastAPI, APIRouter
app=FastAPI();router=APIRouter()
@router.get('/private')
def private(): pass
if development:
    app.include_router(router)
'''})
        self.assertEqual(next(n for n in self.graph['nodes'] if n['kind']=='endpoint')['confidence'],'conditional')
        self.assertTrue(any(f['category']=='conditional-route' for f in self.graph['findings']))

    def test_alias_cycle_and_invalid_python_are_explicit(self):
        self.scan({'a.py':'''from fastapi import FastAPI
A=B
B=A
app=FastAPI()
@app.get(A)
def unknown(): pass
''','broken.py':'def invalid(:'})
        self.assertTrue(any(f['category']=='parser-gap' for f in self.graph['findings']))
        self.assertTrue(any(f['category']=='route-unresolved' for f in self.graph['findings']))

    def test_route_matching_preserves_method_independent_path_boundaries(self):
        self.assertTrue(route_match('/users/42','/users/{id}'))
        self.assertFalse(route_match('/users/me/','/users/me'))
        self.assertFalse(route_match('https://other.test/users','/users'))
        self.assertFalse(route_match('/users/{param}','/users/me'))
        self.assertFalse(route_match('/users/name','/users/{id:int}'))

    def test_conditional_definition_and_mount_cycle_are_review_items(self):
        self.scan({'a.py': "from fastapi import FastAPI, APIRouter\napp=FastAPI()\nif enabled:\n @app.get('/x')\n def x(): pass\nrouter=APIRouter()\nrouter.include_router(router)\n@router.get('/loop')\ndef loop(): pass"})
        categories={f['category'] for f in self.graph['findings']}
        self.assertIn('conditional-route',categories)
        self.assertIn('router-limit',categories)

    def test_request_defaults_propagate_and_test_sites_keep_their_locations(self):
        self.scan({'a.py': "from fastapi import FastAPI\nfrom fastapi.testclient import TestClient\napp=FastAPI()\n@app.get('/x')\ndef x(): pass\ndef test_x(client: TestClient):\n client.get('/x'); client.get('/x')", 'ui.js': "function run(){fetch('/x',{...options});}"})
        self.assertEqual(next(e for e in self.graph['edges'] if e['kind']=='http')['confidence'],'source-default')
        sites=[e for e in self.graph['edges'] if e['kind']=='tests']
        self.assertEqual(len(sites),2)
        self.assertNotEqual(sites[0]['column'],sites[1]['column'])
        self.assertTrue(all(e['expression']=='GET /x' for e in sites))

    def test_route_converters_reject_invalid_values(self):
        self.assertTrue(route_match('/v/12.3','/v/{value:float}'))
        self.assertFalse(route_match('/v/name','/v/{value:float}'))
        self.assertFalse(route_match('/v/'+'-'*36,'/v/{value:uuid}'))

    def test_routes_declared_after_inclusion_and_cross_file_order_are_not_guessed(self):
        self.scan({'late.py': "from fastapi import FastAPI, APIRouter\napp=FastAPI();router=APIRouter()\napp.include_router(router)\n@router.get('/late')\ndef late(): pass", 'ui.js': "function load(){fetch('/late');}"})
        self.assertFalse(self.connections('http'))
        self.assertTrue(any(f['category']=='router-unresolved' for f in self.graph['findings']))
        self.scan({'base.py': "from fastapi import FastAPI, APIRouter\napp=FastAPI();router=APIRouter()\napp.include_router(router)", 'one.py': "from base import router\n@router.get('/users/me')\ndef me(): pass", 'two.py': "from base import router\n@router.get('/users/{id}')\ndef user(): pass", 'ui.js': "function load(){fetch('/users/me');}"})
        self.assertFalse(self.connections('http'))
        self.assertTrue(any(f['title']=='Ambiguous HTTP contract' for f in self.graph['findings']))
