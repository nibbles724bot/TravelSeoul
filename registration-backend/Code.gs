/** Shared registration backend. Deploy as owner / Anyone; keep its Sheet private. */
const REGISTRATION_CONFIG = Object.freeze({
  property: 'REGISTRATION_SPREADSHEET_ID',
  sheetName: 'Registrations',
  headers: ['id', 'name', 'people', 'date', 'createdAt', 'nameJson', 'memo', 'memoJson', 'deleteHash', 'participation'],
  maxRows: 5000, maxBodyCharacters: 4096, maxNameCharacters: 40, maxMemoCharacters: 200,
  lockMilliseconds: 20000, listCacheSeconds: 10, receiptSeconds: 600
});

/** Run once, and again before deploying this version to migrate an existing six- or nine-column Sheet. */
function setup() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(REGISTRATION_CONFIG.lockMilliseconds)) throw new Error('目前忙碌，請稍後再執行 setup。');
  try {
    const properties = PropertiesService.getScriptProperties();
    const existingId = properties.getProperty(REGISTRATION_CONFIG.property);
    const spreadsheet = existingId ? SpreadsheetApp.openById(existingId) :
      (SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.create('首爾旅行・共同報名名單'));
    if (!existingId) properties.setProperty(REGISTRATION_CONFIG.property, spreadsheet.getId());
    let sheet = spreadsheet.getSheetByName(REGISTRATION_CONFIG.sheetName);
    if (!sheet) sheet = spreadsheet.insertSheet(REGISTRATION_CONFIG.sheetName);
    if (sheet.getMaxColumns() < REGISTRATION_CONFIG.headers.length) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), REGISTRATION_CONFIG.headers.length - sheet.getMaxColumns());
    }
    const width = REGISTRATION_CONFIG.headers.length;
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, width).setValues([REGISTRATION_CONFIG.headers]);
    } else {
      const actual = sheet.getRange(1, 1, 1, width).getDisplayValues()[0];
      [6, 9].some(function (oldWidth) {
        const legacy = REGISTRATION_CONFIG.headers.slice(0, oldWidth).every(function (header, i) { return actual[i] === header; }) &&
          actual.slice(oldWidth).every(function (header) { return header === ''; });
        if (legacy) sheet.getRange(1, oldWidth + 1, 1, width - oldWidth).setValues([REGISTRATION_CONFIG.headers.slice(oldWidth)]);
        return legacy;
      });
    }
    assertSchema_(sheet);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, width).setFontWeight('bold').setBackground('#f6d6df');
    sheet.hideColumns(6);
    sheet.hideColumns(8, 2); // Exact text backups and deletion hash stay private.
    SpreadsheetApp.flush();
    invalidateList_();
    const result = {spreadsheetUrl: spreadsheet.getUrl(), spreadsheetId: spreadsheet.getId(), sheetName: sheet.getName()};
    console.log(JSON.stringify(result));
    return result;
  } finally { lock.releaseLock(); }
}

/** GET is read-only. Optional JSONP callback must be a single identifier. */
function doGet(event) {
  const query = event && event.parameter ? event.parameter : {};
  const callback = query.callback;
  if (callback !== undefined && (typeof callback !== 'string' || callback.length > 80 || !/^[A-Za-z_$][\w$]*$/.test(callback))) {
    return output_({ok: false, error: 'invalid_callback', message: '回呼格式不正確。'});
  }
  let lock;
  let acquired = false;
  try {
    const action = query.action || 'list';
    if (action !== 'list' && action !== 'status') throw registrationError_('invalid_action', '不支援的讀取方式。');
    if (action === 'status') {
      if (!validId_(query.id) || (query.requestId !== undefined && !validId_(query.requestId))) {
        throw registrationError_('invalid_id', '報名識別碼格式不正確。');
      }
      const id = query.id.toLowerCase();
      // A deletion request receipt is isolated from public record IDs and bound to its target.
      if (query.requestId) {
        const request = cacheGet_('request:' + query.requestId.toLowerCase());
        if (request && request.targetId === id && request.receipt) return output_(request.receipt, callback);
      }
      // A deletion poll without its own receipt must read the Sheet, never a stale create receipt.
      const receipt = query.requestId ? null : cacheGet_('status:' + id);
      if (receipt) return output_(receipt, callback);
      const registration = readRecords_(registrationSheet_()).find(function (record) { return record.registration.id === id; });
      if (registration) return output_({ok: true, found: true, registration: registration.registration}, callback);
      const rejection = cachedRejection_(id);
      return output_(rejection ? {ok: true, found: false, rejected: true, error: rejection.error, message: rejection.message} :
        {ok: true, found: false}, callback);
    }
    let list = cacheGet_('list');
    if (list) return output_(list, callback);
    // Serialize cold-cache reads with writes so an old read cannot refill the cache after a delete.
    lock = LockService.getScriptLock();
    acquired = lock.tryLock(REGISTRATION_CONFIG.lockMilliseconds);
    if (!acquired) throw registrationError_('busy', '目前報名人數較多，請稍後重試。');
    list = cacheGet_('list');
    if (!list) {
      const registrations = readRecords_(registrationSheet_()).map(function (record) { return record.registration; });
      registrations.sort(function (a, b) { return b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id); });
      list = {ok: true, registrations: registrations, total: registrations.length,
        capacity: REGISTRATION_CONFIG.maxRows, serverTime: new Date().toISOString()};
      cachePut_('list', list, REGISTRATION_CONFIG.listCacheSeconds);
    }
    return output_(list, callback);
  } catch (error) { return output_(publicError_(error), callback); }
  finally { if (lock && acquired) lock.releaseLock(); }
}

/** POST text/plain JSON. A no-cors client confirms the committed result via GET status. */
function doPost(event) {
  let lock;
  let acquired = false;
  let input;
  let submittedId = '';
  let requestId = '';
  let action = 'register';
  try {
    const contents = event && event.postData && event.postData.contents;
    if (typeof contents !== 'string' || !contents || contents.length > REGISTRATION_CONFIG.maxBodyCharacters) {
      throw registrationError_('invalid_request', '報名資料格式不正確。');
    }
    try { input = JSON.parse(contents); }
    catch (error) { throw registrationError_('invalid_request', '報名資料格式不正確。'); }
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw registrationError_('invalid_request', '報名資料格式不正確。');
    if (validId_(input.id)) submittedId = input.id.toLowerCase();
    action = input.action === undefined ? 'register' : input.action;
    if (action !== 'register' && action !== 'delete') throw registrationError_('invalid_action', '不支援的操作。');
    if (action === 'delete') {
      if (validId_(input.requestId)) requestId = input.requestId.toLowerCase();
      if (!submittedId || !requestId) throw registrationError_('invalid_id', '報名識別碼格式不正確。');
    }
    const registration = action === 'register' ? validateRegistration(input) : null;
    const deleteHash = deletionHash_(input.deleteToken, action === 'delete');
    if (action === 'register') clearRejection_(registration.id);
    lock = LockService.getScriptLock();
    acquired = lock.tryLock(REGISTRATION_CONFIG.lockMilliseconds);
    if (!acquired) throw registrationError_('busy', '目前報名人數較多，請稍後重試。');
    const sheet = registrationSheet_();
    const records = readRecords_(sheet);
    const previous = records.find(function (record) { return record.registration.id === submittedId; });
    if (action === 'delete') {
      if (previous && (!previous.deleteHash || !sameHash_(previous.deleteHash, deleteHash))) {
        throw registrationError_('delete_forbidden', '無法取消這筆報名，請使用原報名裝置或聯絡主辦人。');
      }
      if (previous) {
        sheet.deleteRow(previous.rowNumber);
        SpreadsheetApp.flush();
      }
      invalidateList_();
      clearRejection_(submittedId);
      cacheRemove_('status:' + submittedId);
      const deleted = {ok: true, found: false, deleted: true};
      cachePut_('status:' + submittedId, deleted, 30);
      cachePut_('request:' + requestId, {targetId: submittedId, receipt: deleted}, REGISTRATION_CONFIG.receiptSeconds);
      return output_(deleted);
    }
    if (previous) {
      const saved = previous.registration;
      if (saved.name !== registration.name || saved.people !== registration.people || saved.date !== registration.date ||
          saved.memo !== registration.memo || saved.participation !== registration.participation || !sameHash_(previous.deleteHash, deleteHash)) {
        throw registrationError_('id_conflict', '報名識別碼已被使用，請重新整理後再試。');
      }
      const result = {ok: true, found: true, registration: saved};
      cachePut_('status:' + submittedId, result, 30);
      return output_({ok: true, duplicate: true, registration: saved});
    }
    const nextRow = sheet.getLastRow() + 1;
    if (nextRow > REGISTRATION_CONFIG.maxRows + 1) throw registrationError_('capacity_reached', '名單已達容量，請聯絡主辦人。');
    const allocatedRows = sheet.getMaxRows();
    if (nextRow > allocatedRows) {
      const targetRows = Math.min(REGISTRATION_CONFIG.maxRows + 1, Math.max(nextRow, allocatedRows + 500));
      sheet.insertRowsAfter(allocatedRows, targetRows - allocatedRows);
    }
    registration.createdAt = new Date().toISOString();
    const range = sheet.getRange(nextRow, 1, 1, REGISTRATION_CONFIG.headers.length);
    range.setNumberFormat('@');
    // Prefix readable values as literal text; JSON backups preserve leading apostrophes exactly.
    range.setValues([[registration.id, "'" + registration.name, registration.people, registration.date,
      registration.createdAt, JSON.stringify(registration.name), "'" + registration.memo, JSON.stringify(registration.memo), deleteHash, registration.participation]]);
    sheet.getRange(nextRow, 3).setNumberFormat('0');
    SpreadsheetApp.flush();
    invalidateList_();
    cachePut_('status:' + submittedId, {ok: true, found: true, registration: registration}, 30);
    return output_({ok: true, duplicate: false, registration: registration});
  } catch (error) {
    const failure = publicError_(error);
    const deterministic = ['invalid_request', 'invalid_name', 'invalid_people', 'invalid_date', 'invalid_memo', 'invalid_participation',
      'invalid_token', 'id_conflict', 'delete_forbidden'].indexOf(failure.error) !== -1;
    if (action === 'delete' && submittedId && requestId && deterministic) {
      cachePut_('request:' + requestId, {targetId: submittedId, receipt: {ok: true, rejected: true,
        error: failure.error, message: failure.message}}, REGISTRATION_CONFIG.receiptSeconds);
    } else if (action === 'register' && submittedId && deterministic) cacheRejection_(submittedId, failure);
    return output_(failure);
  } finally { if (lock && acquired) lock.releaseLock(); }
}

/** Public fields only. Reading old rows does not require a deletion token. */
function validateRegistration(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw registrationError_('invalid_request', '報名資料格式不正確。');
  if (input.website !== undefined && (typeof input.website !== 'string' || input.website.trim() !== '')) {
    throw registrationError_('invalid_request', '報名資料格式不正確。');
  }
  if (!validId_(input.id)) throw registrationError_('invalid_id', '報名識別碼格式不正確。');
  if (typeof input.name !== 'string') throw registrationError_('invalid_name', '請填寫姓名。');
  const name = input.name.trim();
  if (!name || Array.from(name).length > REGISTRATION_CONFIG.maxNameCharacters || /[\u0000-\u001f\u007f]/.test(name)) {
    throw registrationError_('invalid_name', '姓名請填寫 1–40 個字，且不可換行。');
  }
  const participation = input.participation === undefined ? 'joining' : input.participation;
  if (participation !== 'joining' && participation !== 'not_joining') {
    throw registrationError_('invalid_participation', '請選擇參加或不參加。');
  }
  const date = input.date === undefined && participation === 'joining' ? '' : input.date;
  const people = typeof input.people === 'number' ? input.people :
    (typeof input.people === 'string' && /^\d{1,2}$/.test(input.people) ? Number(input.people) : NaN);
  if (participation === 'not_joining') {
    if (people !== 0) throw registrationError_('invalid_people', '不參加時人數請填寫 0。');
    if (date !== '') throw registrationError_('invalid_date', '不參加時不需填寫希望日期。');
  } else {
    if (!Number.isInteger(people) || people < 1 || people > 99) throw registrationError_('invalid_people', '人數請填寫 1–99 的整數。');
    if (date !== '' && !validDate_(date)) throw registrationError_('invalid_date', '請選擇有效的希望日期，或留空。');
  }
  const memo = input.memo === undefined ? '' : input.memo;
  if (typeof memo !== 'string' || Array.from(memo).length > REGISTRATION_CONFIG.maxMemoCharacters || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(memo)) {
    throw registrationError_('invalid_memo', '備註最多 200 個字。');
  }
  return {id: input.id.toLowerCase(), name: name, people: people, date: date, memo: memo, participation: participation};
}

function validId_(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function validDate_(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parts = value.split('-').map(Number);
  if (parts[0] < 1900 || parts[0] > 2100) return false;
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return date.getUTCFullYear() === parts[0] && date.getUTCMonth() === parts[1] - 1 && date.getUTCDate() === parts[2];
}
function deletionHash_(token, required) {
  if (token === undefined && !required) return ''; // Old clients remain able to register.
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/i.test(token)) throw registrationError_('invalid_token', '取消報名憑證格式不正確。');
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token.toLowerCase(), Utilities.Charset.UTF_8)
    .map(function (byte) { return ('0' + ((byte + 256) % 256).toString(16)).slice(-2); }).join('');
}
function sameHash_(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}
function registrationSheet_() {
  const id = PropertiesService.getScriptProperties().getProperty(REGISTRATION_CONFIG.property);
  if (!id) throw registrationError_('not_configured', '報名服務尚未完成設定，請聯絡主辦人。');
  const sheet = SpreadsheetApp.openById(id).getSheetByName(REGISTRATION_CONFIG.sheetName);
  if (!sheet) throw registrationError_('not_configured', '報名服務尚未完成設定，請聯絡主辦人。');
  assertSchema_(sheet);
  return sheet;
}
function assertSchema_(sheet) {
  const actual = sheet.getRange(1, 1, 1, REGISTRATION_CONFIG.headers.length).getDisplayValues()[0];
  if (!REGISTRATION_CONFIG.headers.every(function (header, index) { return actual[index] === header; })) {
    throw registrationError_('schema_error', '報名名單格式需要主辦人執行 setup 更新。');
  }
  if (sheet.getLastRow() > REGISTRATION_CONFIG.maxRows + 1) throw registrationError_('capacity_reached', '名單已達容量，請聯絡主辦人。');
}
function readRecords_(sheet) {
  const count = Math.max(0, sheet.getLastRow() - 1);
  if (!count) return [];
  const rows = sheet.getRange(2, 1, count, REGISTRATION_CONFIG.headers.length).getValues();
  const seen = Object.create(null);
  return rows.reduce(function (records, row, index) {
    try {
      const name = JSON.parse(String(row[5]));
      const memo = row[7] === '' || row[7] === undefined ? '' : JSON.parse(String(row[7]));
      const entry = validateRegistration({id: String(row[0]), name: name, people: row[2], date: String(row[3]), memo: memo,
        participation: row[9] === '' || row[9] === undefined ? 'joining' : row[9]});
      const createdAt = String(row[4]);
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(createdAt) || !Number.isFinite(Date.parse(createdAt)) || seen[entry.id]) return records;
      entry.createdAt = createdAt;
      seen[entry.id] = true;
      records.push({registration: entry, rowNumber: index + 2, deleteHash: /^[0-9a-f]{64}$/.test(String(row[8])) ? String(row[8]) : ''});
    } catch (ignored) { /* Ignore incomplete or manually corrupted rows; never serve metadata. */ }
    return records;
  }, []);
}

/** CacheService is optional; eviction or failures must never affect committed writes. */
function cachePut_(key, value, seconds) {
  try {
    const text = JSON.stringify(value);
    // Apps Script cache values are capped at 100KB; larger lists fall back to a sheet read.
    if (text.length * 3 > 95000) return;
    CacheService.getScriptCache().put('registration:' + key, text, seconds);
  } catch (ignored) {}
}
function cacheGet_(key) {
  try {
    const text = CacheService.getScriptCache().get('registration:' + key);
    return text ? JSON.parse(text) : null;
  } catch (ignored) { return null; }
}
function cacheRemove_(key) {
  try { CacheService.getScriptCache().remove('registration:' + key); } catch (ignored) {}
}
function invalidateList_() { cacheRemove_('list'); }
function cacheRejection_(id, failure) { cachePut_('rejected:' + id, {error: failure.error, message: failure.message}, 600); }
function clearRejection_(id) { cacheRemove_('rejected:' + id); }
function cachedRejection_(id) { return cacheGet_('rejected:' + id); }
function registrationError_(code, message) {
  const error = new Error(message); error.registrationCode = code; return error;
}
function publicError_(error) {
  if (error && error.registrationCode) return {ok: false, error: error.registrationCode, message: error.message};
  return {ok: false, error: 'service_error', message: '報名服務暫時無法使用，請稍後重試。'};
}
function output_(payload, callback) {
  const json = JSON.stringify(payload).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return callback ? ContentService.createTextOutput('/**/' + callback + '(' + json + ');').setMimeType(ContentService.MimeType.JAVASCRIPT) :
    ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}
