/* Connection actions prepare requests in Settings; owner decisions live on Home. */
(() => {
  const E=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const api=async(path,body)=>{const r=await fetch('/api/connections/'+path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json();if(!r.ok)throw Error(data.error||'Request failed');return data;};
  const hints={github:'Create an issue or pull request',googlecalendar:'Create or update an event',notion:'Create or update a page',gmail:'Send an email',obsidian:'Create or update a note',azure_devops:'Create or update a work item'};
  const suggestions={github:['Create issue','Create pull request','Update issue'],googlecalendar:['Create event','Update event','Delete event'],notion:['Create page','Update page'],gmail:['Send email','Create draft'],obsidian:['Write note','Archive note'],azure_devops:['Work item','Comment on work item','Pull request']};
  function feedback(root,text,error=false){const el=root.querySelector('.connection-action-status');el.textContent=text;el.classList.toggle('warn',error);}
  function safe(root,fn){return async e=>{e?.preventDefault();const button=e?.currentTarget;if(button?.tagName==='BUTTON')button.disabled=true;try{await fn(e);}catch(err){feedback(root,err.message,true);}finally{if(button?.tagName==='BUTTON')button.disabled=false;}};}
  function mount(pane,connection){
    const browser=pane.querySelector('.connection-browser');const readForm=browser.querySelector('#connection-browse');const results=browser.querySelector('#connection-results');
    if(!readForm.querySelector('select').options.length){mountCatalogueApp(browser,connection);return;}
    const tabs=document.createElement('div');tabs.className='connection-mode-tabs';tabs.innerHTML='<button type="button" aria-pressed="true" data-mode="read">Explore</button><button type="button" aria-pressed="false" data-mode="act">Prepare action</button>';browser.prepend(tabs);
    const editor=document.createElement('section');editor.className='connection-action-editor';editor.hidden=true;
    editor.innerHTML=`<p class="connection-hint">${connection.access==='read_only'?'This connection is read only. Choose approval or full access and save the connection to prepare changes.':'Prepare the exact change, then review it before it runs.'}</p><div class="connection-action-suggestions">${(suggestions[connection.id]||[]).map(label=>`<button type="button" class="model-refresh" data-suggest="${E(label)}">${E(label)}</button>`).join('')}</div><form class="connection-action-search"><label>What would you like to do?<input name="query" placeholder="${E(hints[connection.id]||'Find an action')}" required maxlength="1000"></label><button class="model-refresh" type="submit">Find actions</button></form><label class="connection-action-choice" hidden>Action<select class="connection-action-select"></select></label><div class="connection-action-fields"></div><p class="connection-action-status" role="status" aria-live="polite"></p>`;
    browser.append(editor);
    tabs.querySelectorAll('button').forEach(button=>button.onclick=()=>{const actions=button.dataset.mode==='act';editor.hidden=!actions;readForm.hidden=actions;results.hidden=actions;tabs.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));});
    const searchForm=editor.querySelector('form');
    editor.querySelectorAll('[data-suggest]').forEach(button=>{button.disabled=connection.access==='read_only';button.onclick=()=>{searchForm.query.value=button.dataset.suggest;searchForm.requestSubmit();};});searchForm.onsubmit=safe(editor,async()=>{const button=searchForm.querySelector('button');button.disabled=true;feedback(editor,'Finding available actions…');try{const data=await api('search',{provider:connection.id,query:searchForm.query.value});const select=editor.querySelector('select');select.innerHTML='<option value="">Choose an action</option>'+(data.tools||[]).map(t=>`<option value="${E(t.slug)}">${E(t.description||t.slug.replaceAll('_',' '))}</option>`).join('');editor.querySelector('.connection-action-choice').hidden=false;feedback(editor,data.tools?.length?'Loading the action details…':'No matching actions found. Try another description.');if(data.tools?.length){const preferred=connection.id==='obsidian'&&/archive/i.test(searchForm.query.value)?'OBSIDIAN_DELETE_NOTE':data.tools[0].slug;select.value=preferred;select.dispatchEvent(new Event('change'));}}finally{button.disabled=false;}});
    editor.querySelector('select').onchange=safe(editor,async e=>{const slug=editor.querySelector('select').value;if(!slug)return;feedback(editor,'Loading action fields…');const definition=await api('schema',{provider:connection.id,slug});buildForm(editor,connection,slug,definition.inputSchema);feedback(editor,'Fill in the details, then prepare a review request.');});
    if(connection.access==='read_only')searchForm.querySelector('button').disabled=true;
  }
  function mountCatalogueApp(browser,connection){
    browser.innerHTML=`<div class="connection-mode-tabs"><button type="button" aria-pressed="true" data-read-mode="true">Explore</button><button type="button" aria-pressed="false" data-read-mode="false">Prepare action</button></div><section class="connection-action-editor" data-read-mode="true"><p class="connection-hint" data-mode-hint>Discover a read action, fill in its fields, and run it on the selected account.</p><form class="connection-action-search"><label>What would you like to do?<input name="query" placeholder="Find issues, list projects…" required maxlength="1000"></label><button class="model-refresh">Find actions</button></form><label class="connection-action-choice" hidden>Action<select class="connection-action-select"></select></label><div class="connection-action-fields"></div><p class="connection-action-status" role="status" aria-live="polite"></p><pre class="connection-note" data-read-result hidden></pre></section>`;
    const root=browser.querySelector('section'),form=root.querySelector('form'),select=root.querySelector('select');
    browser.querySelectorAll('[data-read-mode]').forEach(button=>{if(button.tagName!=='BUTTON')return;button.onclick=()=>{
      root.dataset.readMode=button.dataset.readMode;root.querySelector('.connection-action-fields').replaceChildren();select.replaceChildren();select.parentElement.hidden=true;root.querySelector('[data-read-result]').hidden=true;
      const reading=root.dataset.readMode==='true';form.querySelector('button').disabled=!reading&&connection.access==='read_only';
      root.querySelector('[data-mode-hint]').textContent=reading?'Discover a read action, fill in its fields, and run it on the selected account.':connection.access==='read_only'?'Save approval or full access to prepare changes.':'Prepare the exact change for review before it runs.';
      browser.querySelectorAll('.connection-mode-tabs button').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
    };});
    form.onsubmit=safe(root,async()=>{
      feedback(root,'Finding available actions…');const data=await api('search',{provider:connection.id,query:form.query.value});
      const rows=(data.tools||[]).filter(t=>root.dataset.readMode!=='true'||/^(?:BATCH_)?(?:GET|FETCH|LIST|SEARCH|READ|FIND|RETRIEVE|QUERY|CHECK)(?:_|$)/.test(t.slug.slice(connection.id.length+1)));
      select.innerHTML='<option value="">Choose an action</option>'+rows.map(t=>`<option value="${E(t.slug)}">${E(t.description||t.slug)}</option>`).join('');select.parentElement.hidden=false;
      feedback(root,rows.length?'Choose an action to load its fields.':'No matching actions found. Try another description.');
      if(rows.length){select.value=rows[0].slug;await load();}
    });
    async function load(){if(!select.value)return;const definition=await api('schema',{provider:connection.id,slug:select.value});buildForm(root,connection,select.value,definition.inputSchema);}
    select.onchange=safe(root,load);
  }
  function buildForm(root,connection,slug,schema){
    const area=root.querySelector('.connection-action-fields');let noteVersion=null;
    if(connection.id==='obsidian'){
      area.innerHTML=`<form class="connection-action-form"><label>Note path<input data-note-path placeholder="folder/note.md" required></label><button class="model-refresh" type="button" data-load-note>Load existing note</button>${slug==='OBSIDIAN_WRITE_NOTE'?'<label>Note content<textarea data-note-text rows="10" placeholder="Write in Markdown…"></textarea></label>':'<p class="connection-hint">This moves the note into the local archive after approval.</p>'}<label>Review description<input data-summary placeholder="Describe the change" required maxlength="500"></label><button class="model-refresh" type="submit">Prepare for review</button></form>`;
      area.querySelector('[data-note-path]').oninput=()=>{noteVersion=null;};
      area.querySelector('[data-load-note]').onclick=safe(root,async()=>{const response=await api('read',{provider:'obsidian',operation:'note',query:area.querySelector('[data-note-path]').value});noteVersion=response.data.version;const text=area.querySelector('[data-note-text]');if(text)text.value=response.data.text;feedback(root,'Current note loaded. Your changes will be checked against this version.');});
      area.querySelector('form').onsubmit=safe(root,async()=>{await stage(root,connection,slug,{path:area.querySelector('[data-note-path]').value,version:noteVersion,...(slug==='OBSIDIAN_WRITE_NOTE'?{text:area.querySelector('[data-note-text]').value}:{})},area.querySelector('[data-summary]').value);});return;
    }
    const properties=schema.properties||{},required=schema.required||[];
    const primary=[...new Set([...required,...['summary','title','owner','repo','start_datetime','end_datetime','timezone','calendar_id','recipient_email','subject','body','content','parent','parent_id','description','attendees'].filter(k=>k in properties)])];
    const optional=Object.keys(properties).filter(k=>!primary.includes(k));
    function field(key){const p=properties[key]||{},type=Array.isArray(p.type)?p.type.find(t=>t!=='null'):p.type;const title=p.title||key.replaceAll('_',' '),isRequired=required.includes(key),description=p.description||'';let input;
      if(p.enum)input=`<select data-field="${E(key)}"><option value="">Choose…</option>${p.enum.map(x=>`<option value="${E(x)}">${E(x)}</option>`).join('')}</select>`;
      else if(type==='boolean')input=`<select data-field="${E(key)}"><option value="">Default</option><option value="true">Yes</option><option value="false">No</option></select>`;
      else if(type==='object'||type==='array'||!type)input=`<textarea data-field="${E(key)}" rows="3" placeholder="${type==='array'?'[]':'{}'}"></textarea>`;
      else if(/body|description|content|text/.test(key))input=`<textarea data-field="${E(key)}" rows="4"></textarea>`;
      else input=`<input data-field="${E(key)}" type="${type==='number'||type==='integer'?'number':'text'}" ${isRequired?'required':''}>`;
      return `<label>${E(title)}${isRequired?' *':''}${input}<span class="connection-field-help">${E(description.slice(0,450))}</span></label>`;
    }
    const reading=root.dataset.readMode==='true';
    area.innerHTML=`<form class="connection-action-form">${primary.map(field).join('')}${optional.length?`<details class="connection-optional"><summary>Additional options</summary>${optional.map(field).join('')}</details>`:''}<label ${reading?'hidden':''}>Review description<input data-summary placeholder="Describe the change" maxlength="500" ${reading?'':'required'}></label><button class="model-refresh" type="submit">${reading?'Run read action':'Prepare for review'}</button><details class="connection-optional"><summary>Action reference</summary><code>${E(slug)}</code></details></form>`;
    area.querySelector('form').onsubmit=safe(root,async()=>{const payload={};for(const element of area.querySelectorAll('[data-field]')){const key=element.dataset.field,value=element.value;if(value==='')continue;const p=properties[key],type=Array.isArray(p.type)?p.type.find(t=>t!=='null'):p.type;if(type==='boolean')payload[key]=value==='true';else if(type==='number'||type==='integer'){payload[key]=Number(value);if(!Number.isFinite(payload[key]))throw Error('Enter a valid number for '+key);}else if(type==='array'||type==='object'||!type){try{payload[key]=JSON.parse(value);}catch(e){throw Error('Enter valid JSON for '+key);}}else payload[key]=value;}await stage(root,connection,slug,payload,area.querySelector('[data-summary]').value);});
  }
  async function stage(root,connection,slug,args,summary){const button=root.querySelector('.connection-action-form button[type="submit"]');button.disabled=true;try{
    if(root.dataset.readMode==='true'){const response=await api('read-action',{provider:connection.id,slug,arguments:args});const result=root.querySelector('[data-read-result]');result.textContent=JSON.stringify(response.data,null,2);result.hidden=false;feedback(root,'Read results loaded.');button.disabled=false;return;}
    const response=await api('actions/stage',{provider:connection.id,slug,arguments:args,summary});feedback(root,'Request prepared. Review it on Home.');button.textContent='Request prepared';await window.JarvisApprovalCenter?.refresh(true);
  }catch(err){button.disabled=false;throw err;}}
  window.ScylaxConnectionActions={mount};
})();
