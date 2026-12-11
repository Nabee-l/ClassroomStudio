export const RESIZE_HANDLES = Object.freeze(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']);

export function resizeHandleCenters(rect) {
  const { left, top, width, height } = rect;
  if (![left, top, width, height].every(Number.isFinite) || width < 0 || height < 0) {
    throw new RangeError('A finite, non-negative bounding box is required.');
  }
  const middleX = left + width / 2;
  const middleY = top + height / 2;
  const right = left + width;
  const bottom = top + height;
  return {
    nw: { x: left, y: top },
    n: { x: middleX, y: top },
    ne: { x: right, y: top },
    e: { x: right, y: middleY },
    se: { x: right, y: bottom },
    s: { x: middleX, y: bottom },
    sw: { x: left, y: bottom },
    w: { x: left, y: middleY },
  };
}

export function calculateResize({
  handle,
  startWidth,
  startHeight,
  deltaX,
  deltaY,
  aspectLocked = false,
  freeResize = false,
  startScaleX = 1,
  startScaleY = 1,
  minSize = 12,
}) {
  if (!RESIZE_HANDLES.includes(handle)) throw new RangeError('Unknown resize handle.');
  if (![startWidth, startHeight, deltaX, deltaY, startScaleX, startScaleY, minSize].every(Number.isFinite) || startWidth <= 0 || startHeight <= 0 || minSize <= 0) {
    throw new RangeError('Resize dimensions and deltas must be finite and dimensions must be positive.');
  }

  const directionX = handle.includes('w') ? -1 : handle.includes('e') ? 1 : 0;
  const directionY = handle.includes('n') ? -1 : handle.includes('s') ? 1 : 0;
  const widthChanges = directionX !== 0;
  const heightChanges = directionY !== 0;
  let width = widthChanges ? Math.max(minSize, startWidth + directionX * deltaX) : startWidth;
  let height = heightChanges ? Math.max(minSize, startHeight + directionY * deltaY) : startHeight;
  const proportional = !freeResize && ((widthChanges && heightChanges) || aspectLocked);

  if (proportional) {
    const ratioX = width / startWidth;
    const ratioY = height / startHeight;
    const ratio = widthChanges && heightChanges
      ? (Math.abs(ratioX - 1) >= Math.abs(ratioY - 1) ? ratioX : ratioY)
      : widthChanges ? ratioX : ratioY;
    width = startWidth * ratio;
    height = startHeight * ratio;
  }

  let offsetX = directionX < 0 ? startWidth - width : 0;
  let offsetY = directionY < 0 ? startHeight - height : 0;
  if (!widthChanges && height !== startHeight) offsetX = (startWidth - width) / 2;
  if (!heightChanges && width !== startWidth) offsetY = (startHeight - height) / 2;

  return {
    width,
    height,
    scaleX: startScaleX * width / startWidth,
    scaleY: startScaleY * height / startHeight,
    offsetX,
    offsetY,
    aspectLocked: proportional,
  };
}

export function calculateNudge(key, shiftKey = false) {
  const step = shiftKey ? 10 : 1;
  switch (key) {
    case 'ArrowLeft': return { x: -step, y: 0 };
    case 'ArrowRight': return { x: step, y: 0 };
    case 'ArrowUp': return { x: 0, y: -step };
    case 'ArrowDown': return { x: 0, y: step };
    default: return null;
  }
}

export function toLocalTranslateCss(x, y, scaleX, scaleY) {
  if (![x, y, scaleX, scaleY].every(Number.isFinite) || scaleX <= 0 || scaleY <= 0) {
    throw new RangeError('Translate offsets and scales must be finite, with positive scales.');
  }
  // x/y are visible offsets in viewport CSS pixels. CSS individual translate
  // is applied before scale, so source values use local element CSS pixels.
  return `${x / scaleX}px ${y / scaleY}px`;
}
