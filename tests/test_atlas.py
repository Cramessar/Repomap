import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from click.testing import CliRunner
from atlas import build_atlas, impact_of, js_references, safe_repo_url
from atlas_view import build_html
from repomap import main
from symbol_graph import build_symbol_graph
from analyzers import flow_trace


class AtlasTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)

    def write(self, path, text):
        p = self.root / path
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding='utf-8')
        return p

    def scan(self, **kwargs):
        return build_atlas(self.root, **kwargs)

    def pairs(self, atlas):
        return {(e['source'], e['target']) for e in atlas['edges']}

    def test_python_same_names_resolve_to_imported_file(self):
        self.write('alpha.py', 'def run(): pass\n')
        self.write('beta.py', 'def run(): pass\n')
        self.write('main.py', 'from beta import run as execute\nexecute()\n')
        a = self.scan()
        self.assertEqual(self.pairs(a), {('main.py','beta.py')})
        symbols = build_symbol_graph(self.root, a)['symbols']
        self.assertEqual([(s['name'],s['defined_in']) for s in symbols], [('run','beta.py')])
        self.assertEqual(symbols[0]['import_sites'][0]['line'], 1)

    def test_package_attribute_wins_over_same_named_submodule(self):
        self.write('pkg/__init__.py', 'def run(): pass')
        self.write('pkg/run.py', 'def unrelated(): pass')
        self.write('main.py', 'from pkg import run')
        a=self.scan()
        self.assertEqual(self.pairs(a), {('main.py','pkg/__init__.py')})
        self.assertEqual(build_symbol_graph(self.root,a)['symbols'][0]['defined_in'],'pkg/__init__.py')

    def test_dynamic_template_reference_is_not_a_broken_link_claim(self):
        self.write("index.html", "<a href=\"{{ url_for('index') }}\">Home</a>")
        a=self.scan()
        self.assertFalse(a['edges'])
        self.assertEqual(a['unresolved'][0]['reason'], 'dynamic-template')

    def test_python_src_layout_relative_and_module_imports(self):
        self.write('src/pkg/__init__.py', 'from .core import Engine\n')
        self.write('src/pkg/core.py', 'class Engine: pass\n')
        self.write('src/pkg/sub/run.py', 'from ..core import Engine\nfrom pkg import core\n')
        self.write('tests/test_core.py', 'from pkg import Engine\nimport pkg.core\n')
        a = self.scan()
        self.assertEqual(self.pairs(a), {('src/pkg/__init__.py','src/pkg/core.py'),('src/pkg/sub/run.py','src/pkg/core.py'),('tests/test_core.py','src/pkg/__init__.py'),('tests/test_core.py','src/pkg/core.py')})
        self.assertFalse(a['unresolved'])

    def test_ambiguous_python_module_is_not_guessed(self):
        self.write('src/pkg.py','x = 1')
        self.write('pkg.py','x = 2')
        self.write('main.py','from pkg import x')
        a = self.scan()
        self.assertFalse(a['edges'])
        self.assertEqual(a['unresolved'][0]['reason'],'ambiguous-local')

    def test_syntax_error_is_reported_without_stopping_scan(self):
        self.write('bad.py','def broken(')
        self.write('good.py','x = 1')
        a = self.scan()
        self.assertEqual(len(a['nodes']),2)
        self.assertEqual(a['notices'][0]['file'],'bad.py')

    def test_js_multiline_aliases_mjs_dynamic_and_reexport(self):
        self.write('lib.ts','export function run() {}\nexport const other = 1;')
        self.write('main.mjs', "import {\nrun as execute, other\n} from './lib.js';\nexport { run } from './lib.js';\nconst lazy = import('./lib.js');\n")
        a=self.scan()
        self.assertEqual(len(a['edges']),3)
        self.assertEqual({e['target'] for e in a['edges']},{'lib.ts'})
        self.assertEqual(a['edges'][0]['bindings'],[{'name':'run','local':'execute'},{'name':'other','local':'other'}])
        self.assertEqual([e['line'] for e in a['edges']],[1,4,5])
        self.assertEqual([e['kind'] for e in a['edges']],['imports','reexports','dynamic_import'])

    def test_js_does_not_read_imports_from_comments_strings_templates_regex(self):
        text = '''// import x from './a.js';
/* import('./b.js') */
const x = "import z from './c.js'";
const y = `require('./d.js')`;
const re = /import x from '.\\/e.js'/;
object.require('./f.js');
import './real.js';
'''
        refs,_=js_references(text)
        self.assertEqual([(r['specifier'],r['line']) for r in refs],[('./real.js',7)])

    def test_js_ambiguous_extension_and_computed_import(self):
        self.write('foo.js','export const x = 1;')
        self.write('foo.ts','export const x = 2;')
        self.write('main.js',"import {x} from './foo';\nimport(path);\nimport('@alias/foo');")
        a=self.scan()
        self.assertFalse(a['edges'])
        self.assertEqual(a['unresolved'][0]['reason'],'ambiguous-local')
        self.assertEqual(a['external_imports'][0]['specifier'],'@alias/foo')

    def test_html_css_markdown_and_source_evidence(self):
        self.write('index.html','<link rel="stylesheet" href="./main.css">\n<script src="./app.js?build=1"></script>\n<a href="#main">Skip</a>')
        self.write('main.css','/* x\n */\n@import "./base.css";')
        self.write('base.css','body {}')
        self.write('app.js','export const value = 1;')
        self.write('README.md','[Source](app.js)\n```\n[Fake](missing.js)\n```\n')
        a=self.scan()
        self.assertEqual(self.pairs(a),{('index.html','main.css'),('index.html','app.js'),('main.css','base.css'),('README.md','app.js')})
        self.assertEqual(next(e['line'] for e in a['edges'] if e['source']=='main.css'),3)
        self.assertFalse(a['unresolved'])

    def test_impact_cycles_shortest_paths_and_docs_excluded(self):
        self.write('a.js',"import './b.js';")
        self.write('b.js',"import './a.js';")
        self.write('entry.js',"import './a.js'; import './b.js';")
        self.write('tests/app.test.mjs',"import '../a.js';")
        self.write('README.md','[Source](a.js)')
        impacts=impact_of(self.scan(),'a.js')
        self.assertEqual({i['file'] for i in impacts},{'b.js','entry.js','tests/app.test.mjs'})
        self.assertTrue(all(i['distance']==1 for i in impacts))

    def test_reading_path_reaches_logic_and_tests_before_assets(self):
        self.write('README.md','# Project')
        self.write('index.html','<script src="app.js"></script><link rel="stylesheet" href="style.css">')
        self.write('app.js',"import './engine.js';")
        self.write('engine.js','export const run = 1;')
        self.write('style.css','body{}')
        self.write('tests/engine.test.mjs',"import '../engine.js';")
        self.assertEqual([r['file'] for r in self.scan()['reading_path']],['README.md','index.html','app.js','engine.js','tests/engine.test.mjs'])

    def test_symlinks_limits_ignore_and_secret_filenames(self):
        self.write('node_modules/pkg/index.js','export const secret=1;')
        self.write('private/secret.py','secret = 1')
        self.write('.repomapignore','private/\n')
        self.write('.env','API_KEY=secret')
        self.write('large.py','x' * 300)
        self.write('good.py','x=1')
        self.write('binary.py','\x00')
        (self.root/'linked.py').symlink_to(self.root/'good.py')
        a=self.scan(max_bytes=100)
        self.assertEqual([n['id'] for n in a['nodes']],['good.py'])
        self.assertEqual(a['excluded']['symlinks'],1)
        self.assertEqual(a['excluded']['ignore_patterns'],1)
        self.assertEqual(a['excluded']['oversized_files'],1)
        self.write('second.py','x=2')
        self.assertEqual(len(self.scan(max_files=1)['nodes']),1)

    def test_safe_repo_links(self):
        self.assertEqual(safe_repo_url('https://github.com/user/project.git'),'https://github.com/user/project')
        for url in ['javascript:alert(1)','https://github.com.evil/user/repo','https://token@github.com/user/repo','https://github.com/user/repo?q=x','https://github.com/../repo']:
            self.assertEqual(safe_repo_url(url),'')

    def init_git(self):
        for args in [('init','-q'),('config','user.email','test@example.invalid'),('config','user.name','Atlas test'),('add','.'),('commit','-qm','fixture')]:
            subprocess.run(['git','-C',str(self.root),*args],check=True,capture_output=True)

    def test_pinned_source_links_and_dirty_tree(self):
        self.write('app.js','export const x = 1;');self.init_git()
        a=self.scan(repo_url='https://github.com/user/repo')
        self.assertTrue(a['repository']['source_links'])
        self.assertIn(a['repository']['revision'],a['nodes'][0]['url'])
        self.write('app.js','export const x = 2;')
        b=self.scan(repo_url='https://github.com/user/repo')
        self.assertTrue(b['repository']['dirty']);self.assertFalse(b['nodes'][0]['url'])

    def test_html_data_cannot_close_script_or_replace_template(self):
        self.write('a.js','export const x = 1;')
        a=self.scan();payload='</script><script>alert(1)</script> /*__ATLAS_JS__*/'
        a['repository']['name']=payload
        html=build_html({'atlas':a})
        self.assertNotIn('</script><script>alert',html)
        data=html.split('<script id="atlas-data" type="application/json">')[1].split('</script>')[0]
        self.assertEqual(json.loads(data)['atlas']['repository']['name'],payload)
        from html.parser import HTMLParser
        class ScriptCounter(HTMLParser):
            count = 0
            def handle_starttag(self, tag, attrs):
                if tag == 'script': self.count += 1
        parsed = ScriptCounter(); parsed.feed(html)
        self.assertEqual(parsed.count,5)

    def test_empty_repository_exports(self):
        a=self.scan();self.assertEqual(a['stats']['files'],0)
        self.assertIn('repomap.atlas.v1',build_html({'atlas':a}))
        self.assertEqual(impact_of(a,'none'),[])

    def test_cli_local_subdir_offline_export_and_provenance(self):
        self.write('app/index.html','<script src="app.js"></script>')
        self.write('app/app.js','export const x = 1;');self.init_git()
        out=self.root.parent/(self.root.name+'-out')
        self.addCleanup(lambda: __import__('shutil').rmtree(out,ignore_errors=True))
        result=CliRunner().invoke(main,[str(self.root),'--subdir','app','--source-url','https://github.com/user/repo','--no-analyze','--json-only','-o',str(out)])
        self.assertEqual(result.exit_code,0,result.output)
        report=json.loads(next(out.glob('*.json')).read_text())
        a=report['atlas'];self.assertEqual(a['repository']['subdir'],'app')
        self.assertTrue(all('/app/' in n['url'] for n in a['nodes']))
        self.assertTrue(next(out.glob('*.html')).is_file())

    def test_cli_rejects_path_escape_without_cloning(self):
        result=CliRunner().invoke(main,[str(self.root),'--subdir','..','-o',str(self.root/'out')])
        self.assertNotEqual(result.exit_code,0)
        self.assertIn('inside the repository',result.output)

    def test_cli_ref_validation(self):
        for source, ref in [(str(self.root),'a'*40),('https://github.com/user/repo','--bad')]:
            result=CliRunner().invoke(main,[source,'--ref',ref])
            self.assertNotEqual(result.exit_code,0)
            self.assertIn('full 40-character',result.output)

    def test_legacy_flow_uses_exact_targets_and_all_files(self):
        self.write('a.py','from right import run')
        self.write('wrong.py','def run(): pass')
        self.write('right.py','def run(): pass')
        flow=flow_trace(self.root,{})
        self.assertEqual(flow['graph']['a.py'],['right.py'])
        self.assertFalse(flow['is_runtime_call_graph'])


if __name__=='__main__':unittest.main()
