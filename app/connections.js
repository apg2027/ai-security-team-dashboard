/* Dedicated connections inside Control's existing Integrations section. */
(() => {
  const E=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const operations={github:{repositories:'Repositories',issues:'Issues',pull_requests:'Pull requests'},googlecalendar:{calendars:'Calendars',events:'Upcoming events'},slack:{channels:'Channels',messages:'Channel messages'},notion:{search:'Search pages',page:'Read page'},obsidian:{notes:'Find notes',note:'Read note'},azure_devops:{projects:'Projects',repositories:'Repositories',work_items:'Search work items'},microsoft_security:{incidents:'Active incidents',alerts:'New alerts',devices:'Devices',sign_ins:'Failed sign-ins'},aws_security:{findings:'New Security Hub findings',threats:'GuardDuty findings',instances:'EC2 instances',user:'IAM user'},aws_monitor:{events:'CloudTrail events',alarms:'Alarms firing',log_groups:'Log groups',sign_ins:'Console sign-ins'},gcp_security:{findings:'Active findings',instances:'Compute instances',firewall:'Firewall rules open to the internet',iam:'IAM policy'},gcp_monitor:{audit:'Admin activity',failures:'Failed calls',alerts:'Alert policies',logs:'Log query'},gmail:{messages:'Find messages',message:'Message summary'}};
  const hints={github:'owner/repository for issues or pull requests',googlecalendar:'Calendar ID, or leave empty for primary',slack:'Channel ID for messages',notion:'Search text, or page ID when reading a page',obsidian:'Search text, or a relative note path',azure_devops:'Project name for repositories, or text to search work items',microsoft_security:'Device name prefix, or a user principal name for failed sign-ins',aws_security:'Instance Name prefix, or an IAM user name',aws_monitor:'Event name (for example ConsoleLogin), or a log group prefix',gcp_security:'Severity (HIGH), an instance name prefix, or a member for the IAM policy',gcp_monitor:'A method (SetIamPolicy) for activity, or a Logging filter',gmail:'Gmail search, or a message ID for summary'};
  let host,state,selected=null,voice='',busy=false,pending=0;
  const request=async(path,body)=>{const r=await fetch(path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error||'Connection request failed');return d;};
  function status(message,bad=false){const el=host.querySelector('#connection-feedback');el.textContent=message;el.classList.toggle('warn',bad);}
  const MAX_CALENDARS=5;
  function limitCalendars(section){
    const boxes=[...section.querySelectorAll('[data-calendar-list] input')],count=boxes.filter(b=>b.checked).length;
    boxes.forEach(b=>{b.disabled=!b.checked&&count>=MAX_CALENDARS;});
    section.querySelector('[data-calendar-save]').disabled=count<1;
    if(section.querySelector('[data-calendar-save]').hidden)return; // keep the partial-discovery notice
    section.querySelector('[data-calendar-status]').textContent=!boxes.length?'No calendars are available for this account.':
      count<1?'Choose at least one calendar.':`${count} of ${boxes.length} selected${count>=MAX_CALENDARS?' · maximum reached':''}.`;
  }
  const run=fn=>async e=>{const button=e?.currentTarget;if(button?.tagName==='BUTTON')button.disabled=true;try{await fn(e);}catch(err){status(err.message,true);}finally{if(button?.tagName==='BUTTON')button.disabled=false;}};
  async function refresh(fresh=false){const version=++pending;const next=await request('/api/connections'+(fresh?'?refresh=1':''));if(version!==pending)return;state=next;drawCards();if(selected)detail(selected);}
  function agentBoxes(id,checked){return state.agents.map(a=>`<label><input type="checkbox" name="agent" value="${E(a.id)}" ${checked.includes(a.id)?'checked':''} ${['gmail','googlecalendar'].includes(id)&&!['default','assistant'].includes(a.id)?'disabled':''}><span>${E(a.name)}</span></label>`).join('');}
  // The crew can change while this page stays open (an agent added, restored or archived). Re-read only the
  // agent list and redraw only the open connection's checkboxes, keeping any ticks not saved yet.
  let agentsChecked=0;
  async function syncAgents(){
    if(!state||busy||Date.now()-agentsChecked<5000)return;agentsChecked=Date.now();
    const next=await request('/api/connections').catch(()=>null);
    if(!next?.agents||JSON.stringify(next.agents)===JSON.stringify(state.agents))return;
    state.agents=next.agents;
    const boxes=host.querySelector('#connection-detail:not([hidden]) .connection-agents');
    if(boxes&&selected)boxes.innerHTML=agentBoxes(selected,[...boxes.querySelectorAll('input:checked')].map(b=>b.value));
  }
  // Built-in API connections (AWS) describe their settings as fields; the server checks every value on save.
  function nativeFields(c){return c.fields.map(f=>f.kind==='secret'?`<p class="connection-hint">The app signs its own requests; the secret stays in its secret store, never a file. ${c.connected?'Ready to sign in.':'Not ready to sign in yet.'} To add or replace it:</p><code class="connection-hint">${E(c.secret_help||'')}</code>`:`<label>${E(f.label)}${f.kind==='select'?`<select data-field="${E(f.id)}">${(f.options||[]).map(([v,t])=>`<option value="${E(v)}" ${v===f.value?'selected':''}>${E(t)}</option>`).join('')}</select>`:f.kind==='textarea'?`<textarea data-field="${E(f.id)}" rows="3" placeholder="${E(f.placeholder||'')}" spellcheck="false">${E(f.value)}</textarea>`:`<input data-field="${E(f.id)}" value="${E(f.value)}" placeholder="${E(f.placeholder||'')}" autocomplete="off" spellcheck="false">`}</label>${f.hint?`<p class="connection-hint">${E(f.hint)}</p>`:''}`).join('');}
  function card(c){const on=c.status==='connected';return `<button type="button" class="scenario-card connection-card ${on?'on':''} ${selected===c.id?'active':''}" data-connection="${c.id}" aria-pressed="${selected===c.id}"><span class="connection-card-top"><span class="connection-emblem">${icon(c.id==='github'?'code':c.id==='googlecalendar'?'radar':'book',18)}</span><span class="scenario-tag ${on?'live':''}">${E(c.status.replace(/_/g,' '))}</span></span><span class="scenario-name">${E(c.name)}</span><span class="scenario-line">${E(c.description)}</span><span class="connection-card-foot">${c.agents.length?c.agents.length+' assigned':c.connected?'Choose agents':c.id==='obsidian'?'Choose a vault':c.id==='azure_devops'?'Add organization and token':c.fields?'Add sign-in details':'Connect account'}<span>Manage ${icon('penline',11)}</span></span></button>`;}
  // Cards are grouped by how they connect (Composio, or directly by this server), then by vendor.
  const VENDORS=[['Google',/^(google|gmail)/],['Microsoft',/^(microsoft|azure|outlook|onedrive|sharepoint)/],['Amazon Web Services',/^(aws|amazon)/],['Google Cloud',/^gcp/]];
  const vendorOf=id=>(VENDORS.find(([,re])=>re.test(id))||['Other apps'])[0];
  // Groups fold to save space. Top groups start open and vendor sections start folded; what this viewer
  // opens or folds is remembered on this device only. The section holding the open card always stays open.
  const OPEN_KEY='scylax.integrations.open';
  const opened=(()=>{try{return JSON.parse(localStorage.getItem(OPEN_KEY))||{};}catch{return {};}})();
  const isOpen=(key,fallback)=>key in opened?!!opened[key]:fallback;
  const chevron='<span class="connection-chevron" aria-hidden="true"></span>';
  const short=name=>name.replace(/^(Google|Microsoft)\s+/,'');
  function group(key,title,lead,list){
    const live=list.filter(c=>c.status==='connected').length;
    const vendors=[...VENDORS.map(([v])=>v),'Other apps'].map(v=>[v,list.filter(c=>vendorOf(c.id)===v)]).filter(([,l])=>l.length);
    const sections=vendors.map(([v,l])=>{
      const k=key+':'+v,on=l.filter(c=>c.status==='connected').length,holds=l.some(c=>c.id===selected);
      return `<details class="connection-subgroup" data-group="${E(k)}" ${isOpen(k,false)||holds?'open':''}><summary class="connection-subhead">${chevron}${E(v)}<span class="connection-count">${on} of ${l.length}</span><span class="connection-preview">${E(l.map(c=>short(c.name)).join(' · '))}</span></summary><div class="connection-cards">${l.map(card).join('')}</div></details>`;
    }).join('');
    return `<details class="connection-group" data-group="${E(key)}" ${isOpen(key,true)?'open':''}><summary class="connection-group-head"><h3>${chevron}${E(title)}</h3><span>${live} of ${list.length} connected</span></summary><div class="connection-group-body">`+
      (lead?`<div class="connection-cards">${lead}</div>`:'')+sections+'</div></details>';
  }
  function drawCards(){
    const core=document.createElement('template');core.innerHTML=window.ScylaxCoreConnections?.cards(state)||'';
    const coreCard=id=>core.content.querySelector(`[data-connection="${id}"]`)?.outerHTML||'';
    const local=state.connections.filter(c=>c.source==='local');
    const cards=host.querySelector('#connection-cards');
    cards.innerHTML=group('composio','Composio',coreCard('composio'),state.connections.filter(c=>c.source!=='local'))+group('direct','Direct connections',coreCard('wingman'),local);
    cards.querySelectorAll('details[data-group]').forEach(d=>d.addEventListener('toggle',()=>{opened[d.dataset.group]=d.open;try{localStorage.setItem(OPEN_KEY,JSON.stringify(opened));}catch{}}));
    host.querySelector('#connection-account').textContent=state.error||'Composio connected · accounts are managed locally';
    host.querySelector('#connection-account').classList.toggle('warn',!!state.error);
    host.querySelector('#connection-signin').hidden=state.signed_in;
    host.querySelector('#connection-signin').disabled=false;
    if(state.signing_in && state.signin_url){
      const feedback=host.querySelector('#connection-feedback');
      if(!feedback.querySelector('.connection-auth-link')){
        const anchor=document.createElement('a');
        anchor.href=state.signin_url;
        anchor.target='_blank';
        anchor.rel='noopener noreferrer';
        anchor.textContent='Continue Composio sign-in ↗';
        anchor.className='connection-auth-link';
        feedback.replaceChildren(anchor);
      }
    }
    host.querySelectorAll('[data-connection]').forEach(b=>b.onclick=run(async()=>{if(selected===b.dataset.connection)return;selected=b.dataset.connection;drawCards();detail(selected);const pane=host.querySelector('#connection-detail');pane.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});syncAgents();}));
  }
  function detail(id){
    if(id==='wingman'||id==='composio'){window.ScylaxCoreConnections.detail(host.querySelector('#connection-detail'),id,state,{request,refresh:()=>refresh(true),updateWingman:next=>{state.wingman=next;drawCards();},select:key=>{selected=key;drawCards();detail(key);},close:()=>{host.querySelector('#connection-detail').hidden=true;selected=null;drawCards();}});return;}
    const c=state.connections.find(c=>c.id===id);if(!c)return;
    const pane=host.querySelector('#connection-detail');pane.hidden=false;
    pane.innerHTML=`<header class="connection-detail-head"><div><div class="scenario-num">${c.id==='obsidian'?(state.cloud_vault?'Cloud vault':'Local vault'):'Connected workspace'} / ${E({home_only:'No agent access',read_only:'Read only',approval:'Approval for changes',full:'Full access'}[c.access])}</div><h3>${E(c.name)}</h3><p>${E(c.description)}</p></div><button class="model-refresh" id="connection-close" aria-label="Close connection details">Close ×</button></header><div class="connection-detail-columns"><form id="connection-settings"><div class="meter-label">Connection</div>${c.id==='obsidian'&&state.cloud_vault?`<label>Vault folder<input id="connection-vault" value="${E(state.cloud_vault)}" readonly></label><p class="connection-hint">Cloud vault: the Azure Files share mounted into Jarvis. Sync it with your Mac to edit notes in Obsidian.</p>`:c.id==='obsidian'?`<label>Vault folder<input id="connection-vault" list="connection-vault-options" value="${E(c.vault)}" placeholder="/Users/you/Documents/My Vault" autocomplete="off"><datalist id="connection-vault-options">${(state.vaults||[]).map(v=>`<option value="${E(v.path)}">${E(v.name)}</option>`).join('')}</datalist></label><p class="connection-hint">Choose your local Obsidian vault. Notes stay on this Mac.</p>`:c.id==='azure_devops'?`<label>Organization<input id="connection-organization" value="${E(c.organization)}" placeholder="devsecopslabz" autocomplete="off" spellcheck="false"></label><label>Sign in with<select id="connection-auth"><option value="identity" ${c.auth==='identity'?'selected':''}>Azure identity (no token)</option><option value="pat" ${c.auth!=='identity'?'selected':''}>Personal access token</option></select></label><p class="connection-hint">The name in dev.azure.com/&lt;organization&gt;. ${c.auth==='identity'?`No token is stored: the app signs in with its Azure identity. ${c.connected?'Sign-in available.':'No sign-in yet.'}`:`The app signs in with a personal access token from its secret store, never a file. ${c.connected?'Token found.':'No token yet.'} To add or replace it:`}</p><code class="connection-hint">${E(c.secret_help||'')}</code>`:c.id==='microsoft_security'?`<label>Tenant ID<input id="connection-tenant" value="${E(c.tenant_id)}" placeholder="Directory (tenant) ID" autocomplete="off" spellcheck="false"></label><label>Sign in with<select id="connection-auth"><option value="app" ${c.auth!=='identity'?'selected':''}>App registration (client secret)</option><option value="identity" ${c.auth==='identity'?'selected':''}>Azure managed identity (when hosted)</option></select></label><label>Client ID<input id="connection-client" value="${E(c.client_id)}" placeholder="Application (client) ID" autocomplete="off" spellcheck="false"></label><p class="connection-hint">Calls Defender, Graph security and Sentinel as an application. Reads run straight away; blocking, isolating and incident changes follow the permission below, and isolating a device always waits for you. ${c.connected?'Ready to sign in.':'Not ready to sign in yet.'}</p><code class="connection-hint">${E(c.secret_help||'')}</code><label>Protected accounts<textarea id="connection-protected" rows="3" placeholder="One per line: emergency-access and other accounts agents must never block" spellcheck="false">${E((c.protected||[]).join('\n'))}</textarea></label><p class="connection-hint">Accounts with an Entra admin role are refused automatically.</p><details class="connection-hint" ${c.sentinel_workspace?'open':''}><summary>Microsoft Sentinel (optional)</summary><label>Subscription ID<input id="connection-sentinel-subscription" value="${E(c.sentinel_subscription)}" autocomplete="off" spellcheck="false"></label><label>Resource group<input id="connection-sentinel-group" value="${E(c.sentinel_resource_group)}" autocomplete="off" spellcheck="false"></label><label>Workspace name<input id="connection-sentinel-workspace" value="${E(c.sentinel_workspace)}" autocomplete="off" spellcheck="false"></label><label>Workspace ID<input id="connection-sentinel-workspace-id" value="${E(c.sentinel_workspace_id)}" autocomplete="off" spellcheck="false"></label></details>`:c.fields?nativeFields(c):`<label>Account<select id="connection-selected-account"><option value="">Choose an account</option>${c.accounts.map(a=>`<option value="${E(a.id)}" ${a.id===c.account?'selected':''} ${a.status!=='ACTIVE'?'disabled':''}>${E(a.label)} · ${E(a.status.toLowerCase())}</option>`).join('')}</select></label>${id==='outlook'?`<label>Mailbox email<input data-field="mailbox" value="${E(c.mailbox||'')}" placeholder="securityteam@example.com" autocomplete="off"></label><p class="connection-hint">Agent tools and Home use this mailbox and its primary calendar.</p>`:''}${id==='github'?`<p class="connection-hint">Authenticated user login. Organizations (AISWFACTORY, Latestinc, etc.) are accessed through this account and selected in Repos on Home below.</p>`:''}<div class="connection-link-row"><input id="connection-alias" aria-label="New account label" placeholder="Label for an additional account"><button type="button" class="model-refresh" id="connection-link">${c.accounts.length?'Add account':'Connect'}</button></div><div id="connection-authorization"></div>`}<label>Permissions<select id="connection-access">${['gmail','googlecalendar'].includes(id)?`<option value="home_only" ${c.access==='home_only'?'selected':''}>No agent access (Home only)</option>`:''}<option value="read_only" ${c.access==='read_only'?'selected':''}>Read only</option><option value="approval" ${c.access==='approval'?'selected':''}>Approval for changes</option><option value="full" ${c.access==='full'?'selected':''}>Full access</option></select></label><div class="meter-label connection-agent-heading">Agent access</div><p class="connection-hint">Assigned agents receive this connection in new conversations.</p><div class="connection-agents">${agentBoxes(id,c.agents)}</div><div class="connection-setting-actions"><button class="model-refresh" type="submit">Save connection</button>${c.connected||c.paused?`<button class="model-refresh" type="button" id="connection-pause">${c.paused?'Resume':'Pause'}</button>`:''}${!c.removed&&(c.agents.length||c.vault)?'<button class="model-refresh connection-remove" type="button" id="connection-remove">Remove from Scylax</button>':''}</div><p class="connection-hint">Remove from Scylax withdraws agent access and preserves the shared account. Disconnect account removes that account from Composio.</p></form><section class="connection-browser"><div class="meter-label">Explore ${E(c.name)}</div><form id="connection-browse"><label>View<select id="connection-operation">${Object.entries(operations[id]||{}).map(([k,v])=>`<option value="${k}">${E(v)}</option>`).join('')}</select></label><label>Search or item ID<input id="connection-query" placeholder="${E(hints[id]||'Discover available actions')}"></label><button class="model-refresh" type="submit">Load results</button></form><div id="connection-results"><div class="connection-empty">${icon('book',24)}<p>Choose a view to explore this connection.</p></div></div></section></div>`;
    if(id==='googlecalendar'||id==='zoho_calendar'){
      pane.querySelector('.connection-setting-actions').insertAdjacentHTML('beforebegin', `<section class="connection-calendar-selection"><div class="meter-label">Home agenda calendars</div><p class="connection-hint">Primary is the default. Choose up to five accessible calendars.</p><button type="button" class="model-refresh" data-calendar-discover>Find calendars</button><div data-calendar-list role="group" aria-label="Calendars to show"></div><button type="button" class="model-refresh" data-calendar-save hidden>Save calendar selection</button><p class="connection-hint" data-calendar-status role="status"></p></section>`);
      const section=pane.querySelector('.connection-calendar-selection');
      section.querySelector('[data-calendar-discover]').onclick=run(async()=>{
        const result=await request('/api/connections/calendars?provider='+encodeURIComponent(id));
        const chosen=new Set((result.selection.calendars||[]).map(row=>row.id));
        // The stored default is the alias "primary"; Google lists that calendar under its real ID.
        const isChosen=row=>chosen.has(row.id)||(row.primary&&chosen.has('primary'));
        const list=section.querySelector('[data-calendar-list]');
        list.innerHTML=result.calendars.map(row=>`<label><input type="checkbox" value="${E(row.id)}" ${isChosen(row)?'checked':''}><span>${E(row.name)}${row.primary?' · Primary':''}</span></label>`).join('');
        list.onchange=()=>limitCalendars(section);
        section.querySelector('[data-calendar-save]').hidden=!!result.partial;
        limitCalendars(section);
        if(result.partial)section.querySelector('[data-calendar-status]').textContent='Only part of the calendar list was returned; selection cannot be saved yet.';
      });
      section.querySelector('[data-calendar-save]').onclick=run(async()=>{
        const ids=[...section.querySelectorAll('[data-calendar-list] input:checked')].map(input=>input.value);
        await request('/api/connections/calendars',{provider:id,ids});
        section.querySelector('[data-calendar-status]').textContent='Selection saved. Refreshing the agenda…';
      });
    }
    if(id==='gmail'||id==='googlecalendar'){
      const names={home_only:'No agent access (Home only)',read_only:'Read only',approval:'Approval for changes',full:'Full access'};
      const levels=v=>Object.entries(names).map(([k,t])=>`<option value="${k}" ${k===v?'selected':''}>${E(t)}</option>`).join('');
      const taken=new Set([c.account,...c.extra_accounts.map(a=>a.account)]);
      const spare=c.accounts.filter(a=>a.status==='ACTIVE'&&!taken.has(a.id));
      pane.querySelector('.connection-setting-actions').insertAdjacentHTML('beforebegin', `<section class="connection-calendar-selection connection-extra-accounts"><div class="meter-label">More accounts</div><p class="connection-hint">Home shows every account together, labelled. Each has its own permissions, and agents must name the account for any change.${id==='googlecalendar'?' Extra accounts show their primary calendar.':''}</p>${c.extra_accounts.map(a=>`<div class="connection-link-row"><span>${E(a.label)}${a.status==='ACTIVE'?'':' · '+E(a.status.toLowerCase())}</span><select data-extra-level="${E(a.account)}" aria-label="Agent access for ${E(a.label)}">${levels(a.access)}</select><button type="button" class="model-refresh connection-remove" data-extra-remove="${E(a.account)}">Stop using</button></div>`).join('')}${spare.length?`<label>Label for ${E(c.accounts.find(a=>a.id===c.account)?.label||'the main account')}<input data-extra-main value="${c.label==='Main'?'':E(c.label)}" placeholder="business" maxlength="30"></label><label>Also use<select data-extra-account>${spare.map(a=>`<option value="${E(a.id)}">${E(a.label)}</option>`).join('')}</select></label><label>Label<input data-extra-label placeholder="personal" maxlength="30"></label><label>Permissions<select data-extra-access>${levels('read_only')}</select></label><button type="button" class="model-refresh" data-extra-save>Use this account too</button>`:`<p class="connection-hint">To add another, use Add account above, then return here.</p>`}</section>`);
      const section=pane.querySelector('.connection-extra-accounts');
      section.querySelectorAll('[data-extra-remove]').forEach(b=>b.onclick=run(async()=>{if(!confirm('Stop using this account here? It stays connected to Composio.'))return;state=await request('/api/connections/extra',{provider:id,account:b.dataset.extraRemove,remove:true});drawCards();detail(id);status('Account removed from Scylax. Refreshing…');}));
      section.querySelectorAll('[data-extra-level]').forEach(s=>s.onchange=run(async()=>{if(s.value==='full'&&!confirm('Full access lets assigned agents run actions on this account without asking for approval. Enable it?')){detail(id);return;}state=await request('/api/connections/extra',{provider:id,account:s.dataset.extraLevel,access:s.value});drawCards();detail(id);status('Access level saved. It applies to new agent requests.');}));
      const save=section.querySelector('[data-extra-save]');
      if(save)save.onclick=run(async()=>{const chosen=section.querySelector('[data-extra-access]').value;if(chosen==='full'&&!confirm('Full access lets assigned agents run actions on this account without asking for approval. Enable it?'))return;state=await request('/api/connections/extra',{provider:id,account:section.querySelector('[data-extra-account]').value,label:section.querySelector('[data-extra-label]').value,main_label:section.querySelector('[data-extra-main]').value,access:chosen});drawCards();detail(id);status('Account added. Refreshing Home…');});
    }
    if(id==='github'){
      pane.querySelector('.connection-setting-actions').insertAdjacentHTML('beforebegin', `<section class="connection-calendar-selection connection-github-repos"><div class="meter-label">Repos on Home</div><p class="connection-hint">Home shows only these repos. With none chosen, it follows the repos you pushed to most recently. Up to eight. Organisation repos need Composio approved for that organisation on GitHub.</p><div data-repo-list role="group" aria-label="Repositories to follow"></div><div class="connection-link-row"><input data-repo-add aria-label="Add a repository" placeholder="owner/repository" autocomplete="off" spellcheck="false"><button type="button" class="model-refresh" data-repo-add-button>Add</button></div><button type="button" class="model-refresh" data-repo-save>Save repos</button><p class="connection-hint" data-repo-status role="status"></p></section>`);
      const section=pane.querySelector('.connection-github-repos'),list=section.querySelector('[data-repo-list]'),say=t=>{section.querySelector('[data-repo-status]').textContent=t;};
      let info={picked:[],suggestions:[],missing:[],max:8};
      const draw=(checked)=>{
        const all=[...new Set([...checked,...info.picked,...info.suggestions])];
        list.innerHTML=all.map(r=>`<label><input type="checkbox" value="${E(r)}" ${checked.includes(r)?'checked':''}><span>${E(r)}${info.missing.includes(r)?' · not visible to this connection':''}</span></label>`).join('');
        const limit=()=>{const boxes=[...list.querySelectorAll('input')],n=boxes.filter(b=>b.checked).length;boxes.forEach(b=>{b.disabled=!b.checked&&n>=info.max;});say(`${n} of ${info.max} followed${n>=info.max?' · maximum reached':''}.`);};
        list.onchange=limit;limit();
      };
      const current=()=>[...list.querySelectorAll('input:checked')].map(b=>b.value);
      request('/api/connections/github/repos').then(r=>{info=r;draw(r.picked);}).catch(err=>say(err.message));
      const add=()=>{const input=section.querySelector('[data-repo-add]');const v=input.value.trim().replace(/^https?:\/\/github\.com\//,'').replace(/^(?:orgs|organizations)\//,'').replace(/\.git$/,'').replace(/\/+$/,'');
        if(!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/.test(v)){say('Enter a repository as owner/repository.');return;}
        const now=current();if(now.length>=info.max){say(`Up to ${info.max} repos.`);return;}
        if(!now.includes(v))now.push(v);draw(now);input.value='';};
      section.querySelector('[data-repo-add-button]').onclick=add;
      section.querySelector('[data-repo-add]').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();add();}};
      section.querySelector('[data-repo-save]').onclick=run(async()=>{info=await request('/api/connections/github/repos',{repos:current()});draw(info.picked);say('Saved. Refreshing GitHub on Home…');});
    }
    pane.querySelector('#connection-close').onclick=()=>{pane.hidden=true;selected=null;drawCards();};
    if(c.id!=='obsidian'&&c.accounts.length){
      const button=document.createElement('button');button.type='button';button.className='model-refresh connection-remove';button.textContent='Disconnect account';
      button.onclick=run(async()=>{const account=pane.querySelector('#connection-selected-account').value;if(!account)throw Error('Choose an account first.');if(!confirm(`Disconnect this ${c.name} account from Composio? Alfred and other apps sharing this account will also lose its access.`))return;await request('/api/connections/disconnect',{provider:id,account});await refresh(true);status('Account disconnected.');});
      pane.querySelector('.connection-setting-actions').append(button);
    }
    pane.querySelector('#connection-settings').onsubmit=run(async e=>{e.preventDefault();if(busy)return;busy=true;try{if(pane.querySelector('#connection-access').value==='full'&&c.access!=='full'&&!confirm('Full access lets assigned agents run actions without asking for approval. Enable it?'))return;state=await request('/api/connections/configure',{provider:id,action:'save',access:pane.querySelector('#connection-access').value,account:pane.querySelector('#connection-selected-account')?.value,vault:pane.querySelector('#connection-vault')?.value,organization:pane.querySelector('#connection-organization')?.value,auth:pane.querySelector('#connection-auth')?.value,tenant_id:pane.querySelector('#connection-tenant')?.value,client_id:pane.querySelector('#connection-client')?.value,protected:pane.querySelector('#connection-protected')?.value,sentinel_subscription:pane.querySelector('#connection-sentinel-subscription')?.value,sentinel_resource_group:pane.querySelector('#connection-sentinel-group')?.value,sentinel_workspace:pane.querySelector('#connection-sentinel-workspace')?.value,sentinel_workspace_id:pane.querySelector('#connection-sentinel-workspace-id')?.value,agents:[...pane.querySelectorAll('[name="agent"]:checked')].map(e=>e.value),...Object.fromEntries([...pane.querySelectorAll('#connection-settings [data-field]')].map(el=>[el.dataset.field,el.value]))});drawCards();detail(id);status('Connection saved. Agent tools are available in new conversations.');}finally{busy=false;}});
    const link=pane.querySelector('#connection-link');if(link)link.onclick=run(async()=>{status('Preparing a secure authorization link…');const result=await request('/api/connections/connect',{provider:id,alias:pane.querySelector('#connection-alias').value});const url=new URL(result.url);if(url.protocol!=='https:'||!url.hostname.endsWith('.composio.dev')&&url.hostname!=='composio.dev')throw Error('Unexpected authorization link');pane.querySelector('#connection-authorization').innerHTML=`<a class="connection-auth-link" href="${E(url.href)}" target="_blank" rel="noopener noreferrer">Continue securely with ${E(c.name)} ↗</a><p class="connection-hint">Return here and refresh connections after authorizing.</p>`;status('Authorization is ready. Use the link in the connection panel.');});
    for(const [selector,action] of [['#connection-pause',c.paused?'resume':'pause'],['#connection-remove','remove']]){const button=pane.querySelector(selector);if(button)button.onclick=run(async()=>{if(action==='remove'&&!confirm(`Remove ${c.name} from Scylax and unassign its agents?`))return;state=await request('/api/connections/configure',{provider:id,action});drawCards();detail(id);status(action==='remove'?'Removed from Scylax.':action==='pause'?'Connection paused.':'Connection resumed.');});}
    pane.querySelector('#connection-browse').onsubmit=run(async e=>{e.preventDefault();const button=pane.querySelector('#connection-browse button');button.disabled=true;const resultEl=pane.querySelector('#connection-results');resultEl.innerHTML='<p class="connection-hint" role="status">Loading…</p>';try{const d=await request('/api/connections/read',{provider:id,operation:pane.querySelector('#connection-operation').value,query:pane.querySelector('#connection-query').value});renderResult(resultEl,d.data);status('Results loaded.');}catch(err){resultEl.innerHTML='<p class="connection-hint">Could not load results.</p>';throw err;}finally{button.disabled=false;}});
    window.ScylaxConnectionActions?.mount(pane,c.access==='home_only'?{...c,access:'read_only'}:c);
  }
  // Each result opens where it lives; links.js decides between the app and the browser.
  function openLink(item){
    let href='';
    if(selected==='obsidian'&&typeof item.path==='string'){
      const vault=state?.connections.find(c=>c.id==='obsidian')?.vault_name||'';
      if(vault)href=`obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(item.path)}`;
    }else{
      const raw=[item.url,item.html_url,item.htmlLink,item.permalink,item.web_url].find(v=>typeof v==='string');
      try{if(raw&&new URL(raw).protocol==='https:')href=raw;}catch(_){}
    }
    const name={notion:'Notion',obsidian:'Obsidian',googlecalendar:'Calendar',github:'GitHub',gmail:'Gmail'}[selected]||'source';
    return href?`<a class="connection-open" href="${E(href)}" target="_blank" rel="noopener noreferrer">Open in ${E(name)} ↗</a>`:'';
  }
  function renderResult(el,data){
    if(data?.text!==undefined){el.innerHTML='<article class="connection-note"></article>';el.firstChild.textContent=data.text;return;}
    const rows=Array.isArray(data)?data:data?.items||data?.results||data?.channels||data?.messages||data?.notes;
    if(Array.isArray(rows)){
      el.innerHTML=rows.length?rows.map(item=>{const notionTitle=Object.values(item.properties||{}).find(p=>p.type==='title')?.title?.map(t=>t.plain_text||t.text?.content||'').join('');const block=item[item.type]?.rich_text?.map(t=>t.plain_text||t.text?.content||'').join('');const title=item.full_name||item.summary||item.title||notionTitle||item.name||item.text||block||item.path||item.id||'Untitled';const sub=item.start?.dateTime||item.start?.date||item.path||item.snippet||item.description||item.id||'';return `<div class="connection-result-row"><strong>${E(typeof title==='string'?title:JSON.stringify(title))}</strong><span>${E(String(sub).slice(0,500))}</span>${openLink(item)}${item.id||item.path?`<button type="button" class="connection-use-id" data-query="${E(item.path||item.full_name||item.id)}">Use ${item.path?'path':item.full_name?'repository':'ID'}</button>`:''}</div>`;}).join(''):'<div class="connection-empty"><p>No results found.</p></div>';
      el.querySelectorAll('[data-query]').forEach(b=>b.onclick=()=>{host.querySelector('#connection-query').value=b.dataset.query;host.querySelector('#connection-query').focus();});
    }else{el.innerHTML='<pre class="connection-note"></pre>';el.firstChild.textContent=JSON.stringify(data,null,2);}
  }
  window.JarvisConnections={render(grid,voiceHtml){
    host=grid;
    if(!host.querySelector('#connection-cards')){host.className='connection-workspace';host.innerHTML='<div class="connection-overview"><p id="connection-account" class="ctl-voice-sub">Checking connected accounts…</p><button type="button" class="model-refresh" id="connection-signin" hidden>Sign in to Composio</button><button type="button" class="model-refresh" id="connection-refresh">Refresh connections</button></div><p id="connection-feedback" role="status" aria-live="polite"></p><div id="connection-cards" class="connection-groups"></div><section id="connection-detail" class="connection-detail" hidden></section><div class="connection-voice"></div>';host.querySelector('#connection-signin').onclick=run(async()=>{const result=await request('/api/connections/login',{});if(result?.url){const anchor=document.createElement('a');anchor.href=result.url;anchor.target='_blank';anchor.rel='noopener noreferrer';anchor.textContent='Continue Composio sign-in ↗';anchor.className='connection-auth-link';const feedback=host.querySelector('#connection-feedback');feedback.replaceChildren(anchor);status('Authorization link ready. Click the link above to log in.');}});host.querySelector('#connection-refresh').onclick=run(async()=>{await refresh(true);status('Connection status refreshed.');});refresh().catch(e=>status(e.message,true));}
    else syncAgents();
    if(voice!==voiceHtml){voice=voiceHtml;const voiceEl=host.querySelector('.connection-voice');voiceEl.innerHTML=voiceHtml;voiceEl.querySelectorAll('[data-intg]').forEach(b=>b.onclick=()=>intgAct(b.dataset.intg));}
  }};
})();
