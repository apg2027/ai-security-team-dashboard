import test from 'node:test';
import assert from 'node:assert/strict';
import {OFFICE_SEQUENCE,TOUR_SECONDS,workflowStart,officeTimeline} from '../office/timeline.js';
test('every Office workflow reaches completion and holds its result before advancing',()=>{
  OFFICE_SEQUENCE.forEach((key,i)=>{
    const start=workflowStart(key);
    assert.deepEqual(officeTimeline(start),{key,index:i,time:0});
    assert.equal(officeTimeline(start+27).time,27);
    assert.equal(officeTimeline(start+28.49).key,key);
    if(i<5)assert.equal(officeTimeline(start+28.5).key,OFFICE_SEQUENCE[i+1]);
  });
  assert.deepEqual(officeTimeline(TOUR_SECONDS),{key:'chat',index:5,time:27});
});
