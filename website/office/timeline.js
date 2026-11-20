export const OFFICE_SEQUENCE=['soc','php','kanban','missions','brain','chat'];
export const INTRO_SECONDS=4.5;
export const WORKFLOW_SECONDS=27;
export const RESULT_HOLD_SECONDS=1.5;
const span=WORKFLOW_SECONDS+RESULT_HOLD_SECONDS;
export const TOUR_SECONDS=INTRO_SECONDS+OFFICE_SEQUENCE.length*span;
export const workflowStart=key=>INTRO_SECONDS+OFFICE_SEQUENCE.indexOf(key)*span;
export function officeTimeline(elapsed){
  if(elapsed<INTRO_SECONDS)return {key:null,index:-1,time:0};
  const index=Math.min(OFFICE_SEQUENCE.length-1,Math.floor((elapsed-INTRO_SECONDS)/span));
  return {key:OFFICE_SEQUENCE[index],index,time:Math.min(WORKFLOW_SECONDS,Math.max(0,elapsed-workflowStart(OFFICE_SEQUENCE[index])))};
}
