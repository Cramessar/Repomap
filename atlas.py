"""Evidence-backed file relationships. Static analysis only; never imports target code."""
from __future__ import annotations

import ast
import fnmatch
import hashlib
import json
import os
import posixpath
import re
import subprocess
import sys
from collections import defaultdict, deque
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit
from native_graph import native_relations
from function_graph import python_calls
from diagnostics import build_diagnostics

SCHEMA = "repomap.atlas.v1"
SKIP_DIRS = {".git", ".hg", "node_modules", "__pycache__", ".venv", "venv", ".next", ".nuxt", "vendor", "coverage", ".tox", ".mypy_cache", ".pytest_cache", "dist", "build", "target"}
LANGUAGES = {".py":"Python", ".pyi":"Python", ".js":"JavaScript", ".mjs":"JavaScript", ".cjs":"JavaScript", ".jsx":"JavaScript", ".ts":"TypeScript", ".tsx":"TypeScript", ".mts":"TypeScript", ".cts":"TypeScript", ".html":"HTML", ".htm":"HTML", ".css":"CSS", ".scss":"Stylesheet", ".md":"Markdown", ".rst":"Documentation", ".json":"JSON", ".toml":"TOML", ".yaml":"YAML", ".yml":"YAML", ".sh":"Shell", ".go":"Go", ".rs":"Rust", ".java":"Java", ".rb":"Ruby"}
LANGUAGES.update({".hlsl":"HLSL", ".hlsli":"HLSL", ".c":"C", ".h":"C/C++ header", ".cpp":"C++", ".cc":"C++", ".hpp":"C++ header", ".svg": "SVG", ".txt": "Text", ".ini": "INI", ".cfg": "Configuration"})
JS_EXTS = {".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".mts", ".cts"}
RELATION_KINDS = {"imports", "dynamic_import", "reexports", "loads", "styles", "links", "module", "includes", "manifest"}
RUNTIME_KINDS = RELATION_KINDS - {"links"}


def git_value(root: Path, *args: str) -> str:
    try:
        result = subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, timeout=10)
        return result.stdout.strip() if result.returncode == 0 else ""
    except (OSError, subprocess.TimeoutExpired):
        return ""


def safe_repo_url(value: str) -> str:
    """Only a canonical public GitHub repository URL is used for source links."""
    try:
        parsed = urlsplit(value or "")
    except ValueError:
        return ""
    parts = parsed.path.removesuffix(".git").strip("/").split("/")
    if parsed.scheme == "https" and parsed.netloc == "github.com" and not parsed.query and not parsed.fragment and len(parts) == 2 and all(re.fullmatch(r"[\w.-]+", p) and p not in {'.', '..'} for p in parts):
        return "https://github.com/" + "/".join(parts)
    return ""


def role_for(path: str) -> str:
    p = Path(path)
    if any(part in {"tests", "test", "__tests__", "spec", "specs"} for part in p.parts) or re.search(r"(^test_|[._](test|spec)\.)", p.name):
        return "test"
    if p.suffix in {".md", ".rst", ".txt"} or p.name.upper().startswith(("README", "LICENSE", "CHANGELOG")):
        return "docs"
    if p.suffix in {".json", ".toml", ".yaml", ".yml", ".ini", ".cfg"} or p.name.startswith((".env", "Dockerfile", "Makefile", ".git")):
        return "config"
    if p.suffix in {".css", ".scss", ".svg"}:
        return "asset"
    return "source"


def _tokens(text: str) -> list[tuple[str, str, int]]:
    """Small JS lexer for import statements; not a JS/TS parser or call graph."""
    out, i, line = [], 0, 1
    while i < len(text):
        c = text[i]
        if c.isspace():
            line += c == "\n"; i += 1; continue
        if text.startswith("//", i):
            end = text.find("\n", i); i = len(text) if end < 0 else end; continue
        if text.startswith("/*", i):
            end = text.find("*/", i + 2); end = len(text) if end < 0 else end + 2
            line += text[i:end].count("\n"); i = end; continue
        if c in "\"'`":
            start, start_line, delimiter = i, line, c; i += 1
            while i < len(text):
                if text[i] == "\\": i += 2; continue
                if text[i] == delimiter: i += 1; break
                i += 1
            segment = text[start:i]; line += segment.count("\n")
            out.append(("template" if c == "`" else "string", segment[1:-1], start_line)); continue
        # Ignore regex literals in expression-start positions; division is left as punctuation.
        if c == "/" and (not out or out[-1][1] in {"=", "(", ":", ",", "return", "!", "["}):
            end, escaped, in_class = i + 1, False, False
            while end < len(text) and text[end] != "\n":
                x = text[end]
                if not escaped:
                    if x == "[": in_class = True
                    if x == "]": in_class = False
                    if x == "/" and not in_class: break
                escaped = x == "\\" and not escaped; end += 1
            if end < len(text) and text[end] == "/":
                i = end + 1
                while i < len(text) and text[i].isalpha(): i += 1
                out.append(("regex", "", line)); continue
        match = re.match(r"[A-Za-z_$][\w$]*", text[i:])
        if match:
            out.append(("word", match.group(), line)); i += len(match.group()); continue
        out.append(("punct", c, line)); i += 1
    return out


def js_references(text: str) -> tuple[list[dict], list[dict]]:
    tokens, refs, exports = _tokens(text), [], []
    for i, (kind, value, line) in enumerate(tokens):
        if kind != "word" or (i and tokens[i-1][1] == "."):
            continue
        if value == "export":
            j = i + 1
            while j < len(tokens) and tokens[j][1] in {"default", "async", "declare", "abstract"}: j += 1
            if j + 1 < len(tokens) and tokens[j][1] in {"function", "class", "const", "let", "var", "interface", "type", "enum"}:
                name = tokens[j+1][1]
                if tokens[j+1][0] == "word": exports.append({"name": name, "kind": tokens[j][1], "line": line})
        if value not in {"import", "export", "require"} or i + 1 >= len(tokens):
            continue
        following = tokens[i+1]
        if value in {"import", "require"} and following[1] == "(":
            if i + 3 < len(tokens) and tokens[i+2][0] == "string" and tokens[i+3][1] == ")":
                refs.append({"specifier":tokens[i+2][1], "kind":"dynamic_import" if value == "import" else "imports", "line":line, "bindings":[], "method":"js-lexical"})
            continue
        if value == "require" or following[1] == ".": continue
        if value == "import" and following[0] == "string":
            refs.append({"specifier":following[1], "kind":"imports", "line":line, "bindings":[], "method":"js-lexical"}); continue
        clause, specifier = [], None
        for j in range(i+1, min(len(tokens), i+180)):
            token = tokens[j]
            if token[1] == ";" or (token[1] in {"function", "const", "let", "class"} and token[0] == "word"): break
            if token[1] == "from" and j+1 < len(tokens) and tokens[j+1][0] == "string":
                specifier = tokens[j+1][1]; break
            clause.append(token)
        if specifier is None: continue
        values = [t[1] for t in clause]
        bindings = []
        if "{" in values and "}" in values:
            inside = values[values.index("{")+1:values.index("}")]
            groups = [[]]
            for token in inside:
                if token == ',': groups.append([])
                else: groups[-1].append(token)
            for words in groups:
                if len(words) > 1 and words[0] == 'type' and words[1] != 'as': words = words[1:]
                if words: bindings.append({"name":words[0],"local":words[-1] if "as" in words else words[0]})
        if value == 'import' and values and values[0] not in {'{', '*', 'type'}:
            bindings.append({'name':'default', 'local':values[0]})
        if "*" in values and "as" in values:
            bindings.append({"name":"*","local":values[values.index("as")+1]})
        refs.append({"specifier":specifier,"kind":"reexports" if value == "export" else "imports","line":line,"bindings":bindings,"method":"js-lexical"})
    return refs, exports


class HTMLReferences(HTMLParser):
    def __init__(self):
        super().__init__(); self.refs = []
    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        spec, kind = None, None
        if tag == "script" and attrs.get("src"): spec, kind = attrs["src"], "loads"
        elif tag == "link" and attrs.get("href"):
            spec, kind = attrs["href"], "styles" if attrs.get("rel") == "stylesheet" else "loads"
        elif tag == "a" and attrs.get("href"): spec, kind = attrs["href"], "links"
        if spec and not urlsplit(spec).scheme and not spec.startswith(("//", "#")):
            self.refs.append({"specifier":unquote(spec.split("#")[0].split("?")[0]),"line":self.getpos()[0],"kind":kind,"bindings":[],"method":"html-parser"})


def build_atlas(root: Path, repo_url: str = "", revision: str = "", source_prefix: str = "", max_files: int = 4000, max_bytes: int = 512_000) -> dict:
    root = root.resolve()
    if not root.is_dir(): raise ValueError("Scan root must be a directory.")
    if max_files < 1 or max_bytes < 1: raise ValueError("Scan limits must be positive.")
    nodes, texts, notices, excluded = [], {}, [], defaultdict(int)
    ignore = []
    ignore_file = root / ".repomapignore"
    if ignore_file.is_file() and not ignore_file.is_symlink():
        ignore = [x.strip() for x in ignore_file.read_text(encoding="utf-8").splitlines() if x.strip() and not x.lstrip().startswith("#")]
    for base, dirs, files in os.walk(root, followlinks=False):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and not d.endswith(".egg-info") and not (Path(base)/d).is_symlink())
        for name in sorted(files):
            p = Path(base)/name; rel = p.relative_to(root).as_posix()
            if p.is_symlink(): excluded["symlinks"] += 1; continue
            if any(fnmatch.fnmatch(rel, pat) or fnmatch.fnmatch(rel, pat.rstrip("/")+"/*") for pat in ignore): excluded["ignore_patterns"] += 1; continue
            if name in {".env", ".env.local", "id_rsa", "id_ed25519"} or p.suffix in {".pem", ".key", ".p12"}: excluded["sensitive_filenames"] += 1; continue
            if len(nodes) >= max_files: excluded["file_limit"] += 1; continue
            if p.suffix not in LANGUAGES and name not in {"LICENSE", "Makefile", "Dockerfile", ".gitignore"}: excluded["unsupported_files"] += 1; continue
            try:
                size = p.stat().st_size
                if size > max_bytes: excluded["oversized_files"] += 1; continue
                raw = p.read_bytes()
                if b"\0" in raw: excluded["binary_files"] += 1; continue
                text = raw.decode("utf-8")
            except (OSError, UnicodeError): excluded["unreadable_files"] += 1; continue
            texts[rel] = text
            nodes.append({"id":rel,"path":rel,"name":name,"directory":p.parent.relative_to(root).as_posix(),"language":LANGUAGES.get(p.suffix,"Text"),"role":role_for(rel),"lines":len(text.splitlines()),"bytes":size,"sha256":hashlib.sha256(raw).hexdigest(),"symbols":[]})
    nodes.sort(key=lambda x:x["id"])
    by_id = {n["id"]:n for n in nodes}
    modules = defaultdict(set)
    project_dirs=sorted({posixpath.dirname(path) for path in texts if Path(path).name in {'pyproject.toml','setup.cfg'}},key=len,reverse=True)
    project_modules=defaultdict(lambda:defaultdict(set))
    for n in nodes:
        path = n["id"]
        if Path(path).suffix not in {".py", ".pyi"}: continue
        mod = path.rsplit(".",1)[0].replace("/", ".")
        if mod.endswith(".__init__"): mod = mod[:-9]
        modules[mod].add(path)
        if mod.startswith("src."): modules[mod[4:]].add(path)
        project=next((directory for directory in project_dirs if not directory or path.startswith(directory+'/')),None)
        if project is not None:
            local_path=path[len(project)+1:] if project else path
            local_mod=local_path.rsplit('.',1)[0].replace('/','.')
            if local_mod.endswith('.__init__'):local_mod=local_mod[:-9]
            project_modules[project][local_mod].add(path)
            if local_mod.startswith('src.'):project_modules[project][local_mod[4:]].add(path)

    def python_candidates(source,module,relative=False):
        if not relative:
            project=next((directory for directory in project_dirs if not directory or source.startswith(directory+'/')),None)
            if project is not None and module in project_modules[project]:return project_modules[project][module]
        return modules.get(module,set())

    python_trees, syntax_errors, declared = {}, {}, defaultdict(set)
    for path, text in texts.items():
        if Path(path).suffix not in {'.py', '.pyi'}: continue
        try:
            tree = python_trees[path] = ast.parse(text, filename=path)
        except SyntaxError as error:
            syntax_errors[path] = (error.lineno,error.msg)
            continue
        for statement in tree.body:
            if isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                declared[path].add(statement.name)
            elif isinstance(statement, (ast.Assign, ast.AnnAssign)):
                targets = statement.targets if isinstance(statement, ast.Assign) else [statement.target]
                declared[path].update(target.id for target in targets if isinstance(target, ast.Name))
            elif isinstance(statement, ast.ImportFrom) and statement.module:
                declared[path].update(alias.asname or alias.name for alias in statement.names if alias.name != '*')
            elif isinstance(statement, ast.Import):
                declared[path].update(alias.asname or alias.name.split('.')[0] for alias in statement.names)

    edges, unresolved, external = [], [], []
    def record(source, target, ref):
        if source == target: return
        edges.append({"id":f"{source}:{ref['line']}:{ref['kind']}:{target}","source":source,"target":target,**ref})
    def local(source, spec):
        if "\\" in spec or urlsplit(spec).scheme or spec.startswith("//"): return []
        base = posixpath.normpath(spec.lstrip("/") if spec.startswith("/") else posixpath.join(posixpath.dirname(source),spec))
        if base == ".." or base.startswith("../"): return []
        candidates = [base] + [base+e for e in [".js", ".ts", ".tsx", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".py", "/index.js", "/index.ts", "/index.tsx", "/index.html", "/__init__.py"]]
        if base.endswith(".js"): candidates += [base[:-3]+".ts",base[:-3]+".tsx"]
        # Exact extensions take precedence; extensionless ambiguity is reported.
        if base in by_id: return [base]
        return sorted(set(p for p in candidates if p in by_id))
    def resolve_ref(source, ref, candidates):
        if any(marker in ref['specifier'] for marker in ('{{', '{%', '<%')):
            unresolved.append({'source':source, **ref, 'reason':'dynamic-template', 'candidates':[]})
        elif len(candidates) == 1: record(source,candidates[0],ref)
        else: unresolved.append({"source":source,**ref,"reason":"ambiguous-local" if candidates else "unresolved-local","candidates":candidates})

    for n in nodes:
        rel,text,suffix=n["id"],texts[n["id"]],Path(n["id"]).suffix
        if suffix in {".py", ".pyi"}:
            tree = python_trees.get(rel)
            if tree is None:
                lineno,message=syntax_errors.get(rel,(1,'Unsupported syntax'))
                notices.append({'file':rel,'line':lineno,'message':f'Python {sys.version_info.major}.{sys.version_info.minor} could not parse this file: {message}. Functions and relationships in this file are unavailable. Rescan with the Python version required by the project.'})
                continue
            for item in tree.body:
                if isinstance(item,(ast.FunctionDef,ast.AsyncFunctionDef,ast.ClassDef)):
                    n["symbols"].append({"name":item.name,"kind":"class" if isinstance(item,ast.ClassDef) else "function","line":item.lineno})
                elif isinstance(item,(ast.Assign,ast.AnnAssign)):
                    for target in item.targets if isinstance(item,ast.Assign) else [item.target]:
                        if isinstance(target,ast.Name):n["symbols"].append({"name":target.id,"kind":"variable","line":item.lineno})
            for item in ast.walk(tree):
                if not isinstance(item,(ast.Import,ast.ImportFrom)): continue
                if isinstance(item,ast.Import):
                    for alias in item.names:
                        ref={"specifier":alias.name,"kind":"imports","line":item.lineno,"bindings":[{"name":"*","local":alias.asname or alias.name.split('.')[0]}],"method":"python-ast"}
                        candidates=sorted(python_candidates(rel,alias.name))
                        if candidates:resolve_ref(rel,ref,candidates)
                        else:external.append({"source":rel,**ref})
                else:
                    module=item.module or ""
                    if item.level:
                        package=rel.split('/')[:-1]
                        if item.level-1>len(package):
                            unresolved.append({"source":rel,"specifier":'.'*item.level+module,"line":item.lineno,"kind":"imports","bindings":[],"method":"python-ast","reason":"relative-import-outside-root","candidates":[]});continue
                        package=package[:len(package)-(item.level-1)]
                        module=".".join(package+([module] if module else []))
                    groups=defaultdict(list)
                    for alias in item.names:
                        child=f"{module}.{alias.name}" if module else alias.name
                        # An explicitly declared package attribute wins over a same-named submodule.
                        has_attribute = any(alias.name in declared[path] for path in python_candidates(rel,module,bool(item.level)))
                        target = child if python_candidates(rel,child,bool(item.level)) and not has_attribute else module
                        groups[target].append({"name":"*" if target==child else alias.name,"local":alias.asname or alias.name})
                    for target,bindings in groups.items():
                        ref={"specifier":'.'*item.level+(item.module or ""),"kind":"imports","line":item.lineno,"bindings":bindings,"method":"python-ast"}
                        candidates=sorted(python_candidates(rel,target,bool(item.level)))
                        if candidates or item.level:resolve_ref(rel,ref,candidates)
                        else:external.append({"source":rel,**ref})
        elif suffix in JS_EXTS:
            refs,n["symbols"]=js_references(text)
            for ref in refs:
                if ref['specifier'].startswith((".","/")):resolve_ref(rel,ref,local(rel,ref['specifier']))
                else:external.append({"source":rel,**ref})
        elif suffix in {".html",".htm"}:
            parser=HTMLReferences();parser.feed(text)
            for ref in parser.refs:resolve_ref(rel,ref,local(rel,ref['specifier']))
        elif suffix == ".css":
            masked=re.sub(r"/\*[\s\S]*?\*/",lambda m:'\n'*m.group().count('\n'),text)
            for m in re.finditer(r'''@import\s+(?:url\(\s*)?["']([^"']+)["']''',masked):
                if not urlsplit(m[1]).scheme:
                    resolve_ref(rel,{"specifier":m[1],"kind":"styles","line":masked[:m.start()].count('\n')+1,"bindings":[],"method":"css-pattern"},local(rel,m[1]))
        elif suffix == ".md":
            masked=re.sub(r"```[\s\S]*?```",lambda m:'\n'*m.group().count('\n'),text)
            for m in re.finditer(r"(?<!!)\[[^\]\n]+\]\(([^\s)]+)\)",masked):
                spec=unquote(m[1].split('#')[0])
                if spec and not urlsplit(spec).scheme and not spec.startswith('//'):
                    ref={"specifier":spec,"kind":"links","line":masked[:m.start()].count('\n')+1,"bindings":[],"method":"markdown-pattern"}
                    resolve_ref(rel,ref,local(rel,spec))

    native = native_relations(texts)
    if 'javascript' in native:
        javascript=native['javascript']
        for e in javascript['edges']:e['id']=f"{e['source']}:{e['line']}:{e['kind']}:{e['target']}"
        edges=[e for e in edges if Path(e['source']).suffix not in JS_EXTS]+javascript['edges']
        unresolved=[e for e in unresolved if Path(e['source']).suffix not in JS_EXTS]+javascript['unresolved']
        external=[e for e in external if Path(e['source']).suffix not in JS_EXTS]+javascript['external_imports']
        notices.extend(javascript['notices'])
        for path,symbols in javascript['symbols'].items():by_id[path]['symbols']=symbols
    for e in native['edges']:
        e['id'] = f"{e['source']}:{e['line']}:{e['kind']}:{e['target']}"
    edges.extend(native['edges'])
    unresolved.extend(native['unresolved'])
    external.extend(native['external_imports'])
    notices.extend(native['notices'])
    for path, symbols in native['symbols'].items():
        by_id[path]['symbols'] = symbols

    calls = native.get('call_graph', {'version':1,'symbols':[],'edges':[],'unresolved':[],'unresolved_counts':{},'omitted_unresolved':0,'coverage':['Rust/JS function analysis requires Node.js 18+.']})
    python_graph = python_calls(texts, python_trees, edges)
    for key in ['symbols', 'edges', 'unresolved']:
        calls[key].extend(python_graph[key])
    calls['unresolved_counts'].update(python_graph['unresolved_counts'])
    calls['omitted_unresolved'] += python_graph['omitted_unresolved']
    calls['coverage'].append('Python AST functions and methods, lexical bindings, direct local imports and self/cls calls. Decorators, inheritance, lambdas, inferred types and dynamic dispatch are not resolved.')

    # One relationship per source/target/kind/line; binding lists are preserved.
    unique={}
    for edge in edges:
        key=(edge['source'],edge['target'],edge['kind'],edge['line'])
        if key not in unique: unique[key]=edge
        else:unique[key]['bindings'].extend(b for b in edge['bindings'] if b not in unique[key]['bindings'])
    edges=sorted(unique.values(),key=lambda e:(e['source'],e['line'],e['target'],e['kind']))
    incoming,outgoing=defaultdict(set),defaultdict(set)
    for edge in edges:
        if edge['kind'] in RUNTIME_KINDS:
            outgoing[edge['source']].add(edge['target']);incoming[edge['target']].add(edge['source'])
    for n in nodes:
        n['incoming']=len(incoming[n['id']]);n['outgoing']=len(outgoing[n['id']])
    entry=list(native['entry_points'])
    for n in nodes:
        if n['role']!='source':continue
        reasons=[]
        if n['name'] in {'index.html','index.htm'}:reasons.append('HTML document with local resources' if outgoing[n['id']] else 'HTML entry candidate')
        if n['name']=='__init__.py':reasons.append('Python package public surface')
        if n['name'] in {'__main__.py','main.py','cli.py','index.js','index.ts','app.js','app.py','server.js'}:reasons.append('Conventional entry filename')
        if reasons:entry.append({'file':n['id'],'reasons':reasons,'rank':(50 if n['name']=='index.html' else 30 if n['name']=='__init__.py' else 20)+n['outgoing']+min(n['incoming'],20)-(10 if n['id'].startswith(('examples/','docs/')) else 0)})
    entry.sort(key=lambda e:(-e['rank'],e['file']))
    roots=[n for n in nodes if n['role']=='source']
    if not entry and roots:
        n=max(roots,key=lambda n:(n['outgoing']+n['incoming'],n['id']));entry=[{'file':n['id'],'reasons':['Most connected source file; suggested reading start, not a confirmed runtime entry'],'rank':0}]
    reading=[]
    readme=next((n['id'] for n in nodes if n['name'].lower().startswith('readme') and '/' not in n['id']),None)
    if readme:reading.append({'file':readme,'reason':'Read the project’s own explanation first.'})
    if native['entry_points'] and 'Cargo.toml' in by_id:
        reading.append({'file':'Cargo.toml','reason':'Start with the Cargo package or workspace manifest.'})
    if entry:
        start=entry[0]['file'];reading.append({'file':start,'reason':entry[0]['reasons'][0]+'.'})
        visited = {start}
        queue = deque([start])
        # Follow source dependencies before assets, so a browser entry reaches its logic.
        while queue and len(visited) < 4:
            parent = queue.popleft()
            children = sorted((p for p in outgoing[parent] if by_id[p]['role'] == 'source'), key=lambda p: (by_id[p]['name'] not in {'app.py','app.js','engine.js','core.py','main.py'}, -by_id[p]['incoming'], p))
            for child in children:
                if child in visited or len(visited) >= 4: continue
                visited.add(child); queue.append(child)
                reading.append({'file':child,'reason':f'Direct dependency of {parent}; inspect the import evidence.'})
        tests = sorted((n['id'] for n in nodes if n['role']=='test' and outgoing[n['id']] & visited), key=lambda p: (not p.startswith('tests/'), p))
        if tests:reading.append({'file':tests[0],'reason':'A test file importing this area. This is a navigation clue, not proof of test coverage.'})
    canonical=safe_repo_url(repo_url)
    commit=revision or git_value(root,'rev-parse','HEAD')
    if not re.fullmatch(r'[0-9a-f]{40}',commit or ''):commit=''
    dirty=bool(git_value(root,'status','--porcelain','--','.'))
    prefix=source_prefix.strip('/')
    if '..' in prefix.split('/') or '\\' in prefix: raise ValueError('Source prefix must stay inside the repository.')
    source_links=bool(canonical and commit and not dirty)
    for n in nodes:
        path='/'.join(x for x in (prefix,n['id']) if x)
        n['url']=canonical+'/blob/'+commit+'/'+quote(path,safe='/') if source_links else ''
    return {'diagnostics':build_diagnostics(texts, python_trees, calls, edges, native.get('diagnostics')), 'call_graph':calls,'schema':SCHEMA,'generated_at':datetime.now(timezone.utc).isoformat(),'repository':{'name':root.name,'url':canonical,'revision':commit,'subdir':prefix,'dirty':dirty,'source_links':source_links},'nodes':nodes,'edges':edges,'entry_points':entry[:12],'reading_path':reading,'unresolved':unresolved,'external_imports':external,'notices':notices,'excluded':dict(excluded),'stats':{'files':len(nodes),'relationships':len(edges),'source_files':sum(n['role']=='source' for n in nodes),'test_files':sum(n['role']=='test' for n in nodes),'unresolved':len(unresolved)},'limits':{'max_files':max_files,'max_bytes':max_bytes,'python':'AST imports resolved against local module paths, including relative imports, src layouts, and nested pyproject/setup.cfg roots. Syntax support follows the running Python version; parser failures are disclosed. This is not runtime dispatch analysis.','javascript':'Lexical static imports, literal dynamic imports, require, reexports, and literal paths in the nearest tsconfig/jsconfig (with Node.js). Config inheritance, package exports, computed imports, template expressions, and runtime behavior are not resolved.','native':'Rust module declarations, explicit paths, Cargo local path dependencies, and qualified module prefixes. No macro expansion, cfg evaluation, reexport tracing, or external crate resolution. Quoted C/HLSL includes resolve only beside the source file. Requires Node.js 18+.', 'other':'HTML parser; CSS and Markdown patterns. Remaining languages are inventoried without inferred relationships.','impact':'Reverse reachability through import, module, manifest, include, load, and style edges. Tests are reachable files, not measured test coverage.'}}


def impact_of(atlas: dict, path: str) -> list[dict]:
    """Shortest reverse dependency paths, safe with cycles. Documentation links excluded."""
    reverse=defaultdict(set)
    for edge in atlas['edges']:
        if edge['kind'] in RUNTIME_KINDS:reverse[edge['target']].add(edge['source'])
    queue=deque([(path,[path])]);seen={path};result=[]
    while queue:
        current,trail=queue.popleft()
        for parent in sorted(reverse[current]):
            if parent in seen:continue
            seen.add(parent);new=[parent]+trail
            result.append({'file':parent,'distance':len(new)-1,'path':new});queue.append((parent,new))
    return result
