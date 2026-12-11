const fontFamilies = new Set([
  'Arial, sans-serif',
  'Georgia, serif',
  '"Times New Roman", serif',
  '"Courier New", monospace',
  'Verdana, sans-serif',
  'Tahoma, sans-serif',
  'system-ui, sans-serif',
  'serif',
  'sans-serif',
  'monospace',
]);

const styleProperties = Object.freeze({
  color: 'color',
  fontFamily: 'font-family',
  fontSize: 'font-size',
  fontWeight: 'font-weight',
  textAlign: 'text-align',
  backgroundColor: 'background-color',
  borderColor: 'border-color',
  borderWidth: 'border-width',
});

export const VISUAL_STYLE_KEYS = Object.freeze(Object.keys(styleProperties));
export const VISUAL_FONT_FAMILIES = Object.freeze([...fontFamilies]);

export function getSimpleTextNode(element) {
  if (!element || typeof element.tagName !== 'string' || /^(A|BUTTON|INPUT|TEXTAREA|SELECT|OPTION|LABEL|SCRIPT|STYLE|SVG|CANVAS|VIDEO|AUDIO|IFRAME)$/.test(element.tagName)) return null;
  if (element.isContentEditable || !element.childNodes || element.childNodes.length !== 1) return null;
  const node = element.childNodes[0];
  return node?.nodeType === 3 && typeof node.data === 'string' ? node : null;
}

export function sanitizeTextContent(value) {
  return typeof value === 'string' && value.length <= 10000 ? value : null;
}

export function applySimpleTextEdit(element, value) {
  const node = getSimpleTextNode(element);
  const text = sanitizeTextContent(value);
  if (!node || text === null) return false;
  node.data = text;
  return true;
}

export function applyVisualTextCommand(element, command) {
  if (!command || typeof command !== 'object'
    || command.type !== 'classroom:visual-text-apply'
    || command.version !== 1) return false;
  return applySimpleTextEdit(element, command.text);
}

export function sanitizeVisualStyleChange(property, value) {
  if (typeof property !== 'string' || !Object.hasOwn(styleProperties, property)) return null;
  let cssValue;

  if (property === 'fontFamily') {
    if (typeof value !== 'string' || !fontFamilies.has(value)) return null;
    cssValue = value;
  } else if (property === 'fontSize') {
    if (!Number.isFinite(value) || value < 8 || value > 144) return null;
    cssValue = `${value}px`;
  } else if (property === 'fontWeight') {
    if (!['400', '500', '600', '700', '800'].includes(String(value))) return null;
    cssValue = String(value);
  } else if (property === 'textAlign') {
    if (!['left', 'center', 'right', 'justify'].includes(value)) return null;
    cssValue = value;
  } else if (property === 'borderWidth') {
    if (!Number.isFinite(value) || value < 0 || value > 12) return null;
    cssValue = `${value}px`;
  } else {
    if (typeof value !== 'string' || !/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value)) return null;
    cssValue = value.length === 4
      ? `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`
      : value.toLowerCase();
  }

  return { property, cssProperty: styleProperties[property], cssValue };
}
