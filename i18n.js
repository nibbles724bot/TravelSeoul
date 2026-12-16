'use strict';
(() => {
  const supported = ['zh-Hant', 'ko', 'en'];
  const storageKey = 'bunny-days-language';
  const textRecords = new WeakMap();
  const attributeRecords = new WeakMap();
  const skipSelector = 'script,style,code,pre,textarea,[translate="no"],.language-switcher,.leaflet-tile-pane,.leaflet-control-attribution';
  const attributes = ['aria-label', 'title', 'alt', 'placeholder', 'content'];
  let language = 'zh-Hant', catalog = {}, generation = 0, observer, scheduled = false;
  const cache = new Map();
  const names = { 'zh-Hant': '繁體中文', ko: '한국어', en: 'English' };
  const dayNames = { en: ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'], ko: ['일','월','화','수','목','금','토'] };
  function translate(source) {
    if (language === 'zh-Hant') return source;
    const trimmed = source.trim();
    let result = catalog[trimmed];
    if (!result && !/[\u3400-\u9fff]/.test(trimmed)) return source;
    if (!result) {
      result = trimmed;
      const yearMonth = /^(\d{4}) 年 (\d{1,2}) 月$/.exec(trimmed);
      if (yearMonth) return language === 'ko' ? `${yearMonth[1]}년 ${yearMonth[2]}월` : `${['January','February','March','April','May','June','July','August','September','October','November','December'][Number(yearMonth[2])-1]} ${yearMonth[1]}`;
      const progress = /^已準備 (\d+) \/ (\d+) 項；按個人需求勾選，選配項目可略過。$/.exec(trimmed);
      if (progress) return language === 'ko' ? `${progress[2]}개 중 ${progress[1]}개 준비 완료. 필요에 따라 체크하고 선택 항목은 건너뛰어도 됩니다.` : `${progress[1]} of ${progress[2]} ready. Check what you need; optional items may be skipped.`;

      // Longest phrases first also handles generated route labels and counts.
      for (const [from, to] of catalog.fragments || []) result = result.split(from).join(to);
      result = result.replace(/（([日一二三四五六])）/g, (_, day) => language === 'ko' ? `(${dayNames.ko['日一二三四五六'.indexOf(day)]})` : `(${dayNames.en['日一二三四五六'.indexOf(day)]})`);
      result = result.replace(/(\d+)\s*天/g, '$1 ' + (language === 'ko' ? '일' : 'days'));
      result = result.replace(/(\d+)\s*個停靠點/g, '$1 ' + (language === 'ko' ? '개 방문지' : 'stops'));
    }
    return source.replace(trimmed, result);
  }
  function updateText(node) {
    if (!node.parentElement || node.parentElement.closest(skipSelector)) return;
    const old = textRecords.get(node);
    const source = old && node.nodeValue === old.output ? old.source : node.nodeValue;
    const output = translate(source);
    textRecords.set(node, { source, output });
    if (node.nodeValue !== output) node.nodeValue = output;
  }
  function apply() {
    scheduled = false;
    observer?.disconnect();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) updateText(node);
    document.querySelectorAll(attributes.map(a => `[${a}]`).join(',')).forEach(element => {
      if (element.closest(skipSelector)) return;
      const records = attributeRecords.get(element) || {};
      for (const attr of attributes) {
        const current = element.getAttribute(attr);
        if (current === null) continue;
        const old = records[attr];
        const source = old && current === old.output ? old.source : current;
        const output = translate(source);
        records[attr] = { source, output };
        if (current !== output) element.setAttribute(attr, output);
      }
      attributeRecords.set(element, records);
    });
    // The title is also updated by page navigation.
    const old = textRecords.get(document);
    const source = old && document.title === old.output ? old.source : document.title;
    const output = translate(source);
    textRecords.set(document, { source, output }); document.title = output;
    document.documentElement.lang = language;
    observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: [...attributes, 'hidden'] });
  }
  function schedule() {
    if (!scheduled) { scheduled = true; requestAnimationFrame(apply); }
  }
  async function selectLanguage(next) {
    if (!supported.includes(next)) return;
    const request = ++generation;
    const select = document.getElementById('site-language');
    const status = document.getElementById('language-status');
    select.disabled = true;
    try {
      let data = {};
      if (next !== 'zh-Hant') {
        if (!cache.has(next)) {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 10000);
          try {
            const response = await fetch(`locales/${next}.json?v=2`, { credentials: 'same-origin', signal: controller.signal });
            if (!response.ok) throw new Error('locale');
            cache.set(next, await response.json());
          } finally { clearTimeout(timeout); }
        }
        data = cache.get(next);
      }
      if (request !== generation) return;
      catalog = data; language = next;
      try { localStorage.setItem(storageKey, next); } catch (_) {}
      select.value = next; status.textContent = '';
      apply();
      document.dispatchEvent(new CustomEvent('languagechange', { detail: { language } }));
    } catch (_) {
      select.value = language;
      status.textContent = language === 'ko' ? '언어를 불러오지 못했습니다. 다시 선택해 주세요.' : language === 'en' ? 'Could not load the language. Please try again.' : '語言載入失敗，請重新選擇。';
    } finally { if (request === generation) select.disabled = false; }
  }
  function init() {
    const header = document.querySelector('body > header');
    if (!header) return;
    const control = document.createElement('div'); control.className = 'language-switcher'; control.translate = false;
    const label = document.createElement('label'); label.htmlFor = 'site-language'; label.textContent = '語言 / Language';
    const select = document.createElement('select'); select.id = 'site-language';
    for (const value of supported) { const option = document.createElement('option'); option.value = value; option.textContent = names[value]; select.append(option); }
    const status = document.createElement('span'); status.id = 'language-status'; status.setAttribute('role','status');
    control.append(label, select, status); header.append(control);
    select.addEventListener('change', () => selectLanguage(select.value));
    observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: [...attributes, 'hidden'] });
    document.addEventListener('pageviewchange', schedule);
    let saved; try { saved = localStorage.getItem(storageKey); } catch (_) {}
    selectLanguage(supported.includes(saved) ? saved : 'zh-Hant');
    window.addEventListener('storage', event => { if (event.key === storageKey) selectLanguage(supported.includes(event.newValue) ? event.newValue : 'zh-Hant'); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
