/* Function navigator and bounded, draggable connectivity graph. */
function RepomapFunctions({onSelect,sourceURL}) {
  const $=id=>document.getElementById(id),esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let atlas,graph,byId=new Map(),byFile=new Map(),incoming=new Map(),outgoing=new Map(),file='',selected='',mode='neighbors',history=[],listLimit=120,positions=[],links=[],transform={x:0,y:0,scale:1},drag=null,moved=false,showAllPaths=false;
  const active=e=>$('function-references').checked||e.kind==='call';
  const relation=(id,reverse)=>[...(reverse?incoming:outgoing).get(id)||[]].filter(active);
  const button=(id,label)=>`<button class="text-button" data-function="${esc(id)}">${esc(label||byId.get(id)?.qualified_name)}</button>`;
  const source=(s,line,label)=>{const n=atlas.nodes.find(n=>n.id===s.file),url=sourceURL(n,line);return url?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label||'L'+line)}</a>`:`<span>L${line}</span>`;};
  function reach(id,reverse){
    const result=[],seen=new Set([id]),queue=[{id,path:[id],distance:0}];
    for(let i=0;i<queue.length;i++)for(const edge of relation(queue[i].id,reverse)){
      const next=reverse?edge.source:edge.target;if(seen.has(next))continue;seen.add(next);
      const entry={id:next,distance:queue[i].distance+1,path:reverse?[next,...queue[i].path]:[...queue[i].path,next]};result.push(entry);queue.push(entry);
    }
    return result;
  }
  function install(value){
    atlas=value;graph=value.call_graph;file='';selected='';history=[];byId=new Map((graph?.symbols||[]).map(s=>[s.id,s]));byFile=new Map();incoming=new Map();outgoing=new Map();
    for(const s of byId.values()){if(!byFile.has(s.file))byFile.set(s.file,[]);byFile.get(s.file).push(s);}
    for(const items of byFile.values())items.sort((a,b)=>a.line-b.line||a.column-b.column);
    for(const e of graph?.edges||[]){if(!incoming.has(e.target))incoming.set(e.target,[]);if(!outgoing.has(e.source))outgoing.set(e.source,[]);incoming.get(e.target).push(e);outgoing.get(e.source).push(e);}
    $('function-empty').hidden=!!graph;$('function-browser').hidden=!graph;
    $('function-empty').textContent='This saved map contains file relationships only. Rescan the repository to add functions and method connections.';
    $('function-coverage').innerHTML=(graph?.coverage||[]).map(s=>`<p>${esc(s)}</p>`).join('');
    $('function-search').value='';$('function-all-files').checked=false;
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
    const all=$('function-all-files').checked,query=$('function-search').value.trim().toLowerCase(),items=all?[...byId.values()]:(byFile.get(file)||[]),functions=items.filter(s=>s.kind!=='module');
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
    $('function-summary').innerHTML=[[direct.length,'Direct callers / references'],[callers.length-direct.length,'Transitive dependents'],[files.size,'Files potentially affected']].map(([count,label])=>`<div><strong>${count}</strong><small>${label}</small></div>`).join('');
    const rows=(items,empty)=>items.length?items.map(x=>`<div class="function-link-row">${button(x.id)}<small>${esc(byId.get(x.id).file)} · ${x.distance===1?'Direct':x.distance+' hops'}</small>${x.distance>1?`<div class="function-path">${x.path.map(id=>esc(byId.get(id).qualified_name)).join(' → ')}</div>`:''}</div>`).join(''):`<p class="empty">${empty}</p>`;
    const count=showAllPaths?callers.length:20;
    $('function-connections').innerHTML=`<div class="function-connection-columns"><section><h3>Potential change impact <span>${callers.length}</span></h3>${rows(callers.slice(0,count),'No resolved caller paths. Check the unresolved calls and scanner limits before removing this definition.')}${callers.length>count?'<button id="function-all-paths">Show all '+callers.length+' dependent functions</button>':''}</section><section><h3>Direct dependencies <span>${deps.filter(x=>x.distance===1).length}</span></h3>${rows(deps.filter(x=>x.distance===1),'No direct dependencies resolved.')}</section></div>`;
    const evidence=[...relation(selected,true),...relation(selected,false)].filter((e,i,a)=>a.indexOf(e)===i);
    $('function-evidence').innerHTML=`<details><summary>${evidence.length} call and reference sites</summary>${evidence.map(e=>`<div class="function-evidence-row"><div>${button(e.source)} <span>→</span> ${button(e.target)}<small>${esc(e.kind)} · ${esc(e.expression)} · ${esc(e.resolution)}</small></div>${source(byId.get(e.source),e.line)}</div>`).join('')||'<p class="empty">No resolved sites for this definition.</p>'}</details>`;
    const unknown=graph.unresolved.filter(e=>e.source===selected),possible=graph.unresolved.filter(e=>e.source!==selected&&e.name===s.name).slice(0,30),total=graph.unresolved_counts[selected]||0;
    $('function-unknown').innerHTML=`<details class="function-uncertain"><summary>${total.toLocaleString()} unresolved calls in this function · ${possible.length}${possible.length===30?'+':''} sampled sites sharing its name</summary><p>These sites are outside the resolved graph. Names alone do not establish a connection. Samples are shown; unresolved calls never increase impact counts.</p>${unknown.map(e=>`<div class="function-unresolved"><code>${esc(e.expression)}</code> ${source(s,e.line)}<small>${esc(e.reason.replaceAll('-',' '))}</small></div>`).join('')}${total>unknown.length?`<p>Showing ${unknown.length} distinct examples of ${total} unresolved calls.</p>`:''}${possible.length?'<h3>Other sites needing a closer look</h3>':''}${possible.map(e=>`<div class="function-unresolved">${button(e.source)} · <code>${esc(e.expression)}</code> ${source(byId.get(e.source),e.line)}</div>`).join('')}<p>Dynamic dispatch, callbacks and excluded source can hide additional dependencies.</p></details>`;
    renderGraph(callers,deps);
  }
  function renderGraph(callers=reach(selected,true),deps=reach(selected,false)){
    const svg=$('function-graph'),width=Math.max(320,Math.min(900,svg.clientWidth||900)),center=width/2;
    svg.setAttribute('viewBox',`0 0 ${width} 500`);
    const depth=Number($('function-depth').value),incomingSet=new Set(callers.map(x=>x.id)),outgoingSet=new Set(deps.map(x=>x.id));
    const chosen=[...new Set([selected,...(mode!=='dependencies'?callers.filter(x=>x.distance<=depth).map(x=>x.id):[]),...(mode!=='callers'?deps.filter(x=>x.distance<=depth).map(x=>x.id):[])])];
    const shown=chosen.slice(0,36),visible=new Set(shown);
    positions=shown.map((id,i)=>{const angle=(i-1)*Math.PI*2/Math.max(1,shown.length-1)-Math.PI/2,radius=Math.min(180,width*.31)+(i%3)*8;return {id,x:i?center+Math.cos(angle)*radius:center,y:i?250+Math.sin(angle)*radius:250};});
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
    // Keep nearby labels legible in a narrow viewport without shrinking the text.
    if(width<500){
      const bounds=p=>{const w=Math.min(22,byId.get(p.id).qualified_name.length)*8.5,x=p.id===selected?p.x-w/2:p.x>center+10?p.x-18-w:p.x+18;return {x,right:x+w,y:p.y+(p.id===selected?-40:-14)};};
      for(let pass=0;pass<8;pass++)for(let i=0;i<positions.length;i++)for(let j=i+1;j<positions.length;j++){
        const a=positions[i],b=positions[j],aa=bounds(a),bb=bounds(b);
        if(aa.x<bb.right+8&&aa.right+8>bb.x&&Math.abs(aa.y-bb.y)<36){const move=b.id===selected?a:b;move.y=Math.max(45,Math.min(455,move.y+40));}
      }
    }
    transform={x:0,y:0,scale:1};
    svg.innerHTML=`<defs><pattern id="fn-grid" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".7" fill="#273447"/></pattern><marker id="fn-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0,0 L10,5 L0,10" fill="#93a4bc"/></marker></defs><rect width="${width}" height="500" fill="url(#fn-grid)"/><g id="function-world">${links.map((e,i)=>`<path data-fn-edge="${i}" class="function-edge ${e.kind==='reference'?'reference':''}" marker-end="url(#fn-arrow)"><title>${esc(byId.get(e.source).qualified_name)} → ${esc(byId.get(e.target).qualified_name)} · ${e.kind} · ${e.count} sites</title></path>`).join('')}${positions.map(p=>{const s=byId.get(p.id),color=p.id===selected?'selected':incomingSet.has(p.id)&&outgoingSet.has(p.id)?'both':incomingSet.has(p.id)?'caller':'dependency',left=p.x>center+10,compact=width<500,cap=compact?22:29,label=s.qualified_name.length>cap?s.qualified_name.slice(0,cap-1)+'…':s.qualified_name,anchor=p.id===selected&&compact?'middle':left?'end':'start',labelX=p.id===selected&&compact?0:left?-18:18;return `<g class="function-node ${color}" role="button" tabindex="0" aria-label="Explore ${esc(s.qualified_name)} in ${esc(s.file)}" data-function="${esc(p.id)}" aria-pressed="${p.id===selected}"><title>${esc(s.qualified_name)} · ${esc(s.file)}:${s.line}</title><circle class="function-halo" r="21"/><circle r="${p.id===selected?11:7}"/><text x="${labelX}" y="${compact&&p.id===selected?-28:-2}" text-anchor="${anchor}">${esc(label)}</text><text class="function-node-file" x="${labelX}" y="${compact&&p.id===selected?-11:15}" text-anchor="${anchor}">${esc(s.file.split('/').at(-1))} · L${s.line}</text></g>`;}).join('')}</g>`;
    draw();$('function-map-count').textContent=`Showing ${shown.length} of ${chosen.length} connected functions at ${depth} ${depth===1?'hop':'hops'}${chosen.length>36?' · graph capped at 36 nodes; full impact paths below':''}.`;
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
  $('function-depth').addEventListener('change',()=>{if(selected)renderGraph();});$('function-references').addEventListener('change',()=>{if(selected)render();});
  for(const key of ['neighbors','callers','dependencies'])$('function-'+key).addEventListener('click',()=>{mode=key;renderGraph();});
  $('function-back').addEventListener('click',()=>{const previous=history.pop();if(previous)select(previous,false);});
  let lastWidth=0;
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(entries=>{const width=Math.round(entries[0].contentRect.width);if(width!==lastWidth){lastWidth=width;if(width&&selected&&!$('view-functions').hidden)renderGraph();}}).observe(svg);
  $('function-zoom-in').addEventListener('click',()=>{transform.scale=Math.min(3,transform.scale*1.2);draw();});$('function-zoom-out').addEventListener('click',()=>{transform.scale=Math.max(.35,transform.scale/1.2);draw();});$('function-reset').addEventListener('click',()=>{transform={x:0,y:0,scale:1};draw();});
  function handoff(){const s=byId.get(selected);if(!s)return [];return ['','## Function change context','',`${s.qualified_name} — ${s.file}:${s.line}`,s.signature,'','### Potential dependents','',...reach(selected,true).map(x=>'- '+x.path.map(id=>byId.get(id).qualified_name+' ('+byId.get(id).file+':'+byId.get(id).line+')').join(' → ')),'',`${graph.unresolved_counts[selected]||0} unresolved calls inside this function. Static call/reference paths are review targets, not proof of breakage.`];}
  return {install,setFile,select,handoff,show:render};
}
