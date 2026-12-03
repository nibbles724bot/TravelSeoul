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
  date: '2027-04-02', memo: '一起看櫻花', participation: 'joining', ...changes});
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
      elements.get('people').value = '1'; elements.get('date').value = '';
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
  get('people').value = '1'; get('date').value = '';
  get('participation').value = 'joining';
  get('joining').checked = true; get('not-joining').checked = false;
  const storage = () => {
    const map = new Map();
    return {getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)),
      removeItem: key => map.delete(key)};
  };
  const timers = new Map(); let nextTimer = 0;
  const ctx = {
    URL, URLSearchParams, console, crypto: webcrypto, Uint8Array,
    localStorage: storage(), sessionStorage: storage(),
    location: {href: 'https://example.test/registration.html?api=https%3A%2F%2Fscript.google.com%2Fmacros%2Fs%2Fevil%2Fexec'},
    history: {replaceState(_state, _title, url) { ctx.location.href = url; }},
    navigator: {clipboard: {writeText: async () => {}}},
    setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, {callback, delay}); return id; },
    clearTimeout(id) { timers.delete(id); }, setInterval() {},
    document: {getElementById: get, createElement: tag => new Element(tag), hidden: false,
      head: new Element('head'),
      querySelectorAll(selector) {
        if (selector === '.delete-button') return all.filter(el => el.className === 'delete-button' && !el.removed);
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
