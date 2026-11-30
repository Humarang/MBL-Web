/* MBL redesign: visual motion and poster preview only; never handles registrations. */
(() => {
  'use strict';
  const sparks = document.getElementById('heroSparks');
  if (sparks) {
    for (let i = 0; i < 22; i++) {
      const dot = document.createElement('i');
      dot.style.left = `${(i * 37) % 99}%`;
      dot.style.top = `${(i * 29) % 97}%`;
      dot.style.animationDelay = `${-(i * 0.67)}s`;
      sparks.append(dot);
    }
  }
  const control = document.getElementById('motionToggle');
  if (control) {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const setMotion = paused => {
      document.body.classList.toggle('hero-motion-paused', paused);
      document.body.classList.toggle('hero-motion-enabled', !paused);
      control.textContent = paused ? 'Play motion' : 'Pause motion';
      control.setAttribute('aria-pressed', String(paused));
    };
    control.hidden = false;
    setMotion(preference.matches);
    control.addEventListener('click', () => setMotion(!document.body.classList.contains('hero-motion-paused')));
    preference.addEventListener('change', event => setMotion(event.matches));
  }
  const poster = document.getElementById('posterDialog');
  const open = document.getElementById('open-poster');
  const close = document.getElementById('close-poster');
  if (poster && open && close && typeof poster.showModal === 'function') {
    open.addEventListener('click', event => { event.preventDefault(); poster.showModal(); });
    close.addEventListener('click', () => poster.close());
    poster.addEventListener('click', event => {
      if (event.target !== poster) return;
      const b = poster.getBoundingClientRect();
      if (event.clientX < b.left || event.clientX > b.right || event.clientY < b.top || event.clientY > b.bottom) poster.close();
    });
  }
})();
