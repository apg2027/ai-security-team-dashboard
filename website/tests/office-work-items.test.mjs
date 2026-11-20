import test from 'node:test';
import assert from 'node:assert/strict';
import {getOfficeWorkItems, OFFICE_CASES} from '../office/workflows.js';

test('Kanban preserves both task identities while owners and lanes change', () => {
  const ready=getOfficeWorkItems('kanban',0,0);
  const picked=getOfficeWorkItems('kanban',0,1);
  const review=getOfficeWorkItems('kanban',1,1);
  const verified=getOfficeWorkItems('kanban',2,1);
  assert.deepEqual(ready.map(t=>t.id),['sessions','address']);
  for(const frame of [picked,review,verified]) assert.deepEqual(frame.map(t=>t.id),ready.map(t=>t.id));
  assert.ok(ready.every(t=>t.owner==='default'&&t.lane===0));
  assert.ok(picked.every(t=>t.owner==='watch'&&t.lane===1));
  assert.ok(review.every(t=>t.owner==='relay'&&t.lane===2));
  assert.ok(verified.every(t=>t.owner==='proof'&&t.lane===3&&t.verified));
});

test('Kanban verifies each task separately, with neither verified before Proof', () => {
  for(const phase of [0,1]) for(const amount of [0,.3,.7,1]) assert.equal(getOfficeWorkItems('kanban',phase,amount).filter(t=>t.verified).length,0);
  assert.equal(getOfficeWorkItems('kanban',2,.55).filter(t=>t.verified).length,1);
  assert.equal(getOfficeWorkItems('kanban',2,1).filter(t=>t.verified).length,2);
});

test('rewinding Kanban returns the cards to Atlas without retaining verification', () => {
  getOfficeWorkItems('kanban',2,1);
  const rewound=getOfficeWorkItems('kanban',0,0);
  assert.ok(rewound.every(t=>!t.verified&&t.owner==='default'&&t.status==='Queued'));
});

test('mission task completion remains distinct from Proof verification', () => {
  const investigating=getOfficeWorkItems('missions',0,.5);
  const responseDone=getOfficeWorkItems('missions',1,1);
  assert.equal(investigating[0].status,'Investigating');
  assert.equal(investigating[1].status,'Queued');
  assert.equal(responseDone.filter(t=>t.complete).length,2);
  assert.equal(responseDone.filter(t=>t.verified).length,0);
  assert.equal(getOfficeWorkItems('missions',2,.5).filter(t=>t.verified).length,1);
  assert.ok(getOfficeWorkItems('missions',2,1).every(t=>t.verified));
});

test('verified mission results return to Atlas while human decisions remain open', () => {
  assert.equal(OFFICE_CASES.missions.coordinator,'default');
  assert.equal(OFFICE_CASES.missions.returnPacket,'Verified mission brief');
  for(const key of ['kanban','missions']) assert.ok(OFFICE_CASES[key].facts[1].some(f=>f.includes('2')&&f.includes('decision')));
});
