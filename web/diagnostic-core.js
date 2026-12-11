/* Typed source evidence shared by browser reports and the CLI. No target evaluation. */
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./scan-core.js'):root.RepomapScan);if(typeof module==='object'&&module.exports)module.exports=api;else root.RepomapDiagnostics=api;})(typeof globalThis!=='undefined'?globalThis:this,function(core){
 'use strict';
 const kinds=['requests','http','handles','injects','reads','writes','field_read','field_write','contains','tests'];
 const labels={call:'calls',reference:'references',requests:'sends request',http:'HTTP contract',handles:'handled by',injects:'injected dependency',reads:'reads model',writes:'stages write',field_read:'reads field',field_write:'assigns field',contains:'declares field',tests:'test request'};
 const methods=new Set(['get','post','put','patch','delete','head','options','trace']);
 function analyzeJS(files,callGraph){
  const nodes=[],edges=[],requests=[],findings=[],resolver=core.jsResolver(files),texts=new Map(files.map(f=>[f.path,f.text]));
  for(const f of files.filter(f=>['js','jsx','ts','tsx','mjs','cjs','mts','cts'].includes(core.ext(f.path)))){
   const t=core.lex(f.text),pair=new Map(),stack=[],refs=core.jsReferences(f.text).refs;
   for(let i=0;i<t.length;i++){if(['(','{','['].includes(t[i].value))stack.push(i);else if([')',']','}'].includes(t[i].value)){const open=stack.pop();if(open!==undefined){pair.set(open,i);pair.set(i,open);}}}
   const v=i=>t[i]?.value;
   const axios=new Set(refs.filter(r=>r.specifier==='axios').flatMap(r=>r.bindings.filter(b=>!b.type_only).map(b=>b.local)));
   const generatedClients=new Set(refs.filter(r=>resolver.resolve(f.path,r.specifier).targets.some(p=>/export\s+const\s+client\s*=\s*createClient\s*\(/.test(texts.get(p)||''))).flatMap(r=>r.bindings.filter(b=>b.name==='client'&&!b.type_only).map(b=>b.local)));
   const owners=callGraph.symbols.filter(s=>s.file===f.path&&s.kind!=='module');
   const ignored=new Set();for(const ref of refs)for(let i=ref._start;i<=ref._end;i++)ignored.add(i);
   function literal(i){
    if(![',',')','}',']'].includes(v(i+1)))return null;
    if(t[i]?.kind==='string')return t[i].value;
    if(t[i]?.kind==='template'){
     const value=t[i].value;if(!value.startsWith('/'))return null;
     return value.replace(/\$\{[^{}]+\}/g,'{param}');
    }
    return null;
   }
   function properties(open){
    const result={};let spread=false;
    for(let i=open+1;i<(pair.get(open)||open);i++){
     if(v(i)==='.'&&v(i+1)==='.'&&v(i+2)==='.')spread=true;
     if(['{','[','('].includes(v(i))){i=pair.get(i)||i;continue;}
     if(v(i+1)===':')result[v(i)]=i+2;
    }
    return {result,spread};
   }
   for(let i=0;i<t.length;i++){
    if(ignored.has(i)||t[i].kind!=='word')continue;
    let open=i+1;
    if(v(open)==='<'){let depth=1;open++;while(open<t.length&&depth){if(v(open)==='<')depth++;if(v(open)==='>')depth--;open++;}}
    if(v(open)!=='('||!pair.has(open))continue;
    const owner=owners.filter(s=>(s.line<t[i].line||s.line===t[i].line&&s.column<=t[i].start-f.text.lastIndexOf('\n',t[i].start-1))&&s.end_line>=t[i].line).sort((a,b)=>b.line-a.line||b.column-a.column)[0];
    const fetch=v(i)==='fetch'&&v(i-1)!=='.';
    const axiosCall=v(i-1)==='.'&&axios.has(v(i-2))&&methods.has(v(i));
    const receiver=v(i-2)===')'?t.slice(pair.get(i-2),i-1).map(x=>x.value).join(''):v(i-2);
    const sdkReceiver=[...generatedClients].some(client=>receiver===client||receiver?.endsWith('??'+client+')')&&/^\([\w$]+(?:\?)?\.client\?\?[\w$]+\)$/.test(receiver));
    const sdkCall=sdkReceiver&&v(i-1)==='.'&&methods.has(v(i))&&v(open+1)==='{';
    if(!fetch&&!axiosCall&&!sdkCall)continue;
    // A local binding or parameter named fetch is not assumed to be the Web API.
    if(fetch&&(refs.some(r=>r.bindings.some(b=>b.local==='fetch'))||/\b(?:const|let|var|function)\s+fetch\b/.test(f.text)||owner&&/\bfetch\s*[:,)=]/.test(owner.signature)))continue;
    if(axiosCall){const receiver=v(i-2),escaped=receiver.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');if(owner&&new RegExp('\\b'+escaped+'\\s*[:,)=]').test(owner.signature)||new RegExp('\\b(?:const|let|var|function)\\s+'+escaped+'\\b').test(f.text))continue;}
    let method=fetch?'GET':v(i).toUpperCase(),url=null,override=false,resolution=fetch?'web-fetch':axiosCall?'axios-import':'generated-client-pattern';
    if(sdkCall){const p=properties(open+1);url=literal(p.result.url);override=p.spread;}
    else {
     url=literal(open+1);
     let next=open+2;if(v(next)===',')next++;
     if(v(next)==='{'){
      const p=properties(next);override=p.spread;
      if(fetch&&p.result.method!==undefined)method=literal(p.result.method)?.toUpperCase()||'';
     }
    }
    const column=t[i].start-f.text.lastIndexOf('\n',t[i].start-1),id=f.path+'#request:'+t[i].line+':'+column;
    const name=(method||'HTTP')+' '+(url||'<dynamic URL>');
    nodes.push({id,kind:'request',name,qualified_name:name,file:f.path,line:t[i].line,column,end_line:t[i].line,signature:name,language:core.LANGUAGES[core.ext(f.path)],owner:owner?.qualified_name||'',has_body:false,method,url:url||'',confidence:override?'source-default':'static'});
    if(owner)edges.push({source:owner.id,target:id,kind:'requests',file:f.path,line:t[i].line,column,expression:name,resolution,confidence:override?'source-default':'static',evidence:[{file:f.path,line:t[i].line,note:override?'Source request defaults; options or client may override them':'Literal request pattern'}]});
    requests.push({source:id,file:f.path,line:t[i].line,column,method,url:url||'',kind:'http',resolution,confidence:override?'source-default':'static',evidence:[{file:f.path,line:t[i].line,note:override?'Source defaults; request options/base URL can override':'Request path and method'}],dynamic:!url||!method});
   }
  }
  return {version:1,nodes,edges,requests,findings,coverage:['Browser HTTP patterns: global fetch, imported axios methods and generated client URL objects. Python route, dependency and data analysis requires a CLI report.','Matching method/path is source evidence only. Origins, proxies, request overrides and runtime behavior are not established.'],environment:{mode:'browser'}};
 }
 function browserReport(files,calls){
  const report=analyzeJS(files,calls);
  for(const request of report.requests)report.findings.push({id:'http:'+request.source,category:'http-unresolved',severity:'gap',title:'HTTP boundary needs a backend scan',detail:'The request is indexed. Scan the repository with the Python CLI to connect supported FastAPI routes, dependencies and SQLModel operations.',file:request.file,line:request.line,node:request.source,candidates:[]});
  delete report.requests;return report;
 }
 function validate(d,files,calls){
  const fail=()=>{throw new Error('The diagnostic graph is invalid. Generate a fresh Repomap report.');};
  if(!d||d.version!==1||!Array.isArray(d.nodes)||!Array.isArray(d.edges)||!Array.isArray(d.findings)||!Array.isArray(d.coverage)||d.nodes.length>40000||d.edges.length>100000||d.findings.length>30000||d.coverage.some(x=>typeof x!=='string'))fail();
  const ids=new Set((calls?.symbols||[]).map(s=>s.id));
  for(const n of d.nodes){
   if(!n||typeof n.id!=='string'||!n.id||ids.has(n.id)||!['endpoint','model','field','request','provider'].includes(n.kind)||!files.has(n.file)||!Number.isInteger(n.line)||n.line<1||!Number.isInteger(n.column)||n.column<1||!Number.isInteger(n.end_line)||n.end_line<n.line||typeof n.name!=='string'||typeof n.qualified_name!=='string'||typeof n.signature!=='string'||typeof n.language!=='string')fail();
   for(const k of ['method','route','url','handler','model','confidence'])if(n[k]!==undefined&&typeof n[k]!=='string')fail();
   ids.add(n.id);
  }
  for(const e of d.edges){if(!e||!ids.has(e.source)||!ids.has(e.target)||!kinds.includes(e.kind)||!files.has(e.file)||!Number.isInteger(e.line)||e.line<1||typeof e.expression!=='string'||typeof e.resolution!=='string'||!['static','source-default','conditional'].includes(e.confidence)||!Array.isArray(e.evidence)||e.evidence.length>100)fail();for(const p of e.evidence)if(!files.has(p.file)||!Number.isInteger(p.line)||p.line<1||typeof p.note!=='string')fail();}
  for(const f of d.findings)if(!f||typeof f.id!=='string'||typeof f.category!=='string'||!['gap','review','info'].includes(f.severity)||typeof f.title!=='string'||typeof f.detail!=='string'||!files.has(f.file)||!Number.isInteger(f.line)||f.line<1||f.node&&!ids.has(f.node)||!Array.isArray(f.candidates)||f.candidates.some(x=>!ids.has(x)))fail();
  return d;
 }
 function merge(atlas){
  const g=atlas.call_graph||{symbols:[],edges:[],unresolved:[],unresolved_counts:{},coverage:[]},d=atlas.diagnostics;
  return {...g,symbols:[...g.symbols,...d?.nodes||[]],edges:[...g.edges,...d?.edges||[]],coverage:[...g.coverage,...d?.coverage||[]]};
 }
 function reach(graph,id,{reverse=true,references=true,tests=false,fullstack=true}={}){
  const adjacency=new Map();for(const e of graph.edges){if(!references&&e.kind==='reference'||!tests&&e.kind==='tests'||!fullstack&&!['call','reference'].includes(e.kind))continue;const key=reverse?e.target:e.source;if(!adjacency.has(key))adjacency.set(key,[]);adjacency.get(key).push(e);}
  const seen=new Set([id]),queue=[{id,path:[id],edges:[],distance:0}],result=[];
  for(let i=0;i<queue.length;i++)for(const edge of adjacency.get(queue[i].id)||[]){const next=reverse?edge.source:edge.target;if(seen.has(next))continue;seen.add(next);const item={id:next,path:reverse?[next,...queue[i].path]:[...queue[i].path,next],edges:reverse?[edge,...queue[i].edges]:[...queue[i].edges,edge],distance:queue[i].distance+1};queue.push(item);result.push(item);}
  return result;
 }
 return {analyzeJS,browserReport,validate,merge,reach,kinds,labels};
});
