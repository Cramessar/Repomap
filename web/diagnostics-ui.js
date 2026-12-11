/* Diagnostic inventory, review queue and portable evidence export. */
function RepomapDiagnosticUI({onTrace,sourceURL,announce}){
 const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 let atlas,graph,byId=new Map(),items=[],limit=60;
 const link=(file,line,label)=>{const url=sourceURL(atlas.nodes.find(n=>n.id===file),line);return url?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label||file+':'+line)}</a>`:`<span>${esc(label||file+':'+line)}</span>`;};
 function install(value){
  atlas=value;graph=RepomapDiagnostics.merge(atlas);byId=new Map(graph.symbols.map(n=>[n.id,n]));limit=60;
  const providers=new Set((atlas.diagnostics?.edges||[]).filter(e=>e.kind==='injects').map(e=>e.target));
  items=graph.symbols.filter(n=>['endpoint','model','field','request','provider'].includes(n.kind)||providers.has(n.id)).map(n=>({...n,category:providers.has(n.id)?'dependency':n.kind}));
  $('diagnostic-search').value='';$('diagnostic-filter').value='endpoint';
 }
 function render(){
  const d=atlas.diagnostics;
  $('diagnostic-empty').hidden=!!d;$('diagnostic-content').hidden=!d;if(!d)return;
  const endpoints=d.nodes.filter(n=>n.kind==='endpoint'),requests=d.nodes.filter(n=>n.kind==='request'),matched=new Set(d.edges.filter(e=>e.kind==='http').map(e=>e.source));
  $('diagnostic-stats').innerHTML=[[endpoints.length,'API routes'],[matched.size+' / '+requests.length,'Client requests linked'],[d.edges.filter(e=>e.kind==='injects').length,'Injection sites'],[d.nodes.filter(n=>n.kind==='model').length,'Database models']].map(([n,label])=>`<div><strong>${n}</strong><small>${label}</small></div>`).join('');
  $('diagnostic-scope').innerHTML=`<strong>${d.environment?.mode==='browser'?'Browser scan · client evidence only':'Source diagnostics · FastAPI + SQLModel'}</strong><p>${d.environment?.mode==='browser'?'Python route, permission and data relationships need a CLI scan. Open a saved CLI report to follow requests across the stack.':'Follow a client request through its registered route, injected dependencies and typed model operations. Source defaults and conditional registration remain labeled.'} This is potential impact from source, not a running-system health check or executed test coverage.</p>`;
  const guard=items.find(n=>n.name==='get_current_active_superuser')||items.find(n=>n.category==='dependency'),request=requests.find(n=>n.url==='/api/v1/users/')||requests.find(n=>matched.has(n.id)),model=items.find(n=>n.kind==='model');
  $('diagnostic-starts').innerHTML=[[request,'Follow an API request'],[guard,'Trace a shared dependency'],[model,'Explore model usage']].filter(([n])=>n).map(([n,title])=>`<button data-diagnostic="${esc(n.id)}"><strong>${title}</strong><small>${esc(n.qualified_name)}</small></button>`).join('');
  renderItems();renderFindings();
  $('diagnostic-coverage').innerHTML=d.coverage.map(s=>`<p>${esc(s)}</p>`).join('');
 }
 function renderItems(){
  const query=$('diagnostic-search').value.trim().toLowerCase(),filter=$('diagnostic-filter').value;
  const found=items.filter(n=>(filter==='all'||n.category===filter)&&(n.qualified_name+' '+n.file).toLowerCase().includes(query));
  $('diagnostic-count').textContent=`${found.length} matching connections`;
  $('diagnostic-items').innerHTML=found.slice(0,limit).map(n=>{
   const incoming=graph.edges.filter(e=>e.target===n.id),outgoing=graph.edges.filter(e=>e.source===n.id),guards=outgoing.filter(e=>e.kind==='injects').map(e=>byId.get(e.target).qualified_name);
   const info=n.kind==='endpoint'?`${incoming.filter(e=>e.kind==='http').length} client request links · ${incoming.filter(e=>e.kind==='tests').length} test request sites`:n.kind==='request'?outgoing.some(e=>e.kind==='http')?'Local route connected':'HTTP target unresolved':`${incoming.length} incoming evidence sites`;
   return `<article class="diagnostic-row"><div><span class="diagnostic-kind">${esc(n.category)}</span><button class="text-button diagnostic-name" data-diagnostic="${esc(n.id)}">${esc(n.qualified_name)}</button><p>${esc(info)}</p>${guards.length?`<small>Injected: ${esc(guards.join(', '))}</small>`:''}<small>${link(n.file,n.line)}</small></div><div class="diagnostic-row-action">${n.confidence&&n.confidence!=='static'?`<span class="evidence-badge">${esc(n.confidence.replaceAll('-',' '))}</span>`:''}<button data-diagnostic="${esc(n.id)}">Trace connections</button></div></article>`;
  }).join('')||'<p class="empty">No indexed connections match this filter. Review the analysis scope and open findings below.</p>';
  $('diagnostic-more').hidden=found.length<=limit;
 }
 function renderFindings(){
  const d=atlas.diagnostics,query=$('diagnostic-finding-filter').value,findings=d.findings.filter(f=>query==='all'||f.category===query);
  $('diagnostic-finding-count').textContent=`${findings.length} review items`;
  $('diagnostic-findings').innerHTML=findings.slice(0,80).map(f=>`<article class="diagnostic-finding"><span class="diagnostic-kind">${esc(f.category.replaceAll('-',' '))}</span><h3>${esc(f.title)}</h3><p>${esc(f.detail)}</p><div>${link(f.file,f.line)}${f.node?` <button class="text-button" data-diagnostic="${esc(f.node)}">Inspect connection</button>`:''}</div>${f.candidates.length?`<p>Candidate routes: ${f.candidates.map(id=>esc(byId.get(id)?.qualified_name||id)).join(', ')}</p>`:''}</article>`).join('')||'<p class="empty">No review items in this category. Unrecognized language/framework patterns can still hide relationships; this is not a clean bill of health.</p>';
  if(findings.length>80)$('diagnostic-findings').insertAdjacentHTML('beforeend','<p>Showing 80 items. Export the diagnostic report for the complete list.</p>');
 }
 function handoff(){
  const d=atlas.diagnostics;if(!d)return [];
  return ['','## Diagnostic evidence','',`Repository: ${atlas.repository.url||'Local checkout'}`,`Snapshot: ${atlas.repository.revision||'local'}`,`${d.nodes.filter(n=>n.kind==='endpoint').length} API routes; ${d.nodes.filter(n=>n.kind==='model').length} database models; ${d.findings.length} review items.`,'','### Analysis scope','',...d.coverage.map(x=>'- '+x),'','### Review queue','',...d.findings.map(f=>`- ${f.title}: ${f.file}:${f.line} — ${f.detail}`)];
 }
 $('view-diagnostics').addEventListener('click',e=>{const button=e.target.closest('[data-diagnostic]');if(button)onTrace(button.dataset.diagnostic);});
 $('diagnostic-search').addEventListener('input',()=>{limit=60;renderItems();});$('diagnostic-filter').addEventListener('change',()=>{limit=60;renderItems();});
 $('diagnostic-more').addEventListener('click',()=>{limit+=60;renderItems();});$('diagnostic-finding-filter').addEventListener('change',renderFindings);
 $('diagnostic-export').addEventListener('click',()=>{const content=['# Repomap diagnostic review',...handoff(),'','## Relationship evidence','',...(atlas.diagnostics?.edges||[]).map(e=>`- ${byId.get(e.source)?.qualified_name} — ${RepomapDiagnostics.labels[e.kind]} — ${byId.get(e.target)?.qualified_name} (${e.file}:${e.line}; ${e.confidence}; ${e.resolution})`+'\n'+(e.evidence||[]).map(p=>'  - '+p.file+':'+p.line+' — '+p.note).join('\n'))].join('\n');const url=URL.createObjectURL(new Blob([content],{type:'text/markdown'})),a=document.createElement('a');a.href=url;a.download='repomap-diagnostics.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);announce('Exported the diagnostic evidence and review queue.');});
 return {install,show:render,handoff};
}
