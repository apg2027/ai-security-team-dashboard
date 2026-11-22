const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const sandbox={window:{addEventListener(){}},document:{addEventListener(){},readyState:'loading'},URL,
  navigator:{userAgent:''},location:{href:'https://dashboard.example/'},localStorage:{getItem(){return null;}}};
vm.runInNewContext(fs.readFileSync(__dirname+'/links.js','utf8'),sandbox);
const links=sandbox.window.ScylaxLinks;
test('Zoho inbox stays separate from calendar and is not intercepted as a Google app',()=>{
  const mail='https://mail.zoho.eu/zm/#mail/folder/inbox';
  assert.equal(links.homeUrl('mail',{web_url:mail}),mail);
  assert.equal(links.classify(mail),null);
  assert.equal(links.homeUrl('calendar',{web_url:'https://calendar.zoho.eu/'}),'https://calendar.zoho.eu/');
  assert.equal(links.homeUrl('mail',{web_url:'https://calendar.zoho.eu/'}),'https://mail.google.com/mail/u/0/#inbox');
});
test('launch targets reject unsafe schemes, credentials and lookalike hosts',()=>{
  for(const value of ['javascript:alert(1)','https://mail.zoho.eu.evil.test/','https://secret@mail.zoho.eu/'])
    assert.equal(links.homeUrl('mail',{web_url:value}),'https://mail.google.com/mail/u/0/#inbox');
});

test('Microsoft shortcuts keep the selected shared mailbox and reject lookalike hosts',()=>{
  for(const kind of ['mail','calendar']) {
    const url=`https://outlook.office.com/${kind}/securityteam@scylax537.onmicrosoft.com/`;
    assert.equal(links.homeUrl(kind,{web_url:url}),url);
    assert.equal(links.classify(url),null);
  }
  assert.equal(links.homeUrl('mail',{web_url:'https://outlook.office.com.evil.test/'}),'https://mail.google.com/mail/u/0/#inbox');
});
