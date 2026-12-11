"""Run Repomap's shared Rust/include resolver. Target source is stdin data only."""
import json
from pathlib import Path
import shutil
import subprocess

JS_SUFFIXES = {'.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.mts', '.cts'}
NATIVE_SUFFIXES = {'.rs', '.hlsl', '.hlsli', '.c', '.h', '.cpp', '.cc', '.hpp'}


def native_relations(texts: dict[str, str]) -> dict:
    empty = {'edges': [], 'unresolved': [], 'external_imports': [], 'notices': [], 'symbols': {}, 'entry_points': []}
    # Retain every inventoried path so JS aliases can resolve assets and JSON too.
    relevant = {p:t if Path(p).suffix in NATIVE_SUFFIXES | JS_SUFFIXES or Path(p).name in {'Cargo.toml','tsconfig.json','jsconfig.json'} else '' for p,t in texts.items()}
    if not any(Path(p).suffix in NATIVE_SUFFIXES | JS_SUFFIXES for p in relevant):
        return empty
    node = shutil.which('node')
    try:
        if not node:
            raise OSError('Node.js 18+ is unavailable')
        result = subprocess.run([node, str(Path(__file__).parent/'web'/'scan-core.js')],
                                input=json.dumps({'calls':True,'files':[{'path':p,'text':t} for p,t in relevant.items()]}),
                                capture_output=True, text=True, timeout=90, check=True)
        parsed = json.loads(result.stdout)
        if not all(key in parsed for key in empty):
            raise ValueError('invalid resolver response')
        return parsed
    except (OSError, ValueError, subprocess.SubprocessError):
        empty['notices'].append({'file':'', 'line':1, 'message':'Function analysis and Rust/C/HLSL relationships are unavailable. Install Node.js 18+ and rerun; native files are inventoried only.'})
        return empty
