"""Bundle the explorer into a single offline HTML report."""
import json
from pathlib import Path


def build_html(report: dict, symbols: dict | None = None) -> str:
    web = Path(__file__).parent / 'web'
    data = json.dumps({'atlas':report['atlas']}, ensure_ascii=False).replace('<','\\u003c').replace('>','\\u003e').replace('&','\\u0026').replace('\u2028','\\u2028').replace('\u2029','\\u2029')
    return (web.joinpath('atlas.html').read_text(encoding='utf-8')
            .replace('/*__ATLAS_CSS__*/',web.joinpath('atlas.css').read_text(encoding='utf-8'))
            .replace('/*__ATLAS_JS__*/',web.joinpath('atlas.js').read_text(encoding='utf-8'))
            .replace('/*__ATLAS_DATA__*/',data))
