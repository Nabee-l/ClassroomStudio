(() => {
  const slides = Array.from(document.querySelectorAll('.reveal .slides > section'));
  const listeners = new Set();
  let index = 0;
  const render = () => {
    slides.forEach((slide, slideIndex) => { slide.hidden = slideIndex !== index; });
    listeners.forEach((listener) => listener({ indexh: index, indexv: 0 }));
  };
  window.Reveal = {
    getSlides: () => slides,
    getIndices: () => ({ h: index, v: 0 }),
    on: (name, listener) => { if (name === 'slidechanged') listeners.add(listener); },
    next: () => { index = Math.min(index + 1, slides.length - 1); render(); },
    prev: () => { index = Math.max(index - 1, 0); render(); },
  };
  document.addEventListener('DOMContentLoaded', render, { once: true });
})();
