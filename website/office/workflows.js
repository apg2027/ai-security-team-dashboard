// Curated examples: these scenes never contact security tools or change real assets.
export const CASE_SECONDS = 27;
export const OFFICE_CASES = {
  soc: {
    name:'SOC response', title:'INC-241 · Leaked service account',
    path:['watch','relay','proof'],
    labels:['Detect','Respond','Verify'],
    titles:['Watch connects the incident','Relay contains the transfer','Proof checks the response'],
    descriptions:[
      'Watch links the leaked credential, unusual sign-in and outbound transfer into one case.',
      'Relay uses the evidence to block the destination. Password rotation and server isolation remain with the IT lead.',
      'Proof checks fourteen retries and the traffic evidence. Containment is verified; two human decisions remain open.',
    ],
    packets:['Incident evidence','Containment record'],
    facts:[['3 signals correlated','Destination blocked','14 retries checked'],['2 human decisions remain open','Example incident · No live actions']],
    complete:'Containment verified · 2 decisions remain open',
  },
  php: {
    name:'PHP remediation', title:'PHP advisory · Find exposure, propose fixes, prove them',
    path:['scout','patch','proof'],
    labels:['Scan assets','Propose fixes','Verify staging'],
    titles:['Scout scans the asset inventory','Patch prepares targeted upgrades','Proof verifies the staging fixes'],
    descriptions:[
      'Scout checks PHP versions, extensions and FPM settings across six example assets. Three need upgrades; one host is unreachable.',
      'Patch proposes PHP 8.4.28 upgrades with regression checks and rollback steps for the three affected assets.',
      'Proof checks the upgraded builds in staging. The unreachable host remains open and production rollout awaits approval.',
    ],
    packets:['Exposure inventory','Proposed fixes + tests'],
    facts:[['6 assets checked · 1 gap','3 upgrades proposed','3 staging checks passed'],['1 unreachable asset remains open','Production rollout awaits approval']],
    complete:'Staging verified · Production approval pending',
  },
  kanban: {
    name:'Kanban', title:'INC-241 · Two tasks, one visible work board', slide:1,
    path:['watch','relay','proof'], labels:['Pick up','Move to review','Verify tasks'],
    titles:['Watch picks up the queued tasks','Relay completes the response work','Proof moves the cards to Verified'],
    descriptions:[
      'The same two cards leave Atlas’s Ready queue. Watch claims each task and attaches the incident evidence.',
      'Relay picks up the handoff, ends the sessions and blocks the address under the example’s approved policy. Each card moves to Review.',
      'Proof checks the outcome of each task against the evidence. Each card reaches Verified separately; the two human decisions remain open.',
    ],
    packets:['Tasks 01 + 02 · Evidence','Tasks 01 + 02 · Review'],
    facts:[['2 tasks picked up','2 tasks ready for review','2 tasks verified'],['2 decisions remain with the IT lead','Password rotation + isolation await approval']],
    complete:'2 tasks verified · 2 human decisions remain open',
  },
  missions: {
    name:'Missions', title:'Mission · Stop the unauthorised transfer', slide:2,
    path:['watch','relay','proof'], labels:['Investigate','Respond','Verify mission'],
    coordinator:'default', returnPacket:'Verified mission brief',
    titles:['Watch claims the investigation step','Relay picks up the response step','Proof verifies the mission evidence'],
    descriptions:[
      'Atlas coordinates three linked steps. Watch picks up the investigation and links the leaked credential to the sign-in and transfer.',
      'The evidence follows the handoff to Relay. Relay ends the sessions and blocks the address, then sends the response record to Proof.',
      'Proof checks all three steps and returns a verified briefing to Atlas. Password rotation and isolation remain decisions for the IT lead.',
    ],
    packets:['Mission step 01 · Evidence','Mission step 02 · Response'],
    facts:[['Investigation evidence linked','Response actions recorded','3 mission steps verified'],['2 decisions remain with the IT lead','Atlas coordinates the mission']],
    complete:'3 mission steps verified · 2 decisions stay with the IT lead',
  },
  brain: {
    name:'Agentic Galaxy Brain', title:'INC-241 · Evidence becomes shared context', slide:5,
    path:['watch','ledger','default'], labels:['Add evidence','Link knowledge','Share context'],
    titles:['Watch adds source-linked evidence','Ledger connects the incident knowledge','Atlas shares the case context'],
    descriptions:[
      'Watch adds the sign-in and firewall logs to INC-241 with their sources attached.',
      'Ledger connects those logs and the response runbook to the incident, so the next agent sees the reasoning and source material.',
      'Atlas shares the linked case with Relay and Proof. Both can pick up the same evidence without starting the investigation again.',
    ],
    packets:['Sign-in + firewall evidence','Linked case context'], shareWith:['relay','proof'],
    facts:[['2 source logs added','3 knowledge links made','Relay + Proof receive context'],['Source links stay attached','Example knowledge flow · No live data']],
    complete:'3 links ready · Relay and Proof have the shared context',
  },
  chat: {
    name:'Agent chat', title:'INC-241 · Ask the agents in the Office', slide:3,
    path:['watch','relay','default'], labels:['Ask Watch','Hear the response','Decide with Atlas'],
    titles:['You ask Watch what happened','Relay and Proof reply with the outcome','Atlas brings the decisions to you'],
    descriptions:[
      'You ask whether the unusual transfer is still running. Watch connects the leaked credential, sign-in and firewall evidence.',
      'Relay reports the approved containment action. Proof checks the traffic and fourteen refused retries against the evidence.',
      'You ask what needs a decision. Atlas shows password rotation and server isolation as open approvals, with the case evidence linked.',
    ],
    packets:['Incident question + findings','Response + verification'],
    facts:[['Watch explains the incident','Relay + Proof report the outcome','Atlas surfaces 2 decisions'],['Example conversation · No message is sent','2 approvals remain open']],
    complete:'Four agents answered · 2 decisions remain yours',
  },
};

const knowledgeRecords=[
  {id:'signin',title:'Sign-in log',source:'Identity telemetry',at:2.5},
  {id:'firewall',title:'Firewall log',source:'Network telemetry',at:5},
  {id:'runbook',title:'Response runbook',source:'Knowledge base',at:12},
];
export function getOfficeKnowledge(time) {
  const t=Math.max(0,Math.min(CASE_SECONDS,time));
  return {
    records:knowledgeRecords.map(({at,...record})=>({...record,added:t>=at})),
    links:[['signin',10],['firewall',13],['runbook',16]].filter(([,at])=>t>=at).map(([id])=>id),
    sharedWith:[['relay',23],['proof',26]].filter(([,at])=>t>=at).map(([code])=>code),
  };
}

const chatMessages=[
  {id:'ask',speaker:'You',code:'user',text:'What happened in INC-241? Is the transfer still running?',at:0},
  {id:'watch',speaker:'Watch',code:'watch',text:'A leaked service account was used. I linked the unusual sign-in to the chat leak and firewall evidence.',at:2.5},
  {id:'relay',speaker:'Relay',code:'relay',text:'I ended the sessions and blocked the address under your approved response policy.',at:9.5},
  {id:'proof',speaker:'Proof',code:'proof',text:'The transfer stopped. All 14 retries were refused. Rotation and isolation still need approval.',at:13.5},
  {id:'followup',speaker:'You',code:'user',text:'What do you need me to decide?',at:18.5},
  {id:'atlas',speaker:'Atlas',code:'default',text:'Approve password rotation and server isolation. The supporting evidence is linked to INC-241.',at:21.5},
];
export function getOfficeMessages(time) {
  return chatMessages.filter(message=>time>=message.at).map(({at,...message})=>({...message}));
}

const taskTitles=['End sessions','Block address'];
// One state model drives both the in-world graphics and the accessible task list.
// IDs survive pickup, transfer, verification and replay; approvals are separate.
export function getOfficeWorkItems(key,phase,amount) {
  amount=Math.max(0,Math.min(1,amount));
  if(key==='kanban') return taskTitles.map((title,i)=>{
    const threshold=phase===0?.12+i*.36:phase===1?.25+i*.30:.17+i*.45;
    const travel=Math.max(0,Math.min(1,(amount-threshold)/.16));
    const picked=phase===0?amount>=threshold:amount>=(i===0?0:.15);
    const owner=phase===0?(picked?'watch':'default'):phase===1?(picked?'relay':'watch'):(picked?'proof':'relay');
    const lane=travel===1?phase+1:phase;
    const status=lane===3?'Verified':phase===0?(picked?'Investigating':'Queued'):phase===1?(travel===1?'Ready for Proof':picked?'Responding':'Awaiting Relay'):(picked?'Verifying':'Awaiting Proof');
    return {id:i===0?'sessions':'address',title,owner,lane,fromLane:phase,toLane:phase+1,travel,status,complete:lane>=2,verified:lane===3};
  });
  if(key==='missions') return [
    ['investigate','Link credential + sign-in','watch'],
    ['respond','End sessions + block address','relay'],
    ['verify','Verify response evidence','proof'],
  ].map(([id,title,owner],i)=>{
    const verified=phase===2&&amount>=[.28,.61,.93][i];
    const complete=verified||i<phase||i===phase&&amount===1;
    const status=verified?'Proof verified':i<phase?i===0?'Evidence ready':'Response ready':i>phase?'Queued':['Investigating','Responding','Verifying'][phase];
    return {id,title,owner,status,complete,verified};
  });
  return [];
}

export function createOfficeWorkflows({ctx, root, reduced, focusAgent, focusPair, onSeek}) {
  const {T,scene,agents,routes} = ctx;
  const panel=root.querySelector('#officeCase'), steps=root.querySelector('#officeCaseSteps');
  const name=root.querySelector('#officeCaseTitle'), status=root.querySelector('#officeCaseStatus');
  const progress=root.querySelector('#officeCaseProgress'), facts=root.querySelector('#officeCaseFacts'), detail=root.querySelector('#officeCaseDetail');
  const workList=root.querySelector('#officeWorkItems'), workCount=root.querySelector('#officeWorkCount');
  const brainList=root.querySelector('#officeBrainRecords'), chatList=root.querySelector('#officeMessages');
  const group=new T.Group();group.name='office-workflow';scene.add(group);
  let key=null, phase=-1, state='', local=0, lastDraw=-1, board=null, handoffs=[], workSignature='', contextSignature='';
  const colors={ink:'#e9efe6',muted:'#b0c2b4',amber:'#e5b97d',green:'#a5dab6',red:'#f39887',bg:'#10201c'};
  routes.forEach(r=>{r.courier.visible=false;});
  const portraits=new Map(['default','watch','relay','proof','ledger'].map(code=>{
    const image=new Image();image.onload=()=>{lastDraw=-1;};image.src=`crew/${code}.jpg`;return [code,image];
  }));
  const stations = agents.map(a => {
    a.busyNow=false;
    const ring=new T.Mesh(new T.TorusGeometry(2.6,.045,8,64),new T.MeshBasicMaterial({color:0xa5dab6,transparent:true,opacity:.75,toneMapped:false}));
    ring.rotation.x=-Math.PI/2;ring.position.set(a.x,.16,a.z);ring.visible=false;group.add(ring);return {a,ring};
  });
  function destroy(object) {
    if(!object)return;group.remove(object);
    object.traverse(o=>{o.geometry?.dispose();o.material?.map?.dispose();o.material?.dispose();});
  }
  function sprite(w,h,scaleX,scaleY) {
    const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
    const texture=new T.CanvasTexture(canvas);texture.colorSpace=T.SRGBColorSpace;
    const mesh=new T.Sprite(new T.SpriteMaterial({map:texture,transparent:true,depthTest:false,depthWrite:false,toneMapped:false}));
    mesh.scale.set(scaleX,scaleY,1);mesh.renderOrder=20;group.add(mesh);
    return {mesh,canvas,x:canvas.getContext('2d'),texture};
  }
  function drawLabel(x,text,px,py,size=25,color=colors.ink) {x.fillStyle=color;x.font=`500 ${size}px system-ui,sans-serif`;x.fillText(text,px,py);}
  function line(x,x1,y1,x2,y2,color=colors.muted,width=2) {x.strokeStyle=color;x.lineWidth=width;x.beginPath();x.moveTo(x1,y1);x.lineTo(x2,y2);x.stroke();}
  function dot(x,px,py,r,color) {x.fillStyle=color;x.beginPath();x.arc(px,py,r,0,Math.PI*2);x.fill();}
  function check(x,px,py,done) {x.strokeStyle=done?colors.green:colors.muted;x.lineWidth=4;x.strokeRect(px,py,24,24);if(done){x.beginPath();x.moveTo(px+5,py+12);x.lineTo(px+10,py+18);x.lineTo(px+20,py+6);x.stroke();}}
  function avatar(x,code,px,py,size=26) {
    const image=portraits.get(code);x.save();x.beginPath();x.arc(px+size/2,py+size/2,size/2,0,Math.PI*2);x.clip();
    if(image?.complete&&image.naturalWidth)x.drawImage(image,px,py,size,size);
    else{x.fillStyle=colors.amber;x.fillRect(px,py,size,size);}
    x.restore();
  }
  function wrap(x,value,px,py,maxWidth,lineHeight=22,maxLines=3) {
    const words=value.split(' ');let row='',line=0;
    for(const word of words){const next=row?`${row} ${word}`:word;
      if(x.measureText(next).width>maxWidth&&row){x.fillText(row,px,py+line*lineHeight);row=word;line++;if(line>=maxLines)return;}
      else row=next;
    }
    if(row&&line<maxLines)x.fillText(row,px,py+line*lineHeight);
  }
  function drawBrain(x,time) {
    const data=getOfficeKnowledge(time), nodes=[
      ['signin','Sign-in log',50,95,'watch'],['firewall','Firewall log',50,174,'watch'],['runbook','Response runbook',50,253,'ledger'],
    ];
    const linked=new Set(data.links);
    nodes.forEach(([id,label,px,py,code])=>{
      const added=data.records.find(r=>r.id===id).added;
      if(linked.has(id))line(x,px+184,py+12,355,179,colors.green,3);
      x.fillStyle=added?'#20392d':'#1b2b25';x.fillRect(px,py-20,188,52);
      x.strokeStyle=added?linked.has(id)?colors.green:colors.amber:'#5c6b60';x.strokeRect(px,py-20,188,52);
      avatar(x,code,px+8,py-11,30);drawLabel(x,label,px+45,py+10,19,added?colors.ink:colors.muted);
    });
    dot(x,415,179,58,data.links.length===3?colors.green:colors.amber);
    dot(x,415,179,51,colors.bg);drawLabel(x,'INC-241',373,174,23);drawLabel(x,`${data.links.length} links`,382,200,19,colors.green);
    [['relay',97],['proof',237]].forEach(([code,py])=>{
      const shared=data.sharedWith.includes(code);if(shared)line(x,474,179,500,py,colors.green,3);
      avatar(x,code,520,py-22,42);drawLabel(x,agents.find(a=>a.code===code).name,570,py+5,21,shared?colors.green:colors.muted);
    });
    drawLabel(x,`${data.records.filter(r=>r.added).length} records · ${data.links.length} knowledge links · ${data.sharedWith.length} agents briefed`,24,323,22);
  }
  function drawChat(x,time) {
    const messages=getOfficeMessages(time).filter(m=>Math.floor((chatMessages.find(v=>v.id===m.id).at)/9)===phase);
    drawLabel(x,'INC-241 / INCIDENT CHANNEL',24,89,21,colors.green);
    messages.forEach((message,i)=>{
      const py=103+i*108,user=message.code==='user',px=user?85:28;
      x.fillStyle=user?'#35402f':'#1c332b';x.fillRect(px,py,520,94);
      x.strokeStyle=user?colors.amber:colors.green;x.lineWidth=2;x.strokeRect(px,py,520,94);
      if(user){dot(x,px+27,py+28,15,colors.amber);drawLabel(x,'YOU',px+16,py+34,15,colors.bg);}
      else avatar(x,message.code,px+10,py+9,39);
      drawLabel(x,message.speaker,px+59,py+29,20,user?colors.amber:colors.green);
      x.fillStyle=colors.ink;x.font='18px system-ui,sans-serif';wrap(x,message.text,px+59,py+53,445,21,2);
    });
    if(messages.length<2){
      const waiting=phase===0?'Watch is connecting the evidence…':phase===1?(messages.length?'Proof is checking the response…':'Relay is preparing a reply…'):(messages.length?'Atlas is preparing your briefing…':'Your follow-up is being sent…');
      drawLabel(x,waiting,28,313,20,colors.amber);
    }
    else drawLabel(x,`${getOfficeMessages(time).length} of 6 messages · Illustrative conversation`,28,323,20,colors.green);
  }
  function drawKanban(x,amount) {
    const items=getOfficeWorkItems('kanban',phase,amount),lanes=['Ready','Working','Review','Verified'];
    lanes.forEach((label,i)=>{const left=16+i*154;drawLabel(x,label,left+5,87,20,i===3?colors.green:colors.muted);line(x,left,98,left+145,98,'#496457');});
    items.forEach((item,i)=>{
      const u=reduced.matches?(item.travel===1?1:0):item.travel*item.travel*(3-2*item.travel);
      const px=21+(item.fromLane+(item.toLane-item.fromLane)*u)*154,py=116+i*83;
      x.fillStyle=item.verified?'#1d3a2a':'#1a2e25';x.fillRect(px,py,135,72);x.lineWidth=2;x.strokeStyle=item.verified?colors.green:colors.amber;x.strokeRect(px,py,135,72);
      drawLabel(x,`${String(i+1).padStart(2,'0')} ${item.title}`,px+7,py+23,16);
      avatar(x,item.owner,px+7,py+34,24);drawLabel(x,agents.find(a=>a.code===item.owner).name,px+38,py+51,19);
      if(item.verified)drawLabel(x,'✓',px+112,py+54,23,colors.green);
    });
    const verified=items.filter(t=>t.verified).length;
    drawLabel(x,`${verified} / 2 verified · Same cards, clear ownership`,22,296,22,verified===2?colors.green:colors.ink);
    drawLabel(x,'Password rotation + isolation remain open',22,324,21,colors.amber);
  }
  function drawMission(x,amount) {
    const items=getOfficeWorkItems('missions',phase,amount);
    avatar(x,'default',24,71,26);drawLabel(x,'Atlas coordinates · 2 decisions stay open',62,92,21,colors.amber);
    items.forEach((item,i)=>{
      const py=112+i*61;
      if(i<2)line(x,49,py+32,49,py+62,item.complete?colors.green:colors.muted,3);
      avatar(x,item.owner,31,py,36);drawLabel(x,item.title,86,py+18,23);
      drawLabel(x,`${agents.find(a=>a.code===item.owner).name} · ${item.status}`,86,py+44,21,item.verified?colors.green:colors.muted);
      check(x,578,py+5,item.verified);
    });
    drawLabel(x,`${items.filter(t=>t.complete).length} / 3 complete · ${items.filter(t=>t.verified).length} / 3 verified`,24,325,23,colors.green);
  }
  function makeBoard(code) {
    destroy(board?.mesh);board=sprite(640,340,key==='kanban'?8.4:7.2,3.825);lastDraw=-1;
    const a=agents.find(a=>a.code===code);board.mesh.position.set(a.x,5.85,a.z-1.1);
  }
  function drawBoard(amount,time) {
    if(!board)return;
    const {x,canvas,texture}=board, def=OFFICE_CASES[key], finished=amount>=1;
    x.clearRect(0,0,640,340);x.fillStyle='rgba(12,26,21,.94)';x.fillRect(0,0,640,340);
    x.strokeStyle=finished?colors.green:colors.amber;x.lineWidth=3;x.strokeRect(2,2,636,336);
    drawLabel(x,`${agents.find(a=>a.code===def.path[phase]).name.toUpperCase()} / ${def.labels[phase].toUpperCase()}`,24,43,27,colors.amber);
    line(x,24,60,616,60,'#496457');
    if(key==='brain')drawBrain(x,time);
    else if(key==='chat')drawChat(x,time);
    else if(key==='kanban')drawKanban(x,amount);
    else if(key==='missions')drawMission(x,amount);
    else if(key==='php' && phase===0) {
      const assets=['web-01','web-02','portal-image','api-image','worker-app','legacy-host'];
      assets.forEach((asset,i)=>{
        const col=i%3,row=Math.floor(i/3),px=42+col*202,py=96+row*92,seen=i<Math.ceil(amount*6);
        const color=!seen?colors.muted:i<3?colors.red:i===5?colors.amber:colors.green;
        x.strokeStyle=color;x.lineWidth=3;x.strokeRect(px,py,34,24);line(x,px+17,py+24,px+17,py+32,color);line(x,px+7,py+32,px+27,py+32,color);
        drawLabel(x,asset,px-15,py+59,21);drawLabel(x,seen?(i<3?'Upgrade':i===5?'Unreachable':'Current'):'Scanning',px-15,py+82,20,color);
      });
      if(!finished&&!reduced.matches){const sy=81+amount*205;line(x,20,sy,620,sy,colors.green,3);}
      drawLabel(x,`${Math.min(6,Math.ceil(amount*6))} / 6 checked · 1 scan gap stays open`,24,320,23);
    } else if(key==='php' && phase===1) {
      drawLabel(x,'8.4.27',46,130,44,colors.red);drawLabel(x,'8.4.28',368,130,44,colors.green);
      line(x,245,115,335,115,colors.amber,4);line(x,320,103,335,115,colors.amber,4);line(x,320,127,335,115,colors.amber,4);
      drawLabel(x,'Affected build',46,164,23,colors.muted);drawLabel(x,'Proposed upgrade',368,164,23,colors.muted);
      ['Upgrade plan','Regression checks','Rollback steps'].forEach((s,i)=>{check(x,32,192+i*40,amount>(i+1)/3-.05);drawLabel(x,s,76,212+i*40,24);});
      drawLabel(x,'3 proposed fixes · Production approval required',24,324,23,colors.amber);
    } else if(key==='soc' && phase===0) {
      const labels=['Credential leak','New sign-in','File transfer'];
      labels.forEach((s,i)=>{const px=100+i*218,seen=amount>(i/3);dot(x,px,142,25,seen?colors.amber:'#40534b');if(i<2)line(x,px+30,142,px+185,142,seen?colors.green:colors.muted,3);drawLabel(x,s,px-75,201,22);if(seen)drawLabel(x,'Linked',px-35,234,22,colors.green);});
      drawLabel(x,'INC-241 · One case, three evidence sources',24,302,25,colors.green);
    } else if(key==='soc' && phase===1) {
      drawLabel(x,'Service account',30,110,26);drawLabel(x,'Destination',408,110,26);
      line(x,60,158,560,158,amount>.55?colors.green:colors.red,4);
      x.fillStyle=amount>.55?colors.green:colors.amber;x.fillRect(291,125,28,65);
      for(let i=0;i<6;i++){const px=60+(i*76+amount*160)%480;if(amount<.55||px<280)dot(x,px,158,5,colors.amber);}
      drawLabel(x,amount>.55?'DESTINATION BLOCKED':'APPLY APPROVED BLOCK',145,235,29,amount>.55?colors.green:colors.amber);
      drawLabel(x,'Password rotation + isolation await the IT lead',24,305,23,colors.amber);
    } else {
      const count=key==='soc'?14:3, checked=Math.floor(amount*count);
      if(key==='soc'){
        for(let i=0;i<14;i++)check(x,38+(i%7)*83,96+Math.floor(i/7)*54,i<checked);
        drawLabel(x,`${checked} / 14 retries checked`,32,245,32,colors.green);
      }else{
        ['PHP build upgraded','Regression checks pass','Staging evidence recorded'].forEach((s,i)=>{check(x,32,94+i*49,i<checked);drawLabel(x,s,78,116+i*49,26,i<checked?colors.green:colors.muted);});
      }
      drawLabel(x,finished?(key==='soc'?'Traffic stopped · Containment verified':'Staging verified · Approval pending'):'VERIFYING AGAINST THE EVIDENCE',24,306,25,finished?colors.green:colors.amber);
    }
    texture.needsUpdate=true;
  }
  function clearHandoffs(){handoffs.forEach(h=>{destroy(h.line);destroy(h.packet.mesh);});handoffs=[];}
  function makeHandoff(fromCode,toCode,label) {
    const from=agents.find(a=>a.code===fromCode),to=agents.find(a=>a.code===toCode);
    const start=new T.Vector3(from.x,4.1,from.z),end=new T.Vector3(to.x,4.1,to.z),middle=start.clone().lerp(end,.5);middle.y=7.3;
    const curve=new T.QuadraticBezierCurve3(start,middle,end);
    const rail=new T.Line(new T.BufferGeometry().setFromPoints(curve.getPoints(70)),new T.LineBasicMaterial({color:0xe5b97d,transparent:true,opacity:.9,depthTest:false,toneMapped:false}));
    rail.renderOrder=15;group.add(rail);
    const packet=sprite(512,112,5,.95),x=packet.x;
    x.fillStyle='#172c23';x.fillRect(0,0,512,112);x.strokeStyle=colors.green;x.lineWidth=4;x.strokeRect(2,2,508,108);
    x.strokeRect(18,25,36,50);line(x,27,40,47,40,colors.green,3);line(x,27,53,47,53,colors.green,3);
    drawLabel(x,label,74,50,26);drawLabel(x,`${from.name} → ${to.name}`,74,84,23,colors.green);packet.texture.needsUpdate=true;
    handoffs.push({curve,line:rail,packet});
  }
  function clear() {
    key=null;phase=-1;state='';panel.hidden=true;group.visible=false;
    agents.forEach(a=>{a.busyNow=false;a.label.classList.remove('workflow-working','workflow-focused');});
    workList.hidden=true;workCount.hidden=true;brainList.hidden=true;chatList.hidden=true;workSignature='';contextSignature='';clearHandoffs();
    root.removeAttribute('data-work-verified');root.removeAttribute('data-work-complete');root.removeAttribute('data-knowledge-links');root.removeAttribute('data-context-shared');root.removeAttribute('data-chat-count');
    root.classList.remove('has-office-case');
    root.removeAttribute('data-office-case');root.removeAttribute('data-case-step');root.removeAttribute('data-case-stage');root.removeAttribute('data-busy-agent');
    root.querySelectorAll('[data-office-case]').forEach(b=>b.setAttribute('aria-pressed','false'));
  }
  function render(nextKey,time,{focus=true}={}) {
    const def=OFFICE_CASES[nextKey], caseChanged=key!==nextKey;
    if(caseChanged){
      key=nextKey;phase=-1;state='';panel.hidden=false;group.visible=true;lastDraw=-1;root.classList.add('has-office-case');
      name.textContent=def.title;
      workSignature='';contextSignature='';brainList.hidden=key!=='brain';chatList.hidden=key!=='chat';brainList.replaceChildren();chatList.replaceChildren();
      root.removeAttribute('data-knowledge-links');root.removeAttribute('data-context-shared');root.removeAttribute('data-chat-count');
      const tasks=getOfficeWorkItems(key,0,0);workList.hidden=!tasks.length;workCount.hidden=!tasks.length;
      if(!tasks.length){root.removeAttribute('data-work-verified');root.removeAttribute('data-work-complete');}
      workList.replaceChildren(...tasks.map(task=>{
        const li=document.createElement('li');li.dataset.officeTask=task.id;
        const img=document.createElement('img');img.alt='';img.width=32;img.height=32;
        const label=document.createElement('span'),title=document.createElement('b'),status=document.createElement('small');title.textContent=task.title;label.append(title,status);
        li.append(img,label);return li;
      }));
      steps.replaceChildren(...def.path.map((code,i)=>{
        const a=agents.find(a=>a.code===code),button=document.createElement('button');button.type='button';button.dataset.caseStep=i;
        const img=document.createElement('img');img.src=`crew/${code}.jpg`;img.alt='';img.width=40;img.height=40;
        const title=document.createElement('b');title.textContent=a.name;const label=document.createElement('span');label.textContent=def.labels[i];button.append(img,title,label);return button;
      }));
      root.querySelectorAll('[data-office-case]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.officeCase===key)));
    }
    const index=Math.min(2,Math.floor(time/9)), within=Math.min(9,time-index*9);
    const handoffNow=index<2&&within>=6, complete=time>=CASE_SECONDS||index===2&&within>=6;
    const returning=Boolean(def.returnPacket||def.shareWith)&&index===2&&within>=6&&time<CASE_SECONDS;
    const nextState=handoffNow?'handoff':returning?'returning':complete?'verified':'work';
    local=Math.min(1,within/6);
    if(index!==phase||nextState!==state){
      phase=index;state=nextState;root.dataset.officeCase=key;root.dataset.caseStep=phase;root.dataset.caseStage=state;
      detail.textContent=def.descriptions[phase];
      root.querySelector('#officeCaseNext').disabled=phase>=2;
      const code=def.path[phase],a=agents.find(a=>a.code===code);
      if(handoffNow){
        if(board)board.mesh.visible=false;clearHandoffs();makeHandoff(code,def.path[phase+1],def.packets[phase]);
        status.textContent=`${a.name} hands ${def.packets[phase].toLowerCase()} to ${agents.find(a=>a.code===def.path[phase+1]).name}.`;
        if(focus)focusPair(code,def.path[phase+1]);
      }else{
        clearHandoffs();
        makeBoard(code);status.textContent=complete?def.complete:def.titles[phase];
        focusAgent(code,{title:def.titles[phase],text:def.descriptions[phase],path:def.path,slide:def.slide??(key==='soc'?6:4)},{camera:focus&&!returning});
        if(returning&&def.returnPacket){makeHandoff(code,def.coordinator,def.returnPacket);status.textContent='Proof sends the verified mission brief to Atlas. Two decisions stay open.';if(focus)focusPair(code,def.coordinator);}
        if(returning&&def.shareWith){def.shareWith.forEach(receiver=>makeHandoff(code,receiver,'Shared INC-241 context'));status.textContent='Atlas shares the linked evidence with Relay and Proof.';if(focus)focusPair(code,def.shareWith[0]);}
      }
      steps.querySelectorAll('button').forEach((b,i)=>{b.setAttribute('aria-current',i===phase?'step':'false');b.dataset.state=i<phase||i===phase&&(handoffNow||complete)?'complete':i===phase?'working':'queued';});
      agents.forEach(a=>{
        a.busyNow=a.code===code&&state==='work'||a.code===def.coordinator&&time<CASE_SECONDS;
        a.label.classList.toggle('workflow-working',a.busyNow);
        a.label.classList.toggle('workflow-focused',a.code===code||handoffNow&&a.code===def.path[phase+1]);
      });
      root.dataset.busyAgent=state==='work'?code:'';
      facts.replaceChildren(...[...def.facts[0].slice(0,phase+(handoffNow||complete?1:0)),...def.facts[1]].map((value,i)=>{const li=document.createElement('li');li.textContent=value;return li;}));
    }
    progress.value=Math.min(CASE_SECONDS,time);
    progress.setAttribute('aria-valuetext',`${def.name}: ${Math.round(time/CASE_SECONDS*100)}% · ${status.textContent}`);
    const tasks=getOfficeWorkItems(key,phase,local);
    if(tasks.length){
      const signature=JSON.stringify(tasks.map(t=>[t.owner,t.status,t.lane,t.verified,t.complete]));
      if(signature!==workSignature){
        workSignature=signature;
        tasks.forEach(task=>{
          const li=workList.querySelector(`[data-office-task="${task.id}"]`),owner=agents.find(a=>a.code===task.owner);
          li.dataset.verified=String(task.verified);li.dataset.lane=String(task.lane??phase);
          li.querySelector('img').src=`crew/${task.owner}.jpg`;
          li.querySelector('small').textContent=`${owner.name} · ${task.status}`;
        });
        const verified=tasks.filter(t=>t.verified).length,done=tasks.filter(t=>t.complete).length;
        workCount.textContent=key==='kanban'?`${verified} of 2 tasks verified`:`${done} of 3 steps complete · ${verified} verified`;
        root.dataset.workVerified=verified;root.dataset.workComplete=done;
      }
    }
    if(key==='brain'){
      const data=getOfficeKnowledge(time),signature=JSON.stringify([data.records.map(r=>r.added),data.links,data.sharedWith]);
      if(signature!==contextSignature){
        contextSignature=signature;root.dataset.knowledgeLinks=data.links.length;root.dataset.contextShared=data.sharedWith.length;
        brainList.replaceChildren(...data.records.map(record=>{
          const li=document.createElement('li');li.dataset.knowledgeRecord=record.id;li.dataset.added=String(record.added);li.dataset.linked=String(data.links.includes(record.id));
          li.textContent=`${record.title} · ${record.source} · ${!record.added?'Awaiting Watch':data.links.includes(record.id)?'Linked to INC-241':'Source attached'}`;return li;
        }));
        for(const code of ['relay','proof']){const li=document.createElement('li');li.dataset.contextAgent=code;li.dataset.shared=String(data.sharedWith.includes(code));li.textContent=`${agents.find(a=>a.code===code).name} · ${data.sharedWith.includes(code)?'Shared context received':'Awaiting context'}`;brainList.append(li);}
      }
    }
    if(key==='chat'){
      const messages=getOfficeMessages(time),signature=messages.map(m=>m.id).join(',');
      if(signature!==contextSignature){contextSignature=signature;root.dataset.chatCount=messages.length;
        chatList.replaceChildren(...messages.map(message=>{
          const li=document.createElement('li');li.dataset.chatMessage=message.id;li.dataset.speaker=message.code;
          const portrait=document.createElement('span');portrait.className='office-message-avatar';
          if(message.code==='user')portrait.textContent='You';else{const image=document.createElement('img');image.src=`crew/${message.code}.jpg`;image.alt='';image.width=32;image.height=32;portrait.append(image);}
          const copy=document.createElement('span'),speaker=document.createElement('b');speaker.textContent=message.speaker;const body=document.createElement('span');body.textContent=message.text;copy.append(speaker,body);li.append(portrait,copy);return li;
        }));
      }
    }
    const frame=key==='brain'||key==='chat'?Math.floor(time*5):Math.floor(local*(tasks.length?120:24));
    if(board&&state!=='handoff'&&frame!==lastDraw){lastDraw=frame;drawBoard(local,time);}
    stations.forEach(({a,ring})=>{
      const i=def.path.indexOf(a.code);ring.visible=i!==-1||a.code===def.coordinator;
      if(i!==-1){const done=i<phase||i===phase&&(handoffNow||complete);ring.material.color.set(done?0xa5dab6:i===phase?0xe5b97d:0x637468);ring.material.opacity=i===phase?.95:.45;}
      else if(a.code===def.coordinator){ring.material.color.set(time>=CASE_SECONDS?0xa5dab6:0xe5b97d);ring.material.opacity=.5;}
    });
    if(handoffs.length)handoffs.forEach(h=>h.packet.mesh.position.copy(h.curve.getPoint(reduced.matches?1:Math.min(1,(within-6)/3))));
    return {key,phase,state,complete:time>=CASE_SECONDS};
  }
  const seek=event=>{const button=event.target.closest('[data-case-step]');if(button)onSeek(Number(button.dataset.caseStep));};
  steps.addEventListener('click',seek);
  clear();
  return {render,clear,get key(){return key;},get phase(){return phase;},dispose(){steps.removeEventListener('click',seek);clear();destroy(board?.mesh);scene.remove(group);group.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});}};
}
