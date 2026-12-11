/* Public GitHub transport. No sign-in, credentials, target execution, or uploads. */
(function(root,factory){
  const api=factory(typeof module==='object'&&module.exports?require('./scan-core.js'):root.RepomapScan);
  if(typeof module==='object'&&module.exports)module.exports=api;else root.RepomapGitHub=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(core){
  'use strict';
  const LIMITS={files:800,fileBytes:512000,totalBytes:32000000,concurrency:6};
  const SHA=/^[a-f0-9]{40}$/;
  function repoName(input){
    let value=input.trim().replace(/\/$/,'').replace(/\.git$/,'');
    if(/^https?:\/\//i.test(value)){
      let u;try{u=new URL(value);}catch{throw new Error('Use a GitHub repository URL, owner/repo, or search words.');}
      if(u.protocol!=='https:'||u.host!=='github.com'||u.username||u.password||u.search||u.hash)throw new Error('Use a public https://github.com/owner/repo URL.');
      value=u.pathname.slice(1);
    }
    if(/^[\w.-]+\/[\w.-]+$/.test(value)&&value.split('/').every(p=>p!=='.'&&p!=='..'))return value;
    if(value.includes('/')||/^[a-z]+:/i.test(value))throw new Error('Paste the repository root, such as https://github.com/larpcity/larp.');
    return null;
  }
  const encodePath=path=>path.split('/').map(encodeURIComponent).join('/');
  function createClient(fetcher=globalThis.fetch.bind(globalThis)){
    async function request(url,signal,raw=false){
      const controller=new AbortController(),abort=()=>controller.abort();
      if(signal?.aborted)throw new DOMException('Cancelled','AbortError');
      signal?.addEventListener('abort',abort,{once:true});
      const timer=setTimeout(abort,30000);
      try{
        const response=await fetcher(url,{signal:controller.signal,credentials:'omit',headers:raw?{}:{Accept:'application/vnd.github+json'}});
        if(!response.ok){
          if(response.status===403||response.status===429){const reset=Number(response.headers.get('x-ratelimit-reset'));const when=reset?` Try again after ${new Date(reset*1000).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}.`:' Try again later.';throw new Error('GitHub’s public request limit was reached.'+when+' Saved reports still work offline.');}
          if(response.status===404)throw new Error('Repository or file not found. Use a public repository; private repositories need a local CLI scan.');
          throw new Error(`GitHub returned ${response.status}. Retry when the connection is available.`);
        }
        if(!raw)return await response.json();
        const chunks=[];let size=0;
        if(response.body?.getReader){const reader=response.body.getReader();while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>LIMITS.fileBytes){await reader.cancel();throw new Error('A file exceeded the scan limit. Choose a smaller scope or use the CLI.');}chunks.push(value);}}
        else{const bytes=new Uint8Array(await response.arrayBuffer());size=bytes.byteLength;if(size>LIMITS.fileBytes)throw new Error('A file exceeded the scan limit.');chunks.push(bytes);}
        const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}return bytes;
      }catch(error){if(signal?.aborted)throw new DOMException('Cancelled','AbortError');if(error.name==='AbortError')throw new Error('GitHub took too long to respond. Retry the scan.');if(error instanceof TypeError)throw new Error('Could not reach GitHub. Check your connection or try a saved report.');throw error;}
      finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
    }
    const api=(path,signal)=>request('https://api.github.com'+path,signal);
    function publicRepo(repo){if(repo.private||repo.visibility==='private'||!repoName(repo.full_name||''))throw new Error('Only public GitHub repositories can be scanned in the browser.');return repo;}
    async function search(query,signal){
      query=query.trim();if(!query)throw new Error('Enter a repository URL, owner/repo, or a few search words.');
      if(query.length>256)throw new Error('Keep the search under 256 characters.');
      const name=repoName(query);
      if(name)return [publicRepo(await api('/repos/'+encodePath(name),signal))];
      const result=await api('/search/repositories?q='+encodeURIComponent(query+' is:public')+'&per_page=6',signal);
      return (result.items||[]).filter(r=>!r.private).map(publicRepo);
    }
    async function inspect(name,signal){
      if(!repoName(name))throw new Error('Choose a repository first.');
      const repo=publicRepo(await api('/repos/'+encodePath(name),signal));
      const commit=await api('/repos/'+encodePath(repo.full_name)+'/commits/'+encodeURIComponent(repo.default_branch),signal);
      if(!SHA.test(commit.sha)||!SHA.test(commit.commit?.tree?.sha))throw new Error('GitHub did not return a verifiable commit.');
      const result=await api('/repos/'+encodePath(repo.full_name)+'/git/trees/'+commit.commit.tree.sha+'?recursive=1',signal);
      if(result.truncated)throw new Error('GitHub truncated this repository’s file tree. Use a local CLI scan for this repository.');
      if(!Array.isArray(result.tree))throw new Error('GitHub did not return a file tree.');
      return {repo,revision:commit.sha,tree:result.tree};
    }
    function plan(snapshot,scope=''){
      scope=scope.trim().replace(/\/$/,'');
      if(scope&&(core.normalize(scope)!==scope||!snapshot.tree.some(t=>t.path.startsWith(scope+'/'))))throw new Error('Choose a directory from this repository.');
      const selected=[],excluded={};const skip=reason=>excluded[reason]=(excluded[reason]||0)+1;
      for(const file of snapshot.tree){
        if(scope&&!file.path.startsWith(scope+'/'))continue;
        if(file.type==='tree')continue;
        if(file.type!=='blob'||!['100644','100755'].includes(file.mode)){skip('symlinks_or_submodules');continue;}
        if(core.normalize(file.path)!==file.path||!core.eligible(file.path)){skip('unsupported_or_ignored_files');continue;}
        if(!Number.isSafeInteger(file.size)||file.size<0||!SHA.test(file.sha)){skip('invalid_metadata');continue;}
        if(file.size>LIMITS.fileBytes){skip('oversized_files');continue;}
        selected.push(file);
      }
      const bytes=selected.reduce((sum,f)=>sum+f.size,0);
      let problem='';if(!selected.length)problem='No supported files in this directory.';
      else if(selected.length>LIMITS.files)problem=`This scope has ${selected.length.toLocaleString()} files. Choose a smaller directory (limit ${LIMITS.files}).`;
      else if(bytes>LIMITS.totalBytes)problem='This scope exceeds 32 MB. Choose a smaller directory or use the CLI.';
      return {files:selected,bytes,excluded,scope,problem};
    }
    async function scan(snapshot,scope='',{signal,onProgress=()=>{}}={}){
      const selection=plan(snapshot,scope);if(selection.problem)throw new Error(selection.problem);
      const controller=new AbortController(),abort=()=>controller.abort();
      if(signal?.aborted)throw new DOMException('Cancelled','AbortError');
      signal?.addEventListener('abort',abort,{once:true});
      const files=[],excluded={...selection.excluded};let cursor=0,done=0,bytes=0;
      onProgress({done,total:selection.files.length,bytes,totalBytes:selection.bytes});
      try{
        async function worker(){while(cursor<selection.files.length){
          if(controller.signal.aborted)throw new DOMException('Cancelled','AbortError');
          const item=selection.files[cursor++];
          const data=await request(`https://raw.githubusercontent.com/${encodePath(snapshot.repo.full_name)}/${snapshot.revision}/${encodePath(item.path)}`,controller.signal,true);
          if(data.byteLength!==item.size)throw new Error('A source file did not match the pinned tree. Retry the scan.');
          if(globalThis.crypto?.subtle){const header=new TextEncoder().encode(`blob ${data.byteLength}\0`),blob=new Uint8Array(header.length+data.length);blob.set(header);blob.set(data,header.length);const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-1',blob))].map(x=>x.toString(16).padStart(2,'0')).join('');if(hash!==item.sha)throw new Error('A source file did not match its Git blob hash. Retry the scan.');}
          let text;try{if(data.includes(0))throw new Error('binary');text=new TextDecoder('utf-8',{fatal:true}).decode(data);}catch{excluded.binary_or_non_utf8=(excluded.binary_or_non_utf8||0)+1;}
          if(text!==undefined)files.push({path:item.path,text,bytes:data.length,sha:item.sha});
          bytes+=data.length;done++;onProgress({done,total:selection.files.length,bytes,totalBytes:selection.bytes,path:item.path});
        }}
        await Promise.all(Array.from({length:Math.min(LIMITS.concurrency,selection.files.length)},worker));
        if(signal?.aborted)throw new DOMException('Cancelled','AbortError');
        files.sort((a,b)=>a.path.localeCompare(b.path));
        return {files,excluded,repository:{name:snapshot.repo.full_name,url:'https://github.com/'+snapshot.repo.full_name,revision:snapshot.revision,subdir:selection.scope,scan_mode:'public-browser',dirty:false,source_links:true}};
      }catch(error){controller.abort();throw error;}finally{signal?.removeEventListener('abort',abort);}
    }
    return {search,inspect,plan,scan};
  }
  return {createClient,repoName,LIMITS};
});
