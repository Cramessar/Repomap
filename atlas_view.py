"""Bundle the explorer into a single offline HTML report."""
import json
from pathlib import Path


def build_html(report: dict, symbols: dict | None = None) -> str:
    web = Path(__file__).parent / 'web'
    data = json.dumps({'atlas':report['atlas']}, ensure_ascii=False,separators=(',',':')).replace('<','\\u003c').replace('>','\\u003e').replace('&','\\u0026').replace('\u2028','\\u2028').replace('\u2029','\\u2029')
    return (web.joinpath('atlas.html').read_text(encoding='utf-8')
            .replace('/*__ATLAS_CSS__*/',web.joinpath('atlas.css').read_text(encoding='utf-8'))
            .replace('/*__SCAN_CORE__*/',web.joinpath('scan-core.js').read_text(encoding='utf-8'))
            .replace('/*__DIAGNOSTIC_CORE__*/',web.joinpath('diagnostic-core.js').read_text(encoding='utf-8'))
            .replace('/*__DIAGNOSTIC_UI__*/',web.joinpath('diagnostics-ui.js').read_text(encoding='utf-8'))
            .replace('/*__CALL_GRAPH__*/',web.joinpath('call-graph.js').read_text(encoding='utf-8'))
            .replace('/*__GITHUB_CLIENT__*/',web.joinpath('github-client.js').read_text(encoding='utf-8'))
            .replace('/*__GITHUB_UI__*/',web.joinpath('github-ui.js').read_text(encoding='utf-8'))
            .replace('/*__FUNCTION_UI__*/',web.joinpath('functions-ui.js').read_text(encoding='utf-8'))
            .replace('/*__ATLAS_JS__*/',web.joinpath('atlas.js').read_text(encoding='utf-8'))
            .replace('/*__ATLAS_DATA__*/',data))
