/* Documents, profile files, skills and live agent memory. */
(() => {
  const view = document.querySelector('[data-view="library"] .page-shell');
  if (!view) return;
  const E = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const library=view.querySelector('.lib-shell');
  const rail=library.querySelector('.lib-rail');
  const main=library.querySelector('.lib-main');
  const reader=main.querySelector('.lib-reader');
  const foot=main.querySelector('.lib-foot');
  const meta=library.querySelector('.lib-meta');
  const tools=document.createElement('div');tools.className='resource-tools';
  const icons={Documents:'book',Files:'code',Skills:'penline',Memory:'radar'};
  tools.innerHTML='<nav class="resource-nav" aria-label="Library sections">'+Object.keys(icons).map(x=>`<button type="button" class="lib-filter" data-resource="${x}" aria-pressed="${x==='Documents'}">${icon(icons[x],14)}${x}</button>`).join('')+'</nav><div class="resource-doc-actions"><button type="button" class="resource-primary" id="resource-new">'+icon('penline',12)+' New document</button><button type="button" id="resource-edit" title="Edit selected document" aria-label="Edit selected document">'+icon('code',13)+'</button><label class="resource-import" title="Import Markdown">'+icon('book',13)+'<span class="sr-only">Import Markdown</span><input type="file" id="resource-import" accept=".md,text/markdown"></label></div>';
  rail.querySelector('.lib-brand').after(tools);
  const statusFilter=document.createElement('select');statusFilter.className='resource-status-filter';statusFilter.setAttribute('aria-label','Document status filter');statusFilter.innerHTML='<option value="">All statuses</option>'+['Saved','From chat','In review','Delivered'].map(x=>`<option>${x}</option>`).join('');tools.append(statusFilter);statusFilter.onchange=()=>{LIB.status=statusFilter.value;renderLibRail();};
  const agentRail=document.createElement('div');agentRail.className='resource-agent-rail';agentRail.hidden=true;tools.append(agentRail);
  const panel=document.createElement('div');panel.className='resource-panel';panel.hidden=true;main.querySelector('.lib-crumbs').after(panel);
  const documentRail=[...rail.children].filter(e=>e!==tools&& !e.classList.contains('lib-brand'));
  let agents=[], dirty=false, active='Documents',selectedProfile='default';
  function syncShell(tab){
    tools.querySelectorAll('[data-resource]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.resource===tab)));
    const docs=tab==='Documents';
    tools.querySelector('.resource-doc-actions').hidden=!docs;statusFilter.hidden=!docs;agentRail.hidden=docs;
    documentRail.forEach(e=>e.hidden=!docs);
    main.querySelector('.lib-findbox').hidden=!docs;
    if(!docs){main.querySelector('#lib-crumb-agent').textContent=tab;main.querySelector('#lib-crumb-doc').textContent='';}
  }
  function renderAgentRail(){
    agentRail.innerHTML='<div class="lib-block-title">Crew</div>'+agents.map(a=>`<button class="lib-filter ${a.profile===selectedProfile?'active':''}" data-resource-agent="${E(a.profile)}">${icon('radar',12)}${E(a.name)}<span class="count">${E(a.count)}</span></button>`).join('');
    agentRail.querySelectorAll('button').forEach(b=>b.onclick=run(async()=>{if(!mayLeave())return;selectedProfile=b.dataset.resourceAgent;dirty=false;await select(active);}));
  }
  const request=async(path,body)=>{const r=await fetch(path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error||`Request failed (${r.status})`);return d;};
  const error=e=>{panel.hidden=false;let el=panel.querySelector('[role="alert"]');if(!el){el=document.createElement('p');el.setAttribute('role','alert');panel.prepend(el);}el.className='resource-error';el.textContent=e.message;};
  const run=fn=>async()=>{try{await fn();}catch(e){error(e);}};
  const mayLeave=()=>!dirty||confirm('Discard unsaved edits?');
  window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
  document.addEventListener('click',e=>{
    const target=e.target.closest('[data-nav],[data-libopen],[data-libfilter]');
    if(!target)return;
    if(!mayLeave()){e.preventDefault();e.stopImmediatePropagation();return;}
    if(dirty)dirty=false;
    if(target.matches('[data-libopen],[data-libfilter]')){
      panel.hidden=true;reader.hidden=false;foot.hidden=false;panel.oninput=null;syncShell('Documents');active='Documents';
    }
  },true);
  async function loadAgents(){if(!agents.length)agents=(await request('/api/files/tree')).agents;}
  function show(html){reader.hidden=true;foot.hidden=true;panel.hidden=false;panel.classList.remove('is-editor');panel.innerHTML=html;panel.scrollTop=0;}
  function picker(id='resource-agent',owner=false){return `<label>${owner?'Filed under':'Agent'} <select id="${id}">${owner?'<option value="you">You</option>':''}${agents.map(a=>`<option value="${E(a.profile)}">${E(a.name)}</option>`).join('')}</select></label>`;}
  function editor({title,text='',save,extra='',after}){
    dirty=false;
    show(`<header class="resource-heading"><div><div class="lib-block-title">${E(active)} / Editor</div><h2>${E(title)}</h2></div><button id="resource-cancel" title="Close editor" aria-label="Close editor"><span aria-hidden="true">×</span><span>Close</span></button></header><div class="resource-editor-fields">${extra}</div><label class="resource-text-label" for="resource-text">Markdown source</label><textarea id="resource-text" spellcheck="false" aria-label="Document text" placeholder="Start writing…"></textarea><footer class="resource-editor-footer"><p role="status" id="resource-status">Changes are saved when you choose Save.</p><button class="resource-primary" id="resource-save">${icon('penline',12)} Save changes</button></footer>`);
    panel.classList.add('is-editor');
    main.querySelector('.lib-findbox').hidden=true;
    meta.innerHTML=`<div class="lib-block-title">${E(active)} / Editing</div><h3>${E(title)}</h3><p class="resource-meta-note">A focused space for your changes. Choose Save changes when you are ready.</p><div class="resource-meta-rule"></div><div class="lib-block-title">Version history</div><p class="resource-meta-note">Previous file versions are backed up on save. Edits made elsewhere are checked before replacing a file.</p>`;
    panel.querySelector('textarea').value=text;
    panel.oninput=()=>{dirty=true;};
    panel.querySelector('#resource-cancel').onclick=run(async()=>{if(mayLeave()){dirty=false;panel.oninput=null;await select(active);}});
    panel.querySelector('#resource-save').onclick=run(async()=>{const button=panel.querySelector('#resource-save');button.disabled=true;try{await save(panel.querySelector('textarea').value);dirty=false;panel.querySelector('#resource-status').textContent='Saved. A backup was kept when replacing a file.';if(after)after();}finally{button.disabled=false;}});
  }
  async function documentEditor(isNew,importText=''){
    if(!mayLeave())return;await loadAgents();active='Documents';syncShell(active);let agent=LIB.doc?.agent||agents[0]?.profile,file=isNew?'':LIB.doc?.file,version=null,text=importText;
    if(!isNew){if(!file)throw Error('Choose a document first');const d=await request(`/api/resources/document?agent=${encodeURIComponent(agent)}&file=${encodeURIComponent(file)}`);text=d.text;version=d.version;}
    editor({title:isNew?'Write a document':`Edit ${file}`,text,extra:(isNew?picker('resource-agent',true)+ '<label>Filename <input id="resource-filename" placeholder="research-notes.md" required></label>':'')+'<label>Status <select id="resource-doc-status">'+['Saved','From chat','In review','Delivered'].map(x=>`<option ${!isNew&&LIB.doc?.status===x?'selected':''}>${x}</option>`).join('')+'</select></label>',save:async text=>{
      const targetAgent=isNew?panel.querySelector('#resource-agent').value:agent;
      const targetFile=isNew?panel.querySelector('#resource-filename').value.trim():file;
      const result=await request('/api/resources/document',{agent:targetAgent,file:targetFile,text,version,status:panel.querySelector('#resource-doc-status').value});version=result.version;agent=targetAgent;file=targetFile;
      if(isNew){panel.querySelector('#resource-agent').disabled=true;panel.querySelector('#resource-filename').readOnly=true;}
      renderLibrary();openDoc(agent,file);
    }});
  }
  async function openFile(agent,path){
    if(!mayLeave())return;
    let d;
    try{d=await request(`/api/files/read?agent=${encodeURIComponent(agent.code)}&path=${encodeURIComponent(path)}`);}catch(e){if(!['memories/USER.md','memories/MEMORY.md'].includes(path))throw e;d={text:'',mtime:null};}
    let mtime=d.mtime;
    editor({title:`${agent.name} / ${path}`,text:d.text,extra:'<p>Changes affect new agent sessions. Configuration errors can stop an agent loading.</p><button id="resource-backups">Show saved backups</button><div id="resource-backup-list"></div>',save:async text=>{
      const result=await request('/api/files/write',{agent:agent.code,path,text,mtime});mtime=result.mtime;
    }});
    panel.querySelector('#resource-backups').onclick=run(async()=>{const b=await request(`/api/files/backups?agent=${encodeURIComponent(agent.code)}&path=${encodeURIComponent(path)}`);panel.querySelector('#resource-backup-list').textContent=b.backups.length?b.backups.map(x=>`${new Date(x.at*1000).toLocaleString()} — ${x.path}`).join('\n'):'No backups yet.';});
  }
  async function folder(agent,path){const d=await request(`/api/resources/browse?agent=${encodeURIComponent(agent.code)}&path=${encodeURIComponent(path)}`);show(`<h2>${E(agent.name)} / ${E(path)}</h2><button id="resource-folder-back">Back to files</button>`+d.files.map((f,i)=>`<div class="resource-row"><button data-entry="${i}">${E(f.name)}${f.directory?'/':''}</button></div>`).join(''));panel.querySelector('#resource-folder-back').onclick=run(()=>select('Files'));panel.querySelectorAll('[data-entry]').forEach(b=>b.onclick=run(()=>{const f=d.files[Number(b.dataset.entry)];return f.directory?folder(agent,f.path):openFile(agent,f.path);}));}
  async function files(memory=false){
    agents=(await request('/api/files/tree')).agents;
    renderAgentRail();
    const a=agents.find(a=>a.profile===selectedProfile)||agents[0];
    const i=agents.indexOf(a);
    const groups=memory?[{label:'Persistent memory',note:'The notes this agent carries into every conversation.',files:[{name:'About you',path:'memories/USER.md',note:'Your preferences, context and working style.'},{name:'Agent memory',path:'memories/MEMORY.md',note:'Facts and lessons saved by the agent.'}]}]:a.groups;
    show(`<header class="resource-heading"><div><div class="lib-block-title">${E(a.name)} / ${memory?'Memory':'Workspace'}</div><h2>${memory?'Memory':'Agent files'}</h2><p>${memory?'What this agent always remembers about you and your work. For reference notes, use the Knowledge vault.':'Personality, configuration and the files behind your agent.'}</p></div><span class="lib-badge">${E(a.role)}</span></header><div class="resource-file-groups">`+groups.map(g=>`<section class="resource-file-group"><div class="resource-group-heading"><h3>${E(g.label)}</h3><p>${E(g.note||'')}</p></div>${g.files.length?g.files.map(f=>`<button class="resource-file" data-agent="${i}" data-path="${E(f.path)}" data-folder="${f.kind==='skill'}"><span class="resource-file-icon">${icon(f.kind==='skill'?'penline':'code',17)}</span><span><strong>${E(f.name)}</strong><small>${E(f.note||f.path)}</small></span><span class="resource-file-size">${f.size==null?'Open':libKB(f.size)}</span><span aria-hidden="true">›</span></button>`).join(''):'<p class="resource-empty">Nothing here yet.</p>'}</section>`).join('')+'</div>');
    panel.querySelectorAll('[data-path]').forEach(b=>b.onclick=run(()=>b.dataset.folder==='true'?folder(agents[+b.dataset.agent],b.dataset.path):openFile(agents[+b.dataset.agent],b.dataset.path)));
    meta.innerHTML=`<div class="lib-block-title">${memory?'Agent memory':'Workspace files'}</div><h3>${E(a.name)}</h3><p class="resource-meta-note">${memory?'These memories are used by your agent in future conversations. Keep them clear, relevant and up to date.':'Choose a file to view or edit. Previous versions are kept when you save.'}</p><div class="resource-meta-rule"></div><div class="lib-block-title">${memory?'Connected to Hermes':'Saved locally'}</div><p class="resource-meta-note">${memory?'You are editing the actual memory used by this agent.':'Personality and memory changes apply to new conversations.'}</p>`;
  }
  async function skills(){
    await loadAgents();renderAgentRail();
    const d=await request('/api/skills');
    show('<header class="resource-heading"><div><div class="lib-block-title">Capabilities / '+E(agents.find(a=>a.profile===selectedProfile)?.name||'Agent')+'</div><h2>Skills</h2><p>Give your agent the skills it needs.</p></div><button class="resource-primary" id="resource-skill-new">'+icon('penline',12)+' Create skill</button></header><div class="resource-list-toolbar"><label class="resource-search">'+icon('book',14)+'<input id="resource-skill-search" type="search" placeholder="Find a skill…" aria-label="Search skills"></label><label class="resource-import resource-import-text">'+icon('code',13)+' Import skill<input id="resource-skill-import" type="file" accept=".md,.zip" multiple></label></div><div id="resource-skill-list"></div>');
    meta.innerHTML='<div class="lib-block-title">Agent capabilities</div><h3>Built for the task</h3><p class="resource-meta-note">Enable skills for this agent, or add your own instructions and reference files.</p><div class="resource-meta-rule"></div><div class="lib-block-title">Reviewed before import</div><p class="resource-meta-note">New skills are scanned before they are added. Changes apply to new conversations.</p>';
    const rows=d.agents.filter(a=>a.profile===selectedProfile).flatMap(a=>a.skills.map(s=>({a,s})));
    function render(q=''){const host=panel.querySelector('#resource-skill-list');host.innerHTML=rows.map(({a,s},i)=>({a,s,i})).filter(({a,s})=>(a.name+' '+s.name+' '+s.description).toLowerCase().includes(q.toLowerCase())).map(({a,s,i})=>`<div class="resource-row"><span class="resource-file-icon">${icon('penline',15)}</span><div class="resource-skill-description"><strong>${E(s.name)}</strong><p>${E(s.description)}</p><small>${E(s.source)}</small></div><button class="resource-toggle" data-skill="${i}" aria-label="${s.enabled?'Disable':'Enable'} ${E(s.name)}" aria-pressed="${s.enabled}" ${s.essential?'disabled':''}><span class="resource-toggle-track"></span><span>${s.enabled?'Enabled':s.installed?'Disabled':'Assign'}</span></button></div>`).join('')||'<p>No matching skills.</p>';host.querySelectorAll('[data-skill]').forEach(b=>b.onclick=run(async()=>{const {a,s}=rows[+b.dataset.skill];b.disabled=true;try{await request('/api/skills/assign',{profile:a.profile,skill:s.name,enabled:!s.enabled});await skills();}finally{b.disabled=false;}}));}
    render();panel.querySelector('#resource-skill-search').oninput=e=>render(e.target.value);
    panel.querySelector('#resource-skill-new').onclick=()=>editor({title:'Create skill',extra:'<label>Name <input id="resource-skill-title" required></label><label>Description <input id="resource-skill-description" required maxlength="500"></label><label>Reference files <input id="resource-skill-refs" type="file" accept=".md,.txt,.csv,.json,.yaml,.yml" multiple></label><p>Use the editor below for the skill instructions.</p>',save:async instructions=>{const files=[];for(const file of panel.querySelector('#resource-skill-refs').files){if(file.size>2*1024*1024)throw Error('Reference files must be under 2 MB');const content_base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(file);});files.push({name:file.name,content_base64});}const result=await request('/api/skills',{title:panel.querySelector('#resource-skill-title').value,description:panel.querySelector('#resource-skill-description').value,instructions,files});panel.querySelector('#resource-save').hidden=true;toast(`Created ${result.name}. Assign it from Skills.`);}});
    panel.querySelector('#resource-skill-import').onchange=run(async()=>{const files=[];for(const file of panel.querySelector('#resource-skill-import').files){if(file.size>8*1024*1024)throw Error('Skill packages must be under 8 MB');const content_base64=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(file);});files.push({name:file.name,content_base64});}await request('/api/skills/import',{files});await skills();toast('Skills imported. Assign them to an agent.');});
  }
  async function select(tab){
    if(!mayLeave())return;dirty=false;panel.oninput=null;active=tab;syncShell(tab);
    panel.hidden=tab==='Documents';reader.hidden=tab!=='Documents';foot.hidden=tab!=='Documents';
    if(tab==='Documents'){renderLibrary();if(LIB.doc)renderLibMeta(LIB.doc);return;}
    show('<div class="resource-loading" role="status">Loading '+E(tab.toLowerCase())+'…</div>');
    if(tab==='Files')await files();if(tab==='Memory')await files(true);if(tab==='Skills')await skills();
  }
  tools.querySelectorAll('[data-resource]').forEach(b=>b.onclick=run(()=>select(b.dataset.resource)));
  tools.querySelector('#resource-new').onclick=run(()=>documentEditor(true));
  tools.querySelector('#resource-edit').onclick=run(()=>documentEditor(false));
  tools.querySelector('#resource-import').onchange=run(async e=>{const file=tools.querySelector('#resource-import').files[0];if(!file)return;if(file.size>2*1024*1024)throw Error('Document must be under 2 MB');await documentEditor(true,await file.text());panel.querySelector('#resource-filename').value=file.name;dirty=true;});
  // Chat to Library: one reply, or the whole conversation, opened in the editor to name and save.
  const chatLog=document.getElementById('chat-log');
  const slug=t=>(t.split('\n').find(l=>l.trim())||'reply').replace(/^[#>*\-\s]+/,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,48)||'reply';
  async function saveFromChat(text,agent,filename){
    if(!mayLeave())return;document.querySelector('[data-nav="library"]').click();await documentEditor(true,text);
    const who=panel.querySelector('#resource-agent');if(who&&[...who.options].some(o=>o.value===agent))who.value=agent;
    panel.querySelector('#resource-doc-status').value='From chat';panel.querySelector('#resource-filename').value=filename;dirty=true;
  }
  if(chatLog){
    const saveChat=document.createElement('button');saveChat.type='button';saveChat.className='resource-chat-save';saveChat.textContent='Save conversation to Library';
    chatLog.before(saveChat);
    const stamp=()=>new Date().toISOString().slice(0,19).replace(/[:T]/g,'-');
    saveChat.onclick=run(async()=>{
      const msgs=(CHAT_LOG[CHAT_AGENT]||[]).filter(m=>!m.pending&&(m.text||'').trim());
      if(!msgs.length)throw Error('Open a conversation with messages first');
      const name=(CREW.find(c=>c.key===CHAT_AGENT)||{}).name||CHAT_AGENT;
      const text=msgs.map(m=>`**${m.role==='user'?'You':name}:**\n\n${m.text.trim()}`).join('\n\n---\n\n');
      await saveFromChat(text,CHAT_AGENT,'conversation-'+stamp()+'.md');
    });
    chatLog.addEventListener('click',e=>{
      const button=e.target.closest('[data-chat-save]');if(!button)return;
      const m=(CHAT_LOG[CHAT_AGENT]||[])[Number(button.dataset.chatSave)];
      run(async()=>{
        if(!m||!(m.text||'').trim())throw Error('That reply is no longer available');
        await saveFromChat(m.text.trim(),CHAT_AGENT,slug(m.text)+'.md');
      })();
    });
  }
})();
