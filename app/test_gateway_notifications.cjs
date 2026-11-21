const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(`${__dirname}/script.js`, 'utf8');
const code = source.slice(source.indexOf('let gatewayNoticeCursor;'), source.indexOf('function renderGatewayStatus('));
const storage = new Map();
const notices = [];
const context = () => vm.createContext({
  sessionStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) },
  toast: (message, kind) => notices.push({message, kind}),
});
let page = context();
vm.runInContext(code, page);
function feed(events, runId = 'backend-one') {
  page.feed = {runId, events};
  vm.runInContext('notifyGatewayEvents(feed)', page);
}
feed([]);
const crash = {id: 1, kind: 'crashed', message: 'Local gateway crashed'};
const recovery = {id: 2, kind: 'recovered', message: 'Local gateway recovered'};
feed([crash]);
feed([crash]);
feed([crash, recovery]);
assert.deepEqual(notices, [
  {message: crash.message, kind: 'bad'}, {message: recovery.message, kind: 'good'},
]);
// A reload restores the cursor; an SSE replay must not repeat either notice.
page = context();
vm.runInContext(code, page);
feed([crash, recovery]);
assert.equal(notices.length, 2);
// New backend and first visits establish a baseline rather than replaying history.
feed([crash, recovery], 'backend-two');
assert.equal(notices.length, 2);
storage.clear();
page = context();
vm.runInContext(code, page);
feed([crash, recovery]);
assert.equal(notices.length, 2);
console.log('Gateway notifications: crash, recovery, deduplication, reload and initial baseline passed');
