'use strict';
(() => {
  const menuButton = document.querySelector('.mobile-menu-toggle');
  const mainNavigation = document.getElementById('main-navigation');
  if (menuButton && mainNavigation) {
    const header = menuButton.closest(".view-header");
    if (header && window.ResizeObserver) {
      new ResizeObserver(() => {
        document.documentElement.style.setProperty("--header-height", header.offsetHeight + "px");
      }).observe(header);
    }
    const mobile = window.matchMedia('(max-width: 600px)');
    function setMenu(open) {
      menuButton.setAttribute('aria-expanded', String(open));
      menuButton.querySelector('span').textContent = open ? '−' : '＋';
      // The tab bar sits after this script in the page, so look the button up each time.
      const moreButton = document.querySelector('.tab-more');
      if (moreButton) moreButton.setAttribute('aria-expanded', String(open));
      document.documentElement.classList.toggle('menu-open', mobile.matches && open);
      mainNavigation.hidden = mobile.matches && !open;
    }
    const toggleMenu = () => setMenu(menuButton.getAttribute('aria-expanded') !== 'true');
    menuButton.addEventListener('click', toggleMenu);
    mainNavigation.addEventListener('click', event => {
      if (mobile.matches && event.target.closest('a')) setMenu(false);
    });
    // On phones the menu is a bottom sheet: a tap outside it or Escape closes it.
    document.addEventListener('click', event => {
      if (event.target.closest('button.tab-more')) { toggleMenu(); return; }
      if (menuButton.getAttribute('aria-expanded') !== 'true' || !mobile.matches) return;
      if (event.target.closest('#main-navigation, .mobile-menu-toggle, .tab-more')) return;
      setMenu(false);
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && menuButton.getAttribute('aria-expanded') === 'true') setMenu(false);
    });
    mobile.addEventListener('change', () => setMenu(false));
    setMenu(false);
    // rooms.html links its "更多" tab here as #more: show home with the menu sheet open.
    if (location.hash === '#more') {
      history.replaceState(null, '', location.pathname + location.search + '#home');
      if (mobile.matches) setMenu(true);
    }
  }
  const panels = [...document.querySelectorAll('[data-page-view]')];
  if (!panels.length) return;
  const names = new Set(panels.map(panel => panel.dataset.pageView));
  const defaultView = document.body.dataset.defaultView || panels[0].dataset.pageView;
  const originalTitle = document.title;
  function hashName() { try { return decodeURIComponent(location.hash.slice(1)); } catch { return ''; } }
  // A panel with data-page-prefix also owns deeper links, e.g. #day-3 opens the journey view.
  const prefixes = panels.filter(panel => panel.dataset.pagePrefix).map(panel => [panel.dataset.pagePrefix, panel.dataset.pageView]);
  function viewFor(hash) { if (names.has(hash)) return hash; const match = prefixes.find(([prefix]) => hash.startsWith(prefix) && hash.length > prefix.length); return match ? match[1] : ''; }
  function selectedView() { return viewFor(hashName()) || defaultView; }
  function markLinks(view) {
    document.querySelectorAll('nav a').forEach(link => {
      const url = new URL(link.href, location.href);
      const name = url.hash.slice(1);
      if (url.origin === location.origin && url.pathname === location.pathname && names.has(name)) {
        if (name === view) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
      }
    });
  }
  function display(view, focus = false) {
    panels.forEach(panel => panel.hidden = panel.dataset.pageView !== view);
    markLinks(view);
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
    const hash = url.hash.slice(1), view = viewFor(hash);
    if (!view) return;
    event.preventDefault();
    if (location.hash !== '#' + hash) history.pushState(null, '', '#' + hash);
    display(view, true);
  });
  window.addEventListener('popstate', () => display(selectedView()));
  window.addEventListener('hashchange', () => display(selectedView()));
  display(selectedView());
  // The bottom tab bar comes after this script, so mark its current tab once the page has loaded.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => markLinks(selectedView()));
})();
