import { invoke, isTauri } from '@tauri-apps/api/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { dimensionGeometry, geometrySnapCandidates, INSTRUMENT_KINDS, instrumentEdges, instrumentLength, moveInstrumentFromPointer, normalizeDegrees, projectToSegment, radiusFromPointer, resizeRulerEndpoint, resizeSetSquare, rotateInstrumentFromPointer, rotatePoint, sampleArc, slideToViewport, snapToAngle, snapToGeometry, snapToGrid, toVirtualCentimeters, viewportToSlide, VIRTUAL_CM_SLIDE_UNITS } from '../geometry.mjs';
import type { InstrumentKind } from '../geometry.mjs';
import type { SlideViewportMetrics } from './Presenter';

type DrawingTool = 'pen' | 'pencil' | 'highlighter' | 'eraser' | 'line' | 'rectangle' | 'ellipse' | 'text' | 'dimension' | 'guide';
type Tool = 'interact' | DrawingTool | InstrumentKind;
type MarkTool = DrawingTool | 'arc' | 'angle' | 'sector';
type Point = { x: number; y: number; pressure: number };
type Measurement = { value: number; unit: 'CSS px' | 'cm' | 'degrees' };
type Mark = { id: string; tool: MarkTool; color: string; width: number; size?: number; text?: string; geometry?: { direction: 'clockwise' | 'counterclockwise'; radius?: number; degrees?: number }; measurement?: Measurement; points: Point[] };
type AnnotationDocument = { version: 1; coordinateSpace: 'slide'; slidePath: string; slideIndex: number; marks: Mark[] };
type DraftText = { x: number; y: number; value: string };
type InstrumentState = { kind: InstrumentKind; x: number; y: number; rotation: number; radius: number; length: number; fullCircle: boolean; angleDegrees: number };
type InstrumentAction = 'move' | 'rotate' | 'radius' | 'edge' | 'protractor' | 'compass' | 'resize-start' | 'resize-end' | 'corner' | 'angle' | 'draw';
type InstrumentGesture = { action: InstrumentAction; pointerId: number; start: { x: number; y: number }; initial: InstrumentState; edgeIndex?: number; cornerIndex?: number; startAngle?: number; lastAngle?: number; sweptDegrees?: number; direction?: 'clockwise' | 'counterclockwise'; protractorMode?: 'angle' | 'arc' | 'sector'; draft?: Mark; moved?: boolean };

const TOOL_ORDER: Tool[] = ['interact', 'pen', 'pencil', 'highlighter', 'eraser', 'line', 'rectangle', 'ellipse', 'text', 'dimension', 'guide', 'ruler', 'protractor', 'compass', 'set-square-45', 'set-square-30-60'];
const TOOL_LABELS: Record<Tool, string> = {
  interact: 'Interact', pen: 'Pen', pencil: 'Pencil', highlighter: 'Highlighter', eraser: 'Eraser',
  line: 'Line', rectangle: 'Rectangle', ellipse: 'Ellipse', text: 'Text', ruler: 'Ruler', protractor: 'Protractor', compass: 'Compass',
  'set-square-45': '45° set square', 'set-square-30-60': '30°/60° set square',
  dimension: 'Dimension', guide: 'Construction guide',
};
const COLOR_PRESETS = ['#e63746', '#17212b', '#facc15', '#ffffff'];

function isInstrumentTool(tool: Tool): tool is InstrumentKind {
  return INSTRUMENT_KINDS.includes(tool as InstrumentKind);
}

function ToolIcon({ tool }: { tool: Tool }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, strokeWidth: 1.8 };
  switch (tool) {
    case 'interact': return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} d="M6 3.5 18.5 13l-6.1.8-2.8 5.5L6 3.5Z" /></svg>;
    case 'pen': return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} d="m4 16.8-.8 4 4-.8L19 8.2 15.8 5 4 16.8Z" /><path {...common} d="m14.8 6 3.2 3.2" /></svg>;
    case 'pencil': return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} d="m4 16.8-.8 4 4-.8L18.7 8.5l-3.2-3.2L4 16.8Z" /><path {...common} d="m14.8 6 3.2 3.2M3.8 17l3.2 3.2" /></svg>;
    case 'highlighter': return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} d="m5 15 8.9-9 5.1 5-9 9H5v-5Z" /><path {...common} d="m12 8 5 5M4 21h16" /></svg>;
    case 'eraser': return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} d="m8.2 4.5 11.3 11.3-4.7 4.7H9.3L3 14.9l5.2-10.4Z" /><path {...common} d="m7.4 18 7.7-7.7" /></svg>;
    case 'line': return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} d="M5 19 19 5" /><path {...common} d="M4 20h2M18 4h2" /></svg>;
    case 'rectangle': return <svg viewBox="0 0 24 24" aria-hidden="true"><rect {...common} x="4.5" y="4.5" width="15" height="15" rx="1.5" /></svg>;
    case 'ellipse': return <svg viewBox="0 0 24 24" aria-hidden="true"><circle {...common} cx="12" cy="12" r="7.5" /></svg>;
    case 'text': return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} d="M5 5h14M12 5v14M8.5 19h7" /></svg>;
    case 'dimension': return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} d="M4 7h16M4 7l3-3M4 7l3 3M20 7l-3-3M20 7l-3 3M7 11v8m10-8v8" /></svg>;
    case 'guide': return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} strokeDasharray="2.5 2.5" d="M4 18 20 6" /><circle {...common} cx="4" cy="18" r="1.5" /><circle {...common} cx="20" cy="6" r="1.5" /></svg>;
    case 'ruler': return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} d="M3 17 17 3l4 4L7 21H3v-4Z" /><path {...common} d="m12.5 7.5 4 4M9.5 10.5l2 2M6.5 13.5l2 2" /></svg>;
    case 'protractor': return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} d="M3 19a9 9 0 0 1 18 0H3Z" /><path {...common} d="M12 10v4m-4-3 1.5 3m6.5-3-1.5 3" /></svg>;
    case 'compass': return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} d="m7 4 10 0-2 4-2 12m-2-12-4 12M8 8h8" /><circle {...common} cx="12" cy="8" r="1" /></svg>;
    case 'set-square-45': return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} d="M4 20V4h16L4 20Z" /><path {...common} d="M7 17h3v-3" /></svg>;
    case 'set-square-30-60': return <svg viewBox="0 0 24 24" aria-hidden="true"><path {...common} d="M4 17h16L12 3 4 17Z" /><path {...common} d="M8 16h3v-3" /></svg>;
  }
}

function errorMessage(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  if (typeof cause === 'string') return cause;
  if (cause && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string') return cause.message;
  try { return JSON.stringify(cause) || String(cause); } catch { return String(cause); }
}

const MAX_MARKS = 5000;
const MAX_POINTS_PER_MARK = 20000;
const MAX_TOTAL_POINTS = 100000;

function parseDocument(raw: string | null, path: string, slideIndex: number, viewport: SlideViewportMetrics, canvasWidth: number, canvasHeight: number): { document: AnnotationDocument; migrated: boolean } {
  if (!raw) return { document: { version: 1, coordinateSpace: 'slide', slidePath: path, slideIndex, marks: [] }, migrated: false };
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object') throw new Error('Saved annotation data is invalid.');
  const document = value as Partial<AnnotationDocument>;
  if (document.version !== 1 || document.slidePath !== path || document.slideIndex !== slideIndex || !Array.isArray(document.marks) || document.marks.length > MAX_MARKS) {
    throw new Error('Saved annotations do not match this slide or exceed the supported limits.');
  }
  if (document.coordinateSpace !== undefined && document.coordinateSpace !== 'slide') throw new Error('Saved annotations use an unsupported coordinate space.');
  const tools = new Set<string>(['pen', 'pencil', 'highlighter', 'eraser', 'line', 'rectangle', 'ellipse', 'text', 'arc', 'angle', 'sector', 'dimension', 'guide']);
  for (const mark of document.marks) {
    if (!mark || typeof mark !== 'object' || !tools.has(mark.tool) || typeof mark.id !== 'string' || mark.id.length > 100
      || typeof mark.color !== 'string' || !/^#[\da-f]{6}$/i.test(mark.color)
      || !Number.isFinite(mark.width) || mark.width < 1 || mark.width > 48
      || !Array.isArray(mark.points) || mark.points.length < 1 || mark.points.length > MAX_POINTS_PER_MARK
      || mark.points.some((point) => !point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.pressure)
        || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1 || point.pressure < 0 || point.pressure > 1)
      || mark.tool === 'text' && (typeof mark.text !== 'string' || mark.text.length > 1000)
      || mark.measurement !== undefined && (!mark.measurement || Object.keys(mark.measurement).some((key) => key !== 'value' && key !== 'unit') || !Number.isFinite(mark.measurement.value) || mark.measurement.value < 0 || mark.measurement.value > (mark.measurement.unit === 'degrees' ? 360 : 10000)
        || !(['CSS px', 'cm', 'degrees'] as string[]).includes(mark.measurement.unit)
        || mark.measurement.unit === 'CSS px' && mark.tool !== 'line'
        || mark.measurement.unit === 'cm' && !['line', 'ellipse', 'arc', 'dimension'].includes(mark.tool)
        || mark.measurement.unit === 'degrees' && !['arc', 'angle', 'sector'].includes(mark.tool))
      || mark.tool === 'dimension' && mark.measurement?.unit !== 'cm'
      || ['line', 'rectangle', 'ellipse', 'dimension', 'guide'].includes(mark.tool) && mark.points.length !== 2
      || mark.tool === 'text' && mark.points.length !== 1
      || ['arc', 'angle', 'sector'].includes(mark.tool) && (mark.points.length !== 3 || !mark.geometry || !['clockwise', 'counterclockwise'].includes(mark.geometry.direction)
        || Object.keys(mark.geometry ?? {}).some((key) => !['direction', 'radius', 'degrees'].includes(key))
        || mark.geometry.radius !== undefined && (!Number.isFinite(mark.geometry.radius) || mark.geometry.radius < 1 || mark.geometry.radius > 5000)
        || mark.geometry.degrees !== undefined && (!Number.isFinite(mark.geometry.degrees) || mark.geometry.degrees <= 0 || mark.geometry.degrees > 360)
        || mark.tool === 'angle' && mark.geometry.radius === undefined
        || mark.tool === 'sector' && (mark.geometry.radius === undefined || mark.geometry.degrees === undefined))
      || !['arc', 'angle', 'sector'].includes(mark.tool) && mark.geometry !== undefined) {
      throw new Error('Saved annotation data contains an unsupported mark.');
    }
  }
  if (document.marks.reduce((total, mark) => total + mark.points.length, 0) > MAX_TOTAL_POINTS) throw new Error('Saved annotation document exceeds the supported point limit.');
  const marks = document.coordinateSpace === 'slide' ? document.marks : document.marks.map((mark) => ({
    ...mark,
    points: mark.points.map((point) => ({
      ...point,
      x: Math.min(1, Math.max(0, ((point.x * canvasWidth - viewport.left) / viewport.scaleX + viewport.scrollLeft) / viewport.contentWidth)),
      y: Math.min(1, Math.max(0, ((point.y * canvasHeight - viewport.top) / viewport.scaleY + viewport.scrollTop) / viewport.contentHeight)),
    })),
  }));
  return { document: { version: 1, coordinateSpace: 'slide', slidePath: path, slideIndex, marks }, migrated: document.coordinateSpace !== 'slide' };
}

function pressureOf(event: PointerEvent): number {
  return event.pointerType === 'mouse' ? 0.5 : Math.max(0.1, Math.min(1, event.pressure || 0.5));
}

function drawMark(context: CanvasRenderingContext2D, mark: Mark, viewport: SlideViewportMetrics): void {
  if (mark.points.length < 1) return;
  const slidePoints = mark.points.map((point) => ({ x: point.x * viewport.contentWidth, y: point.y * viewport.contentHeight }));
  const points = slidePoints.map((point) => slideToViewport(point, viewport));
  context.save();
  context.globalCompositeOperation = mark.tool === 'eraser' ? 'destination-out' : 'source-over';
  context.globalAlpha = mark.tool === 'highlighter' ? 0.28 : mark.tool === 'pencil' ? 0.7 : 1;
  context.strokeStyle = mark.color;
  context.fillStyle = mark.color;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  const slideScale = (viewport.scaleX + viewport.scaleY) / 2;

  if (mark.tool === 'text') {
    context.font = `${(mark.size ?? 26) * slideScale}px Segoe UI, Arial, sans-serif`;
    context.textBaseline = 'top';
    context.fillText(mark.text ?? '', points[0].x, points[0].y, Math.max(1, viewport.width * viewport.scaleX - points[0].x + viewport.left));
  } else if (mark.tool === 'arc' || mark.tool === 'angle' || mark.tool === 'sector') {
    const center = slidePoints[0];
    const start = slidePoints[1];
    const end = slidePoints[2];
    const startAngle = Math.atan2(start.y - center.y, start.x - center.x);
    const endAngle = Math.atan2(end.y - center.y, end.x - center.x);
    const radius = mark.tool === 'arc' ? Math.hypot(start.x - center.x, start.y - center.y) : Math.min(mark.geometry?.radius ?? 64, Math.hypot(start.x - center.x, start.y - center.y) * 0.45);
    context.lineWidth = mark.width * slideScale;
    context.beginPath();
    if (mark.tool === 'angle' || mark.tool === 'sector') {
      context.moveTo(points[0].x, points[0].y);
      context.lineTo(points[1].x, points[1].y);
      context.moveTo(points[0].x, points[0].y);
      context.lineTo(points[2].x, points[2].y);
    }
    const arcPoints = sampleArc(center, radius, startAngle, endAngle, mark.geometry?.direction ?? 'clockwise', 48).map((point) => slideToViewport(point, viewport));
    context.moveTo(mark.tool === 'sector' ? points[0].x : arcPoints[0].x, mark.tool === 'sector' ? points[0].y : arcPoints[0].y);
    if (mark.tool === 'sector') context.lineTo(arcPoints[0].x, arcPoints[0].y);
    for (const point of arcPoints.slice(1)) context.lineTo(point.x, point.y);
    if (mark.tool === 'sector') {
      context.closePath();
      context.globalAlpha = 0.18;
      context.fill();
      context.globalAlpha = 1;
      context.beginPath();
      context.moveTo(points[0].x, points[0].y);
      context.lineTo(arcPoints[0].x, arcPoints[0].y);
      for (const point of arcPoints.slice(1)) context.lineTo(point.x, point.y);
      context.lineTo(points[0].x, points[0].y);
    }
    context.stroke();
    if (mark.measurement?.unit === 'degrees') {
      const label = `${mark.measurement.value.toFixed(mark.measurement.value % 1 ? 1 : 0)}°`;
      const labelPoint = arcPoints[Math.max(0, Math.floor(arcPoints.length / 2))];
      context.font = '600 15px Segoe UI, Arial, sans-serif';
      context.textBaseline = 'middle';
      context.lineWidth = 4;
      context.strokeStyle = 'rgba(255,255,255,.96)';
      context.strokeText(label, labelPoint.x + 8, labelPoint.y - 8);
      context.fillStyle = '#122232';
      context.fillText(label, labelPoint.x + 8, labelPoint.y - 8);
    }
    if (mark.tool === 'arc' && mark.geometry?.radius && mark.measurement?.unit === 'degrees') {
      const label = `r ${toVirtualCentimeters(mark.geometry.radius).toFixed(2)} cm`;
      const labelPoint = arcPoints[Math.max(0, Math.floor(arcPoints.length / 2))];
      context.font = '600 14px Segoe UI, Arial, sans-serif';
      context.textBaseline = 'top';
      context.lineWidth = 4;
      context.strokeStyle = 'rgba(255,255,255,.96)';
      context.strokeText(label, labelPoint.x + 8, labelPoint.y + 8);
      context.fillStyle = '#122232';
      context.fillText(label, labelPoint.x + 8, labelPoint.y + 8);
    }
  } else if (['line', 'rectangle', 'ellipse', 'dimension', 'guide'].includes(mark.tool)) {
    const start = points[0];
    const end = points.at(-1) ?? start;
    context.lineWidth = mark.width * slideScale;
    context.beginPath();
    if (mark.tool === 'dimension') {
      const dimensionEnd = slidePoints[1] ?? slidePoints[0];
      const dimension = dimensionGeometry(slidePoints[0], dimensionEnd, 24);
      const dimStart = slideToViewport(dimension.start, viewport);
      const dimEnd = slideToViewport(dimension.end, viewport);
      const extensionStart = slideToViewport(dimension.extensionStart, viewport);
      const extensionEnd = slideToViewport(dimension.extensionEnd, viewport);
      context.moveTo(extensionStart.x, extensionStart.y);
      context.lineTo(dimStart.x, dimStart.y);
      context.moveTo(extensionEnd.x, extensionEnd.y);
      context.lineTo(dimEnd.x, dimEnd.y);
      context.moveTo(dimStart.x, dimStart.y);
      context.lineTo(dimEnd.x, dimEnd.y);
      context.stroke();
      const angle = Math.atan2(dimEnd.y - dimStart.y, dimEnd.x - dimStart.x);
      const arrowSize = 9 * slideScale;
      for (const [tip, sign] of [[dimStart, 1], [dimEnd, -1]] as const) {
        const baseAngle = angle + (sign < 0 ? Math.PI : 0);
        context.beginPath();
        context.moveTo(tip.x, tip.y);
        context.lineTo(tip.x + Math.cos(baseAngle + 0.45) * arrowSize, tip.y + Math.sin(baseAngle + 0.45) * arrowSize);
        context.lineTo(tip.x + Math.cos(baseAngle - 0.45) * arrowSize, tip.y + Math.sin(baseAngle - 0.45) * arrowSize);
        context.closePath();
        context.fill();
      }
      const lengthCm = toVirtualCentimeters(Math.hypot(dimensionEnd.x - slidePoints[0].x, dimensionEnd.y - slidePoints[0].y));
      const label = `${lengthCm.toFixed(2)} cm`;
      context.font = '600 14px Segoe UI, Arial, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'bottom';
      context.lineWidth = 4;
      context.strokeStyle = 'rgba(255,255,255,.96)';
      context.strokeText(label, (dimStart.x + dimEnd.x) / 2, (dimStart.y + dimEnd.y) / 2 - 5);
      context.fillStyle = mark.color;
      context.fillText(label, (dimStart.x + dimEnd.x) / 2, (dimStart.y + dimEnd.y) / 2 - 5);
    } else if (mark.tool === 'line' || mark.tool === 'guide') {
      if (mark.tool === 'guide') context.setLineDash([8 * slideScale, 6 * slideScale]);
      context.moveTo(start.x, start.y);
      context.lineTo(end.x, end.y);
      context.stroke();
    } else if (mark.tool === 'rectangle') {
      context.rect(start.x, start.y, end.x - start.x, end.y - start.y);
      context.stroke();
    } else {
      context.ellipse((start.x + end.x) / 2, (start.y + end.y) / 2, Math.abs(end.x - start.x) / 2, Math.abs(end.y - start.y) / 2, 0, 0, Math.PI * 2);
      context.stroke();
    }
    if (mark.tool === 'line' && mark.measurement) {
      const label = mark.measurement.unit === 'cm' ? `${mark.measurement.value.toFixed(2)} cm` : `${mark.measurement.value.toFixed(1)} CSS px`;
      const labelPoint = points[1] ?? start;
      context.font = '600 14px Segoe UI, Arial, sans-serif';
      context.textBaseline = 'bottom';
      context.lineWidth = 4;
      context.strokeStyle = 'rgba(255,255,255,.96)';
      context.strokeText(label, labelPoint.x + 8, labelPoint.y - 8);
      context.fillStyle = '#122232';
      context.fillText(label, labelPoint.x + 8, labelPoint.y - 8);
    }
    if (mark.tool === 'ellipse' && mark.measurement?.unit === 'cm') {
      const label = `r ${mark.measurement.value.toFixed(2)} cm`;
      context.font = '600 15px Segoe UI, Arial, sans-serif';
      context.textBaseline = 'bottom';
      context.lineWidth = 4;
      context.strokeStyle = 'rgba(255,255,255,.96)';
      context.strokeText(label, points[1].x + 8, points[1].y - 8);
      context.fillStyle = '#122232';
      context.fillText(label, points[1].x + 8, points[1].y - 8);
    }
  } else {
    const effectiveWidth = mark.width * (mark.tool === 'highlighter' ? 2.5 : mark.tool === 'pencil' ? 0.75 : 1);
    if (points.length === 1) {
      context.beginPath();
      context.arc(points[0].x, points[0].y, Math.max(0.5, effectiveWidth * slideScale * (mark.points[0].pressure ?? 0.5) / 2), 0, Math.PI * 2);
      context.fill();
    } else {
      for (let index = 1; index < points.length; index += 1) {
        const before = points[index - 1];
        const after = points[index];
      context.lineWidth = effectiveWidth * slideScale * ((mark.points[index - 1].pressure + mark.points[index].pressure) / 2);
        context.beginPath();
        context.moveTo(before.x, before.y);
        context.lineTo(after.x, after.y);
        context.stroke();
      }
    }
  }
  context.restore();
}

function geometryPreviewPath(mark: Mark, viewport: SlideViewportMetrics): string {
  const points = mark.points.map((point) => ({ x: point.x * viewport.contentWidth, y: point.y * viewport.contentHeight }));
  const pathFromPoints = (pathPoints: { x: number; y: number }[]) => pathPoints.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ');
  if (mark.tool === 'line') {
    const start = slideToViewport(points[0], viewport);
    const end = slideToViewport(points[1], viewport);
    return `M ${start.x} ${start.y} L ${end.x} ${end.y}`;
  }
  let center: { x: number; y: number };
  let pathPoints: { x: number; y: number }[];
  if (mark.tool === 'ellipse') {
    center = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
    const rx = Math.abs(points[1].x - points[0].x) / 2;
    const ry = Math.abs(points[1].y - points[0].y) / 2;
    pathPoints = Array.from({ length: 49 }, (_, index) => {
      const angle = index / 48 * Math.PI * 2;
      return slideToViewport({ x: center.x + Math.cos(angle) * rx, y: center.y + Math.sin(angle) * ry }, viewport);
    });
  } else {
    center = points[0];
    const start = points[1];
    const end = points[2];
    const startAngle = Math.atan2(start.y - center.y, start.x - center.x);
    const endAngle = Math.atan2(end.y - center.y, end.x - center.x);
    const radius = mark.tool === 'arc' ? Math.hypot(start.x - center.x, start.y - center.y) : mark.geometry?.radius ?? Math.min(64, Math.hypot(start.x - center.x, start.y - center.y) * 0.45);
    if (mark.tool === 'angle' || mark.tool === 'sector') {
      const vertex = slideToViewport(center, viewport);
      const rays = `M ${vertex.x} ${vertex.y} L ${slideToViewport(start, viewport).x} ${slideToViewport(start, viewport).y} M ${vertex.x} ${vertex.y} L ${slideToViewport(end, viewport).x} ${slideToViewport(end, viewport).y}`;
      const arc = pathFromPoints(sampleArc(center, radius, startAngle, endAngle, mark.geometry?.direction ?? 'clockwise', 48).map((point) => slideToViewport(point, viewport)));
      return mark.tool === 'sector' ? `${rays} ${arc} L ${vertex.x} ${vertex.y} Z` : `${rays} ${arc}`;
    }
    pathPoints = sampleArc(center, radius, startAngle, endAngle, mark.geometry?.direction ?? 'clockwise', 48).map((point) => slideToViewport(point, viewport));
  }
  return pathFromPoints(pathPoints);
}

export function AnnotationLayer({ slidePath, slideIndex, viewport }: { slidePath: string; slideIndex: number; viewport: SlideViewportMetrics | null }) {
  const identity = useMemo(() => `${slidePath}\0${slideIndex}`, [slidePath, slideIndex]);
  const layerRef = useRef<HTMLDivElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const instrumentPreviewRef = useRef<SVGPathElement>(null);
  const activeMarkRef = useRef<Mark | null>(null);
  const instrumentSvgRef = useRef<SVGGElement>(null);
  const instrumentReadoutRef = useRef<SVGTextElement>(null);
  const protractorReadoutRef = instrumentReadoutRef;
  const rulerReadoutRef = useRef<SVGTextElement>(null);
  const compassRadiusReadoutRef = useRef<SVGTextElement>(null);
  const alignmentGuidesRef = useRef<SVGPathElement>(null);
  const instrumentRef = useRef<InstrumentState | null>(null);
  const instrumentRenderFrameRef = useRef(0);
  const pendingInstrumentRenderRef = useRef<InstrumentState | null>(null);
  const instrumentGestureRef = useRef<InstrumentGesture | null>(null);
  const pointLimitRef = useRef(MAX_POINTS_PER_MARK);
  const sizeRef = useRef({ width: 0, height: 0, pixelRatio: 1 });
  const viewportRef = useRef<SlideViewportMetrics | null>(viewport);
  const previewAllocatedRef = useRef(false);
  const marksRef = useRef<Mark[]>([]);
  const undoRef = useRef<Mark[][]>([]);
  const redoRef = useRef<Mark[][]>([]);
  const historyBySlideRef = useRef(new Map<string, { undo: Mark[][]; redo: Mark[][] }>());
  const loadedIdentityRef = useRef('');
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const canUndoRef = useRef(false);
  const canRedoRef = useRef(false);
  const undoActionRef = useRef<() => void>(() => undefined);
  const redoActionRef = useRef<() => void>(() => undefined);
  const [tool, setTool] = useState<Tool>('interact');
  const [color, setColor] = useState('#e63746');
  const [width, setWidth] = useState(3);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [instrument, setInstrument] = useState<InstrumentState | null>(null);
  const [protractorMode, setProtractorMode] = useState<'angle' | 'arc' | 'sector'>('angle');
  const [instrumentAngleDraft, setInstrumentAngleDraft] = useState('0');
  const [protractorAngleDraft, setProtractorAngleDraft] = useState('90');
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);
  const [draftText, setDraftText] = useState<DraftText | null>(null);
  const [status, setStatus] = useState('');
  const [collapsed, setCollapsed] = useState(true);
  const [dockHost, setDockHost] = useState<HTMLElement | null>(null);
  const [gridVisible, setGridVisible] = useState(false);
  const [gridSpacing, setGridSpacing] = useState(VIRTUAL_CM_SLIDE_UNITS);
  const [snapGridEnabled, setSnapGridEnabled] = useState(false);
  const [snapAnglesEnabled, setSnapAnglesEnabled] = useState(false);
  const [snapGeometryEnabled, setSnapGeometryEnabled] = useState(false);
  const showsColor = tool !== 'interact' && tool !== 'eraser';
  const showsWidth = ['pen', 'pencil', 'highlighter', 'line', 'rectangle', 'ellipse', 'dimension', 'guide', 'ruler', 'protractor', 'compass', 'set-square-45', 'set-square-30-60'].includes(tool);
  const eraserSize = Math.max(8, width * 3);

  useEffect(() => {
    if (!instrument) return;
    setInstrumentAngleDraft(String(Math.round(normalizeDegrees(instrument.rotation * 180 / Math.PI) * 10) / 10));
    setProtractorAngleDraft(String(Math.round(instrument.angleDegrees * 10) / 10));
  }, [instrument?.rotation, instrument?.angleDegrees, instrument]);

  useEffect(() => {
    setDockHost(document.getElementById('presenter-dock-host'));
  }, []);

  useEffect(() => () => {
    if (instrumentRenderFrameRef.current) cancelAnimationFrame(instrumentRenderFrameRef.current);
  }, []);

  canUndoRef.current = undoCount > 0;
  canRedoRef.current = redoCount > 0;
  marksRef.current = marks;
  viewportRef.current = viewport;
  instrumentRef.current = instrument;

  const canvasViewport = useCallback((): SlideViewportMetrics => viewportRef.current ?? {
    entryPath: '', deckIndex: slideIndex, left: 0, top: 0, width: sizeRef.current.width, height: sizeRef.current.height, scaleX: 1, scaleY: 1,
    scrollLeft: 0, scrollTop: 0, contentWidth: sizeRef.current.width, contentHeight: sizeRef.current.height,
  }, [slideIndex]);
  const draftView = canvasViewport();
  const draftPosition = draftText ? {
    left: `${draftView.left + (draftText.x * draftView.contentWidth - draftView.scrollLeft) * draftView.scaleX}px`,
    top: `${draftView.top + (draftText.y * draftView.contentHeight - draftView.scrollTop) * draftView.scaleY}px`,
  } : undefined;

  const paintAll = useCallback((items = marksRef.current) => {
    const canvas = inkRef.current;
    const { width: cssWidth, height: cssHeight, pixelRatio } = sizeRef.current;
    const context = canvas?.getContext('2d', { alpha: true });
    if (!context || !canvas) return;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, cssWidth, cssHeight);
    for (const mark of items) drawMark(context, mark, canvasViewport());
  }, [canvasViewport]);

  const clearPreview = useCallback(() => {
    instrumentPreviewRef.current?.setAttribute('d', '');
    if (rulerReadoutRef.current) rulerReadoutRef.current.setAttribute('visibility', 'hidden');
    const canvas = previewRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const { width: cssWidth, height: cssHeight, pixelRatio } = sizeRef.current;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, cssWidth, cssHeight);
  }, []);

  const allocatePreview = useCallback(() => {
    const canvas = previewRef.current;
    if (!canvas) return;
    const { width: cssWidth, height: cssHeight, pixelRatio } = sizeRef.current;
    canvas.width = Math.max(1, Math.round(cssWidth * pixelRatio));
    canvas.height = Math.max(1, Math.round(cssHeight * pixelRatio));
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    previewAllocatedRef.current = true;
  }, []);

  const releasePreview = useCallback(() => {
    const canvas = previewRef.current;
    if (!canvas) return;
    canvas.width = 1;
    canvas.height = 1;
    previewAllocatedRef.current = false;
  }, []);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const resize = () => {
      const rect = { width: layer.offsetWidth, height: layer.offsetHeight };
      const pixelRatio = Math.min(1.5, Math.max(1, window.devicePixelRatio || 1));
      sizeRef.current = { width: rect.width, height: rect.height, pixelRatio };
      const canvas = inkRef.current;
      if (canvas) {
        canvas.width = Math.max(1, Math.round(rect.width * pixelRatio));
        canvas.height = Math.max(1, Math.round(rect.height * pixelRatio));
        canvas.style.width = `${rect.width}px`;
        canvas.style.height = `${rect.height}px`;
      }
      if (previewAllocatedRef.current) allocatePreview();
      else if (previewRef.current) { previewRef.current.width = 1; previewRef.current.height = 1; }
      paintAll();
      clearPreview();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(layer);
    resize();
    return () => observer.disconnect();
  }, [paintAll, clearPreview, allocatePreview]);

  useEffect(() => {
    const gesture = instrumentGestureRef.current;
    if (gesture && layerRef.current?.hasPointerCapture(gesture.pointerId)) layerRef.current.releasePointerCapture(gesture.pointerId);
    instrumentGestureRef.current = null;
    instrumentRef.current = null;
    setInstrument(null);
    activeMarkRef.current = null;
    clearPreview();
    releasePreview();
  }, [identity, clearPreview, releasePreview]);

  useEffect(() => {
    return () => {
      const previousIdentity = loadedIdentityRef.current;
      if (!previousIdentity) return;
      historyBySlideRef.current.delete(previousIdentity);
      historyBySlideRef.current.set(previousIdentity, { undo: undoRef.current, redo: redoRef.current });
      while (historyBySlideRef.current.size > 20) {
        const oldest = historyBySlideRef.current.keys().next().value;
        if (oldest === undefined) break;
        historyBySlideRef.current.delete(oldest);
      }
    };
  }, [identity]);

  useEffect(() => {
    let current = true;
    setMarks([]);
    marksRef.current = [];
    undoRef.current = [];
    redoRef.current = [];
    setUndoCount(0);
    setRedoCount(0);
    setDraftText(null);
    loadedIdentityRef.current = '';
    paintAll([]);
    if (!isTauri()) {
      setStatus('Annotation storage is available in the ClassroomStudio desktop app.');
      return () => { current = false; };
    }
    if (!viewport || viewport.deckIndex !== slideIndex) {
      setStatus('Loading slide position…');
      return () => { current = false; };
    }
    setStatus('Loading annotations…');
    saveQueueRef.current.catch(() => undefined).then(() =>
      invoke<string | null>('read_annotation_document', { relativePath: slidePath, slideIndex }),
    )
      .then((raw) => {
        if (!current) return;
        const parsed = parseDocument(raw, slidePath, slideIndex, viewport, sizeRef.current.width, sizeRef.current.height);
        const document = parsed.document;
        marksRef.current = document.marks;
        setMarks(document.marks);
        const history = historyBySlideRef.current.get(identity);
        undoRef.current = history?.undo ?? [];
        redoRef.current = history?.redo ?? [];
        historyBySlideRef.current.delete(identity);
        historyBySlideRef.current.set(identity, { undo: undoRef.current, redo: redoRef.current });
        setUndoCount(undoRef.current.length);
        setRedoCount(redoRef.current.length);
        loadedIdentityRef.current = identity;
        if (parsed.migrated) {
          setStatus('Updating saved annotation coordinates…');
          const content = JSON.stringify(document);
          saveQueueRef.current = saveQueueRef.current.catch(() => undefined).then(() =>
            invoke('save_annotation_document', { relativePath: slidePath, slideIndex, content }),
          ).then(() => { if (current && loadedIdentityRef.current === identity) setStatus(''); })
            .catch((cause: unknown) => { if (current && loadedIdentityRef.current === identity) setStatus(`Could not update saved annotation positions: ${errorMessage(cause)}`); });
        } else setStatus('');
      })
      .catch((cause) => {
        if (current) setStatus(`Could not load annotations for ${slidePath} (slide ${slideIndex}): ${errorMessage(cause)}`);
      });
    return () => { current = false; };
  }, [identity, slidePath, slideIndex, paintAll, viewport?.deckIndex]);

  useEffect(() => { paintAll(marks); }, [marks, viewport, paintAll]);

  const persist = useCallback((next: Mark[]) => {
    if (!isTauri() || loadedIdentityRef.current !== identity) return;
    const document: AnnotationDocument = { version: 1, coordinateSpace: 'slide', slidePath, slideIndex, marks: next };
    const content = JSON.stringify(document);
    saveQueueRef.current = saveQueueRef.current.catch(() => undefined).then(() =>
      invoke('save_annotation_document', { relativePath: slidePath, slideIndex, content }),
    ).then(() => { if (loadedIdentityRef.current === identity) setStatus('Saved'); })
      .catch((cause: unknown) => { if (loadedIdentityRef.current === identity) setStatus(`Could not save annotations for ${slidePath} (slide ${slideIndex}): ${errorMessage(cause)}`); });
  }, [identity, slidePath, slideIndex]);

  const commitMarks = useCallback((next: Mark[], recordUndo = true) => {
    if (recordUndo) {
      undoRef.current = [...undoRef.current, marksRef.current].slice(-100);
      redoRef.current = [];
      setUndoCount(undoRef.current.length);
      setRedoCount(0);
    }
    marksRef.current = next;
    setMarks(next);
    persist(next);
  }, [persist]);

  const undo = useCallback(() => {
    if (!undoRef.current.length) return;
    redoRef.current = [...redoRef.current, marksRef.current].slice(-100);
    const next = undoRef.current.pop() ?? [];
    setUndoCount(undoRef.current.length);
    setRedoCount(redoRef.current.length);
    marksRef.current = next;
    setMarks(next);
    persist(next);
  }, [persist]);

  const redo = useCallback(() => {
    if (!redoRef.current.length) return;
    undoRef.current = [...undoRef.current, marksRef.current].slice(-100);
    const next = redoRef.current.pop() ?? [];
    setUndoCount(undoRef.current.length);
    setRedoCount(redoRef.current.length);
    marksRef.current = next;
    setMarks(next);
    persist(next);
  }, [persist]);

  undoActionRef.current = undo;
  redoActionRef.current = redo;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (event.key.toLowerCase() === 'z') {
        if (event.shiftKey ? !canRedoRef.current : !canUndoRef.current) return;
        event.preventDefault();
        if (event.shiftKey) redoActionRef.current(); else undoActionRef.current();
      } else if (event.key.toLowerCase() === 'y') {
        if (!canRedoRef.current) return;
        event.preventDefault();
        redoActionRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const pointFromEvent = (event: PointerEvent): Point | null => {
    const layer = layerRef.current;
    const rect = layer?.getBoundingClientRect();
    if (!layer || !rect || rect.width < 1 || rect.height < 1) return null;
    const view = canvasViewport();
    const scaleX = rect.width / Math.max(1, layer.offsetWidth);
    const scaleY = rect.height / Math.max(1, layer.offsetHeight);
    const localX = (event.clientX - rect.left) / scaleX;
    const localY = (event.clientY - rect.top) / scaleY;
    const slidePoint = viewportToSlide({ x: localX, y: localY }, view);
    return {
      x: Math.min(1, Math.max(0, slidePoint.x / view.contentWidth)),
      y: Math.min(1, Math.max(0, slidePoint.y / view.contentHeight)),
      pressure: pressureOf(event),
    };
  };

  const toSlidePoint = (point: Point) => ({ x: point.x * canvasViewport().contentWidth, y: point.y * canvasViewport().contentHeight });
  const toMarkPoint = (point: { x: number; y: number }): Point => ({
    x: Math.min(1, Math.max(0, point.x / canvasViewport().contentWidth)),
    y: Math.min(1, Math.max(0, point.y / canvasViewport().contentHeight)),
    pressure: 1,
  });
  const geometryCandidates = useMemo(() => geometrySnapCandidates(marks, viewport?.contentWidth ?? sizeRef.current.width, viewport?.contentHeight ?? sizeRef.current.height), [marks, viewport?.contentWidth, viewport?.contentHeight]);
  const clearAlignmentGuides = () => alignmentGuidesRef.current?.setAttribute('d', '');
  const snapPoint = (point: { x: number; y: number }, anchor?: { x: number; y: number }) => {
    let result = { ...point };
    const view = canvasViewport();
    let geometryMatched = false;
    if (snapGeometryEnabled) {
      const candidate = snapToGeometry(result, geometryCandidates, 12 / Math.max(0.1, (view.scaleX + view.scaleY) / 2));
      geometryMatched = candidate.x !== result.x || candidate.y !== result.y;
      result = candidate;
    }
    if (!geometryMatched && anchor && snapAnglesEnabled) result = snapToAngle(result, anchor, 15);
    else if (!geometryMatched && snapGridEnabled) result = snapToGrid(result, gridSpacing);
    result = { x: Math.min(view.contentWidth, Math.max(0, result.x)), y: Math.min(view.contentHeight, Math.max(0, result.y)) };
    if (geometryMatched) {
      const screen = slideToViewport(result, view);
      const visibleRight = Math.min(sizeRef.current.width, view.left + (view.contentWidth - view.scrollLeft) * view.scaleX);
      const visibleBottom = Math.min(sizeRef.current.height, view.top + (view.contentHeight - view.scrollTop) * view.scaleY);
      alignmentGuidesRef.current?.setAttribute('d', `M ${screen.x} ${view.top} V ${visibleBottom} M ${view.left} ${screen.y} H ${visibleRight}`);
    } else clearAlignmentGuides();
    return result;
  };
  const getInstrumentScreenScale = () => {
    const layerBounds = layerRef.current?.getBoundingClientRect();
    const outerScaleX = layerBounds ? layerBounds.width / Math.max(1, layerRef.current?.offsetWidth ?? 1) : 1;
    const outerScaleY = layerBounds ? layerBounds.height / Math.max(1, layerRef.current?.offsetHeight ?? 1) : 1;
    const view = canvasViewport();
    return Math.max(0.1, Math.min(outerScaleX * view.scaleX, outerScaleY * view.scaleY));
  };
  const instrumentTransform = (value: InstrumentState, view = canvasViewport()) => {
    const center = slideToViewport({ x: value.x, y: value.y }, view);
    return `translate(${center.x} ${center.y}) scale(${view.scaleX} ${view.scaleY}) rotate(${value.rotation * 180 / Math.PI})`;
  };
  const updateTemporaryInstrument = (value: InstrumentState) => {
    instrumentRef.current = value;
    pendingInstrumentRenderRef.current = value;
    if (!instrumentRenderFrameRef.current) instrumentRenderFrameRef.current = requestAnimationFrame(() => {
      instrumentRenderFrameRef.current = 0;
      const pending = pendingInstrumentRenderRef.current;
      if (pending) setInstrument(pending);
    });
    if (instrumentSvgRef.current) instrumentSvgRef.current.setAttribute('transform', instrumentTransform(value));
    if (compassRadiusReadoutRef.current) {
      compassRadiusReadoutRef.current.textContent = `r = ${toVirtualCentimeters(value.radius).toFixed(2)} cm`;
      compassRadiusReadoutRef.current.setAttribute('x', String(value.radius * 0.52));
    }
    if (protractorReadoutRef.current) protractorReadoutRef.current.textContent = `${value.angleDegrees.toFixed(value.angleDegrees % 1 ? 1 : 0)}°`;
  };
  const flushInstrumentRender = (value: InstrumentState) => {
    if (instrumentRenderFrameRef.current) cancelAnimationFrame(instrumentRenderFrameRef.current);
    instrumentRenderFrameRef.current = 0;
    pendingInstrumentRenderRef.current = null;
    instrumentRef.current = value;
    setInstrument(value);
  };
  const paintPreviewMark = (mark: Mark) => {
    const preview = instrumentPreviewRef.current;
    preview?.setAttribute('d', geometryPreviewPath(mark, canvasViewport()));
    preview?.setAttribute('stroke', mark.color);
    preview?.setAttribute('fill', mark.tool === 'sector' ? mark.color : 'none');
    preview?.setAttribute('fill-opacity', mark.tool === 'sector' ? '0.18' : '0');
    preview?.setAttribute('stroke-width', String(mark.width * (canvasViewport().scaleX + canvasViewport().scaleY) / 2));
  };
  const makeMark = (selectedTool: MarkTool, point: Point): Mark => ({
    id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
    tool: selectedTool,
    color,
    width: selectedTool === 'eraser' ? Math.max(8, width * 3) : width,
    points: [point],
  });

  const makeGeometryMark = (kind: 'line' | 'ellipse' | 'arc' | 'angle' | 'sector', points: { x: number; y: number }[], direction?: 'clockwise' | 'counterclockwise', radius?: number, degrees?: number, measurement?: Measurement): Mark => ({
    id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
    tool: kind,
    color,
    width,
    ...(direction ? { geometry: { direction, ...(radius ? { radius } : {}), ...(degrees ? { degrees } : {}) } } : {}),
    ...(measurement ? { measurement } : {}),
    points: points.map(toMarkPoint),
  });

  const updateInstrumentGesture = (gesture: InstrumentGesture, point: { x: number; y: number }) => {
    const distanceFromStart = Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y);
    if (distanceFromStart > 5) gesture.moved = true;
    if (gesture.action === 'move') {
      updateTemporaryInstrument(moveInstrumentFromPointer(gesture.initial, gesture.start, point));
      return;
    }
    if (gesture.action === 'rotate') {
      updateTemporaryInstrument(rotateInstrumentFromPointer(gesture.initial, gesture.start, point));
      return;
    }
    if (gesture.action === 'radius') {
      if (gesture.initial.kind === 'compass') {
        const direction = rotatePoint({ x: 1, y: 0 }, gesture.initial.rotation);
        const projected = (point.x - gesture.initial.x) * direction.x + (point.y - gesture.initial.y) * direction.y;
        const screenOffset = 44 / getInstrumentScreenScale();
        updateTemporaryInstrument({ ...gesture.initial, radius: Math.max(4 * VIRTUAL_CM_SLIDE_UNITS, Math.min(40 * VIRTUAL_CM_SLIDE_UNITS, projected - screenOffset)) });
      } else {
        const screenOffset = gesture.initial.kind === 'protractor' ? 44 / getInstrumentScreenScale() : 0;
        updateTemporaryInstrument({ ...gesture.initial, radius: radiusFromPointer(gesture.initial, point, VIRTUAL_CM_SLIDE_UNITS + screenOffset, 40 * VIRTUAL_CM_SLIDE_UNITS + screenOffset) - screenOffset });
      }
      return;
    }
    if (gesture.action === 'resize-start' || gesture.action === 'resize-end') {
      const direction = rotatePoint({ x: 1, y: 0 }, gesture.initial.rotation);
      const offset = 44 / getInstrumentScreenScale() * (gesture.action === 'resize-start' ? 1 : -1);
      const adjustedPoint = { x: point.x + direction.x * offset, y: point.y + direction.y * offset };
      updateTemporaryInstrument(resizeRulerEndpoint(gesture.initial, gesture.action === 'resize-start' ? 'start' : 'end', adjustedPoint));
      return;
    }
    if (gesture.action === 'corner') {
      const vertices = instrumentEdges(gesture.initial.kind, gesture.initial.length).map((edge) => edge[0]);
      updateTemporaryInstrument(resizeSetSquare(gesture.initial, vertices, gesture.cornerIndex ?? 0, point));
      return;
    }
    if (gesture.action === 'angle') {
      const screenAngle = Math.atan2(point.y - gesture.initial.y, point.x - gesture.initial.x);
      const angle = normalizeDegrees((gesture.initial.rotation - screenAngle) * 180 / Math.PI);
      updateTemporaryInstrument({ ...gesture.initial, angleDegrees: gesture.initial.kind === 'protractor' && !gesture.initial.fullCircle ? Math.min(180, angle) : angle });
      return;
    }
    if (gesture.action === 'edge') {
      const edge = instrumentEdges(gesture.initial.kind, gesture.initial.length)[gesture.edgeIndex ?? 0];
      if (!edge) return;
      const rotateLocal = (local: { x: number; y: number }) => {
        const rotated = rotatePoint(local, gesture.initial.rotation);
        return { x: gesture.initial.x + rotated.x, y: gesture.initial.y + rotated.y };
      };
      const start = rotateLocal(edge[0]);
      const end = rotateLocal(edge[1]);
      const snappedStart = projectToSegment(snapPoint(gesture.start), start, end);
      const snappedEnd = projectToSegment(snapPoint(point), start, end);
      const distance = Math.hypot(snappedEnd.x - snappedStart.x, snappedEnd.y - snappedStart.y);
      gesture.draft = distance >= 1 ? makeGeometryMark('line', [snappedStart, snappedEnd], undefined, undefined, undefined, gesture.initial.kind === 'ruler' ? { value: toVirtualCentimeters(distance), unit: 'cm' } : undefined) : undefined;
      if (gesture.draft) {
        paintPreviewMark(gesture.draft);
        if (gesture.initial.kind === 'ruler' && rulerReadoutRef.current) {
          const screenPoint = slideToViewport(snappedEnd, canvasViewport());
          rulerReadoutRef.current.textContent = `${toVirtualCentimeters(distance).toFixed(2)} cm`;
          rulerReadoutRef.current.setAttribute('x', String(screenPoint.x + 10));
          rulerReadoutRef.current.setAttribute('y', String(screenPoint.y - 12));
          rulerReadoutRef.current.setAttribute('visibility', 'visible');
        }
      } else clearPreview();
      return;
    }
    if (gesture.action === 'draw' && gesture.initial.kind === 'protractor') {
      const screenAngle = Math.atan2(point.y - gesture.initial.y, point.x - gesture.initial.x);
      const angle = gesture.initial.rotation - screenAngle;
      if (gesture.lastAngle === undefined) { gesture.lastAngle = angle; gesture.sweptDegrees = 0; }
      else {
        const delta = Math.atan2(Math.sin(angle - gesture.lastAngle), Math.cos(angle - gesture.lastAngle));
        gesture.sweptDegrees = Math.max(-360, Math.min(360, (gesture.sweptDegrees ?? 0) + delta * 180 / Math.PI));
        gesture.lastAngle = angle;
      }
      gesture.direction = (gesture.sweptDegrees ?? 0) >= 0 ? 'counterclockwise' : 'clockwise';
      const degrees = Math.min(gesture.initial.fullCircle ? 360 : 180, Math.abs(gesture.sweptDegrees ?? 0));
      const worldStartAngle = gesture.initial.rotation - (gesture.startAngle ?? 0);
      const worldEndAngle = worldStartAngle + (gesture.direction === 'clockwise' ? 1 : -1) * degrees * Math.PI / 180;
      const end = { x: gesture.initial.x + Math.cos(worldEndAngle + gesture.initial.rotation) * gesture.initial.radius, y: gesture.initial.y + Math.sin(worldEndAngle + gesture.initial.rotation) * gesture.initial.radius };
      const rotatedStart = { x: gesture.initial.x + Math.cos(worldStartAngle + gesture.initial.rotation) * gesture.initial.radius, y: gesture.initial.y + Math.sin(worldStartAngle + gesture.initial.rotation) * gesture.initial.radius };
      if (instrumentReadoutRef.current) instrumentReadoutRef.current.textContent = `${degrees.toFixed(degrees % 1 ? 1 : 0)}°`;
      gesture.draft = degrees > 0
        ? gesture.protractorMode === 'arc'
          ? makeGeometryMark('arc', [{ x: gesture.initial.x, y: gesture.initial.y }, rotatedStart, end], gesture.direction, gesture.initial.radius, degrees, { value: degrees, unit: 'degrees' })
          : gesture.protractorMode === 'sector'
            ? makeGeometryMark('sector', [{ x: gesture.initial.x, y: gesture.initial.y }, rotatedStart, end], gesture.direction, gesture.initial.radius, degrees, { value: degrees, unit: 'degrees' })
            : makeGeometryMark('angle', [{ x: gesture.initial.x, y: gesture.initial.y }, rotatedStart, end], gesture.direction, Math.min(gesture.initial.radius * 0.25, 4 * VIRTUAL_CM_SLIDE_UNITS), degrees, { value: degrees, unit: 'degrees' })
        : undefined;
      if (gesture.draft) paintPreviewMark(gesture.draft); else clearPreview();
      return;
    }
    if (gesture.action === 'compass') {
      const angle = Math.atan2(point.y - gesture.initial.y, point.x - gesture.initial.x);
      if (gesture.lastAngle === undefined) { gesture.lastAngle = angle; gesture.sweptDegrees = 0; }
      else {
        const delta = Math.atan2(Math.sin(angle - gesture.lastAngle), Math.cos(angle - gesture.lastAngle));
        gesture.sweptDegrees = Math.max(-360, Math.min(360, (gesture.sweptDegrees ?? 0) + delta * 180 / Math.PI));
        gesture.lastAngle = angle;
      }
      gesture.direction = (gesture.sweptDegrees ?? 0) >= 0 ? 'clockwise' : 'counterclockwise';
      const degrees = Math.abs(gesture.sweptDegrees ?? 0);
      const startAngle = gesture.startAngle ?? gesture.initial.rotation;
      const endAngle = startAngle + (gesture.direction === 'clockwise' ? 1 : -1) * degrees * Math.PI / 180;
      const start = { x: gesture.initial.x + Math.cos(startAngle) * gesture.initial.radius, y: gesture.initial.y + Math.sin(startAngle) * gesture.initial.radius };
      const end = { x: gesture.initial.x + Math.cos(endAngle) * gesture.initial.radius, y: gesture.initial.y + Math.sin(endAngle) * gesture.initial.radius };
      gesture.draft = gesture.moved
        ? makeGeometryMark('arc', [{ x: gesture.initial.x, y: gesture.initial.y }, start, end], gesture.direction, gesture.initial.radius, degrees, { value: degrees, unit: 'degrees' })
        : makeGeometryMark('ellipse', [{ x: gesture.initial.x - gesture.initial.radius, y: gesture.initial.y - gesture.initial.radius }, { x: gesture.initial.x + gesture.initial.radius, y: gesture.initial.y + gesture.initial.radius }], undefined, undefined, undefined, { value: toVirtualCentimeters(gesture.initial.radius), unit: 'cm' });
      paintPreviewMark(gesture.draft);
    }
  };

  const selectTool = (next: Tool) => {
    if (isInstrumentTool(next) && instrumentRef.current?.kind !== next) {
      instrumentRef.current = null;
      setInstrument(null);
    }
    setTool(next);
  };

  const applyInstrumentRotation = (raw: string) => {
    const value = Number(raw);
    const current = instrumentRef.current;
    if (!current || !Number.isFinite(value)) return;
    const rotation = normalizeDegrees(value) * Math.PI / 180;
    const updated = { ...current, rotation };
    updateTemporaryInstrument(updated);
    flushInstrumentRender(updated);
    setInstrumentAngleDraft(String(Math.round(normalizeDegrees(value) * 10) / 10));
  };

  const applyProtractorAngle = (raw: string) => {
    const value = Number(raw);
    const current = instrumentRef.current;
    if (!current || current.kind !== 'protractor' || !Number.isFinite(value)) return;
    const updated = { ...current, angleDegrees: Math.max(0, Math.min(current.fullCircle ? 360 : 180, value)) };
    updateTemporaryInstrument(updated);
    flushInstrumentRender(updated);
    setProtractorAngleDraft(String(Math.round(updated.angleDegrees * 10) / 10));
  };

  const toggleProtractorCircle = (fullCircle: boolean) => {
    const current = instrumentRef.current;
    if (!current || current.kind !== 'protractor') return;
    const updated = { ...current, fullCircle, angleDegrees: Math.min(fullCircle ? 360 : 180, current.angleDegrees) };
    updateTemporaryInstrument(updated);
    flushInstrumentRender(updated);
    setProtractorAngleDraft(String(updated.angleDegrees));
  };

  const commitProtractorPreset = () => {
    const current = instrumentRef.current;
    if (!current || current.kind !== 'protractor' || current.angleDegrees <= 0) return;
    if (loadedIdentityRef.current !== identity) { setStatus('Wait until this slide’s annotations finish loading.'); return; }
    const currentPointCount = marksRef.current.reduce((total, existing) => total + existing.points.length, 0);
    if (marksRef.current.length >= MAX_MARKS || currentPointCount + 3 > MAX_TOTAL_POINTS) { setStatus('Annotation limit reached for this slide.'); return; }
    const degrees = Math.min(current.fullCircle ? 360 : 180, current.angleDegrees);
    const startAngle = current.rotation;
    const endAngle = current.rotation - degrees * Math.PI / 180;
    const start = { x: current.x + Math.cos(startAngle) * current.radius, y: current.y + Math.sin(startAngle) * current.radius };
    const end = { x: current.x + Math.cos(endAngle) * current.radius, y: current.y + Math.sin(endAngle) * current.radius };
    const measurement: Measurement = { value: degrees, unit: 'degrees' };
    const mark = protractorMode === 'arc'
      ? makeGeometryMark('arc', [{ x: current.x, y: current.y }, start, end], 'counterclockwise', current.radius, degrees, measurement)
      : protractorMode === 'sector'
        ? makeGeometryMark('sector', [{ x: current.x, y: current.y }, start, end], 'counterclockwise', current.radius, degrees, measurement)
        : makeGeometryMark('angle', [{ x: current.x, y: current.y }, start, end], 'counterclockwise', Math.min(current.radius * 0.25, 4 * VIRTUAL_CM_SLIDE_UNITS), degrees, measurement);
    commitMarks([...marksRef.current, mark]);
  };

  const drawIncrement = (mark: Mark, previous: Point, next: Point) => {
    const context = inkRef.current?.getContext('2d');
    if (!context) return;
    const { pixelRatio } = sizeRef.current;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.save();
    context.globalCompositeOperation = mark.tool === 'eraser' ? 'destination-out' : 'source-over';
    context.globalAlpha = mark.tool === 'highlighter' ? 0.28 : mark.tool === 'pencil' ? 0.7 : 1;
    context.strokeStyle = mark.color;
    context.fillStyle = mark.color;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    const view = canvasViewport();
    context.lineWidth = mark.width * ((view.scaleX + view.scaleY) / 2) * (mark.tool === 'highlighter' ? 2.5 : mark.tool === 'pencil' ? 0.75 : 1) * ((previous.pressure + next.pressure) / 2);
    context.beginPath();
    context.moveTo(view.left + (previous.x * view.contentWidth - view.scrollLeft) * view.scaleX, view.top + (previous.y * view.contentHeight - view.scrollTop) * view.scaleY);
    context.lineTo(view.left + (next.x * view.contentWidth - view.scrollLeft) * view.scaleX, view.top + (next.y * view.contentHeight - view.scrollTop) * view.scaleY);
    context.stroke();
    context.restore();
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (tool === 'interact' || loadedIdentityRef.current !== identity) return;
    if (event.target instanceof HTMLElement && event.target.closest('.annotation-text-entry')) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus();
    if (isInstrumentTool(tool)) {
      const point = pointFromEvent(event.nativeEvent);
      if (!point) return;
      const slidePoint = toSlidePoint(point);
      const currentInstrument = instrumentRef.current;
      if (!currentInstrument || currentInstrument.kind !== tool) {
        const created: InstrumentState = { kind: tool, x: slidePoint.x, y: slidePoint.y, rotation: 0, radius: 4 * VIRTUAL_CM_SLIDE_UNITS, length: instrumentLength(tool), fullCircle: false, angleDegrees: 90 };
        instrumentRef.current = created;
        setInstrument(created);
        return;
      }
      const target = event.target instanceof Element ? event.target.closest<SVGElement>('[data-instrument-action]') : null;
      const rawAction = target?.dataset.instrumentAction;
      if (!rawAction) {
        const moved = { ...currentInstrument, x: slidePoint.x, y: slidePoint.y };
        instrumentRef.current = moved;
        setInstrument(moved);
        return;
      }
      const allowedActions = new Set<InstrumentAction>(['move', 'rotate', 'radius', 'edge', 'protractor', 'compass', 'resize-start', 'resize-end', 'corner', 'angle', 'draw']);
      if (!allowedActions.has(rawAction as InstrumentAction)) return;
      const action = rawAction as InstrumentAction;
      let selectedEdgeIndex = Number.parseInt(target?.dataset.edgeIndex ?? '0', 10) || 0;
      let selectedCornerIndex = Number.parseInt(target?.dataset.cornerIndex ?? '0', 10) || 0;
      if (action === 'edge') {
        const candidates = instrumentEdges(currentInstrument.kind, currentInstrument.length).map((edge, index) => {
          const world = edge.map((local) => {
            const rotated = rotatePoint(local, currentInstrument.rotation);
            return { x: currentInstrument.x + rotated.x, y: currentInstrument.y + rotated.y };
          });
          const closest = projectToSegment(slidePoint, world[0], world[1]);
          return { distance: Math.hypot(slidePoint.x - closest.x, slidePoint.y - closest.y), index };
        });
        if (candidates.length) {
          const targetIndex = Number.parseInt(target?.dataset.edgeIndex ?? '0', 10) || 0;
          selectedEdgeIndex = candidates.reduce((best, candidate) => candidate.distance < best.distance ? candidate : candidate.distance === best.distance && candidate.index === targetIndex ? candidate : best).index;
        }
      }
      if (action === 'corner') {
        const vertices = instrumentEdges(currentInstrument.kind, currentInstrument.length).map((edge) => edge[0]);
        if (vertices.length) {
          const targetIndex = Number.parseInt(target?.dataset.cornerIndex ?? '0', 10) || 0;
          selectedCornerIndex = vertices.map((local, index) => {
            const rotated = rotatePoint(local, currentInstrument.rotation);
            return { index, distance: Math.hypot(slidePoint.x - currentInstrument.x - rotated.x, slidePoint.y - currentInstrument.y - rotated.y) };
          }).reduce((best, candidate) => candidate.distance < best.distance ? candidate : candidate.distance === best.distance && candidate.index === targetIndex ? candidate : best).index;
        }
      }
      if (['edge', 'draw', 'compass'].includes(action)) {
        const pointCount = marksRef.current.reduce((total, mark) => total + mark.points.length, 0);
        if (marksRef.current.length >= MAX_MARKS || pointCount >= MAX_TOTAL_POINTS) { setStatus('Annotation limit reached for this slide.'); return; }
      }
      const gesture: InstrumentGesture = {
        action,
        pointerId: event.pointerId,
        start: slidePoint,
        initial: currentInstrument,
        edgeIndex: selectedEdgeIndex,
        cornerIndex: selectedCornerIndex,
      };
      if (action === 'draw') gesture.startAngle = currentInstrument.rotation - Math.atan2(slidePoint.y - currentInstrument.y, slidePoint.x - currentInstrument.x);
      if (action === 'compass') gesture.startAngle = currentInstrument.rotation;
      if (action === 'draw') gesture.protractorMode = protractorMode;
      instrumentGestureRef.current = gesture;
      event.currentTarget.setPointerCapture(event.pointerId);
      if (action === 'edge' || action === 'draw' || action === 'compass') updateInstrumentGesture(gesture, slidePoint);
      return;
    }
    if (tool === 'text') {
      const point = pointFromEvent(event.nativeEvent);
      if (point) setDraftText({ x: point.x, y: point.y, value: '' });
      return;
    }
    const currentPoints = marksRef.current.reduce((total, mark) => total + mark.points.length, 0);
    if (marksRef.current.length >= MAX_MARKS || currentPoints >= MAX_TOTAL_POINTS) {
      setStatus('Annotation limit reached for this slide.');
      return;
    }
    const rawPoint = pointFromEvent(event.nativeEvent);
    if (!rawPoint) return;
    const point = ['line', 'rectangle', 'ellipse', 'dimension', 'guide'].includes(tool)
      ? toMarkPoint(snapPoint(toSlidePoint(rawPoint)))
      : rawPoint;
    pointLimitRef.current = Math.min(MAX_POINTS_PER_MARK, MAX_TOTAL_POINTS - currentPoints);
    const mark = makeMark(tool, point);
    activeMarkRef.current = mark;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (['line', 'rectangle', 'ellipse', 'dimension', 'guide'].includes(tool)) {
      allocatePreview();
      const context = previewRef.current?.getContext('2d');
      if (context) {
        context.setTransform(sizeRef.current.pixelRatio, 0, 0, sizeRef.current.pixelRatio, 0, 0);
        drawMark(context, mark, canvasViewport());
      }
    } else {
      drawIncrement(mark, point, point);
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const instrumentGesture = instrumentGestureRef.current;
    if (instrumentGesture) {
      if (instrumentGesture.pointerId !== event.pointerId) return;
      event.preventDefault();
      event.stopPropagation();
      const point = pointFromEvent(event.nativeEvent);
      if (point) updateInstrumentGesture(instrumentGesture, toSlidePoint(point));
      return;
    }
    const mark = activeMarkRef.current;
    if (!mark) return;
    event.preventDefault();
    event.stopPropagation();
    const samples = event.nativeEvent.getCoalescedEvents?.() ?? [event.nativeEvent];
    for (const sample of samples) {
      const point = pointFromEvent(sample);
      if (!point) continue;
      if (['line', 'rectangle', 'ellipse', 'dimension', 'guide'].includes(mark.tool)) {
        const anchor = toSlidePoint(mark.points[0]);
        const snapped = snapPoint(toSlidePoint(point), anchor);
        const endPoint = toMarkPoint(snapped);
        const length = Math.hypot(snapped.x - anchor.x, snapped.y - anchor.y);
        mark.points = [mark.points[0], endPoint];
        if (mark.tool === 'dimension') mark.measurement = { value: toVirtualCentimeters(length), unit: 'cm' };
        clearPreview();
        clearAlignmentGuides();
        const context = previewRef.current?.getContext('2d');
        if (context) {
          const { pixelRatio } = sizeRef.current;
          context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
          drawMark(context, mark, canvasViewport());
        }
      } else {
        const previous = mark.points.at(-1) ?? point;
        if (mark.points.length < pointLimitRef.current) {
          mark.points.push(point);
          drawIncrement(mark, previous, point);
        }
      }
    }
  };

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const instrumentGesture = instrumentGestureRef.current;
    if (instrumentGesture) {
      if (instrumentGesture.pointerId !== event.pointerId) return;
      event.preventDefault();
      event.stopPropagation();
      const point = pointFromEvent(event.nativeEvent);
      if (point) updateInstrumentGesture(instrumentGesture, toSlidePoint(point));
      instrumentGestureRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      const currentInstrument = instrumentRef.current;
      if (currentInstrument) flushInstrumentRender(currentInstrument);
      clearPreview();
      releasePreview();
      if (instrumentGesture.draft && ['edge', 'draw', 'compass'].includes(instrumentGesture.action)) {
        const pointCount = marksRef.current.reduce((total, mark) => total + mark.points.length, 0);
        if (marksRef.current.length < MAX_MARKS && pointCount + instrumentGesture.draft.points.length <= MAX_TOTAL_POINTS) commitMarks([...marksRef.current, instrumentGesture.draft]);
        else setStatus('Annotation limit reached for this slide.');
      }
      return;
    }
    const mark = activeMarkRef.current;
    if (!mark) return;
    event.preventDefault();
    event.stopPropagation();
    const point = pointFromEvent(event.nativeEvent);
    if (point && ['line', 'rectangle', 'ellipse', 'dimension', 'guide'].includes(mark.tool)) {
      const anchor = toSlidePoint(mark.points[0]);
      const snapped = snapPoint(toSlidePoint(point), anchor);
      const endPoint = toMarkPoint(snapped);
      mark.points = [mark.points[0], endPoint];
      if (mark.tool === 'dimension') mark.measurement = { value: toVirtualCentimeters(Math.hypot(snapped.x - anchor.x, snapped.y - anchor.y)), unit: 'cm' };
      clearPreview();
      clearAlignmentGuides();
      const context = inkRef.current?.getContext('2d');
      if (context) {
        const { pixelRatio } = sizeRef.current;
        context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        drawMark(context, mark, canvasViewport());
      }
    }
    activeMarkRef.current = null;
    releasePreview();
    if (mark.tool === 'dimension' && (mark.measurement?.value ?? 0) <= 0) { paintAll(); return; }
    const totalPoints = marksRef.current.reduce((total, existing) => total + existing.points.length, 0);
    if (mark.points.length <= pointLimitRef.current && marksRef.current.length < MAX_MARKS && totalPoints + mark.points.length <= MAX_TOTAL_POINTS) commitMarks([...marksRef.current, mark]);
    else { paintAll(); setStatus('Annotation limit reached for this slide. Save the current work before adding more.'); }
  };

  const cancelPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const instrumentGesture = instrumentGestureRef.current;
    if (instrumentGesture) {
      if (instrumentGesture.pointerId !== event.pointerId) return;
      instrumentGestureRef.current = null;
      updateTemporaryInstrument(instrumentGesture.initial);
      flushInstrumentRender(instrumentGesture.initial);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    }
    activeMarkRef.current = null;
    clearPreview();
    clearAlignmentGuides();
    releasePreview();
    paintAll();
  };

  const commitText = () => {
    if (!draftText || !draftText.value.trim()) { setDraftText(null); return; }
    const currentPoints = marksRef.current.reduce((total, mark) => total + mark.points.length, 0);
    if (marksRef.current.length >= MAX_MARKS || currentPoints >= MAX_TOTAL_POINTS) {
      setStatus('Annotation limit reached for this slide.');
      setDraftText(null);
      return;
    }
    const mark: Mark = {
      id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
      tool: 'text', color, width, size: 26, text: draftText.value.slice(0, 1000),
      points: [{ x: draftText.x, y: draftText.y, pressure: 1 }],
    };
    commitMarks([...marksRef.current, mark]);
    setDraftText(null);
  };

  const visibleInstrument = isInstrumentTool(tool) && instrument?.kind === tool ? instrument : null;
  const instrumentScreenScale = getInstrumentScreenScale();
  const instrumentTouchTarget = 44 / instrumentScreenScale;
  const instrumentHandleRadius = instrumentTouchTarget / 2;
  const activeInstrumentLength = visibleInstrument ? visibleInstrument.length : instrumentLength('set-square-45');
  const instrumentEdgesLocal = visibleInstrument ? instrumentEdges(visibleInstrument.kind, activeInstrumentLength) : [];
  const setSquareAngleLabels = visibleInstrument?.kind === 'set-square-45' || visibleInstrument?.kind === 'set-square-30-60'
    ? instrumentEdgesLocal.map((edge) => edge[0]).map((vertex, index, vertices) => {
      const center = vertices.reduce((sum, point) => ({ x: sum.x + point.x / vertices.length, y: sum.y + point.y / vertices.length }), { x: 0, y: 0 });
      const labels = visibleInstrument.kind === 'set-square-45' ? ['45°', '90°', '45°'] : ['30°', '90°', '60°'];
      return { x: vertex.x * .7 + center.x * .3, y: vertex.y * .7 + center.y * .3, label: labels[index] };
    }) : [];
  const protractorTicks = visibleInstrument?.kind === 'protractor' ? Array.from({ length: visibleInstrument.fullCircle ? 72 : 37 }, (_, index) => {
    const degrees = index * 5;
    const angle = degrees * Math.PI / 180;
    const tickLength = degrees % 30 === 0 ? 18 : degrees % 10 === 0 ? 12 : 7;
    const outer = { x: Math.cos(angle) * visibleInstrument.radius, y: -Math.sin(angle) * visibleInstrument.radius };
    const inner = { x: Math.cos(angle) * (visibleInstrument.radius - tickLength), y: -Math.sin(angle) * (visibleInstrument.radius - tickLength) };
    return { degrees, outer, inner, label: degrees % (visibleInstrument.fullCircle ? 30 : 10) === 0 };
  }) : [];
  const protractorArc = visibleInstrument?.kind === 'protractor'
    ? visibleInstrument.fullCircle
      ? Array.from({ length: 73 }, (_, index) => `${Math.cos(index / 72 * Math.PI * 2) * visibleInstrument.radius},${-Math.sin(index / 72 * Math.PI * 2) * visibleInstrument.radius}`).join(' ')
      : Array.from({ length: 37 }, (_, index) => `${Math.cos(index / 36 * Math.PI) * visibleInstrument.radius},${-Math.sin(index / 36 * Math.PI) * visibleInstrument.radius}`).join(' ')
    : '';
  const protractorAngleHandle = visibleInstrument?.kind === 'protractor' ? {
    x: Math.cos(visibleInstrument.angleDegrees * Math.PI / 180) * visibleInstrument.radius,
    y: -Math.sin(visibleInstrument.angleDegrees * Math.PI / 180) * visibleInstrument.radius,
  } : null;
  const currentView = canvasViewport();
  const gridPath = useMemo(() => {
    if (!gridVisible || !currentView || gridSpacing <= 0) return '';
    const left = Math.max(0, currentView.left);
    const top = Math.max(0, currentView.top);
    const right = Math.min(sizeRef.current.width, currentView.left + (currentView.contentWidth - currentView.scrollLeft) * currentView.scaleX);
    const bottom = Math.min(sizeRef.current.height, currentView.top + (currentView.contentHeight - currentView.scrollTop) * currentView.scaleY);
    if (right <= left || bottom <= top) return '';
    const endX = currentView.scrollLeft + (right - currentView.left) / currentView.scaleX;
    const endY = currentView.scrollTop + (bottom - currentView.top) / currentView.scaleY;
    const paths: string[] = [];
    for (let x = Math.ceil(currentView.scrollLeft / gridSpacing) * gridSpacing, count = 0; x <= endX && count < 500; x += gridSpacing, count += 1) {
      const screenX = currentView.left + (x - currentView.scrollLeft) * currentView.scaleX;
      paths.push(`M ${screenX} ${top} V ${bottom}`);
    }
    for (let y = Math.ceil(currentView.scrollTop / gridSpacing) * gridSpacing, count = 0; y <= endY && count < 500; y += gridSpacing, count += 1) {
      const screenY = currentView.top + (y - currentView.scrollTop) * currentView.scaleY;
      paths.push(`M ${left} ${screenY} H ${right}`);
    }
    return paths.join(' ');
  }, [gridVisible, gridSpacing, viewport, sizeRef.current.width, sizeRef.current.height]);

  return <>
    <div
      ref={layerRef}
      className={`annotation-layer ${tool === 'interact' ? 'annotation-layer-passive' : ''}`}
      tabIndex={tool === 'interact' ? -1 : 0}
      aria-label={tool === 'interact' ? 'Slide interaction mode' : `${tool} annotation mode`}
      onKeyDown={(event) => {
        if (tool !== 'interact' && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(event.key)) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishPointer}
      onPointerCancel={cancelPointer}
    >
      {gridVisible && <svg className="annotation-grid" viewBox={`0 0 ${sizeRef.current.width} ${sizeRef.current.height}`} aria-hidden="true"><path d={gridPath} /></svg>}
      <canvas ref={inkRef} className="annotation-ink" aria-hidden="true" />
      <canvas ref={previewRef} className="annotation-preview" aria-hidden="true" />
      <svg className="annotation-alignment-guides" viewBox={`0 0 ${sizeRef.current.width} ${sizeRef.current.height}`} aria-hidden="true"><path ref={alignmentGuidesRef} /></svg>
      {visibleInstrument && <svg className="annotation-instruments" viewBox={`0 0 ${sizeRef.current.width} ${sizeRef.current.height}`} aria-hidden="true">
        <path ref={instrumentPreviewRef} className="annotation-instrument-preview" fill="none" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
        <text ref={rulerReadoutRef} className="instrument-measurement-readout" visibility="hidden" textAnchor="start" pointerEvents="none" />
        <g ref={instrumentSvgRef} transform={instrumentTransform(visibleInstrument)}>
          {visibleInstrument.kind === 'ruler' && <>
            <rect x={-activeInstrumentLength / 2} y="-22" width={activeInstrumentLength} height="44" rx="8" fill="#9fc7ff" fillOpacity=".54" stroke="#456fae" strokeWidth="2" data-instrument-action="move" className="instrument-hit-move" />
            {Array.from({ length: Math.floor(activeInstrumentLength / (VIRTUAL_CM_SLIDE_UNITS / 10)) + 1 }, (_, index) => {
              const x = -activeInstrumentLength / 2 + index * VIRTUAL_CM_SLIDE_UNITS / 10;
              const major = index % 10 === 0;
              const centimeter = index % 10 === 0;
              return <g key={index} pointerEvents="none">
                <line x1={x} x2={x} y1="-21" y2={major ? '-4' : index % 5 === 0 ? '-10' : '-15'} stroke="#315d9c" strokeWidth={major ? 1.4 : 1} />
                {centimeter && <text x={x} y="17" textAnchor="middle" fill="#244875" fontSize={12 / instrumentScreenScale} fontWeight="600">{index / 10}</text>}
              </g>;
            })}
            <text x="0" y="-6" textAnchor="middle" fill="#244875" fontSize={11 / instrumentScreenScale} fontWeight="700" pointerEvents="none">cm · mm</text>
            <line x1={-activeInstrumentLength / 2} x2={activeInstrumentLength / 2} y1="-18" y2="-18" stroke="#2766d4" strokeWidth="3" pointerEvents="none" />
            <line x1={-activeInstrumentLength / 2} x2={activeInstrumentLength / 2} y1="-18" y2="-18" stroke="transparent" strokeWidth={Math.max(24, instrumentTouchTarget)} data-instrument-action="edge" data-edge-index="0" className="instrument-hit-draw" />
            <line x1={-activeInstrumentLength / 2} x2={activeInstrumentLength / 2} y1="18" y2="18" stroke="#2766d4" strokeWidth="3" pointerEvents="none" />
            <line x1={-activeInstrumentLength / 2} x2={activeInstrumentLength / 2} y1="18" y2="18" stroke="transparent" strokeWidth={Math.max(24, instrumentTouchTarget)} data-instrument-action="edge" data-edge-index="1" className="instrument-hit-draw" />
            <line x1={-activeInstrumentLength / 2} y1="0" x2={-activeInstrumentLength / 2 - instrumentTouchTarget} y2="0" stroke="#3974d5" strokeWidth="2" pointerEvents="none" />
            <line x1={activeInstrumentLength / 2} y1="0" x2={activeInstrumentLength / 2 + instrumentTouchTarget} y2="0" stroke="#3974d5" strokeWidth="2" pointerEvents="none" />
            <circle cx={-activeInstrumentLength / 2 - instrumentTouchTarget} cy="0" r={instrumentHandleRadius} fill="#3974d5" stroke="white" strokeWidth="2" data-instrument-action="resize-start" className="instrument-hit-handle" />
            <circle cx={activeInstrumentLength / 2 + instrumentTouchTarget} cy="0" r={instrumentHandleRadius} fill="#3974d5" stroke="white" strokeWidth="2" data-instrument-action="resize-end" className="instrument-hit-handle" />
          </>}
          {(visibleInstrument.kind === 'set-square-45' || visibleInstrument.kind === 'set-square-30-60') && <>
            <polygon points={instrumentEdgesLocal.flatMap((edge) => [`${edge[0].x},${edge[0].y}`]).join(' ')} fill="#8ab8f2" fillOpacity=".42" stroke="#4a78bb" strokeWidth="3" data-instrument-action="move" className="instrument-hit-move" />
            {instrumentEdgesLocal.map((edge, index) => <g key={index}>
              <line x1={edge[0].x} y1={edge[0].y} x2={edge[1].x} y2={edge[1].y} stroke="#2766d4" strokeWidth="3" pointerEvents="none" />
              <line x1={edge[0].x} y1={edge[0].y} x2={edge[1].x} y2={edge[1].y} stroke="transparent" strokeWidth={Math.max(22, instrumentTouchTarget)} data-instrument-action="edge" data-edge-index={index} className="instrument-hit-draw" />
            </g>)}
            {setSquareAngleLabels.map((label, index) => <text key={`angle-${index}`} x={label.x} y={label.y} textAnchor="middle" fill="#244875" fontSize={13 / instrumentScreenScale} fontWeight="700" pointerEvents="none">{label.label}</text>)}
            {instrumentEdgesLocal.map((edge, index) => <circle key={`corner-${index}`} cx={edge[0].x} cy={edge[0].y} r={instrumentHandleRadius} fill="#3974d5" stroke="white" strokeWidth="2" data-instrument-action="corner" data-corner-index={index} className="instrument-hit-handle" />)}
          </>}
          {visibleInstrument.kind === 'protractor' && <>
            {visibleInstrument.fullCircle
              ? <circle cx="0" cy="0" r={visibleInstrument.radius} fill="#8ab8f2" fillOpacity=".34" stroke="#4a78bb" strokeWidth="2" data-instrument-action="move" className="instrument-hit-move" />
              : <path d={`M ${-visibleInstrument.radius} 0 ${protractorArc} L ${visibleInstrument.radius} 0 Z`} fill="#8ab8f2" fillOpacity=".38" stroke="#4a78bb" strokeWidth="2" data-instrument-action="move" className="instrument-hit-move" />}
            <line x1={-visibleInstrument.radius} y1="0" x2={visibleInstrument.radius} y2="0" stroke="#315d9c" strokeWidth="3" pointerEvents="none" />
            <polyline points={protractorArc} fill="none" stroke="transparent" strokeWidth={Math.max(30, instrumentTouchTarget)} data-instrument-action="draw" className="instrument-hit-draw" />
            <polyline points={protractorArc} fill="none" stroke="#477fae" strokeWidth="2" pointerEvents="none" />
            {protractorTicks.map((tick) => <g key={tick.degrees} pointerEvents="none">
              <line x1={tick.inner.x} y1={tick.inner.y} x2={tick.outer.x} y2={tick.outer.y} stroke="#33556c" strokeWidth={tick.degrees % 30 === 0 ? 2 : 1} />
              {tick.label && <text x={Math.cos(tick.degrees * Math.PI / 180) * (visibleInstrument.radius - 31)} y={-Math.sin(tick.degrees * Math.PI / 180) * (visibleInstrument.radius - 31) + 4} textAnchor="middle" fill="#193d55" fontSize={10 / instrumentScreenScale}>{tick.degrees}</text>}
            </g>)}
            <line x1="0" y1="0" x2={protractorAngleHandle?.x} y2={protractorAngleHandle?.y} stroke="#285ea8" strokeWidth="3" pointerEvents="none" />
            <circle cx="0" cy="0" r="7" fill="#285ea8" pointerEvents="none" />
            <text ref={instrumentReadoutRef} x="0" y="-12" textAnchor="middle" fill="#102e43" stroke="white" strokeWidth="5" paintOrder="stroke" fontSize={20 / instrumentScreenScale} fontWeight="700" pointerEvents="none">{visibleInstrument.angleDegrees.toFixed(0)}°</text>
            {protractorAngleHandle && <circle cx={protractorAngleHandle.x * .38} cy={protractorAngleHandle.y * .38} r={instrumentHandleRadius} fill="#f5a623" stroke="#9b6310" strokeWidth="2" data-instrument-action="angle" className="instrument-hit-handle" />}
            <line x1="0" y1={-visibleInstrument.radius} x2="0" y2={-visibleInstrument.radius - instrumentTouchTarget} stroke="#3974d5" strokeWidth="2" pointerEvents="none" />
            <circle cx="0" cy={-visibleInstrument.radius - instrumentTouchTarget} r={instrumentHandleRadius} fill="#3974d5" stroke="white" strokeWidth="2" data-instrument-action="radius" className="instrument-hit-handle" />
          </>}
          {visibleInstrument.kind === 'compass' && <>
            <line x1={visibleInstrument.radius * .5} y1={-visibleInstrument.radius * .5} x2="0" y2="0" stroke="#4a78bb" strokeWidth="12" strokeLinecap="round" pointerEvents="none" />
            <line x1={visibleInstrument.radius * .5} y1={-visibleInstrument.radius * .5} x2={visibleInstrument.radius} y2="0" stroke="#4a78bb" strokeWidth="12" strokeLinecap="round" pointerEvents="none" />
            <line x1={visibleInstrument.radius * .5} y1={-visibleInstrument.radius * .5} x2="0" y2="0" stroke="#d5e5fa" strokeWidth="7" strokeLinecap="round" pointerEvents="none" />
            <line x1={visibleInstrument.radius * .5} y1={-visibleInstrument.radius * .5} x2={visibleInstrument.radius} y2="0" stroke="#d5e5fa" strokeWidth="7" strokeLinecap="round" pointerEvents="none" />
            <line x1={visibleInstrument.radius * .5} y1={-visibleInstrument.radius * .5} x2="0" y2="0" stroke="transparent" strokeWidth={Math.max(32, instrumentTouchTarget)} pointerEvents="stroke" data-instrument-action="move" className="instrument-hit-move" />
            <line x1={visibleInstrument.radius * .5} y1={-visibleInstrument.radius * .5} x2={visibleInstrument.radius} y2="0" stroke="transparent" strokeWidth={Math.max(32, instrumentTouchTarget)} pointerEvents="stroke" data-instrument-action="move" className="instrument-hit-move" />
            <line x1="0" y1="0" x2={visibleInstrument.radius} y2="0" stroke="#285ea8" strokeOpacity=".55" strokeWidth="2" strokeDasharray="6 5" pointerEvents="none" />
            <circle cx="0" cy="0" r={visibleInstrument.radius} fill="none" stroke="#5364a6" strokeWidth="2" pointerEvents="none" />
            <circle cx="0" cy="0" r="8" fill="#244c7b" stroke="white" strokeWidth="2" pointerEvents="none" />
            <line x1={visibleInstrument.radius} y1="0" x2={visibleInstrument.radius + instrumentTouchTarget} y2="0" stroke="#9b6310" strokeWidth="2" pointerEvents="none" />
            <circle cx={visibleInstrument.radius + instrumentTouchTarget} cy="0" r={instrumentHandleRadius} fill="#f5a623" stroke="#9b6310" strokeWidth="2" data-instrument-action="radius" className="instrument-hit-handle" />
            <circle cx={visibleInstrument.radius} cy="0" r={instrumentHandleRadius} fill="#285ea8" stroke="white" strokeWidth="2" data-instrument-action="compass" className="instrument-hit-handle compass-pencil-tip" />
            <circle cx={visibleInstrument.radius * .5} cy={-visibleInstrument.radius * .5} r="9" fill="#f0f6ff" stroke="#315d9c" strokeWidth="2" pointerEvents="none" />
            <line x1="0" y1="0" x2={-visibleInstrument.radius - instrumentTouchTarget} y2="0" stroke="#3472cc" strokeWidth="2" strokeDasharray="5 4" pointerEvents="none" />
            <circle cx={-visibleInstrument.radius - instrumentTouchTarget} cy="0" r={instrumentHandleRadius} fill="#3472cc" stroke="white" strokeWidth="2" data-instrument-action="move" className="instrument-hit-handle" />
            <text ref={compassRadiusReadoutRef} x={visibleInstrument.radius * .52} y={instrumentTouchTarget + 12} textAnchor="middle" fill="#173a64" stroke="white" strokeWidth="4" paintOrder="stroke" fontSize={14 / instrumentScreenScale} fontWeight="700" pointerEvents="none">r = {toVirtualCentimeters(visibleInstrument.radius).toFixed(2)} cm</text>
          </>}
          {visibleInstrument.kind === 'ruler' && <circle cx="0" cy={-22 - instrumentTouchTarget} r={instrumentHandleRadius} fill="#f5a623" stroke="#9b6310" strokeWidth="2" data-instrument-action="rotate" className="instrument-hit-handle" />}
          {visibleInstrument.kind === 'protractor' && <circle cx={visibleInstrument.radius + instrumentTouchTarget} cy="0" r={instrumentHandleRadius} fill="#f5a623" stroke="#9b6310" strokeWidth="2" data-instrument-action="rotate" className="instrument-hit-handle" />}
          {(visibleInstrument.kind === 'set-square-45' || visibleInstrument.kind === 'set-square-30-60') && <circle cx={activeInstrumentLength / 2 + instrumentTouchTarget} cy={-activeInstrumentLength / 2 - instrumentTouchTarget} r={instrumentHandleRadius} fill="#f5a623" stroke="#9b6310" strokeWidth="2" data-instrument-action="rotate" className="instrument-hit-handle" />}
          {visibleInstrument.kind === 'compass' && <circle cx="0" cy={-visibleInstrument.radius - instrumentTouchTarget} r={instrumentHandleRadius} fill="#f5a623" stroke="#9b6310" strokeWidth="2" data-instrument-action="rotate" className="instrument-hit-handle" />}
        </g>
      </svg>}
      {draftText && <div className="annotation-text-entry" style={draftPosition}>
        <input autoFocus value={draftText.value} maxLength={1000} aria-label="Annotation text"
          onChange={(event) => setDraftText((current) => current && ({ ...current, value: event.target.value }))}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commitText(); } if (event.key === 'Escape') setDraftText(null); }} />
        <button onClick={commitText}>Add</button>
        <button onClick={() => setDraftText(null)} aria-label="Cancel text annotation">×</button>
      </div>}
    </div>
    {dockHost && createPortal(<section className={`annotation-toolbar${collapsed ? ' is-collapsed' : ' is-expanded'}`} aria-label="Annotation dock">
      {collapsed && <div className="annotation-collapsed-row">
        <button type="button" className="annotation-dock-toggle" aria-label="Expand annotation tools" aria-expanded={false} title="Expand tools" onClick={() => setCollapsed(false)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
        </button>
        <span className="annotation-collapsed-tool" aria-label={`Selected tool: ${TOOL_LABELS[tool]}`} title={`Selected tool: ${TOOL_LABELS[tool]}`}>
          <ToolIcon tool={tool} />
        </span>
        <button type="button" className="annotation-history-button" onClick={undo} disabled={!undoCount} aria-label="Undo annotation" title="Undo">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7 4 12l5 5M4.5 12H14a5.5 5.5 0 0 1 0 11" transform="translate(0 -3)" /></svg>
        </button>
        <button type="button" className="annotation-history-button" onClick={redo} disabled={!redoCount} aria-label="Redo annotation" title="Redo">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 7 5 5-5 5m4.5-5H10a5.5 5.5 0 0 0 0 11" transform="translate(0 -3)" /></svg>
        </button>
      </div>}
      <div className="annotation-expanded-content" aria-hidden={collapsed} inert={collapsed}>
        <div className="annotation-tool-row" role="toolbar" aria-label="Choose a presentation tool">
          {TOOL_ORDER.map((item, index) => <button
            key={item}
            type="button"
            className={`annotation-tool-button${tool === item ? ' is-active' : ''}${index === 1 ? ' annotation-tool-first-markup' : ''}${index === 9 ? ' annotation-tool-first-geometry' : ''}`}
            aria-label={TOOL_LABELS[item]}
            aria-pressed={tool === item}
            title={TOOL_LABELS[item]}
            onClick={() => selectTool(item)}
          >
            <span className="annotation-tool-icon"><ToolIcon tool={item} /></span>
            <span className="annotation-tool-name">{TOOL_LABELS[item]}</span>
          </button>)}
          <button type="button" className="annotation-expanded-collapse" aria-label="Collapse annotation tools" aria-expanded={true} title="Collapse tools" onClick={() => setCollapsed(true)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6" /></svg>
          </button>
        </div>
        <div className="annotation-settings-row" aria-label="Selected tool settings">
        <div className="annotation-settings-controls">
          <div className="annotation-setting-group annotation-precision-group" role="group" aria-label="Grid and snapping">
            <label className="annotation-precision-toggle"><input type="checkbox" checked={gridVisible} onChange={(event) => setGridVisible(event.target.checked)} />Grid</label>
            <label className="annotation-grid-spacing"><span className="annotation-setting-label">Spacing</span>
              <select value={gridSpacing} onChange={(event) => setGridSpacing(Number(event.target.value))} aria-label="Grid spacing">
                {[20, 40, 80, 120, 200].map((spacing) => <option key={spacing} value={spacing}>{toVirtualCentimeters(spacing).toFixed(spacing % 40 ? 1 : 0)} cm</option>)}
              </select>
            </label>
            <label className="annotation-precision-toggle"><input type="checkbox" checked={snapGridEnabled} onChange={(event) => setSnapGridEnabled(event.target.checked)} />Snap grid</label>
            <label className="annotation-precision-toggle"><input type="checkbox" checked={snapAnglesEnabled} onChange={(event) => setSnapAnglesEnabled(event.target.checked)} />Snap 15°</label>
            <label className="annotation-precision-toggle"><input type="checkbox" checked={snapGeometryEnabled} onChange={(event) => setSnapGeometryEnabled(event.target.checked)} />Snap points</label>
          </div>
          {tool === 'protractor' && <div className="annotation-setting-group" role="group" aria-label="Protractor drawing mode">
            <span className="annotation-setting-label">Draw</span>
            <button type="button" className={`annotation-mode-button${protractorMode === 'angle' ? ' is-selected' : ''}`} aria-pressed={protractorMode === 'angle'} onClick={() => setProtractorMode('angle')}>Angle</button>
            <button type="button" className={`annotation-mode-button${protractorMode === 'arc' ? ' is-selected' : ''}`} aria-pressed={protractorMode === 'arc'} onClick={() => setProtractorMode('arc')}>Arc</button>
            <button type="button" className={`annotation-mode-button${protractorMode === 'sector' ? ' is-selected' : ''}`} aria-pressed={protractorMode === 'sector'} onClick={() => setProtractorMode('sector')}>Sector</button>
          </div>}
          {tool === 'protractor' && instrument?.kind === 'protractor' && <>
            <div className="annotation-setting-group" role="group" aria-label="Protractor form">
              <span className="annotation-setting-label">Scale</span>
              <button type="button" className={`annotation-mode-button${!instrument.fullCircle ? ' is-selected' : ''}`} aria-pressed={!instrument.fullCircle} onClick={() => toggleProtractorCircle(false)}>180°</button>
              <button type="button" className={`annotation-mode-button${instrument.fullCircle ? ' is-selected' : ''}`} aria-pressed={instrument.fullCircle} onClick={() => toggleProtractorCircle(true)}>360°</button>
            </div>
            <label className="annotation-setting-group annotation-instrument-field">
              <span className="annotation-setting-label">Angle</span>
              <input type="number" min="0" max={instrument.fullCircle ? 360 : 180} step="0.1" value={protractorAngleDraft} aria-label="Protractor angle in degrees"
                onChange={(event) => setProtractorAngleDraft(event.target.value)} onBlur={() => applyProtractorAngle(protractorAngleDraft)}
                onKeyDown={(event) => { if (event.key === 'Enter') { applyProtractorAngle(protractorAngleDraft); event.currentTarget.blur(); } }} />
              <span>°</span>
            </label>
            <button type="button" className="annotation-mode-button annotation-instrument-commit" onClick={commitProtractorPreset}>Add {protractorMode}</button>
          </>}
          {['ruler', 'protractor', 'set-square-45', 'set-square-30-60'].includes(tool) && instrument?.kind === tool && <label className="annotation-setting-group annotation-instrument-field">
            <span className="annotation-setting-label">Orientation</span>
            <input type="number" min="0" max="359.9" step="0.1" value={instrumentAngleDraft} aria-label={`${TOOL_LABELS[tool]} orientation in degrees`}
              onChange={(event) => setInstrumentAngleDraft(event.target.value)} onBlur={() => applyInstrumentRotation(instrumentAngleDraft)}
              onKeyDown={(event) => { if (event.key === 'Enter') { applyInstrumentRotation(instrumentAngleDraft); event.currentTarget.blur(); } }} />
            <span>°</span>
          </label>}
          {showsColor && <div className="annotation-setting-group" role="group" aria-label="Annotation color">
            <span className="annotation-setting-label">Color</span>
            {COLOR_PRESETS.map((preset) => <button
              key={preset}
              type="button"
              className={`annotation-color-swatch${color.toLowerCase() === preset ? ' is-selected' : ''}`}
              style={{ backgroundColor: preset }}
              aria-label={`${preset} color`}
              aria-pressed={color.toLowerCase() === preset}
              title={`${preset} color`}
              onClick={() => setColor(preset)}
            />)}
            <label className="annotation-custom-color" title="Choose custom color">
              <input type="color" value={color} aria-label="Choose custom annotation color" onChange={(event) => setColor(event.target.value)} />
            </label>
          </div>}
          {showsWidth && <label className="annotation-setting-group annotation-width-control">
            <span className="annotation-setting-label">Width</span>
            <input type="range" min="1" max="16" step="1" value={width} aria-label="Stroke width" onChange={(event) => setWidth(Number(event.target.value))} />
            <output>{width}px</output>
            {tool === 'highlighter' && <span className="annotation-setting-hint">28% opacity</span>}
          </label>}
          {tool === 'eraser' && <label className="annotation-setting-group annotation-width-control">
            <span className="annotation-setting-label">Size</span>
            <input type="range" min="1" max="16" step="1" value={width} aria-label="Eraser size" onChange={(event) => setWidth(Number(event.target.value))} />
            <output>{eraserSize}px</output>
          </label>}
        </div>
        <div className="annotation-history-controls" aria-label="Annotation history">
          <button type="button" className="annotation-history-button" onClick={undo} disabled={!undoCount} aria-label="Undo annotation" title="Undo">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7 4 12l5 5M4.5 12H14a5.5 5.5 0 0 1 0 11" transform="translate(0 -3)" /></svg>
          </button>
          <button type="button" className="annotation-history-button" onClick={redo} disabled={!redoCount} aria-label="Redo annotation" title="Redo">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 7 5 5-5 5m4.5-5H10a5.5 5.5 0 0 0 0 11" transform="translate(0 -3)" /></svg>
          </button>
        </div>
        <output className="annotation-save-status" aria-live="polite" title={status}>{status}</output>
        </div>
      </div>
    </section>, dockHost)}
  </>;
}
