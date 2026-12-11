(() => {
  let genericSlides = [];
  let current = 0;
  let genericManagedByDeck = false;
  let genericObserver = null;
  let boundRevealApi = null;
  const manualSelector = new URLSearchParams(location.search).get('classroom-slide-selector')?.trim() || '';
  const pausedAnimations = new WeakMap();
  let viewportFrame = 0;
  let observedViewportElement = null;
  const viewportResizeObserver = new ResizeObserver(() => scheduleSlideViewport());

  const send = (count, index, framework) => {
    parent.postMessage({ type: 'classroom:deck-state', count, index, framework }, '*');
  };

  const revealApi = () => window.Reveal && typeof window.Reveal.getSlides === 'function'
    ? window.Reveal
    : null;

  const getRevealIndex = (api) => {
    const indices = api.getIndices ? api.getIndices() : {};
    return Number(indices.h || 0);
  };

  const currentSlideElement = () => {
    const api = manualSelector ? null : revealApi();
    if (api) return api.getCurrentSlide?.() ?? api.getSlides?.()[getRevealIndex(api)] ?? null;
    if (!genericSlides.length) return null;
    return genericSlides[genericManagedByDeck ? getDeckManagedIndex() : current] ?? null;
  };

  const sendSlideViewport = () => {
    const slide = currentSlideElement();
    const api = manualSelector ? null : revealApi();
    const deckIndex = api ? getRevealIndex(api) : genericManagedByDeck ? getDeckManagedIndex() : current;
    const root = document.documentElement;
    const body = document.body;
    const target = slide || root;
    if (target !== observedViewportElement) {
      viewportResizeObserver.disconnect();
      observedViewportElement = target;
      viewportResizeObserver.observe(target);
    }
    const rect = slide?.getBoundingClientRect();
    const width = Math.max(1, slide ? slide.clientWidth : window.innerWidth);
    const height = Math.max(1, slide ? slide.clientHeight : window.innerHeight);
    const contentWidth = slide
      ? Math.max(width, slide.scrollWidth)
      : Math.max(width, root.scrollWidth, body?.scrollWidth || 0);
    const contentHeight = slide
      ? Math.max(height, slide.scrollHeight)
      : Math.max(height, root.scrollHeight, body?.scrollHeight || 0);
    const scaleX = rect ? rect.width / width : 1;
    const scaleY = rect ? rect.height / height : 1;
    parent.postMessage({
      type: 'classroom:slide-viewport',
      entryPath: location.pathname,
      deckIndex: Number.isInteger(deckIndex) && deckIndex >= 0 ? deckIndex : 0,
      left: rect ? rect.left + slide.clientLeft * scaleX : 0,
      top: rect ? rect.top + slide.clientTop * scaleY : 0,
      width,
      height,
      scaleX,
      scaleY,
      scrollLeft: slide ? slide.scrollLeft : window.scrollX,
      scrollTop: slide ? slide.scrollTop : window.scrollY,
      contentWidth,
      contentHeight,
    }, '*');
  };

  const scheduleSlideViewport = () => {
    if (viewportFrame) return;
    viewportFrame = requestAnimationFrame(() => {
      viewportFrame = 0;
      sendSlideViewport();
    });
  };

  const pauseSlideWork = (slide) => {
    if (!slide) return;
    const paused = pausedAnimations.get(slide) ?? new Map();
    for (const animation of slide.getAnimations?.({ subtree: true }) ?? []) {
      if (!paused.has(animation) && (animation.playState === 'running' || animation.playState === 'pending')) {
        paused.set(animation, true);
        animation.pause();
      }
    }
    pausedAnimations.set(slide, paused);
    const media = [slide, ...slide.querySelectorAll('video, audio')];
    for (const item of media) {
      if (item instanceof HTMLMediaElement && !item.paused) item.pause();
    }
  };

  const resumeSlideWork = (slide) => {
    if (!slide) return;
    const paused = pausedAnimations.get(slide);
    if (!paused) return;
    for (const animation of paused.keys()) {
      if (animation.playState === 'paused') {
        try { animation.play(); } catch { /* An animation can be detached during a slide change. */ }
      }
    }
    paused.clear();
    pausedAnimations.delete(slide);
  };

  const refreshSlideWork = () => {
    const slides = revealApi() && !manualSelector ? revealApi().getSlides() : genericSlides;
    if (!slides.length) return;
    const active = currentSlideElement();
    for (const slide of slides) {
      if (document.visibilityState === 'visible' && slide === active) resumeSlideWork(slide);
      else pauseSlideWork(slide);
    }
  };

  const update = () => {
    const api = manualSelector ? null : revealApi();
    if (api) {
      const slides = api.getSlides();
      send(slides.length, getRevealIndex(api), 'reveal');
    } else if (genericSlides.length) {
      const index = genericManagedByDeck ? getDeckManagedIndex() : current;
      current = index;
      send(genericSlides.length, index, manualSelector ? 'manual-selector' : 'marked-sections');
    } else {
      send(1, 0, 'none');
    }
    refreshSlideWork();
    scheduleSlideViewport();
  };

  const bindReveal = () => {
    const api = revealApi();
    if (!api || manualSelector || boundRevealApi === api) return;
    boundRevealApi = api;
    if (api.on) api.on('slidechanged', update);
    else if (api.addEventListener) api.addEventListener('slidechanged', update);
    update();
  };

  const isDeckManagedSlide = (slide) =>
    slide.classList?.contains('active') ||
    slide.classList?.contains('present') ||
    slide.hasAttribute('hidden') ||
    slide.hasAttribute('aria-hidden') ||
    slide.hasAttribute('aria-current');

  const getDeckManagedIndex = () => {
    const active = genericSlides.findIndex((slide) =>
      slide.classList?.contains('active') ||
      slide.classList?.contains('present') ||
      slide.getAttribute('aria-current') === 'true' ||
      slide.getAttribute('aria-hidden') === 'false'
    );
    if (active >= 0) return active;
    const visible = genericSlides.findIndex((slide) => !slide.hidden && slide.getAttribute('aria-hidden') !== 'true');
    return visible >= 0 ? visible : current;
  };

  const stopGenericObserver = () => {
    genericObserver?.disconnect();
    genericObserver = null;
  };

  const clearGenericVisibility = (slides = genericSlides) => {
    slides.forEach((slide) => slide.removeAttribute('data-classroom-slide-hidden'));
    document.getElementById('classroom-generic-slide-visibility')?.remove();
  };

  const detectGeneric = () => {
    try {
      genericSlides = Array.from(document.querySelectorAll(manualSelector || '[data-slide], .slide'));
    } catch {
      genericSlides = [];
    }
    if (genericSlides.length < 2 || (revealApi() && !manualSelector)) {
      clearGenericVisibility();
      genericSlides = [];
      genericManagedByDeck = false;
      stopGenericObserver();
      update();
      return;
    }

    genericManagedByDeck = !manualSelector && genericSlides.some(isDeckManagedSlide);
    if (genericManagedByDeck) {
      clearGenericVisibility();
      stopGenericObserver();
      genericObserver = new MutationObserver(update);
      genericSlides.forEach((slide) => genericObserver.observe(slide, {
        attributes: true,
        attributeFilter: ['class', 'hidden', 'aria-hidden', 'aria-current'],
      }));
      current = getDeckManagedIndex();
    } else {
      stopGenericObserver();
      let style = document.getElementById('classroom-generic-slide-visibility');
      if (!style) {
        style = document.createElement('style');
        style.id = 'classroom-generic-slide-visibility';
        style.textContent = '*[data-classroom-slide-hidden]{display:none!important}';
        document.head.append(style);
      }
      genericSlides.forEach((slide, index) => {
        if (index === current) slide.removeAttribute('data-classroom-slide-hidden');
        else slide.setAttribute('data-classroom-slide-hidden', '');
      });
    }
    update();
  };

  const navigate = (direction) => {
    const api = manualSelector ? null : revealApi();
    if (api) {
      if (direction > 0) api.next?.();
      else api.prev?.();
      return;
    }
    if (!genericSlides.length) return;
    if (genericManagedByDeck) {
      const key = direction > 0 ? 'ArrowRight' : 'ArrowLeft';
      const event = new KeyboardEvent('keydown', { key, bubbles: true });
      Object.defineProperty(event, '__classroomNavigation', { value: true });
      document.dispatchEvent(event);
      return;
    }
    current = Math.min(Math.max(current + direction, 0), genericSlides.length - 1);
    genericSlides.forEach((slide, index) => {
      if (index === current) slide.removeAttribute('data-classroom-slide-hidden');
      else slide.setAttribute('data-classroom-slide-hidden', '');
    });
    update();
  };

  addEventListener('message', (event) => {
    if (event.source !== parent || !event.data || event.data.type !== 'classroom:navigate') return;
    if (event.data.direction === 1 || event.data.direction === -1) navigate(event.data.direction);
  });

  addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target instanceof Element && event.target.closest('input, textarea, select, button, a, [contenteditable="true"], [role="textbox"], video, audio')) return;
    if (event.key === 'ArrowRight' || event.key === 'PageDown') {
      if (event.__classroomNavigation) return;
      parent.postMessage({ type: 'classroom:deck-key', direction: 1 }, '*');
    }
    if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
      if (event.__classroomNavigation) return;
      parent.postMessage({ type: 'classroom:deck-key', direction: -1 }, '*');
    }
    if (event.key.toLowerCase() === 'f') parent.postMessage({ type: 'classroom:fullscreen' }, '*');
    if (event.key === 'Escape') parent.postMessage({ type: 'classroom:exit-fullscreen' }, '*');
  });

  let touchStart = null;
  addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch' || !event.isPrimary || event.target instanceof Element && event.target.closest('input, textarea, select, button, a, video, audio, [contenteditable="true"]')) {
      touchStart = null;
      return;
    }
    touchStart = { x: event.clientX, y: event.clientY, index: genericManagedByDeck ? getDeckManagedIndex() : current };
  }, { passive: true });
  addEventListener('pointerup', (event) => {
    if (event.pointerType !== 'touch' || !touchStart) return;
    const deltaX = event.clientX - touchStart.x;
    const deltaY = event.clientY - touchStart.y;
    const initialIndex = touchStart.index;
    touchStart = null;
    if (Math.abs(deltaX) < 72 || Math.abs(deltaY) > 80 || revealApi()) return;
    if (genericManagedByDeck && getDeckManagedIndex() !== initialIndex) return;
    if (genericSlides.length > 1) navigate(deltaX < 0 ? 1 : -1);
    else parent.postMessage({ type: 'classroom:deck-key', direction: deltaX < 0 ? 1 : -1 }, '*');
  }, { passive: true });

  document.addEventListener('visibilitychange', refreshSlideWork);
  addEventListener('scroll', scheduleSlideViewport, { capture: true, passive: true });
  addEventListener('resize', scheduleSlideViewport, { passive: true });
  visualViewport?.addEventListener('scroll', scheduleSlideViewport, { passive: true });
  visualViewport?.addEventListener('resize', scheduleSlideViewport, { passive: true });

  addEventListener('DOMContentLoaded', () => { detectGeneric(); bindReveal(); }, { once: true });
  addEventListener('load', () => { detectGeneric(); bindReveal(); }, { once: true });
  if (window.Reveal) bindReveal();
})();
