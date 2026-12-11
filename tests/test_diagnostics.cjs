const {test}=require('node:test'),assert=require('node:assert/strict');
const core=require('../web/scan-core.js'),diag=require('../web/diagnostic-core.js');
const scan=o=>core.buildAtlas(Object.entries(o).map(([path,text])=>({path,text})),{name:'demo',url:'https://github.com/test/demo',revision:'a'.repeat(40)});
test('HTTP patterns preserve methods, literals, source defaults and dynamic URL limits',()=>{
 const a=scan({'ui.ts':`import axios from 'axios';
 function load(){fetch('/accounts');axios.patch('/accounts/1',{});fetch(dynamic,{method:'POST'});fetch('/defaults',{...options});}
 // fetch('/fake');
 const text="fetch('/decoy')";`});
 assert.deepEqual(a.diagnostics.nodes.map(n=>[n.method,n.url]),[['GET','/accounts'],['PATCH','/accounts/1'],['POST',''],['GET','/defaults']]);
 assert.equal(a.diagnostics.nodes.at(-1).confidence,'source-default');
 assert.equal(a.diagnostics.edges.filter(e=>e.kind==='http').length,0);
 assert.equal(a.diagnostics.findings.length,4);
});
test('Shadowed fetch, unrelated get methods and type-only axios do not invent HTTP clients',()=>{
 const a=scan({'ui.ts':`import type axios from 'axios';
 function run(fetch: Function){fetch('/shadow');other.get('/not-http');axios.get('/typed');}`});
 assert.equal(a.diagnostics.nodes.length,0);
});
test('Generated client requests retain generic method ownership and override disclosure',()=>{
 const a=scan({'client.gen.ts':'export const client = createClient(createConfig());',
 'sdk.ts':`import {client} from './client.gen'; export class Users {static read<T>(options?:T){return (options?.client ?? client).get<T>({url:'/api/users/',...options});}}`});
 assert.equal(a.diagnostics.nodes.length,1);
 const request=a.diagnostics.nodes[0];assert.equal(request.confidence,'source-default');
 assert.equal(a.call_graph.symbols.find(s=>s.id===a.diagnostics.edges[0].source).qualified_name,'Users.read');
 diag.validate(a.diagnostics,new Set(a.nodes.map(n=>n.id)),a.call_graph);
});
test('Cross-stack impact crosses HTTP and injection, with independent test/reference filters and cycles',()=>{
 const graph={edges:[{source:'screen',target:'client',kind:'call'},{source:'client',target:'request',kind:'requests'},{source:'request',target:'api',kind:'http'},{source:'api',target:'guard',kind:'injects'},{source:'test',target:'api',kind:'tests'},{source:'guard',target:'guard',kind:'call'},{source:'callback',target:'client',kind:'reference'}]};
 assert.deepEqual(diag.reach(graph,'guard').map(n=>n.id),['api','request','client','screen','callback']);
 assert.ok(diag.reach(graph,'guard',{tests:true}).some(n=>n.id==='test'));
 assert.equal(diag.reach(graph,'guard',{fullstack:false}).length,0);
 const screen=diag.reach(graph,'guard',{references:false}).find(n=>n.id==='screen');
 assert.deepEqual(screen.edges.map(e=>e.kind),['call','requests','http','injects']);
});
test('Report validation rejects dangling, unsafe or oversized diagnostic evidence',()=>{
 const a=scan({'ui.js':"function load(){fetch('/x');}"}),files=new Set(a.nodes.map(n=>n.id));
 for(const mutate of [d=>d.edges[0].target='missing',d=>d.nodes[0].file='missing',d=>d.edges[0].evidence[0].line=0,d=>d.findings[0].candidates=['missing'],d=>d.nodes.push(d.nodes[0]),d=>d.edges[0].confidence='certain']){
  const d=structuredClone(a.diagnostics);mutate(d);assert.throws(()=>diag.validate(d,files,a.call_graph),/invalid/);
 }
 const legacy=diag.merge({call_graph:a.call_graph});assert.equal(legacy.symbols.length,a.call_graph.symbols.length);
});

test('An imported generated client does not turn other get methods into HTTP requests',()=>{
 const a=scan({'client.gen.ts':'export const client = createClient(createConfig());',
 'sdk.ts':`import {client as api} from './client.gen'; function run(){other.get({url:'/fake'});api.get({url:'/real'});(options.client ?? api).get({url:'/default',...options});}`});
 assert.deepEqual(a.diagnostics.nodes.map(n=>n.url),['/real','/default']);
});
test('Concatenated URLs and methods remain unknown and shadowed axios stays unlinked',()=>{
 const a=scan({'ui.js':`import axios from 'axios'; function load(){fetch('/users/'+id);fetch('/x',{method:'G'+suffix});} function local(axios){axios.get('/fake');}`});
 assert.deepEqual(a.diagnostics.nodes.map(n=>[n.method,n.url]),[['GET',''],['','/x']]);
});
