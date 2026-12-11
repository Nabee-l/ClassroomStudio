import test from 'node:test';
import assert from 'node:assert/strict';
import { RESIZE_HANDLES, calculateNudge, calculateResize, resizeHandleCenters, toLocalTranslateCss } from '../src-tauri/resources/visual-interaction-geometry.mjs';
import { applySimpleTextEdit, applyVisualTextCommand, getSimpleTextNode, sanitizeTextContent, sanitizeVisualStyleChange, VISUAL_STYLE_KEYS } from '../src-tauri/resources/visual-style.mjs';
import { buildVisualSourcePatches, invertVisualSourcePatches } from '../src/editor/source-patches.mjs';

function applyPatches(source, patches) {
  let updated = source;
  for (const patch of [...patches].sort((left, right) => right.start - left.start)) {
    const bytes = new TextEncoder().encode(updated);
    const prefix = new TextDecoder().decode(bytes.slice(0, patch.start));
    const suffix = new TextDecoder().decode(bytes.slice(patch.end));
    assert.equal(new TextDecoder().decode(bytes.slice(patch.start, patch.end)), patch.expected);
    updated = `${prefix}${patch.replacement}${suffix}`;
  }
  return updated;
}

test('positions all eight handles at the corners and side centres', () => {
  assert.deepEqual(RESIZE_HANDLES, ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']);
  assert.deepEqual(resizeHandleCenters({ left: 10, top: 20, width: 100, height: 60 }), {
    nw: { x: 10, y: 20 },
    n: { x: 60, y: 20 },
    ne: { x: 110, y: 20 },
    e: { x: 110, y: 50 },
    se: { x: 110, y: 80 },
    s: { x: 60, y: 80 },
    sw: { x: 10, y: 80 },
    w: { x: 10, y: 50 },
  });
});

test('corner handles resize proportionally and keep the opposite corner anchored', () => {
  const resized = calculateResize({ handle: 'nw', startWidth: 100, startHeight: 50, deltaX: -20, deltaY: -5 });
  assert.equal(resized.width, 120);
  assert.equal(resized.height, 60);
  assert.equal(resized.offsetX, -20);
  assert.equal(resized.offsetY, -10);
  assert.equal(resized.scaleX, resized.scaleY);
});

test('Shift enables free corner resize', () => {
  const resized = calculateResize({ handle: 'se', startWidth: 100, startHeight: 50, deltaX: 20, deltaY: 5, freeResize: true });
  assert.equal(resized.width, 120);
  assert.equal(resized.height, 55);
  assert.notEqual(resized.scaleX, resized.scaleY);
});

test('side handles resize one axis and keep their opposing side anchored', () => {
  const east = calculateResize({ handle: 'e', startWidth: 100, startHeight: 60, deltaX: 20, deltaY: 30 });
  assert.equal(east.width, 120);
  assert.equal(east.height, 60);
  assert.equal(east.offsetX, 0);
  assert.equal(east.offsetY, 0);

  const north = calculateResize({ handle: 'n', startWidth: 100, startHeight: 60, deltaX: 20, deltaY: -10 });
  assert.equal(north.width, 100);
  assert.equal(north.height, 70);
  assert.equal(north.offsetY, -10);
});

test('image side handles maintain aspect ratio unless Shift is held', () => {
  const locked = calculateResize({ handle: 'e', startWidth: 100, startHeight: 50, deltaX: 20, deltaY: 0, aspectLocked: true });
  assert.equal(locked.width, 120);
  assert.equal(locked.height, 60);
  assert.equal(locked.offsetY, -5);

  const free = calculateResize({ handle: 'e', startWidth: 100, startHeight: 50, deltaX: 20, deltaY: 0, aspectLocked: true, freeResize: true });
  assert.equal(free.width, 120);
  assert.equal(free.height, 50);
});

test('keyboard movement is exactly one or ten CSS pixels per arrow event', () => {
  assert.deepEqual(calculateNudge('ArrowLeft'), { x: -1, y: 0 });
  assert.deepEqual(calculateNudge('ArrowRight'), { x: 1, y: 0 });
  assert.deepEqual(calculateNudge('ArrowUp'), { x: 0, y: -1 });
  assert.deepEqual(calculateNudge('ArrowDown'), { x: 0, y: 1 });
  assert.deepEqual(calculateNudge('ArrowLeft', true), { x: -10, y: 0 });
  assert.deepEqual(calculateNudge('ArrowDown', true), { x: 0, y: 10 });
  assert.equal(calculateNudge('Enter'), null);
});

test('visual style changes accept only the supported properties and bounded values', () => {
  assert.deepEqual(VISUAL_STYLE_KEYS, ['color', 'fontFamily', 'fontSize', 'fontWeight', 'textAlign', 'backgroundColor', 'borderColor', 'borderWidth']);
  assert.deepEqual(sanitizeVisualStyleChange('fontSize', 24), { property: 'fontSize', cssProperty: 'font-size', cssValue: '24px' });
  assert.deepEqual(sanitizeVisualStyleChange('color', '#abc'), { property: 'color', cssProperty: 'color', cssValue: '#aabbcc' });
  assert.deepEqual(sanitizeVisualStyleChange('textAlign', 'center'), { property: 'textAlign', cssProperty: 'text-align', cssValue: 'center' });
  assert.equal(sanitizeVisualStyleChange('fontSize', 1000), null);
  assert.equal(sanitizeVisualStyleChange('fontFamily', 'url(javascript:alert(1))'), null);
  assert.equal(sanitizeVisualStyleChange('backgroundImage', 'url(https://example.invalid)'), null);
  assert.equal(sanitizeVisualStyleChange('borderWidth', -1), null);
});

test('text editing is limited to a single direct text node and bounded plain text', () => {
  const text = { nodeType: 3, data: 'Editable heading' };
  assert.equal(getSimpleTextNode({ tagName: 'H1', childNodes: [text] }), text);
  assert.equal(getSimpleTextNode({ tagName: 'H1', childNodes: [text, { nodeType: 1 }] }), null);
  assert.equal(getSimpleTextNode({ tagName: 'A', childNodes: [text] }), null);
  assert.equal(getSimpleTextNode({ tagName: 'P', isContentEditable: true, childNodes: [text] }), null);
  assert.equal(sanitizeTextContent('<img src=x onerror=alert(1)>'), '<img src=x onerror=alert(1)>');
  assert.equal(sanitizeTextContent('x'.repeat(10001)), null);
  assert.equal(applySimpleTextEdit({ tagName: 'H1', childNodes: [text] }, 'Updated heading'), true);
  assert.equal(text.data, 'Updated heading');
  assert.equal(applyVisualTextCommand({ tagName: 'H1', childNodes: [text] }, { type: 'classroom:visual-text-apply', version: 1, text: 'Applied by command' }), true);
  assert.equal(text.data, 'Applied by command');
  assert.equal(applyVisualTextCommand({ tagName: 'H1', childNodes: [text] }, { type: 'classroom:visual-text-apply', version: 2, text: 'Wrong version' }), false);
  assert.equal(applyVisualTextCommand({ tagName: 'H1', childNodes: [text] }, { type: 'other-command', version: 1, text: 'Wrong type' }), false);
  assert.equal(applyVisualTextCommand({ tagName: 'H1', childNodes: [text] }, { type: 'classroom:visual-text-apply', version: 1, text: 'x'.repeat(10001) }), false);
  assert.equal(text.data, 'Applied by command');
  assert.equal(applySimpleTextEdit({ tagName: 'A', childNodes: [text] }, 'Must be rejected'), false);
  assert.equal(text.data, 'Applied by command');
});

test('source mapping creates minimal UTF-8 patches for text and inline style changes', () => {
  const source = '<html><head><title>x</title></head><body><h1 id="title">Café</h1></body></html>';
  const edit = {
    locator: { steps: [{ tag: 'h1', id: 'title', classes: [], childIndex: 0 }], fingerprintText: 'Café', fingerprintAttributes: {} },
    baseline: { text: 'Café', styles: {} },
    current: { text: 'Today & tomorrow', styles: {
      color: { value: '#ff0000', priority: 'important' },
      'font-family': { value: '"Times New Roman", serif', priority: 'important' },
    } },
  };
  const patches = buildVisualSourcePatches(source, [edit]);
  const updated = applyPatches(source, patches);
  assert.equal(updated, '<html><head><title>x</title></head><body><h1 id="title" style=\'color: #ff0000 !important; font-family: "Times New Roman", serif !important;\'>Today &amp; tomorrow</h1></body></html>');
  assert.equal(applyPatches(updated, invertVisualSourcePatches(patches)), source);
});

test('source mapping rejects changed fingerprints and repeated IDs', () => {
  const source = '<html><body><h1 id="title">Hello</h1></body></html>';
  const edit = {
    locator: { steps: [{ tag: 'h1', id: 'title', classes: [], childIndex: 0 }], fingerprintText: 'Script changed me', fingerprintAttributes: {} },
    baseline: { text: 'Hello', styles: {} },
    current: { text: 'Updated', styles: {} },
  };
  assert.throws(() => buildVisualSourcePatches(source, [edit]), /differs from the source/);
  const duplicateIdSource = source.replace('</body>', '<h2 id="title">Other</h2></body>');
  const duplicateIdEdit = {
    ...edit,
    locator: { ...edit.locator, fingerprintText: 'Hello' },
    current: { ...edit.current, text: 'Hello' },
  };
  assert.throws(() => buildVisualSourcePatches(duplicateIdSource, [duplicateIdEdit]), /ID is not unique/);
});

test('source mapping supports a uniquely indexed structural path without an ID', () => {
  const source = '<html><body><main class="slide"><h1>First heading</h1><p>Body</p></main></body></html>';
  const edit = {
    locator: {
      steps: [
        { tag: 'h1', id: '', classes: [], childIndex: 0 },
        { tag: 'main', id: '', classes: ['slide'], childIndex: 0 },
      ],
      fingerprintText: 'First heading',
      fingerprintAttributes: {},
    },
    baseline: { text: 'First heading', styles: {} },
    current: { text: 'Lesson heading', styles: {} },
  };
  const patches = buildVisualSourcePatches(source, [edit]);
  assert.equal(applyPatches(source, patches), '<html><body><main class="slide"><h1>Lesson heading</h1><p>Body</p></main></body></html>');
});

test('source mapping replaces an existing important style declaration without duplicating its priority', () => {
  const source = '<html><body><h1 id="title" style="color: red !important; font-weight: 400;">Hello</h1></body></html>';
  const edit = {
    locator: { steps: [{ tag: 'h1', id: 'title', classes: [], childIndex: 0 }], fingerprintText: 'Hello', fingerprintAttributes: {} },
    baseline: { text: 'Hello', styles: { color: { value: 'red', priority: 'important' } } },
    current: { text: 'Hello', styles: { color: { value: 'blue', priority: 'important' } } },
  };
  assert.equal(applyPatches(source, buildVisualSourcePatches(source, [edit])), '<html><body><h1 id="title" style="color: blue !important; font-weight: 400;">Hello</h1></body></html>');
});

function transformEdit(translate, scale = '1 1') {
  return {
    locator: { steps: [{ tag: 'div', id: 'shape', classes: [], childIndex: 0 }], fingerprintText: 'Box', fingerprintAttributes: {} },
    baseline: { text: 'Box', styles: { translate: { value: '', priority: '' }, scale: { value: '', priority: '' }, 'transform-origin': { value: '', priority: '' } } },
    current: { text: 'Box', styles: {
      translate: { value: translate, priority: 'important' },
      scale: { value: scale, priority: 'important' },
      'transform-origin': { value: '0px 0px', priority: 'important' },
    } },
  };
}

test('source mapping saves ordinary movement and resize coordinates in local CSS pixels', () => {
  const source = '<html><body><div id="shape">Box</div></body></html>';
  const movementCss = toLocalTranslateCss(36.5, -24.25, 1, 1);
  assert.equal(movementCss, '36.5px -24.25px');
  const movement = buildVisualSourcePatches(source, [transformEdit(movementCss)]);
  assert.match(applyPatches(source, movement), /translate: 36\.5px -24\.25px !important/);

  // Resize offsets are viewport CSS pixels; the editor divides by the new scale
  // before writing them as local CSS translate coordinates.
  const resizeCss = toLocalTranslateCss(15.625, -5.3125, 1.25, 1.25);
  assert.equal(resizeCss, '12.5px -4.25px');
  const resize = buildVisualSourcePatches(source, [transformEdit(resizeCss, '1.25 1.25')]);
  assert.match(applyPatches(source, resize), /translate: 12\.5px -4\.25px !important; scale: 1\.25 1\.25 !important/);
});

test('source mapping normalizes finite exponent values and accepts exact translate boundaries', () => {
  const source = '<html><body><div id="shape">Box</div></body></html>';
  const tinyCss = toLocalTranslateCss(1e-7, -1e-7, 1, 1);
  assert.equal(tinyCss, '1e-7px -1e-7px');
  const tiny = buildVisualSourcePatches(source, [transformEdit(tinyCss)]);
  assert.match(applyPatches(source, tiny), /translate: 0\.0000001px -0\.0000001px !important/);

  const boundary = buildVisualSourcePatches(source, [transformEdit('100000px -100000px')]);
  assert.match(applyPatches(source, boundary), /translate: 100000px -100000px !important/);
});

test('source mapping rejects non-finite, malformed, and out-of-range translate coordinates', () => {
  const source = '<html><body><div id="shape">Box</div></body></html>';
  for (const value of ['100000.01px 0px', '-100001px 0px', '1e999px 0px', 'calc(10px) 0px', '12px']) {
    assert.throws(() => buildVisualSourcePatches(source, [transformEdit(value)]), /translate value is outside the supported visual-edit range/);
  }
});
