const {test}=require('node:test'),assert=require('node:assert/strict');
const core=require('../web/scan-core.js'),calls=require('../web/call-graph.js');
function scan(obj){const files=Object.entries(obj).map(([path,text])=>({path,text}));return calls.build(files,core.nativeRelations(files,true));}
const get=(g,file,name)=>g.symbols.find(s=>s.file===file&&s.qualified_name===name);
const has=(g,a,b,kind='call')=>g.edges.some(e=>e.source===a.id&&e.target===b.id&&e.kind===kind);
test('Rust: local calls, nested use aliases, qualified paths and inherent receivers resolve to exact methods',()=>{
 const g=scan({'Cargo.toml':'[package]\nname="demo"','src/lib.rs':'mod accounts;\nuse crate::accounts::{get_accounts as get, Guard};\nfn endpoint(){get();}\nfn typed(g: &Guard){g.check();}',
 'src/accounts.rs':'pub struct Guard;\nimpl Guard {pub fn check(&self){self.restricted();} fn restricted(&self) {}}\npub fn get_accounts(){ let result = check_restricted(); }\nfn check_restricted(){}'});
 assert.ok(has(g,get(g,'src/lib.rs','endpoint'),get(g,'src/accounts.rs','get_accounts')));
 assert.ok(has(g,get(g,'src/lib.rs','typed'),get(g,'src/accounts.rs','Guard::check')));
 assert.ok(has(g,get(g,'src/accounts.rs','Guard::check'),get(g,'src/accounts.rs','Guard::restricted')));
 assert.ok(has(g,get(g,'src/accounts.rs','get_accounts'),get(g,'src/accounts.rs','check_restricted')));
});
test('Rust: identical method names on different types and unknown receivers never become guessed callers',()=>{
 const g=scan({'Cargo.toml':'[package]\nname="demo"','src/lib.rs':'struct A; struct B; impl A {fn check(&self){}} impl B {fn check(&self){}} fn known(a: &A){a.check();} fn unknown(x: Mystery){x.check();}'});
 assert.ok(has(g,get(g,'src/lib.rs','known'),get(g,'src/lib.rs','A::check')));
 assert.ok(!g.edges.some(e=>e.source===get(g,'src/lib.rs','unknown').id));assert.ok(g.unresolved.some(e=>e.expression==='x.check'));
});
test('Rust: duplicate cfg implementations are ambiguous, calls in comments/strings are ignored, generic calls work',()=>{
 const g=scan({'Cargo.toml':'[package]\nname="demo"','src/lib.rs':'fn check(){}\nfn check(){}\nfn generic<T>(){}\nfn run(){check(); generic::<u32>(); /* check(); */ let x=r#"check();"#;}'});
 assert.ok(g.unresolved.some(e=>e.expression==='check'&&e.reason==='ambiguous-target'));
 assert.ok(has(g,get(g,'src/lib.rs','run'),get(g,'src/lib.rs','generic')));assert.equal(g.edges.filter(e=>e.kind==='call').length,1);
});
test('Rust: local variable/parameter shadows a function and function pointers are references, not calls',()=>{
 const g=scan({'Cargo.toml':'[package]\nname="demo"','src/lib.rs':'fn check(){}\nfn hidden(check: fn()){ check(); }\nfn register(){let callback = check; callback();}\nconst SLOT: fn() = check;'});
 assert.ok(!g.edges.some(e=>e.source===get(g,'src/lib.rs','hidden').id));
 assert.ok(has(g,get(g,'src/lib.rs','register'),get(g,'src/lib.rs','check'),'reference'));
 assert.ok(!has(g,get(g,'src/lib.rs','register'),get(g,'src/lib.rs','check'),'call'));
 assert.ok(g.edges.some(e=>g.symbols.find(s=>s.id===e.source).kind==='module'&&e.target===get(g,'src/lib.rs','check').id));
});
test('JS: named import aliases, arrow functions, class methods and callbacks retain lexical owners',()=>{
 const g=scan({'engine.js':'export function checkRestricted(){}\nexport const getAccounts = () => checkRestricted();',
 'app.js':'import {getAccounts as get} from "./engine.js";\nfunction load(){ return get(); }\nclass Screen {render(){this.refresh();} refresh(){load();}}\nbutton.addEventListener("click",()=>get());'});
 assert.ok(has(g,get(g,'engine.js','getAccounts'),get(g,'engine.js','checkRestricted')));
 assert.ok(has(g,get(g,'app.js','load'),get(g,'engine.js','getAccounts')));
 assert.ok(has(g,get(g,'app.js','Screen.render'),get(g,'app.js','Screen.refresh')));
 assert.ok(g.edges.some(e=>g.symbols.find(s=>s.id===e.source).kind==='callback'&&e.target===get(g,'engine.js','getAccounts').id));
});
test('JS: shadowing and dynamic receivers stay unknown while explicit named reexports follow their origin',()=>{
 const g=scan({'a.js':'export function check(){}\nfunction parameter(check){check();}\nconst arrow = check => check();\nfunction unknown(x){x.check();}',
 'b.js':'export function check(){}\nexport {check as other} from "./a.js";','c.js':'import {other} from "./b.js"; function caller(){other();}'});
 assert.equal(g.edges.filter(e=>e.kind==='call').length,1);assert.ok(g.unresolved.length>=3);
 assert.ok(has(g,get(g,'c.js','caller'),get(g,'a.js','check')));
});
test('Recursion and exact line evidence survive serialization',()=>{
 const g=scan({'a.js':'function check(n){\n if(n) return check(n-1);\n}'}),s=get(g,'a.js','check');
 const e=g.edges.find(e=>e.source===s.id&&e.target===s.id);assert.equal(e.line,2);assert.equal(s.end_line,3);assert.ok(g.symbols.every(s=>Object.keys(s).every(k=>!k.startsWith('_'))));
});
test('Rust return types and lifetimes do not swallow following functions or lose method boundaries',()=>{
 const g=scan({'Cargo.toml':'[package]\nname="demo"','src/lib.rs':'struct Resource; impl Resource { fn get(&self) -> Result<u32, Error> {Ok(check())} fn check(&self) -> bool {true}}\nfn check() -> u32 {1}\nfn read<\'a>(x: &\'a Resource) -> Option<u32> {check(); None}'});
 assert.equal(g.symbols.filter(s=>s.kind!=='module').length,4);
 assert.ok(has(g,get(g,'src/lib.rs','Resource::get'),get(g,'src/lib.rs','check')));
 assert.ok(has(g,get(g,'src/lib.rs','read'),get(g,'src/lib.rs','check')));
});
test('Function graph validation rejects dangling edges and malformed definitions',()=>{
 const g=scan({'a.js':'function check(){} function run(){check();}'});assert.doesNotThrow(()=>calls.validate(g,new Set(['a.js'])));
 const bad=structuredClone(g);bad.edges[0].target='missing';assert.throws(()=>calls.validate(bad,new Set(['a.js'])));
 const wrong=structuredClone(g);wrong.symbols[0].line=-1;assert.throws(()=>calls.validate(wrong,new Set(['a.js'])));
});
test('Nested functions retain local bindings and do not acquire an enclosing class or impl receiver',()=>{
 const js=scan({'a.js':'class Screen {check(){} run(){function nested(){this.check(); const indirect=()=>this.check();} const bound=()=>this.check(); nested();}}'});
 const nested=get(js,'a.js','nested'),run=get(js,'a.js','Screen.run'),check=get(js,'a.js','Screen.check');
 assert.equal(nested.kind,'function');assert.ok(has(js,run,nested));assert.ok(!has(js,nested,check));
 assert.ok(!has(js,get(js,'a.js','indirect'),check));assert.ok(has(js,get(js,'a.js','Screen.bound'),check));
 const rust=scan({'Cargo.toml':'[package]\nname="demo"','src/lib.rs':'struct A; impl A {fn check(){} fn run(){fn nested(){Self::check();} nested();}}'});
 assert.ok(has(rust,get(rust,'src/lib.rs','A::run'),get(rust,'src/lib.rs','nested')));
 assert.ok(!has(rust,get(rust,'src/lib.rs','nested'),get(rust,'src/lib.rs','A::check')));
});
test('A one-token arrow expression retains its function reference',()=>{
 const g=scan({'a.js':'function check(){} const getCheck = () => check;'});
 assert.ok(has(g,get(g,'a.js','getCheck'),get(g,'a.js','check'),'reference'));
});
test('TypeScript aliases, barrel exports, generic static methods and semicolonless imports retain exact call sites',()=>{
 const g=scan({'frontend/tsconfig.json':'{ /* comment */ "compilerOptions":{"paths":{"@/*":["./src/*"],},},}',
 'frontend/src/page.tsx':'import {UsersService as Users} from "@/client"\nimport {other} from "./other"\nfunction list(){return Users.readUsers<boolean>();}\nfunction another(){other();}',
 'frontend/src/other.ts':'export function other(){}',
 'frontend/src/client/index.ts':'export {UsersService} from "./sdk.gen"',
 'frontend/src/client/sdk.gen.ts':'export class UsersService { public static readUsers<T extends boolean = true>(options?: Options<T>) { return fetch("/users"); } }'});
 assert.ok(has(g,get(g,'frontend/src/page.tsx','list'),get(g,'frontend/src/client/sdk.gen.ts','UsersService.readUsers')));
 assert.ok(has(g,get(g,'frontend/src/page.tsx','another'),get(g,'frontend/src/other.ts','other')));
 assert.equal(g.edges.find(e=>e.source===get(g,'frontend/src/page.tsx','list').id&&e.kind==='call').line,3);
});
test('Barrel cycles, ambiguous star exports, type-only imports and instance methods cannot become guessed static calls',()=>{
 const g=scan({'page.ts':'import {check} from "./barrel"; import {Thing} from "./thing"; import type {hidden} from "./a"; function run(){check(); Thing.instance(); hidden();}',
 'barrel.ts':'export * from "./a"; export * from "./b"; export * from "./loop";',
 'loop.ts':'export * from "./barrel";', 'a.ts':'export function check(){} export function hidden(){}','b.ts':'export function check(){}',
 'thing.ts':'export class Thing {instance(){}}'});
 assert.ok(!g.edges.some(e=>e.source===get(g,'page.ts','run').id));
 assert.ok(g.unresolved.some(e=>e.reason==='ambiguous-target'));
});
