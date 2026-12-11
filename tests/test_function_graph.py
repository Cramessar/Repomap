import tempfile
import unittest
from pathlib import Path
from atlas import build_atlas


class FunctionGraphTests(unittest.TestCase):
    def scan(self, files):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            for file,text in files.items():
                path=root/file;path.parent.mkdir(parents=True,exist_ok=True);path.write_text(text)
            return build_atlas(root)['call_graph']

    def test_python_named_alias_methods_and_transitive_call_chain(self):
        g=self.scan({'api.py':'from accounts import get_accounts as get\ndef endpoint():\n    return get()\n', 'accounts.py':'def restricted():\n    return False\ndef get_accounts():\n    restricted()\nclass Guard:\n    def check(self):\n        return self.restricted()\n    def restricted(self):\n        return restricted()\n'})
        by_id={s['id']:s for s in g['symbols']}
        edges={(by_id[e['source']]['qualified_name'],by_id[e['target']]['qualified_name'],e['line']) for e in g['edges'] if e['kind']=='call'}
        self.assertIn(('endpoint','get_accounts',3),edges)
        self.assertIn(('get_accounts','restricted',4),edges)
        self.assertIn(('Guard.check','Guard.restricted',7),edges)
        self.assertIn(('Guard.restricted','restricted',9),edges)

    def test_python_class_namespaces_and_rebound_receivers_are_not_guessed(self):
        g=self.scan({'app.py':'class Guard:\n    def check(self): pass\n    def unqualified(self):\n        check()\n    @staticmethod\n    def static(self):\n        self.check()\n    def rebound(self):\n        self = unknown\n        self.check()\n'})
        self.assertFalse([e for e in g['edges'] if e['kind']=='call'])
        self.assertEqual(len(g['unresolved']),3)

    def test_python_shadowing_unknown_receivers_and_same_names(self):
        g=self.scan({'api.py':'def check(): pass\ndef endpoint(check):\n    return check()\ndef uncertain(obj):\n    obj.check()\n', 'other.py':'def check(): pass\n'})
        self.assertFalse(g['edges'])
        self.assertEqual(len(g['unresolved']),2)

    def test_python_nested_functions_callbacks_and_recursion(self):
        g=self.scan({'app.py':'def check(n):\n    if n: check(n-1)\ndef outer():\n    def inner():\n        check(1)\n    consume(inner)\n    return inner()\n'})
        names={s['id']:s['qualified_name'] for s in g['symbols']}
        self.assertTrue(any(names[e['source']]=='check' and names[e['target']]=='check' for e in g['edges']))
        self.assertTrue(any(names[e['source']]=='outer' and names[e['target']]=='outer.inner' and e['kind']=='reference' for e in g['edges']))
        self.assertTrue(any(names[e['source']]=='outer.inner' and names[e['target']]=='check' for e in g['edges']))
