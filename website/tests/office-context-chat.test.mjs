import test from 'node:test';
import assert from 'node:assert/strict';
import {OFFICE_CASES, getOfficeKnowledge, getOfficeMessages} from '../office/workflows.js';

test('Galaxy Brain adds evidence before linking and sharing it', () => {
  const start=getOfficeKnowledge(0);
  const gathered=getOfficeKnowledge(8);
  const linked=getOfficeKnowledge(17);
  const shared=getOfficeKnowledge(27);
  assert.equal(start.records.filter(r=>r.added).length,0);
  assert.equal(gathered.records.filter(r=>r.added).length,2);
  assert.equal(gathered.links.length,0);
  assert.equal(linked.links.length,3);
  assert.deepEqual(linked.sharedWith,[]);
  assert.deepEqual(shared.sharedWith,['relay','proof']);
  assert.equal(shared.records.filter(r=>r.added).length,3);
  assert.equal(getOfficeKnowledge(0).links.length,0);
});

test('Office chat reveals the same six-message incident conversation in order', () => {
  const opening=getOfficeMessages(0);
  assert.deepEqual(opening.map(m=>m.speaker),['You']);
  assert.deepEqual(getOfficeMessages(8).map(m=>m.speaker),['You','Watch']);
  assert.deepEqual(getOfficeMessages(17).map(m=>m.speaker),['You','Watch','Relay','Proof']);
  const final=getOfficeMessages(27);
  assert.deepEqual(final.map(m=>m.speaker),['You','Watch','Relay','Proof','You','Atlas']);
  assert.match(final[3].text,/14 retries/);
  assert.match(final[5].text,/rotation and server isolation/);
  assert.deepEqual(getOfficeMessages(0).map(m=>m.speaker),['You']);
});

test('Office workflows connect the intended agents and retain an illustrative boundary', () => {
  assert.deepEqual(OFFICE_CASES.brain.path,['watch','ledger','default']);
  assert.deepEqual(OFFICE_CASES.chat.path,['watch','relay','default']);
  assert.deepEqual(OFFICE_CASES.brain.shareWith,['relay','proof']);
  assert.ok(OFFICE_CASES.chat.facts[1].some(f=>f.includes('Example conversation')));
});
