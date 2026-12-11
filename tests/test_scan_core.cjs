const {test}=require('node:test');const assert=require('node:assert/strict');
const core=require('../web/scan-core.js');
const files=obj=>Object.entries(obj).map(([path,text])=>({path,text}));
const edges=result=>result.edges.map(e=>`${e.source}:${e.line}>${e.target}:${e.kind}`);
test('Rust workspace aliases, qualified paths, modules and exact source lines',()=>{
 const input=files({'Cargo.toml':'[workspace]\nmembers=["apps/*","crates/*"]\n[workspace.dependencies]\nengine={path="crates/engine"}',
 'apps/app/Cargo.toml':'[package]\nname="app"\n[dependencies]\nengine.workspace=true',
 'apps/app/src/main.rs':'mod run;\nuse engine::data::Record;\nfn main(){ engine::work(); }',
 'apps/app/src/run.rs':'use super::run;\nuse engine::data;',
 'crates/engine/Cargo.toml':'[package]\nname="engine"','crates/engine/src/lib.rs':'pub mod data;\npub fn work(){}','crates/engine/src/data.rs':'pub struct Record;'});
 const r=core.nativeRelations(input),e=edges(r);assert.equal(r.unresolved.length,0);
 assert.ok(e.includes('apps/app/src/main.rs:1>apps/app/src/run.rs:module'));
 assert.ok(e.includes('apps/app/src/main.rs:2>crates/engine/src/data.rs:imports'));
 assert.ok(e.includes('apps/app/src/main.rs:3>crates/engine/src/lib.rs:imports'));
 assert.ok(e.includes('apps/app/Cargo.toml:4>crates/engine/Cargo.toml:manifest'));
 assert.equal(r.entry_points.find(x=>x.file==='apps/app/src/main.rs').rank,110);
});
test('Root packages, renamed dependencies, integration tests, nested inline modules and explicit paths',()=>{
 const r=core.nativeRelations(files({'Cargo.toml':'[package]\nname="root"\n[dependencies]\nrenamed={package="dep",path="dep"}',
 'src/lib.rs':'mod nested { mod item; }\n#[path = "special.rs"]\nmod other;',
 'src/nested/item.rs':'use super::item;\nuse renamed::stuff;','src/special.rs':'pub fn works(){}',
 'tests/check.rs':'use root::other::works;','dep/Cargo.toml':'[package]\nname="dep"','dep/src/lib.rs':'pub mod stuff;','dep/src/stuff.rs':'pub struct Value;'}));
 const e=edges(r);assert.ok(e.includes('src/lib.rs:1>src/nested/item.rs:module'));assert.ok(e.includes('src/lib.rs:3>src/special.rs:module'));assert.ok(e.includes('tests/check.rs:1>src/special.rs:imports'));assert.ok(e.includes('src/nested/item.rs:2>dep/src/stuff.rs:imports'));
});
test('Rust strings, nested comments, lifetimes and external namespaces never create guessed edges',()=>{
 const r=core.nativeRelations(files({'Cargo.toml':'[package]\nname="app"','src/lib.rs':'/* mod ghost; /* use crate::ghost; */ */\nconst RAW: &str = r###"mod ghost; crate::ghost"###;\nfn borrow<\'a>(x: &\'a str) { let s = "mod ghost;"; }\nmod actual;\nuse external::actual;','src/actual.rs':'pub fn ok(){}','src/ghost.rs':''}));
 assert.deepEqual(r.edges.filter(e=>e.kind!=='manifest').map(e=>e.target),['src/actual.rs']);assert.equal(r.unresolved.length,0);
});
test('Ambiguous or missing Rust modules remain unresolved; cycles terminate',()=>{
 const r=core.nativeRelations(files({'Cargo.toml':'[package]\nname="demo"','src/lib.rs':'mod both;\nmod absent;\n#[path="lib.rs"] mod cycle;','src/both.rs':'','src/both/mod.rs':''}));
 assert.ok(r.unresolved.some(e=>e.reason==='ambiguous-module'));assert.ok(r.unresolved.some(e=>e.reason==='unresolved-module'));assert.ok(r.edges.length<100);
});
test('Quoted shader includes resolve beside the source; comments, strings and SDK headers do not',()=>{
 const r=core.nativeRelations(files({'shaders/main.hlsl':'// #include "fake.hlsli"\n#include "shared.hlsli"\n/* #include "fake.hlsli" */\n#include <vendor.h>\n#include "missing.hlsli"','shaders/shared.hlsli':'','fake.hlsli':''}));
 assert.deepEqual(edges(r),['shaders/main.hlsl:2>shaders/shared.hlsli:includes']);assert.equal(r.unresolved[0].line,5);
});
test('Browser JS scanner resolves exact local imports and excludes textual decoys',()=>{
 const r=core.buildAtlas(files({'app.js':'// import "./fake.js"\nconst s="require(\"./fake.js\")";\nimport {x} from "./engine.js";\nimport(`./fake.js`);','engine.js':'export function x(){}','fake.js':''}),{name:'demo',url:'https://github.com/example/demo',revision:'a'.repeat(40)});
 assert.equal(r.edges.length,1);assert.equal(r.edges[0].target,'engine.js');assert.equal(r.edges[0].line,3);
});
test('Browser Python coverage is explicitly limited and report retains provenance',()=>{
 const r=core.buildAtlas(files({'main.py':'from app import foo','app.py':'def foo(): pass'}),{name:'test/demo',url:'https://github.com/test/demo',revision:'a'.repeat(40)});
 assert.equal(r.edges.length,0);assert.match(r.notices[0].message,/Python/);assert.match(r.nodes[0].url,/blob\/a{40}/);
});
