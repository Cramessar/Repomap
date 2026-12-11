import tempfile
import unittest
from pathlib import Path
from atlas import build_atlas


class FullStackTests(unittest.TestCase):
    def scan(self, files):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            for name,text in files.items():
                path=root/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_text(text)
            return build_atlas(root)

    def test_nested_python_projects_keep_their_own_import_roots(self):
        a=self.scan({'one/pyproject.toml':'[project]\nname="one"','two/pyproject.toml':'[project]\nname="two"',
            'one/app/__init__.py':'','one/app/crud.py':'def lookup(): pass','one/app/api.py':'from app import crud\ndef endpoint(): return crud.lookup()',
            'two/app/__init__.py':'','two/app/crud.py':'def lookup(): pass','two/app/api.py':'from app import crud\ndef endpoint(): return crud.lookup()'})
        self.assertEqual({(e['source'],e['target']) for e in a['edges']},{('one/app/api.py','one/app/crud.py'),('two/app/api.py','two/app/crud.py')})
        names={s['id']:s for s in a['call_graph']['symbols']}
        for e in a['call_graph']['edges']:
            self.assertEqual(names[e['source']]['file'].split('/')[0],names[e['target']]['file'].split('/')[0])

    def test_nested_src_project_and_root_package_fallback(self):
        a=self.scan({'framework/__init__.py':'','examples/app/pyproject.toml':'[project]\nname="demo"','examples/app/src/web/__init__.py':'',
            'examples/app/src/web/api.py':'import framework\nfrom web import model','examples/app/src/web/model.py':'x=1'})
        self.assertEqual({e['target'] for e in a['edges']},{'framework/__init__.py','examples/app/src/web/model.py'})

    def test_cli_alias_and_static_method_follow_the_same_shared_resolver(self):
        a=self.scan({'frontend/tsconfig.json':'{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}',
            'frontend/src/ui.ts':'import {Users} from "@/client"\nimport "@/theme.css"\nfunction load(){Users.read<boolean>();}',
            'frontend/src/client/index.ts':'export {Users} from "./sdk"',
            'frontend/src/client/sdk.ts':'export class Users {static read<T>() {return 1;}}','frontend/src/theme.css':'body{}'})
        self.assertFalse(a['external_imports']);self.assertFalse(a['unresolved'])
        self.assertIn(('frontend/src/ui.ts','frontend/src/theme.css'),{(e['source'],e['target']) for e in a['edges']})
        names={s['id']:s['qualified_name'] for s in a['call_graph']['symbols']}
        self.assertTrue(any(names[e['source']]=='load' and names[e['target']]=='Users.read' and e['kind']=='call' for e in a['call_graph']['edges']))

    def test_python_parse_failure_is_actionable_and_does_not_claim_functions(self):
        a=self.scan({'app/broken.py':'def broken(: pass'})
        self.assertFalse(a['call_graph']['symbols'])
        self.assertIn('Python ',a['notices'][0]['message'])
        self.assertIn('Functions and relationships in this file are unavailable',a['notices'][0]['message'])
