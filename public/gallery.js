(() => {
  'use strict';
  const slides = [...document.querySelectorAll('.gallery-slide')];
  const buttons = [...document.querySelectorAll('.gallery-dot')];
  const previous = document.querySelector('.gallery-arrow.prev');
  const next = document.querySelector('.gallery-arrow.next');
  const region = document.querySelector('.gallery-slider');
  if (!slides.length) return;
  let current = 0;
  function show(index, announce = false) {
    current = (index + slides.length) % slides.length;
    slides.forEach((slide, i) => { slide.classList.toggle('active', i === current); slide.hidden = i !== current; slide.setAttribute('aria-hidden', String(i !== current)); });
    buttons.forEach((button, i) => { button.classList.toggle('active', i === current); button.setAttribute('aria-pressed', String(i === current)); });
    const counter = document.getElementById('galleryCount'); if (counter) counter.textContent = `${current + 1} / ${slides.length}`;
    const status = document.getElementById('galleryStatus'); if (announce && status) status.textContent = `Image ${current + 1} of ${slides.length}: ${slides[current].querySelector('img')?.alt || ''}`;
  }
  previous?.addEventListener('click', () => show(current - 1, true));
  next?.addEventListener('click', () => show(current + 1, true));
  buttons.forEach((button, i) => button.addEventListener('click', () => show(i, true)));
  region?.addEventListener('keydown', event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); show(current + (event.key === 'ArrowLeft' ? -1 : 1), true); } });
  show(0);
})();
