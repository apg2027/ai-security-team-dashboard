(function () {
  const screen = document.getElementById('terminal-screen');
  const status = document.getElementById('term-status');
  const sessions = document.getElementById('term-sessions');
  const term = new Terminal({cursorBlink:true, fontSize:14, scrollback:5000, theme:{background:'#080d14',foreground:'#e5eaf2'}});
  const fit = new FitAddon.FitAddon(); term.loadAddon(fit); term.open(screen);
  let active = null, stream = null, opening = false, inputQueue = Promise.resolve();
  const cursors = new Map();
  async function api(path, body) {
    const r = await fetch('/api/terminal/' + path, body === undefined ? {} : {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
    const d = await r.json(); if(!r.ok) throw Error(d.error || 'Terminal request failed'); return d;
  }
  function error(e) { status.textContent = e.message; }
  async function list() {
    const d = await api('list'); sessions.replaceChildren();
    for (const s of d.sessions) { const o = new Option(`${s.runtime} · ${s.pid}${s.alive?'':' · ended'}`,s.id); sessions.add(o); }
    if(active) sessions.value = active;
  }
  async function open(id) {
    if(opening) return; opening=true;
    try {
      if(stream) stream.close();
      const developmentCard = sessionStorage.getItem('jarvis-development-terminal');
      const d = await api('open',{runtime:document.getElementById('term-runtime').value,cols:term.cols,rows:term.rows,...(id?{id}:developmentCard?{development_card:developmentCard}:{})});
      active=d.session.id; localStorage.setItem('jarvis-terminal',active); term.reset();
      status.textContent=`${d.session.user}@${d.session.host} · ${d.session.runtime} · PID ${d.session.pid}`;
      // A reset screen replays the retained ring from the start.
      stream=new EventSource('/api/terminal/stream?id='+encodeURIComponent(active));
      const current=active;
      stream.onmessage=e=>{ if(current!==active)return; cursors.set(current,e.lastEventId); const raw=atob(e.data); term.write(Uint8Array.from(raw,c=>c.charCodeAt(0))); };
      stream.addEventListener('exit',e=>{stream.close();status.textContent='Session ended · exit '+e.data;list().catch(error);});
      stream.addEventListener('gap',()=>term.writeln('\r\n[Earlier output is no longer retained]\r\n'));
      stream.onerror=()=>{status.textContent='Reconnecting to terminal…';};
      stream.onopen=()=>{status.textContent=`${d.session.runtime} · PID ${d.session.pid}`;};
      await list(); resize(); term.focus();
    } catch(e){error(e);} finally{opening=false;}
  }
  function send(data) {
    if(!active)return;
    const id=active;
    inputQueue=inputQueue.then(()=>api('input',{id,data})).catch(error);
  }
  term.onData(send);
  function resize(){ if(screen.getBoundingClientRect().width<1)return;fit.fit();if(active)api('resize',{id:active,cols:term.cols,rows:term.rows}).catch(error); }
  new ResizeObserver(resize).observe(screen);
  document.getElementById('term-new').onclick=()=>open();
  sessions.onchange=()=>open(sessions.value);
  document.getElementById('term-interrupt').onclick=()=>send('\x03');
  document.getElementById('term-clear').onclick=()=>term.clear();
  document.getElementById('term-close').onclick=async()=>{if(!active)return;try{await api('close',{id:active});if(stream)stream.close();active=null;localStorage.removeItem('jarvis-terminal');status.textContent='Session closed';await list();}catch(e){error(e);}};
  async function commands(){const d=await api('commands');const host=document.getElementById('term-commands');host.replaceChildren();for(const c of d.commands){const b=document.createElement('button');b.textContent=c.label;b.title=c.command;b.onclick=()=>send(c.command+'\r');const remove=document.createElement('button');remove.textContent='×';remove.setAttribute('aria-label','Remove '+c.label);remove.onclick=()=>api('commands',{remove:c.id}).then(commands).catch(error);host.append(b,remove);}}
  document.getElementById('term-save').onsubmit=e=>{e.preventDefault();api('commands',Object.fromEntries(new FormData(e.target))).then(()=>{e.target.reset();return commands();}).catch(error);};
  document.querySelector('[data-nav="terminal"]').addEventListener('click',()=>{if(!active)open(localStorage.getItem('jarvis-terminal'));else resize();commands().catch(error);});
  window.addEventListener('jarvis:development-terminal',()=>open());
  if(location.hash==='#terminal'){open(localStorage.getItem('jarvis-terminal'));commands().catch(error);}
  window.addEventListener('beforeunload',()=>{if(stream)stream.close();});
})();
