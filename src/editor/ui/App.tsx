import { open } from '@tauri-apps/plugin-dialog';
import { invoke } from '@tauri-apps/api/core';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import type { PreviewProject, VisualEditCapabilities, VisualPendingEdit, VisualSelectionNode, VisualStyleState } from '../../types';
import { buildVisualSourcePatches, invertVisualSourcePatches } from '../source-patches.mjs';
import type { SourcePatch } from '../source-patches.mjs';
import { loadStudioRecents, persistStudioTheme, readStudioTheme, rememberStudioDeck, StudioHome, StudioThemeControls } from './StudioHome';
import type { StudioRecentDeck, StudioTheme } from './StudioHome';
import './DeckWorkspace.css';

const MonacoSourceEditor = lazy(() => import('./MonacoSourceEditor').then((module) => ({ default: module.MonacoSourceEditor })));
const SAVED_VISUAL_HISTORY_LIMIT = 20;

function isTauri(): boolean {
  return '__TAURI_INTERNALS__' in window;
}

function projectBase(entryUrl: string): string {
  return entryUrl.slice(0, entryUrl.lastIndexOf('/') + 1);
}

function previewUrl(entryUrl: string, path: string, selector = '', thumbnail = false, revision = 0, editingWorkspace = false): string {
  const url = new URL(path.split('/').map(encodeURIComponent).join('/'), projectBase(entryUrl));
  if (selector) url.searchParams.set('classroom-slide-selector', selector);
  if (thumbnail) url.searchParams.set('classroom-thumbnail', '1');
  if (revision) url.searchParams.set('classroom-preview-revision', String(revision));
  if (editingWorkspace) {
    url.searchParams.set('classroom-editing-preview', '1');
    url.searchParams.set('classroom-parent-origin', window.location.origin);
  }
  return url.href;
}

function parseVisualSelection(data: unknown): VisualSelectionNode[] | null | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const message = data as { type?: unknown; version?: unknown; selection?: unknown };
  if (message.type !== 'classroom:visual-selection' || message.version !== 1) return undefined;
  if (message.selection === null) return null;
  if (!Array.isArray(message.selection) || message.selection.length > 12) return undefined;
  const nodes: VisualSelectionNode[] = [];
  for (const candidate of message.selection) {
    if (!candidate || typeof candidate !== 'object') return undefined;
    const node = candidate as { tag?: unknown; id?: unknown; classes?: unknown };
    if (typeof node.tag !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/i.test(node.tag)) return undefined;
    if (typeof node.id !== 'string' || node.id.length > 128) return undefined;
    if (!Array.isArray(node.classes) || node.classes.length > 8 || !node.classes.every((name) => typeof name === 'string' && name.length <= 80)) return undefined;
    nodes.push({ tag: node.tag.toLowerCase(), id: node.id, classes: node.classes as string[] });
  }
  return nodes.length ? nodes : null;
}

function parseVisualCapabilities(data: unknown): VisualEditCapabilities | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const message = data as { type?: unknown; version?: unknown; capabilities?: unknown };
  if (message.type !== 'classroom:visual-capabilities' || message.version !== 1 || !message.capabilities || typeof message.capabilities !== 'object') return undefined;
  const capabilities = message.capabilities as Record<string, unknown>;
  if (typeof capabilities.canMove !== 'boolean' || typeof capabilities.canResize !== 'boolean' || typeof capabilities.aspectLocked !== 'boolean') return undefined;
  if (!['none', 'animated', 'transformed', 'unsupported', 'resize-unsupported'].includes(String(capabilities.reason))) return undefined;
  return {
    canMove: capabilities.canMove,
    canResize: capabilities.canResize,
    aspectLocked: capabilities.aspectLocked,
    reason: capabilities.reason as VisualEditCapabilities['reason'],
  };
}

function parseVisualStyle(data: unknown): VisualStyleState | null | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const message = data as { type?: unknown; version?: unknown; style?: unknown };
  if (message.type !== 'classroom:visual-style' || message.version !== 1) return undefined;
  if (message.style === null) return null;
  if (!message.style || typeof message.style !== 'object') return undefined;
  const style = message.style as Record<string, unknown>;
  if (typeof style.color !== 'string' || !/^#[\da-f]{6}$/i.test(style.color)
    || typeof style.backgroundColor !== 'string' || !/^#[\da-f]{6}$/i.test(style.backgroundColor)
    || typeof style.borderColor !== 'string' || !/^#[\da-f]{6}$/i.test(style.borderColor)
    || typeof style.fontFamily !== 'string' || style.fontFamily.length > 256
    || typeof style.fontSize !== 'number' || !Number.isFinite(style.fontSize) || style.fontSize < 8 || style.fontSize > 144
    || !['400', '500', '600', '700', '800'].includes(String(style.fontWeight))
    || !['left', 'center', 'right', 'justify'].includes(String(style.textAlign))
    || typeof style.borderWidth !== 'number' || !Number.isFinite(style.borderWidth) || style.borderWidth < 0 || style.borderWidth > 12) return undefined;
  return {
    color: style.color,
    backgroundColor: style.backgroundColor,
    borderColor: style.borderColor,
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontWeight: String(style.fontWeight),
    textAlign: style.textAlign as VisualStyleState['textAlign'],
    borderWidth: style.borderWidth,
  };
}

function parseVisualChanges(data: unknown): VisualPendingEdit[] | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const message = data as { type?: unknown; version?: unknown; edits?: unknown };
  if (message.type !== 'classroom:visual-changes' || message.version !== 1 || !Array.isArray(message.edits) || message.edits.length > 256) return undefined;
  const styleKeys = ['translate', 'scale', 'transform-origin', 'visibility', 'pointer-events', 'color', 'font-family', 'font-size', 'font-weight', 'text-align', 'background-color', 'border-color', 'border-width', 'border-style'];
  const parsed: VisualPendingEdit[] = [];
  for (const candidate of message.edits) {
    if (!candidate || typeof candidate !== 'object') return undefined;
    const edit = candidate as Record<string, unknown>;
    if (!edit.locator || typeof edit.locator !== 'object' || !edit.baseline || typeof edit.baseline !== 'object' || !edit.current || typeof edit.current !== 'object') return undefined;
    const locator = edit.locator as { steps?: unknown; fingerprintText?: unknown; fingerprintAttributes?: unknown };
    if (!Array.isArray(locator.steps) || locator.steps.length < 1 || locator.steps.length > 40 || typeof locator.fingerprintText !== 'string' || locator.fingerprintText.length > 4096
      || !locator.fingerprintAttributes || typeof locator.fingerprintAttributes !== 'object' || Array.isArray(locator.fingerprintAttributes)
      || Object.keys(locator.fingerprintAttributes).length > 16) return undefined;
    const fingerprintAttributes: Record<string, string> = {};
    for (const [name, value] of Object.entries(locator.fingerprintAttributes)) {
      if (!/^(src|alt|title|role|aria-label|name|data-[a-z0-9_.:-]{1,58})$/i.test(name) || typeof value !== 'string' || value.length > 512) return undefined;
      fingerprintAttributes[name] = value;
    }
    const steps: VisualPendingEdit['locator']['steps'] = [];
    for (const rawStep of locator.steps) {
      if (!rawStep || typeof rawStep !== 'object') return undefined;
      const step = rawStep as Record<string, unknown>;
      if (typeof step.tag !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/i.test(step.tag)
        || typeof step.id !== 'string' || step.id.length > 128
        || !Array.isArray(step.classes) || step.classes.length > 32 || !step.classes.every((value) => typeof value === 'string' && value.length <= 80)
        || !Number.isInteger(step.childIndex) || Number(step.childIndex) < 0 || Number(step.childIndex) > 10000) return undefined;
      steps.push({ tag: step.tag.toLowerCase(), id: step.id, classes: step.classes as string[], childIndex: Number(step.childIndex) });
    }
    const parseState = (raw: unknown): VisualPendingEdit['baseline'] | undefined => {
      if (!raw || typeof raw !== 'object') return undefined;
      const state = raw as Record<string, unknown>;
      if (state.text !== null && (typeof state.text !== 'string' || state.text.length > 10000)) return undefined;
      if (!state.styles || typeof state.styles !== 'object') return undefined;
      const styles = state.styles as Record<string, unknown>;
      if (Object.keys(styles).some((key) => !styleKeys.includes(key))) return undefined;
      const clean: Record<string, { value: string; priority: string }> = {};
      for (const [key, rawValue] of Object.entries(styles)) {
        if (!rawValue || typeof rawValue !== 'object') return undefined;
        const entry = rawValue as Record<string, unknown>;
        if (typeof entry.value !== 'string' || entry.value.length > 256 || !['', 'important'].includes(String(entry.priority))) return undefined;
        clean[key] = { value: entry.value, priority: String(entry.priority) };
      }
      return { text: state.text as string | null, styles: clean };
    };
    const baseline = parseState(edit.baseline);
    const current = parseState(edit.current);
    if (!baseline || !current) return undefined;
    parsed.push({ locator: { steps, fingerprintText: locator.fingerprintText, fingerprintAttributes }, baseline, current });
  }
  return parsed;
}

function selectionHelp(capabilities: VisualEditCapabilities | null): string {
  if (!capabilities) return 'Click a supported element. Changes stay in this preview and are discarded when it reloads.';
  if (capabilities.canMove && capabilities.canResize) {
    return `Drag to move; drag a corner to resize. ${capabilities.aspectLocked ? 'Images and SVG keep their ratio; hold Shift to resize freely. ' : ''}Arrow keys nudge; Shift+Arrow moves farther. Delete hides temporarily.`;
  }
  if (capabilities.canMove) return 'Drag to move and use arrow keys to nudge. Resizing is disabled for this element.';
  if (capabilities.reason === 'animated') return 'Direct manipulation is disabled while this element is animated.';
  if (capabilities.reason === 'transformed') return 'This element has an existing transform that direct manipulation would disturb.';
  return 'This element does not have a safe movable box in the current layout.';
}

function selectionLabel(node: VisualSelectionNode): string {
  return `${node.tag}${node.id ? `#${node.id}` : ''}${node.classes.map((name) => `.${name}`).join('')}`;
}

function isTextEditingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.matches('input, textarea, select')
    || target.isContentEditable
    || target.closest('.monaco-editor, input, textarea, select, [contenteditable]:not([contenteditable="false"])') !== null;
}

function sourceLanguage(path: string): 'html' | 'css' | 'javascript' {
  const extension = path.split('.').pop()?.toLowerCase();
  if (extension === 'html' || extension === 'htm') return 'html';
  if (extension === 'css') return 'css';
  return 'javascript';
}

interface SavedVisualTransaction {
  path: string;
  before: string;
  after: string;
  forward: SourcePatch[];
  inverse: SourcePatch[];
}

interface RecoveryDraft {
  relativePath: string;
  baseline: string;
  content: string;
  savedAtMs: number;
}

interface PresentationReturnState {
  version: 1;
  selectedSlide: number;
  layout: 'iframe' | 'webview';
  workspaceLayout: 'single' | 'split';
  manualSelector: string;
  appliedSelector: string;
  editorOpen: boolean;
  sourcePath: string;
  previewRevision: number;
  selectionMode: boolean;
}

const PRESENTATION_RETURN_KEY = 'classroom-studio-presentation-return-v1';

function readPresentationReturnState(): PresentationReturnState | null {
  try {
    const raw = sessionStorage.getItem(PRESENTATION_RETURN_KEY);
    if (!raw) return null;
    const state: unknown = JSON.parse(raw);
    if (!state || typeof state !== 'object') return null;
    const value = state as Record<string, unknown>;
    if (value.version !== 1 || !Number.isInteger(value.selectedSlide) || Number(value.selectedSlide) < 0
      || !['iframe', 'webview'].includes(String(value.layout))
      || !['single', 'split'].includes(String(value.workspaceLayout))
      || typeof value.manualSelector !== 'string' || value.manualSelector.length > 2048
      || typeof value.appliedSelector !== 'string' || value.appliedSelector.length > 2048
      || typeof value.editorOpen !== 'boolean' || typeof value.sourcePath !== 'string' || value.sourcePath.length > 4096
      || !Number.isInteger(value.previewRevision) || Number(value.previewRevision) < 0
      || typeof value.selectionMode !== 'boolean') return null;
    return value as unknown as PresentationReturnState;
  } catch {
    return null;
  }
}

export function App() {
  const [restoringPresentation, setRestoringPresentation] = useState(() => new URLSearchParams(window.location.search).get('restorePresentation') === '1');
  const [project, setProject] = useState<PreviewProject | null>(null);
  const [selectedSlide, setSelectedSlide] = useState(0);
  const [layout, setLayout] = useState<'iframe' | 'webview'>('iframe');
  const [workspaceLayout, setWorkspaceLayout] = useState<'single' | 'split'>('single');
  const [studioTheme, setStudioTheme] = useState<StudioTheme>(readStudioTheme);
  const [manualSelector, setManualSelector] = useState('');
  const [appliedSelector, setAppliedSelector] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [sourcePath, setSourcePath] = useState('');
  const [sourceText, setSourceText] = useState('');
  const [sourceBaseline, setSourceBaseline] = useState('');
  const [sourceDirty, setSourceDirty] = useState(false);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceSaving, setSourceSaving] = useState(false);
  const [sourceStatus, setSourceStatus] = useState('');
  const [previewRevision, setPreviewRevision] = useState(0);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedElement, setSelectedElement] = useState<VisualSelectionNode[] | null>(null);
  const [editCapabilities, setEditCapabilities] = useState<VisualEditCapabilities | null>(null);
  const [canUndoPreview, setCanUndoPreview] = useState(false);
  const [canRedoPreview, setCanRedoPreview] = useState(false);
  const [visualStyle, setVisualStyle] = useState<VisualStyleState | null>(null);
  const [textDraft, setTextDraft] = useState<string | null>(null);
  const [textApplyPending, setTextApplyPending] = useState(false);
  const [textEditMessage, setTextEditMessage] = useState('');
  const [visualChanges, setVisualChanges] = useState<VisualPendingEdit[]>([]);
  const [visualMappingBlocked, setVisualMappingBlocked] = useState(false);
  const [visualSourceSnapshot, setVisualSourceSnapshot] = useState<{ path: string; content: string } | null>(null);
  const [visualSourceLoading, setVisualSourceLoading] = useState(false);
  const [visualSaving, setVisualSaving] = useState(false);
  const [visualSaveMessage, setVisualSaveMessage] = useState('');
  const [navigationRequest, setNavigationRequest] = useState<{ kind: 'slide'; index: number } | { kind: 'present' } | null>(null);
  const [savedVisualUndo, setSavedVisualUndo] = useState<SavedVisualTransaction[]>([]);
  const [savedVisualRedo, setSavedVisualRedo] = useState<SavedVisualTransaction[]>([]);
  const [pendingRecovery, setPendingRecovery] = useState<RecoveryDraft[]>([]);
  const [recoveryConflict, setRecoveryConflict] = useState(false);
  const [recentDecks, setRecentDecks] = useState<StudioRecentDeck[]>(loadStudioRecents);
  const recoverySaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const recoveryTimerRef = useRef<number | null>(null);
  const textEditorRef = useRef<HTMLTextAreaElement>(null);
  const previewFrame = useRef<HTMLIFrameElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const activeSlide = useMemo(
    () => project?.slides[selectedSlide],
    [project, selectedSlide],
  );

  useEffect(() => {
    if (!restoringPresentation) return;
    let current = true;
    async function restoreWorkspace() {
      try {
        const snapshot = readPresentationReturnState();
        if (!snapshot) throw new Error('The previous workspace state could not be restored.');
        const opened = await invoke<PreviewProject>('get_active_preview');
        if (!current) return;
        const slideIndex = Math.min(snapshot.selectedSlide, Math.max(0, opened.slides.length - 1));
        const sourcePath = opened.sources.some((source) => source.path === snapshot.sourcePath)
          ? snapshot.sourcePath
          : opened.sources.find((source) => source.path === opened.slides[slideIndex]?.path)?.path ?? opened.sources[0]?.path ?? '';
        setProject(opened);
        setSelectedSlide(slideIndex);
        setLayout(snapshot.layout);
        setWorkspaceLayout(snapshot.workspaceLayout);
        setManualSelector(snapshot.manualSelector);
        setAppliedSelector(snapshot.appliedSelector);
        setEditorOpen(snapshot.editorOpen && !!sourcePath);
        setSourcePath(sourcePath);
        setPreviewRevision(snapshot.previewRevision);
        setSelectionMode(snapshot.selectionMode);
        setSelectedElement(null);
        setEditCapabilities(null);
        setVisualChanges([]);
        setVisualMappingBlocked(false);
        setPendingRecovery(await invoke<RecoveryDraft[]>('list_recovery_drafts'));
        if (snapshot.editorOpen && sourcePath) {
          setSourceLoading(true);
          try {
            const content = await invoke<string>('read_source_file', { relativePath: sourcePath });
            if (!current) return;
            setSourceText(content);
            setSourceBaseline(content);
            setSourceDirty(false);
            setSourceStatus('Returned from presentation');
          } finally {
            if (current) setSourceLoading(false);
          }
        }
        if (!current) return;
        sessionStorage.removeItem(PRESENTATION_RETURN_KEY);
        window.history.replaceState(window.history.state, '', '/index.html');
      } catch (cause) {
        if (current) setError(`Could not restore the previous workspace: ${cause instanceof Error ? cause.message : String(cause)}`);
      } finally {
        if (current) setRestoringPresentation(false);
      }
    }
    void restoreWorkspace();
    return () => { current = false; };
  }, [restoringPresentation]);

  useEffect(() => {
    if (project) return;
    function onStudioShortcut(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'o' || isTextEditingTarget(event.target) || busy) return;
      event.preventDefault();
      void openProject(false);
    }
    window.addEventListener('keydown', onStudioShortcut);
    return () => window.removeEventListener('keydown', onStudioShortcut);
  }, [project, busy, sourceDirty, visualChanges, visualMappingBlocked]);

  useEffect(() => {
    if (!project || !isTauri() || !sourceDirty || !sourcePath || sourceLoading || sourceSaving || sourceText === sourceBaseline) return;
    const relativePath = sourcePath;
    const baseline = sourceBaseline;
    const content = sourceText;
    recoveryTimerRef.current = window.setTimeout(() => {
      recoverySaveQueueRef.current = recoverySaveQueueRef.current.catch(() => undefined).then(async () => {
        if (!isTauri()) return;
        await invoke('save_recovery_draft', { relativePath, baseline, content });
      }).then(() => {
        if (sourcePath === relativePath && sourceText === content && sourceDirty) setSourceStatus('Recovery draft saved');
      }).catch((cause: unknown) => {
        if (sourcePath === relativePath && sourceText === content) setSourceStatus(`Recovery draft unavailable: ${cause instanceof Error ? cause.message : String(cause)}`);
      });
    }, 900);
    return () => {
      if (recoveryTimerRef.current !== null) window.clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
    };
  }, [project, sourcePath, sourceText, sourceBaseline, sourceDirty, sourceLoading, sourceSaving]);

  useEffect(() => {
    setSelectedElement(null);
    setEditCapabilities(null);
    setCanUndoPreview(false);
    setCanRedoPreview(false);
    setVisualStyle(null);
    setTextDraft(null);
    setTextApplyPending(false);
    setTextEditMessage('');
    setVisualChanges([]);
    setVisualMappingBlocked(false);
    setVisualSaveMessage('');
    setNavigationRequest(null);
  }, [activeSlide?.path]);

  useEffect(() => {
    if (!project || !activeSlide || !selectionMode || !isTauri()) {
      setVisualSourceSnapshot(null);
      setVisualSourceLoading(false);
      return;
    }
    let current = true;
    setVisualSourceSnapshot(null);
    setVisualSourceLoading(true);
    invoke<string>('read_source_file', { relativePath: activeSlide.path })
      .then((content) => { if (current) setVisualSourceSnapshot({ path: activeSlide.path, content }); })
      .catch((cause) => { if (current) setVisualSaveMessage(`Visual source mapping is unavailable: ${cause instanceof Error ? cause.message : String(cause)}`); })
      .finally(() => { if (current) setVisualSourceLoading(false); });
    return () => { current = false; };
  }, [project, activeSlide?.path, selectionMode, previewRevision]);

  useEffect(() => {
    if (!project || !selectionMode || !activeSlide) return;
    const previewOrigin = new URL(project.entryUrl).origin;
    function onMessage(event: MessageEvent<unknown>) {
      if (event.origin !== previewOrigin || event.source !== previewFrame.current?.contentWindow) return;
      const capabilities = parseVisualCapabilities(event.data);
      if (capabilities) {
        setEditCapabilities(capabilities);
        return;
      }
      const style = parseVisualStyle(event.data);
      if (style !== undefined) {
        setVisualStyle(style);
        return;
      }
      if (event.data && typeof event.data === 'object') {
        const message = event.data as { type?: unknown; version?: unknown; canUndo?: unknown; canRedo?: unknown; editable?: unknown; text?: unknown; reason?: unknown; applied?: unknown; action?: unknown; unmappedCount?: unknown };
        if (message.type === 'classroom:visual-changes' && message.version === 1) {
          const changes = parseVisualChanges(event.data);
          if (!changes || !Number.isInteger(message.unmappedCount) || Number(message.unmappedCount) < 0 || Number(message.unmappedCount) > 10000) {
            setVisualMappingBlocked(true);
            setVisualChanges([]);
            setVisualSaveMessage('Some preview edits could not be safely mapped to source. Reload or discard them before leaving this slide.');
          } else {
            setVisualChanges(changes);
            if (Number(message.unmappedCount) > 0) {
              setVisualMappingBlocked(true);
              setVisualSaveMessage('Some selected elements have no safe source locator. Saving is blocked; discard or reload these preview edits.');
            } else {
              setVisualMappingBlocked(false);
              setVisualSaveMessage('');
            }
          }
          return;
        }
        if (message.type === 'classroom:visual-mapping-error' && message.version === 1) {
          setVisualMappingBlocked(true);
          setVisualSaveMessage(typeof message.reason === 'string' ? message.reason.slice(0, 300) : 'Visual edits cannot be mapped safely.');
          return;
        }
        if (message.type === 'classroom:visual-history' && message.version === 1 && typeof message.canUndo === 'boolean' && typeof message.canRedo === 'boolean') {
          setCanUndoPreview(message.canUndo);
          setCanRedoPreview(message.canRedo);
          return;
        }
        if (message.type === 'classroom:visual-history-empty' && message.version === 1 && (message.action === 'undo' || message.action === 'redo')) {
          if (message.action === 'undo') void undoSavedVisual();
          else void redoSavedVisual();
          return;
        }
        if (message.type === 'classroom:visual-text-edit' && message.version === 1 && typeof message.editable === 'boolean') {
          setTextDraft(message.editable && typeof message.text === 'string' && message.text.length <= 10000 ? message.text : null);
          setTextApplyPending(false);
          setTextEditMessage(typeof message.reason === 'string' ? message.reason.slice(0, 300) : '');
          return;
        }
        if (message.type === 'classroom:visual-text-result' && message.version === 1 && typeof message.applied === 'boolean') {
          setTextApplyPending(false);
          if (message.applied) {
            setTextDraft(null);
            setTextEditMessage('Text updated in this preview only.');
          } else {
            setTextEditMessage(typeof message.reason === 'string' ? message.reason.slice(0, 300) : 'The preview could not apply this text edit.');
          }
          return;
        }
      }
      const selection = parseVisualSelection(event.data);
      if (selection !== undefined) {
        setSelectedElement(selection);
        setTextDraft(null);
        setTextApplyPending(false);
        setTextEditMessage('');
      }
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [project, selectionMode, activeSlide, visualChanges, savedVisualUndo, savedVisualRedo, sourceDirty, visualSaving]);

  useEffect(() => {
    if (textDraft !== null) textEditorRef.current?.focus();
  }, [textDraft]);

  useEffect(() => {
    if (!project || !selectionMode || !activeSlide) return;
    const previewOrigin = new URL(project.entryUrl).origin;
    function onWorkspaceKeyDown(event: KeyboardEvent) {
      if (visualSaving) return;
      if (isTextEditingTarget(event.target) || event.altKey) return;
      const arrow = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key);
      const history = (event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase());
      const temporaryDelete = event.key === 'Delete' || event.key === 'Backspace';
      const deselect = event.key === 'Escape';
      if (!arrow && !history && !temporaryDelete && !deselect) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      previewFrame.current?.contentWindow?.postMessage({
        type: 'classroom:visual-key',
        version: 1,
        key: event.key,
        shiftKey: event.shiftKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
      }, previewOrigin);
    }
    window.addEventListener('keydown', onWorkspaceKeyDown, true);
    return () => window.removeEventListener('keydown', onWorkspaceKeyDown, true);
  }, [project, selectionMode, activeSlide, visualSaving]);

  useEffect(() => {
    if (project && activeSlide) sendSelectionMode(selectionMode);
  }, [project, activeSlide?.path, previewRevision, selectionMode]);

  function sendSelectionCommand(message: Record<string, unknown>): boolean {
    if (!project || !previewFrame.current?.contentWindow) return false;
    previewFrame.current.contentWindow.postMessage({ ...message, version: 1 }, new URL(project.entryUrl).origin);
    return true;
  }

  function hasUnsavedVisualChanges(): boolean {
    return visualChanges.length > 0 || visualMappingBlocked;
  }

  async function saveVisualChanges(): Promise<boolean> {
    if (visualMappingBlocked) {
      setVisualSaveMessage('Saving is blocked because one or more preview edits do not have a safe source mapping. Discard or reload these edits.');
      return false;
    }
    if (!visualChanges.length) return true;
    if (sourceDirty) {
      setVisualSaveMessage('Save or discard source-editor changes before saving visual edits.');
      return false;
    }
    if (!activeSlide || !visualSourceSnapshot || visualSourceSnapshot.path !== activeSlide.path || visualSourceLoading) {
      setVisualSaveMessage('The active slide source is still loading. Try saving again in a moment.');
      return false;
    }
    setVisualSaving(true);
    setVisualSaveMessage('Checking source mapping and saving…');
    sendSelectionCommand({ type: 'classroom:visual-save-lock', locked: true });
    try {
      const patches = buildVisualSourcePatches(visualSourceSnapshot.content, visualChanges);
      const updated = await invoke<string>('apply_visual_source_patches', {
        relativePath: activeSlide.path,
        expectedContent: visualSourceSnapshot.content,
        patches,
      });
      const transaction: SavedVisualTransaction = {
        path: activeSlide.path,
        before: visualSourceSnapshot.content,
        after: updated,
        forward: patches,
        inverse: invertVisualSourcePatches(patches),
      };
      setSavedVisualUndo((history) => [...history, transaction].slice(-SAVED_VISUAL_HISTORY_LIMIT));
      setSavedVisualRedo((history) => history.filter((item) => item.path !== activeSlide.path));
      setVisualSourceSnapshot({ path: activeSlide.path, content: updated });
      setVisualChanges([]);
      setVisualSaveMessage('Visual changes saved. Undo and redo remain available in this editing session.');
      if (sourcePath === activeSlide.path) {
        setSourceText(updated);
        setSourceBaseline(updated);
        setSourceDirty(false);
        setSourceStatus('Saved visual changes');
      }
      setCanUndoPreview(false);
      setCanRedoPreview(false);
      sendSelectionCommand({ type: 'classroom:visual-save-ack', clearHistory: true });
      return true;
    } catch (cause) {
      setVisualSaveMessage(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      sendSelectionCommand({ type: 'classroom:visual-save-lock', locked: false });
      setVisualSaving(false);
    }
  }

  async function applySavedVisualHistory(direction: 'undo' | 'redo'): Promise<void> {
    if (!activeSlide || hasUnsavedVisualChanges() || sourceDirty || visualSaving) return;
    const history = direction === 'undo' ? savedVisualUndo : savedVisualRedo;
    let index = -1;
    for (let cursor = history.length - 1; cursor >= 0; cursor -= 1) {
      if (history[cursor].path === activeSlide.path) { index = cursor; break; }
    }
    if (index < 0) return;
    const transaction = history[index];
    const expectedContent = direction === 'undo' ? transaction.after : transaction.before;
    const patches = direction === 'undo' ? transaction.inverse : transaction.forward;
    setVisualSaving(true);
    setVisualSaveMessage(direction === 'undo' ? 'Undoing saved visual changes…' : 'Redoing saved visual changes…');
    try {
      const updated = await invoke<string>('apply_visual_source_patches', {
        relativePath: transaction.path,
        expectedContent,
        patches,
      });
      if (direction === 'undo') {
        setSavedVisualUndo((items) => items.filter((_, itemIndex) => itemIndex !== index));
        setSavedVisualRedo((items) => [...items, transaction]);
      } else {
        setSavedVisualRedo((items) => items.filter((_, itemIndex) => itemIndex !== index));
        setSavedVisualUndo((items) => [...items, transaction].slice(-SAVED_VISUAL_HISTORY_LIMIT));
      }
      setVisualChanges([]);
      setVisualSourceSnapshot({ path: transaction.path, content: updated });
      if (sourcePath === transaction.path) {
        setSourceText(updated);
        setSourceBaseline(updated);
        setSourceDirty(false);
        setSourceStatus(`${direction === 'undo' ? 'Undid' : 'Redid'} saved visual changes`);
      }
      setCanUndoPreview(false);
      setCanRedoPreview(false);
      setPreviewRevision((revision) => revision + 1);
      setVisualSaveMessage(`${direction === 'undo' ? 'Undid' : 'Redid'} saved visual changes.`);
    } catch (cause) {
      setVisualSaveMessage(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setVisualSaving(false);
    }
  }

  async function undoSavedVisual(): Promise<void> { await applySavedVisualHistory('undo'); }
  async function redoSavedVisual(): Promise<void> { await applySavedVisualHistory('redo'); }

  function undoVisual() {
    if (canUndoPreview) sendSelectionCommand({ type: 'classroom:visual-undo' });
    else void undoSavedVisual();
  }

  function redoVisual() {
    if (canRedoPreview) sendSelectionCommand({ type: 'classroom:visual-redo' });
    else void redoSavedVisual();
  }

  function requestSlideChange(index: number) {
    if (index === selectedSlide) return;
    if (hasUnsavedVisualChanges()) setNavigationRequest({ kind: 'slide', index });
    else setSelectedSlide(index);
  }

  function completeNavigation(request: typeof navigationRequest) {
    if (!request) return;
    setNavigationRequest(null);
    if (request.kind === 'slide') setSelectedSlide(request.index);
    else enterPresentation();
  }

  function enterPresentation() {
    if (!project) return;
    const returnState: PresentationReturnState = {
      version: 1,
      selectedSlide,
      layout,
      workspaceLayout,
      manualSelector,
      appliedSelector,
      editorOpen,
      sourcePath,
      previewRevision,
      selectionMode,
    };
    try {
      sessionStorage.setItem(PRESENTATION_RETURN_KEY, JSON.stringify(returnState));
    } catch (cause) {
      setError(`Could not preserve the current workspace before presenting: ${cause instanceof Error ? cause.message : String(cause)}`);
      return;
    }
    window.location.assign(makePresentationUrl());
  }

  function makePresentationUrl(
    targetProject: PreviewProject | null = project,
    targetSlide = selectedSlide,
    targetSelector = appliedSelector,
  ): string {
    if (!targetProject || !targetProject.slides[targetSlide]) return '/';
    const query = new URLSearchParams({
      layout,
      entry: targetProject.slides[targetSlide].path,
      base: projectBase(targetProject.entryUrl),
      files: JSON.stringify(targetProject.slides),
      selected: String(targetSlide),
      selector: targetSelector,
    });
    return `/present.html?${query.toString()}`;
  }

  async function saveAndContinueNavigation() {
    const request = navigationRequest;
    if (await saveVisualChanges()) completeNavigation(request);
  }

  function discardAndContinueNavigation() {
    const request = navigationRequest;
    setVisualChanges([]);
    setVisualMappingBlocked(false);
    completeNavigation(request);
  }

  function discardVisualChanges() {
    if (!activeSlide) return;
    setVisualChanges([]);
    setVisualMappingBlocked(false);
    setPreviewRevision((revision) => revision + 1);
    setVisualSaveMessage('Unsaved visual changes discarded; the slide was reloaded from source.');
  }

  function updateVisualStyle(property: string, value: string | number) {
    if (!visualStyle) return;
    if (typeof value === 'number' && (!Number.isFinite(value) || value < (property === 'fontSize' ? 8 : 0) || value > (property === 'fontSize' ? 144 : 12))) return;
    sendSelectionCommand({ type: 'classroom:visual-style', property, value });
  }

  function applyTextDraft() {
    if (textDraft === null || textDraft.length > 10000 || textApplyPending) return;
    if (sendSelectionCommand({ type: 'classroom:visual-text-apply', text: textDraft })) {
      setTextApplyPending(true);
      setTextEditMessage('Applying text…');
    } else {
      setTextEditMessage('The preview is unavailable. Your text is still here; try again.');
    }
  }

  function sendSelectionMode(enabled: boolean) {
    if (!project || !previewFrame.current?.contentWindow) return;
    previewFrame.current.contentWindow.postMessage({ type: 'classroom:editor-toggle', version: 1, enabled }, new URL(project.entryUrl).origin);
  }

  async function loadSelectedProject(selected: string, directory: boolean, presentImmediately = false): Promise<void> {
    if (sourceDirty) {
      setError('Save or discard source-editor changes before opening another project.');
      return;
    }
    if (hasUnsavedVisualChanges()) {
      setError('Save or discard visual changes before opening another project.');
      return;
    }
    const opened = await invoke<PreviewProject>('start_preview', { selectedPath: selected });
    const fileLabel = selected.split(/[\\/]/).filter(Boolean).at(-1) ?? opened.rootName;
    const deckTitle = directory ? opened.rootName : fileLabel.replace(/\.html?$/i, '') || fileLabel;
    setRecentDecks((current) => rememberStudioDeck({
      path: selected,
      directory,
      title: deckTitle,
      slideTitle: opened.slides[0]?.title || deckTitle,
      slideCount: opened.slides.length,
      openedAt: Date.now(),
    }, current));
    const initialSourcePath = opened.sources.find((source) => source.path === opened.slides[0]?.path)?.path ?? opened.sources[0]?.path ?? '';
    if (presentImmediately) {
      const returnState: PresentationReturnState = {
        version: 1,
        selectedSlide: 0,
        layout,
        workspaceLayout: 'single',
        manualSelector: opened.slideSelector,
        appliedSelector: opened.slideSelector,
        editorOpen: false,
        sourcePath: initialSourcePath,
        previewRevision: 0,
        selectionMode: false,
      };
      try {
        sessionStorage.setItem(PRESENTATION_RETURN_KEY, JSON.stringify(returnState));
      } catch (cause) {
        setError(`Could not preserve the Studio state before presenting: ${cause instanceof Error ? cause.message : String(cause)}`);
        return;
      }
      window.location.assign(makePresentationUrl(opened, 0, opened.slideSelector));
      return;
    }

      setProject(opened);
      setSavedVisualUndo([]);
      setSavedVisualRedo([]);
      setSelectedSlide(0);
      setManualSelector(opened.slideSelector);
      setAppliedSelector(opened.slideSelector);
      setSourcePath(initialSourcePath);
      setSourceText('');
      setSourceBaseline('');
      setSourceDirty(false);
      setEditorOpen(false);
      setSourceStatus('');
      setPreviewRevision(0);
      setSelectionMode(false);
      setSelectedElement(null);
      setEditCapabilities(null);
      setCanUndoPreview(false);
      setCanRedoPreview(false);
      setPendingRecovery([]);
      setRecoveryConflict(false);
      if (initialSourcePath) {
        const drafts = await invoke<RecoveryDraft[]>('list_recovery_drafts');
        const available: RecoveryDraft[] = [];
        for (const draft of drafts) {
          const actual = await invoke<string>('read_source_file', { relativePath: draft.relativePath });
          if (actual === draft.content) {
            await invoke('clear_recovery_draft', { relativePath: draft.relativePath });
          } else available.push(draft);
        }
        setPendingRecovery(available);
      }
  }

  async function openProject(directory: boolean) {
    if (!isTauri()) {
      setError('Open this prototype in its Tauri desktop window to select local projects.');
      return;
    }

    setError('');
    setBusy(true);
    try {
      const selected = await open({
        directory,
        multiple: false,
        ...(directory ? {} : { filters: [{ name: 'HTML presentations', extensions: ['html', 'htm'] }] }),
        title: directory ? 'Open presentation folder' : 'Open HTML presentation',
      });
      if (typeof selected !== 'string') return;
      await loadSelectedProject(selected, directory);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function openRecentDeck(deck: StudioRecentDeck, mode: 'workspace' | 'present') {
    setError('');
    setBusy(true);
    try {
      await loadSelectedProject(deck.path, deck.directory, mode === 'present');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function applySlideSelector() {
    if (hasUnsavedVisualChanges()) {
      setVisualSaveMessage('Save or discard visual changes before reloading the slide with a new selector.');
      return;
    }
    const selector = manualSelector.trim();
    setAppliedSelector(selector);
    try {
      await invoke('save_slide_selector', { selector });
      setError('');
    } catch (cause) {
      setError(`Preview updated, but the project setting could not be saved: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }

  async function loadSource(path: string) {
    setSourceLoading(true);
    setError('');
    try {
      const content = await invoke<string>('read_source_file', { relativePath: path });
      setSourcePath(path);
      setSourceText(content);
      setSourceBaseline(content);
      setSourceDirty(false);
      setSourceStatus('Saved source');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSourceLoading(false);
    }
  }

  async function saveSource(): Promise<boolean> {
    if (hasUnsavedVisualChanges()) {
      setVisualSaveMessage('Save or discard visual changes before saving source-editor changes.');
      return false;
    }
    if (!sourcePath || !sourceDirty || sourceSaving) return !sourceDirty;
    setSourceSaving(true);
    setSourceStatus('Saving…');
    setError('');
    try {
      if (recoveryTimerRef.current !== null) window.clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
      await recoverySaveQueueRef.current.catch(() => undefined);
      await invoke('save_source_file', { relativePath: sourcePath, expectedContent: sourceBaseline, content: sourceText });
      setSourceDirty(false);
      setSourceBaseline(sourceText);
      setSourceStatus('Saved; preview refreshed');
      setSelectedElement(null);
      setPreviewRevision((revision) => revision + 1);
      try {
        await invoke('clear_recovery_draft', { relativePath: sourcePath });
      } catch (cause) {
        setSourceStatus(`Saved; recovery cleanup failed: ${cause instanceof Error ? cause.message : String(cause)}`);
      }
      setPendingRecovery((drafts) => drafts.filter((draft) => draft.relativePath !== sourcePath));
      setRecoveryConflict(false);
      return true;
    } catch (cause) {
      setSourceStatus('Save failed');
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      setSourceSaving(false);
    }
  }

  async function restoreRecoveryDraft(draft: RecoveryDraft) {
    try {
      const current = await invoke<string>('read_source_file', { relativePath: draft.relativePath });
      const conflict = current !== draft.baseline;
      setRecoveryConflict(conflict);
      setSourcePath(draft.relativePath);
      setSourceBaseline(draft.baseline);
      setSourceText(draft.content);
      setSourceDirty(true);
      setEditorOpen(true);
      setSourceStatus(conflict ? 'Recovered draft; source changed since this draft was made. Saving is blocked until you reload and reconcile it.' : 'Recovered draft; save it to apply these changes.');
      setPendingRecovery((drafts) => drafts.filter((item) => item.relativePath !== draft.relativePath));
    } catch (cause) {
      setError(`Could not open recovery draft: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }

  async function dismissRecoveryDraft(draft: RecoveryDraft) {
    try {
      await invoke('clear_recovery_draft', { relativePath: draft.relativePath });
      setPendingRecovery((drafts) => drafts.filter((item) => item.relativePath !== draft.relativePath));
    } catch (cause) {
      setError(`Could not clear recovery draft: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }

  async function discardRecoveryAndReload() {
    if (!sourcePath) return;
    const path = sourcePath;
    await loadSource(path);
    try {
      await invoke('clear_recovery_draft', { relativePath: path });
      setPendingRecovery((drafts) => drafts.filter((draft) => draft.relativePath !== path));
      setRecoveryConflict(false);
    } catch (cause) {
      setSourceStatus(`Source reloaded; recovery cleanup failed: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }

  async function chooseSource(path: string) {
    if (path === sourcePath) return;
    if (sourceDirty && !(await saveSource())) return;
    await loadSource(path);
  }

  async function toggleSourceEditor() {
    if (editorOpen) {
      setEditorOpen(false);
      if (workspaceLayout === 'split') setWorkspaceLayout('single');
      return;
    }
    setEditorOpen(true);
    setWorkspaceLayout('split');
    if (sourcePath && !sourceDirty) await loadSource(sourcePath);
  }

  function startPresentation() {
    if (!project || !activeSlide || !isTauri()) return;
    if (textDraft !== null || textApplyPending) {
      setError('Apply or cancel the open text edit before starting the presentation.');
      return;
    }
    if (sourceDirty) {
      setError('Save source changes before starting the presentation.');
      return;
    }
    if (hasUnsavedVisualChanges()) {
      setNavigationRequest({ kind: 'present' });
      return;
    }
    enterPresentation();
  }

  const hasSavedUndo = !!activeSlide && savedVisualUndo.some((transaction) => transaction.path === activeSlide.path);
  const hasSavedRedo = !!activeSlide && savedVisualRedo.some((transaction) => transaction.path === activeSlide.path);
  const canUndoVisual = canUndoPreview || hasSavedUndo;
  const canRedoVisual = canRedoPreview || hasSavedRedo;

  if (restoringPresentation) {
    return <main className="workspace"><section className="welcome-panel"><p className="status">Returning to your presentation workspace…</p></section></main>;
  }

  if (!project) {
    return <StudioHome
      recents={recentDecks}
      theme={studioTheme}
      busy={busy}
      error={error}
      onThemeChange={(theme) => { setStudioTheme(theme); persistStudioTheme(theme); }}
      onOpenFile={() => void openProject(false)}
      onOpenFolder={() => void openProject(true)}
      onOpenRecent={(deck, mode) => void openRecentDeck(deck, mode)}
    />;
  }

  return (
    <main className={`workspace deck-workspace-shell theme-${studioTheme}`}>
      {project && activeSlide && (
        <section className={`project-panel deck-workspace ${editorOpen && workspaceLayout === 'split' ? 'is-split' : 'is-single'}`} data-theme={studioTheme}>
          <header className="deck-workspace-header">
            <div className="deck-workspace-heading">
              <button className="deck-open-button" type="button" disabled={busy} onClick={() => void openProject(false)} title="Open another HTML presentation">
                <span aria-hidden="true">←</span><span>Open</span>
              </button>
              <div className="deck-active-title">
                <span className="deck-project-name">{project.rootName}</span>
                <strong>{String(selectedSlide + 1).padStart(2, '0')} · {activeSlide.title || activeSlide.path}</strong>
                <span className="deck-slide-count">{project.slides.length} {project.slides.length === 1 ? 'slide' : 'slides'}</span>
              </div>
            </div>
            <div className="deck-header-actions">
              <button className={`deck-header-tool${selectionMode ? ' is-active' : ''}`} type="button" aria-pressed={selectionMode} disabled={selectionMode && hasUnsavedVisualChanges()} onClick={() => { setSelectedElement(null); setEditCapabilities(null); setSelectionMode((enabled) => !enabled); }}>
                <span aria-hidden="true">⌖</span><span>{selectionMode ? 'Selecting' : 'Select element'}</span>
              </button>
              {project.sources.length > 0 && <button className="deck-header-tool" type="button" onClick={() => void toggleSourceEditor()}><span aria-hidden="true">{editorOpen ? '×' : '</>'}</span><span>{editorOpen ? 'Close source' : 'Edit source'}</span></button>}
              <StudioThemeControls theme={studioTheme} onChange={(theme) => { setStudioTheme(theme); persistStudioTheme(theme); }} />
              <button className="deck-present-button" type="button" disabled={busy} onClick={startPresentation}><span aria-hidden="true">▶</span><span>Present</span></button>
            </div>
          </header>

          <div className="deck-status-strip">
            <p id="deck-inspector-status" role="status">{selectionMode ? selectionHelp(editCapabilities) : 'Turn on Select element to inspect or edit elements directly on the slide.'}</p>
            {error && <span className="deck-inline-error" role="alert">{error}</span>}
            {busy && <span className="deck-busy-status" role="status">Opening presentation…</span>}
          </div>

          {pendingRecovery.length > 0 && (
            <section className="recovery-panel" aria-label="Recovered editor drafts">
              <div><strong>Unsaved drafts were recovered.</strong><span>Review a draft before applying it. Recovery data is kept in ClassroomStudio’s app-data folder.</span></div>
              {pendingRecovery.map((draft) => <div className="recovery-draft-row" key={draft.relativePath}>
                <span>{draft.relativePath} · {new Date(draft.savedAtMs).toLocaleString()}</span>
                <button className="button button-primary" onClick={() => void restoreRecoveryDraft(draft)}>Review draft</button>
                <button className="button button-secondary" onClick={() => void dismissRecoveryDraft(draft)}>Dismiss</button>
              </div>)}
            </section>
          )}
          {recoveryConflict && <p className="recovery-conflict" role="alert">The source changed after this recovery draft was saved. ClassroomStudio will not overwrite it. Reload the current source and reconcile the recovered text before saving.</p>}

          <div className={`deck-workspace-content${editorOpen && workspaceLayout === 'split' ? ' is-split' : ''}`}>
          {editorOpen && sourcePath && (
            <section className="source-editor-panel" aria-label="HTML, CSS, and JavaScript source editor">
              <div className="source-editor-toolbar">
                <label>
                  <span>Project source</span>
                  <select value={sourcePath} disabled={sourceLoading || sourceSaving} onChange={(event) => void chooseSource(event.target.value)}>
                    {project.sources.map((source) => <option key={source.path} value={source.path}>{source.path}</option>)}
                  </select>
                </label>
                <span className="source-editor-status" role="status">{sourceStatus}</span>
                {(recoveryConflict || error.includes('changed outside the editor')) && <button className="button button-secondary" onClick={() => void discardRecoveryAndReload()}>Discard draft and reload file</button>}
                <button className="button button-primary" onClick={() => void saveSource()} disabled={!sourceDirty || sourceSaving || sourceLoading}>
                  {sourceSaving ? 'Saving…' : 'Save source'}
                </button>
              </div>
              {sourceLoading ? (
                <p className="source-editor-loading">Loading source…</p>
              ) : (
                <Suspense fallback={<p className="source-editor-loading">Loading Monaco editor…</p>}>
                  <MonacoSourceEditor
                    value={sourceText}
                    language={sourceLanguage(sourcePath)}
                    readOnly={sourceSaving}
                    onChange={(value) => {
                      setSourceText(value);
                      setSourceDirty(value !== sourceBaseline);
                      setSourceStatus(value === sourceBaseline ? 'No unsaved changes' : 'Unsaved changes');
                      if (value === sourceBaseline && sourcePath && isTauri()) {
                        if (recoveryTimerRef.current !== null) window.clearTimeout(recoveryTimerRef.current);
                        recoveryTimerRef.current = null;
                        recoverySaveQueueRef.current = recoverySaveQueueRef.current.catch(() => undefined).then(() => invoke('clear_recovery_draft', { relativePath: sourcePath })).then(() => undefined).catch(() => undefined);
                      }
                    }}
                    onSave={() => { void saveSource(); }}
                  />
                </Suspense>
              )}
              <p className="source-editor-help">Edits save to the original project file. Save or press Ctrl+S to refresh the preview.</p>
            </section>
          )}

          <div className="deck-preview-column">
          <div className="deck-stage-workspace">
          <nav className="slide-rail" aria-label="HTML slide files">
            {project.slides.map((slide, index) => (
              <button
                key={slide.path}
                className={`slide-card${index === selectedSlide ? ' is-selected' : ''}`}
                onClick={() => requestSlideChange(index)}
                aria-current={index === selectedSlide ? 'page' : undefined}
                aria-label={`Slide ${index + 1}: ${slide.title || slide.path}`}
                title={slide.title || slide.path}
              >
                <span className="slide-thumb" aria-hidden="true">
                  <iframe
                    title=""
                    src={previewUrl(project.entryUrl, slide.path, '', true, previewRevision)}
                    loading="lazy"
                    sandbox="allow-same-origin"
                    tabIndex={-1}
                  />
                </span>
                <span className="slide-card-meta"><span className="slide-card-number">{String(index + 1).padStart(2, '0')}</span><span className="slide-card-title">{slide.title || slide.path}</span></span>
              </button>
            ))}
          </nav>
          <div className="deck-stage-main">
          {hasUnsavedVisualChanges() && (
            <div className="visual-save-bar" role="status">
              <span>{visualMappingBlocked ? 'Some visual changes cannot be mapped safely.' : `${visualChanges.length} element${visualChanges.length === 1 ? '' : 's'} have unsaved visual changes.`}</span>
              <button className="button button-primary" disabled={visualMappingBlocked || visualSaving || visualSourceLoading || !visualSourceSnapshot || sourceDirty} onClick={() => void saveVisualChanges()}>
                {visualSaving ? 'Saving…' : 'Save visual changes'}
              </button>
              <button className="button button-secondary" disabled={visualSaving} onClick={discardVisualChanges}>Discard</button>
              {visualSaveMessage && <span className="visual-edit-note">{visualSaveMessage}</span>}
            </div>
          )}

          <div className="canvas-selection-toolbar" aria-label="Canvas selection controls">
            {selectionMode ? (
              <>
                <span className="canvas-selection-hint">Click an element in the preview. Deck interactions are paused while selecting.</span>
                {selectedElement && (
                  <nav className="selected-element-chain" aria-label="Selected element and parents">
                    {[...selectedElement].reverse().map((node, index) => {
                      const depth = selectedElement.length - index - 1;
                      return (
                        <button key={`${depth}-${node.tag}-${node.id}`} disabled={visualSaving} onClick={() => sendSelectionCommand({ type: 'classroom:visual-parent', depth })}>
                          {selectionLabel(node)}
                        </button>
                      );
                    })}
                  </nav>
                )}
                <span className="canvas-selection-help">{selectionHelp(editCapabilities)}</span>
                {visualStyle && selectedElement && (
                  <div className="visual-style-controls" aria-label="Preview text and style controls">
                    <label>Font family
                      <select disabled={visualSaving} value={visualStyle.fontFamily} onChange={(event) => updateVisualStyle('fontFamily', event.target.value)}>
                        {!['Arial, sans-serif', 'Georgia, serif', '"Times New Roman", serif', '"Courier New", monospace', 'Verdana, sans-serif', 'Tahoma, sans-serif', 'system-ui, sans-serif', 'serif', 'sans-serif', 'monospace'].includes(visualStyle.fontFamily) && <option value={visualStyle.fontFamily}>{visualStyle.fontFamily}</option>}
                        <option value="Arial, sans-serif">Arial</option><option value="Georgia, serif">Georgia</option>
                        <option value="&quot;Times New Roman&quot;, serif">Times New Roman</option><option value="&quot;Courier New&quot;, monospace">Courier New</option>
                        <option value="Verdana, sans-serif">Verdana</option><option value="Tahoma, sans-serif">Tahoma</option>
                        <option value="system-ui, sans-serif">System UI</option><option value="serif">Serif</option><option value="sans-serif">Sans serif</option><option value="monospace">Monospace</option>
                      </select>
                    </label>
                    <label>Size
                      <input disabled={visualSaving} type="number" min="8" max="144" step="1" value={visualStyle.fontSize} onChange={(event) => updateVisualStyle('fontSize', Number(event.target.value))} />
                    </label>
                    <label>Weight
                      <select disabled={visualSaving} value={visualStyle.fontWeight} onChange={(event) => updateVisualStyle('fontWeight', event.target.value)}>
                        <option value="400">Regular</option><option value="500">Medium</option><option value="600">Semibold</option><option value="700">Bold</option><option value="800">Extra bold</option>
                      </select>
                    </label>
                    <label>Text color <input disabled={visualSaving} type="color" value={visualStyle.color} onChange={(event) => updateVisualStyle('color', event.target.value)} /></label>
                    <label>Alignment
                      <select disabled={visualSaving} value={visualStyle.textAlign} onChange={(event) => updateVisualStyle('textAlign', event.target.value)}>
                        <option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option><option value="justify">Justify</option>
                      </select>
                    </label>
                    <label>Background <input disabled={visualSaving} type="color" value={visualStyle.backgroundColor} onChange={(event) => updateVisualStyle('backgroundColor', event.target.value)} /></label>
                    <label>Border color <input disabled={visualSaving} type="color" value={visualStyle.borderColor} onChange={(event) => updateVisualStyle('borderColor', event.target.value)} /></label>
                    <label>Border width
                      <input disabled={visualSaving} type="number" min="0" max="12" step="1" value={visualStyle.borderWidth} onChange={(event) => updateVisualStyle('borderWidth', Number(event.target.value))} />
                    </label>
                    <span className="visual-edit-note">Double-click a simple text element to edit its text. All changes are temporary until a later save phase.</span>
                  </div>
                )}
                {textDraft !== null && (
                  <div className="visual-text-editor" aria-label="Edit selected text">
                    <label htmlFor="visual-text-draft">Text content</label>
                    <textarea id="visual-text-draft" ref={textEditorRef} disabled={visualSaving} maxLength={10000} value={textDraft} onChange={(event) => setTextDraft(event.target.value)} onKeyDown={(event) => {
                      if (event.key === 'Escape' && !textApplyPending) { setTextDraft(null); setTextEditMessage('Text edit cancelled.'); }
                      else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) applyTextDraft();
                    }} />
                    <button className="button button-secondary" disabled={textApplyPending} onClick={applyTextDraft}>Apply text</button>
                    <button className="button button-secondary" disabled={textApplyPending} onClick={() => { setTextDraft(null); setTextEditMessage('Text edit cancelled.'); }}>Cancel</button>
                  </div>
                )}
                {textEditMessage && <span className="visual-edit-note" role="status">{textEditMessage}</span>}
                <div className="canvas-edit-actions">
                  <button className="button button-secondary" disabled={!selectedElement || visualSaving} onClick={() => sendSelectionCommand({ type: 'classroom:visual-delete' })}>Delete</button>
                  <button className="button button-secondary" disabled={!canUndoVisual || visualSaving} onClick={undoVisual}>Undo</button>
                  <button className="button button-secondary" disabled={!canRedoVisual || visualSaving} onClick={redoVisual}>Redo</button>
                  <button className="button button-secondary" disabled={!selectedElement || visualSaving} onClick={() => sendSelectionCommand({ type: 'classroom:visual-clear' })}>Deselect</button>
                </div>
              </>
            ) : <span className="canvas-selection-hint">Turn on selection mode to inspect elements on the canvas.</span>}
          </div>

          {navigationRequest && (
            <div className="visual-navigation-backdrop" role="presentation">
              <section className="visual-navigation-prompt" role="dialog" aria-modal="true" aria-labelledby="visual-navigation-title">
                <h3 id="visual-navigation-title">Save visual changes before leaving?</h3>
                <p>Changes are tied to this slide. Save them to its HTML source, discard them, or stay here.</p>
                {visualSaveMessage && <p className="visual-prompt-error" role="alert">{visualSaveMessage}</p>}
                <div className="visual-prompt-actions">
                  <button className="button button-primary" disabled={visualMappingBlocked || visualSaving || visualSourceLoading || !visualSourceSnapshot || sourceDirty} onClick={() => void saveAndContinueNavigation()}>{visualSaving ? 'Saving…' : 'Save'}</button>
                  <button className="button button-secondary" disabled={visualSaving} onClick={discardAndContinueNavigation}>Discard</button>
                  <button className="button button-secondary" disabled={visualSaving} onClick={() => setNavigationRequest(null)}>Stay</button>
                </div>
              </section>
            </div>
          )}

          <div className="preview-frame-wrap">
            <iframe
              ref={previewFrame}
              key={activeSlide.path}
              className="preview-frame"
              title={`Preview: ${activeSlide.title || activeSlide.path}`}
              src={previewUrl(project.entryUrl, activeSlide.path, appliedSelector, false, previewRevision, true)}
              onLoad={() => sendSelectionMode(selectionMode)}
              sandbox="allow-scripts allow-same-origin"
              allow="fullscreen; autoplay"
            />
          </div>
          </div>
          </div>
          </div>
          </div>

          {project.slides.length === 1 && (
            <div className="manual-selector-row">
              <label htmlFor="manual-slide-selector">Manual slide selector</label>
              <input
                id="manual-slide-selector"
                value={manualSelector}
                onChange={(event) => setManualSelector(event.target.value)}
                placeholder="For example: .my-slide or [data-page]"
              />
              <button className="button button-secondary" onClick={() => void applySlideSelector()}>Apply</button>
              <span>Leave blank to use Reveal.js or marked slide elements.</span>
            </div>
          )}

          <p className="notice">Thumbnail frames are lazy-loaded and sandboxed without JavaScript. They appear in editing mode only and are not mounted in the presentation entry point.</p>
        </section>
      )}
    </main>
  );
}
