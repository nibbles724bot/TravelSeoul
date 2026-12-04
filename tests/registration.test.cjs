// Run: node --test tests/registration.test.cjs
// Executes the actual standalone page script with a minimal DOM and controlled network.
// No browser, Google account, or live spreadsheet is read or changed.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');

const html = fs.readFileSync(path.join(__dirname, '..', 'registration.html'), 'utf8');
const source = html.match(/<script>([\s\S]*?)<\/script>/)[1]
  .replace(/\nconnect\(\);\s*$/, '\n');
const ID = '12345678-1234-4123-8123-123456789abc';
const OTHER_ID = '12345678-1234-4123-8123-123456789abd';
const REQUEST_ID = '12345678-1234-4123-8123-123456789abe';
const TOKEN = 'ab'.repeat(32);
const row = (changes = {}) => ({id: ID, name: '測試旅伴', people: 2,
  date: '2027-04-02', memo: '一起看櫻花', participation: 'joining', passportSubmitted:false, ...changes});
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
};
const flush = () => new Promise(resolve => setImmediate(resolve));

function page() {
  const elements = new Map();
  const all = [];
  const changes = [];
  class Element {
    constructor(tag = 'div', id = '') {
      this.tagName = tag.toUpperCase(); this.id = id; this.children = [];
      this.attributes = {}; this.listeners = {}; this.dataset = {}; this.style = {};
      this.value = ''; this.disabled = false; this.hidden = false; this.className = '';
      this._text = ''; all.push(this);
    }
    set textContent(value) {
      this._text = String(value); this.children = [];
      if (this.id === 'group-count') changes.push(this._text);
    }
    get textContent() { return this._text + this.children.map(child => child.textContent ?? String(child)).join(''); }
    set innerHTML(value) { throw new Error('Untrusted HTML rendering is forbidden in these flows'); }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; this._text = ''; }
    setAttribute(key, value) { this.attributes[key] = String(value); }
    getAttribute(key) { return this.attributes[key] ?? null; }
    addEventListener(type, handler) { this.listeners[type] = handler; }
    focus() { this.focused = true; }
    select() {}
    remove() { this.removed = true; }
    reset() {
      for (const id of ['name', 'memo']) elements.get(id).value = '';
      elements.get('people').value = '1'; elements.get('date').value = ''; elements.get('passport-submitted').checked=false;
      if (elements.has('participation')) elements.get('participation').value = 'joining';
      if (elements.has('joining')) elements.get('joining').checked = true;
      if (elements.has('not-joining')) elements.get('not-joining').checked = false;
    }
  }
  const get = id => {
    if (!elements.has(id)) elements.set(id, new Element('div', id));
    return elements.get(id);
  };
  for (const match of html.matchAll(/\bid="([^"]+)"/g)) get(match[1]);
  get('people').value = '1'; get('date').value = '';get('passport-submitted').checked=false;
  get('participation').value = 'joining';
  get('joining').checked = true; get('not-joining').checked = false;
  const storage = () => {
    const map = new Map();
    return {getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)),
      removeItem: key => map.delete(key)};
  };
  const timers = new Map(); let nextTimer = 0;
  const ctx = {
    URL, URLSearchParams, console, AbortController, crypto: webcrypto, Uint8Array,
    localStorage: storage(), sessionStorage: storage(),
    location: {href: 'https://example.test/registration.html?api=https%3A%2F%2Fscript.google.com%2Fmacros%2Fs%2Fevil%2Fexec'},
    history: {replaceState(_state, _title, url) { ctx.location.href = url; }},
    navigator: {clipboard: {writeText: async () => {}}},
    setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, {callback, delay}); return id; },
    clearTimeout(id) { timers.delete(id); }, setInterval() {},
    document: {getElementById: get, createElement: tag => new Element(tag), hidden: false,
      head: new Element('head'),
      querySelectorAll(selector) {
        if (selector === '.delete-button' || selector === '.edit-button' || selector === '.passport-toggle') return all.filter(el => el.className === selector.slice(1) && !el.removed);
        return [];
      }},
    fetch: () => { throw new Error('Unexpected live network call'); }
  };
  ctx.window = ctx; ctx.confirm = () => true;
  vm.createContext(ctx); vm.runInContext(source, ctx);
  const run = code => vm.runInContext(code, ctx);
  run('apiUrl = DEFAULT_API_URL; connected = true;');
  return {ctx, run, get, changes, timers, all,
    rpc(fn) { ctx._rpc = fn; run('jsonp = (...args) => _rpc(...args);'); }};
}

test('confirmed creation unlocks the form before a slow background list finishes', async () => {
  const p = page(); const list = deferred(); p.ctx._row = row();
  p.rpc(action => action === 'status' ? Promise.resolve({ok: true, found: true, registration: p.ctx._row}) : list.promise);
  p.run(`pendingId = '${ID}'; pendingAction = 'register';`);
  assert.equal(await p.run('checkPending()'), true);
  assert.equal(p.get('group-count').textContent, '1');
  assert.equal(p.get('people-count').textContent, '2');
  assert.equal(p.get('submit-button').disabled, false);
  assert.equal(p.get('memo').disabled, false);
  assert.match(p.get('submit-message').textContent, /成功/);
  assert.equal(p.run('refreshing'), true, 'the list request is still in progress');
  list.resolve({ok: true, registrations: [row()]}); await flush();
});

test('confirmation can finish while the POST redirect remains pending', async () => {
  const p = page(); const post = deferred(); const list = deferred();
  p.ctx._payload = {...row(), deleteToken: TOKEN, action: 'register'};
  p.ctx.fetch = () => post.promise;
  p.rpc(action => action === 'status' ? Promise.resolve({ok: true, found: true, registration: row()}) : list.promise);
  p.run(`pendingId = '${ID}'; pendingAction = 'register'; pendingPayload = _payload;`);
  const sending = p.run('sendPending()');
  assert.equal(p.get('submit-button').disabled, true);
  const overlap = [...p.timers.values()].find(timer => timer.delay === 1200);
  assert.ok(overlap, 'confirmation is bounded independently of the POST redirect');
  overlap.callback();
  await sending;
  assert.equal(p.get('submit-button').disabled, false);
  assert.match(p.get('submit-message').textContent, /成功/);
  list.resolve({ok: true, registrations: [row()]}); await flush();
});

for (const mutation of ['register', 'delete']) {
  test(`a stale in-flight list cannot overwrite confirmed ${mutation}`, async () => {
    const p = page(); const stale = deferred(); const fresh = deferred(); let lists = 0;
    p.ctx._row = row();
    p.rpc(action => {
      if (action === 'status') return Promise.resolve(mutation === 'register' ?
        {ok: true, found: true, registration: row()} : {ok: true, found: false, deleted: true});
      return ++lists === 1 ? stale.promise : fresh.promise;
    });
    if (mutation === 'delete') p.run('renderRows([_row]);');
    const first = p.run('refreshList()');
    p.run(`pendingId = '${ID}'; pendingAction = '${mutation}'; pendingRequestId = '${REQUEST_ID}';`);
    assert.equal(await p.run('checkPending()'), true);
    const expectedCount = mutation === 'register' ? '1' : '0';
    assert.equal(p.get('group-count').textContent, expectedCount);
    const beforeStale = p.changes.length;
    stale.resolve({ok: true, registrations: mutation === 'register' ? [] : [row()]});
    await first; await flush();
    assert.equal(lists, 2, 'an authoritative refresh is queued after the stale response');
    assert.equal(p.get('group-count').textContent, expectedCount);
    assert.ok(p.changes.slice(beforeStale).every(value => value === expectedCount), 'no stale-count flash');
    fresh.resolve({ok: true, registrations: mutation === 'register' ? [row()] : []});
    await flush();
    assert.equal(p.get('group-count').textContent, expectedCount);
  });
}

test('all replies have deletion controls, with memo rendered as literal text', () => {
  const p = page(); const memo = '<img src=x onerror="steal()">';
  p.ctx._rows = [row({memo}), row({id: OTHER_ID, name: '另一位旅伴'})];
  p.run(`saveOwnership('${ID}', '${TOKEN}'); renderRows(_rows);`);
  const buttons = p.all.filter(el => el.className === 'delete-button');
  assert.equal(buttons.length, 2);
  assert.match(buttons[0].getAttribute('aria-label'), /測試旅伴/);
  const content = p.get('registrations').textContent;
  assert.ok(content.includes(memo));
  assert.equal(content.includes(TOKEN), false);
  assert.equal(p.all.filter(el => el.tagName === 'IMG').length, 0, 'memo is never interpreted as HTML');
});

test('an arbitrary Apps Script URL is rejected before creating executable content', async () => {
  const p = page();
  await assert.rejects(p.run("jsonp('list', {}, 'https://script.google.com/macros/s/evil/exec')"), /無法使用/);
  assert.equal(p.ctx.document.head.children.length, 0);
  let endpoint;
  p.rpc((_action, _params, url) => { endpoint = url; return Promise.resolve({ok: true, registrations: []}); });
  await p.run('connect()');
  assert.equal(endpoint, p.run('DEFAULT_API_URL'));
  assert.equal(new URL(p.ctx.location.href).searchParams.has('api'), false);
});

test('memo validation counts Unicode characters and permits line breaks', () => {
  const p = page(); p.get('name').value = '旅伴';
  p.get('memo').value = '🌸'.repeat(200);
  assert.ok(p.run('validateForm()'));
  p.get('memo').value += '🌸';
  assert.equal(p.run('validateForm()'), null);
  assert.equal(p.get('memo').getAttribute('aria-invalid'), 'true');
  p.get('memo').value = '第一行\n第二行';
  assert.ok(p.run('validateForm()'));
});

test('nonparticipants can leave memo without people or date and are excluded from trip totals', () => {
  const p = page();
  p.get('name').value = '這次不參加'; p.get('memo').value = '這次有事，祝大家玩得開心！';
  p.get('not-joining').checked = true; p.get('joining').checked = false;
  p.get('people').value = ''; p.get('date').value = '';
  p.run('updateControls()');
  assert.equal(p.get('people').disabled, true);
  assert.equal(p.get('date').disabled, true);
  const reply = p.run('validateForm()');
  assert.equal(reply.participation, 'not_joining');
  assert.equal(reply.people, 0); assert.equal(reply.date, '');
  assert.match(reply.memo, /祝大家/);
  p.ctx._rows = [row(), row({id: OTHER_ID, name: reply.name, memo: reply.memo,
    participation: reply.participation, people: reply.people, date: reply.date})];
  p.run('renderRows(parseRows({registrations: _rows}));');
  assert.equal(p.get('group-count').textContent, '1');
  assert.equal(p.get('people-count').textContent, '2');
  assert.equal(p.get('date-count').textContent, '1');
  assert.match(p.get('registrations').textContent, /不參加/);
  assert.match(p.get('registrations').textContent, /祝大家玩得開心/);
  p.get('not-joining').checked = false; p.get('joining').checked = true;
  assert.equal(p.run('validateForm()'), null, 'joining still requires a valid party size');
});

test('invalid participation records do not enter the list or its statistics', () => {
  const p = page();
  p.ctx._rows = [row({participation: 'unknown'}), row({participation: 'not_joining'}),
    row({id: OTHER_ID, participation: undefined})];
  assert.equal(p.run('parseRows({registrations: _rows}).length'), 1);
  assert.equal(p.run('parseRows({registrations: _rows})[0].participation'), 'joining', 'legacy replies remain joining');
});

test('joining without a date remains valid and contributes people but no preferred-date count', () => {
  const p = page(); p.get('name').value = '日期還沒決定'; p.get('people').value = '3';
  assert.equal(p.get('date').value, '', 'date starts empty');
  const reply = p.run('validateForm()');
  assert.equal(reply.participation, 'joining');
  assert.equal(reply.date, ''); assert.equal(reply.people, 3);
  p.ctx._rows = [row({name: reply.name, people: reply.people, date: reply.date}),
    row({id: OTHER_ID, name: '日期已決定'}),
    row({id: REQUEST_ID, name: '這次不參加', participation: 'not_joining', people: 0, date: ''})];
  p.run('renderRows(parseRows({registrations: _rows}));');
  assert.equal(p.get('group-count').textContent, '2');
  assert.equal(p.get('people-count').textContent, '5');
  assert.equal(p.get('date-count').textContent, '1');
  assert.match(p.get('registrations').textContent, /日期未定/);
  assert.equal(p.get('date-chips').textContent.includes('NaN'), false);
  assert.equal(p.get('date-chips').textContent.includes('3 人'), false, 'undated people do not enter date-specific totals');
  p.run('renderRows(parseRows({registrations: [_rows[0]]}));');
  assert.equal(p.get('date-count').textContent, '0');
  assert.equal(p.get('date-summary').hidden, true);
  p.get('date').value = '2027-02-30';
  assert.equal(p.run('validateForm()'), null, 'a supplied date must still be a real calendar date');
  assert.equal(p.get('date').getAttribute('aria-invalid'), 'true');
});


test('private legacy link restores ownership without exposing or replacing an existing token', () => {
  const p = page();
  p.ctx.location.hash = '#manage=' + ID + '&key=' + TOKEN;
  p.ctx.location.href = 'https://example.test/registration.html' + p.ctx.location.hash;
  p.run('restoreManagementLink()');
  assert.equal(p.run(`ownToken('${ID}')`), TOKEN);
  assert.equal(new URL(p.ctx.location.href).hash, '');
  p.ctx.location.hash = '#manage=' + ID + '&key=' + 'cd'.repeat(32);
  p.run('restoreManagementLink()');
  assert.equal(p.run(`ownToken('${ID}')`), TOKEN, 'existing ownership must not be overwritten');
});

test('readable POST confirmation completes without waiting for status or list responses', async () => {
  const p = page();
  p.ctx._row = row();
  let writes = 0;
  p.ctx.fetch = async (_url, options) => { writes++; assert.equal(options.mode, 'cors'); return {json: async () => ({ok:true, registration:p.ctx._row})}; };
  p.rpc(() => new Promise(() => {}));
  p.run(`pendingId = '${ID}'; pendingPayload = {..._row}; pendingAction = 'register';`);
  await p.run('sendPending()');
  assert.equal(writes, 1);
  assert.match(p.get('submit-message').textContent, /成功/);
  assert.equal(p.get('submit-button').disabled, false);
});

test('initial spreadsheet loading does not block filling or submitting a response', async () => {
  const p = page(); const list = deferred();
  p.rpc(() => list.promise);
  const loading = p.run('connect()');
  assert.equal(p.get('name').disabled, false);
  assert.equal(p.get('submit-button').disabled, false);
  assert.match(p.get('sync-status').textContent, /先填寫/);
  list.resolve({registrations: []}); await loading;
});

test('a return visit shows a labelled cached list before the network returns', async () => {
  const p = page(); const list = deferred(); p.ctx._rows = [row()];
  p.run("localStorage.setItem('bunny-registration-snapshot-v1', JSON.stringify({endpoint:DEFAULT_API_URL,savedAt:Date.now(),registrations:_rows}))");
  p.rpc(() => list.promise); const loading = p.run('connect()');
  assert.equal(p.get('people-count').textContent, '2');
  assert.match(p.get('sync-status').textContent, /上次儲存/);
  list.resolve({registrations: []}); await loading;
  assert.equal(p.get('people-count').textContent, '0');
});

test('edit controls prefill the form and cancellation leaves the list unchanged', () => {
  const p=page(); p.ctx._row=row(); p.run('renderRows([_row])');
  const edit=p.all.find(el=>el.className==='edit-button');
  assert.ok(edit); edit.listeners.click();
  assert.equal(p.get('name').value,row().name);
  assert.equal(p.get('memo').value,row().memo);
  assert.equal(p.get('submit-button').textContent,'儲存修改');
  p.get('name').value='未儲存'; p.get('cancel-edit').listeners.click();
  assert.equal(p.get('name').value,'');assert.equal(p.get('cancel-edit').hidden,true);
  assert.match(p.get('registrations').textContent,/測試旅伴/);
});
test('editing submits the original ID and snapshot, updates totals, and never creates another row',async()=>{
 const p=page();p.ctx._row=row();p.run('renderRows([_row]);startEditing(_row)');
 p.get('name').value='更新名字';p.get('people').value='4';p.get('date').value='';p.get('memo').value='<修改>';
 let payload;
 p.ctx.fetch=async(_url,options)=>{payload=JSON.parse(options.body);return{json:async()=>({ok:true,registration:{...payload,createdAt:'2026-12-03T01:00:00.000Z'}})}};
 p.rpc(()=>new Promise(()=>{}));
 await p.get('registration-form').listeners.submit({preventDefault(){}});
 assert.equal(payload.action,'update');assert.equal(payload.id,ID);assert.equal(payload.expected.name,row().name);
 assert.equal(p.get('group-count').textContent,'1');assert.equal(p.get('people-count').textContent,'4');
 assert.equal(p.get('date-count').textContent,'0');assert.match(p.get('submit-message').textContent,/已更新/);
 assert.equal(p.get('cancel-edit').hidden,true);assert.equal(p.get('submit-button').disabled,false);
});
test('stale update status cannot falsely confirm a save and update state survives reload',async()=>{
 const p=page();p.ctx._row=row();p.ctx._edit={...row(),action:'update',name:'尚未寫入',expected:row()};
 p.run('pendingId=_row.id;pendingAction="update";pendingPayload=_edit;savePending()');
 p.rpc(()=>Promise.resolve({ok:true,found:true,registration:row()}));
 assert.equal(await p.run('checkPending(1)'),false);assert.equal(p.run('pendingId'),ID);
 p.run('pendingPayload=null;editingRow=null;restorePending()');
 assert.equal(p.run('pendingAction'),'update');assert.equal(p.get('name').value,'尚未寫入');
 assert.equal(p.get('cancel-edit').disabled,true);
});
test('conflicting edits show an error and retain entered values for review',async()=>{
 const p=page();p.ctx._row=row();p.run('startEditing(_row)');p.get('name').value='保留這個名字';
 p.ctx.fetch=async()=>({json:async()=>({ok:false,error:'edit_conflict',message:'回覆剛被修改，請重新整理後再編輯。'})});
 p.rpc(()=>new Promise(()=>{}));
 await p.get('registration-form').listeners.submit({preventDefault(){}});
 assert.equal(p.run('pendingId'),'');assert.equal(p.get('name').value,'保留這個名字');
 assert.equal(p.get('submit-message').dataset.kind,'error');assert.equal(p.get('submit-button').disabled,false);
});

test('passport handoff is editable, visible on joining replies, and hidden for nonparticipants',()=>{
 const p=page();p.get('name').value='旅伴';p.get('passport-submitted').checked=true;
 assert.equal(p.run('validateForm()').passportSubmitted,true);
 p.ctx._rows=[row({passportSubmitted:true}),row({id:OTHER_ID,passportSubmitted:false}),row({id:REQUEST_ID,name:'不參加旅伴',participation:'not_joining',people:0,date:'',passportSubmitted:true})];
 p.run('renderRows(parseRows({registrations:_rows}))');
 assert.equal(p.all.filter(el=>el.className.startsWith('passport-status')).length,2);
 assert.match(p.get('registrations').textContent,/已交給大姐/);assert.match(p.get('registrations').textContent,/待交給大姐/);
 p.run("startEditing(lastRows.find(row => row.id === '"+ID+"'))");assert.equal(p.get('passport-submitted').checked,true);
 p.get('not-joining').checked=true;p.get('joining').checked=false;p.run('updateControls()');
 assert.equal(p.get('passport-field').hidden,true);assert.equal(p.get('passport-submitted').disabled,true);
 assert.equal(p.run('validateForm()').passportSubmitted,false);
});
test('passport checkbox is restored from pending updates and reset when editing is cancelled',()=>{
 const p=page();p.ctx._row=row();p.ctx._update={...row(),passportSubmitted:true,action:'update',expected:row()};
 p.run('pendingId=_row.id;pendingAction="update";pendingPayload=_update;savePending();pendingPayload=null;restorePending()');
 assert.equal(p.get('passport-submitted').checked,true);
 p.run('clearPending();resetEditing()');assert.equal(p.get('passport-submitted').checked,false);
});

test('inline passport check saves immediately without resetting a form draft or opening editing',async()=>{
 const p=page();p.ctx._row=row();p.run('renderRows([_row])');p.get('name').value='填到一半的名字';p.get('memo').value='保留這份草稿';
 let payload;p.ctx.fetch=async(_url,options)=>{payload=JSON.parse(options.body);return{ok:true,json:async()=>({ok:true,registration:{...row(),passportSubmitted:true}})}};
 p.rpc(()=>new Promise(()=>{}));
 await p.run('setPassportStatus(_row,true)');
 assert.equal(payload.action,'update');assert.equal(payload.expected.passportSubmitted,false);assert.equal(payload.passportSubmitted,true);
 assert.equal(p.get('name').value,'填到一半的名字');assert.equal(p.get('memo').value,'保留這份草稿');
 assert.equal(p.run('editingRow'),null);assert.equal(p.get('group-count').textContent,'1');
 assert.equal(p.run('lastRows[0].passportSubmitted'),true);assert.match(p.get('registrations').textContent,/已交給大姐/);
 assert.equal(p.run('passportBusy'),false);assert.equal(p.get('submit-button').disabled,false);
});
test('inline passport uncheck preserves edited fields and updates the edit snapshot',async()=>{
 const p=page();p.ctx._row=row({passportSubmitted:true});p.run('renderRows([_row]);startEditing(_row)');p.get('memo').value='尚未儲存的 memo';
 p.ctx.fetch=async()=>({ok:true,json:async()=>({ok:true,registration:row({passportSubmitted:false})})});p.rpc(()=>new Promise(()=>{}));
 await p.run('setPassportStatus(_row,false)');assert.equal(p.run('editingRow.passportSubmitted'),false);
 assert.equal(p.get('passport-submitted').checked,false);assert.equal(p.get('memo').value,'尚未儲存的 memo');
});
test('inline passport conflicts restore the old state and show an error instead of a false success',async()=>{
 const p=page();p.ctx._row=row();p.run('renderRows([_row])');
 p.ctx.fetch=async()=>({ok:false,json:async()=>({ok:false,message:'這筆回覆剛被修改，請重新整理後再試。'})});p.rpc(()=>new Promise(()=>{}));
 await p.run('setPassportStatus(_row,true)');assert.equal(p.run('lastRows[0].passportSubmitted'),false);
 assert.match(p.get('registrations').textContent,/剛被修改/);assert.match(p.get('registrations').textContent,/待交給大姐/);
 assert.equal(p.run('passportBusy'),false);
});
test('a lost inline write response can be confirmed from the saved status',async()=>{
 const p=page();p.ctx._row=row();p.run('renderRows([_row])');p.ctx.fetch=async()=>{throw new Error('連線中斷')};
 p.rpc(action=>action==='status'?Promise.resolve({ok:true,found:true,registration:row({passportSubmitted:true})}):new Promise(()=>{}));
 await p.run('setPassportStatus(_row,true)');assert.equal(p.run('lastRows[0].passportSubmitted'),true);assert.equal(p.run('passportError'),null);
});

test('passport overview counts joining groups and people and updates after inline handoff',async()=>{
 const p=page();p.ctx._rows=[row({passportSubmitted:true,people:3}),row({id:OTHER_ID,people:2}),row({id:REQUEST_ID,people:0,date:'',participation:'not_joining',passportSubmitted:true})];
 p.run('renderRows(_rows)');assert.equal(p.get('passport-done').textContent,'1 組 · 3 人');assert.equal(p.get('passport-waiting').textContent,'1 組 · 2 人');
 assert.equal(p.get('passport-progress').max,2);assert.equal(p.get('passport-progress').value,1);
 p.ctx.fetch=async()=>({ok:true,json:async()=>({ok:true,registration:row({id:OTHER_ID,people:2,passportSubmitted:true})})});p.rpc(()=>new Promise(()=>{}));
 await p.run('setPassportStatus(_rows[1],true)');assert.equal(p.get('passport-done').textContent,'2 組 · 5 人');assert.equal(p.get('passport-waiting').textContent,'0 組 · 0 人');assert.equal(p.get('passport-progress').value,2);
 p.run('renderRows([])');assert.equal(p.get('passport-done').textContent,'0 組 · 0 人');assert.equal(p.get('passport-progress').value,0);assert.match(p.get('passport-completion').textContent,/沒有參加/);
});

test('registration list puts pending passports first, then submitted, then nonparticipants',()=>{
 const p=page();p.ctx._rows=[row({id:ID,name:'已交旅伴',passportSubmitted:true}),row({id:OTHER_ID,name:'不參加旅伴',participation:'not_joining',people:0,date:''}),row({id:REQUEST_ID,name:'待交旅伴'})];
 p.run('renderRows(_rows)');assert.equal(p.run('lastRows.map(row=>row.name).join(",")'),'待交旅伴,已交旅伴,不參加旅伴');
 assert.equal(p.ctx._rows[0].name,'已交旅伴','sorting leaves the input array intact');
 assert.equal(p.get('passport-done').textContent,'1 組 · 2 人');assert.equal(p.get('passport-waiting').textContent,'1 組 · 2 人');
});
