const {test}=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {createClient,repoName,LIMITS}=require('../web/github-client.js');
const sha='a'.repeat(40),treeSha='b'.repeat(40);
const repo={full_name:'owner/demo',default_branch:'main',private:false};
function blob(path,text){return {path,type:'blob',mode:'100644',size:Buffer.byteLength(text),sha:createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex')};}
const snapshot={repo,revision:sha,tree:[blob('src/app.js','import "./lib.js";'),blob('src/lib.js','export const x=1;')]};
const json=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
test('Repository input permits public roots and search words, rejects URL credentials and path tricks',()=>{
 assert.equal(repoName('https://github.com/larpcity/larp/'),'larpcity/larp');assert.equal(repoName('larpcity/larp.git'),'larpcity/larp');assert.equal(repoName('graphics engine'),null);
 for(const input of ['https://evil.example/a/b','https://name:secret@github.com/a/b','https://github.com/a/b/tree/main','../../a','a/..','https://github.com/a/b?x=y'])assert.throws(()=>repoName(input));
});
test('Search words use public GitHub search and exact URLs use repo lookup without credentials',async()=>{
 const calls=[];const c=createClient(async(url,options)=>{calls.push({url,options});return json(url.includes('/search/')?{items:[repo]}:repo);});
 assert.equal((await c.search('render engine'))[0].full_name,'owner/demo');await c.search('owner/demo');
 assert.match(calls[0].url,/search\/repositories/);assert.match(decodeURIComponent(calls[0].url),/is:public/);assert.equal(calls[1].url,'https://api.github.com/repos/owner/demo');assert.ok(calls.every(c=>c.options.credentials==='omit'&&!c.options.headers.Authorization));
});
test('Inspection pins the tree and source to one commit; truncated trees are rejected',async()=>{
 const calls=[];const c=createClient(async url=>{calls.push(url);return json(url.includes('/commits/')?{sha,commit:{tree:{sha:treeSha}}}:url.includes('/git/trees/')?{tree:snapshot.tree,truncated:false}:repo);});
 assert.equal((await c.inspect('owner/demo')).revision,sha);assert.match(calls.at(-1),new RegExp(treeSha+'\\?recursive=1'));
 const bad=createClient(async url=>json(url.includes('/commits/')?{sha,commit:{tree:{sha:treeSha}}}:url.includes('/git/trees/')?{tree:[],truncated:true}:repo));await assert.rejects(bad.inspect('owner/demo'),/truncated/);
});
test('Selection bounds, directory scope, generated files, secrets and symlinks are enforced before download',()=>{
 const c=createClient(async()=>{}),s={...snapshot,tree:[...snapshot.tree,blob('.env','secret'),blob('target/cache.rs',''),{...blob('src/link.rs',''),mode:'120000'},{...blob('src/big.rs',''),size:LIMITS.fileBytes+1},blob('README.md','ok')]};
 const p=c.plan(s,'src');assert.equal(p.files.length,2);assert.equal(p.excluded.symlinks_or_submodules,1);assert.equal(p.excluded.oversized_files,1);assert.throws(()=>c.plan(s,'../src'));assert.ok(!c.plan(s).files.some(f=>f.path==='.env'||f.path.startsWith('target/')));
 assert.match(c.plan({...snapshot,tree:Array.from({length:801},(_,i)=>blob(`${i}.rs`,''))}).problem,/smaller directory/);
});
test('Downloads use pinned raw paths, validate blobs, report progress and preserve scope',async()=>{
 const seen=[],progress=[],contents={'src/app.js':'import "./lib.js";','src/lib.js':'export const x=1;'};
 const c=createClient(async(url,options)=>{seen.push(url);assert.equal(options.credentials,'omit');return new Response(contents[Object.keys(contents).find(p=>url.endsWith(p))]);});
 const result=await c.scan(snapshot,'src',{onProgress:p=>progress.push(p)});assert.equal(result.files.length,2);assert.equal(result.repository.revision,sha);assert.equal(result.repository.subdir,'src');assert.equal(progress.at(-1).done,2);assert.ok(seen.every(u=>u.startsWith(`https://raw.githubusercontent.com/owner/demo/${sha}/`)));
});
test('Failed downloads never return a partial successful report',async()=>{
 const c=createClient(async url=>url.endsWith('lib.js')?new Response('',{status:404}):new Response('import "./lib.js";'));
 await assert.rejects(c.scan(snapshot),/not found/);
 const mismatch=createClient(async()=>new Response('wrong'));await assert.rejects(mismatch.scan(snapshot),/pinned tree/);
});
test('Rate limits and cancellation produce actionable errors',async()=>{
 const c=createClient(async()=>new Response('',{status:403,headers:{'x-ratelimit-reset':'1890000000'}}));await assert.rejects(c.search('owner/demo'),/public request limit/);
 const controller=new AbortController();controller.abort();await assert.rejects(c.search('owner/demo',controller.signal),{name:'AbortError'});await assert.rejects(c.scan(snapshot,'',{signal:controller.signal}),{name:'AbortError'});
 const liveController=new AbortController();const slow=createClient(async(_url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new DOMException('abort','AbortError')))));
 const pending=slow.scan(snapshot,'',{signal:liveController.signal});liveController.abort();await assert.rejects(pending,{name:'AbortError'});
});
test('Non-UTF8 sources are counted as excluded rather than analyzed',async()=>{
 const data=new Uint8Array([255]),item={...blob('bad.rs',''),size:1,sha:createHash('sha1').update('blob 1\0').update(data).digest('hex')};
 const c=createClient(async()=>new Response(data));const result=await c.scan({...snapshot,tree:[item]});assert.equal(result.files.length,0);assert.equal(result.excluded.binary_or_non_utf8,1);
});
