'use strict';
// KRW <-> TWD quick converter. The rate is editable and kept on this device.
(() => {
  const root = document.getElementById('won');
  if (!root) return;
  const DEFAULT_RATE = 40; // 1 TWD ≈ 40 KRW, market mid-rate on 2026-12-12
  const KEY = 'bunny-seoul-krw-rate';
  const krw = root.querySelector('#won-krw');
  const twd = root.querySelector('#won-twd');
  const rateInput = root.querySelector('#won-rate');
  const note = root.querySelector('#won-rate-note');
  const table = root.querySelector('#won-table');
  const fmt = n => Math.round(n).toLocaleString('zh-TW');
  const num = el => Number(String(el.value).replace(/[^\d.]/g, ''));
  let rate = Number(localStorage.getItem(KEY)) || DEFAULT_RATE;

  function showRate() {
    rateInput.value = rate;
    note.textContent = rate === DEFAULT_RATE
      ? '預設為 2026/12 中旬市場中價，實際換匯或刷卡會再差一點。'
      : '使用你自訂的匯率（只存在這支手機）。';
    table.querySelectorAll('[data-krw]').forEach(cell => {
      cell.textContent = 'NT$ ' + fmt(Number(cell.dataset.krw) / rate);
    });
  }
  function fromKrw() {
    const v = num(krw);
    twd.value = krw.value === '' ? '' : fmt(v / rate);
  }
  function fromTwd() {
    const v = num(twd);
    krw.value = twd.value === '' ? '' : fmt(v * rate);
  }
  // Format with thousands separators as the user types, keeping the caret at the end.
  function tidy(el) {
    if (el.value === '') return;
    el.value = fmt(num(el));
  }
  krw.addEventListener('input', () => { tidy(krw); fromKrw(); });
  twd.addEventListener('input', () => { tidy(twd); fromTwd(); });
  rateInput.addEventListener('input', () => {
    const v = Number(rateInput.value);
    if (!(v > 0)) return;
    rate = v;
    localStorage.setItem(KEY, String(v));
    note.textContent = '使用你自訂的匯率（只存在這支手機）。';
    table.querySelectorAll('[data-krw]').forEach(cell => {
      cell.textContent = 'NT$ ' + fmt(Number(cell.dataset.krw) / rate);
    });
    fromKrw();
  });
  root.querySelector('#won-reset').addEventListener('click', () => {
    rate = DEFAULT_RATE;
    localStorage.removeItem(KEY);
    showRate();
    fromKrw();
  });
  root.querySelectorAll('[data-add]').forEach(btn => btn.addEventListener('click', () => {
    krw.value = fmt(num(krw) + Number(btn.dataset.add));
    fromKrw();
  }));
  root.querySelector('#won-clear').addEventListener('click', () => {
    krw.value = ''; twd.value = ''; krw.focus();
  });
  showRate();
})();
