import {CASE_SECONDS, OFFICE_CASES, createOfficeWorkflows} from './workflows.js';
import {OFFICE_SEQUENCE,TOUR_SECONDS,workflowStart,officeTimeline} from './timeline.js';
// Public, illustrative Office. All agent actions below are scripted examples.
const crew = [
  ['default', 'Atlas', 'Coordination', 'Connects the team, carries context and keeps human decisions visible.', 5],
  ['watch', 'Watch', 'Detection engineering', 'Correlates a leaked credential with a new sign-in and unusual file transfers.', 6],
  ['relay', 'Relay', 'Incident response', 'Blocks the suspicious destination and prepares containment for approval.', 6],
  ['proof', 'Proof', 'Verification', 'Checks the response against evidence and reports what remains unverified.', 6],
  ['scout', 'Scout', 'Asset discovery', 'Scans the example inventory for affected PHP versions and unreachable assets.', 4],
  ['patch', 'Patch', 'Application security', 'Proposes PHP upgrades, regression checks and a rollback plan.', 4],
  ['ledger', 'Ledger', 'Evidence & knowledge', 'Links observations, decisions and verification into shared incident context.', 5],
  ['gate', 'Gate', 'Identity & access', 'Reviews identity exposure and routes sensitive access changes for approval.', 6],
  ['signal', 'Signal', 'Threat intelligence', 'Connects new advisories and indicators with the organisation’s exposure.', 4],
  ['trace', 'Trace', 'AI security', 'Tests AI tools and agents for prompt injection, data leaks and boundary failures.', 2],
  ['steward', 'Steward', 'Governance', 'Keeps ownership, approvals and unresolved risks visible across the mission.', 2],
].map(([code, name, role, task, slide]) => ({ code, name, role, task, slide }));

const stops = [
  {code:'default', title:'One team. More capacity.', text:'A shared Office makes the work visible. Follow a case between specialists, with your team setting the decisions that need approval.', path:['watch','relay','proof'], slide:2, action:'Follow a mission'},
  {code:'watch', title:'Watch finds the incident.', text:'A leaked credential, an unfamiliar sign-in and unusual transfers become one evidence-backed case: INC-241.', path:['watch','relay','proof'], slide:6, action:'Follow the SOC response'},
  {code:'relay', title:'Relay takes the handoff.', text:'The evidence travels with the case. Relay blocks the destination; password rotation and server isolation remain human decisions.', path:['watch','relay','proof'], slide:6, action:'See the response'},
  {code:'proof', title:'Proof checks the outcome.', text:'Fourteen retries are checked against the evidence. The example traffic has stopped; pending approvals stay open.', path:['watch','relay','proof'], slide:6, action:'Inspect verification'},
  {code:'scout', title:'Scout maps PHP exposure.', text:'Scout checks the asset inventory against the PHP advisory and identifies affected versions. An unreachable asset stays flagged.', path:['scout','patch','proof'], slide:4, action:'Follow the PHP workflow'},
  {code:'patch', title:'Patch proposes the fix.', text:'A targeted upgrade, regression checks and rollback steps go to Proof for staging verification. Production rollout awaits approval.', path:['scout','patch','proof'], slide:4, action:'Inspect the proposed fixes'},
  {code:'ledger', title:'Context becomes shared intelligence.', text:'Ledger links evidence and decisions in the Agentic Galaxy Brain. Atlas shares that context so the next agent can pick up where the last left off.', path:['watch','ledger','default'], slide:5, action:'Open Agentic Galaxy Brain'},
];

export async function createOffice({root, onProgress, onComplete, onInteract, onWorkflow, onFailure, onGuide=()=>{}, onToggleTour=()=>{}}) {
  let ctx, running = false, active = true, elapsed = 0, stopIndex = -1;
  let flight = null, selecting = false, disposed = false, connection = null, lastProgress = -1;
  let mode = 'guided', activeCase = null, caseTime = 0, cases = null;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const stage = root.querySelector('#city3d-stage');
  const title = root.querySelector('#officeStoryTitle'), text = root.querySelector('#officeStoryText');
  const avatar = root.querySelector('#officeStoryAvatar'), role = root.querySelector('#officeStoryRole');
  const workflow = root.querySelector('#officeWorkflow'), path = root.querySelector('#officePath');
  const guide = root.querySelector('#officeGuided'), explore = root.querySelector('#officeExplore'), pauseButton = root.querySelector('#officePause');
  const hint = root.querySelector('#officeHint'), roster = root.querySelector('#officeRoster');
  const sequence=OFFICE_SEQUENCE, duration=TOUR_SECONDS;
  window.__officeSuspended = false;
  window.__officePaused = false;
  window.__city3dIntroDone = true;
  window.NX = {
    byCode: code => crew.find(a => a.code === code), roster: () => crew,
    avatar: a => ({thumb:`crew/${a.code}.jpg`, url:`crew/${a.code}.jpg`}),
  };
  const campus = {width:38, depth:49, radius:34};
  window.__scylaxCampus = campus;
  window.scylaxLive = {
    city3dAgents(agents) {
      agents.push(...crew.map(a => ({...a, id:a.code, seat:a.code, height:3.2, status:'Example workflow', working:false, loadLabel:'Illustrative example · Human approvals retained'})));
    },
    city3dPlan(agents) {
      // Keep the original Office's desk spacing and central Atlas station.
      const others = agents.filter(a => a.code !== 'default');
      others.forEach((a, i) => {const col = i % 4; a.x = col * 6.8 - 12.1 + (col >= 2 ? 3.8 : 0); a.z = Math.floor(i / 4) * 7.8 - 11.7; a.row = Math.floor(i / 4);});
      Object.assign(agents[0], {x:0, z:11.7, row:3, facingInward:true});
      return {...campus, columns:4, rows:3};
    },
    city3dLinks(agents) {
      const index = code => agents.findIndex(a => a.code === code);
      return [['watch','relay','Incident evidence'],['relay','proof','Response verification'],['scout','patch','PHP exposure'],['patch','proof','Proposed upgrade']].map(([a,b,t]) => [index(a),index(b),t]);
    },
    city3dScene(value) {ctx = value;},
  };
  await import('./scene.js');
  await window.initShowcaseOffice();
  if (!ctx || !stage.querySelector('canvas')) throw new Error('Office graphics unavailable');
  const {T, camera, controls, agents, scene, renderer} = ctx;
  // Let the initial still render settle before the visitor sees the canvas.
  const home = {position:camera.position.clone(), target:controls.target.clone()};
  controls.minDistance = 4;
  controls.maxDistance = 30;
  controls.minPolarAngle = .42;
  controls.maxPolarAngle = 1.48;
  controls.enableDamping = !reduced.matches;
  controls.enabled = false;
  controls.zoomToCursor = true;
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', 'Scylax 3D Office. Use the agent buttons to explore the same workflows with a keyboard.');
  canvas.setAttribute('role', 'img');
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-describedby', 'officeHint');
  const cleanups = [];
  function listen(target, event, fn, options) {target.addEventListener(event, fn, options); cleanups.push(() => target.removeEventListener(event, fn, options));}

  function clearConnection() {
    if (!connection) return;
    scene.remove(connection.group);
    connection.group.traverse(o => {o.geometry?.dispose(); o.material?.dispose();});
    connection = null;
  }
  function connect(codes, current) {
    clearConnection();
    if (reduced.matches) return;
    const target = agents.find(a => a.code === current);
    const index = codes.indexOf(current), from = agents.find(a => a.code === codes[Math.max(0,index-1)]);
    const to = index > 0 ? target : agents.find(a => a.code === codes[1]);
    if (!from || !to || from === to) return;
    const start = new T.Vector3(from.x, 3.9, from.z), end = new T.Vector3(to.x, 3.9, to.z);
    const middle = start.clone().lerp(end,.5); middle.y = 6.3;
    const curve = new T.QuadraticBezierCurve3(start,middle,end), group = new T.Group();
    group.add(new T.Line(new T.BufferGeometry().setFromPoints(curve.getPoints(50)),new T.LineBasicMaterial({color:0xd5b489,transparent:true,opacity:.7,toneMapped:false})));
    const packet = new T.Mesh(new T.SphereGeometry(.13,10,8),new T.MeshBasicMaterial({color:0xc6e2c9,toneMapped:false}));
    group.add(packet); scene.add(group); connection = {group,curve,packet,clock:0};
  }
  function flyTo(code, overview = false) {
    const a = agents.find(a => a.code === code);
    if (!a) return;
    const target = overview ? home.target.clone() : new T.Vector3(a.x, 2.2, a.z);
    const position = overview ? home.position.clone() : new T.Vector3(a.x + (a.x > 5 ? -4.1 : 4.1),5.2,a.z + (a.facingInward ? -7.2 : 7.2));
    if (reduced.matches || window.__officePaused) {camera.position.copy(position);controls.target.copy(target);controls.update();flight=null;}
    else flight = {from:camera.position.clone(),targetFrom:controls.target.clone(),position,target,time:0};
    agents.forEach(a => {a.label.disabled=Boolean(flight);});
  }
  function paintPath(codes, current) {
    path.replaceChildren(...codes.map((code,i) => {
      const a = crew.find(a => a.code === code), button = document.createElement('button');
      button.type = 'button';button.dataset.officeAgent = code;
      button.setAttribute('aria-label', `Explore ${a.name}, ${a.role}`);
      if (code === current) button.setAttribute('aria-current','step');
      const img = document.createElement('img');img.src = `crew/${code}.jpg`;img.alt='';img.width=40;img.height=40;
      const label = document.createElement('span');label.textContent = a.name;
      button.append(img,label);
      return button;
    }));
  }
  function showAgent(code, stop = null, overview = false, moveCamera = true) {
    const a = crew.find(a => a.code === code) || crew[0];
    selecting = true;ctx.select(agents.find(v => v.code === a.code));selecting = false;
    avatar.src = `crew/${code}.jpg`;
    role.textContent = `${a.name} · ${a.role}`;
    title.textContent = stop?.title || `${a.name} · ${a.role}`;
    text.textContent = stop?.text || a.task;
    workflow.textContent = stop?.action || (a.slide === 4 ? 'Follow the PHP workflow' : a.slide === 5 ? 'Open Agentic Galaxy Brain' : a.slide === 2 ? 'Follow a mission' : 'Follow the SOC response');
    const slide=stop?.slide ?? a.slide;
    workflow.dataset.slide=String(slide);
    workflow.dataset.case=({1:'kanban',2:'missions',3:'chat',4:'php',5:'brain',6:'soc'})[slide]||'';
    if(workflow.dataset.case) workflow.textContent=`${activeCase===workflow.dataset.case?'Replay':'Run'} ${OFFICE_CASES[workflow.dataset.case].name} in Office`;
    const codes = stop?.path || (a.slide === 4 ? ['scout','patch','proof'] : a.slide === 5 ? ['watch','ledger','default'] : ['watch','relay','proof']);
    paintPath(codes,code);if(!activeCase)connect(codes,code);else clearConnection();if(moveCamera)flyTo(code,overview);
    roster.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.officeAgent === code)));
  }
  function setMode(next) {
    mode = next;root.dataset.officeMode = mode;
    guide.setAttribute('aria-pressed',String(mode === 'guided'));explore.setAttribute('aria-pressed',String(mode === 'explore'));
    controls.enabled = mode === 'explore';
    hint.textContent = mode === 'guided' ? 'Follow SOC, PHP, Kanban, Missions, Galaxy Brain and Agent chat between desks. Select an avatar to inspect a step.' : mode==='workflow' ? 'The work travels with each handoff. Explore to move the camera while the agents work.' : 'Drag to look · Right-drag to move · Scroll or pinch to zoom · Keyboard: arrows to move, Q/E to turn, R to reset';
    root.querySelector('#officeStory').setAttribute('aria-live', mode === 'explore' ? 'polite' : 'off');
  }
  function paintPause() {
    pauseButton.textContent = activeCase && caseTime>=CASE_SECONDS ? 'Replay Office workflow' : window.__officePaused ? 'Resume Office' : 'Pause Office';
    pauseButton.removeAttribute('aria-pressed');
  }
  function clearCase() {activeCase=null;caseTime=0;cases?.clear();}
  function caseStart(key) {return workflowStart(key);}
  function startCase(key,time=0) {
    onInteract();activeCase=key;caseTime=time;elapsed=caseStart(key)+time;
    running=!reduced.matches;window.__officePaused=reduced.matches;stopIndex=-1;
    setMode('workflow');cases.render(key,time);paintPause();
    root.querySelector('#officeCaseStatus').setAttribute('aria-live','polite');
    root.querySelector('#officeMessages').setAttribute('aria-live',key==='chat'?'polite':'off');
    onProgress(elapsed/duration);
  }
  function choose(code) {
    if(activeCase==='chat'&&code==='proof'){startCase('chat',13.5);return;}
    if(activeCase==='brain'&&OFFICE_CASES.brain.shareWith.includes(code)){startCase('brain',code==='relay'?23:26);return;}
    const key=activeCase&&OFFICE_CASES[activeCase].path.includes(code)?activeCase:code==='ledger'?'brain':['watch','relay','proof'].includes(code)?'soc':['scout','patch'].includes(code)?'php':null;
    if(key){startCase(key,Math.max(0,OFFICE_CASES[key].path.indexOf(code))*9);return;}
    onInteract();running=false;window.__officePaused=false;clearCase();
    setMode('explore');showAgent(code);paintPause();
  }
  function frameCaseAgent(code) {
    const a=agents.find(a=>a.code===code);
    const target=new T.Vector3(a.x,3.5,a.z);
    const position=new T.Vector3(a.x+(a.x>5?-3.5:3.5),6,a.z+9);
    if(reduced.matches){camera.position.copy(position);controls.target.copy(target);controls.update();flight=null;}
    else flight={from:camera.position.clone(),targetFrom:controls.target.clone(),position,target,time:0};
    agents.forEach(a=>{a.label.disabled=Boolean(flight);});
  }
  function frameHandoff(from,to) {
    const a=agents.find(a=>a.code===from),b=agents.find(a=>a.code===to);
    const target=new T.Vector3((a.x+b.x)/2,3.3,(a.z+b.z)/2);
    const reach=Math.max(14,Math.abs(a.x-b.x)*.85,Math.abs(a.z-b.z)*.9);
    const position=new T.Vector3(target.x+1,8.5,Math.min(21,target.z+reach));
    if(reduced.matches){camera.position.copy(position);controls.target.copy(target);controls.update();flight=null;}
    else flight={from:camera.position.clone(),targetFrom:controls.target.clone(),position,target,time:0};
    agents.forEach(a=>{a.label.disabled=Boolean(flight);});
  }
  cases=createOfficeWorkflows({ctx,root,reduced,
    focusAgent:(code,description,{camera:follow})=>{showAgent(code,description,false,false);if(follow)frameCaseAgent(code);},
    focusPair:frameHandoff,
    onSeek:index=>{if(activeCase)startCase(activeCase,index*9);}
  });
  roster.replaceChildren(...crew.map(a => {
    const button=document.createElement('button');button.type='button';button.dataset.officeAgent=a.code;
    const img=document.createElement('img');img.src=`crew/${a.code}.jpg`;img.alt='';img.width=30;img.height=30;
    const label=document.createElement('span');label.textContent=a.name;button.append(img,label);return button;
  }));
  listen(root,'click',event => {const b=event.target.closest('[data-office-agent]');if(b)choose(b.dataset.officeAgent);});
  listen(stage,'city:selection',() => {if(selecting)return;const a=agents.find(a=>a.label.getAttribute('aria-pressed')==='true');if(a)choose(a.code);});
  listen(guide,'click',() => {onInteract();clearCase();elapsed=0;stopIndex=-1;running=!reduced.matches;window.__officePaused=reduced.matches;setMode('guided');showAgent('default',stops[0],true);advance(0);paintPause();if(!reduced.matches)onGuide();});
  listen(explore,'click',() => {onInteract();running=Boolean(activeCase)&&caseTime<CASE_SECONDS;window.__officePaused=false;setMode('explore');flight=null;paintPause();});
  listen(pauseButton,'click',() => {if(mode==='guided'){onToggleTour();return;}if(activeCase&&caseTime>=CASE_SECONDS){startCase(activeCase);return;}onInteract();window.__officePaused=!window.__officePaused;running=!window.__officePaused && Boolean(activeCase) && elapsed<duration;controls.enabled=mode==='explore';paintPause();});
  listen(workflow,'click',() => workflow.dataset.case?startCase(workflow.dataset.case):onWorkflow(Number(workflow.dataset.slide)));
  listen(root,'click',event=>{const button=event.target.closest('button[data-office-case]');if(button)startCase(button.dataset.officeCase);});
  listen(root.querySelector('#officeCaseReplay'),'click',()=>{if(activeCase)startCase(activeCase);});
  listen(root.querySelector('#officeCaseNext'),'click',()=>{if(activeCase)startCase(activeCase,Math.min(2,cases.phase+1)*9);});
  listen(root.querySelector('#officeHome'),'click',() => {onInteract();if(!activeCase){running=false;window.__officePaused=false;}setMode('explore');flyTo('default',true);});
  listen(root.querySelector('#officeZoomIn'),'click',() => {onInteract();if(!activeCase)running=false;setMode('explore');flight=null;camera.position.lerp(controls.target,.18);controls.update();});
  listen(root.querySelector('#officeZoomOut'),'click',() => {onInteract();if(!activeCase)running=false;setMode('explore');flight=null;camera.position.add(camera.position.clone().sub(controls.target).multiplyScalar(.18));controls.update();});
  listen(controls,'start',() => {if(mode==='explore'){flight=null;onInteract();}});
  listen(canvas,'keydown',event => {
    const key=event.key.toLowerCase();
    if(!['arrowleft','arrowright','arrowup','arrowdown','q','e','r','+','-','='].includes(key)) return;
    event.preventDefault();event.stopPropagation();onInteract();if(!activeCase){running=false;window.__officePaused=false;}
    setMode('explore');flight=null;paintPause();
    const offset=camera.position.clone().sub(controls.target);
    if(key==='r'){flyTo('default',true);return;}
    if(key==='q'||key==='e'){offset.applyAxisAngle(new T.Vector3(0,1,0),key==='q'?.16:-.16);camera.position.copy(controls.target).add(offset);}
    else if(['+','=','-'].includes(key)){offset.multiplyScalar(key==='-'?1.15:.85);camera.position.copy(controls.target).add(offset);}
    else {
      const right=new T.Vector3().setFromMatrixColumn(camera.matrix,0);right.y=0;right.normalize();
      const forward=new T.Vector3(-right.z,0,right.x);
      const delta=key==='arrowleft'?right.multiplyScalar(-.8):key==='arrowright'?right.multiplyScalar(.8):key==='arrowup'?forward.multiplyScalar(-.8):forward.multiplyScalar(.8);
      camera.position.add(delta);controls.target.add(delta);
    }
    controls.update();
  });
  listen(canvas,'webglcontextlost',event => {event.preventDefault();onFailure('The graphics connection was interrupted. The Office film is ready instead.');});
  listen(reduced,'change',() => {if(reduced.matches){running=false;flight=null;window.__officePaused=true;clearConnection();onInteract();}});

  function advance(dt) {
    if(!running)return;
    if(mode==='guided') {
      elapsed=Math.min(duration,elapsed+dt);
      const frame=officeTimeline(elapsed),segment=frame.key||'intro';
      if(OFFICE_CASES[segment]) {
        activeCase=segment;caseTime=frame.time;
        cases.render(segment,caseTime);
        root.querySelector('#officeCaseStatus').setAttribute('aria-live','off');
        root.querySelector('#officeMessages').setAttribute('aria-live','off');
      }else if(stopIndex!==segment){
        clearCase();showAgent(segment==='intro'?'default':'ledger',segment==='intro'?stops[0]:stops[6],segment==='intro');
      }
      stopIndex=segment;
      if(elapsed>=duration){running=false;onComplete();}
    }else if(activeCase) {
      caseTime=Math.min(CASE_SECONDS,caseTime+dt);elapsed=caseStart(activeCase)+caseTime;
      cases.render(activeCase,caseTime,{focus:mode!=='explore'});
      if(caseTime>=CASE_SECONDS){running=false;window.__officePaused=true;paintPause();}
    }
    const percent=Math.floor(elapsed/duration*100);
    if(percent!==lastProgress){lastProgress=percent;onProgress(elapsed/duration);}
  }
  window.__officeTick = (now,dt) => {
    if(disposed || !active)return;
    advance(dt);
    if(flight && !window.__officePaused){
      flight.time=Math.min(1,flight.time+dt/1.5);const u=flight.time*flight.time*(3-2*flight.time);
      camera.position.lerpVectors(flight.from,flight.position,u);controls.target.lerpVectors(flight.targetFrom,flight.target,u);
      camera.lookAt(controls.target);camera.updateMatrixWorld();
      if(flight.time===1)flight=null;
    }
    // Stay inside the room so visitors cannot get lost behind the building envelope.
    controls.target.x=T.MathUtils.clamp(controls.target.x,-16,16);
    controls.target.z=T.MathUtils.clamp(controls.target.z,-17,17);
    controls.target.y=T.MathUtils.clamp(controls.target.y,1.2,4.5);
    camera.position.x=T.MathUtils.clamp(camera.position.x,-17.4,17.4);
    camera.position.z=T.MathUtils.clamp(camera.position.z,-21.5,21.5);
    camera.position.y=T.MathUtils.clamp(camera.position.y,2,9.5);
    if(connection && !window.__officePaused){connection.clock+=dt;connection.packet.position.copy(connection.curve.getPoint((connection.clock/2.8)%1));}
    agents.forEach(a => {a.label.disabled=Boolean(flight);});
  };
  setMode('guided');showAgent('default',stops[0],true);paintPause();
  // Pins must be projected into the real viewport before they can be clicked.
  // Resolving here also keeps the loading cover up until the first valid frame.
  try {
    await new Promise((resolve,reject) => {
      const timeout=setTimeout(() => reject(new Error('Office did not produce a frame')),15000);
      window.__officeDidRender = () => {
        if(stage.clientWidth && stage.clientHeight && Number.isFinite(camera.aspect) && Number.isFinite(camera.fov)) {
          clearTimeout(timeout);window.__officeDidRender=null;resolve();
        }
      };
    });
  } catch(error) {
    disposed=true;cleanups.forEach(fn=>fn());clearConnection();cases.dispose();
    window.__officeTick=null;window.__officeDidRender=null;window.disposeShowcaseOffice?.();
    throw error;
  }
  // The host owns playback; loading the module alone never starts a background tour.
  return {
    play(){running=true;window.__officePaused=false;if(mode!=='guided'){setMode('guided');stopIndex=-1;}advance(0);paintPause();},
    pause(){running=false;window.__officePaused=true;paintPause();},
    reset(){clearCase();elapsed=0;stopIndex=-1;lastProgress=-1;running=false;window.__officePaused=false;setMode('guided');showAgent('default',stops[0],true);paintPause();onProgress(0);},
    setActive(value){active=value;window.__officeSuspended=!value;},
    dispose(){disposed=true;running=false;cleanups.forEach(fn=>fn());clearConnection();cases.dispose();window.__officeTick=null;window.__officeDidRender=null;window.disposeShowcaseOffice?.();},
    get progress(){return elapsed/duration;},
    get finished(){return elapsed>=duration;},
    get mode(){return mode;},
    get workflowLabel(){return activeCase?`${OFFICE_CASES[activeCase].name} (${sequence.indexOf(activeCase)+1} of 6)`:'Office introduction';},
  };
}
