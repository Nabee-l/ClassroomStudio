import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';

const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const bridgeSource = read('../src-tauri/resources/bridge.js');
const revealFixtureHtml = read('./fixtures/reveal-local/index.html');
const revealFixtureSource = read('./fixtures/reveal-local/assets/reveal-fixture.js');

class FakeSlide {
  constructor(classNames = ['slide']) {
    this.attributes = new Map();
    this.classes = new Set(classNames);
    this.hidden = false;
    this.classList = {
      contains: (name) => this.classes.has(name),
      add: (name) => this.classes.add(name),
      remove: (name) => this.classes.delete(name),
    };
    if (classNames.length) this.attributes.set('class', classNames.join(' '));
  }

  setAttribute(name, value) {
    this.attributes.set(name, value);
    if (name === 'class') this.classes = new Set(value.split(/\s+/).filter(Boolean));
    if (name === 'hidden') this.hidden = true;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
    if (name === 'class') this.classes.clear();
    if (name === 'hidden') this.hidden = false;
  }

  hasAttribute(name) { return this.attributes.has(name); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
}

function createDeck({ slides, reveal = false }) {
  const messages = [];
  const windowEvents = new Map();
  const documentEvents = new Map();
  const observers = [];
  const styleElements = new Map();
  const parent = { postMessage: (message) => messages.push(message) };

  const document = {
    head: {
      append(element) { styleElements.set(element.id, element); },
    },
    querySelectorAll() { return slides; },
    createElement() {
      return {
        id: '',
        textContent: '',
        remove() { styleElements.delete(this.id); },
      };
    },
    getElementById(id) { return styleElements.get(id) ?? null; },
    addEventListener(type, callback) {
      const callbacks = documentEvents.get(type) ?? [];
      callbacks.push(callback);
      documentEvents.set(type, callbacks);
    },
    dispatchEvent(event) {
      for (const callback of documentEvents.get(event.type) ?? []) callback(event);
      if (event.bubbles) dispatchWindow(event);
      return true;
    },
  };

  const dispatchWindow = (event) => {
    for (const callback of windowEvents.get(event.type) ?? []) callback(event);
  };
  const window = { Reveal: null };
  const context = {
    document,
    window,
    parent,
    location: { search: '' },
    URLSearchParams,
    MutationObserver: class {
      constructor(callback) { this.callback = callback; observers.push(this); }
      observe() {}
      disconnect() { this.disconnected = true; }
    },
    KeyboardEvent: class {
      constructor(type, options) { this.type = type; Object.assign(this, options); }
    },
    addEventListener(type, callback) {
      const callbacks = windowEvents.get(type) ?? [];
      callbacks.push(callback);
      windowEvents.set(type, callbacks);
    },
    dispatchEvent: dispatchWindow,
  };

  if (reveal) vm.runInNewContext(revealFixtureSource, context, { filename: 'reveal-fixture.js' });
  vm.runInNewContext(bridgeSource, context, { filename: 'bridge.js' });
  for (const callback of documentEvents.get('DOMContentLoaded') ?? []) callback();
  for (const callback of windowEvents.get('DOMContentLoaded') ?? []) callback();

  return {
    messages,
    observers,
    styleElements,
    window,
    parent,
    document,
    navigateReveal: () => window.Reveal.next(),
    notifyMutation: () => observers.filter((observer) => !observer.disconnected).forEach((observer) => observer.callback()),
  };
}

test('Reveal fixture advances its own hidden state without app visibility markers', () => {
  const slideCount = [...revealFixtureHtml.matchAll(/<section class="slide"/g)].length;
  const slides = Array.from({ length: slideCount }, () => new FakeSlide());
  const deck = createDeck({ slides, reveal: true });

  assert.equal(slideCount, 2);
  assert.equal(slides[0].hidden, false);
  assert.equal(slides[1].hidden, true);
  assert.equal(slides.some((slide) => slide.hasAttribute('data-classroom-slide-hidden')), false);
  assert.equal(deck.styleElements.has('classroom-generic-slide-visibility'), false);

  deck.navigateReveal();

  assert.equal(slides[0].hidden, true);
  assert.equal(slides[1].hidden, false);
  assert.equal(slides[1].hasAttribute('data-classroom-slide-hidden'), false);
  assert.equal(deck.messages.at(-1).index, 1);
});

test('a deck-owned active class stays in control of its slide visibility', () => {
  const slides = [new FakeSlide(['slide', 'active']), new FakeSlide(['slide'])];
  const deck = createDeck({ slides });

  assert.equal(slides.some((slide) => slide.hasAttribute('data-classroom-slide-hidden')), false);
  assert.equal(deck.styleElements.has('classroom-generic-slide-visibility'), false);

  slides[0].classList.remove('active');
  slides[0].setAttribute('class', 'slide');
  slides[1].classList.add('active');
  slides[1].setAttribute('class', 'slide active');
  deck.notifyMutation();

  assert.equal(slides[1].classList.contains('active'), true);
  assert.equal(slides[1].hasAttribute('data-classroom-slide-hidden'), false);
  assert.equal(deck.messages.at(-1).index, 1);
});
