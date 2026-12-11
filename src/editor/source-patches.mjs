const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const STYLE_PROPS = new Set([
  'translate', 'scale', 'transform-origin', 'visibility', 'pointer-events',
  'color', 'font-family', 'font-size', 'font-weight', 'text-align',
  'background-color', 'border-color', 'border-width', 'border-style',
]);
const MAX_TRANSLATE_CSS_PX = 100_000;

function tagEnd(source, start) {
  let quote = '';
  for (let index = start; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (character === quote) quote = '';
    } else if (character === '"' || character === "'") quote = character;
    else if (character === '>') return index + 1;
  }
  return -1;
}

function parseAttributes(source, start, end) {
  const attributes = new Map();
  let index = start;
  while (index < end) {
    while (/\s|\//.test(source[index] ?? '')) index += 1;
    if (index >= end || source[index] === '>') break;
    const nameStart = index;
    while (index < end && !/[\s=/>]/.test(source[index])) index += 1;
    if (index === nameStart) { index += 1; continue; }
    const name = source.slice(nameStart, index).toLowerCase();
    while (/\s/.test(source[index] ?? '')) index += 1;
    let valueStart = index;
    let valueEnd = index;
    let quote = '';
    if (source[index] === '=') {
      index += 1;
      while (/\s/.test(source[index] ?? '')) index += 1;
      if (source[index] === '"' || source[index] === "'") {
        quote = source[index++];
        valueStart = index;
        while (index < end && source[index] !== quote) index += 1;
        valueEnd = index;
        if (source[index] === quote) index += 1;
      } else {
        valueStart = index;
        while (index < end && !/[\s>]/.test(source[index])) index += 1;
        valueEnd = index;
      }
    }
    if (!attributes.has(name)) attributes.set(name, {
      name, value: source.slice(valueStart, valueEnd), valueStart, valueEnd, quote,
    });
  }
  return attributes;
}

function decodeHtmlText(raw) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
  let valid = true;
  const decoded = raw.replace(/&(#(?:x[\da-f]+|\d+)|[a-z][\da-z]+);/gi, (entity, name) => {
    if (name[0] === '#') {
      const hexadecimal = name[1]?.toLowerCase() === 'x';
      const code = Number.parseInt(name.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) { valid = false; return entity; }
      try { return String.fromCodePoint(code); } catch { valid = false; return entity; }
    }
    const value = named[name.toLowerCase()];
    if (value === undefined) { valid = false; return entity; }
    return value;
  });
  return valid ? decoded : null;
}

function closeImplicit(stack, tag, position) {
  const closes = tag === 'li' ? new Set(['li'])
    : tag === 'p' ? new Set(['p'])
      : ['dt', 'dd'].includes(tag) ? new Set(['dt', 'dd'])
        : ['td', 'th'].includes(tag) ? new Set(['td', 'th'])
          : tag === 'tr' ? new Set(['tr']) : null;
  if (!closes) return;
  for (let index = stack.length - 1; index > 0; index -= 1) {
    if (closes.has(stack[index].tag)) {
      stack[index].closeStart = position;
      stack[index].closeEnd = position;
      stack.length = index;
      return;
    }
  }
}

function parseHtmlSource(source) {
  const root = { type: 'element', tag: 'body', id: '', classes: [], attributes: new Map(), children: [], parent: null, synthetic: true };
  const stack = [root];
  let inHead = false;
  let cursor = 0;
  while (cursor < source.length) {
    const open = source.indexOf('<', cursor);
    const textEnd = open < 0 ? source.length : open;
    if (!inHead && textEnd > cursor) {
      stack[stack.length - 1].children.push({ type: 'text', start: cursor, end: textEnd, raw: source.slice(cursor, textEnd), parent: stack[stack.length - 1] });
    }
    if (open < 0) break;
    if (source.startsWith('<!--', open)) {
      const commentEnd = source.indexOf('-->', open + 4);
      cursor = commentEnd < 0 ? source.length : commentEnd + 3;
      continue;
    }
    const end = tagEnd(source, open);
    if (end < 0) throw new Error('The HTML source has an incomplete tag; visual saving is disabled for this slide.');
    const token = source.slice(open, end);
    const closeMatch = token.match(/^<\s*\/\s*([a-z][\w:-]*)/i);
    const startMatch = token.match(/^<\s*([a-z][\w:-]*)/i);
    if (!closeMatch && !startMatch) { cursor = end; continue; }
    const tag = (closeMatch?.[1] ?? startMatch?.[1]).toLowerCase();
    if (closeMatch) {
      if (tag === 'head') inHead = false;
      if (tag === 'body' || tag === 'html') { stack.length = 1; cursor = end; continue; }
      if (!inHead) {
        for (let index = stack.length - 1; index > 0; index -= 1) {
          if (stack[index].tag === tag) {
            stack[index].closeStart = open;
            stack[index].closeEnd = end;
            stack.length = index;
            break;
          }
        }
      }
      cursor = end;
      continue;
    }
    if (tag === 'html') { cursor = end; continue; }
    if (tag === 'head') { inHead = true; cursor = end; continue; }
    if (tag === 'body') { inHead = false; cursor = end; continue; }
    if (inHead) { cursor = end; continue; }
    closeImplicit(stack, tag, open);
    const nameEnd = open + startMatch[0].length;
    const attributes = parseAttributes(source, nameEnd, end - 1);
    const id = decodeHtmlText(attributes.get('id')?.value ?? '') ?? '';
    const classesValue = decodeHtmlText(attributes.get('class')?.value ?? '') ?? '';
    const element = {
      type: 'element', tag, id, classes: classesValue.split(/\s+/).filter(Boolean), attributes,
      children: [], parent: stack[stack.length - 1], openStart: open, openEnd: end,
    };
    element.parent.children.push(element);
    if (!VOID_TAGS.has(tag) && !/\/\s*>$/.test(token)) {
      stack.push(element);
      if (tag === 'script' || tag === 'style') {
        const closing = new RegExp(`<\\s*\\/\\s*${tag}\\s*>`, 'ig');
        closing.lastIndex = end;
        const match = closing.exec(source);
        if (match) {
          element.closeStart = match.index;
          element.closeEnd = match.index + match[0].length;
          stack.pop();
          cursor = element.closeEnd;
          continue;
        }
      }
    } else {
      element.closeStart = end;
      element.closeEnd = end;
    }
    cursor = end;
  }
  for (const element of stack.slice(1)) {
    if (element.closeStart === undefined) element.closeStart = source.length;
    if (element.closeEnd === undefined) element.closeEnd = source.length;
  }
  return root;
}

function matchLocator(root, locator) {
  if (!locator || !Array.isArray(locator.steps) || locator.steps.length < 1 || locator.steps.length > 40) throw new Error('This element has no supported source locator.');
  let parent = root;
  let target = null;
  for (const step of [...locator.steps].reverse()) {
    if (!step || !Number.isInteger(step.childIndex) || step.childIndex < 0 || step.childIndex > 10000) throw new Error('The element source locator is invalid.');
    const children = parent.children.filter((child) => child.type === 'element');
    const candidate = children[step.childIndex];
    if (!candidate || candidate.tag !== step.tag || candidate.id !== step.id || candidate.classes.join(' ') !== step.classes.join(' ')) throw new Error('The selected element no longer matches its source location.');
    target = candidate;
    parent = candidate;
  }
  if (locator.fingerprintText !== null && typeof locator.fingerprintText === 'string') {
    const text = collectText(target);
    if (text === null || text !== locator.fingerprintText) throw new Error('The selected content differs from the source. It may be generated or changed by JavaScript.');
  }
  const fingerprintAttributes = locator.fingerprintAttributes;
  if (!fingerprintAttributes || typeof fingerprintAttributes !== 'object' || Object.keys(fingerprintAttributes).length > 16) throw new Error('The source fingerprint is invalid.');
  for (const [name, value] of Object.entries(fingerprintAttributes)) {
    const sourceValue = decodeHtmlText(target.attributes.get(name)?.value ?? '');
    if (sourceValue === null || sourceValue !== value) throw new Error('The selected element attributes differ from the source.');
  }
  if (!target.id && target.classes.length === 0 && !locator.fingerprintText && Object.keys(fingerprintAttributes).length === 0) {
    throw new Error('This element has no distinctive source fingerprint and cannot be saved visually.');
  }
  if (target.id) {
    let count = 0;
    walkElements(root, (element) => { if (element.id === target.id) count += 1; });
    if (count !== 1) throw new Error('The selected element ID is not unique in the source.');
  }
  return target;
}

function walkElements(root, visit) {
  for (const child of root.children) {
    if (child.type !== 'element') continue;
    visit(child);
    walkElements(child, visit);
  }
}

function collectText(element) {
  let result = '';
  for (const child of element.children) {
    if (child.type === 'text') {
      const decoded = decodeHtmlText(child.raw);
      if (decoded === null) return null;
      result += decoded;
    } else {
      const nested = collectText(child);
      if (nested === null) return null;
      result += nested;
    }
  }
  return result;
}

function parseDeclarations(source, attribute) {
  const declarations = [];
  if (!attribute) return declarations;
  const value = attribute.value;
  if (value.includes('&')) throw new Error('Encoded style attributes are not supported for visual saving.');
  let start = 0;
  let quote = '';
  let depth = 0;
  const push = (end) => {
    const segment = value.slice(start, end);
    let colon = -1;
    let localQuote = '';
    let localDepth = 0;
    for (let index = 0; index < segment.length; index += 1) {
      const char = segment[index];
      if (localQuote) { if (char === localQuote && segment[index - 1] !== '\\') localQuote = ''; }
      else if (char === '"' || char === "'") localQuote = char;
      else if (char === '(') localDepth += 1;
      else if (char === ')') localDepth -= 1;
      else if (char === ':' && localDepth === 0) { colon = index; break; }
    }
    if (colon < 0) { start = end + 1; return; }
    const property = segment.slice(0, colon).trim().toLowerCase();
    if (!property) { start = end + 1; return; }
    const rawValue = segment.slice(colon + 1);
    const leftWhitespace = rawValue.match(/^\s*/)[0].length;
    const rightWhitespace = rawValue.match(/\s*$/)[0].length;
    const content = rawValue.slice(leftWhitespace, rawValue.length - rightWhitespace);
    const important = /\s*!important\s*$/i.test(content);
    const valueText = important ? content.replace(/\s*!important\s*$/i, '').trimEnd() : content;
    const absoluteValueStart = attribute.valueStart + start + colon + 1 + leftWhitespace;
    declarations.push({
      property,
      value: valueText,
      priority: important ? 'important' : '',
      valueStart: absoluteValueStart,
      valueEnd: absoluteValueStart + content.length,
      segmentStart: attribute.valueStart + start,
      segmentEnd: attribute.valueStart + end,
      hasSemicolon: end < value.length,
    });
    start = end + 1;
  };
  for (let index = 0; index <= value.length; index += 1) {
    const char = value[index];
    if (quote) { if (char === quote && value[index - 1] !== '\\') quote = ''; }
    else if (char === '"' || char === "'") quote = char;
    else if (char === '(') depth += 1;
    else if (char === ')') depth -= 1;
    else if ((char === ';' && depth === 0) || index === value.length) push(index);
  }
  return declarations;
}

function safeCssValue(property, value) {
  if (value === '') return '';
  if (property === 'translate') {
    // The editor tracks pointer offsets in viewport CSS pixels, then divides by
    // the element scale before writing CSS's local-coordinate translate values.
    // CSSOM may serialize tiny finite results with an exponent, so parse those
    // numbers explicitly and emit bounded, canonical decimal CSS lengths.
    const match = value.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)px\s+([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)px$/i);
    if (!match) return null;
    const values = match.slice(1).map(Number);
    if (values.some((coordinate) => !Number.isFinite(coordinate) || Math.abs(coordinate) > MAX_TRANSLATE_CSS_PX)) return null;
    const format = (coordinate) => {
      const fixed = coordinate.toFixed(8);
      if (Number(fixed) === 0) return '0';
      return fixed.replace(/0+$/, '').replace(/\.$/, '');
    };
    return `${format(values[0])}px ${format(values[1])}px`;
  }
  if (property === 'scale') return /^(?:0?\.\d+|[1-8](?:\.\d+)?)\s+(?:0?\.\d+|[1-8](?:\.\d+)?)$/.test(value) ? value : null;
  if (property === 'transform-origin') return value === '0px 0px' ? value : null;
  if (property === 'visibility') return ['visible', 'hidden', 'collapse'].includes(value) ? value : null;
  if (property === 'pointer-events') return ['auto', 'none'].includes(value) ? value : null;
  if (property === 'font-family') return ['Arial, sans-serif', 'Georgia, serif', '"Times New Roman", serif', '"Courier New", monospace', 'Verdana, sans-serif', 'Tahoma, sans-serif', 'system-ui, sans-serif', 'serif', 'sans-serif', 'monospace'].includes(value) ? value : null;
  if (property === 'font-size') return /^(?:[8-9]|[1-9]\d|1[0-3]\d|144)(?:\.\d+)?px$/.test(value) ? value : null;
  if (property === 'font-weight') return ['400', '500', '600', '700', '800'].includes(value) ? value : null;
  if (property === 'text-align') return ['left', 'center', 'right', 'justify'].includes(value) ? value : null;
  if (property === 'border-width') return /^(?:0|(?:\d|1[0-2])(?:\.\d+)?)px$/.test(value) ? value : null;
  if (property === 'border-style') return ['none', 'solid', 'dashed', 'dotted', 'double'].includes(value) ? value : null;
  if (['color', 'background-color', 'border-color'].includes(property)) {
    return /^(?:#[\da-f]{3,8}|rgba?\([\d.,%\s/+-]+\)|hsla?\([\d.,%\s/+-]+\)|[a-z]{3,20})$/i.test(value) ? value : null;
  }
  return null;
}

function buildStylePatches(source, target, baseline, current) {
  const styleAttributes = [...target.attributes.values()].filter((attribute) => attribute.name === 'style');
  if (styleAttributes.length > 1) throw new Error('The selected source tag has duplicate style attributes.');
  const attribute = styleAttributes[0] ?? null;
  if (attribute && !attribute.quote) throw new Error('Unquoted style attributes are not supported for visual saving.');
  const declarations = parseDeclarations(source, attribute);
  const patches = [];
  const additions = [];
  for (const property of STYLE_PROPS) {
    const before = baseline.styles?.[property] ?? { value: '', priority: '' };
    const after = current.styles?.[property] ?? { value: '', priority: '' };
    if (!before || !after || typeof before.value !== 'string' || typeof after.value !== 'string') continue;
    if (before.value === after.value && before.priority === after.priority) continue;
    const safeValue = safeCssValue(property, after.value);
    if (safeValue === null || !['', 'important'].includes(after.priority ?? '')) throw new Error(`The changed ${property} value is outside the supported visual-edit range.`);
    const matches = declarations.filter((item) => item.property === property);
    if (matches.length > 1) throw new Error(`The source contains multiple ${property} declarations.`);
    const declaration = matches[0];
    const sourceBefore = declaration ?? { value: '', priority: '' };
    if (sourceBefore.value !== before.value || sourceBefore.priority !== (before.priority ?? '')) throw new Error(`The ${property} source declaration no longer matches the selected preview.`);
    if (!safeValue) {
      if (declaration) {
        const removeEnd = declaration.hasSemicolon ? declaration.segmentEnd + 1 : declaration.segmentEnd;
        patches.push({ start: declaration.segmentStart, end: removeEnd, expected: source.slice(declaration.segmentStart, removeEnd), replacement: '' });
      }
    } else if (declaration) {
      const replacement = `${safeValue}${after.priority === 'important' ? ' !important' : ''}`;
      patches.push({ start: declaration.valueStart, end: declaration.valueEnd, expected: source.slice(declaration.valueStart, declaration.valueEnd), replacement });
    } else {
      additions.push(`${property}: ${safeValue}${after.priority === 'important' ? ' !important' : ''}`);
    }
  }
  if (additions.length) {
    const suffix = `${attribute?.value.trim() && !attribute.value.trimEnd().endsWith(';') ? ';' : ''} ${additions.join('; ')};`;
    if (attribute) {
      patches.push({ start: attribute.valueEnd, end: attribute.valueEnd, expected: '', replacement: suffix });
    } else {
      const close = target.openEnd - (source[target.openEnd - 2] === '/' ? 2 : 1);
      const style = additions.join('; ');
      const quote = style.includes('"') && !style.includes("'") ? "'" : '"';
      const escaped = quote === '"' ? style.replaceAll('"', '&quot;') : style;
      patches.push({ start: close, end: close, expected: '', replacement: ` style=${quote}${escaped};${quote}` });
    }
  }
  return patches;
}

function toByteOffset(source, characterOffset) {
  return new TextEncoder().encode(source.slice(0, characterOffset)).length;
}

export function buildVisualSourcePatches(source, edits) {
  if (typeof source !== 'string' || source.length > 16 * 1024 * 1024) throw new Error('The slide source is too large for visual saving.');
  if (!Array.isArray(edits) || edits.length < 1 || edits.length > 256) throw new Error('There are no supported visual changes to save.');
  const root = parseHtmlSource(source);
  const patches = [];
  for (const edit of edits) {
    const target = matchLocator(root, edit.locator);
    const baseline = edit.baseline;
    const current = edit.current;
    if (!baseline || !current || typeof baseline !== 'object' || typeof current !== 'object') throw new Error('A visual edit is missing its before/after state.');
    if (baseline.text !== current.text) {
      if (typeof baseline.text !== 'string' || typeof current.text !== 'string' || target.children.length !== 1 || target.children[0].type !== 'text') throw new Error('Only a source-backed single text node can be saved.');
      const node = target.children[0];
      const decoded = decodeHtmlText(node.raw);
      if (decoded === null || decoded !== baseline.text) throw new Error('The source text no longer matches the selected text.');
      const replacement = current.text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      patches.push({ start: node.start, end: node.end, expected: node.raw, replacement });
    }
    patches.push(...buildStylePatches(source, target, baseline, current));
  }
  if (!patches.length) throw new Error('The selected changes already match the original source.');
  patches.sort((left, right) => left.start - right.start || left.end - right.end);
  for (let index = 1; index < patches.length; index += 1) {
    if (patches[index].start < patches[index - 1].end || patches[index].start === patches[index - 1].start) throw new Error('Visual source edits overlap; save them separately after reselecting the element.');
  }
  return patches.map((patch) => ({
    start: toByteOffset(source, patch.start),
    end: toByteOffset(source, patch.end),
    expected: patch.expected,
    replacement: patch.replacement,
  }));
}

export function invertVisualSourcePatches(patches) {
  if (!Array.isArray(patches) || patches.length < 1 || patches.length > 256) throw new Error('Visual source history is invalid.');
  let byteDelta = 0;
  return [...patches].sort((left, right) => left.start - right.start).map((patch) => {
    const replacementBytes = new TextEncoder().encode(patch.replacement).length;
    const start = patch.start + byteDelta;
    const inverse = { start, end: start + replacementBytes, expected: patch.replacement, replacement: patch.expected };
    byteDelta += replacementBytes - (patch.end - patch.start);
    return inverse;
  });
}
