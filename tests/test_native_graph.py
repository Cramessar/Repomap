import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from atlas import build_atlas
from native_graph import native_relations


class NativeTests(unittest.TestCase):
    def test_bridge_resolves_native_source_and_provenance(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            for path,text in {'Cargo.toml':'[package]\nname="demo"','src/lib.rs':'pub mod data;','src/data.rs':'pub struct Row;','shaders/main.hlsl':'#include "shared.hlsli"','shaders/shared.hlsli':''}.items():
                p=root/path;p.parent.mkdir(parents=True,exist_ok=True);p.write_text(text)
            atlas=build_atlas(root,'https://github.com/owner/demo','a'*40)
            edges={(e['source'],e['target'],e['kind'],e['line']) for e in atlas['edges']}
            self.assertIn(('src/lib.rs','src/data.rs','module',1),edges)
            self.assertIn(('shaders/main.hlsl','shaders/shared.hlsli','includes',1),edges)
            self.assertEqual(atlas['entry_points'][0]['file'],'src/lib.rs')
            self.assertFalse(atlas['notices'])

    def test_missing_node_does_not_silently_claim_native_coverage(self):
        with patch('native_graph.shutil.which',return_value=None):
            result=native_relations({'src/lib.rs':'mod data;'})
        self.assertFalse(result['edges'])
        self.assertIn('inventoried only',result['notices'][0]['message'])

    def test_python_only_scan_does_not_require_node(self):
        with patch('native_graph.subprocess.run',side_effect=AssertionError('should not run')):
            self.assertEqual(native_relations({'main.py':'import os'})['notices'],[])
