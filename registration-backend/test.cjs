// Run: node --test registration-backend/test.cjs
// Pure Node mocks exercise the Apps Script request handlers; no network or real sheet writes.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {createHash} = require('node:crypto');
const source = fs.readFileSync(path.join(__dirname, 'Code.gs'), 'utf8');
const HEADERS = ['id', 'name', 'people', 'date', 'createdAt', 'nameJson', 'memo', 'memoJson', 'deleteHash', 'participation'];
const TOKEN = 'ab'.repeat(32);
const REQUEST = 'aaaaaaaa-1234-4123-8123-123456789abc';
const ID = '12345678-1234-4123-8123-123456789abc';
const payload = (changes = {}) => ({id: ID, name: '小兔', people: 2, date: '2027-04-02', website: '', ...changes});

function backend(options = {}) {
  const state = {
    rows: options.empty ? [] : [(options.legacy ? HEADERS.slice(0, 6) : (options.legacyNine ? HEADERS.slice(0, 9) : HEADERS.slice()))],
    sheetExists: !options.empty,
    sheetId: options.unconfigured ? '' : 'private-sheet-id',
    locked: false, flushes: 0, creates: 0, lockAttempts: 0,
    properties: new Map(), cache: new Map(), cacheSeconds: new Map(),
    physicalLastRow: null, onSetValues: null, onGetValues: null, throwOnRead: false, throwOnCache: false, reads: 0, now: 0, cacheExpiry: new Map(),
    maxColumns: options.maxColumns || 26, columnInsertions: [], deletedRows: [],
    maxRows: options.maxRows || 1000, rowInsertions: []
  };
  if (state.sheetId) state.properties.set('REGISTRATION_SPREADSHEET_ID', state.sheetId);
  const sheet = {
    getName: () => 'Registrations',
    getMaxRows: () => state.maxRows,
    getMaxColumns: () => state.maxColumns,
    insertColumnsAfter(after, count) {
      assert.equal(state.locked, true);
      assert.equal(after, state.maxColumns);
      state.columnInsertions.push({after, count});
      state.maxColumns += count;
    },
    deleteRow(row) {
      assert.equal(state.locked, true);
      state.deletedRows.push(row);
      state.rows.splice(row - 1, 1);
      state.maxRows--;
      if (state.physicalLastRow !== null) state.physicalLastRow--;
    },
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
      if (column + width - 1 > state.maxColumns) throw new Error('Range exceeds allocated sheet columns');
      if (row + height - 1 > state.maxRows) throw new Error('Range exceeds allocated sheet rows');
      return {
        getDisplayValues() {
          if (state.throwOnRead) throw new Error('PRIVATE: private-sheet-id / owner@example.invalid');
          return Array.from({length: height}, (_, i) =>
            Array.from({length: width}, (_, j) => String(state.rows[row - 1 + i]?.[column - 1 + j] ?? '')));
        },
        getValues() {
          state.reads++;
          if (state.onGetValues) { const callback = state.onGetValues; state.onGetValues = null; callback(); }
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
    Utilities: {DigestAlgorithm: {SHA_256: 'sha256'}, Charset: {UTF_8: 'utf8'},
      computeDigest: (algorithm, value, encoding) => [...createHash(algorithm).update(value, encoding).digest()]},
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
      put(key, value, seconds) {
        if (state.throwOnCache) throw new Error('cache unavailable');
        assert(Buffer.byteLength(value) <= 100000);
        state.cache.set(key, value); state.cacheSeconds.set(key, seconds);
        state.cacheExpiry.set(key, state.now + seconds * 1000);
      },
      get(key) {
        if (state.throwOnCache) throw new Error('cache unavailable');
        if (state.now >= state.cacheExpiry.get(key)) { state.cache.delete(key); return null; }
        return state.cache.get(key) || null;
      },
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
  list.registrations.forEach(row => assert.equal(Object.keys(row).sort().join(','), 'createdAt,date,id,memo,name,participation,people'));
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
  app.state.cache.clear();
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
  assert.equal(app.state.cache.has('registration:rejected:' + second.id), false, 'busy is not a rejection');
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
  assert.equal(app.state.cacheSeconds.get('registration:rejected:' + ID), 600);
  assert.equal(app.post(payload({people: 3})).ok, true);
  status = app.json({action: 'status', id: ID});
  assert.equal(status.found, true);
  assert.equal(status.rejected, undefined);
  assert.equal(app.state.cache.has('registration:rejected:' + ID), false);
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
  assert.equal(app.state.cache.has('registration:rejected:12345678-1234-4123-8123-123456789abd'), false, 'capacity is retryable after organizer removes rows');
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

test('migrates only the legacy six-column header without altering registrations or granting ownership', () => {
  const app = backend({legacy: true, maxColumns: 6});
  const oldRow = [ID, "'小兔", 2, '2027-04-02', '2026-12-03T00:00:00.000Z', '"小兔"'];
  app.state.rows.push(oldRow.slice());
  assert.equal(app.json({action: 'list'}).ok, false, 'owner must run setup before switching versions');
  app.ctx.setup();
  assert.deepEqual(app.state.rows[0], HEADERS);
  assert.deepEqual(app.state.rows[1], oldRow);
  assert.equal(app.state.maxColumns, 10);
  assert.equal(app.json({action: 'list'}).registrations[0].memo, '');
  assert.equal(app.post(payload({deleteToken: TOKEN})).error, 'id_conflict', 'legacy row cannot be claimed');
  assert.equal(app.post({action: 'delete', id: ID, requestId: REQUEST, deleteToken: TOKEN}).error, 'delete_forbidden');
  assert.equal(app.state.rows.length, 2);
  assert.equal(app.post(payload()).duplicate, true, 'old client retry remains idempotent');
  app.ctx.setup();
  assert.deepEqual(app.state.rows[1], oldRow);
});

test('stores exact formula-safe memo and hash, validates memo/token, and never publishes credentials', () => {
  const app = backend();
  const memo = '=IMPORTDATA("https://example.invalid")\n\'原樣 😀';
  assert.equal(app.post(payload({memo, deleteToken: TOKEN})).ok, true);
  assert.equal(app.state.rows[1][6], "'" + memo);
  assert.equal(app.state.rows[1][7], JSON.stringify(memo));
  assert.equal(app.state.rows[1][8], createHash('sha256').update(TOKEN).digest('hex'));
  assert(!JSON.stringify(app.state.rows).includes(TOKEN));
  assert.equal(app.post(payload({memo, deleteToken: TOKEN.toUpperCase()})).duplicate, true);
  assert.equal(app.post(payload({memo: 'different', deleteToken: TOKEN})).error, 'id_conflict');
  assert.equal(app.post(payload({memo, deleteToken: 'cd'.repeat(32)})).error, 'id_conflict');
  const list = app.json({action: 'list'});
  assert.equal(list.registrations[0].memo, memo);
  assert(!JSON.stringify(list).includes('deleteHash'));
  assert(!JSON.stringify(list).includes(TOKEN));
  assert(!JSON.stringify(list).includes(app.state.rows[1][8]));
  for (const memo of ['a'.repeat(201), 'a\u0000b', 123]) {
    assert.equal(backend().post(payload({memo, deleteToken: TOKEN})).error, 'invalid_memo');
  }
  assert.equal(backend().post(payload({memo: '😀'.repeat(200), deleteToken: TOKEN})).ok, true);
  for (const deleteToken of ['', 'ab', 'g'.repeat(64), null, 123]) {
    assert.equal(backend().post(payload({deleteToken})).error, 'invalid_token');
  }
});

test('deletes only the owned physical row, confirms after flush, and retries deletion idempotently', () => {
  const app = backend();
  const otherId = '12345678-1234-4123-8123-123456789abd';
  app.state.rows.push(['corrupt row']); // Row indexes must not be taken from the filtered list.
  assert.equal(app.post(payload({deleteToken: TOKEN, memo: '同行'})).ok, true);
  assert.equal(app.post(payload({id: otherId, deleteToken: 'cd'.repeat(32)})).ok, true);
  assert.equal(app.json({action: 'list'}).total, 2);
  const wrong = {action: 'delete', id: ID, requestId: REQUEST, deleteToken: 'ef'.repeat(32)};
  assert.equal(app.post(wrong).error, 'delete_forbidden');
  const rejected = app.json({action: 'status', id: ID, requestId: REQUEST});
  assert.equal(rejected.rejected, true);
  assert.equal(rejected.error, 'delete_forbidden');
  assert.equal(app.json({action: 'status', id: ID}).found, true, 'wrong token cannot poison normal status');
  assert.equal(app.json({action: 'status', id: otherId, requestId: REQUEST}).rejected, undefined, 'receipt is bound to target');
  const deletion = {...wrong, deleteToken: TOKEN};
  const flushes = app.state.flushes;
  assert.equal(app.post(deletion).deleted, true);
  assert.equal(app.state.flushes, flushes + 1);
  assert.deepEqual(app.state.deletedRows, [3]);
  assert.equal(app.state.rows[2][0], otherId);
  const reads = app.state.reads;
  app.state.throwOnRead = true;
  assert.equal(app.json({action: 'status', id: ID, requestId: REQUEST}).deleted, true);
  assert.equal(app.state.reads, reads, 'committed deletion receipt avoids sheet reads');
  app.state.throwOnRead = false;
  app.state.cache.delete('registration:request:' + REQUEST);
  app.state.cache.set('registration:status:' + ID, JSON.stringify({ok: true, found: true}));
  app.state.cacheExpiry.set('registration:status:' + ID, 30000);
  assert.equal(app.json({action: 'status', id: ID, requestId: REQUEST}).found, false,
    'delete polling without its own receipt ignores a stale create receipt');
  assert.equal(app.json({action: 'list'}).total, 1, 'successful deletion invalidates list cache');
  assert.equal(app.post(deletion).deleted, true);
  assert.equal(app.state.deletedRows.length, 1);
  assert.equal(app.post({...deletion, requestId: 'bad'}).error, 'invalid_id');
  assert.equal(app.get({action: 'delete', id: otherId}).mime, 'json');
  assert.equal(app.json({action: 'delete', id: otherId}).error, 'invalid_action', 'GET never deletes');
});

test('caches committed create status and public lists briefly, survives eviction and cache failure', () => {
  const app = backend();
  assert.equal(app.post(payload({deleteToken: TOKEN})).ok, true);
  const beforeStatus = app.state.reads;
  app.state.throwOnRead = true;
  assert.equal(app.json({action: 'status', id: ID}).found, true);
  assert.equal(app.state.reads, beforeStatus);
  app.state.throwOnRead = false;
  assert.equal(app.json({action: 'list'}).total, 1);
  const beforeList = app.state.reads;
  app.state.throwOnRead = true;
  assert.equal(app.json({action: 'list'}).total, 1);
  assert.equal(app.state.reads, beforeList);
  app.state.throwOnRead = false;
  app.state.rows.splice(1, 1); // Owner deletes a row manually.
  app.state.now += 10001;
  assert.equal(app.json({action: 'list'}).total, 0, 'manual edits visible after at most ten seconds');
  app.state.cache.clear();
  app.state.throwOnCache = true;
  assert.equal(app.post(payload({deleteToken: TOKEN})).ok, true);
  assert.equal(app.json({action: 'status', id: ID}).found, true);
  assert.equal(app.json({action: 'list'}).total, 1);
});

test('cold list cache and deletion are serialized; transient busy does not reject a deletion request', () => {
  const app = backend();
  assert.equal(app.post(payload({deleteToken: TOKEN})).ok, true);
  const deletion = {action: 'delete', id: ID, requestId: REQUEST, deleteToken: TOKEN};
  let interrupted;
  app.state.onGetValues = () => { interrupted = app.post(deletion); };
  assert.equal(app.json({action: 'list'}).total, 1);
  assert.equal(interrupted.error, 'busy');
  assert(!app.state.cache.has('registration:request:' + REQUEST));
  assert.equal(app.post(deletion).deleted, true);
  assert.equal(app.json({action: 'list'}).total, 0);
  assert.equal(app.state.locked, false);
});

test('large public lists skip oversized caching without losing rows', () => {
  const app = backend();
  const memo = '🌸'.repeat(200);
  for (let i = 0; i < 120; i++) {
    const id = '12345678-1234-4123-8123-' + i.toString(16).padStart(12, '0');
    app.state.rows.push([id, "'小兔", 2, '2027-04-02', '2026-12-03T00:00:00.000Z', '"小兔"', "'" + memo, JSON.stringify(memo), '']);
  }
  assert.equal(app.json({action: 'list'}).total, 120);
  assert(!app.state.cache.has('registration:list'));
});

test('records a not-joining reply with zero people, no date, public memo and normal deletion rights', () => {
  const app = backend();
  const reply = payload({participation: 'not_joining', people: 0, date: '', memo: '這次無法參加，祝旅途愉快！', deleteToken: TOKEN});
  const result = app.post(reply);
  assert.equal(result.ok, true);
  assert.equal(result.registration.participation, 'not_joining');
  assert.equal(result.registration.people, 0);
  assert.equal(result.registration.date, '');
  assert.equal(app.state.rows[1][9], 'not_joining');
  app.state.cache.clear();
  const publicReply = app.json({action: 'list'}).registrations[0];
  assert.equal(publicReply.participation, 'not_joining');
  assert.equal(publicReply.memo, reply.memo);
  assert.equal(publicReply.people, 0);
  assert.equal(app.post(reply).duplicate, true);
  assert.equal(app.post(payload({deleteToken: TOKEN})).error, 'id_conflict', 'a reply cannot silently switch status with the same ID');
  assert.equal(app.post({action: 'delete', id: ID, requestId: REQUEST, deleteToken: TOKEN}).deleted, true);
});

test('defaults legacy participation to joining and rejects contradictory participation data', () => {
  const app = backend();
  assert.equal(app.ctx.validateRegistration(payload()).participation, 'joining');
  assert.equal(app.ctx.validateRegistration(payload({participation: 'not_joining', people: '0', date: ''})).people, 0);
  for (const change of [
    {participation: ''}, {participation: null}, {participation: 'maybe'}, {participation: true},
    {participation: 'not_joining', people: 1, date: ''},
    {participation: 'not_joining', people: 0, date: '2027-04-02'},
    {participation: 'not_joining', people: 0},
    {participation: 'joining', people: 0, date: ''}
  ]) assert.equal(backend().post(payload(change)).ok, false, JSON.stringify(change));
  const rejected = backend();
  assert.equal(rejected.post(payload({participation: 'maybe'})).error, 'invalid_participation');
  assert.equal(rejected.json({action: 'status', id: ID}).rejected, true);
});

test('migrates nine-column sheets to ten columns while preserving memo, ownership and joining defaults', () => {
  const app = backend({legacyNine: true, maxColumns: 9});
  const hash = createHash('sha256').update(TOKEN).digest('hex');
  const row = [ID, "'小兔", 2, '2027-04-02', '2026-12-03T00:00:00.000Z', '"小兔"', "'原備註", '"原備註"', hash];
  app.state.rows.push(row.slice());
  app.ctx.setup();
  assert.deepEqual(app.state.rows[0], HEADERS);
  assert.deepEqual(app.state.rows[1], row);
  assert.equal(app.state.maxColumns, 10);
  const old = app.json({action: 'list'}).registrations[0];
  assert.equal(old.participation, 'joining');
  assert.equal(old.memo, '原備註');
  assert.equal(app.post(payload({memo: '原備註', deleteToken: TOKEN})).duplicate, true);
  app.ctx.setup();
  assert.deepEqual(app.state.rows[1], row);
  assert.equal(app.post({action: 'delete', id: ID, requestId: REQUEST, deleteToken: TOKEN}).deleted, true);

  const incompatible = backend({legacyNine: true});
  incompatible.state.rows[0][9] = 'unrelated-column';
  assert.throws(() => incompatible.ctx.setup());
  assert.equal(incompatible.state.rows[0][9], 'unrelated-column', 'migration never overwrites other columns');
});

test('joining departure date is optional, round-trips as blank, and validates any supplied date', () => {
  for (const date of ['', undefined]) {
    const app = backend();
    const request = payload({date, deleteToken: TOKEN});
    const result = app.post(request);
    assert.equal(result.ok, true);
    assert.equal(result.registration.date, '');
    assert.equal(app.state.rows[1][3], '');
    assert.equal(app.post(payload({date: '', deleteToken: TOKEN})).duplicate, true);
    app.state.cache.clear();
    const entry = app.json({action: 'list'}).registrations[0];
    assert.equal(entry.date, '');
    assert.equal(entry.participation, 'joining');
  }
  for (const date of [null, ' ', '2027-02-29', '1899-12-31', '2101-01-01']) {
    assert.equal(backend().post(payload({date})).error, 'invalid_date');
  }
  assert.equal(backend().post(payload({date: '2028-02-29'})).ok, true);
  assert.equal(backend().post(payload({participation: 'not_joining', people: 0, date: undefined})).error, 'invalid_date');
});
