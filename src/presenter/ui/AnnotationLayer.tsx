import { invoke, isTauri } from '@tauri-apps/api/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { SlideViewportMetrics } from './Presenter';

type Tool = 'interact' | 'pen' | 'pencil' | 'highlighter' | 'eraser' | 'line' | 'rectangle' | 'ellipse' | 'text';
type Point = { x: number; y: number; pressure: number };
type Mark = { id: string; tool: Exclude<Tool, 'interact'>; color: string; width: number; size?: number; text?: string; points: Point[] };
type AnnotationDocument = { version: 1; coordinateSpace: 'slide'; slidePath: string; slideIndex: number; marks: Mark[] };
type DraftText = { x: number; y: number; value: string };

const TOOL_ORDER: Tool[] = ['interact', 'pen', 'pencil', 'highlighter', 'eraser', 'line', 'rectangle', 'ellipse', 'text'];
const TOOL_LABELS: Record<Tool, string> = {
  interact: 'Interact', pen: 'Pen', pencil: 'Pencil', highlighter: 'Highlighter', eraser: 'Eraser',
  line: 'Line', rectangle: 'Rectangle', ellipse: 'Ellipse', text: 'Text',
};
const COLOR_PRESETS = ['#e63746', '#17212b', '#facc15', '#ffffff'];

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
  const tools = new Set<Tool>(['pen', 'pencil', 'highlighter', 'eraser', 'line', 'rectangle', 'ellipse', 'text']);
  for (const mark of document.marks) {
    if (!mark || typeof mark !== 'object' || !tools.has(mark.tool) || typeof mark.id !== 'string' || mark.id.length > 100
      || typeof mark.color !== 'string' || !/^#[\da-f]{6}$/i.test(mark.color)
      || !Number.isFinite(mark.width) || mark.width < 1 || mark.width > 48
      || !Array.isArray(mark.points) || mark.points.length < 1 || mark.points.length > MAX_POINTS_PER_MARK
      || mark.points.some((point) => !point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.pressure)
        || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1 || point.pressure < 0 || point.pressure > 1)
      || mark.tool === 'text' && (typeof mark.text !== 'string' || mark.text.length > 1000)) {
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
  const points = mark.points.map((point) => ({
    x: viewport.left + (point.x * viewport.contentWidth - viewport.scrollLeft) * viewport.scaleX,
    y: viewport.top + (point.y * viewport.contentHeight - viewport.scrollTop) * viewport.scaleY,
  }));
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
  } else if (['line', 'rectangle', 'ellipse'].includes(mark.tool)) {
    const start = points[0];
    const end = points.at(-1) ?? start;
    context.lineWidth = mark.width * slideScale;
    context.beginPath();
    if (mark.tool === 'line') {
      context.moveTo(start.x, start.y);
      context.lineTo(end.x, end.y);
    } else if (mark.tool === 'rectangle') {
      context.rect(start.x, start.y, end.x - start.x, end.y - start.y);
    } else {
      context.ellipse((start.x + end.x) / 2, (start.y + end.y) / 2, Math.abs(end.x - start.x) / 2, Math.abs(end.y - start.y) / 2, 0, 0, Math.PI * 2);
    }
    context.stroke();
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

export function AnnotationLayer({ slidePath, slideIndex, viewport }: { slidePath: string; slideIndex: number; viewport: SlideViewportMetrics | null }) {
  const identity = useMemo(() => `${slidePath}\0${slideIndex}`, [slidePath, slideIndex]);
  const layerRef = useRef<HTMLDivElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const activeMarkRef = useRef<Mark | null>(null);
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
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);
  const [draftText, setDraftText] = useState<DraftText | null>(null);
  const [status, setStatus] = useState('');
  const [collapsed, setCollapsed] = useState(true);
  const [dockHost, setDockHost] = useState<HTMLElement | null>(null);
  const showsColor = tool !== 'interact' && tool !== 'eraser';
  const showsWidth = ['pen', 'pencil', 'highlighter', 'line', 'rectangle', 'ellipse'].includes(tool);
  const eraserSize = Math.max(8, width * 3);

  useEffect(() => {
    setDockHost(document.getElementById('presenter-dock-host'));
  }, []);

  canUndoRef.current = undoCount > 0;
  canRedoRef.current = redoCount > 0;
  marksRef.current = marks;
  viewportRef.current = viewport;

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
    return {
      x: Math.min(1, Math.max(0, ((localX - view.left) / view.scaleX + view.scrollLeft) / view.contentWidth)),
      y: Math.min(1, Math.max(0, ((localY - view.top) / view.scaleY + view.scrollTop) / view.contentHeight)),
      pressure: pressureOf(event),
    };
  };

  const makeMark = (selectedTool: Exclude<Tool, 'interact'>, point: Point): Mark => ({
    id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
    tool: selectedTool,
    color,
    width: selectedTool === 'eraser' ? Math.max(8, width * 3) : width,
    points: [point],
  });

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
    const point = pointFromEvent(event.nativeEvent);
    if (!point) return;
    pointLimitRef.current = Math.min(MAX_POINTS_PER_MARK, MAX_TOTAL_POINTS - currentPoints);
    const mark = makeMark(tool, point);
    activeMarkRef.current = mark;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (['line', 'rectangle', 'ellipse'].includes(tool)) {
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
    const mark = activeMarkRef.current;
    if (!mark) return;
    event.preventDefault();
    event.stopPropagation();
    const samples = event.nativeEvent.getCoalescedEvents?.() ?? [event.nativeEvent];
    for (const sample of samples) {
      const point = pointFromEvent(sample);
      if (!point) continue;
      if (['line', 'rectangle', 'ellipse'].includes(mark.tool)) {
        mark.points = [mark.points[0], point];
        clearPreview();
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
    const mark = activeMarkRef.current;
    if (!mark) return;
    event.preventDefault();
    event.stopPropagation();
    const point = pointFromEvent(event.nativeEvent);
    if (point && ['line', 'rectangle', 'ellipse'].includes(mark.tool)) {
      mark.points = [mark.points[0], point];
      clearPreview();
      const context = inkRef.current?.getContext('2d');
      if (context) {
        const { pixelRatio } = sizeRef.current;
        context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        drawMark(context, mark, canvasViewport());
      }
    }
    activeMarkRef.current = null;
    releasePreview();
    const totalPoints = marksRef.current.reduce((total, existing) => total + existing.points.length, 0);
    if (mark.points.length <= pointLimitRef.current && marksRef.current.length < MAX_MARKS && totalPoints + mark.points.length <= MAX_TOTAL_POINTS) commitMarks([...marksRef.current, mark]);
    else { paintAll(); setStatus('Annotation limit reached for this slide. Save the current work before adding more.'); }
  };

  const cancelPointer = () => {
    activeMarkRef.current = null;
    clearPreview();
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
      <canvas ref={inkRef} className="annotation-ink" aria-hidden="true" />
      <canvas ref={previewRef} className="annotation-preview" aria-hidden="true" />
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
            className={`annotation-tool-button${tool === item ? ' is-active' : ''}${index === 1 ? ' annotation-tool-first-markup' : ''}`}
            aria-label={TOOL_LABELS[item]}
            aria-pressed={tool === item}
            title={TOOL_LABELS[item]}
            onClick={() => setTool(item)}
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
