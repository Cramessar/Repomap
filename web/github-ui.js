/* Public repository search and cancellable scans. */
function RepomapGitHubUI({install,announce}) {
  const $=id=>document.getElementById(id),client=RepomapGitHub.createClient();
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let snapshot=null,task=null,worker=null,generation=0;
  const status=message=>$('repo-search-status').textContent=message;
  function busy(value){
    $('repo-query').disabled=value;$('run-repo-search').disabled=value;$('repo-directory').disabled=value;
    $('start-repo-scan').disabled=value;$('cancel-repo-task').hidden=!value;
    $('repo-results').querySelectorAll('button').forEach(b=>b.disabled=value);
  }
  function cancel(){generation++;task?.abort();task=null;worker?.terminate();worker=null;busy(false);$('scan-progress-wrap').hidden=true;status('Cancelled. Your current map is unchanged.');}
  function estimate(){
    if(!snapshot)return;
    try{const p=client.plan(snapshot,$('repo-directory').value);$('scan-estimate').textContent=p.problem||`${p.files.length.toLocaleString()} readable files · ${(p.bytes/1000000).toFixed(1)} MB · ${Object.values(p.excluded).reduce((a,b)=>a+b,0)} files excluded by type or size`; $('start-repo-scan').disabled=!!p.problem;}
    catch(error){$('scan-estimate').textContent=error.message;$('start-repo-scan').disabled=true;}
  }
  async function run(action){
    task?.abort();const controller=new AbortController();task=controller;const id=++generation;busy(true);
    try{await action(controller.signal,id);}catch(error){if(id!==generation)return;status(error.name==='AbortError'?'Cancelled. Your current map is unchanged.':error.message);}
    finally{if(id===generation){task=null;busy(false);estimate();$('scan-progress-wrap').hidden=true;}}
  }
  $('search-repos').addEventListener('click',()=>{$('repo-dialog').showModal();$('repo-query').focus();});
  $('close-repo-dialog').addEventListener('click',()=>{$('repo-dialog').close();});
  $('repo-dialog').addEventListener('close',()=>{if(task)cancel();$('search-repos').focus();});
  $('cancel-repo-task').addEventListener('click',()=>{cancel();estimate();});
  $('repo-directory').addEventListener('change',estimate);
  $('repo-search-form').addEventListener('submit',event=>{
    event.preventDefault();snapshot=null;$('repo-scope').hidden=true;$('repo-results').replaceChildren();
    run(async(signal,id)=>{
      status('Searching public GitHub repositories…');
      const results=await client.search($('repo-query').value,signal);if(id!==generation)return;
      status(results.length?`${results.length} ${results.length===1?'repository':'repositories'} found. Choose one to inspect its files.`:'No repositories found. Try an owner name or a more specific search.');
      $('repo-results').innerHTML=results.map(r=>`<article class="repo-result"><div><h3>${esc(r.full_name)}</h3><p>${esc(r.description||'No repository description.')}</p><small>${esc(r.language||'Mixed languages')} · ${Number(r.stargazers_count||0).toLocaleString()} stars${r.archived?' · Archived':''}</small></div><button data-repository="${esc(r.full_name)}">Inspect repository</button></article>`).join('');
    });
  });
  $('repo-results').addEventListener('click',event=>{
    const button=event.target.closest('[data-repository]');if(!button)return;
    run(async(signal,id)=>{
      status('Reading the default branch and file tree…');
      const value=await client.inspect(button.dataset.repository,signal);if(id!==generation)return;snapshot=value;
      $('scan-repo-name').textContent=value.repo.full_name;
      $('scan-revision').textContent=`${value.repo.default_branch} · pinned to ${value.revision.slice(0,12)}`;
      const dirs=value.tree.filter(f=>f.type==='tree'&&f.path.split('/').length<=3&&!f.path.split('/').some(p=>RepomapScan.SKIP.has(p)));
      $('repo-directory').innerHTML='<option value="">Entire repository</option>'+dirs.map(d=>`<option value="${esc(d.path)}">${esc(d.path)}</option>`).join('');
      $('repo-scope').hidden=false;estimate();status('Snapshot ready. Choose the scope, then build your map.');
      $('repo-scope').scrollIntoView({block:'nearest',behavior:'smooth'});
    });
  });
  function analyze(payload,signal){
    return new Promise((resolve,reject)=>{
      let url;
      try{
        const code=$('scan-core').textContent+'\n'+$('call-graph-core').textContent+'\n'+$('diagnostic-core').textContent+'\nonmessage = function(event) { try { const p=event.data; postMessage({atlas:RepomapScan.buildAtlas(p.files,p.repository,p.excluded)}); } catch(error) { postMessage({error:error.message}); } };';
        url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));worker=new Worker(url);
      }catch{if(url)URL.revokeObjectURL(url);reject(new Error('This browser blocked the analysis worker. Try another browser or use the local CLI.'));return;}
      const active=worker,timer=setTimeout(()=>{cleanup();reject(new Error('Analysis exceeded 90 seconds. Try a smaller directory.'));},90000);
      const abort=()=>{cleanup();reject(new DOMException('Cancelled','AbortError'));};
      function cleanup(){clearTimeout(timer);signal.removeEventListener('abort',abort);active.terminate();URL.revokeObjectURL(url);if(worker===active)worker=null;}
      signal.addEventListener('abort',abort,{once:true});
      active.onmessage=event=>{cleanup();event.data.error?reject(new Error(event.data.error)):resolve(event.data.atlas);};
      active.onerror=()=>{cleanup();reject(new Error('The browser could not analyze this snapshot. Try a smaller scope or use the CLI.'));};
      active.postMessage(payload);
    });
  }
  $('start-repo-scan').addEventListener('click',()=>{
    if(!snapshot)return;
    run(async(signal,id)=>{
      status('Downloading source from the pinned commit…');$('scan-progress-wrap').hidden=false;
      const payload=await client.scan(snapshot,$('repo-directory').value,{signal,onProgress:p=>{
        if(id!==generation)return;$('repo-progress').max=p.total;$('repo-progress').value=p.done;
        $('scan-progress-label').textContent=`${p.done} / ${p.total} files · ${(p.bytes/1000000).toFixed(1)} / ${(p.totalBytes/1000000).toFixed(1)} MB${p.path?' · '+p.path:''}`;
      }});
      if(id!==generation)return;status('Resolving file relationships and preparing your map…');
      const atlas=await analyze(payload,signal);if(id!==generation)return;
      install({atlas});task=null;$('repo-dialog').close();
      announce(`Mapped ${atlas.repository.name} at ${atlas.repository.revision.slice(0,8)}: ${atlas.nodes.length} files, ${atlas.edges.length.toLocaleString()} resolved relationships. See Scan details for exclusions and resolver limits.`);
    });
  });
}
