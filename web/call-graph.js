/* Scoped static function evidence. Target source is parsed as data, never evaluated. */
(function(root,factory){
  const core=typeof module==='object'&&module.exports?require('./scan-core.js'):root.RepomapScan;
  const api=factory(core);if(typeof module==='object'&&module.exports)module.exports=api;else root.RepomapCalls=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(core){
  'use strict';
  const JS=new Set(['js','jsx','ts','tsx','mjs','cjs','mts','cts']);
  const CONTROL=new Set(['if','while','for','switch','catch','match','loop','return','sizeof','size_of','align_of','typeof','function','fn','impl','Some','Ok','Err','super','import','require']);
  function structure(tokens){
    const pair=new Map(),parent=[],stack=[];let braces=[];
    for(let i=0;i<tokens.length;i++){
      parent[i]=braces.at(-1)??-1;const v=tokens[i].value;
      if(['{','(','['].includes(v)){stack.push(i);if(v==='{')braces.push(i);}
      if(['}',')',']'].includes(v)){
        const opening={'}':'{',')':'(',']':'['}[v];let start=stack.at(-1);
        if(tokens[start]?.value===opening){stack.pop();pair.set(start,i);pair.set(i,start);if(v==='}')braces.pop();}
      }
    }
    return {pair,parent};
  }
  function parse(file){
    const rust=core.ext(file.path)==='rs',t=core.lex(file.text,rust),{pair,parent}=structure(t),containers=new Map(),functions=[],bindings=new Map(),ignored=new Set();
    const value=i=>t[i]?.value;
    function bind(scope,name,item){const key=scope+':'+name;if(!bindings.has(key))bindings.set(key,[]);bindings.get(key).push(item);}
    function pathWords(start,end){const words=[];let angles=0;for(let i=start;i<end;i++){const v=value(i);if(v==='<'){angles++;continue;}if(v==='>'){angles--;continue;}if(!angles&&(t[i].kind==='word'||v==='::'))words.push(v);}return words.join('');}
    // Lexical owners distinguish methods with identical names on different types.
    for(let i=0;i<t.length;i++){
      const v=value(i);if(rust&&v==='#'&&value(i+1)==='['&&pair.has(i+1)){for(let j=i;j<=pair.get(i+1);j++)ignored.add(j);continue;}
      if(rust&&v==='macro_rules'&&value(i+1)==='!'){let b=i+2;while(b<t.length&&!['{','(','['].includes(value(b)))b++;if(pair.has(b))for(let j=i;j<=pair.get(b);j++)ignored.add(j);}
      if(ignored.has(i))continue;
      if((rust&&['impl','mod','trait'].includes(v))||(!rust&&v==='class')){
        let b=i+1;while(b<t.length&&!['{',';'].includes(value(b)))b++;
        if(value(b)!=='{'||!pair.has(b))continue;
        let name=value(i+1),trait='';
        if(v==='impl'){
          let start=i+1;if(value(start)==='<'){let level=1;start++;while(start<b&&level){if(value(start)==='<')level++;if(value(start)==='>')level--;start++;}}
          let forIndex=-1,depth=0;for(let j=start;j<b;j++){if(value(j)==='<')depth++;if(value(j)==='>')depth--;if(!depth&&value(j)==='for')forIndex=j;}
          if(forIndex>=0){trait=pathWords(start,forIndex);start=forIndex+1;}
          let end=b;for(let j=start;j<b;j++)if(value(j)==='where'){end=j;break;}
          name=pathWords(start,end);
        }
        if(name)containers.set(b,{kind:v,name,trait,exported:!rust&&t.slice(Math.max(0,i-2),i).some(x=>x.value==='export'),default:!rust&&value(i-1)==='default'});
      }
    }
    function owners(scope){const items=[];for(let b=scope;b>=0;b=parent[b])if(containers.has(b))items.unshift(containers.get(b));return items;}
    function add({i,name,params,endParams,body,end,expression=false,kind,declScope,bindName,exported=false,arrow=false}){
      if(!Number.isInteger(end)||end<body)return;
      const ancestors=owners(parent[i]),owner=(kind==='method'||arrow)?ancestors.findLast(c=>['impl','trait','class'].includes(c.kind)):null;
      const mods=ancestors.filter(c=>c.kind==='mod').map(c=>c.name);
      kind=kind||(owner?'method':'function');
      const column=t[i].start-file.text.lastIndexOf('\n',t[i].start-1),line=t[i].line;
      const s={id:file.path+'#L'+line+':'+column,name,qualified_name:[...mods,owner?.name,name].filter(Boolean).join(rust?'::':'.'),file:file.path,line,column,end_line:t[end].line,kind,language:rust?'Rust':core.LANGUAGES[core.ext(file.path)],owner:owner?.name||'',signature:file.text.slice(t[i].start,t[body].start).replace(/\s+/g,' ').slice(0,220),has_body:value(body)==='{'||expression,_i:i,_body:body,_from:expression?body:body+1,_end:end,_params:params,_endParams:endParams,_scope:declScope??parent[i],_mods:mods,_trait:owner?.trait||(owner?.kind==='trait'?owner.name:''),_exported:exported,_expression:expression};
      s._arrow=arrow;functions.push(s);for(let j=i;j<body;j++)ignored.add(j);
      if(bindName)bind(s._scope,bindName,{kind:'symbol',symbol:s});
      return s;
    }
    function functionBody(close){let j=close+1,angle=0;while(j<t.length){if(value(j)==='<')angle++;if(value(j)==='>'&&angle>0)angle--;if(!angle&&['{',';'].includes(value(j)))return j;if(['(','['].includes(value(j))&&pair.has(j))j=pair.get(j);j++;}return -1;}
    for(let i=0;i<t.length;i++){
      if(ignored.has(i))continue;
      const v=value(i);
      if(v===(rust?'fn':'function')){
        let n=i+1;if(value(n)==='*')n++;const named=t[n]?.kind==='word',name=named?value(n):'callback@L'+t[i].line;
        if(rust&&!named)continue;
        let p=named?n+1:n;while(p<t.length&&!['(',';','{'].includes(value(p)))p++;
        if(value(p)!=='('||!pair.has(p))continue;const close=pair.get(p),b=functionBody(close);if(b<0)continue;
        const container=containers.get(parent[i]),owner=container&&['impl','trait','class'].includes(container.kind)?container:null;
        const prev=t.slice(Math.max(0,i-4),i).map(x=>x.value);
        add({i,name,params:p,endParams:close,body:b,end:pair.get(b)??b,kind:named?(owner?'method':'function'):'callback',bindName:named&&!owner?name:null,exported:!rust&&prev.includes('export')});
      }
      if(!rust&&v==='='&&value(i+1)==='>'){
        let p=i-1,params=p,endParams=p;if(value(p)===')'){params=pair.get(p);if(params===undefined)continue;}
        else if(t[p]?.kind!=='word')continue;
        let start=params;if(value(start-1)==='async')start--;
        let name='callback@L'+t[i].line,bindName=null,declScope=parent[start],kind='callback';
        if(value(start-1)==='='&&t[start-2]?.kind==='word'){name=value(start-2);bindName=name;kind='function';start-=2;}
        const b=i+2;let end=pair.get(b);
        if(value(b)!=='{'){
          end=b;while(end<t.length){if([';',',',')',']','}'].includes(value(end)))break;if(pair.has(end)&&['(','[','{'].includes(value(end)))end=pair.get(end);end++;}end--;
        }
        add({i:start,name,params,endParams,body:b,end,expression:value(b)!=='{',kind,declScope,bindName,arrow:true,exported:t.slice(Math.max(0,start-3),start).some(x=>x.value==='export')});
      }
      if(!rust&&t[i].kind==='word'&&containers.get(parent[i])?.kind==='class'){
        let p=i+1;if(value(p)==='<'){let depth=1;p++;while(p<t.length&&depth){if(value(p)==='<')depth++;if(value(p)==='>')depth--;p++;}}
        if(value(p)!=='('||!pair.has(p))continue;
        const close=pair.get(p),b=functionBody(close);if(value(b)!=='{')continue;
        const method=add({i,name:v,params:p,endParams:close,body:b,end:pair.get(b),kind:'method'});
        if(method)method._static=t.slice(Math.max(parent[i]+1,i-3),i).some(x=>x.value==='static');
      }
    }
    functions.sort((a,b)=>a._i-b._i||b._end-a._end);
    const functionAt=new Map(),starts=new Map();for(const s of functions)if(s.has_body){if(!starts.has(s._from))starts.set(s._from,[]);starts.get(s._from).push(s);}
    const active=[];for(let i=0;i<t.length;i++){while(active.length&&active.at(-1)._end<i)active.pop();for(const s of starts.get(i)||[])active.push(s);if(active.length)functionAt.set(i,active.at(-1));}
    for(const s of functions){const enclosing=functionAt.get(s._i);s._parent=enclosing?.id||null;
      // Arrows inherit this; ordinary nested functions do not inherit a class receiver.
      if(s._arrow&&enclosing){s.owner=enclosing.owner;s.qualified_name=[s.owner,s.name].filter(Boolean).join('.');}
    }
    // use trees are flattened within their actual lexical block, including aliases.
    function useTree(start,end,prefix=[],out=[]){
      let parts=[...prefix],i=start;
      while(i<end){const v=value(i);if(v==='::'){i++;continue;}if(v==='{'){let j=i+1,from=j;const close=pair.get(i);if(close===undefined)return out;while(j<=close){if(j===close||value(j)===','){useTree(from,j,parts,out);from=j+1;}else if(value(j)==='{'&&pair.has(j))j=pair.get(j);j++;}return out;}if(v==='*')return out;if(v==='as'){out.push({name:value(i+1),path:parts});return out;}if(t[i]?.kind==='word')parts.push(v);i++;}
      if(parts.length){if(parts.at(-1)==='self')parts.pop();if(parts.length)out.push({name:parts.at(-1),path:parts});}return out;
    }
    for(let i=0;i<t.length;i++){
      if(rust&&value(i)==='use'&&!ignored.has(i)){
        let end=i+1;while(end<t.length&&value(end)!==';')end++;
        for(const alias of useTree(i+1,end))bind(parent[i],alias.name,{kind:'rust-import',path:alias.path,mods:owners(parent[i]).filter(c=>c.kind==='mod').map(c=>c.name)});
        for(let j=i;j<=end;j++)ignored.add(j);
      }
    }
    const jsRefs=rust?[]:core.jsReferences(file.text).refs;
    for(const ref of jsRefs){
      if(ref.kind==='imports'&&value(ref._start)==='import'&&value(ref._start+1)!=='('){for(const b of ref.bindings)bind(-1,b.local,{kind:b.type_only?'variable':'js-import',name:b.name,spec:ref.specifier});}
      if(value(ref._start+1)!=='(')for(let j=ref._start;j<=ref._end;j++)ignored.add(j);
    }
    function typePath(start,end){let raw=t.slice(start,end).map(x=>x.value);while(['&','mut','const','*'].includes(raw[0])||raw[0]==="'"){if(raw[0]==="'")raw.splice(0,2);else raw.shift();}if(!raw.length||raw.some(v=>!/^\w+$/.test(v)&&v!=='::')||['dyn','impl'].includes(raw[0]))return null;return raw.filter(v=>v!=='::');}
    for(const s of functions){
      let from=s._params+(value(s._params)==='('?1:0),end=s._endParams+(value(s._params)==='('?0:1),segment=from;
      for(let j=from;j<=end;j++){
        if(j<end&&['(','[','{'].includes(value(j))&&pair.has(j)){j=pair.get(j);continue;}
        if(j===end||value(j)===','){
          const colon=t.slice(segment,j).findIndex(x=>x.value===':');
          const words=t.slice(segment,colon>=0?segment+colon:j).filter(x=>x.kind==='word'&&!['mut','self','ref','this'].includes(x.value));
          s._paramNames=[...(s._paramNames||[]),...words.map(w=>w.value)];
          for(const word of words)bind(s._body,word.value,{kind:'variable',type:rust&&colon>=0?typePath(segment+colon+1,j):null});segment=j+1;
        }
      }
    }
    for(let i=0;i<t.length;i++)if(['let','const','var'].includes(value(i))&&!ignored.has(i)){
      let n=i+1;if(value(n)==='mut')n++;
      if(t[n]?.kind==='word'){
        let end=n+1;while(end<t.length&&!['=',';'].includes(value(end)))end++;
        if(!functions.some(s=>s._i===n&&s.name===value(n)))bind(parent[i],value(n),{kind:'variable',type:rust&&value(n+1)===':'?typePath(n+2,end):null});
      }else if(['{','[','('].includes(value(n))&&pair.has(n)){
        for(let j=n+1;j<pair.get(n);j++)if(t[j].kind==='word')bind(parent[i],value(j),{kind:'variable',type:null});
      }
    }
    return {file,rust,t,pair,parent,containers,functions,bindings,ignored,functionAt,jsRefs};
  }
  function build(files,native={}){
    const inputs=files.filter(f=>core.ext(f.path)==='rs'||JS.has(core.ext(f.path))),parsed=new Map(inputs.map(f=>[f.path,parse(f)])),jsModules=core.jsResolver(files);
    const symbols=[...parsed.values()].flatMap(p=>p.functions),byId=new Map(symbols.map(s=>[s.id,s])),addresses=new Map(),context=new Map(),edges=[],unresolved=[],unknownCounts={},seen=new Set();
    const limit=50000,samples=new Map();let omitted=0;
    for(const c of native.module_contexts||[]){if(!context.has(c.file))context.set(c.file,[]);context.get(c.file).push(c);}
    const put=(key,s)=>{if(!addresses.has(key))addresses.set(key,[]);if(!addresses.get(key).includes(s))addresses.get(key).push(s);};
    for(const s of symbols){
      if(s._parent||s._trait)continue;
      if(core.ext(s.file)==='rs')for(const c of context.get(s.file)||[])put(c.root+'::'+[...c.module_path,...s._mods,...(s.owner?s.owner.split('::'):[]),s.name].join('::'),s);
      else if(s._scope===-1||s.owner)put(s.file+'::'+(s.owner?s.owner+'.':'')+s.name,s);
    }
    function lexical(p,scope,name){for(let b=scope;;b=p.parent[b]??-1){const found=p.bindings.get(b+':'+name);if(found)return found;if(b===-1)break;}return [];}
    function rustAddress(p,parts,scope,fn,trail=new Set()){
      if(!parts.length||trail.size>10)return [];
      const [first,...rest]=parts,marker=scope+':'+parts.join('::');if(trail.has(marker))return [];trail=new Set([...trail,marker]);
      const bindings=lexical(p,scope,first);
      if(!['crate','self','super','Self'].includes(first)&&bindings.length){
        if(bindings.length!==1)return !rest.length&&bindings.every(b=>b.kind==='symbol')?bindings.map(b=>'symbol:'+b.symbol.id):[];
        const b=bindings[0];if(b.kind==='rust-import')return rustAddress(p,[...b.path,...rest],-1,{...fn,_mods:b.mods},trail);
        if(b.kind==='symbol'&&!rest.length)return ['symbol:'+b.symbol.id];
        if(b.kind==='variable')return [];
      }
      const out=[];
      for(const c of context.get(p.file.path)||[]){
        let root=c.root,segments=[...c.module_path,...(fn?fn._mods:[])],remaining=parts;
        if(first==='crate'){segments=[];remaining=rest;}
        else if(first==='self')remaining=rest;
        else if(first==='super'){remaining=[...parts];while(remaining[0]==='super'){remaining.shift();if(!segments.length){remaining=null;break;}segments.pop();}if(!remaining)continue;}
        else if(first==='Self'){if(!fn?.owner)continue;remaining=[...fn.owner.split('::'),...rest];}
        else{const alias=c.aliases.find(a=>a[0]===first);if(alias||first===c.own_name&&c.lib_root){root=alias?alias[1]:c.lib_root;segments=[];remaining=rest;}}
        out.push(root+'::'+[...segments,...remaining].join('::'));
      }
      return [...new Set(out)];
    }
    function exportedJS(file,parts,trail=new Set()){
      const p=parsed.get(file),key=file+':'+parts.join('.');if(!p||!parts.length||trail.has(key)||trail.size>=20)return [];
      trail=new Set([...trail,key]);const [name,...tail]=parts;
      const own=tail.length===0?p.functions.filter(s=>!s._parent&&!s.owner&&s._exported&&(s.name===name||name==='default'&&p.t.slice(Math.max(0,s._i-3),s._i).some(t=>t.value==='default'))):[...p.containers.values()].filter(c=>c.kind==='class'&&c.exported&&(c.name===name||name==='default'&&c.default)).flatMap(c=>p.functions.filter(s=>!s._parent&&s.owner===c.name&&s._static&&tail.length===1&&s.name===tail[0]));
      if(own.length)return own;
      const refs=p.jsRefs.filter(r=>r.kind==='reexports'),explicit=refs.flatMap(r=>r.bindings.filter(b=>!b.type_only&&b.local===name&&b.name!=='*').map(b=>({r,next:[b.name,...tail]})));
      const branches=explicit.length?explicit:name==='default'?[]:refs.filter(r=>r.bindings.some(b=>b.name==='*'&&b.local==='*'&&!b.type_only)).map(r=>({r,next:parts}));
      const found=[];for(const {r,next} of branches){const targets=jsModules.resolve(file,r.specifier).targets;if(targets.length!==1)return [];found.push(...exportedJS(targets[0],next,trail));}
      return [...new Map(found.map(s=>[s.id,s])).values()];
    }
    function resolve(p,parts,scope,fn,receiver=false){
      for(let current=fn;current;current=byId.get(current._parent))if(current._expression&&current._paramNames?.includes(parts[0]))return [];
      if(p.rust){
        if(receiver){
          if(parts.length!==2)return [];
          const [object,name]=parts;
          if(object==='self'&&fn?.owner&&!fn._trait)return rustAddress(p,['Self',name],scope,fn).flatMap(a=>addresses.get(a)||[]);
          const bindings=lexical(p,scope,object);if(bindings.length!==1||!bindings[0].type)return [];
          return rustAddress(p,[...bindings[0].type,name],scope,fn).flatMap(a=>addresses.get(a)||[]);
        }
        return rustAddress(p,parts,scope,fn).flatMap(a=>a.startsWith('symbol:')?[byId.get(a.slice(7))]:addresses.get(a)||[]).filter(Boolean);
      }
      if(parts[0]==='this'&&parts.length===2&&fn?.owner)return addresses.get(p.file.path+'::'+fn.owner+'.'+parts[1])||[];
      const candidates=lexical(p,scope,parts[0]);
      if(candidates.length){if(candidates.length!==1)return [];const b=candidates[0];if(b.kind==='symbol'&&parts.length===1)return [b.symbol];
        if(b.kind==='js-import'){const targets=jsModules.resolve(p.file.path,b.spec).targets;if(targets.length!==1)return [];return exportedJS(targets[0],b.name==='*'?parts.slice(1):[b.name,...parts.slice(1)]);}
        return [];
      }
      return parts.length===2?(addresses.get(p.file.path+'::'+parts.join('.'))||[]).filter(s=>s._static):[];
    }
    function moduleSymbol(p){const id=p.file.path+'#module';if(!byId.has(id)){const s={id,name:'File initialization',qualified_name:'File initialization',file:p.file.path,line:1,column:1,end_line:p.file.text.split('\n').length,kind:'module',language:p.rust?'Rust':'JavaScript',owner:'',signature:'Top-level references and initialization',has_body:true};symbols.push(s);byId.set(id,s);}return byId.get(id);}
    function record(source,target,kind,token,expression,resolution){const id=source.id+'>'+target.id+':'+token.start+':'+kind;if(seen.has(id))return;seen.add(id);edges.push({source:source.id,target:target.id,kind,line:token.line,column:token.start-parsed.get(source.file).file.text.lastIndexOf('\n',token.start-1),expression,resolution});}
    for(const p of parsed.values()){
      const {t,pair,parent,functionAt,ignored}=p,value=i=>t[i]?.value;
      for(const s of p.functions)if(s.kind==='callback'){
        const owner=functionAt.get(s._i)||moduleSymbol(p);record(owner,s,'reference',t[s._i],s.name,'callback-definition');
      }
      for(let i=0;i<t.length;i++){
        if(t[i].kind!=='word'||ignored.has(i)||CONTROL.has(value(i))||value(i-1)==='::'||value(i-1)==='.'&&t[i-2]?.kind==='word')continue;
        let j=i,parts=[value(i)],receiver=value(i-1)==='.';if(receiver)parts.unshift('?');
        while(['::','.'].includes(value(j+1))&&t[j+2]?.kind==='word'){if(value(j+1)==='.')receiver=true;parts.push(value(j+2));j+=2;}
        let next=j+1;
        if(p.rust&&value(next)==='::'&&value(next+1)==='<'){let depth=1;next+=2;while(next<t.length&&depth){if(value(next)==='<')depth++;if(value(next)==='>')depth--;next++;}}
        if(!p.rust&&['ts','tsx','mts','cts'].includes(core.ext(p.file.path))&&value(next)==='<'){let depth=1,end=next+1;while(end<t.length&&depth){if(value(end)==='<')depth++;if(value(end)==='>')depth--;end++;}if(!depth&&value(end)==='(')next=end;}
        const call=value(next)==='(',fn=functionAt.get(i),scope=parent[i];
        if(!call&&(value(next)===':'||['fn','function','struct','enum','type','class','let','const','var'].includes(value(i-1)))){i=j;continue;}
        const results=[...new Map(resolve(p,parts,scope,fn,receiver).map(s=>[s.id,s])).values()];
        if(results.length===1){const source=fn||moduleSymbol(p);record(source,results[0],call?'call':'reference',t[i],parts.join(receiver?'.':'::'),p.rust?(receiver?'rust-explicit-receiver':'rust-scoped-path'):'js-lexical-binding');}
        else if(call){const source=fn||moduleSymbol(p),reason=results.length>1?'ambiguous-target':receiver?'receiver-type-unresolved':'external-or-unresolved';unknownCounts[source.id]=(unknownCounts[source.id]||0)+1;
          if(!samples.has(source.id))samples.set(source.id,new Set());const sample=samples.get(source.id),expression=parts.join(receiver?'.':'::');
          if(unresolved.length<limit&&sample.size<5&&!sample.has(expression)){unresolved.push({source:source.id,line:t[i].line,name:parts.at(-1),expression,reason});sample.add(expression);}else omitted++;
        }
        i=j;
      }
    }
    const clean=s=>Object.fromEntries(Object.entries(s).filter(([key])=>!key.startsWith('_')));
    return {version:1,symbols:symbols.map(clean).sort((a,b)=>a.file.localeCompare(b.file)||a.line-b.line||a.column-b.column),edges,unresolved,unresolved_counts:unknownCounts,omitted_unresolved:omitted,coverage:['Rust lexical functions/methods, direct scoped paths, explicit use aliases, inherent Self/self calls, and receivers with simple explicit types.','JS/TS functions, arrows, callbacks, generic class methods, local bindings, literal tsconfig paths, and unambiguous named/star reexports to exported functions or static methods.','Edges are static source evidence, not proof a call executes. Trait dispatch, Rust reexports, inferred receiver types, function-pointer invocation, template expressions and macro expansion are not resolved. HTTP requests, dependency injection and database operations are not ordinary call edges. Unresolved sites never add impact edges.']};
  }
  function validate(g,files){
    const fail=()=>{throw new Error('The function graph is invalid. Generate a fresh Repomap report.');};
    if(g.version!==1||!Array.isArray(g.symbols)||g.symbols.length>30000||!Array.isArray(g.edges)||g.edges.length>200000||!Array.isArray(g.unresolved)||g.unresolved.length>100000||!Array.isArray(g.coverage)||g.coverage.some(s=>typeof s!=='string'))fail();
    const ids=new Set();for(const s of g.symbols){if(!s||typeof s.id!=='string'||ids.has(s.id)||!files.has(s.file)||typeof s.name!=='string'||typeof s.qualified_name!=='string'||typeof s.signature!=='string'||!['function','method','callback','module'].includes(s.kind)||!Number.isInteger(s.line)||s.line<1||!Number.isInteger(s.end_line)||s.end_line<s.line)fail();ids.add(s.id);}
    for(const e of g.edges)if(!e||!ids.has(e.source)||!ids.has(e.target)||!['call','reference'].includes(e.kind)||!Number.isInteger(e.line)||e.line<1||typeof e.expression!=='string'||typeof e.resolution!=='string')fail();
    for(const e of g.unresolved)if(!e||!ids.has(e.source)||!Number.isInteger(e.line)||e.line<1||typeof e.name!=='string'||typeof e.expression!=='string'||typeof e.reason!=='string')fail();
    if(!g.unresolved_counts||Object.entries(g.unresolved_counts).some(([id,n])=>!ids.has(id)||!Number.isSafeInteger(n)||n<0)||!Number.isSafeInteger(g.omitted_unresolved)||g.omitted_unresolved<0)fail();return g;
  }
  return {parse,build,validate};
});
