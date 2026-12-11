'use strict';
(() => {
  const menuButton = document.querySelector('.mobile-menu-toggle');
  const mainNavigation = document.getElementById('main-navigation');
  if (menuButton && mainNavigation) {
    const mobile = window.matchMedia('(max-width: 600px)');
    function setMenu(open) {
      menuButton.setAttribute('aria-expanded', String(open));
      menuButton.querySelector('span').textContent = open ? '−' : '＋';
      mainNavigation.hidden = mobile.matches && !open;
    }
    menuButton.addEventListener('click', () => setMenu(menuButton.getAttribute('aria-expanded') !== 'true'));
    mainNavigation.addEventListener('click', event => {
      if (mobile.matches && event.target.closest('a')) setMenu(false);
    });
    mobile.addEventListener('change', () => setMenu(false));
    setMenu(false);
  }
  const panels = [...document.querySelectorAll('[data-page-view]')];
  if (!panels.length) return;
  const names = new Set(panels.map(panel => panel.dataset.pageView));
  const defaultView = document.body.dataset.defaultView || panels[0].dataset.pageView;
  const aliases = defaultView === 'compare' ? Object.fromEntries(['stay','hotel','transport','skypark','lotte','quality','pj-hotel-title','pj-access-title'].map(name => [name, 'compare'])) : defaultView === 'room-plan' ? {'stay': 'room-plan', 'pj-hotel-title': 'hotel', 'pj-access-title': 'transport'} : {};
  const originalTitle = document.title;
  function hashName() { try { return decodeURIComponent(location.hash.slice(1)); } catch { return ''; } }
  function selectedView() { const hash = hashName(); return names.has(hash) ? hash : aliases[hash] || defaultView; }
  function display(view, focus = false) {
    panels.forEach(panel => panel.hidden = panel.dataset.pageView !== view);
    document.querySelectorAll('nav a').forEach(link => {
      const url = new URL(link.href, location.href);
      const name = url.hash.slice(1);
      if (url.origin === location.origin && url.pathname === location.pathname && names.has(name)) {
        if (name === view) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
      }
    });
    const panel = panels.find(item => item.dataset.pageView === view);
    document.title = panel?.dataset.pageLabel ? panel.dataset.pageLabel + '｜bunny days' : originalTitle;
    document.dispatchEvent(new CustomEvent('pageviewchange', {detail: {view}}));
    window.scrollTo(0, 0);
    if (focus) {
      const heading = panel?.querySelector('h1,h2,h3');
      if (heading) { heading.setAttribute('tabindex', '-1'); heading.focus({preventScroll: true}); }
    }
  }
  // Keep old shared lodging links usable after moving the full content to rooms.html.
  if (defaultView === 'home' && ['stay', 'pj-hotel-title', 'pj-access-title'].includes(hashName())) {
    location.replace('rooms.html' + location.hash); return;
  }
  document.addEventListener('click', event => {
    const link = event.target.closest('a');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target === '_blank' || link.hasAttribute('download')) return;
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin || url.pathname !== location.pathname) return;
    const view = url.hash.slice(1);
    if (!names.has(view) && !aliases[view]) return;
    event.preventDefault();
    const chosen = aliases[view] || view;
    if (location.hash !== '#' + chosen) history.pushState(null, '', '#' + chosen);
    display(chosen, true);
  });
  window.addEventListener('popstate', () => display(selectedView()));
  window.addEventListener('hashchange', () => display(selectedView()));
  display(selectedView());
})();
