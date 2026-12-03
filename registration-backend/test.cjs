// Run: node --test registration-backend/test.cjs
// Pure Node mocks exercise the Apps Script request handlers; no network or real sheet writes.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const source = fs.readFileSync(path.join(__dirname, 'Code.gs'), 'utf8');
const HEADERS = ['id', 'name', 'people', 'date', 'createdAt', 'nameJson'];
const ID = '12345678-1234-4123-8123-123456789abc';
const payload = (changes = {}) => ({id: ID, name: '小兔', people: 2, date: '2027-04-02', website: '', ...changes});

function backend(options = {}) {
  const state = {
    rows: options.empty ? [] : [HEADERS.slice()],
    sheetExists: !options.empty,
    sheetId: options.unconfigured ? '' : 'private-sheet-id',
    locked: false, flushes: 0, creates: 0, lockAttempts: 0,
    properties: new Map(), cache: new Map(), cacheSeconds: new Map(),
    physicalLastRow: null, onSetValues: null, throwOnRead: false,
    maxRows: options.maxRows || 1000, rowInsertions: []
  };
  if (state.sheetId) state.properties.set('REGISTRATION_SPREADSHEET_ID', state.sheetId);
  const sheet = {
    getName: () => 'Registrations',
    getMaxRows: () => state.maxRows,
    insertRowsAfter(after, count) {
      assert.equal(state.locked, true, 'grid expansion must happen inside the write lock');
      assert.equal(after, state.maxRows);
      assert(count > 0 && Number.isInteger(count));
      state.rowInsertions.push({after, count});
      state.maxRows += count;
    },
    getLastRow: () => state.physicalLastRow === null ? state.rows.length : state.physicalLastRow,
    setFrozenRows() {}, hideColumns() {},
    getRange(row, column, height = 1, width = 1) {
      if (row + height - 1 > state.maxRows) throw new Error('Range exceeds allocated sheet rows');
      return {
        getDisplayValues() {
          if (state.throwOnRead) throw new Error('PRIVATE: private-sheet-id / owner@example.invalid');
          return Array.from({length: height}, (_, i) =>
            Array.from({length: width}, (_, j) => String(state.rows[row - 1 + i]?.[column - 1 + j] ?? '')));
        },
        getValues() {
          if (state.throwOnRead) throw new Error('PRIVATE: private-sheet-id / owner@example.invalid');
          return Array.from({length: height}, (_, i) =>
            Array.from({length: width}, (_, j) => state.rows[row - 1 + i]?.[column - 1 + j] ?? ''));
        },
        setNumberFormat() { return this; },
        setFontWeight() { return this; },
        setBackground() { return this; },
        setValues(values) {
          // Used to emulate a second request trying to enter during an in-progress write.
          if (state.onSetValues) {
            const callback = state.onSetValues;
            state.onSetValues = null;
            callback();
          }
          values.forEach((cells, i) => {
            state.rows[row - 1 + i] ||= [];
            cells.forEach((value, j) => { state.rows[row - 1 + i][column - 1 + j] = value; });
          });
          if (state.physicalLastRow !== null) {
            state.physicalLastRow = Math.max(state.physicalLastRow, row + values.length - 1);
          }
          return this;
        }
      };
    }
  };
  const spreadsheet = {
    getSheetByName: () => state.sheetExists ? sheet : null,
    insertSheet: () => { state.sheetExists = true; return sheet; },
    getId: () => 'private-sheet-id',
    getUrl: () => 'https://docs.google.com/spreadsheets/d/private-sheet-id/edit'
  };
  const ctx = {
    console: {log() {}},
    PropertiesService: {getScriptProperties: () => ({
      getProperty: key => state.properties.get(key) || null,
      setProperty: (key, value) => state.properties.set(key, value)
    })},
    SpreadsheetApp: {
      openById: () => spreadsheet,
      getActiveSpreadsheet: () => null,
      create: () => { state.creates++; return spreadsheet; },
      flush: () => { assert.equal(state.locked, true, 'flush must happen inside the lock'); state.flushes++; }
    },
    LockService: {getScriptLock: () => ({
      tryLock() { state.lockAttempts++; if (state.locked) return false; state.locked = true; return true; },
      releaseLock() { assert.equal(state.locked, true); state.locked = false; }
    })},
    CacheService: {getScriptCache: () => ({
      put(key, value, seconds) { state.cache.set(key, value); state.cacheSeconds.set(key, seconds); },
      get: key => state.cache.get(key) || null,
      remove: key => state.cache.delete(key)
    })},
    ContentService: {
      MimeType: {JSON: 'json', JAVASCRIPT: 'js'},
      createTextOutput(text) { return {text, setMimeType(mime) { this.mime = mime; return this; }}; }
    }
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx, {filename: 'Code.gs'});
  return {
    state, ctx,
    post: body => JSON.parse(ctx.doPost({postData: {contents: JSON.stringify(body)}}).text),
    get: parameters => ctx.doGet({parameter: parameters}),
    json: parameters => JSON.parse(ctx.doGet({parameter: parameters}).text)
  };
}

test('validates names, real calendar dates, UUIDs, party sizes and honeypot', () => {
  const app = backend();
  assert.equal(app.ctx.validateRegistration(payload({name: ' 小兔 '})).name, '小兔');
  assert.equal(app.ctx.validateRegistration(payload({people: '3'})).people, 3);
  assert.equal(app.ctx.validateRegistration(payload({name: '😀'.repeat(40), date: '2028-02-29'})).name.length, 80);
  for (const change of [
    {name: ''}, {name: 'a'.repeat(41)}, {name: 'a\nb'}, {name: 'a\u0000b'},
    {people: 0}, {people: 100}, {people: 1.5}, {people: ''}, {people: true}, {people: []},
    {date: '2027-02-29'}, {date: '2027-04-31'}, {date: '2027-4-2'}, {date: 'not-a-date'},
    {date: '1899-12-31'}, {date: '2101-01-01'},
    {website: 'bot'}, {website: 123}, {id: 'alert(1)'}, {id: '12345678-1234-4123-0123-123456789abc'}
  ]) assert.throws(() => app.ctx.validateRegistration(payload(change)), JSON.stringify(change));
  assert.throws(() => app.ctx.validateRegistration([]));
  assert.equal(JSON.parse(app.ctx.doPost({postData: {contents: '{bad'}}).text).error, 'invalid_request');
  assert.equal(JSON.parse(app.ctx.doPost({postData: {contents: 'x'.repeat(4097)}}).text).error, 'invalid_request');
  assert.equal(app.state.rows.length, 1);
});

test('stores exact formula-safe names, writes once, and exposes only the public schema', () => {
  const app = backend();
  const names = ['=SUM(1,2)', '+1+1', '-1+1', '@SUM(1,2)', "'=already-quoted", '</script>\u2028😀'];
  names.forEach((name, index) => {
    const id = '12345678-1234-4123-8123-' + (index + 1).toString(16).padStart(12, '0');
    const result = app.post(payload({id, name}));
    assert.equal(result.ok, true);
    assert.equal(app.state.rows[index + 1][1], "'" + name);
    assert.equal(app.state.rows[index + 1][5], JSON.stringify(name));
    assert.equal(app.post(payload({id, name})).duplicate, true);
    assert.equal(app.post(payload({id, name: 'different'})).error, 'id_conflict');
    assert.equal(app.json({action: 'status', id}).registration.name, name);
  });
  assert.equal(app.state.rows.length, names.length + 1);
  assert.equal(app.state.flushes, names.length);
  const list = app.json({action: 'list'});
  assert.equal(list.total, names.length);
  list.registrations.forEach(row => assert.equal(Object.keys(row).sort().join(','), 'createdAt,date,id,name,people'));
  assert.equal(app.json({action: 'status', id: ID}).found, false);
  assert.equal(app.json({action: 'status', id: 'not-an-id'}).error, 'invalid_id');
  assert.equal(app.state.locked, false);
});

test('JSONP validates callbacks, escapes script-sensitive characters and sanitizes errors', () => {
  const app = backend();
  assert.equal(app.post(payload({name: '</script>\u2028\u2029&😀'})).ok, true);
  const result = app.get({action: 'list', callback: 'bunnyRegistration_123'});
  assert.equal(result.mime, 'js');
  assert(result.text.startsWith('/**/bunnyRegistration_123('));
  assert(!result.text.includes('</script>'));
  assert(result.text.includes('\\u003c/script\\u003e'));
  assert(!result.text.includes('\u2028'));
  assert(!result.text.includes('\u2029'));
  for (const callback of ['x);alert(1)//', 'foo.bar', 'foo[0]', '', 'a'.repeat(81)]) {
    const output = app.get({action: 'list', callback});
    assert.equal(output.mime, 'json');
    assert.equal(JSON.parse(output.text).error, 'invalid_callback');
  }
  app.state.throwOnRead = true;
  const error = app.get({action: 'list'}).text;
  assert.equal(JSON.parse(error).error, 'service_error');
  assert(!error.includes('private-sheet-id'));
  assert(!error.includes('owner@example.invalid'));
});

test('serializes writes, releases locks on errors, and supports idempotent retry after busy', () => {
  const app = backend();
  const second = payload({id: '12345678-1234-4123-8123-123456789abd', name: '第二位'});
  let interrupted;
  app.state.onSetValues = () => { interrupted = app.post(second); };
  assert.equal(app.post(payload()).ok, true);
  assert.equal(interrupted.error, 'busy');
  assert.equal(app.state.rows.length, 2);
  assert.equal(app.state.locked, false);
  assert.equal(app.state.cache.has('registration-rejected:' + second.id), false, 'busy is not a rejection');
  assert.equal(app.post(second).ok, true);
  assert.equal(app.state.rows.length, 3);
  assert.equal(app.post(second).duplicate, true);
  assert.equal(app.state.rows.length, 3);
  assert.equal(app.state.locked, false);
});

test('status reports deterministic rejected submissions and clears rejection on corrected retry', () => {
  const app = backend();
  assert.equal(app.post(payload({people: 100})).error, 'invalid_people');
  let status = app.json({action: 'status', id: ID});
  assert.equal(status.ok, true);
  assert.equal(status.found, false);
  assert.equal(status.rejected, true);
  assert.equal(status.error, 'invalid_people');
  assert.equal(app.state.cacheSeconds.get('registration-rejected:' + ID), 600);
  assert.equal(app.post(payload({people: 3})).ok, true);
  status = app.json({action: 'status', id: ID});
  assert.equal(status.found, true);
  assert.equal(status.rejected, undefined);
  assert.equal(app.state.cache.has('registration-rejected:' + ID), false);
});

test('bounds capacity, ignores malformed rows and protects an existing registration during full-list retry', () => {
  const app = backend();
  assert.equal(app.post(payload()).ok, true);
  app.state.rows.push(['malformed', 'ignored', 1, '2027-04-02', 'bad', 'not-json']);
  assert.equal(app.json({action: 'list'}).total, 1);
  app.state.physicalLastRow = 5001;
  app.state.maxRows = 5001;
  assert.equal(app.post(payload()).duplicate, true);
  assert.equal(app.post(payload({id: '12345678-1234-4123-8123-123456789abd'})).error, 'capacity_reached');
  assert.equal(app.state.locked, false);
  assert.equal(app.state.cache.size, 0, 'capacity is retryable after organizer removes rows');
});

test('setup is idempotent, creates a private sheet, and never overwrites an incompatible schema', () => {
  const app = backend({empty: true, unconfigured: true});
  const first = app.ctx.setup();
  assert.equal(first.spreadsheetId, 'private-sheet-id');
  assert.equal(app.state.creates, 1);
  assert.deepEqual(app.state.rows[0], HEADERS);
  app.ctx.setup();
  assert.equal(app.state.creates, 1);
  assert.equal(app.state.rows.length, 1);
  assert.equal(app.state.locked, false);
  app.state.rows[0][0] = 'unrelated';
  assert.throws(() => app.ctx.setup());
  assert.equal(app.state.rows[0][0], 'unrelated');
  assert.equal(app.state.locked, false);
});


test('expands the allocated sheet grid before writing, within the lock and the row cap', () => {
  const app = backend({maxRows: 2});
  assert.equal(app.post(payload()).ok, true); // Header and first entry fill the allocated grid.
  assert.equal(app.state.rowInsertions.length, 0);
  const second = payload({id: '12345678-1234-4123-8123-123456789abd'});
  assert.equal(app.post(second).ok, true);
  assert.equal(app.state.rows.length, 3);
  assert.equal(app.state.rowInsertions.length, 1);
  assert.equal(app.state.rowInsertions[0].after, 2);
  assert(app.state.maxRows >= 3 && app.state.maxRows <= 5001);
  assert.equal(app.state.locked, false);

  const nearCap = backend({maxRows: 5000});
  nearCap.state.physicalLastRow = 5000;
  assert.equal(nearCap.post(payload()).ok, true);
  assert.equal(nearCap.state.maxRows, 5001);
  assert.equal(nearCap.state.rowInsertions[0].count, 1);
  assert.equal(nearCap.post(second).error, 'capacity_reached');
  assert.equal(nearCap.state.maxRows, 5001);
});
