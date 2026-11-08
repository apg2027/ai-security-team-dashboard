/* Broker cards use the same connection grid and detail panel as the service cards. */
(() => {
 const E=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function card(id,name,description,label,on,foot){return `<button type="button" class="scenario-card connection-card ${on?'on':''}" data-connection="${id}"><span class="connection-card-top"><span class="connection-emblem">${icon(id==='wingman'?'radar':'code',18)}</span><span class="scenario-tag ${on?'live':''}">${E(label)}</span></span><span class="scenario-name">${name}</span><span class="scenario-line">${description}</span><span class="connection-card-foot">${E(foot)}<span>Manage ${icon('penline',11)}</span></span></button>`;}
 function cards(state){const w=state.wingman||{};const labels={online:'Relay online',idle_locked:'Paired · locked',browser_disconnected:'Paired · browser offline',relay_offline:'Paired · relay offline',not_connected:'Not paired'};return card('wingman','Wingman v2.0','Browser tools through your paired Wingman desktop.',labels[w.connection_state]||'Not paired',w.online,w.paired?'Browser paired':'Pair your browser')+card('composio','Composio','Connect apps and manage the accounts your agents can use.',state.signed_in?'signed in':'sign in needed',state.signed_in,state.cli?'Local account connection':'CLI setup required');}
 function detail(pane,id,state,actions){
  pane.hidden=false;
  const w=state.wingman||{};
  pane.innerHTML=`<header class="connection-detail-head"><div><div class="scenario-num">${id==='wingman'?'Browser connection':'App connections'}</div><h3>${id==='wingman'?'Wingman v2.0':'Composio'}</h3><p>${id==='wingman'?'Pair your Wingman desktop to give Scylax agents browser access.':'One sign-in for the connected services available to Scylax.'}</p></div><button class="model-refresh" data-core-close>Close ×</button></header><div class="connection-detail-columns"><section data-core-settings></section><section class="connection-browser" data-core-info></section></div><p class="connection-action-status" role="status" data-core-status></p>`;
  pane.querySelector('[data-core-close]').onclick=actions.close;
  const settings=pane.querySelector('[data-core-settings]'),info=pane.querySelector('[data-core-info]');
  const message=(text,error=false)=>{const p=pane.querySelector('[data-core-status]');p.textContent=text;p.classList.toggle('warn',error);};
  const run=fn=>async e=>{e?.preventDefault();const button=e?.currentTarget;if(button?.tagName==='BUTTON')button.disabled=true;try{await fn(e);}catch(err){message(err.message,true);}finally{if(button?.tagName==='BUTTON')button.disabled=false;}};
  if(id==='composio'){composioDetail(pane,settings,info,state,actions,message,run);return;}
  wingmanDetail(pane,settings,info,w,actions,message,run);
 }

 function wingmanDetail(pane,settings,info,initial,actions,message,run){
  let state=initial,stopped=false,busy=false,timer;
  settings.innerHTML=`<div class="meter-label">Access &amp; configuration</div>
   <div data-wingman-setup><p class="connection-hint">Read-only access covers tabs, page text, search and screenshots. Browser control adds navigation, clicks and form entry. Page scripts, uploads and the local bridge API are not exposed.</p>
   <label>Agent access<select data-wingman-access aria-label="Wingman browser access"><option value="read_only">Read only</option><option value="browser_control">Read and control browser</option></select></label>
   <p class="connection-hint">Pairing registers Wingman browser tools with your Scylax agents. Start a new agent chat after pairing or changing access.</p></div>`;
  info.innerHTML=`<div class="meter-label">Browser connection</div><p class="connection-hint" data-wingman-state></p>
   <p class="connection-hint" data-wingman-message role="status" aria-live="polite">Pair the Wingman CLI on the computer whose browser Scylax should use.</p>
   <div class="connection-setting-actions"><button type="button" class="model-refresh" data-wingman-connect>Pair Wingman</button><button type="button" class="model-refresh" data-wingman-copy hidden>Copy pairing code</button><button type="button" class="model-refresh connection-remove" data-wingman-disconnect hidden>Disconnect Wingman</button><button type="button" class="model-refresh" data-wingman-retry hidden>Retry agent setup</button></div>
   <div class="connection-pairing" data-pair-code hidden><code data-wingman-pair-code aria-live="polite"></code></div>
   <div class="connection-pairing" data-wingman-instructions hidden><code data-wingman-command></code><p class="connection-hint" data-wingman-https hidden>Wingman requires an HTTPS dashboard origin. Open this dashboard through HTTPS and use that origin in the command.</p></div>`;
  const root=settings.querySelector('[data-wingman-setup]'),access=settings.querySelector('[data-wingman-access]');
  const connect=info.querySelector('[data-wingman-connect]'),disconnect=info.querySelector('[data-wingman-disconnect]'),copy=info.querySelector('[data-wingman-copy]'),code=info.querySelector('[data-wingman-pair-code]'),instructions=info.querySelector('[data-wingman-instructions]'),retry=info.querySelector('[data-wingman-retry]');
  const active=()=>!stopped&&!pane.hidden&&root.isConnected;
  const endpoint='/api/integrations/wingman';
  const request=async(method,path,body)=>{
   const response=await fetch(endpoint+path,{method,cache:'no-store',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
   const result=await response.json();if(!response.ok)throw Error(result.error||'Wingman setup failed.');return result;
  };
  function showInstructions(){
   instructions.hidden=false;const secure=location.protocol==='https:';
   info.querySelector('[data-wingman-command]').textContent='node bin/wingman.js connect --dashboard '+(secure?location.origin:'<your HTTPS dashboard origin>');
   info.querySelector('[data-wingman-https]').hidden=secure;
  }
  function render(next){
   state=next;const paired=!!state.paired;
   connect.hidden=paired;disconnect.hidden=!paired;retry.hidden=!paired||state.agent_tools_ready!==false;
   const labels={online:'Relay online',idle_locked:'Paired · locked',browser_disconnected:'Paired · browser offline',relay_offline:'Paired · relay offline',not_connected:'Not paired'};
   info.querySelector('[data-wingman-state]').textContent=labels[state.connection_state]||'Not paired';
   if(paired){
    copy.hidden=true;info.querySelector('[data-pair-code]').hidden=true;
    if(!access.disabled)access.value=state.access_level||'read_only';
    const level=state.access_level==='browser_control'?'read and control browser':'read-only';
    info.querySelector('[data-wingman-message]').textContent=state.connection_state==='online'?`Wingman is online on ${state.device||'your browser computer'} with ${level} access. Start a new agent chat to load its browser tools.`:state.connection_state==='idle_locked'?'Wingman stays paired. Unlock it from the Wingman extension to resume browser access.':state.connection_state==='browser_disconnected'?'Wingman relay is running, but the browser extension is disconnected. Connect the extension to resume browser access.':'Wingman is paired, but its relay is offline. Run the command below from the Wingman v2.0 folder on your browser computer.';
    if(state.agent_tools_ready===false)info.querySelector('[data-wingman-message]').textContent+=' Agent setup needs attention; retry agent setup.';
    instructions.hidden=state.connection_state!=='relay_offline';if(!instructions.hidden)showInstructions();
   }
   actions.updateWingman?.(state);
  }
  async function refresh(){if(!active()||busy)return;const next=await request('GET','');if(active())render(next);}
  connect.onclick=run(async()=>{
   busy=true;connect.disabled=true;message('Creating a short-lived pairing code…');
   try{const result=await request('POST','/connect',{access_level:access.value});if(!active())return;code.textContent=result.pairing_code;info.querySelector('[data-pair-code]').hidden=false;copy.hidden=false;showInstructions();info.querySelector('[data-wingman-message]').textContent='From the Wingman v2.0 folder on your browser computer, run the command below and enter this one-time code. It expires in 10 minutes.';message('Pairing code ready.');}finally{busy=false;connect.disabled=false;}
  });
  copy.onclick=run(async()=>{await navigator.clipboard.writeText(code.textContent);message('Pairing code copied.');});
  access.onchange=run(async()=>{
   if(!state.paired)return;busy=true;access.disabled=true;message('Saving Wingman access…');
   try{const result=await request('POST','/access',{access_level:access.value});access.disabled=false;if(active())render(result);message('Access saved. Start a new agent chat to load the updated tools.');}
   catch(error){access.disabled=false;busy=false;try{await refresh();}catch(_){}throw error;}
   finally{access.disabled=false;busy=false;}
  });
  retry.onclick=run(async()=>{const result=await request('POST','/access',{access_level:access.value});if(active())render(result);message('Agent setup updated. Start a new agent chat.');});
  disconnect.onclick=run(async()=>{
   busy=true;disconnect.disabled=true;
   try{const result=await request('DELETE','');code.textContent='';copy.hidden=true;info.querySelector('[data-pair-code]').hidden=true;instructions.hidden=true;if(active()){render(result);info.querySelector('[data-wingman-message]').textContent='Pair the Wingman CLI on the computer whose browser Scylax should use.';}message('Wingman disconnected.');}finally{busy=false;disconnect.disabled=false;}
  });
  function poll(){timer=setTimeout(async()=>{if(!active())return;try{await refresh();}catch(error){message(error.message,true);}if(active())poll();},3000);}
  render(initial);refresh().catch(error=>message(error.message,true));poll();
  const close=pane.querySelector('[data-core-close]');close.onclick=()=>{stopped=true;clearTimeout(timer);actions.close();};
 }

 function composioDetail(pane,settings,info,state,actions,message,run){
  settings.innerHTML=`<div class="meter-label">Account status</div>
   <dl class="connection-review-fields"><dt>Command line</dt><dd>${state.installing?'Installing…':state.cli?'Installed':'Not installed'}</dd><dt>Sign-in</dt><dd>${state.signed_in?'Signed in':state.signing_in?'Waiting for authorization':'Sign-in required'}</dd></dl>
   <div class="connection-setting-actions"><button class="model-refresh" data-core-refresh>Refresh accounts</button>
   ${!state.cli?`<button class="model-refresh" data-core-install ${state.installing?'disabled':''}>${state.installing?'Installing…':'Install Composio CLI'}</button>`:state.signed_in?'<button class="model-refresh connection-remove" data-core-logout>Sign out</button>':'<button class="model-refresh" data-core-login>Sign in to Composio</button>'}</div>
   <div data-core-link>${state.signin_url?`<a class="connection-auth-link" href="${E(state.signin_url)}" target="_blank" rel="noopener noreferrer">Continue Composio sign-in ↗</a>`:''}</div><p class="connection-hint">Connect an account, choose agents and permissions, then save its service settings. Selecting a catalogue app grants no access.</p>
   ${state.install_error?`<p class="connection-hint warn">${E(state.install_error)}</p>`:''}`;
  info.innerHTML=`<form class="connection-catalogue-form"><label>Find an app<input type="search" name="query" maxlength="100" placeholder="Linear, Jira, Google Drive…" ${!state.signed_in?'disabled':''}></label><button class="model-refresh" ${!state.signed_in?'disabled':''}>Search catalogue</button></form>
   <p class="connection-hint" data-catalogue-status role="status">${state.signed_in?'Search the live Composio catalogue to add an app.':'Sign in to browse available apps.'}</p><div class="connection-catalogue-results" data-catalogue-results></div>
   <div class="meter-label">Service connections</div>`+
   state.connections.filter(c=>c.id!=='obsidian').map(c=>`<div class="connection-result-row"><strong>${E(c.name)}</strong><span>${E(c.status.replaceAll('_',' '))} · ${c.accounts.filter(a=>a.status==='ACTIVE').length} active accounts · ${c.agents.length} assigned agents</span><button class="connection-use-id" data-core-service="${E(c.id)}">Manage ${E(c.name)}</button></div>`).join('');
  pane.querySelector('[data-core-refresh]').onclick=run(()=>actions.refresh());
  pane.querySelector('[data-core-install]')?.addEventListener('click',run(async()=>{await actions.request('/api/connections/install',{});await actions.refresh();}));
  pane.querySelector('[data-core-logout]')?.addEventListener('click',run(async()=>{
   if(!confirm('Sign out of the shared Composio CLI on this Mac? Alfred and other apps using this sign-in will also need to sign in again.'))return;
   await actions.request('/api/connections/logout',{});await actions.refresh();
  }));
  pane.querySelector('[data-core-login]')?.addEventListener('click',run(async()=>{
   const result=await actions.request('/api/connections/login',{});
   if(!result?.url)throw Error('No sign-in link was returned.');
   const url=new URL(result.url);
   if(url.protocol!=='https:'||url.username||url.password||!(url.hostname==='composio.dev'||url.hostname.endsWith('.composio.dev')))throw Error('Unexpected sign-in link');
   const a=document.createElement('a');a.href=url.href;a.target='_blank';a.rel='noopener noreferrer';a.className='connection-auth-link';a.textContent='Continue Composio sign-in ↗';pane.querySelector('[data-core-link]').replaceChildren(a);message('Complete sign-in in browser, then refresh accounts.');
  }));
  info.querySelectorAll('[data-core-service]').forEach(b=>b.onclick=()=>actions.select(b.dataset.coreService));
  info.querySelector('form').onsubmit=run(async e=>{
   const form=e.currentTarget,button=form.querySelector('button'),status=info.querySelector('[data-catalogue-status]'),results=info.querySelector('[data-catalogue-results]');button.disabled=true;status.textContent='Searching the app catalogue…';results.replaceChildren();
   try{
    const data=await actions.request('/api/connections/catalogue/search',{query:form.query.value.trim()});
    status.textContent=data.items.length?`${data.items.length} apps found. Configure an app to connect an account.`:'No matching apps found.';
    results.innerHTML=data.items.map(app=>`<div class="connection-result-row"><strong>${E(app.name)}</strong><span>${E(app.description)}</span><button class="connection-use-id" data-catalogue-app="${E(app.id)}">Configure ${E(app.name)}</button></div>`).join('');
    results.querySelectorAll('[data-catalogue-app]').forEach(b=>b.onclick=run(async()=>{
     b.disabled=true;try{const selected=await actions.request('/api/connections/catalogue/select',{slug:b.dataset.catalogueApp});await actions.refresh();actions.select(selected.selected);}finally{b.disabled=false;}
    }));
   }finally{button.disabled=false;}
  });
  if(state.installing)setTimeout(()=>{if(!pane.hidden&&pane.querySelector('[data-core-install]'))actions.refresh().catch(e=>message(e.message,true));},1500);
 }
 window.ScylaxCoreConnections={cards,detail};
})();
