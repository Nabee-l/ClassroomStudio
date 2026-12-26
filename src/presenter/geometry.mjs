export const INSTRUMENT_KINDS = ['ruler', 'protractor', 'compass', 'set-square-45', 'set-square-30-60'];
export const VIRTUAL_CM_SLIDE_UNITS = 40;
export const instrumentLength = (kind) => kind === 'ruler' ? 16 * VIRTUAL_CM_SLIDE_UNITS : 9 * VIRTUAL_CM_SLIDE_UNITS;
export const toVirtualCentimeters = (slideUnits) => slideUnits / VIRTUAL_CM_SLIDE_UNITS;
export const normalizeDegrees = (degrees) => ((degrees % 360) + 360) % 360;

export function snapToGrid(point, spacing) {
  if (!Number.isFinite(spacing) || spacing <= 0) return { ...point };
  return { x: Math.round(point.x / spacing) * spacing, y: Math.round(point.y / spacing) * spacing };
}

export function snapToAngle(point, anchor, stepDegrees = 15) {
  const dx = point.x - anchor.x;
  const dy = point.y - anchor.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 1 || !Number.isFinite(stepDegrees) || stepDegrees <= 0) return { ...point };
  const step = stepDegrees * Math.PI / 180;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  return { x: anchor.x + Math.cos(angle) * distance, y: anchor.y + Math.sin(angle) * distance };
}

export function geometrySnapCandidates(marks, width, height) {
  const candidates = [];
  const segments = [];
  for (const mark of marks) {
    const points = (mark.points ?? []).map((point) => ({ x: point.x * width, y: point.y * height }));
    if (mark.tool === 'line' || mark.tool === 'dimension' || mark.tool === 'guide') {
      if (points.length !== 2) continue;
      const [start, end] = points;
      candidates.push(start, end, { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 });
      segments.push([start, end]);
    } else if (mark.tool === 'rectangle' || mark.tool === 'ellipse') {
      if (points.length !== 2) continue;
      const [start, end] = points;
      candidates.push(start, end, { x: end.x, y: start.y }, { x: start.x, y: end.y }, { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 });
    } else if (['arc', 'angle', 'sector'].includes(mark.tool) && points.length === 3) {
      candidates.push(...points);
    }
  }
  for (let first = 0; first < segments.length; first += 1) {
    for (let second = first + 1; second < segments.length; second += 1) {
      const [[a, b], [c, d]] = [segments[first], segments[second]];
      const denominator = (a.x - b.x) * (c.y - d.y) - (a.y - b.y) * (c.x - d.x);
      if (Math.abs(denominator) < 1e-8) continue;
      const determinant1 = a.x * b.y - a.y * b.x;
      const determinant2 = c.x * d.y - c.y * d.x;
      const x = (determinant1 * (c.x - d.x) - (a.x - b.x) * determinant2) / denominator;
      const y = (determinant1 * (c.y - d.y) - (a.y - b.y) * determinant2) / denominator;
      const within = (value, one, two) => value >= Math.min(one, two) - 1e-6 && value <= Math.max(one, two) + 1e-6;
      if (within(x, a.x, b.x) && within(y, a.y, b.y) && within(x, c.x, d.x) && within(y, c.y, d.y)) candidates.push({ x, y });
    }
  }
  return candidates;
}

export function snapToGeometry(point, candidates, threshold) {
  let nearest = null;
  for (const candidate of candidates) {
    const distance = Math.hypot(point.x - candidate.x, point.y - candidate.y);
    if (distance <= threshold && (!nearest || distance < nearest.distance)) nearest = { point: candidate, distance };
  }
  return nearest?.point ? { ...nearest.point } : { ...point };
}

export function dimensionGeometry(start, end, offset = 20) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy) || 1;
  const normal = { x: -dy / length * offset, y: dx / length * offset };
  return { start: { x: start.x + normal.x, y: start.y + normal.y }, end: { x: end.x + normal.x, y: end.y + normal.y }, extensionStart: start, extensionEnd: end };
}

export function resizeRulerEndpoint(instrument, endpoint, pointer) {
  const direction = rotatePoint({ x: 1, y: 0 }, instrument.rotation);
  const half = instrument.length / 2;
  const fixed = { x: instrument.x + direction.x * (endpoint === 'start' ? half : -half), y: instrument.y + direction.y * (endpoint === 'start' ? half : -half) };
  const signedLength = (pointer.x - fixed.x) * direction.x + (pointer.y - fixed.y) * direction.y;
  const length = Math.max(VIRTUAL_CM_SLIDE_UNITS, Math.min(40 * VIRTUAL_CM_SLIDE_UNITS, Math.abs(signedLength)));
  const nextCenter = { x: fixed.x + direction.x * length / 2 * (endpoint === 'start' ? -1 : 1), y: fixed.y + direction.y * length / 2 * (endpoint === 'start' ? -1 : 1) };
  return { ...instrument, ...nextCenter, length };
}

export function resizeSetSquare(instrument, vertices, cornerIndex, pointer) {
  const moving = vertices[cornerIndex];
  const opposite = vertices.filter((_, index) => index !== cornerIndex);
  const anchor = { x: (opposite[0].x + opposite[1].x) / 2, y: (opposite[0].y + opposite[1].y) / 2 };
  const localMoving = rotatePoint(moving, instrument.rotation);
  const localAnchor = rotatePoint(anchor, instrument.rotation);
  const worldAnchor = { x: instrument.x + localAnchor.x, y: instrument.y + localAnchor.y };
  const worldMoving = { x: instrument.x + localMoving.x, y: instrument.y + localMoving.y };
  const baseVector = { x: worldMoving.x - worldAnchor.x, y: worldMoving.y - worldAnchor.y };
  const nextVector = { x: pointer.x - worldAnchor.x, y: pointer.y - worldAnchor.y };
  const scale = Math.max(0.25, Math.min(4, (nextVector.x * baseVector.x + nextVector.y * baseVector.y) / (baseVector.x ** 2 + baseVector.y ** 2)));
  return { ...instrument, x: worldAnchor.x - localAnchor.x * scale, y: worldAnchor.y - localAnchor.y * scale, length: instrument.length * scale };
}

export function instrumentEdges(kind, length = 360) {
  const half = length / 2;
  if (kind === 'ruler') return [
    [{ x: -half, y: -18 }, { x: half, y: -18 }],
    [{ x: -half, y: 18 }, { x: half, y: 18 }],
  ];
  if (kind === 'set-square-45') {
    const vertices = [{ x: -half, y: half }, { x: half, y: half }, { x: half, y: -half }];
    return vertices.map((point, index) => [point, vertices[(index + 1) % vertices.length]]);
  }
  if (kind === 'set-square-30-60') {
    const vertices = [{ x: half - half * Math.sqrt(3), y: half / 2 }, { x: half, y: half / 2 }, { x: half, y: -half / 2 }];
    return vertices.map((point, index) => [point, vertices[(index + 1) % vertices.length]]);
  }
  return [];
}

export function rotatePoint(point, radians) {
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  return { x: point.x * cosine - point.y * sine, y: point.x * sine + point.y * cosine };
}

export function moveInstrumentFromPointer(instrument, startPointer, currentPointer) {
  return { ...instrument, x: instrument.x + currentPointer.x - startPointer.x, y: instrument.y + currentPointer.y - startPointer.y };
}

export function rotateInstrumentFromPointer(instrument, startPointer, currentPointer) {
  const startAngle = Math.atan2(startPointer.y - instrument.y, startPointer.x - instrument.x);
  const currentAngle = Math.atan2(currentPointer.y - instrument.y, currentPointer.x - instrument.x);
  const delta = Math.atan2(Math.sin(currentAngle - startAngle), Math.cos(currentAngle - startAngle));
  return { ...instrument, rotation: instrument.rotation + delta };
}

export function radiusFromPointer(center, pointer, minimum = 24, maximum = 1600) {
  return Math.max(minimum, Math.min(maximum, Math.hypot(pointer.x - center.x, pointer.y - center.y)));
}

export function projectToSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  return { x: start.x + dx * t, y: start.y + dy * t };
}

export function sweepDegrees(startRadians, endRadians, direction = 'clockwise') {
  const fullTurn = Math.PI * 2;
  const raw = direction === 'clockwise' ? endRadians - startRadians : startRadians - endRadians;
  return ((raw % fullTurn) + fullTurn) % fullTurn * 180 / Math.PI;
}

export function sampleArc(center, radius, startRadians, endRadians, direction = 'clockwise', steps = 32) {
  const sweep = sweepDegrees(startRadians, endRadians, direction) * Math.PI / 180;
  const count = Math.max(1, Math.min(360, Math.ceil(Math.abs(sweep) / (Math.PI * 2) * steps)));
  const sign = direction === 'clockwise' ? 1 : -1;
  return Array.from({ length: count + 1 }, (_, index) => {
    const angle = startRadians + sign * sweep * index / count;
    return { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius };
  });
}

export function slideToViewport(point, viewport) {
  return {
    x: viewport.left + (point.x - viewport.scrollLeft) * viewport.scaleX,
    y: viewport.top + (point.y - viewport.scrollTop) * viewport.scaleY,
  };
}

export function viewportToSlide(point, viewport) {
  return {
    x: (point.x - viewport.left) / viewport.scaleX + viewport.scrollLeft,
    y: (point.y - viewport.top) / viewport.scaleY + viewport.scrollTop,
  };
}
