"""Conservative FastAPI/SQLModel diagnostic relationships. Never imports target code."""
from __future__ import annotations
import ast
import hashlib
import re
import sys
from collections import defaultdict

HTTP_METHODS = {'get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace'}
DEPENDS = {'fastapi.Depends', 'fastapi.Security', 'fastapi.params.Depends', 'fastapi.params.Security'}
ROUTERS = {'fastapi.FastAPI', 'fastapi.APIRouter', 'fastapi.routing.APIRouter'}
SESSIONS = {'sqlmodel.Session', 'sqlalchemy.orm.Session', 'sqlalchemy.ext.asyncio.AsyncSession'}
QUERIES = {'sqlmodel.select': 'reads', 'sqlalchemy.select': 'reads', 'sqlmodel.delete': 'writes',
           'sqlalchemy.delete': 'writes', 'sqlalchemy.update': 'writes', 'sqlalchemy.insert': 'writes'}


def parts(node):
    if isinstance(node, ast.Name): return [node.id]
    if isinstance(node, ast.Attribute):
        prefix = parts(node.value)
        return prefix + [node.attr] if prefix else []
    return []


def kw(node, name, default=None):
    return next((k.value for k in node.keywords if k.arg == name), default)


def body_nodes(node):
    """Walk a function body without borrowing nested scopes."""
    for child in ast.iter_child_nodes(node):
        if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)): continue
        yield child
        yield from body_nodes(child)


def route_match(request, route):
    """Keep slash behavior and ambiguous registrations; never equate methods."""
    if not request or not route or not request.startswith('/') or request.startswith('//'): return False
    request = request.split('?', 1)[0].split('#', 1)[0]
    a, b = request.split('/'), route.split('/')
    if len(a) != len(b): return False
    for left, right in zip(a, b):
        parameter = re.fullmatch(r'\{[\w]+(?::(?:str|int|float|uuid))?\}', right)
        if '{' in left and not parameter: return False
        if parameter:
            if not left: return False
            converter = right.partition(':')[2].rstrip('}')
            if '{' not in left and converter == 'int' and not left.isdigit(): return False
            if '{' not in left and converter == 'float' and not re.fullmatch(r'[0-9]+(?:\.[0-9]+)?', left): return False
            if '{' not in left and converter == 'uuid' and not re.fullmatch(r'[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', left): return False
        elif left != right: return False
    return True


class Analyzer:
    def __init__(self, texts, trees, calls, file_edges, browser):
        self.texts, self.trees, self.calls = texts, trees, calls
        self.nodes = list(browser.get('nodes', []))
        self.edges = list(browser.get('edges', []))
        self.findings = []
        self.requests = list(browser.get('requests', []))
        self.bindings = defaultdict(lambda: defaultdict(list))
        self.declarations = defaultdict(list)
        self.functions, self.classes, self.values = {}, {}, {}
        self.symbols = {(s['file'], s['line'], s['column']): s for s in calls['symbols']}
        self.routers, self.mounts, self.routes, self.models, self.field_nodes = {}, [], [], {}, {}
        self.conditions = set()
        self.seen_edges = set()
        edge_index = defaultdict(list)
        for edge in file_edges:
            if edge['method'] == 'python-ast': edge_index[(edge['source'], edge['line'])].append(edge)
        for file, tree in trees.items():
            def index(statements, conditional=False, prefix=''):
                for n in statements:
                    if conditional: self.conditions.add(id(n))
                    if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                        name = prefix + n.name
                        self.declarations[(file, name)].append(n)
                        if isinstance(n, ast.ClassDef):
                            self.classes[(file, name)] = n
                            index(n.body, conditional, name + '.')
                        else: self.functions[(file, name)] = n
                    elif isinstance(n, (ast.Assign, ast.AnnAssign)):
                        for target in n.targets if isinstance(n, ast.Assign) else [n.target]:
                            if isinstance(target, ast.Name):
                                address = (file, prefix + target.id)
                                self.declarations[address].append(n)
                                if n.value is not None: self.values[address] = n.value
                    elif isinstance(n, (ast.Import, ast.ImportFrom)) and not prefix:
                        edges = edge_index[(file, n.lineno)]
                        for alias in n.names:
                            local = alias.asname or (alias.name.split('.')[0] if isinstance(n, ast.Import) else alias.name)
                            matches = [(e, b) for e in edges for b in e['bindings'] if b['local'] == local]
                            if matches:
                                for e, b in matches:
                                    tail = b['name'] if b['name'] != '*' else ''
                                    consumed = alias.name.split('.') if isinstance(n, ast.Import) and not alias.asname else [local]
                                    self.bindings[file][local].append((e['target'], tail, consumed))
                            else:
                                origin = ((n.module + '.') if isinstance(n, ast.ImportFrom) and n.module else '') + alias.name
                                if isinstance(n, ast.Import) and not alias.asname: origin = alias.name.split('.')[0]
                                self.bindings[file][local].append(('@external', origin, [local]))
                    elif isinstance(n, (ast.If, ast.Try, ast.With, ast.For, ast.While, ast.AsyncWith)):
                        index(n.body, True, prefix)
                        index(getattr(n, 'orelse', []), True, prefix)
                        index(getattr(n, 'finalbody', []), True, prefix)
                        for h in getattr(n, 'handlers', []): index(h.body, True, prefix)
            index(tree.body)

    def resolve(self, file, node):
        path = parts(node)
        if not path: return None
        bound = self.bindings[file].get(path[0], [])
        if bound:
            if len(set((f, n, tuple(p)) for f, n, p in bound)) != 1 or self.declarations.get((file, path[0])): return None
            target, name, consumed = bound[0]
            if path[:len(consumed)] != consumed: return None
            tail = '.'.join(([name] if name else []) + path[len(consumed):])
            if len(self.declarations.get((target, tail), [])) > 1: return None
            return target, tail
        address = file, '.'.join(path)
        return address if len(self.declarations.get(address, [])) == 1 else None

    def origin(self, file, node):
        address = self.resolve(file, node)
        return address[1] if address and address[0] == '@external' else ''

    def finding(self, code, title, detail, file, node, target='', candidates=None):
        self.findings.append({'id':f'{code}:{file}:{getattr(node,"lineno",1)}:{len(self.findings)}',
                              'category':code, 'severity':'gap', 'title':title, 'detail':detail,
                              'file':file, 'line':getattr(node, 'lineno', 1), 'node':target,
                              'candidates':candidates or []})

    def node(self, id, kind, name, file, n, **extra):
        entry = {'id':id, 'kind':kind, 'name':name, 'qualified_name':name, 'file':file,
                 'line':n.lineno, 'column':n.col_offset + 1, 'end_line':getattr(n,'end_lineno',n.lineno),
                 'signature':name, 'language':'Python', 'owner':'', 'has_body':False, **extra}
        self.nodes.append(entry)
        return entry

    def edge(self, source, target, kind, file, n, resolution, evidence=None, confidence='static'):
        key = source, target, kind, file, n.lineno, n.col_offset
        if key in self.seen_edges: return
        self.seen_edges.add(key)
        self.edges.append({'source':source, 'target':target, 'kind':kind, 'file':file,
                           'line':n.lineno, 'column':n.col_offset+1, 'expression':ast.unparse(n)[:240],
                           'resolution':resolution, 'confidence':confidence,
                           'evidence':evidence or [{'file':file, 'line':n.lineno, 'note':resolution}]})
        return self.edges[-1]

    def literal(self, file, n, seen=frozenset(), template=False):
        if isinstance(n, ast.Constant) and isinstance(n.value, str): return n.value, []
        if n is None: return None, []
        if isinstance(n, ast.JoinedStr):
            output, proof = '', []
            for value in n.values:
                if isinstance(value, ast.Constant): output += str(value.value); continue
                text, facts = self.literal(file, value.value, seen)
                if text is None and template and output.startswith('/') and output.endswith('/'):
                    text = '{param}'
                if text is None: return None, []
                output += text; proof.extend(facts)
            return output, proof
        if isinstance(n, ast.BinOp) and isinstance(n.op, ast.Add):
            a, ap = self.literal(file, n.left, seen); b, bp = self.literal(file, n.right, seen)
            return (a+b, ap+bp) if a is not None and b is not None else (None, [])
        address = self.resolve(file, n)
        if address and address not in seen and address in self.values:
            value, evidence = self.literal(address[0], self.values[address], seen | {address}, template)
            return value, evidence + [{'file':address[0], 'line':self.values[address].lineno, 'note':'source constant'}]
        # Resolve literal attributes on a locally declared instance without constructing it.
        if isinstance(n, ast.Attribute):
            instance = self.resolve(file, n.value)
            init = self.values.get(instance)
            if isinstance(init, ast.Call):
                cls = self.resolve(instance[0], init.func)
                field = (cls[0], cls[1]+'.'+n.attr) if cls else None
                if field in self.values and field not in seen:
                    value, evidence = self.literal(field[0], self.values[field], seen | {field})
                    return value, evidence + [{'file':field[0], 'line':self.values[field].lineno, 'note':'source default; runtime configuration may override'}]
        return None, []

    def annotation(self, file, n, seen=frozenset()):
        address = self.resolve(file, n)
        if address in self.values and address not in seen:
            return self.annotation(address[0], self.values[address], seen | {address})
        if isinstance(n, ast.Subscript) and self.origin(file,n.value) in {'typing.Annotated','typing_extensions.Annotated'}:
            items = n.slice.elts if isinstance(n.slice, ast.Tuple) else [n.slice]
            base_file, base, dependencies = self.annotation(file,items[0],seen)
            return base_file, base, dependencies + [(file,item) for item in items[1:]]
        return file, n, []

    def dependency(self, source, file, n, evidence=None):
        if n is None: return
        if isinstance(n, (ast.List, ast.Tuple)):
            for item in n.elts: self.dependency(source,file,item,evidence)
            return
        if not isinstance(n,ast.Call) or self.origin(file,n.func) not in DEPENDS: return
        target_expr = n.args[0] if n.args else kw(n,'dependency')
        address = self.resolve(file,target_expr)
        function = self.functions.get(address)
        symbol = self.symbols.get((address[0],function.lineno,function.col_offset+1)) if function is not None else None
        if symbol:
            self.edge(source,symbol['id'],'injects',file,n,'fastapi-dependency',evidence)
            return
        value = self.values.get(address)
        if address and isinstance(value,ast.Call) and self.origin(address[0],value.func).startswith('fastapi.security.'):
            id = address[0]+'#provider:'+address[1]
            if not any(x['id']==id for x in self.nodes): self.node(id,'provider',address[1],address[0],value,signature=ast.unparse(value.func))
            self.edge(source,id,'injects',file,n,'fastapi-security-provider',evidence)
            return
        self.finding('dependency-unresolved','Injected dependency needs review','The dependency provider is dynamic, ambiguous, external, or unavailable to this parser.',file,n,source)

    def function_dependencies(self):
        for (file,name), fn in self.functions.items():
            symbol = self.symbols.get((file,fn.lineno,fn.col_offset+1))
            if not symbol: continue
            for arg in [*fn.args.posonlyargs,*fn.args.args,*fn.args.kwonlyargs]:
                _, _, metadata = self.annotation(file,arg.annotation)
                for dep_file, dep in metadata:
                    self.dependency(symbol['id'],dep_file,dep,[{'file':file,'line':arg.lineno,'note':'annotated parameter'}, {'file':dep_file,'line':dep.lineno,'note':'dependency alias'}])
            for default in [*fn.args.defaults,*fn.args.kw_defaults]: self.dependency(symbol['id'],file,default)

    def build_routes(self):
        for address, value in self.values.items():
            if len(self.declarations[address]) != 1 or not isinstance(value,ast.Call): continue
            origin = self.origin(address[0],value.func)
            if origin in ROUTERS:
                prefix, facts = self.literal(address[0],kw(value,'prefix',ast.Constant(value='')))
                self.routers[address] = {'node':value,'prefix':prefix,'evidence':facts,'root':origin=='fastapi.FastAPI','deps':kw(value,'dependencies')}
        for file, tree in self.trees.items():
            def walk(statements,conditional=False):
                for stmt in statements:
                    if isinstance(stmt,(ast.FunctionDef,ast.AsyncFunctionDef,ast.ClassDef)): continue
                    if isinstance(stmt,ast.Expr) and isinstance(stmt.value,ast.Call):
                        n=stmt.value
                        if isinstance(n.func,ast.Attribute) and n.func.attr=='include_router':
                            parent=self.resolve(file,n.func.value); child=self.resolve(file,n.args[0] if n.args else kw(n,'router'))
                            if parent in self.routers:
                                prefix, facts=self.literal(file,kw(n,'prefix',ast.Constant(value='')))
                                if child in self.routers:
                                    self.mounts.append({'parent':parent,'child':child,'prefix':prefix,'evidence':facts+[{'file':file,'line':n.lineno,'note':'router registration'}], 'file':file,'node':n,'deps':kw(n,'dependencies'),'conditional':conditional})
                                else: self.finding('router-unresolved','Router registration unresolved','The included router could not be resolved to a local FastAPI router.',file,n)
                    for attr in ['body','orelse','finalbody']:
                        if hasattr(stmt,attr): walk(getattr(stmt,attr),True)
                    for handler in getattr(stmt,'handlers',[]): walk(handler.body,True)
            walk(tree.body)
        def mounts(address, seen=frozenset()):
            if address in seen or len(seen)>20:
                self.finding('router-limit','Router expansion stopped','A cycle or more than 20 nested mounts prevents complete route expansion.',address[0],self.routers[address]['node'])
                return []
            info=self.routers[address]
            own=[(address[0],info['deps'])] if info['deps'] else []
            if info['root']: return [('',info['evidence'],own,False,address)]
            result=[]
            for mount in self.mounts:
                if mount['child']!=address: continue
                for path,proof,deps,conditional,app in mounts(mount['parent'],seen|{address}):
                    prefix=mount['prefix']; local=info['prefix']
                    combined=path+prefix+local if None not in (path,prefix,local) else None
                    result.append((combined,proof+mount['evidence']+info['evidence'],deps+own+([(mount['file'],mount['deps'])] if mount['deps'] else []),conditional or mount['conditional'],app))
            if len(result)>64:
                self.finding('router-limit','Router registrations truncated','More than 64 application paths were found for this router. Additional registrations are outside this report.',address[0],info['node'])
            return result[:64]
        for (file,name), fn in self.functions.items():
            symbol=self.symbols.get((file,fn.lineno,fn.col_offset+1))
            if not symbol: continue
            for decorator in fn.decorator_list:
                if not isinstance(decorator,ast.Call) or not isinstance(decorator.func,ast.Attribute): continue
                router=self.resolve(file,decorator.func.value); method=decorator.func.attr
                if router not in self.routers or method not in HTTP_METHODS|{'api_route'}: continue
                methods=[method.upper()]
                if method=='api_route':
                    option=kw(decorator,'methods',ast.List(elts=[ast.Constant(value='GET')]))
                    methods=[v.value.upper() for v in option.elts if isinstance(v,ast.Constant) and isinstance(v.value,str)] if isinstance(option,(ast.List,ast.Tuple)) else []
                    if not methods: self.finding('route-unresolved','HTTP methods are dynamic','The route method list is not literal and cannot be matched to requests.',file,decorator)
                path,route_facts=self.literal(file,decorator.args[0] if decorator.args else kw(decorator,'path'))
                registrations=mounts(router)
                if not registrations: registrations=[(None,[],[],False,None)]
                for prefix,proof,deps,conditional,app in registrations:
                    conditional = conditional or id(fn) in self.conditions
                    route=prefix+path if prefix is not None and path is not None else None
                    if any(p['file']==file and p['note']=='router registration' and p['line']<decorator.lineno for p in proof):
                        route=None
                        self.finding('router-unresolved','Route declared after its router was included','FastAPI copies routes when including a router. This declaration follows an inclusion in the same source file; no request target is inferred.',file,decorator)
                    for verb in methods:
                        suffix=hashlib.sha256(str((verb,route,app)).encode()).hexdigest()[:12]
                        endpoint_id=f'{file}#endpoint:{decorator.lineno}:{suffix}'
                        if any(n['id']==endpoint_id for n in self.nodes): continue
                        confidence='conditional' if conditional else 'source-default' if any('source default' in p['note'] for p in proof+route_facts) else 'static'
                        node=self.node(endpoint_id,'endpoint',verb+' '+(route or '<unresolved route>'),file,decorator,method=verb,route=route or '',handler=symbol['id'],confidence=confidence,application=str(app),registration=str((router,[(p['file'],p['line']) for p in proof if p['note']=='router registration'])),signature=verb+' '+(route or ast.unparse(decorator.args[0]) if decorator.args else '<unresolved route>'))
                        self.routes.append(node)
                        self.edge(endpoint_id,symbol['id'],'handles',file,decorator,'fastapi-route',proof+route_facts+[{'file':file,'line':decorator.lineno,'note':'route decorator'}],confidence)
                        for dep_file,dep in deps+[(file,kw(decorator,'dependencies'))]: self.dependency(endpoint_id,dep_file,dep)
                        if not route: self.finding('route-unresolved','Route path is incomplete','No application mount or literal prefix/path could be established. No HTTP request will be linked by guessing.',file,decorator,endpoint_id)
                        if conditional: self.finding('conditional-route','Conditionally registered route','This route is registered inside a conditional block. Its runtime availability is not established.',file,decorator,endpoint_id)

    def build_models(self):
        def sqlmodel(address, seen=frozenset()):
            if address in seen or address not in self.classes: return False
            cls=self.classes[address]
            return any(self.origin(address[0],b)=='sqlmodel.SQLModel' or sqlmodel(self.resolve(address[0],b),seen|{address}) for b in cls.bases)
        def fields(address,seen=frozenset()):
            if address in seen or address not in self.classes: return {}
            cls=self.classes[address]; result={}
            for base in cls.bases: result.update(fields(self.resolve(address[0],base),seen|{address}))
            for n in cls.body:
                if isinstance(n,ast.AnnAssign) and isinstance(n.target,ast.Name) and not n.target.id.startswith('_'):
                    result[n.target.id]=(address[0],n)
            return result
        for address, cls in self.classes.items():
            if not sqlmodel(address) or not any(k.arg=='table' and isinstance(k.value,ast.Constant) and k.value.value is True for k in cls.keywords): continue
            file,name=address; id=file+'#model:'+name
            self.models[address]=self.node(id,'model',name,file,cls,signature='SQLModel table '+name)
            for field,(origin,n) in fields(address).items():
                fid=id+'.'+field
                self.field_nodes[(address,field)]=fid
                self.node(fid,'field',name+'.'+field,origin,n,signature=ast.unparse(n.annotation),model=id)
                self.edge(id,fid,'contains',origin,n,'sqlmodel-field')

    def function_data(self):
        for (file,name),fn in self.functions.items():
            source=self.symbols.get((file,fn.lineno,fn.col_offset+1))
            if not source: continue
            variables=defaultdict(list); annotations={}
            args=[*fn.args.posonlyargs,*fn.args.args,*fn.args.kwonlyargs]
            for arg in args:
                af,base,_=self.annotation(file,arg.annotation); annotations[arg.arg]=(af,base)
            nodes=list(body_nodes(fn))
            for n in nodes:
                if isinstance(n,(ast.Assign,ast.AnnAssign,ast.NamedExpr)):
                    for target in n.targets if isinstance(n,ast.Assign) else [n.target]:
                        if isinstance(target,ast.Name): variables[target.id].append(n.value)
                if isinstance(n,ast.withitem) and isinstance(n.optional_vars,ast.Name): variables[n.optional_vars.id].append(n.context_expr)
            def session(expr, seen=frozenset()):
                if isinstance(expr,ast.Name):
                    if expr.id in seen: return False
                    if expr.id in variables:
                        return len(variables[expr.id])==1 and session(variables[expr.id][0],seen|{expr.id})
                    af,an=annotations.get(expr.id,(file,None)); return self.origin(af,an) in SESSIONS
                return isinstance(expr,ast.Call) and self.origin(file,expr.func) in SESSIONS
            def model(expr, scope_file=file, seen=frozenset()):
                if isinstance(expr,ast.Name) and scope_file==file:
                    if expr.id in seen: return set()
                    if expr.id in variables:
                        values=variables[expr.id]
                        return model(values[0],file,seen|{expr.id}) if len(values)==1 else set()
                    if expr.id in annotations:
                        af,an=annotations[expr.id]; return model(an,af,seen|{expr.id})
                address=self.resolve(scope_file,expr)
                if address in self.models: return {address}
                if isinstance(expr,ast.BinOp) and isinstance(expr.op,ast.BitOr): return model(expr.left,scope_file,seen)|model(expr.right,scope_file,seen)
                if isinstance(expr,ast.Call):
                    callee=parts(expr.func)
                    if scope_file==file and callee and callee[0] in set(variables)|set(annotations) and not isinstance(expr.func,ast.Attribute): return set()
                    address=self.resolve(scope_file,expr.func)
                    if address in self.models: return {address}
                    if address in self.functions:
                        target=self.functions[address]; key=str(address)
                        if key not in seen: return model(target.returns,address[0],seen|{key})
                    if isinstance(expr.func,ast.Attribute):
                        if expr.func.attr in {'model_validate','model_construct'}: return model(expr.func.value,scope_file,seen)
                        if scope_file==file and session(expr.func.value) and expr.func.attr=='get' and expr.args: return model(expr.args[0],scope_file,seen)
                        if expr.func.attr in {'first','one','one_or_none','scalar_one'}: return model(expr.func.value,scope_file,seen)
                        if scope_file==file and session(expr.func.value) and expr.func.attr=='exec' and expr.args: return query(expr.args[0])[0]
                return set()
            def query(expr, seen=frozenset()):
                if isinstance(expr,ast.Name) and expr.id in variables and expr.id not in seen:
                    matches=[query(v,seen|{expr.id}) for v in variables[expr.id]]
                    kinds={kind for _,kind in matches}
                    return (set().union(*(m for m,_ in matches)),next(iter(kinds))) if len(kinds)==1 and all(m for m,_ in matches) else (set(),'')
                if isinstance(expr,ast.Call):
                    origin=self.origin(file,expr.func)
                    if origin in QUERIES: return set().union(*(model(arg) for arg in expr.args)),QUERIES[origin]
                    if isinstance(expr.func,ast.Attribute):
                        found,kind=query(expr.func.value,seen)
                        if expr.func.attr in {'select_from','join','outerjoin'}: found|=set().union(*(model(arg) for arg in expr.args))
                        return found,kind
                return set(),''
            for n in nodes:
                if isinstance(n,ast.Call) and isinstance(n.func,ast.Attribute) and session(n.func.value):
                    method=n.func.attr; found,kind=set(),''
                    if method=='get' and n.args: found,kind=model(n.args[0]),'reads'
                    elif method in {'exec','execute'} and n.args: found,kind=query(n.args[0])
                    elif method in {'add','delete'} and n.args: found,kind=model(n.args[0]),'writes'
                    if method in {'get','exec','execute','add','delete'} and not found:
                        self.finding('data-unresolved','Data operation needs review','A typed session operation was found, but its model could not be established from annotations and local assignments.',file,n,source['id'])
                    for address in found:
                        self.edge(source['id'],self.models[address]['id'],kind,file,n,'typed-session-'+method)
                if isinstance(n,ast.Attribute):
                    for address in model(n.value):
                        target=self.field_nodes.get((address,n.attr))
                        if target: self.edge(source['id'],target,'field_write' if isinstance(n.ctx,ast.Store) else 'field_read',file,n,'model-field-binding')
                if isinstance(n,ast.Call) and isinstance(n.func,ast.Attribute) and n.func.attr in HTTP_METHODS:
                    receiver=n.func.value
                    if not isinstance(receiver,ast.Name) or receiver.id in variables: continue
                    af,an=annotations.get(receiver.id,(file,None))
                    if self.origin(af,an) not in {'fastapi.testclient.TestClient','starlette.testclient.TestClient'}: continue
                    url,proof=self.literal(file,n.args[0] if n.args else kw(n,'url'),template=True)
                    self.requests.append({'source':source['id'],'file':file,'line':n.lineno,'column':n.col_offset+1,'method':n.func.attr.upper(),'url':url or '', 'kind':'tests','resolution':'typed-testclient','evidence':proof,'dynamic':not bool(url)})

    def match_requests(self):
        for request in self.requests:
            source=request['source']; file=request['file']; line=request['line']
            n=ast.Name(id='request',lineno=line,col_offset=request.get('column',1)-1)
            candidates=[r for r in self.routes if r['method']==request['method'] and route_match(request['url'],r['route'])]
            order_proof=[]
            if len(candidates)>1 and len({(r['application'],r['registration'],r['file']) for r in candidates})==1 and all(r['confidence']!='conditional' for r in candidates):
                ordered=sorted(candidates,key=lambda r:r['line'])
                if ordered[0]['line']!=ordered[1]['line']:
                    order_proof=[{'file':ordered[0]['file'],'line':ordered[0]['line'],'note':'first matching declaration in the same router registration'}]
                    candidates=ordered[:1]
            if len(candidates)==1:
                target=candidates[0]
                proof=request.get('evidence',[])+order_proof+[{'file':file,'line':line,'note':request['method']+' '+request['url']},{'file':target['file'],'line':target['line'],'note':'matching route registration'}]
                confidence=target['confidence']
                if confidence=='static' and request.get('confidence')=='source-default': confidence='source-default'
                edge=self.edge(source,target['id'],request.get('kind','http'),file,n,request['resolution']+'-contract',proof,confidence)
                if edge: edge['expression']=request['method']+' '+request['url']
            else:
                title='Ambiguous HTTP contract' if candidates else 'HTTP contract unresolved'
                detail='Multiple local routes match; no target was chosen.' if candidates else 'No unique local route matches this request. Dynamic URLs, external services, unsupported servers, and unavailable Python syntax can leave this connection open.'
                self.finding('http-unresolved',title,detail,file,n,source,[r['id'] for r in candidates])

    def run(self):
        self.build_models(); self.function_dependencies(); self.build_routes(); self.function_data(); self.match_requests()
        for file in self.texts:
            if file.endswith(('.py','.pyi')) and file not in self.trees:
                self.finding('parser-gap','Python file could not be analyzed',f'Python {sys.version_info.major}.{sys.version_info.minor} cannot parse this file. Use the project-required interpreter; routes, dependencies, and data relationships may be missing.',file,ast.Name(id='unparsed',lineno=1))
        return {'version':1,'nodes':self.nodes,'edges':self.edges,'findings':self.findings,
                'coverage':['FastAPI routes, nested router mounts, Depends/Security and Annotated providers; literal paths and source defaults only.',
                            'JS fetch/axios and generated SDK request patterns matched by HTTP method and route. Overrides, origins and runtime registration are not proven.',
                            'SQLModel table/field declarations and typed session/model operations. Writes are source intent, not proof of a committed transaction.',
                            'Typed TestClient requests show source reachability, not executed tests or measured coverage.',
                            'Unsupported frameworks, dynamic dispatch, dependency overrides, middleware policy, raw SQL and migrations remain outside these adapters.'],
                'environment':{'python':sys.version.split()[0],'mode':'cli'}}


def build_diagnostics(texts, trees, calls, file_edges, browser=None):
    return Analyzer(texts,trees,calls,file_edges,browser or {}).run()
