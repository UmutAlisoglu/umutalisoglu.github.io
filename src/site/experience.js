// Small, progressive enhancements. Navigation and content also work without JS.
const band = document.querySelector('.site-header-band');
const menu = document.querySelector('.site-menu-toggle');
const nav = document.querySelector('#site-navigation');
const mobile = window.matchMedia('(max-width: 680px)');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const shortcutHint = document.querySelector('.tool-switcher-trigger kbd');
if (shortcutHint && /Mac|iPhone|iPad/.test(navigator.platform)) shortcutHint.textContent = '⌘ K';

if (menu && nav) {
  function setMenu(open, restoreFocus = false) {
    menu.setAttribute('aria-expanded', String(open));
    menu.querySelector('span').textContent = open ? 'Close' : 'Menu';
    nav.hidden = mobile.matches && !open;
    if (restoreFocus) menu.focus();
  }
  function syncMenu() {
    menu.hidden = !mobile.matches;
    setMenu(false);
  }
  menu.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') !== 'true'));
  nav.addEventListener('click', event => { if (event.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') setMenu(false, true);
  });
  document.addEventListener('click', event => {
    if (mobile.matches && !band.contains(event.target)) setMenu(false);
  });
  mobile.addEventListener('change', syncMenu);
  window.addEventListener('pageshow', syncMenu);
  syncMenu();
}

if (band) {
  const updateHeader = () => band.classList.toggle('is-scrolled', window.scrollY > 12);
  window.addEventListener('scroll', updateHeader, { passive: true });
  updateHeader();
}
