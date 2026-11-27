(() => {
  'use strict';
  const menu = document.getElementById('menuBtn');
  const nav = document.getElementById('navLinks');
  function closeMenu(returnFocus = false) {
    if (!nav || !menu) return;
    nav.classList.remove('open'); menu.setAttribute('aria-expanded', 'false');
    if (returnFocus) menu.focus();
  }
  if (menu && nav) {
    menu.addEventListener('click', () => { const opened = nav.classList.toggle('open'); menu.setAttribute('aria-expanded', String(opened)); });
    nav.addEventListener('click', event => { if (event.target.closest('a')) closeMenu(); });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && nav.classList.contains('open')) closeMenu(true); });
    document.addEventListener('click', event => { if (nav.classList.contains('open') && !nav.contains(event.target) && !menu.contains(event.target)) closeMenu(); });
  }
  if (document.getElementById('days')) {
    const eventStart = Date.parse('2026-12-12T09:00:00+13:00');
    const tick = () => {
      const remaining = Math.max(0, eventStart - Date.now());
      const units = {days: Math.floor(remaining / 86400000), hours: Math.floor(remaining % 86400000 / 3600000), minutes: Math.floor(remaining % 3600000 / 60000), seconds: Math.floor(remaining % 60000 / 1000)};
      Object.entries(units).forEach(([id, count]) => { const output = document.getElementById(id); if (output) output.textContent = String(count).padStart(2, '0'); });
      if (!remaining && document.getElementById('countLabel')) document.getElementById('countLabel').textContent = 'Event started';
      return remaining;
    };
    if (tick()) { const timer = setInterval(() => { if (!tick()) clearInterval(timer); }, 1000); }
  }
  // Only public pages register the offline worker. Admin records and payment
  // proofs are excluded from its cache by an exact allowlist in sw.js.
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      const state = document.getElementById('offlineStatus');
      if (state) state.textContent = 'Offline page access is unavailable in this browser. Keep this page open when saving an entry offline.';
    });
  }
})();
