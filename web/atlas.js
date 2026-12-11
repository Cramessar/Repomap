/* Repomap Atlas. No framework or target-code execution. GitHub scans are explicit user actions. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const roles = {source:'#68e1e8', test:'#91d9b0', docs:'#bb9bff', config:'#f3c789', asset:'#adc1e0'};
  const icons = {source:'{ }', test:'✓', docs:'≡', config:'⚙', asset:'◐'};
  const runtime = edge => edge.kind !== 'links';
  let atlas, report, byId, selected, activeView = 'map', scope = 'overview', notes = {}, storageKey;
  let showAllEvidence = false, showAllUnresolved = false;

  function validate(value) {
    const a = value.atlas || value.report?.atlas || value;
    const fail = () => { throw new Error('This is not a supported Repomap Atlas report. Generate a new report with Repomap Atlas.'); };
    if (a?.schema !== 'repomap.atlas.v1' || !Array.isArray(a.nodes) || !Array.isArray(a.edges) || a.nodes.length > 4000 || a.edges.length > 100000) fail();
    const ids = new Set();
    for (const n of a.nodes) {
      if (typeof n.id !== 'string' || !n.id || ids.has(n.id) || typeof n.name !== 'string' || !Object.hasOwn(roles,n.role) || !Array.isArray(n.symbols)) fail();
      if (!Number.isFinite(n.lines) || !Number.isFinite(n.bytes) || typeof n.language !== 'string') fail();
      for (const symbol of n.symbols) if (typeof symbol.name !== 'string' || !Number.isInteger(symbol.line) || symbol.line < 1) fail();
      ids.add(n.id);
    }
    for (const e of a.edges) if (!ids.has(e.source) || !ids.has(e.target) || !Number.isInteger(e.line) || e.line < 1 || !['imports','dynamic_import','reexports','loads','styles','links','module','includes','manifest'].includes(e.kind) || typeof e.specifier !== 'string') fail();
    if (!a.repository || typeof a.repository.name !== 'string' || !a.limits || !a.excluded) fail();
    for (const key of ['entry_points','reading_path','unresolved','external_imports','notices']) if (!Array.isArray(a[key])) fail();
    for (const entry of [...a.entry_points, ...a.reading_path]) if (!entry || !ids.has(entry.file)) fail();
    for (const e of [...a.unresolved, ...a.external_imports]) if (!e || !ids.has(e.source) || typeof e.specifier !== 'string' || !Number.isInteger(e.line) || (e.candidates && (!Array.isArray(e.candidates) || e.candidates.some(p=>typeof p !== 'string')))) fail();
    for (const n of a.notices) if (!n || typeof n.file !== 'string' || typeof n.message !== 'string') fail();
    if (typeof a.excluded !== 'object' || Object.values(a.excluded).some(n=>!Number.isFinite(n))) fail();
    if(a.call_graph)RepomapCalls.validate(a.call_graph,ids);
    if(a.diagnostics)RepomapDiagnostics.validate(a.diagnostics,ids,a.call_graph);
    return a;
  }
  function announce(message) { $('notice').textContent = message; $('notice').hidden = false; }
  function sourceURL(node, line) {
    if (!atlas.repository.source_links || !node?.url || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/blob\/[a-f0-9]{40}\//.test(node.url)) return '';
    return node.url + (line ? '#L' + Number(line) : '');
  }
  function sourceAnchor(node, line, label) {
    const url = sourceURL(node, line);
    return url ? `<a class="line-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label || 'L' + line)}</a>` : `<span class="line-link">${esc(label || 'L' + line)}</span>`;
  }
  function fileButton(path, label, className = 'text-button') {
    return `<button class="${className}" data-file="${esc(path)}" title="${esc(path)}">${esc(label || path)}</button>`;
  }
  function install(value) {
    atlas = validate(value);
    functionView.install(atlas); diagnosticView.install(atlas);
    report = value.report || (value.atlas ? value : {atlas});
    byId = new Map(atlas.nodes.map(node => [node.id, node]));
    selected = atlas.entry_points[0]?.file || atlas.nodes[0]?.id || '';
    scope = 'overview'; showAllEvidence = false; showAllUnresolved = false;
    storageKey = 'repomap.notes.v1:' + (atlas.repository.url || atlas.repository.name) + ':' + (atlas.repository.subdir || '') + ':' + (atlas.repository.revision || 'local');
    try { notes = JSON.parse(localStorage.getItem(storageKey) || '{}'); if (!notes || Array.isArray(notes) || typeof notes !== 'object') notes = {}; } catch { notes = {}; }
    const name = atlas.repository.name.split(' / ').at(-1);
    document.title = name + ' · Repomap Atlas';
    $('repo-name').textContent = name;
    $('side-name').textContent = name;
    $('side-revision').textContent = atlas.repository.revision ? atlas.repository.revision.slice(0,8) + (atlas.repository.dirty ? ' · modified' : ' · snapshot') : 'local snapshot';
    $('repo-link').hidden = !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(atlas.repository.url || '');
    if (!$('repo-link').hidden) $('repo-link').href = atlas.repository.url;
    const stats = [[atlas.nodes.length,'Readable files','▤',''],[atlas.edges.length,'File relationships','↗','cyan'],[atlas.call_graph?atlas.call_graph.symbols.filter(s=>s.kind!=='module').length:atlas.entry_points.length,atlas.call_graph?'Functions & methods':'Entry candidates','⌁','purple'],[atlas.unresolved.length,'Unresolved references','◎',atlas.unresolved.length ? 'amber':'']];
    $('stats').innerHTML = stats.map(([n,label,icon,color]) => `<div class="stat ${color}"><span class="stat-icon" aria-hidden="true">${icon}</span><strong>${n.toLocaleString()}</strong><small>${label}</small></div>`).join('');
    $('search').value = ''; $('role-filter').value = 'all';
    $('impact-target').innerHTML = atlas.nodes.map(n => `<option value="${esc(n.id)}">${esc(n.id)}</option>`).join('');
    const date = new Date(atlas.generated_at);
    $('scan-stamp').textContent = (Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'})) + ' · Static analysis';
    renderReading(); renderDetails(); renderSelection(); setView('map');
  }
  function renderFiles() {
    const term = $('search').value.trim().toLowerCase(), role = $('role-filter').value;
    const files = atlas.nodes.filter(n => (role === 'all' || n.role === role) && n.id.toLowerCase().includes(term));
    $('file-count').textContent = `${files.length} / ${atlas.nodes.length}`;
    $('files').innerHTML = files.length ? files.map(n => `<button class="file-button ${n.id === selected ? 'active':''}" data-file="${esc(n.id)}" aria-pressed="${n.id === selected}" title="${esc(n.id)}"><span class="file-icon role-${n.role}" aria-hidden="true">${icons[n.role]}</span><span class="file-meta"><span class="file-name">${esc(n.name)}</span>${n.directory && n.directory !== '.' ? `<small>${esc(n.directory)}</small>`:''}</span></button>`).join('') : '<p class="empty">No files match. Try a shorter name or another filter.</p>';
  }
  function renderSelection() {
    renderFiles(); renderGraph(); renderEvidence(); renderInspector(); renderImpact();
    $('impact-target').value = selected;
    functionView.setFile(selected);
  }
  function selectFile(path, functionId=null) {
    if (!byId.has(path)) return;
    const focusRegion = document.activeElement?.closest('#files, #graph')?.id;
    selected = path; showAllEvidence = false; renderSelection(); functionView.setFile(path,functionId);
    if(focusRegion) [...$(focusRegion).querySelectorAll('[data-file]')].find(el=>el.dataset.file===path)?.focus({preventScroll:true});
  }
  function setView(view, focus = false) {
    activeView = view;
    document.querySelector('.workbench').classList.toggle('function-mode',['functions','diagnostics'].includes(view));
    document.querySelectorAll('[data-view]').forEach(tab => {
      const isActive = tab.dataset.view === view;
      tab.setAttribute('aria-selected', String(isActive)); tab.tabIndex = isActive ? 0 : -1;
      $('view-' + tab.dataset.view).hidden = !isActive;
      if (isActive && focus) tab.focus();
    });
    if(view==='functions')functionView.show();
    if(view==='diagnostics')diagnosticView.show();
  }
  function renderGraph() {
    const includeLinks = $('show-links').checked;
    const allEdges = atlas.edges.filter(e => includeLinks || runtime(e));
    let groups, headings, visible;
    if (scope === 'focus') {
      const incoming = [...new Set(allEdges.filter(e => e.target === selected).map(e => e.source))].sort();
      const outgoing = [...new Set(allEdges.filter(e => e.source === selected).map(e => e.target))].sort();
      const inSet = new Set(incoming.slice(0,6));
      // Cyclic peers appear once; both arrows remain visible.
      groups = [incoming.slice(0,6), selected ? [selected]:[], outgoing.filter(p => !inSet.has(p)).slice(0,6)];
      visible = groups.flat();
      const total = new Set([...incoming, selected, ...outgoing].filter(Boolean)).size;
      $('map-count').textContent = `${visible.length} of ${total} files in this neighborhood`;
      headings = ['REFERENCED BY', 'SELECTED FILE', 'DEPENDS ON'];
    } else {
      const ranked = [...atlas.nodes].sort((a,b) => (b.incoming+b.outgoing)-(a.incoming+a.outgoing) || a.id.localeCompare(b.id));
      visible = [...new Set([selected, ...atlas.reading_path.map(step=>step.file), ...ranked.map(n => n.id)].filter(Boolean))];
      const primary = new Set(atlas.entry_points.slice(0,3).map(e => e.file));
      groups = [[],[],[],[]];
      visible.forEach(path => {const n = byId.get(path); groups[n.role === 'docs' ? 0 : primary.has(path) ? 1 : n.role === 'source' ? 2 : 3].push(path);});
      groups = groups.map(group => group.slice(0,6).sort());
      visible = groups.flat();
      $('map-count').textContent = `${visible.length} of ${atlas.nodes.length} files${visible.length < atlas.nodes.length ? ' · representative overview':''}`;
      headings = ['CONTEXT', 'ENTRY CANDIDATES', 'IMPLEMENTATION', 'CHECKS & SUPPORT'];
    }
    $('scope-overview').setAttribute('aria-pressed', String(scope === 'overview'));
    $('scope-focus').setAttribute('aria-pressed', String(scope === 'focus'));
    const colWidth = scope === 'focus' ? 260 : 210, width = colWidth * groups.length, nodeWidth = colWidth - 40;
    const rows = Math.max(3,...groups.map(g => g.length)), height = Math.max(335, rows * 86 + 64);
    const positions = new Map();
    groups.forEach((group,col) => group.forEach((path,row) => positions.set(path,{x:col*colWidth+20, y:62+row*86 + (scope === 'focus' && col===1 ? Math.max(0,(rows-1)*43):0)})));
    const inView = new Set(visible), grouped = new Map();
    allEdges.filter(e => inView.has(e.source) && inView.has(e.target)).forEach(e => {
      const key=JSON.stringify([e.source,e.target,e.kind]);
      if(grouped.has(key))grouped.get(key).count++; else grouped.set(key,{...e,count:1});
    });
    const edges=[...grouped.values()];
    const svg = $('graph'); svg.setAttribute('viewBox',`0 0 ${width} ${height}`);
    svg.style.minHeight = Math.min(height, 500) + 'px';
    const paths = edges.slice(0,500).map(e => {
      const a = positions.get(e.source), b = positions.get(e.target), forward = a.x < b.x;
      let x1 = a.x + (forward ? nodeWidth : 0), x2 = b.x + (forward ? 0 : nodeWidth), y1 = a.y+31, y2=b.y+31;
      let d;
      if (a.x === b.x) {x1 = a.x+nodeWidth; x2=x1; d=`M${x1},${y1} C${x1+27},${y1} ${x2+27},${y2} ${x2},${y2}`;}
      else if(Math.abs(a.x-b.x)>colWidth) {const step=forward?15:-15, lane=43;d=`M${x1},${y1} C${x1+step},${y1} ${x1+step},${lane} ${x1+step},${lane} L${x2-step},${lane} C${x2-step},${lane} ${x2-step},${y2} ${x2},${y2}`;}
      else {const bend=Math.max(35,Math.abs(x2-x1)*.45); d=`M${x1},${y1} C${x1+(forward?bend:-bend)},${y1} ${x2+(forward?-bend:bend)},${y2} ${x2},${y2}`;}
      const highlight=e.source===selected||e.target===selected;
      return `<path d="${d}" class="graph-edge ${highlight?'highlight':''} ${e.kind==='links'?'doc':''}" marker-end="url(#${highlight?'arrow-selected':'arrow'})"><title>${esc(e.source)} → ${esc(e.target)} · ${esc(e.kind)} · ${e.count} reference${e.count===1?'':'s'} · first at L${e.line}</title></path>`;
    }).join('');
    const nodes = visible.map(path => {
      const n = byId.get(path), p=positions.get(path), max=scope==='focus'?24:19;
      const title=n.name.length>max?n.name.slice(0,max-1)+'…':n.name;
      const dir=n.directory==='.'?'repository root':n.directory;
      return `<g class="graph-node ${path===selected?'selected':''}" role="button" tabindex="0" aria-label="Select ${esc(path)}" aria-pressed="${path===selected}" data-file="${esc(path)}" transform="translate(${p.x},${p.y})"><title>${esc(path)}</title><rect width="${nodeWidth}" height="64" rx="8"/><circle cx="13" cy="15" r="2.5" style="fill:${roles[n.role]}"/><text x="22" y="18" class="node-role">${n.role.toUpperCase()}${path===selected?' / SELECTED':''}</text><text x="12" y="36">${esc(title)}</text><text x="12" y="51" class="node-directory">${esc(dir.length>max+3?dir.slice(0,max+2)+'…':dir)}</text></g>`;
    }).join('');
    svg.innerHTML=`<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#6d829e"/></marker><marker id="arrow-selected" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#68e1e8"/></marker></defs>${headings.map((title,i)=>`<text class="graph-col-title" x="${i*colWidth+22}" y="29">${title}</text>`).join('')}${paths}${nodes}${visible.length?'':`<text x="24" y="95" fill="#a4b0c2" font-size="14">No supported readable files were found.</text>`}`;
    if(edges.length>500) $('map-count').textContent+=' · first 500 edges drawn';
  }
  function edgeRow(e) {
    return `<div class="edge-row"><div class="edge-main"><div class="edge-paths">${fileButton(e.source)}<span aria-hidden="true">→</span>${fileButton(e.target)}</div><p class="edge-sub">${esc(e.kind.replace('_',' '))} · ${esc(e.specifier)} · ${esc(e.method || 'static')}</p></div>${sourceAnchor(byId.get(e.source),e.line)}</div>`;
  }
  function renderEvidence() {
    const edges=atlas.edges.filter(e=>(e.source===selected||e.target===selected)&&($('show-links').checked||runtime(e)));
    $('evidence-count').textContent = edges.length + ' for selected file';
    $('evidence').innerHTML=edges.length ? edges.slice(0,showAllEvidence?edges.length:12).map(edgeRow).join('') + (edges.length>12&&!showAllEvidence?'<button class="more" id="more-evidence">Show all '+edges.length+' relationships</button>':'') : '<div class="empty">No resolved relationships in this view. Try including documentation links, or inspect Scan details for unresolved references.</div>';
  }
  function renderInspector() {
    const n=byId.get(selected); $('note-section').hidden=!n;
    if(!n){$('inspector').innerHTML='<p class="empty">Open a report with supported files to begin.</p>';return;}
    const inbound=[...new Set(atlas.edges.filter(e=>runtime(e)&&e.target===selected).map(e=>e.source))];
    const outbound=[...new Set(atlas.edges.filter(e=>runtime(e)&&e.source===selected).map(e=>e.target))];
    const callable=(atlas.call_graph?.symbols||[]).filter(s=>s.file===selected&&s.kind!=='module');
    const symbols=n.symbols.slice(0,8).map(s=>`<div class="symbol-row"><span>${esc(s.name)}</span>${sourceAnchor(n,s.line)}</div>`).join('');
    $('inspector').innerHTML=`<span class="file-badge role-${n.role}">● ${n.role}</span><h2>${esc(n.name)}</h2><div class="inspector-path">${esc(n.id)}</div>${sourceURL(n)?sourceAnchor(n,null,'Open source'):'<small>Source permalink unavailable for this snapshot.</small>'}<div class="file-facts"><div><strong>${n.lines.toLocaleString()}</strong><small>LINES</small></div><div><strong>${esc(n.language)}</strong><small>LANGUAGE</small></div><div><strong>${inbound.length}</strong><small>REFERENCED BY</small></div><div><strong>${outbound.length}</strong><small>DEPENDS ON</small></div></div><div class="inspector-actions"><button id="inspect-focus">Focus map</button><button id="inspect-impact">Trace impact</button></div>${callable.length?`<div class="inspector-section"><h3>Functions & methods <small>(${callable.length})</small></h3><button class="browse-functions" data-open-functions="${esc(selected)}">Browse all ${callable.length} functions</button>${callable.slice(0,5).map(s=>`<div class="symbol-row"><button class="text-button" data-select-function="${esc(s.id)}">${esc(s.qualified_name)}</button>${sourceAnchor(n,s.line)}</div>`).join('')}</div>`:''}${symbols?`<div class="inspector-section"><h3>Definitions <small>(${n.symbols.length})</small></h3>${symbols}${n.symbols.length>8?`<details><summary><small>${n.symbols.length-8} more definitions</small></summary>${n.symbols.slice(8).map(s=>`<div class="symbol-row"><span>${esc(s.name)}</span>${sourceAnchor(n,s.line)}</div>`).join('')}</details>`:''}</div>`:''}<div class="inspector-section"><h3>Direct dependents</h3>${inbound.length?inbound.slice(0,8).map(path=>fileButton(path,path,'connection-button')).join(''):'<small>No resolved dependents.</small>'}${inbound.length>8?`<small>+${inbound.length-8} more · see Change impact</small>`:''}</div>`;
    $('file-note').value=typeof notes[selected]==='string'?notes[selected]:'';
    $('note-status').textContent='Notes stay in this browser. Export to share.';
  }
  function renderReading() {
    $('reading-path').innerHTML = atlas.reading_path.length ? atlas.reading_path.map((step,i)=>`<article class="reading-step"><span class="step-number">${String(i+1).padStart(2,'0')}</span><div>${fileButton(step.file)}<p>${esc(step.reason)}</p></div><button data-explore="${esc(step.file)}">Explore</button></article>`).join('') : '<div class="empty">No reading path could be suggested. Start with the file explorer.</div>';
  }
  function impact(path) {
    const reverse=new Map(); atlas.edges.filter(runtime).forEach(e=>{if(!reverse.has(e.target))reverse.set(e.target,new Set());reverse.get(e.target).add(e.source);});
    const seen=new Set([path]), queue=[{file:path,path:[path],distance:0}], result=[];
    for(let i=0;i<queue.length;i++) for(const parent of [...(reverse.get(queue[i].file)||[])].sort()) {
      if(seen.has(parent))continue;seen.add(parent);
      const entry={file:parent,path:[parent,...queue[i].path],distance:queue[i].distance+1};result.push(entry);queue.push(entry);
    }
    return result;
  }
  function renderImpact() {
    const items=impact(selected), direct=items.filter(x=>x.distance===1).length, tests=items.filter(x=>byId.get(x.file).role==='test').length;
    $('impact-summary').innerHTML=[[direct,'Direct dependents'],[items.length-direct,'Transitive dependents'],[tests,'Reachable test files']].map(([count,label])=>`<div><strong>${count}</strong><small>${label}</small></div>`).join('');
    $('impact-list').innerHTML=items.length?items.map(item=>`<article class="impact-row"><header>${fileButton(item.file)}<span class="tag">${item.distance===1?'Direct':item.distance+' hops'}${byId.get(item.file).role==='test'?' · test':''}</span></header><div class="impact-trail">${item.path.map((path,i)=>fileButton(path)+(i<item.path.length-1?' <span>→</span> ':'')).join('')}</div></article>`).join(''):'<div class="empty">No dependents were resolved for this file. That does not prove a change is isolated; check unresolved references and runtime behavior.</div>';
  }
  function renderDetails() {
    const r=atlas.repository, list=atlas.unresolved.slice(0,showAllUnresolved?atlas.unresolved.length:30);
    const exclusions=Object.entries(atlas.excluded).map(([key,value])=>`${esc(key.replaceAll('_',' '))}: ${Number(value)}`).join(' · ');
    $('scan-details').innerHTML=`<article class="detail-card"><h3>Snapshot provenance</h3><dl><dt>Repository</dt><dd>${esc(r.url||r.name)}</dd><dt>Revision</dt><dd>${esc(r.revision||'Not a Git checkout')}</dd><dt>Directory</dt><dd>${esc(r.subdir||'Repository root')}</dd><dt>Working tree</dt><dd>${r.dirty?'Modified · source permalinks disabled':'No modifications detected'}</dd><dt>Source links</dt><dd>${r.source_links?'Pinned to this commit':'Unavailable'}</dd></dl></article><article class="detail-card"><h3>What this map can tell you</h3><p>${esc(atlas.limits.python)}</p><p>${esc(atlas.limits.javascript)}</p><p>${esc(atlas.limits.native || '')}</p><p>${esc(atlas.limits.other)}</p><details><summary>Scan boundaries</summary><p>Up to ${Number(atlas.limits.max_files).toLocaleString()} readable files, ${Number(atlas.limits.max_bytes).toLocaleString()} bytes per file. Generated, dependency, and version-control directories are skipped. Symlinks are not followed. ${r.scan_mode ? 'Browser scans use built-in exclusions; .repomapignore is supported by the CLI only.' : 'Use .repomapignore for additional exclusions.'} Conventional filenames are classified heuristically.</p><p>${exclusions||'No file exclusions recorded.'}</p><p>Reports include paths, import specifiers, and definition names; inspect before sharing a private repository scan. Source text is not embedded.</p></details></article><article class="detail-card"><h3>${atlas.unresolved.length} unresolved local references</h3><p>Unresolved means the static resolver could not identify one local target. It can indicate an alias, generated file, excluded file, or unsupported syntax; it is not automatically a broken import.</p>${list.map(e=>`<div class="unresolved-row">${fileButton(e.source)} ${sourceAnchor(byId.get(e.source),e.line)}<small>${esc(e.specifier)} · ${esc(e.reason)}</small>${e.candidates?.length?`<small>Candidates: ${esc(e.candidates.join(', '))}</small>`:''}</div>`).join('')}${atlas.unresolved.length>30&&!showAllUnresolved?'<button class="more" id="more-unresolved">Show all unresolved references</button>':''}</article><article class="detail-card"><h3>${atlas.external_imports.length} bare or external imports</h3><p>These are outside the resolved local graph. Package imports, undeclared JavaScript aliases, and Python paths absent from the module index are included here. Dependency installation and runtime resolution are not attempted.</p><details><summary>Inspect import evidence</summary>${atlas.external_imports.slice(0,100).map(e=>`<div class="unresolved-row">${fileButton(e.source)} ${sourceAnchor(byId.get(e.source),e.line)}<small>${esc(e.specifier)}</small></div>`).join('')}${atlas.external_imports.length>100?'<p>First 100 shown. The JSON report contains the full inventory.</p>':''}</details></article>${atlas.notices.length?`<article class="detail-card"><h3>Parser notices</h3>${atlas.notices.map(n=>`<p>${n.file?`${esc(n.file)}:${Number(n.line)} — `:""}${esc(n.message)}</p>`).join('')}</article>`:''}<article class="detail-card"><h3>Scan another repository</h3><p>Choose <strong>Search GitHub</strong> to scan a public repository here. For private repositories or Python import analysis, run Repomap locally, then choose <strong>Open report</strong> to load its JSON. The browser reads the file on your device; it does not upload it.</p><p><code>python repomap.py /path/to/repo -o /path/to/reports</code></p><p>AI summaries and older heuristic analyses remain opt-in or available in the CLI reports. This explorer uses the static Atlas graph.</p></article>`;
  }
  function exportHandoff() {
    const r=atlas.repository;
    const lines=[`# ${r.name} — Repomap handoff`,'',`Source: ${r.url||'Local directory'}`,`Revision: ${r.revision||'Unversioned'}${r.dirty?' (modified)':''}`,`Directory: ${r.subdir||'root'}`,'','## Suggested reading path','',...atlas.reading_path.map((s,i)=>`${i+1}. ${s.file} — ${s.reason}`),'','## Selected change context','',`File: ${selected||'(none)'}`,'',...impact(selected).map(x=>`- ${x.path.join(' → ')} (${x.distance} hop${x.distance===1?'':'s'})`),'','Static dependency reachability only; not runtime impact or measured test coverage.','','## Notes',''];
    const entries=Object.entries(notes).filter(([path,note])=>byId.has(path)&&typeof note==='string'&&note.trim());
    if(activeView==='functions')lines.push(...functionView.handoff());
    lines.push(...diagnosticView.handoff());
    lines.push(...entries.flatMap(([path,note])=>[`### ${path}`,'',note,'']));
    if(!entries.length)lines.push('No notes added.');
    const blob=new Blob([lines.join('\n')],{type:'text/markdown;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='repomap-handoff.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);announce('Handoff exported with the reading path, selected change context, and your notes.');
  }

  document.addEventListener('click',event=>{
    const symbol=event.target.closest('[data-select-function]');if(symbol){functionView.select(symbol.dataset.selectFunction);setView('functions');return;}
    const functions=event.target.closest('[data-open-functions]');if(functions){selectFile(functions.dataset.openFunctions);setView('functions');return;}
    const openFile=event.target.closest('[data-open-function-file]');if(openFile){selectFile(openFile.dataset.openFunctionFile);scope='focus';renderGraph();setView('map');return;}
    const file=event.target.closest('[data-file]'); if(file){selectFile(file.dataset.file);return;}
    const explore=event.target.closest('[data-explore]');if(explore){selectFile(explore.dataset.explore);scope='focus';renderGraph();setView('map');return;}
    const tab=event.target.closest('[data-view]');if(tab){setView(tab.dataset.view);return;}
    if(event.target.closest('#inspect-focus')){scope='focus';renderGraph();setView('map');}
    if(event.target.closest('#inspect-impact'))setView('impact');
    if(event.target.closest('#more-evidence')){showAllEvidence=true;renderEvidence();}
    if(event.target.closest('#more-unresolved')){showAllUnresolved=true;renderDetails();}
  });
  document.addEventListener('keydown',event=>{
    if($('repo-dialog').open || event.target.closest('input,textarea,select'))return;
    if(event.key==='/'){event.preventDefault();document.querySelector('.sidebar').classList.add('open');$('toggle-files').setAttribute('aria-expanded','true');$('search').focus();}
    if(event.target.matches('.graph-node')&&['Enter',' '].includes(event.key)){event.preventDefault();selectFile(event.target.dataset.file);}
    if(event.target.matches('[role=tab]')){
      const views=['map','functions','diagnostics','reading','impact','details'],index=views.indexOf(activeView);
      if(['ArrowRight','ArrowLeft','Home','End'].includes(event.key)){event.preventDefault();setView(event.key==='Home'?'map':event.key==='End'?'details':views[(index+(event.key==='ArrowRight'?1:5))%6],true);}
    }
  });
  $('search').addEventListener('input',renderFiles);$('role-filter').addEventListener('change',renderFiles);
  $('show-links').addEventListener('change',()=>{renderGraph();renderEvidence();});
  $('scope-overview').addEventListener('click',()=>{scope='overview';renderGraph();});
  $('scope-focus').addEventListener('click',()=>{scope='focus';renderGraph();});
  $('impact-target').addEventListener('change',event=>selectFile(event.target.value));
  $('toggle-files').addEventListener('click',()=>{const open=document.querySelector('.sidebar').classList.toggle('open');$('toggle-files').setAttribute('aria-expanded',String(open));});
  $('file-note').addEventListener('input',event=>{
    notes[selected]=event.target.value;
    try{localStorage.setItem(storageKey,JSON.stringify(notes));$('note-status').textContent='Saved in this browser.';}catch{$('note-status').textContent='Browser storage unavailable. Export your handoff to keep this note.';}
  });
  $('load-report').addEventListener('click',()=>$('report-file').click());
  $('report-file').addEventListener('change',async event=>{
    const file=event.target.files[0];if(!file)return;
    try{if(file.size>50_000_000)throw new Error('Choose a report smaller than 50 MB. Scan a subdirectory for a smaller report.');const value=JSON.parse(await file.text());validate(value);install(value);announce('Opened '+atlas.repository.name+' locally.');}catch(error){announce(error instanceof SyntaxError?'That file is not valid JSON. Choose a Repomap JSON report.':error.message);}
    event.target.value='';
  });
  $('export-notes').addEventListener('click',exportHandoff);
  $('download-map').addEventListener('click',()=>{
    if(!atlas)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify({atlas},null,2)],{type:'application/json'})),a=document.createElement('a');
    a.href=url;a.download=atlas.repository.name.replace(/[^a-z0-9-]/gi,'-')+'-repomap.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);announce('Saved the current map. Reopen it with Open report.');
  });
  const functionView=RepomapFunctions({onSelect:s=>selectFile(s.file,s.id),sourceURL});
  const diagnosticView=RepomapDiagnosticUI({onTrace:id=>{setView('functions');functionView.selectDiagnostic(id);},sourceURL,announce});
  RepomapGitHubUI({install,announce});
  try{
    install(JSON.parse($('atlas-data').textContent));
    const params=new URLSearchParams(location.search),file=params.get('file'),id=params.get('function'),view=params.get('view');
    if(file&&byId.has(file))selectFile(file);
    if(id&&RepomapDiagnostics.merge(atlas).symbols.some(s=>s.id===id))functionView.selectDiagnostic(id,false);
    if(['map','functions','diagnostics','reading','impact','details'].includes(view))setView(view);
  }catch(error){announce(error.message);}
})();
