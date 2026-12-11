/* Shared, dependency-free static resolvers. Source is data: never evaluated. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RepomapScan = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const LANGUAGES = {py:'Python',pyi:'Python',js:'JavaScript',mjs:'JavaScript',cjs:'JavaScript',jsx:'JavaScript',ts:'TypeScript',tsx:'TypeScript',mts:'TypeScript',cts:'TypeScript',rs:'Rust',hlsl:'HLSL',hlsli:'HLSL',c:'C',h:'C/C++ header',cpp:'C++',cc:'C++',hpp:'C++ header',html:'HTML',htm:'HTML',css:'CSS',scss:'Stylesheet',md:'Markdown',rst:'Documentation',json:'JSON',toml:'TOML',yaml:'YAML',yml:'YAML',sh:'Shell',go:'Go',java:'Java',rb:'Ruby',svg:'SVG',txt:'Text',ini:'INI',cfg:'Configuration'};
  const NATIVE = new Set(['rs','hlsl','hlsli','c','h','cpp','cc','hpp']);
  const KINDS = ['imports','dynamic_import','reexports','loads','styles','links','module','includes','manifest'];
  const SKIP = new Set(['.git','.hg','node_modules','__pycache__','.venv','venv','.next','.nuxt','vendor','coverage','.tox','.mypy_cache','.pytest_cache','dist','build','target']);
  const ext = path => path.includes('.') ? path.split('.').at(-1).toLowerCase() : '';
  const basename = path => path.split('/').at(-1);
  const dirname = path => path.includes('/') ? path.slice(0,path.lastIndexOf('/')) : '';
  function normalize(path) {
    if (path.includes('\\') || path.startsWith('/') || /^[a-z]+:/i.test(path)) return null;
    const parts=[];
    for (const part of path.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') {if (!parts.length) return null; parts.pop();} else parts.push(part);
    }
    return parts.join('/');
  }
  const join = (...parts) => normalize(parts.filter(Boolean).join('/'));
  const lineAt = (text,index) => text.slice(0,index).split('\n').length;
  const blank = text => text.replace(/[^\n]/g,' ');
  function role(path) {
    if (path.split('/').some(p=>['tests','test','__tests__','spec','specs'].includes(p)) || /(^test_|[._](tests?|spec)\.)/.test(basename(path))) return 'test';
    if (['md','rst','txt'].includes(ext(path)) || /^(readme|license|changelog)/i.test(basename(path))) return 'docs';
    if (['json','toml','yaml','yml','ini','cfg'].includes(ext(path)) || /^(\.env|Dockerfile|Makefile|\.git)/.test(basename(path))) return 'config';
    if (['css','scss','svg'].includes(ext(path))) return 'asset';
    return 'source';
  }
  function eligible(path) {
    return !!normalize(path) && !path.split('/').some(p=>SKIP.has(p)||p.endsWith('.egg-info')) && !/\.(pem|key|p12)$/i.test(path) && !/^\.env(?:\.|$)/.test(basename(path)) && (Object.hasOwn(LANGUAGES,ext(path)) || ['LICENSE','Makefile','Dockerfile','.gitignore'].includes(basename(path)));
  }
  function lex(text, rust=false) {
    const tokens=[];let i=0,line=1;
    const add=(kind,value,start,startLine)=>tokens.push({kind,value,start,end:i,line:startLine});
    while(i<text.length) {
      const c=text[i], start=i, startLine=line;
      if(/\s/.test(c)){if(c==='\n')line++;i++;continue;}
      if(text.startsWith('//',i)){const end=text.indexOf('\n',i);i=end<0?text.length:end;continue;}
      if(text.startsWith('/*',i)){
        let depth=1;i+=2;while(i<text.length&&depth){if(rust&&text.startsWith('/*',i)){depth++;i+=2;}else if(text.startsWith('*/',i)){depth--;i+=2;}else {if(text[i]==='\n')line++;i++;}}continue;
      }
      if(rust) {
        const raw=/^(?:b|c)?r(#{0,64})"/.exec(text.slice(i,i+70));
        if(raw){const end=text.indexOf('"'+raw[1],i+raw[0].length);i=end<0?text.length:end+raw[1].length+1;line+=text.slice(start,i).split('\n').length-1;add('string','',start,startLine);continue;}
      }
      const charLiteral=rust&&c==="'"?/^'(?:\\(?:u\{[0-9a-fA-F]+\}|x[0-9a-fA-F]{2}|.)|[^'\\\n])'/.exec(text.slice(i,i+20)):null;
      if(charLiteral){i+=charLiteral[0].length;add('string','',start,startLine);continue;}
      if(c==='"'||(!rust&&(c==="'"||c==='`'))) {
        const delimiter=c;i++;
        while(i<text.length){if(text[i]==='\\'){i+=2;continue;}if(text[i]===delimiter){i++;break;}i++;}
        const segment=text.slice(start,i);line+=segment.split('\n').length-1;
        add(c==='`'?'template':'string',segment.slice(1,-1),start,startLine);continue;
      }
      if(!rust&&c==='/'&&(!tokens.length||['=','(',':',',','return','!','['].includes(tokens.at(-1).value))){
        let end=i+1,escaped=false,inClass=false;
        while(end<text.length&&text[end]!=='\n'){const x=text[end];if(!escaped){if(x==='[')inClass=true;if(x===']')inClass=false;if(x==='/'&&!inClass)break;}escaped=x==='\\'&&!escaped;end++;}
        if(text[end]==='/'){i=end+1;while(/[a-z]/i.test(text[i]||'')&&i<text.length)i++;add('regex','',start,startLine);continue;}
      }
      if(/[A-Za-z_$]/.test(c)){i++;while(i<text.length&&/[\w$]/.test(text[i]))i++;add('word',text.slice(start,i),start,startLine);continue;}
      if(text.startsWith('::',i)){i+=2;add('punct','::',start,startLine);continue;}
      i++;add('punct',c,start,startLine);
    }
    return tokens;
  }
  function cargoInfo(path,text) {
    let section='', lib={}, pkg={}, deps=[], bins=[], bin=null, entryLine=1;
    const lines=text.split('\n');
    for(let i=0;i<lines.length;i++) {
      let line=lines[i].trim();if(!line||line.startsWith('#'))continue;
      const header=/^\[([^\]]+)\]$/.exec(line), binary=/^\[\[bin\]\]$/.exec(line);
      if(binary){section='bin';bin={};bins.push(bin);continue;}
      if(header){section=header[1];continue;}
      const pair=/^([\w.-]+)\s*=\s*(.*)$/.exec(line);if(!pair)continue;
      let [,key,value]=pair;const lineno=i+1;
      if(value.startsWith('{'))while(!value.includes('}')&&i+1<lines.length)value+=' '+lines[++i].trim();
      const string=/^["']([^"']+)["']/.exec(value)?.[1];
      if(section==='package'&&string!==undefined){pkg[key]=string;if(key==='name')entryLine=lineno;}
      if(section==='lib'&&string!==undefined)lib[key]=string;
      if(section==='bin'&&bin&&string!==undefined)bin[key]=string;
      if(/(?:^|\.)(?:dev-|build-)?dependencies$/.test(section)){
        const inherited=key.endsWith('.workspace');const name=inherited?key.slice(0,-10):key;
        deps.push({name,section,line:lineno,path:/\bpath\s*=\s*["']([^"']+)["']/.exec(value)?.[1],workspace:inherited&&value.startsWith('true')||/\bworkspace\s*=\s*true/.test(value),package:/\bpackage\s*=\s*["']([^"']+)["']/.exec(value)?.[1]});
      }
    }
    return {path,dir:dirname(path),pkg,lib,bins,deps,entryLine};
  }
  function rustInfo(text) {
    const tokens=lex(text,true), modules=[], references=[], symbols=[], inlineAt=new Map(), stack=[];
    let scope=[],pendingPath=null;
    for(let i=0;i<tokens.length;i++) {
      const t=tokens[i],v=t.value,next=tokens[i+1];
      if(v==='#'&&next?.value==='['&&tokens[i+2]?.value==='path'&&tokens[i+3]?.value==='='&&tokens[i+4]?.kind==='string')pendingPath=tokens[i+4].value;
      if(v==='mod'&&next?.kind==='word'&&[';','{'].includes(tokens[i+2]?.value)){
        const item={name:next.value,line:t.line,scope:[...scope],path:pendingPath,inline:tokens[i+2].value==='{'};modules.push(item);pendingPath=null;
        if(item.inline)inlineAt.set(i+2,item.name);
      }
      if(['fn','struct','enum','trait','type','const','static'].includes(v)&&next?.kind==='word'){
        symbols.push({name:next.value,kind:v,line:t.line});pendingPath=null;
      }
      if(v==='{'){const name=inlineAt.get(i)||null;stack.push(name);if(name)scope.push(name);}
      if(v==='}'){const name=stack.pop();if(name)scope.pop();}
      // Record qualified paths outside comments/strings, including paths in use trees.
      if(t.kind==='word'&&next?.value==='::'&&tokens[i-1]?.value!=='::') {
        const parts=[v];let j=i+1;
        while(tokens[j]?.value==='::'&&tokens[j+1]?.kind==='word'){parts.push(tokens[j+1].value);j+=2;}
        references.push({parts,line:t.line,scope:[...scope]});
      }
    }
    return {modules,references,symbols};
  }
  function nativeRelations(files, includeContexts=false) {
    const texts=new Map(files.map(f=>[f.path,f.text])), edges=[], unresolved=[], external=[], notices=[], symbols={}, entries=[];
    const manifests=files.filter(f=>basename(f.path)==='Cargo.toml').map(f=>cargoInfo(f.path,f.text));
    const packages=manifests.filter(m=>m.pkg.name), packagesByDir=new Map(packages.map(p=>[p.dir,p]));
    const rust=new Map(files.filter(f=>ext(f.path)==='rs').map(f=>[f.path,rustInfo(f.text)]));
    const contexts=new Map(), moduleFiles=new Map(), queue=[];
    const add=(source,target,kind,line,specifier,method)=>{if(source!==target)edges.push({source,target,kind,line,specifier,method,bindings:[]});};
    const missing=(source,kind,line,specifier,reason,candidates=[])=>unresolved.push({source,kind,line,specifier,method:'rust-lexical',bindings:[],reason,candidates});
    const register=(file,root,modulePath,pkg)=>{
      const key=root+'::'+modulePath.join('::');
      if(!moduleFiles.has(key))moduleFiles.set(key,new Set());moduleFiles.get(key).add(file);
      if(!contexts.has(file))contexts.set(file,[]);
      const id=root+'::'+modulePath.join('::');
      if(!contexts.get(file).some(c=>c.id===id)){contexts.get(file).push({id,root,modulePath,pkg});queue.push({file,root,modulePath,pkg});}
    };
    for(const p of packages){
      p.libRoot=join(p.dir,p.lib.path||'src/lib.rs');if(!texts.has(p.libRoot))p.libRoot=null;
      const main=join(p.dir,'src/main.rs'),build=join(p.dir,'build.rs');
      const roots=[p.libRoot,texts.has(main)?main:null,texts.has(build)?build:null,...p.bins.map(b=>join(p.dir,b.path||'')).filter(p=>texts.has(p))].filter(Boolean);
      p.aliases=new Map();
      for(const file of new Set(roots)){register(file,file,[],p);add(p.path,file,'manifest',p.entryLine,file,'cargo-entry');if(file!==build)entries.push({file,reasons:[file===p.libRoot?'Rust library root':'Rust binary entry'],rank:(file===p.libRoot?45:110)});}
    }
    for(const p of packages) {
      for(const dep of p.deps.filter(d=>d.section!=='workspace.dependencies')){
        let actual=dep,base=p.dir;
        if(dep.workspace){const parent=manifests.filter(m=>(!m.dir||p.dir===m.dir||p.dir.startsWith(m.dir+'/'))&&m.deps.some(d=>d.section==='workspace.dependencies'&&d.name===dep.name)).sort((a,b)=>b.dir.length-a.dir.length)[0];
          if(parent){actual=parent.deps.find(d=>d.section==='workspace.dependencies'&&d.name===dep.name);base=parent.dir;}}
        if(actual.path){const dir=join(base,actual.path),target=packagesByDir.get(dir);if(target?.libRoot){p.aliases.set(dep.name.replaceAll('-','_'),target);add(p.path,target.path,'manifest',dep.line,dep.name,'cargo-path-dependency');}
          else missing(p.path,'manifest',dep.line,dep.name,'unresolved-path-dependency');}
      }
    }
    // Integration tests and standalone binaries are independent crate roots.
    for(const [file] of rust)if(!contexts.has(file)&&(/(?:^|\/)tests\/[^/]+\.rs$/.test(file)||/(?:^|\/)src\/bin\/[^/]+\.rs$/.test(file))){
      const pkg=packages.filter(p=>!p.dir||file.startsWith(p.dir+'/')).sort((a,b)=>b.dir.length-a.dir.length)[0];if(pkg)register(file,file,[],pkg);
    }
    for(let qi=0;qi<queue.length&&qi<12000;qi++){
      const ctx=queue[qi],info=rust.get(ctx.file);if(!info)continue;
      for(const mod of info.modules){
        const logical=[...ctx.modulePath,...mod.scope,mod.name];
        if(mod.inline){const key=ctx.root+'::'+logical.join('::');if(!moduleFiles.has(key))moduleFiles.set(key,new Set());moduleFiles.get(key).add(ctx.file);continue;}
        const parent=dirname(ctx.file),stem=basename(ctx.file).replace(/\.rs$/,'');
        const directory=(ctx.file===ctx.root||['lib','main','mod'].includes(stem))?parent:join(parent,stem);
        const base=join(directory,...mod.scope,mod.name);
        const candidates=(mod.path?[join(parent,...mod.scope,mod.path)]:[base+'.rs',join(base,'mod.rs')]).filter(p=>p&&texts.has(p));
        if(candidates.length===1){add(ctx.file,candidates[0],'module',mod.line,mod.name,'rust-module');if(logical.length<40)register(candidates[0],ctx.root,logical,ctx.pkg);}
        else missing(ctx.file,'module',mod.line,mod.path||mod.name,candidates.length?'ambiguous-module':'unresolved-module',candidates);
      }
    }
    if(queue.length>=12000)notices.push({file:'Cargo.toml',line:1,message:'Rust module context limit reached; some relationships are omitted.'});
    for(const [file,info] of rust){
      symbols[file]=info.symbols;
      const fileContexts=contexts.get(file)||[];
      if(!fileContexts.length){notices.push({file,line:1,message:'Rust file is outside a resolved Cargo module tree; declarations are inventoried without inferred crate imports.'});continue;}
      for(const ctx of fileContexts)for(const ref of info.references){
        const [first,...rest]=ref.parts;let root=ctx.root,parts,dep=null;
        if(first==='crate')parts=rest;
        else if(first==='self')parts=[...ctx.modulePath,...ref.scope,...rest];
        else if(first==='super'){
          parts=[...ctx.modulePath,...ref.scope];let index=0;
          while(ref.parts[index]==='super'){if(!parts.length){parts=null;break;}parts.pop();index++;}
          if(parts)parts.push(...ref.parts.slice(index));
        }else{
          dep=ctx.pkg.aliases.get(first);
          const ownName=(ctx.pkg.lib.name||ctx.pkg.pkg.name).replaceAll('-','_');
          if(!dep&&first===ownName&&ctx.pkg.libRoot)dep=ctx.pkg;
          if(dep){root=dep.libRoot;parts=rest;}else continue;
        }
        if(!parts){missing(file,'imports',ref.line,ref.parts.join('::'),'outside-crate-root');continue;}
        // Longest known module prefix: remaining names may be items/reexports.
        let targets=null;
        for(let size=parts.length;size>=0;size--){const found=moduleFiles.get(root+'::'+parts.slice(0,size).join('::'));if(found){targets=[...found];break;}}
        if(targets?.length===1)add(file,targets[0],'imports',ref.line,ref.parts.join('::'),'rust-module-prefix');
        else missing(file,'imports',ref.line,ref.parts.join('::'),targets?'ambiguous-module':'unresolved-module',targets||[]);
      }
    }
    for(const f of files.filter(f=>NATIVE.has(ext(f.path))&&ext(f.path)!=='rs')){
      // Token positions prevent includes inside comments and strings from becoming edges.
      const tokens=lex(f.text);for(let i=0;i<tokens.length-2;i++){
        const t=tokens[i];if(t.value!=='#'||tokens[i+1].value!=='include')continue;
        const spec=tokens[i+2];if(spec.kind==='string'){
          const target=join(dirname(f.path),spec.value);
          if(target&&texts.has(target))add(f.path,target,'includes',t.line,spec.value,'quoted-include');
          else unresolved.push({source:f.path,kind:'includes',line:t.line,specifier:spec.value,method:'quoted-include',bindings:[],reason:'unresolved-local-include',candidates:[]});
        }
      }
    }
    return {edges,unresolved,external_imports:external,notices,symbols,entry_points:entries,...(includeContexts?{module_contexts:[...contexts].flatMap(([file,items])=>items.map(c=>({file,root:c.root,module_path:c.modulePath,aliases:[...c.pkg.aliases].map(([name,p])=>[name,p.libRoot]),own_name:(c.pkg.lib.name||c.pkg.pkg.name).replaceAll('-','_'),lib_root:c.pkg.libRoot})))}:{})};
  }
  function jsonConfig(text) {
    // Remove comments/trailing commas by token position, keeping string contents intact.
    const tokens=lex(text),pieces=[];
    for(let i=0;i<tokens.length;i++){
      if(tokens[i].value===','&&['}',']'].includes(tokens[i+1]?.value))continue;
      pieces.push(text.slice(tokens[i].start,tokens[i].end));
    }
    return JSON.parse(pieces.join(''));
  }
  function jsResolver(files) {
    const texts=new Map(files.map(f=>[f.path,f.text])),configs=[],notices=[];
    const candidates=base=>base===null?[]:texts.has(base)?[base]:[...['.js','.ts','.tsx','.jsx','.mjs','.cjs','.mts','.cts','/index.js','/index.ts','/index.tsx'].map(s=>base+s),...(base.endsWith('.js')?[base.slice(0,-3)+'.ts',base.slice(0,-3)+'.tsx']:[])].filter(p=>texts.has(p));
    for(const f of files.filter(f=>['tsconfig.json','jsconfig.json'].includes(basename(f.path)))){
      try{
        const c=jsonConfig(f.text),options=c.compilerOptions||{},dir=dirname(f.path),base=typeof options.baseUrl==='string'?join(dir,options.baseUrl):dir;
        const paths=Object.entries(options.paths||{}).filter(([key,values])=>key.split('*').length<=2&&Array.isArray(values)&&values.every(v=>typeof v==='string'&&v.split('*').length<=2));
        configs.push({file:f.path,dir,base,paths,extended:!!c.extends});
        if(c.extends)notices.push({file:f.path,line:1,message:'Inherited tsconfig/jsconfig options are not expanded; aliases in this scope remain unresolved.'});
      }catch{configs.push({file:f.path,dir:dirname(f.path),base:null,paths:[]});notices.push({file:f.path,line:1,message:'TypeScript/JavaScript path config could not be parsed; aliases in this scope cannot be resolved.'});}
    }
    configs.sort((a,b)=>b.dir.length-a.dir.length||a.file.localeCompare(b.file));
    function resolve(source,spec){
      if(spec.startsWith('.')||spec.startsWith('/'))return {local:true,targets:candidates(spec.startsWith('/')?normalize(spec.slice(1)):join(dirname(source),spec)),method:'js-lexical'};
      const config=configs.find(c=>!c.dir||source.startsWith(c.dir+'/'));
      if(!config)return {local:false,targets:[]};
      const matches=config.paths.flatMap(([pattern,paths])=>{const [prefix,suffix='']=pattern.split('*'),wild=pattern.includes('*');return (!wild&&spec===pattern)||(wild&&spec.startsWith(prefix)&&spec.endsWith(suffix)&&spec.length>=prefix.length+suffix.length)?[{pattern,paths,capture:wild?spec.slice(prefix.length,spec.length-suffix.length):'',rank:wild?prefix.length:100000}]:[];}).sort((a,b)=>b.rank-a.rank);
      if(!matches.length)return {local:false,targets:[]};
      if(config.extended)return {local:true,targets:[],method:'tsconfig-path',config:config.file,reason:'unsupported-config-inheritance'};
      const match=matches[0];
      for(const path of match.paths){const base=config.base===null?null:join(config.base,path.replace('*',match.capture)),found=candidates(base);if(found.length)return {local:true,targets:[...new Set(found)],method:'tsconfig-path',config:config.file};}
      return {local:true,targets:[],method:'tsconfig-path',config:config.file};
    }
    return {resolve,notices};
  }
  function jsReferences(text) {
    const t=lex(text),refs=[],symbols=[];
    for(let i=0;i<t.length;i++){
      const v=t[i];if(v.kind!=='word'||t[i-1]?.value==='.')continue;
      if(v.value==='export'){let j=i+1;while(['default','async','declare','abstract'].includes(t[j]?.value))j++;if(['function','class','const','let','var','interface','type','enum'].includes(t[j]?.value)&&t[j+1]?.kind==='word')symbols.push({name:t[j+1].value,kind:t[j].value,line:v.line});}
      if(!['import','export','require'].includes(v.value))continue;
      let spec=null,kind=v.value==='export'?'reexports':'imports';
      if(t[i+1]?.value==='('&&t[i+2]?.kind==='string'&&t[i+3]?.value===')'){spec=t[i+2].value;if(v.value==='import')kind='dynamic_import';}
      else if(v.value==='import'&&t[i+1]?.kind==='string')spec=t[i+1].value;
      else if(v.value!=='require'&&t[i+1]?.value!=='.'&&t[i+1]?.value!=='('){for(let j=i+1;j<Math.min(t.length,i+180);j++){if([';','function','const','let','class'].includes(t[j].value))break;if(t[j].value==='from'&&t[j+1]?.kind==='string'){spec=t[j+1].value;break;}}}
      if(spec!==null){
        let end=i+1;while(end<t.length&&!(t[end].kind==='string'&&t[end].value===spec))end++;
        const clause=t.slice(i+1,end).map(x=>x.value),bindings=[],typeOnly=clause[0]==='type';
        if(clause.includes('{')&&clause.includes('}')){
          const groups=[[]];for(const word of clause.slice(clause.indexOf('{')+1,clause.indexOf('}'))){if(word===',')groups.push([]);else groups.at(-1).push(word);}
          for(let words of groups){const typed=words[0]==='type'&&words[1]!=='as';if(typed)words=words.slice(1);if(words.length)bindings.push({name:words[0],local:words.includes('as')?words[words.indexOf('as')+1]:words[0],...(typeOnly||typed?{type_only:true}:{})});}
        }
        if(v.value==='import'&&clause.length&&!['{','*','type','('].includes(clause[0]))bindings.push({name:'default',local:clause[0]});
        if(clause.includes('*'))bindings.push({name:'*',local:clause.includes('as')?clause[clause.indexOf('as')+1]:'*',...(typeOnly?{type_only:true}:{})});
        refs.push({specifier:spec,kind,line:v.line,bindings,method:'js-lexical',_start:i,_end:end});
      }
    }
    return {refs,symbols};
  }
  function jsRelations(files) {
    const resolver=jsResolver(files),edges=[],unresolved=[],external_imports=[],symbols={};
    for(const f of files.filter(f=>['js','mjs','cjs','jsx','ts','tsx','mts','cts'].includes(ext(f.path)))){
      const parsed=jsReferences(f.text);symbols[f.path]=parsed.symbols;
      for(const {_start,_end,...ref} of parsed.refs){const resolved=resolver.resolve(f.path,ref.specifier),row={source:f.path,...ref,method:resolved.method||ref.method,...(resolved.config?{config:resolved.config}:{})};
        if(!resolved.local)external_imports.push(row);
        else if(resolved.targets.length===1){if(resolved.targets[0]!==f.path)edges.push({...row,target:resolved.targets[0]});}
        else unresolved.push({...row,reason:resolved.reason||(resolved.targets.length?'ambiguous-local':'unresolved-local'),candidates:resolved.targets});
      }
    }
    return {edges,unresolved,external_imports,notices:resolver.notices,symbols};
  }
  function buildAtlas(files, repository, excluded={}) {
    const nodes=files.map(f=>({id:f.path,path:f.path,name:basename(f.path),directory:dirname(f.path)||'.',language:LANGUAGES[ext(f.path)]||'Text',role:role(f.path),lines:f.text.split('\n').length-(f.text.endsWith('\n')?1:0),bytes:f.bytes??new TextEncoder().encode(f.text).length,sha256:'',git_blob_sha:f.sha||'',symbols:[],url:`${repository.url}/blob/${repository.revision}/${f.path.split('/').map(encodeURIComponent).join('/')}`})).sort((a,b)=>a.id.localeCompare(b.id));
    const byId=new Map(nodes.map(n=>[n.id,n])),native=nativeRelations(files,true),javascript=jsRelations(files);
    const edges=[...native.edges,...javascript.edges],unresolved=[...native.unresolved,...javascript.unresolved],external=[...native.external_imports,...javascript.external_imports],notices=[...native.notices,...javascript.notices];
    function resolve(source,ref){
      if(/^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(ref.specifier))return;
      if(/\{\{|\{%|<%/.test(ref.specifier)){unresolved.push({source,...ref,reason:'dynamic-template',candidates:[]});return;}
      let spec=ref.specifier.split(/[?#]/)[0];try{spec=decodeURIComponent(spec);}catch{}
      const base=spec.startsWith('/')?normalize(spec.slice(1)):join(dirname(source),spec);
      const candidates=base===null?[]:byId.has(base)?[base]:['.js','.ts','.tsx','.jsx','.mjs','.cjs','.mts','.cts','/index.js','/index.ts','/index.tsx','/index.html',...(base.endsWith('.js')?[]:[])].map(s=>base+s).concat(base.endsWith('.js')?[base.slice(0,-3)+'.ts',base.slice(0,-3)+'.tsx']:[]).filter(p=>byId.has(p));
      if(candidates.length===1){if(source!==candidates[0])edges.push({source,target:candidates[0],...ref});}
      else unresolved.push({source,...ref,reason:candidates.length?'ambiguous-local':'unresolved-local',candidates});
    }
    for(const f of files){
      const n=byId.get(f.path),extension=ext(f.path);n.symbols=native.symbols[f.path]||[];
      if(['js','mjs','cjs','jsx','ts','tsx','mts','cts'].includes(extension)){
        n.symbols=javascript.symbols[f.path]||[];
      }else if(['html','htm'].includes(extension)){
        const masked=f.text.replace(/<!--[\s\S]*?-->/g,blank).replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>)/gi,(_,open,body,close)=>open+blank(body)+close);
        const tags=/<(script|link|a)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;let m;
        while((m=tags.exec(masked))){const attrs={};for(const a of m[2].matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))attrs[a[1].toLowerCase()]=a[2]??a[3];const tag=m[1].toLowerCase(),spec=tag==='script'?attrs.src:attrs.href;if(spec)resolve(f.path,{specifier:spec,line:lineAt(masked,m.index),kind:tag==='a'?'links':attrs.rel==='stylesheet'?'styles':'loads',method:'html-lexical',bindings:[]});}
      }else if(extension==='css'){
        const masked=f.text.replace(/\/\*[\s\S]*?\*\//g,blank);for(const m of masked.matchAll(/@import\s+(?:url\(\s*)?["']([^"']+)["']/g))resolve(f.path,{specifier:m[1],line:lineAt(masked,m.index),kind:'styles',method:'css-pattern',bindings:[]});
      }else if(extension==='md'){
        const masked=f.text.replace(/```[\s\S]*?```/g,blank);for(const m of masked.matchAll(/(?<!!)\[[^\]\n]+\]\(([^\s)]+)\)/g))resolve(f.path,{specifier:m[1],line:lineAt(masked,m.index),kind:'links',method:'markdown-pattern',bindings:[]});
      }
    }
    const unique=new Map();for(const e of edges){const id=JSON.stringify([e.source,e.target,e.kind,e.line]);if(!unique.has(id))unique.set(id,{...e,id});}
    const resultEdges=[...unique.values()].sort((a,b)=>a.source.localeCompare(b.source)||a.line-b.line||a.target.localeCompare(b.target));
    const incoming=new Map(),outgoing=new Map();for(const n of nodes){incoming.set(n.id,new Set());outgoing.set(n.id,new Set());}
    for(const e of resultEdges)if(e.kind!=='links'){outgoing.get(e.source)?.add(e.target);incoming.get(e.target)?.add(e.source);}
    for(const n of nodes){n.incoming=incoming.get(n.id).size;n.outgoing=outgoing.get(n.id).size;}
    const entries=[...native.entry_points];for(const n of nodes)if(n.role==='source'&&['index.html','main.py','cli.py','app.js','app.py','index.js','index.ts','__init__.py'].includes(n.name))entries.push({file:n.id,reasons:['Conventional entry filename'],rank:(n.name==='index.html'?70:20)+Math.min(n.outgoing,20)});
    entries.sort((a,b)=>b.rank-a.rank||a.file.localeCompare(b.file));
    if(!entries.length&&nodes.some(n=>n.role==='source'))entries.push({file:nodes.filter(n=>n.role==='source').sort((a,b)=>(b.incoming+b.outgoing)-(a.incoming+a.outgoing))[0].id,reasons:['Most connected source file; suggested start, not confirmed runtime entry'],rank:0});
    const reading=[],readme=nodes.find(n=>/^readme/i.test(n.name)&&n.directory==='.');if(readme)reading.push({file:readme.id,reason:'Read the project’s own explanation first.'});
    if(byId.has('Cargo.toml'))reading.push({file:'Cargo.toml',reason:'Inspect the Cargo workspace and local package dependencies.'});
    if(entries.length){const start=entries[0].file;reading.push({file:start,reason:entries[0].reasons[0]+'.'});const seen=new Set([start]),q=[start];for(let i=0;i<q.length&&seen.size<4;i++)for(const child of [...outgoing.get(q[i])].filter(p=>byId.get(p)?.role==='source').sort((a,b)=>Number(!/\/(run|main|app)\./.test(a))-Number(!/\/(run|main|app)\./.test(b))||byId.get(b).incoming-byId.get(a).incoming||a.localeCompare(b))){if(seen.has(child)||seen.size>=4)continue;seen.add(child);q.push(child);reading.push({file:child,reason:`Direct dependency of ${q[i]}; inspect the source evidence.`});}const test=nodes.find(n=>n.role==='test'&&[...outgoing.get(n.id)].some(p=>seen.has(p)));if(test)reading.push({file:test.id,reason:'A test file referencing this area; a navigation clue, not measured coverage.'});}
    const python=nodes.filter(n=>n.language==='Python').length;if(python)notices.push({file:'',line:1,message:`${python} Python files inventoried. Browser scans do not parse Python imports; use the Python CLI for AST-backed Python relationships.`});
    const callGraph=(typeof module==='object'&&module.exports?require('./call-graph.js'):globalThis.RepomapCalls).build(files,native);
    const diagnosticCore=typeof module==='object'&&module.exports?require('./diagnostic-core.js'):globalThis.RepomapDiagnostics;
    return {diagnostics:diagnosticCore.browserReport(files,callGraph),call_graph:callGraph,schema:'repomap.atlas.v1',generated_at:new Date().toISOString(),repository:{...repository,dirty:false,source_links:true,subdir:repository.subdir||'',scan_mode:'browser-public'},nodes,edges:resultEdges,entry_points:entries.slice(0,12),reading_path:reading,unresolved,external_imports:external,notices,excluded,stats:{files:nodes.length,relationships:resultEdges.length,source_files:nodes.filter(n=>n.role==='source').length,test_files:nodes.filter(n=>n.role==='test').length,unresolved:unresolved.length},limits:{max_files:800,max_bytes:512000,max_total_bytes:32000000,python:'Browser scans inventory Python files without resolving their imports. Use the Python CLI for Python AST analysis.',javascript:'Lexical JS/TS static imports, literal dynamic imports, require, reexports, and literal paths in the nearest tsconfig/jsconfig. Config inheritance, package exports, computed imports, and runtime behavior are not resolved.',native:'Rust Cargo local path dependencies, standard module declarations, explicit path attributes, and qualified module prefixes; quoted C/C++/HLSL includes. Conditional code is included; macros, cfg evaluation, reexport origins, and compiler include paths are not resolved. Cargo parsing covers common inline dependency declarations, not every TOML/Cargo form.',other:'HTML, CSS, and Markdown references use lexical patterns. Other languages are inventoried without inferred relationships.',impact:'Reverse reachability across static references; not runtime behavior or measured coverage.'}};
  }
  return {LANGUAGES,NATIVE,KINDS,SKIP,ext,basename,dirname,normalize,join,role,eligible,lex,cargoInfo,rustInfo,nativeRelations,jsReferences,jsResolver,jsRelations,buildAtlas};
});
if(typeof module==='object'&&require.main===module){
  let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',part=>input+=part);process.stdin.on('end',()=>{try{const inputData=JSON.parse(input),native=module.exports.nativeRelations(inputData.files,!!inputData.calls);if(inputData.calls){native.call_graph=require('./call-graph.js').build(inputData.files,native);native.javascript=module.exports.jsRelations(inputData.files);native.diagnostics=require('./diagnostic-core.js').analyzeJS(inputData.files,native.call_graph);}delete native.module_contexts;process.stdout.write(JSON.stringify(native));}catch(error){process.stderr.write(error.message);process.exitCode=1;}});
}
