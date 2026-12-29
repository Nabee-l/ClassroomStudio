import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DeckStateMessage, SlideFile } from '../../types';
import { AnnotationLayer } from './AnnotationLayer';

type Layout = 'iframe' | 'webview';

interface PresentParams {
  layout: Layout;
  entry: string;
  base: string;
  files: SlideFile[];
  selected: number;
  selector: string;
}

export interface SlideViewportMetrics {
  entryPath: string;
  deckIndex: number;
  left: number;
  top: number;
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
  scrollLeft: number;
  scrollTop: number;
  contentWidth: number;
  contentHeight: number;
}

function isSlideViewportMetrics(value: unknown): value is SlideViewportMetrics {
  if (!value || typeof value !== 'object') return false;
  const metrics = value as Partial<SlideViewportMetrics>;
  const finite = (item: unknown) => typeof item === 'number' && Number.isFinite(item);
  if (typeof metrics.entryPath !== 'string' || metrics.entryPath.length > 4096) return false;
  if (![metrics.left, metrics.top, metrics.width, metrics.height, metrics.scaleX, metrics.scaleY, metrics.scrollLeft, metrics.scrollTop, metrics.contentWidth, metrics.contentHeight].every(finite)) return false;
  return Number.isInteger(metrics.deckIndex) && metrics.deckIndex! >= 0
    && Math.abs(metrics.left!) <= 1_000_000 && Math.abs(metrics.top!) <= 1_000_000
    && metrics.width! >= 1 && metrics.width! <= 1_000_000 && metrics.height! >= 1 && metrics.height! <= 1_000_000
    && metrics.scaleX! > 0 && metrics.scaleX! <= 100 && metrics.scaleY! > 0 && metrics.scaleY! <= 100
    && metrics.contentWidth! >= metrics.width! && metrics.contentWidth! <= 1_000_000
    && metrics.contentHeight! >= metrics.height! && metrics.contentHeight! <= 1_000_000
    && metrics.scrollLeft! >= 0 && metrics.scrollLeft! <= metrics.contentWidth!
    && metrics.scrollTop! >= 0 && metrics.scrollTop! <= metrics.contentHeight!;
}

function getParams(): PresentParams | null {
  const params = new URLSearchParams(window.location.search);
  const layout = params.get('layout');
  const entry = params.get('entry');
  const base = params.get('base');
  if ((layout !== 'iframe' && layout !== 'webview') || !entry || !base) return null;
  try {
    const baseUrl = new URL(base);
    if (baseUrl.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(baseUrl.hostname)) return null;
    if (entry.startsWith('/') || entry.includes('\\') || entry.split('/').some((part) => !part || part === '.' || part === '..')) return null;
    const parsedFiles: unknown = JSON.parse(params.get('files') ?? '[]');
    if (!Array.isArray(parsedFiles) || parsedFiles.length === 0) return null;
    if (!parsedFiles.every((file) => file && typeof file.path === 'string' && typeof file.title === 'string')) return null;
    const files = parsedFiles as SlideFile[];
    if (!files.some((file) => file.path === entry)) return null;
    if (files.some((file) => file.path.startsWith('/') || file.path.includes('\\') || file.path.split('/').some((part) => !part || part === '.' || part === '..'))) return null;
    return {
      layout,
      entry,
      base: baseUrl.href,
      files,
      selected: Math.max(0, Math.min(files.length - 1, Number.parseInt(params.get('selected') ?? '0', 10) || 0)),
      selector: params.get('selector') ?? '',
    };
  } catch {
    return null;
  }
}

function pathUrl(base: string, path: string): string {
  if (!path || path.startsWith('/') || path.includes('\\') || path.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error('Invalid project-relative presentation path.');
  }
  const baseUrl = new URL(base);
  const url = new URL(path.split('/').map(encodeURIComponent).join('/'), baseUrl);
  if (url.origin !== baseUrl.origin || !url.pathname.startsWith(baseUrl.pathname)) {
    throw new Error('Presentation path escaped its local project origin.');
  }
  return url.href;
}

export function Presenter() {
  const params = useMemo(getParams, []);
  const frame = useRef<HTMLIFrameElement>(null);
  const deckStateRef = useRef<DeckStateMessage | null>(null);
  const [index, setIndex] = useState(params?.selected ?? 0);
  const [deckState, setDeckState] = useState<DeckStateMessage | null>(null);
  const [slideViewport, setSlideViewport] = useState<SlideViewportMetrics | null>(null);
  const [zoom, setZoom] = useState(100);
  const [error, setError] = useState('');
  const [theme] = useState<'light' | 'dark'>(() => {
    try { return localStorage.getItem('classroom-presenter-studio-theme-v1') === 'light' ? 'light' : 'dark'; }
    catch { return 'dark'; }
  });

  const activeSlide = params?.files[index];
  useEffect(() => {
    deckStateRef.current = null;
    setDeckState(null);
    setSlideViewport(null);
  }, [activeSlide?.path]);
  const activeUrl = useMemo(() => {
    if (!params || !activeSlide) return '';
    const url = new URL(pathUrl(params.base, activeSlide.path));
    if (params.selector) url.searchParams.set('classroom-slide-selector', params.selector);
    return url.href;
  }, [params, activeSlide]);

  useEffect(() => {
    if (!params || params.layout !== 'webview' || !activeSlide) return;
    const preview = new WebviewWindow('deck-preview', {
      url: activeUrl,
      title: activeSlide.title || 'Presentation',
      width: window.screen.availWidth,
      height: window.screen.availHeight,
      fullscreen: true,
      decorations: false,
      resizable: true,
    });
    preview.once('tauri://error', (event) => setError(`Could not open preview WebView: ${String(event.payload)}`));
    return () => { void preview.close(); };
  }, [params, activeSlide, activeUrl]);

  useEffect(() => {
    if (!params || params.layout !== 'iframe') return;
    function onMessage(event: MessageEvent<unknown>) {
      if (event.origin !== new URL(params!.base).origin || event.source !== frame.current?.contentWindow) return;
      const message = event.data as { type?: unknown; count?: unknown; index?: unknown; framework?: unknown; direction?: unknown };
      if (message?.type === 'classroom:deck-key' && (message.direction === 1 || message.direction === -1)) {
        routeDeckKey(message.direction as -1 | 1);
        return;
      }
      if (message?.type === 'classroom:fullscreen') {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
        else void document.documentElement.requestFullscreen().catch(() => undefined);
        return;
      }
      if (message?.type === 'classroom:exit-fullscreen') {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
        return;
      }
      if (message?.type === 'classroom:slide-viewport') {
        if (isSlideViewportMetrics(message) && message.entryPath === new URL(activeUrl).pathname) setSlideViewport(message);
        return;
      }
      if (message?.type !== 'classroom:deck-state') return;
      if (typeof message.count !== 'number' || typeof message.index !== 'number') return;
      if (!Number.isInteger(message.count) || !Number.isInteger(message.index)) return;
      if (message.count < 1 || message.index < 0 || message.index >= message.count) return;
      if (!['reveal', 'marked-sections', 'manual-selector', 'none'].includes(String(message.framework))) return;
      const state = message as DeckStateMessage;
      deckStateRef.current = state;
      setDeckState(state);
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [params, activeUrl]);

  function navigate(direction: -1 | 1) {
    if (params?.layout === 'iframe' && params.files.length === 1 && frame.current?.contentWindow) {
      frame.current.contentWindow.postMessage({ type: 'classroom:navigate', direction }, new URL(params.base).origin);
      return;
    }
    setIndex((current) => Math.min(Math.max(current + direction, 0), (params?.files.length ?? 1) - 1));
  }

  async function exitPresentation() {
    if (params?.layout === 'webview') {
      try {
        const preview = await WebviewWindow.getByLabel('deck-preview');
        await preview?.close();
      } catch {
        // Keep the return path available even if the auxiliary preview has already closed.
      }
    }
    window.location.assign('/index.html?restorePresentation=1');
  }

  function routeDeckKey(direction: -1 | 1) {
    if (!params) return;
    const state = deckStateRef.current;
    const internalCanNavigate = !!state && state.count > 1
      && (direction > 0 ? state.index < state.count - 1 : state.index > 0);
    if (params.files.length === 1 || internalCanNavigate) {
      frame.current?.contentWindow?.postMessage({ type: 'classroom:navigate', direction }, new URL(params.base).origin);
    } else if (params.files.length > 1) {
      setIndex((current) => Math.min(Math.max(current + direction, 0), params.files.length - 1));
    }
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('input, textarea, select, a, [contenteditable="true"], [role="textbox"]')) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') { event.preventDefault(); routeDeckKey(1); }
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') { event.preventDefault(); routeDeckKey(-1); }
      if (event.key.toLowerCase() === 'f' && !event.ctrlKey && !event.altKey) {
        if (!document.fullscreenElement) void document.documentElement.requestFullscreen().catch(() => undefined);
        else void document.exitFullscreen();
      }
      if (event.key === 'Escape' && document.fullscreenElement) void document.exitFullscreen();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [params]);

  if (!params || !activeSlide) return <main className="present-error">This presentation link is invalid or expired.</main>;

  return (
    <main className="presenter" data-theme={theme}>
      {params.layout === 'iframe' && <div id="presenter-dock-host" className="presenter-dock-host" />}
      {params.layout === 'iframe' ? (
        <div className="presentation-surface" style={{ transform: `scale(${zoom / 100})` }}>
          <iframe
            ref={frame}
            key={activeSlide.path}
            className="deck-frame"
            title="Classroom presentation"
            src={activeUrl}
            sandbox="allow-scripts allow-same-origin"
            allow="fullscreen; autoplay"
          />
          {activeSlide && <AnnotationLayer
            slidePath={activeSlide.path}
            slideIndex={deckState && deckState.count > 1 ? deckState.index : 0}
            viewport={slideViewport}
          />}
        </div>
      ) : (
        <div className="separate-preview-notice">Separate WebView prototype is open. Close this window to return to the workspace.</div>
      )}

      <aside className="teacher-toolbar" aria-label="Presentation controls">
        {params.layout === 'iframe' && <>
          <div className="teacher-toolbar-group" aria-label="Zoom controls">
            <button onClick={() => setZoom((current) => Math.max(60, current - 10))} disabled={zoom <= 60} aria-label="Zoom out" title="Zoom out">−</button>
            <span aria-live="polite">{zoom}%</span>
            <button onClick={() => setZoom((current) => Math.min(200, current + 10))} disabled={zoom >= 200} aria-label="Zoom in" title="Zoom in">+</button>
            <button onClick={() => setZoom(100)} disabled={zoom === 100} aria-label="Reset zoom" title="Reset zoom">100%</button>
          </div>
          <span className="teacher-toolbar-divider" aria-hidden="true" />
          <div className="teacher-toolbar-group" aria-label="Slide navigation">
            <button onClick={() => navigate(-1)} disabled={params.files.length > 1 ? index === 0 : !!deckState && deckState.index === 0} aria-label="Previous slide" title="Previous slide">‹</button>
            <span className="teacher-slide-counter">{params.files.length > 1 ? `${index + 1} / ${params.files.length}` : deckState && deckState.count > 1 ? `${deckState.index + 1} / ${deckState.count}` : activeSlide.title}</span>
            <button onClick={() => navigate(1)} disabled={params.files.length > 1 ? index >= params.files.length - 1 : !!deckState && deckState.index >= deckState.count - 1} aria-label="Next slide" title="Next slide">›</button>
          </div>
          <span className="teacher-toolbar-divider" aria-hidden="true" />
          <div className="teacher-toolbar-group" aria-label="Presentation display">
            <button onClick={() => document.documentElement.requestFullscreen().catch(() => undefined)} aria-label="Fullscreen" title="Fullscreen">⛶</button>
          </div>
        </>}
        <button className="exit-present" onClick={() => void exitPresentation()} aria-label="Exit presentation" title="Exit presentation">×</button>
      </aside>
      {error && <output className="present-error">{error}</output>}
    </main>
  );
}
