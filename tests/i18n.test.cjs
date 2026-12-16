const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'i18n.js'), 'utf8');
const translateSource = source.slice(source.indexOf('  function translate(source)'), source.indexOf('  function updateText('));
function translator(language) {
  const catalog = language === 'zh-Hant' ? {} : JSON.parse(fs.readFileSync(path.join(root, 'locales', language + '.json'), 'utf8'));
  const context = { language, catalog, dayNames: { en: ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'], ko: ['일','월','화','수','목','금','토'] } };
  vm.createContext(context); vm.runInContext(translateSource, context);
  return context.translate;
}
test('both languages cover all main navigation and critical flight, emergency and entry text', () => {
  const labels = ['六日行程','機場交通','地鐵路線','美食清單','首爾景點','住宿資訊','出發準備','韓國 App','韓幣換算','退稅 SOP','緊急救援','行程許願池','集合地點'];
  for (const lang of ['en','ko']) {
    const t = translator(lang);
    for (const label of labels) assert.doesNotMatch(t(label), /[\u3400-\u9fff]/u, `${lang}: ${label}`);
    assert.match(t('BR155 · 20:20 起飛'), /BR155.*20:20/);
    assert.match(t('撥打韓國消防與救護車 119'), /119/);
    assert.match(t('護照正本：到期日至少為 2027/10/2 或之後。'), /2027|October/);
  }
});
test('generated dates, progress, route counts and titles translate', () => {
  for (const lang of ['en','ko']) {
    const t = translator(lang);
    for (const input of ['2027 年 4 月','107 天','6 個停靠點','DAY 06 每日路線地圖','已準備 3 / 42 項；按個人需求勾選，選配項目可略過。','4/7（三）']) {
      assert.doesNotMatch(t(input), /[\u3400-\u9fff]/u, `${lang}: ${input}`);
    }
    assert.match(t('已準備 3 / 42 項；按個人需求勾選，選配項目可略過。'), /3/);
    assert.equal(t('BR156'), 'BR156');
    assert.equal(t('+82 10 9080 2761'), '+82 10 9080 2761');
  }
});
test('Chinese is lossless, including whitespace, and locale files share keys', () => {
  const t = translator('zh-Hant'); assert.equal(t('  六日行程\n'), '  六日行程\n');
  const en = JSON.parse(fs.readFileSync(path.join(root, 'locales/en.json'))), ko = JSON.parse(fs.readFileSync(path.join(root, 'locales/ko.json')));
  assert.deepEqual(Object.keys(en).sort(), Object.keys(ko).sort());
});
