/**
 * Shared registration backend for registration.html.
 * Deploy as a Web app: execute as owner, access Anyone.
 * The spreadsheet stays private; GET exposes only the public registration schema.
 */
const REGISTRATION_CONFIG = Object.freeze({
  property: 'REGISTRATION_SPREADSHEET_ID',
  sheetName: 'Registrations',
  headers: ['id', 'name', 'people', 'date', 'createdAt', 'nameJson'],
  maxRows: 5000,
  maxBodyCharacters: 4096,
  maxNameCharacters: 40,
  lockMilliseconds: 20000
});

/** Run once from the Apps Script editor. Safe to run again. */
function setup() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(REGISTRATION_CONFIG.lockMilliseconds)) {
    throw new Error('目前忙碌，請稍後再執行 setup。');
  }
  try {
    const properties = PropertiesService.getScriptProperties();
    const existingId = properties.getProperty(REGISTRATION_CONFIG.property);
    let spreadsheet;
    if (existingId) {
      spreadsheet = SpreadsheetApp.openById(existingId);
    } else {
      spreadsheet = SpreadsheetApp.getActiveSpreadsheet() ||
        SpreadsheetApp.create('首爾旅行・共同報名名單');
      properties.setProperty(REGISTRATION_CONFIG.property, spreadsheet.getId());
    }
    let sheet = spreadsheet.getSheetByName(REGISTRATION_CONFIG.sheetName);
    if (!sheet) sheet = spreadsheet.insertSheet(REGISTRATION_CONFIG.sheetName);
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, REGISTRATION_CONFIG.headers.length)
        .setValues([REGISTRATION_CONFIG.headers]);
      sheet.setFrozenRows(1);
      sheet.getRange(1, 1, 1, REGISTRATION_CONFIG.headers.length)
        .setFontWeight('bold').setBackground('#f6d6df');
    }
    assertSchema_(sheet);
    sheet.hideColumns(6); // Exact name backup, encoded as JSON; not returned separately.
    SpreadsheetApp.flush();
    const result = {
      spreadsheetUrl: spreadsheet.getUrl(),
      spreadsheetId: spreadsheet.getId(),
      sheetName: sheet.getName()
    };
    console.log(JSON.stringify(result));
    return result;
  } finally {
    lock.releaseLock();
  }
}

/** GET ?action=list or ?action=status&id=UUID; optional single-name JSONP callback. */
function doGet(event) {
  const query = event && event.parameter ? event.parameter : {};
  const callback = query.callback;
  // Invalid callbacks are never interpolated into JavaScript, even on errors.
  if (callback !== undefined &&
      (typeof callback !== 'string' || callback.length > 80 ||
       !/^[A-Za-z_$][\w$]*$/.test(callback))) {
    return output_({ok: false, error: 'invalid_callback', message: '回呼格式不正確。'});
  }
  try {
    const action = query.action || 'list';
    if (action !== 'list' && action !== 'status') {
      return output_({ok: false, error: 'invalid_action', message: '不支援的讀取方式。'}, callback);
    }
    if (action === 'status' && !validId_(query.id)) {
      return output_({ok: false, error: 'invalid_id', message: '報名識別碼格式不正確。'}, callback);
    }
    const sheet = registrationSheet_();
    const registrations = readRegistrations_(sheet);
    if (action === 'status') {
      const id = String(query.id).toLowerCase();
      const registration = registrations.find(function (entry) { return entry.id === id; });
      if (registration) return output_({ok: true, found: true, registration: registration}, callback);
      const rejection = cachedRejection_(id);
      return output_(rejection ? {
        ok: true, found: false, rejected: true,
        error: rejection.error, message: rejection.message
      } : {ok: true, found: false}, callback);
    }
    registrations.sort(function (a, b) {
      return b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
    });
    return output_({
      ok: true,
      registrations: registrations,
      total: registrations.length,
      capacity: REGISTRATION_CONFIG.maxRows,
      serverTime: new Date().toISOString()
    }, callback);
  } catch (error) {
    return output_(publicError_(error), callback);
  }
}

/** POST text/plain JSON. The frontend confirms writes through action=status. */
function doPost(event) {
  let lock;
  let acquired = false;
  let submittedId = '';
  try {
    const contents = event && event.postData && event.postData.contents;
    if (typeof contents !== 'string' || !contents ||
        contents.length > REGISTRATION_CONFIG.maxBodyCharacters) {
      throw registrationError_('invalid_request', '報名資料格式不正確。');
    }
    let input;
    try { input = JSON.parse(contents); }
    catch (error) { throw registrationError_('invalid_request', '報名資料格式不正確。'); }
    if (input && validId_(input.id)) submittedId = input.id.toLowerCase();
    const registration = validateRegistration(input);
    clearRejection_(registration.id);
    lock = LockService.getScriptLock();
    acquired = lock.tryLock(REGISTRATION_CONFIG.lockMilliseconds);
    if (!acquired) {
      throw registrationError_('busy', '目前報名人數較多，請稍後重試。');
    }
    const sheet = registrationSheet_();
    const registrations = readRegistrations_(sheet);
    const previous = registrations.find(function (entry) { return entry.id === registration.id; });
    if (previous) {
      if (previous.name !== registration.name || previous.people !== registration.people ||
          previous.date !== registration.date) {
        throw registrationError_('id_conflict', '報名識別碼已被使用，請重新整理後再試。');
      }
      return output_({ok: true, duplicate: true, registration: previous});
    }
    // Count physical data rows to bound read cost even if rows were manually altered.
    const nextRow = sheet.getLastRow() + 1;
    if (nextRow > REGISTRATION_CONFIG.maxRows + 1) {
      throw registrationError_('capacity_reached', '名單已達容量，請聯絡主辦人。');
    }
    // A new Google Sheet usually allocates fewer rows than this service's capacity.
    // Expand the physical grid while still holding the write lock, before getRange().
    const allocatedRows = sheet.getMaxRows();
    if (nextRow > allocatedRows) {
      const targetRows = Math.min(REGISTRATION_CONFIG.maxRows + 1,
        Math.max(nextRow, allocatedRows + 500));
      sheet.insertRowsAfter(allocatedRows, targetRows - allocatedRows);
    }
    registration.createdAt = new Date().toISOString();
    const range = sheet.getRange(nextRow, 1, 1, REGISTRATION_CONFIG.headers.length);
    range.setNumberFormat('@');
    // The readable name uses a literal-text prefix; nameJson guarantees exact round trips.
    // JSON strings begin with a quote, so the hidden backup cannot become a formula.
    range.setValues([[
      registration.id,
      "'" + registration.name,
      registration.people,
      registration.date,
      registration.createdAt,
      JSON.stringify(registration.name)
    ]]);
    sheet.getRange(nextRow, 3).setNumberFormat('0');
    SpreadsheetApp.flush(); // Commit while still holding the shared lock.
    return output_({ok: true, duplicate: false, registration: registration});
  } catch (error) {
    const failure = publicError_(error);
    // Only deterministic input rejections are cached; transient failures stay retryable.
    if (submittedId && ['invalid_request', 'invalid_name', 'invalid_people', 'invalid_date',
        'id_conflict'].indexOf(failure.error) !== -1) {
      cacheRejection_(submittedId, failure);
    }
    return output_(failure);
  } finally {
    if (lock && acquired) lock.releaseLock();
  }
}

/** Pure validation, also usable in local tests. No trip-specific date window. */
function validateRegistration(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw registrationError_('invalid_request', '報名資料格式不正確。');
  }
  if (input.website !== undefined &&
      (typeof input.website !== 'string' || input.website.trim() !== '')) {
    throw registrationError_('invalid_request', '報名資料格式不正確。');
  }
  if (!validId_(input.id)) {
    throw registrationError_('invalid_id', '報名識別碼格式不正確。');
  }
  if (typeof input.name !== 'string') {
    throw registrationError_('invalid_name', '請填寫姓名。');
  }
  const name = input.name.trim();
  if (Array.from(name).length < 1 || Array.from(name).length > REGISTRATION_CONFIG.maxNameCharacters ||
      /[\u0000-\u001f\u007f]/.test(name)) {
    throw registrationError_('invalid_name', '姓名請填寫 1–40 個字，且不可換行。');
  }
  const people = typeof input.people === 'number' ? input.people :
    (typeof input.people === 'string' && /^\d{1,2}$/.test(input.people) ? Number(input.people) : NaN);
  if (!Number.isInteger(people) || people < 1 || people > 99) {
    throw registrationError_('invalid_people', '人數請填寫 1–99 的整數。');
  }
  if (!validDate_(input.date)) {
    throw registrationError_('invalid_date', '請選擇有效的希望日期。');
  }
  return {id: input.id.toLowerCase(), name: name, people: people, date: input.date};
}

function validId_(value) {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function validDate_(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parts = value.split('-').map(Number);
  // Reject invalid calendar dates without converting the date through a local timezone.
  if (parts[0] < 1900 || parts[0] > 2100) return false;
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return date.getUTCFullYear() === parts[0] && date.getUTCMonth() === parts[1] - 1 &&
    date.getUTCDate() === parts[2];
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
    throw registrationError_('schema_error', '報名名單格式需要主辦人確認。');
  }
  if (sheet.getLastRow() > REGISTRATION_CONFIG.maxRows + 1) {
    throw registrationError_('capacity_reached', '名單已達容量，請聯絡主辦人。');
  }
}

function readRegistrations_(sheet) {
  const count = Math.max(0, sheet.getLastRow() - 1);
  if (!count) return [];
  const rows = sheet.getRange(2, 1, count, REGISTRATION_CONFIG.headers.length).getValues();
  const seen = Object.create(null);
  return rows.reduce(function (registrations, row) {
    try {
      // Encoded backup avoids both formula execution and loss of a leading apostrophe.
      const name = JSON.parse(String(row[5]));
      const entry = validateRegistration({id: String(row[0]), name: name,
        people: row[2], date: String(row[3]), website: ''});
      const createdAt = String(row[4]);
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(createdAt) ||
          !Number.isFinite(Date.parse(createdAt)) || seen[entry.id]) return registrations;
      entry.createdAt = createdAt;
      seen[entry.id] = true;
      registrations.push(entry);
    } catch (error) {
      // Ignore unrelated, incomplete, or manually corrupted rows; never serve formulas/metadata.
    }
    return registrations;
  }, []);
}

/** Short-lived write rejection receipts; failures never prevent registration itself. */
function cacheRejection_(id, failure) {
  try {
    CacheService.getScriptCache().put('registration-rejected:' + id,
      JSON.stringify({error: failure.error, message: failure.message}), 600);
  } catch (ignored) {}
}

function clearRejection_(id) {
  try { CacheService.getScriptCache().remove('registration-rejected:' + id); }
  catch (ignored) {}
}

function cachedRejection_(id) {
  try {
    const text = CacheService.getScriptCache().get('registration-rejected:' + id);
    if (!text) return null;
    const result = JSON.parse(text);
    return typeof result.error === 'string' && typeof result.message === 'string' ? result : null;
  } catch (ignored) { return null; }
}

function registrationError_(code, message) {
  const error = new Error(message);
  error.registrationCode = code;
  return error;
}

function publicError_(error) {
  if (error && error.registrationCode) {
    return {ok: false, error: error.registrationCode, message: error.message};
  }
  // No sheet IDs, owner information, stack traces or request contents in public errors.
  return {ok: false, error: 'service_error', message: '報名服務暫時無法使用，請稍後重試。'};
}

function output_(payload, callback) {
  const json = JSON.stringify(payload).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  if (callback) {
    return ContentService.createTextOutput('/**/' + callback + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}
