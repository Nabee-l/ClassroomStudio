import test from 'node:test';
import assert from 'node:assert/strict';
import { dimensionGeometry, geometrySnapCandidates, instrumentEdges, instrumentLength, moveInstrumentFromPointer, projectToSegment, radiusFromPointer, resizeRulerEndpoint, resizeSetSquare, rotateInstrumentFromPointer, rotatePoint, sampleArc, slideToViewport, snapToAngle, snapToGeometry, snapToGrid, sweepDegrees, toVirtualCentimeters, viewportToSlide, VIRTUAL_CM_SLIDE_UNITS } from '../src/presenter/geometry.mjs';

test('instrument edges are available for ruler and both set squares', () => {
  assert.equal(instrumentLength('ruler'), 640);
  assert.equal(instrumentLength('set-square-45'), 360);
  assert.equal(instrumentEdges('ruler').length, 2);
  const ruler = instrumentEdges('ruler', instrumentLength('ruler'))[0];
  assert.equal(Math.hypot(ruler[1].x - ruler[0].x, ruler[1].y - ruler[0].y), 640);
  assert.equal(instrumentEdges('set-square-45').length, 3);
  assert.equal(instrumentEdges('set-square-30-60').length, 3);
  const diagonal = instrumentEdges('set-square-45').at(-1);
  const undirectedAngle = (edge) => {
    const angle = Math.abs(Math.atan2(edge[1].y - edge[0].y, edge[1].x - edge[0].x)) % Math.PI;
    return Math.min(angle, Math.PI - angle);
  };
  assert.ok(Math.abs(undirectedAngle(diagonal) - Math.PI / 4) < 1e-12);
  const thirtyDegree = instrumentEdges('set-square-30-60').at(-1);
  assert.ok(Math.abs(undirectedAngle(thirtyDegree) - Math.PI / 6) < 1e-12);
});

test('virtual centimetre scale is consistent and zoom independent', () => {
  assert.equal(VIRTUAL_CM_SLIDE_UNITS, 40);
  assert.equal(toVirtualCentimeters(120), 3);
});

test('ruler endpoint resizing anchors the opposite endpoint and preserves orientation', () => {
  const initial = { kind: 'ruler', x: 0, y: 0, rotation: 0, length: 640 };
  const startResized = resizeRulerEndpoint(initial, 'start', { x: -480, y: 200 });
  assert.equal(startResized.x + startResized.length / 2, 320);
  assert.equal(startResized.y, 0);
  assert.equal(startResized.rotation, initial.rotation);
  assert.equal(startResized.length, 800);
  const endResized = resizeRulerEndpoint(initial, 'end', { x: 480, y: -200 });
  assert.equal(endResized.x - endResized.length / 2, -320);
  assert.equal(endResized.rotation, initial.rotation);
  assert.equal(endResized.length, 800);
});

test('set square corner resizing scales the instrument without changing its fixed angles', () => {
  const length = instrumentLength('set-square-30-60');
  const vertices = instrumentEdges('set-square-30-60', length).map((edge) => edge[0]);
  const initial = { kind: 'set-square-30-60', x: 200, y: 100, rotation: 0, length };
  const resized = resizeSetSquare(initial, vertices, 0, { x: -250, y: 280 });
  assert.ok(resized.length > initial.length);
  const scaledEdges = instrumentEdges(resized.kind, resized.length);
  const angles = scaledEdges.map(([start, end]) => Math.atan2(end.y - start.y, end.x - start.x)).map((value) => Math.round(Math.min(Math.abs(value) % Math.PI, Math.PI - Math.abs(value) % Math.PI) * 180 / Math.PI));
  assert.deepEqual(angles.sort((a, b) => a - b), [0, 30, 90]);
});

test('rotation and finite segment projection preserve intended line alignment', () => {
  const rotated = rotatePoint({ x: 10, y: 0 }, Math.PI / 2);
  assert.ok(Math.abs(rotated.x) < 1e-12);
  assert.ok(Math.abs(rotated.y - 10) < 1e-12);
  assert.deepEqual(projectToSegment({ x: 15, y: 2 }, { x: 0, y: 0 }, { x: 10, y: 0 }), { x: 10, y: 0 });
  assert.deepEqual(projectToSegment({ x: 4, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 }), { x: 4, y: 0 });
});

test('instrument move, rotation across the angle wrap, and compass radius use the correct anchors', () => {
  const instrument = { x: 100, y: 80, rotation: 0.4, radius: 90 };
  assert.deepEqual(moveInstrumentFromPointer(instrument, { x: 5, y: 6 }, { x: 15, y: 16 }), { ...instrument, x: 110, y: 90 });
  const start = { x: instrument.x + Math.cos(Math.PI - 0.1), y: instrument.y + Math.sin(Math.PI - 0.1) };
  const end = { x: instrument.x + Math.cos(-Math.PI + 0.1), y: instrument.y + Math.sin(-Math.PI + 0.1) };
  const rotated = rotateInstrumentFromPointer(instrument, start, end);
  assert.ok(Math.abs(rotated.rotation - 0.6) < 1e-12);
  assert.equal(radiusFromPointer({ x: 0, y: 0 }, { x: 30, y: 40 }), 50);
  assert.equal(radiusFromPointer({ x: 0, y: 0 }, { x: 2, y: 2 }), 24);
});

test('angle sweep and arc sampling respect direction and radius', () => {
  assert.equal(sweepDegrees(0, Math.PI / 2, 'clockwise'), 90);
  assert.equal(sweepDegrees(0, Math.PI / 2, 'counterclockwise'), 270);
  const arc = sampleArc({ x: 0, y: 0 }, 5, 0, Math.PI / 2, 'clockwise', 8);
  assert.equal(arc.length, 3);
  assert.deepEqual(arc[0], { x: 5, y: 0 });
  assert.ok(Math.abs(arc.at(-1).x) < 1e-12 && Math.abs(arc.at(-1).y - 5) < 1e-12);
});

test('slide and viewport coordinate conversions are inverse through scroll and scale', () => {
  const viewport = { left: 12, top: 24, scrollLeft: 20, scrollTop: 30, scaleX: 1.5, scaleY: 0.75 };
  const point = { x: 300, y: 200 };
  assert.deepEqual(viewportToSlide(slideToViewport(point, viewport), viewport), point);
});

test('grid and angle snapping use slide coordinates and configured intervals', () => {
  assert.deepEqual(snapToGrid({ x: 76, y: 121 }, 40), { x: 80, y: 120 });
  const snappedAngle = snapToAngle({ x: 100, y: 40 }, { x: 0, y: 0 }, 15);
  assert.ok(Math.abs(Math.atan2(snappedAngle.y, snappedAngle.x) - Math.PI / 12) < 1e-12);
});

test('geometry snapping includes endpoints, midpoints, shape centers, and finite line intersections', () => {
  const marks = [
    { tool: 'line', points: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }] },
    { tool: 'line', points: [{ x: 0.5, y: 0.1 }, { x: 0.5, y: 0.9 }] },
    { tool: 'rectangle', points: [{ x: 0.2, y: 0.2 }, { x: 0.4, y: 0.4 }] },
  ];
  const candidates = geometrySnapCandidates(marks, 1000, 800);
  assert.ok(candidates.some((point) => point.x === 500 && point.y === 400));
  assert.ok(candidates.some((point) => point.x === 300 && point.y === 240));
  assert.deepEqual(snapToGeometry({ x: 504, y: 402 }, candidates, 10), { x: 500, y: 400 });
  assert.deepEqual(snapToGeometry({ x: 700, y: 700 }, candidates, 10), { x: 700, y: 700 });
});

test('dimension geometry offsets the measurement line while retaining exact endpoints', () => {
  const dimension = dimensionGeometry({ x: 0, y: 0 }, { x: 120, y: 0 }, 24);
  assert.deepEqual(dimension, { start: { x: 0, y: 24 }, end: { x: 120, y: 24 }, extensionStart: { x: 0, y: 0 }, extensionEnd: { x: 120, y: 0 } });
});
