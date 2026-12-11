"""Python AST function relationships with lexical bindings; no target execution."""
import ast
from collections import defaultdict


def python_calls(texts, trees, file_edges):
    symbols, edges, unresolved, counts = [], [], [], defaultdict(int)
    roots, scopes, definitions = {}, {}, defaultdict(list)
    edge_index = defaultdict(list)
    for edge in file_edges:
        if edge['method'] == 'python-ast': edge_index[(edge['source'], edge['line'])].append(edge)

    class Scope:
        def __init__(self, file, parent=None, kind='module', name='', symbol=None):
            self.file, self.parent, self.kind, self.name, self.symbol = file, parent, kind, name, symbol
            self.bindings = defaultdict(list)
            self.path = (parent.path + [name]) if parent and name else []
        def lookup(self, name):
            current = self
            while current:
                # Class namespaces are not closure scopes for methods/nested functions.
                if (current is self or current.kind != 'class') and name in current.bindings: return current.bindings[name]
                current = current.parent
            return []

    def make_symbol(file, node, scope):
        kind = 'method' if scope.kind == 'class' else 'function'
        name = node.name
        s = {'id':f'{file}#L{node.lineno}:{node.col_offset+1}', 'name':name,
             'qualified_name':'.'.join(scope.path+[name]), 'file':file, 'line':node.lineno,
             'column':node.col_offset+1, 'end_line':node.end_lineno, 'kind':kind, 'language':'Python',
             'owner':'.'.join(scope.path) if kind=='method' else '',
             'signature':('async ' if isinstance(node, ast.AsyncFunctionDef) else '')+'def '+name+'('+ast.unparse(node.args)+')', 'has_body':True}
        s['signature']=s['signature'][:220]
        symbols.append(s); definitions[(file, tuple(scope.path+[name]))].append(s)
        return s

    def index(node, scope):
        scopes[id(node)]=scope
        if isinstance(node,(ast.FunctionDef, ast.AsyncFunctionDef)):
            s=make_symbol(scope.file,node,scope); scope.bindings[node.name].append(('function',s))
            inner=Scope(scope.file,scope,'function',node.name,s);scopes[id(node)]=inner
            positional=[*node.args.posonlyargs,*node.args.args]
            inner.receiver=positional[0].arg if scope.kind=='class' and positional and not any(isinstance(d,ast.Name) and d.id=='staticmethod' for d in node.decorator_list) else None
            for arg in [*node.args.posonlyargs,*node.args.args,*node.args.kwonlyargs,node.args.vararg,node.args.kwarg]:
                if arg: inner.bindings[arg.arg].append(('variable',None))
            for child in node.body:index(child,inner)
            return
        if isinstance(node,ast.ClassDef):
            inner=Scope(scope.file,scope,'class',node.name);scope.bindings[node.name].append(('class',inner));scopes[id(node)]=inner
            for child in node.body:index(child,inner)
            return
        if isinstance(node,ast.Lambda):
            # Lambda bodies are deliberately unassigned rather than attributed to an enclosing call.
            return
        if isinstance(node,(ast.Import,ast.ImportFrom)):
            for edge in edge_index[(scope.file,node.lineno)]:
                for b in edge['bindings']:
                    local=b['local']; prefix=local.split('.')
                    if isinstance(node,ast.Import):
                        alias=next((a for a in node.names if (a.asname or a.name.split('.')[0])==local),None)
                        if alias and not alias.asname:prefix=alias.name.split('.')
                    scope.bindings[prefix[0]].append(('import',{'target':edge['target'],'name':b['name'],'prefix':prefix}))
            for alias in node.names:
                name=alias.asname or alias.name.split('.')[0]
                if name not in scope.bindings:scope.bindings[name].append(('external',None))
            return
        if isinstance(node,(ast.Assign,ast.AnnAssign,ast.NamedExpr)):
            targets=node.targets if isinstance(node,ast.Assign) else [node.target]
            for target in targets:
                for item in ast.walk(target):
                    if isinstance(item,ast.Name) and isinstance(item.ctx,ast.Store):scope.bindings[item.id].append(('variable',None))
        for child in ast.iter_child_nodes(node):index(child,scope)

    for file,tree in trees.items():
        roots[file]=Scope(file)
        for node in tree.body:index(node,roots[file])

    def path(node):
        if isinstance(node,ast.Name):return [node.id]
        if isinstance(node,ast.Attribute):
            parts=path(node.value)
            return parts+[node.attr] if parts else []
        return []

    def resolve(parts,scope):
        if not parts:return []
        if len(parts)==2 and parts[0] in {'self','cls'} and scope.kind=='function' and getattr(scope,'receiver',None)==parts[0] and len(scope.bindings[parts[0]])==1 and scope.parent and scope.parent.kind=='class':
            return definitions.get((scope.file,tuple(scope.parent.path+[parts[1]])),[])
        found=scope.lookup(parts[0])
        if not found:return []
        if len(found)>1:
            return [v for k,v in found if k=='function'] if all(k=='function' for k,v in found) else []
        kind,value=found[0]
        if kind=='function':return [value] if len(parts)==1 else []
        if kind=='class':return definitions.get((scope.file,tuple(value.path+parts[1:])),[])
        if kind=='import':
            if parts[:len(value['prefix'])]!=value['prefix']:return []
            tail=parts[len(value['prefix']):]
            destination=([value['name']] if value['name']!='*' else [])+tail
            return definitions.get((value['target'],tuple(destination)),[])
        return []

    module_symbols={}
    def caller(scope):
        current=scope
        while current:
            if current.symbol:return current.symbol
            current=current.parent
        if scope.file not in module_symbols:
            s={'id':scope.file+'#module','name':'File initialization','qualified_name':'File initialization','file':scope.file,'line':1,'column':1,'end_line':len(texts[scope.file].splitlines()),'kind':'module','language':'Python','owner':'','signature':'Top-level references and initialization','has_body':True}
            module_symbols[scope.file]=s;symbols.append(s)
        return module_symbols[scope.file]

    def record(node,scope,kind):
        parts=path(node)
        if not parts:return
        targets=resolve(parts,scope); source=caller(scope)
        if len(targets)==1:
            edges.append({'source':source['id'],'target':targets[0]['id'],'kind':kind,'line':node.lineno,'column':node.col_offset+1,'expression':'.'.join(parts),'resolution':'python-ast-binding'})
        elif kind=='call':
            counts[source['id']]+=1
            if len(unresolved)<20000:unresolved.append({'source':source['id'],'line':node.lineno,'name':parts[-1],'expression':'.'.join(parts),'reason':'ambiguous-target' if len(targets)>1 else 'receiver-type-unresolved' if len(parts)>1 else 'external-or-unresolved'})

    def visit(node,scope):
        scope=scopes.get(id(node),scope)
        if isinstance(node,(ast.Import,ast.ImportFrom,ast.Lambda)):return
        if isinstance(node,(ast.FunctionDef,ast.AsyncFunctionDef,ast.ClassDef)):
            for child in node.body:visit(child,scope)
            return
        if isinstance(node,ast.Call):
            record(node.func,scope,'call')
            if not path(node.func):visit(node.func,scope)
            for child in [*node.args,*[kw.value for kw in node.keywords]]:visit(child,scope)
            return
        if isinstance(node,(ast.Name,ast.Attribute)):
            if isinstance(node.ctx,ast.Load):record(node,scope,'reference')
            return
        for child in ast.iter_child_nodes(node):visit(child,scope)

    for file,tree in trees.items():
        for node in tree.body:visit(node,roots[file])
    return {'symbols':symbols,'edges':edges,'unresolved':unresolved,'unresolved_counts':dict(counts),'omitted_unresolved':max(0,sum(counts.values())-len(unresolved))}
