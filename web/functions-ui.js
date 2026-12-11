/* Function navigator and bounded, draggable connectivity graph. */
function RepomapFunctions({onSelect,sourceURL}) {
  const $=id=>document.getElementById(id),esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let atlas,graph,byId=new Map(),byFile=new Map(),incoming=new Map(),outgoing=new Map(),file='',selected='',mode='neighbors',history=[],listLimit=120,positions=[],links=[],transform={x:0,y:0,scale:1},drag=null,moved=false,showAllPaths=false;
  const active=e=>(e.kind!=='reference'||$('function-references').checked)&&(e.kind!=='tests'||$('function-tests').checked)&&(['call','reference'].includes(e.kind)||$('function-fullstack').checked);
  const relation=(id,reverse)=>[...(reverse?incoming:outgoing).get(id)||[]].filter(active);
  const button=(id,label)=>`<button class="text-button" data-function="${esc(id)}">${esc(label||byId.get(id)?.qualified_name)}</button>`;
  const source=(s,line,label)=>{const n=atlas.nodes.find(n=>n.id===s.file),url=sourceURL(n,line);return url?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label||'L'+line)}</a>`:`<span>L${line}</span>`;};
  function reach(id,reverse){
    return RepomapDiagnostics.reach(graph,id,{reverse,references:$('function-references').checked,tests:$('function-tests').checked,fullstack:$('function-fullstack').checked});
  }
  function install(value){
    atlas=value;graph=value.call_graph?RepomapDiagnostics.merge(value):null;file='';selected='';history=[];byId=new Map((graph?.symbols||[]).map(s=>[s.id,s]));byFile=new Map();incoming=new Map();outgoing=new Map();
    for(const s of byId.values()){if(!byFile.has(s.file))byFile.set(s.file,[]);byFile.get(s.file).push(s);}
    for(const items of byFile.values())items.sort((a,b)=>a.line-b.line||a.column-b.column);
    for(const e of graph?.edges||[]){if(!incoming.has(e.target))incoming.set(e.target,[]);if(!outgoing.has(e.source))outgoing.set(e.source,[]);incoming.get(e.target).push(e);outgoing.get(e.source).push(e);}
    $('function-empty').hidden=!!graph;$('function-browser').hidden=!graph;
    $('function-empty').textContent='This saved map contains file relationships only. Rescan the repository to add functions and method connections.';
    $('function-coverage').innerHTML=(graph?.coverage||[]).map(s=>`<p>${esc(s)}</p>`).join('');
    $('function-search').value='';$('function-all-files').checked=false;$('function-fullstack').checked=!!atlas.diagnostics;$('function-fullstack').disabled=!atlas.diagnostics;$('function-tests').checked=false;
    const gaps=(atlas.notices||[]).filter(n=>/could not parse|could not be parsed|Python files inventoried|analysis.*unavailable/.test(n.message));
    $('function-scan-note').hidden=!gaps.length;
    $('function-scan-note').innerHTML=gaps.length?`<strong>Incomplete function visibility</strong><p>${gaps.length} analysis ${gaps.length===1?'notice affects':'notices affect'} this map. Some definitions or caller paths are unavailable.</p><button data-view="details">Review scan details</button>`:'';
  }
  function setFile(path,id=null){
    if(!graph)return;
    if(file===path&&(!id||id===selected))return;
    const changed=file!==path;file=path;if(changed){$('function-search').value='';listLimit=120;}
    selected=id&&byId.has(id)?id:(byFile.get(path)||[]).find(s=>s.kind!=='module')?.id||(byFile.get(path)||[])[0]?.id||'';
    render();
  }
  function select(id,remember=true){
    if(!byId.has(id))return;if(remember&&selected&&selected!==id)history.push(selected);
    const changed=file!==byId.get(id).file;selected=id;file=byId.get(id).file;if(changed)$('function-search').value='';showAllPaths=false;
    render();onSelect(byId.get(id));
  }
  function renderList(){
    const all=$('function-all-files').checked,query=$('function-search').value.trim().toLowerCase(),items=all?[...byId.values()]:(byFile.get(file)||[]),functions=items.filter(s=>!['module','endpoint','request','model','field','provider'].includes(s.kind));
    $('function-file').textContent=all?'Entire repository':file.split('/').at(-1)||'Select a file';
    const number=/^#?(\d+)$/.exec(query),filtered=functions.map((s,i)=>({s,index:i+1})).filter(({s,index})=>!query||(number?index===Number(number[1]):(s.qualified_name+' '+s.file).toLowerCase().includes(query)));
    $('function-count').textContent=`${filtered.length} / ${functions.length} functions & methods`;
    const notices=(atlas.notices||[]).filter(n=>n.file===file||!n.file&&atlas.nodes.find(n=>n.id===file)?.language==='Python'&&/Python/.test(n.message));
    $('function-file-note').hidden=all||!notices.length;
    $('function-file-note').textContent=notices.map(n=>n.message).join(' ');
    $('function-list').innerHTML=filtered.slice(0,listLimit).map(({s,index})=>`<button class="function-row ${s.id===selected?'active':''}" data-function="${esc(s.id)}" aria-pressed="${s.id===selected}" title="${esc(s.signature)}"><span class="function-number">${index}</span><span><strong>${esc(s.name)}</strong><small>${esc(s.owner||s.kind)} · L${s.line}${all?' · '+esc(s.file):''}</small></span></button>`).join('')||'<p class="empty">No indexed functions match. Try another name or file; Scan details lists language coverage.</p>';
    $('function-more').hidden=filtered.length<=listLimit;
  }
  function render(){
    if($('view-functions').hidden)return;
    renderList();$('function-back').disabled=!history.length;
    const s=byId.get(selected);document.querySelector('.function-workspace').hidden=!s;
    if(!s)return;
    $('function-selection').innerHTML=`<div class="function-title"><div><span class="eyebrow">${esc(s.kind==='module'?'FILE CONTEXT':s.kind)}</span><h2>${esc(s.qualified_name)}</h2><p><button class="text-button" data-open-function-file="${esc(s.file)}">${esc(s.file)}</button> · ${source(s,s.line,'Open definition')}</p></div></div><pre class="function-signature"><code>${esc(s.signature)}</code></pre>`;
    const callers=reach(selected,true),deps=reach(selected,false),direct=callers.filter(x=>x.distance===1),files=new Set(callers.map(x=>byId.get(x.id).file));
    $('function-summary').innerHTML=[[direct.length,'Direct dependents'],[callers.length-direct.length,'Transitive dependents'],[files.size,'Files potentially affected']].map(([count,label])=>`<div><strong>${count}</strong><small>${label}</small></div>`).join('');
    const rows=(items,empty)=>items.length?items.map(x=>`<div class="function-link-row">${button(x.id)}<small>${esc(byId.get(x.id).kind)} · ${esc(byId.get(x.id).file)} · ${x.distance===1?'Direct':x.distance+' hops'}</small>${x.distance>1?`<div class="function-path">${x.path.map((id,i)=>esc(byId.get(id).qualified_name)+(i<x.edges.length?' — '+esc(RepomapDiagnostics.labels[x.edges[i].kind])+' → ':'')).join('')}</div>`:''}</div>`).join(''):`<p class="empty">${empty}</p>`;
    const count=showAllPaths?callers.length:20;
    $('function-connections').innerHTML=`<div class="function-connection-columns"><section><h3>Potential change impact <span>${callers.length}</span></h3>${rows(callers.slice(0,count),'No resolved dependent paths in the enabled evidence. Missing links do not establish safe removal.')}${callers.length>count?'<button id="function-all-paths">Show all '+callers.length+' dependent functions</button>':''}</section><section><h3>Direct dependencies <span>${deps.filter(x=>x.distance===1).length}</span></h3>${rows(deps.filter(x=>x.distance===1),'No direct dependencies resolved.')}</section></div>`;
    const evidence=[...relation(selected,true),...relation(selected,false)].filter((e,i,a)=>a.indexOf(e)===i);
    $('function-evidence').innerHTML=`<details><summary>${evidence.length} relationship evidence sites</summary>${evidence.map(e=>`<div class="function-evidence-row"><div>${button(e.source)} <span>→</span> ${button(e.target)}<small>${esc(RepomapDiagnostics.labels[e.kind]||e.kind)} · ${esc(e.expression)} · ${esc(e.resolution)}${e.confidence?' · '+esc(e.confidence):''}</small></div>${source({...byId.get(e.source),file:e.file||byId.get(e.source).file},e.line)}</div>${e.evidence?.length?'<div class="diagnostic-proof">'+e.evidence.map(p=>'<span>'+source({file:p.file},p.line,p.file+':'+p.line)+' · '+esc(p.note)+'</span>').join('')+'</div>':''}`).join('')||'<p class="empty">No resolved sites for this definition.</p>'}</details>`;
    const fullstack=$('function-fullstack').checked, affected=callers.map(x=>byId.get(x.id));
    $('function-diagnostic-context').innerHTML=fullstack?`<p class="diagnostic-context">Potential impact includes <strong>${affected.filter(n=>n.kind==='endpoint').length} API routes</strong> and <strong>${affected.filter(n=>n.kind==='request').length} client requests</strong>. ${$('function-tests').checked?'Endpoint test evidence is included.':'Endpoint test evidence is hidden.'} Source defaults and conditional relationships are identified in the evidence below.</p>`:'';
    $('function-unknown').hidden=['endpoint','request','model','field','provider'].includes(s.kind);
    const unknown=graph.unresolved.filter(e=>e.source===selected),possible=graph.unresolved.filter(e=>e.source!==selected&&e.name===s.name).slice(0,30),total=graph.unresolved_counts[selected]||0;
    $('function-unknown').innerHTML=`<details class="function-uncertain"><summary>${total.toLocaleString()} unresolved calls in this function · ${possible.length}${possible.length===30?'+':''} sampled sites sharing its name</summary><p>These sites are outside the resolved graph. Names alone do not establish a connection. Samples are shown; unresolved calls never increase impact counts.</p>${unknown.map(e=>`<div class="function-unresolved"><code>${esc(e.expression)}</code> ${source(s,e.line)}<small>${esc(e.reason.replaceAll('-',' '))}</small></div>`).join('')}${total>unknown.length?`<p>Showing ${unknown.length} distinct examples of ${total} unresolved calls.</p>`:''}${possible.length?'<h3>Other sites needing a closer look</h3>':''}${possible.map(e=>`<div class="function-unresolved">${button(e.source)} · <code>${esc(e.expression)}</code> ${source({...byId.get(e.source),file:e.file||byId.get(e.source).file},e.line)}</div>${e.evidence?.length?'<div class="diagnostic-proof">'+e.evidence.map(p=>'<span>'+source({file:p.file},p.line,p.file+':'+p.line)+' · '+esc(p.note)+'</span>').join('')+'</div>':''}`).join('')}<p>Dynamic dispatch, callbacks and excluded source can hide additional dependencies.</p></details>`;
    renderGraph(callers,deps);
  }
  function renderGraph(callers=reach(selected,true),deps=reach(selected,false)){
    const svg=$('function-graph'),width=Math.max(320,Math.min(900,svg.clientWidth||900)),center=width/2;
    svg.setAttribute('viewBox',`0 0 ${width} 500`);
    const depth=Number($('function-depth').value),incomingSet=new Set(callers.map(x=>x.id)),outgoingSet=new Set(deps.map(x=>x.id));
    const chosen=[...new Set([selected,...(mode!=='dependencies'?callers.filter(x=>x.distance<=depth).map(x=>x.id):[]),...(mode!=='callers'?deps.filter(x=>x.distance<=depth).map(x=>x.id):[])])];
    const shown=chosen.slice(0,36),visible=new Set(shown);
    const near=new Set([selected,...callers.filter(x=>x.distance===1).map(x=>x.id),...deps.filter(x=>x.distance===1).map(x=>x.id)]),labeled=new Set(shown.filter(id=>near.has(id)).slice(0,10));
    const primary=shown.filter(id=>id!==selected&&labeled.has(id)),secondary=shown.filter(id=>!labeled.has(id));
    positions=shown.map(id=>{if(id===selected)return {id,x:center,y:250};const ring=labeled.has(id)?primary:secondary,i=ring.indexOf(id),angle=i*Math.PI*2/Math.max(1,ring.length)-Math.PI/2,radius=Math.min(labeled.has(id)?180:225,width*.38);return {id,x:center+Math.cos(angle)*radius,y:250+Math.sin(angle)*radius};});
    const index=new Map(positions.map(p=>[p.id,p])),grouped=new Map();
    for(const e of graph.edges)if(active(e)&&visible.has(e.source)&&visible.has(e.target)){const key=e.source+'>'+e.target+e.kind;if(!grouped.has(key))grouped.set(key,{...e,count:1});else grouped.get(key).count++;}
    links=[...grouped.values()];
    // Deterministic force layout, constrained to this small neighborhood.
    for(let step=0;step<90;step++){
      const forces=new Map(positions.map(p=>[p.id,{x:0,y:0}]));
      for(let i=0;i<positions.length;i++)for(let j=i+1;j<positions.length;j++){const a=positions[i],b=positions[j],dx=a.x-b.x,dy=a.y-b.y,d=Math.max(12,Math.hypot(dx,dy)),f=1600/(d*d);forces.get(a.id).x+=dx/d*f;forces.get(a.id).y+=dy/d*f;forces.get(b.id).x-=dx/d*f;forces.get(b.id).y-=dy/d*f;}
      for(const e of links){if(e.source===e.target)continue;const a=index.get(e.source),b=index.get(e.target),dx=b.x-a.x,dy=b.y-a.y,d=Math.max(1,Math.hypot(dx,dy)),f=(d-Math.min(160,width*.35))*.003;forces.get(a.id).x+=dx/d*f;forces.get(a.id).y+=dy/d*f;forces.get(b.id).x-=dx/d*f;forces.get(b.id).y-=dy/d*f;}
      for(const p of positions){if(p.id===selected)continue;const f=forces.get(p.id);p.x=Math.max(45,Math.min(width-45,p.x+f.x*5));p.y=Math.max(45,Math.min(440,p.y+f.y*5));}
    }
    // Reserve space for both label lines, including at desktop widths.
    const cap=width<500?22:29;
    const bounds=p=>{const w=Math.min(cap,byId.get(p.id).qualified_name.length)*8.5,x=p.id===selected?p.x-w/2:p.x>center+10?p.x-18-w:p.x+18;return {x,right:x+w,y:p.y+(p.id===selected?-42:-14)};};
    for(let pass=0;pass<30;pass++)for(let i=0;i<positions.length;i++)for(let j=i+1;j<positions.length;j++){
      const a=positions[i],b=positions[j];if(!labeled.has(a.id)||!labeled.has(b.id))continue;const aa=bounds(a),bb=bounds(b);
      if(aa.x<bb.right+12&&aa.right+12>bb.x&&Math.abs(aa.y-bb.y)<44){
        const move=b.id===selected?a:b,other=move===a?bb:aa,own=move===a?aa:bb;
        const direction=own.y>=other.y?1:-1,delta=(44-Math.abs(own.y-other.y))*direction;
        move.y=Math.max(45,Math.min(455,move.y+delta));
      }
    }
    transform={x:0,y:0,scale:1};
    svg.innerHTML=`<defs><pattern id="fn-grid" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".7" fill="#273447"/></pattern><marker id="fn-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0,0 L10,5 L0,10" fill="#93a4bc"/></marker></defs><rect width="${width}" height="500" fill="url(#fn-grid)"/><g id="function-world">${links.map((e,i)=>`<path data-fn-edge="${i}" class="function-edge ${esc(e.kind)}" marker-end="url(#fn-arrow)"><title>${esc(byId.get(e.source).qualified_name)} → ${esc(byId.get(e.target).qualified_name)} · ${esc(RepomapDiagnostics.labels[e.kind])} · ${e.count} sites</title></path>`).join('')}${positions.map(p=>{const s=byId.get(p.id),color=p.id===selected?'selected':incomingSet.has(p.id)&&outgoingSet.has(p.id)?'both':incomingSet.has(p.id)?'caller':'dependency',left=p.x>center+10,compact=width<500,cap=compact?22:29,label=s.qualified_name.length>cap?s.qualified_name.slice(0,cap-1)+'…':s.qualified_name,anchor=p.id===selected?'middle':left?'end':'start',labelX=p.id===selected?0:left?-18:18;return `<g class="function-node ${color} ${labeled.has(p.id)?'':'quiet'} kind-${esc(s.kind)}" role="button" tabindex="0" aria-label="Explore ${esc(s.qualified_name)} in ${esc(s.file)}" data-function="${esc(p.id)}" aria-pressed="${p.id===selected}"><title>${esc(s.qualified_name)} · ${esc(s.file)}:${s.line}</title><circle class="function-halo" r="21"/><circle r="${p.id===selected?11:7}"/><text x="${labelX}" y="${p.id===selected?-28:-2}" text-anchor="${anchor}">${esc(label)}</text><text class="function-node-file" x="${labelX}" y="${p.id===selected?-11:15}" text-anchor="${anchor}">${esc(['endpoint','request','model','field','provider'].includes(s.kind)?s.kind:s.file.split('/').at(-1))} · L${s.line}</text></g>`;}).join('')}</g>`;
    draw();$('function-map-count').textContent=`Showing ${shown.length} of ${chosen.length} connected nodes at ${depth} ${depth===1?'hop':'hops'}${chosen.length>36?' · graph capped at 36 nodes; full impact paths below':''}${shown.length>labeled.size?' · hover or focus a distant node to reveal its name':''}.`;
    for(const key of ['neighbors','callers','dependencies'])$('function-'+key).setAttribute('aria-pressed',String(key===mode));
  }
  function draw(){
    const index=new Map(positions.map(p=>[p.id,p]));
    $('function-graph').querySelectorAll('[data-function]').forEach(el=>{const p=index.get(el.dataset.function);el.setAttribute('transform',`translate(${p.x},${p.y})`);});
    $('function-graph').querySelectorAll('[data-fn-edge]').forEach(el=>{const e=links[Number(el.dataset.fnEdge)],a=index.get(e.source),b=index.get(e.target),dx=b.x-a.x,dy=b.y-a.y,d=Math.max(1,Math.hypot(dx,dy));el.setAttribute('d',e.source===e.target?`M${a.x},${a.y-10} C${a.x+45},${a.y-60} ${a.x-45},${a.y-60} ${a.x-4},${a.y-10}`:`M${a.x+dx/d*14},${a.y+dy/d*14} L${b.x-dx/d*15},${b.y-dy/d*15}`);});
    $('function-world')?.setAttribute('transform',`translate(${transform.x},${transform.y}) scale(${transform.scale})`);
  }
  function point(event){const svg=$('function-graph'),p=svg.createSVGPoint();p.x=event.clientX;p.y=event.clientY;return p.matrixTransform(svg.getScreenCTM().inverse());}
  const svg=$('function-graph');
  svg.addEventListener('pointerdown',event=>{if(event.button!==0)return;const p=point(event),id=event.target.closest('[data-function]')?.dataset.function;drag={id,x:p.x,y:p.y,startX:p.x,startY:p.y};moved=false;svg.setPointerCapture(event.pointerId);});
  svg.addEventListener('pointermove',event=>{if(!drag)return;const p=point(event),dx=p.x-drag.x,dy=p.y-drag.y;if(Math.hypot(p.x-drag.startX,p.y-drag.startY)>4)moved=true;if(drag.id){const node=positions.find(n=>n.id===drag.id);node.x+=dx/transform.scale;node.y+=dy/transform.scale;}else{transform.x+=dx;transform.y+=dy;}drag.x=p.x;drag.y=p.y;draw();});
  svg.addEventListener('pointerup',event=>{const id=drag?.id;drag=null;if(!moved&&id)select(id);svg.releasePointerCapture(event.pointerId);});
  svg.addEventListener('pointercancel',()=>{drag=null;});
  svg.addEventListener('wheel',event=>{event.preventDefault();const p=point(event),old=transform.scale,next=Math.max(.35,Math.min(3,old*(event.deltaY<0?1.12:.88)));transform.x=p.x-(p.x-transform.x)*next/old;transform.y=p.y-(p.y-transform.y)*next/old;transform.scale=next;draw();},{passive:false});
  $('view-functions').addEventListener('click',event=>{const target=event.target.closest('[data-function]');if(target&&!target.closest('svg'))select(target.dataset.function);if(event.target.closest('#function-all-paths')){showAllPaths=true;render();}});
  svg.addEventListener('keydown',event=>{const node=event.target.closest('[data-function]');if(node&&['Enter',' '].includes(event.key)){event.preventDefault();select(node.dataset.function);}});
  $('function-search').addEventListener('input',()=>{listLimit=120;renderList();});$('function-all-files').addEventListener('change',renderList);$('function-more').addEventListener('click',()=>{listLimit+=120;renderList();});
  $('function-depth').addEventListener('change',()=>{if(selected)renderGraph();});for(const key of ['function-references','function-fullstack','function-tests'])$(key).addEventListener('change',()=>{if(selected)render();});
  for(const key of ['neighbors','callers','dependencies'])$('function-'+key).addEventListener('click',()=>{mode=key;renderGraph();});
  $('function-back').addEventListener('click',()=>{const previous=history.pop();if(previous)select(previous,false);});
  let lastWidth=0;
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(entries=>{const width=Math.round(entries[0].contentRect.width);if(width!==lastWidth){lastWidth=width;if(width&&selected&&!$('view-functions').hidden)renderGraph();}}).observe(svg);
  $('function-zoom-in').addEventListener('click',()=>{transform.scale=Math.min(3,transform.scale*1.2);draw();});$('function-zoom-out').addEventListener('click',()=>{transform.scale=Math.max(.35,transform.scale/1.2);draw();});$('function-reset').addEventListener('click',()=>{transform={x:0,y:0,scale:1};draw();});
  function handoff(){const s=byId.get(selected);if(!s)return [];return ['','## Function change context','',`${s.qualified_name} — ${s.file}:${s.line}`,s.signature,'','### Potential dependents','',...reach(selected,true).map(x=>'- '+x.path.map((id,i)=>byId.get(id).qualified_name+' ('+byId.get(id).file+':'+byId.get(id).line+')'+(i<x.edges.length?' — '+RepomapDiagnostics.labels[x.edges[i].kind]+' → ':'')).join('')),'',`${graph.unresolved_counts[selected]||0} unresolved calls inside this function. Static function and enabled diagnostic paths are review targets, not proof of breakage.`];}
  function selectDiagnostic(id,remember=true){$('function-fullstack').checked=true;select(id,remember);}
  return {install,setFile,select,selectDiagnostic,handoff,show:render};
}
