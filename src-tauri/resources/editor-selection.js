import { calculateNudge, calculateResize, resizeHandleCenters, RESIZE_HANDLES, toLocalTranslateCss } from './visual-interaction-geometry.mjs';
import { applyVisualTextCommand, getSimpleTextNode, sanitizeVisualStyleChange } from './visual-style.mjs';

(() => {
  const ignoredTags = new Set(['HTML', 'HEAD', 'BODY', 'SCRIPT', 'STYLE', 'LINK', 'META', 'TITLE', 'TEMPLATE']);
  const historyLimit = 50;
  const styleProperties = ['translate', 'scale', 'transform-origin', 'visibility', 'pointer-events', 'color', 'font-family', 'font-size', 'font-weight', 'text-align', 'background-color', 'border-color', 'border-width', 'border-style'];
  let selectedChain = [];
  let overlayHost = null;
  let outline = null;
  let handles = [];
  let resizeObserver = null;
  let pendingFrame = 0;
  let activeOperation = null;
  let saveLocked = false;
  let active = false;
  let parentOrigin = '';
  let history = [];
  let redoHistory = [];
  const transformState = new WeakMap();
  const sourceBaselines = new Map();
  let unmappedEditCount = 0;

  try {
    parentOrigin = new URLSearchParams(location.search).get('classroom-parent-origin') || '';
    if (new URL(parentOrigin).origin !== parentOrigin) parentOrigin = '';
  } catch {
    parentOrigin = '';
  }

  const describe = (element) => ({
    tag: element.localName.slice(0, 32),
    id: (element.id || '').slice(0, 128),
    classes: Array.from(element.classList).slice(0, 8).map((name) => name.slice(0, 80)),
  });

  const send = (type, payload = {}) => {
    if (parentOrigin) parent.postMessage({ type, version: 1, ...payload }, parentOrigin);
  };

  const sendSelection = () => {
    const selection = selectedChain.length ? selectedChain.map(describe) : null;
    send('classroom:visual-selection', { selection });
    sendCapabilities();
    sendStyleState();
    sendHistory();
  };

  const colorHex = (value, fallback) => {
    const match = value.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (!match || (value.startsWith('rgba') && /,\s*0(?:\.0+)?\s*\)$/.test(value))) return fallback;
    return `#${match.slice(1, 4).map((part) => Math.max(0, Math.min(255, Number(part))).toString(16).padStart(2, '0')).join('')}`;
  };

  const sendStyleState = () => {
    const element = selectedChain[0];
    if (!element) {
      send('classroom:visual-style', { style: null });
      return;
    }
    const style = getComputedStyle(element);
    send('classroom:visual-style', { style: {
      color: colorHex(style.color, '#000000'),
      fontFamily: style.fontFamily,
      fontSize: Math.max(8, Math.min(144, Number.parseFloat(style.fontSize) || 16)),
      fontWeight: ['400', '500', '600', '700', '800'].includes(style.fontWeight) ? style.fontWeight : '400',
      textAlign: ['left', 'center', 'right', 'justify'].includes(style.textAlign) ? style.textAlign : 'left',
      backgroundColor: colorHex(style.backgroundColor, '#ffffff'),
      borderColor: colorHex(style.borderTopColor, '#000000'),
      borderWidth: Math.max(0, Math.min(12, Number.parseFloat(style.borderTopWidth) || 0)),
    } });
  };

  const sendHistory = () => send('classroom:visual-history', {
    canUndo: history.length > 0,
    canRedo: redoHistory.length > 0,
  });

  const hasAnimation = (element, style) => {
    const duration = style.animationDuration.split(',').some((value) => Number.parseFloat(value) > 0);
    if (style.animationName !== 'none' && duration) return true;
    return element.getAnimations?.().some((animation) => animation.playState === 'running' || animation.playState === 'pending') ?? false;
  };

  const getCapabilities = (element) => {
    if (!element) return { canMove: false, canResize: false, aspectLocked: false, reason: 'none' };
    const style = getComputedStyle(element);
    const state = transformState.get(element);
    const animated = hasAnimation(element, style);
    const transformInUse = style.transform !== 'none' || style.rotate !== 'none' || (style.scale !== 'none' && !state);
    const translateInUse = style.translate !== 'none' && !state;
    const translateSupported = typeof CSS !== 'undefined' && CSS.supports('translate', '1px 1px');
    const replaced = element.tagName === 'IMG' || element.tagName === 'SVG';
    const ordinaryBox = !['inline', 'contents', 'none'].includes(style.display) && !/^(INPUT|TEXTAREA|SELECT|OPTION|VIDEO|AUDIO|CANVAS|IFRAME)$/.test(element.tagName);
    const transformableBox = replaced || ordinaryBox;
    const canMove = !animated && !transformInUse && !translateInUse && translateSupported && transformableBox;
    const scaleSupported = typeof CSS !== 'undefined' && CSS.supports('scale', '1');
    const scaleInUse = style.scale !== 'none' && !state;
    const canResize = canMove && !scaleInUse && scaleSupported;
    let reason = 'none';
    if (animated) reason = 'animated';
    else if (transformInUse || translateInUse || scaleInUse) reason = 'transformed';
    else if (!translateSupported || !scaleSupported) reason = 'unsupported';
    else if (canMove && !canResize) reason = 'resize-unsupported';
    return { canMove, canResize, aspectLocked: replaced, reason };
  };

  const sendCapabilities = () => {
    const element = selectedChain[0] ?? null;
    send('classroom:visual-capabilities', { capabilities: getCapabilities(element) });
  };

  const snapshotStyles = (element) => Object.fromEntries(styleProperties.map((property) => [property, {
    value: element.style.getPropertyValue(property),
    priority: element.style.getPropertyPriority(property),
  }]));

  const snapshotEditState = (element) => ({
    styles: snapshotStyles(element),
    transform: transformState.get(element) ? { ...transformState.get(element) } : null,
    text: getSimpleTextNode(element)?.data ?? null,
    fingerprintText: (element.textContent || '').slice(0, 4096),
  });

  const sourceLocator = (element, fingerprintText) => {
    const steps = [];
    const fingerprintAttributes = {};
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      if (['src', 'alt', 'title', 'role', 'aria-label', 'name'].includes(name) || name.startsWith('data-')) {
        if (name.length <= 64 && attribute.value.length <= 512 && Object.keys(fingerprintAttributes).length < 16) fingerprintAttributes[name] = attribute.value;
      }
    }
    for (let current = element; current && current !== document.body && current !== document.documentElement && steps.length < 40; current = current.parentElement) {
      const childIndex = current.parentElement ? Array.from(current.parentElement.children).indexOf(current) : -1;
      if (childIndex < 0) return null;
      steps.push({ tag: current.localName, id: current.id || '', classes: Array.from(current.classList).slice(0, 32), childIndex });
    }
    return steps.length ? { steps, fingerprintText, fingerprintAttributes } : null;
  };

  const sendPendingVisualEdits = () => {
    const edits = [];
    for (const [element, entry] of sourceBaselines) {
      if (!element.isConnected) continue;
      const current = snapshotEditState(element);
      const textChanged = entry.state.text !== current.text;
      const stylesChanged = styleProperties.some((property) => !sameSnapshot(entry.state.styles[property], current.styles[property]));
      if (textChanged || stylesChanged) {
        edits.push({
          locator: entry.locator,
          baseline: { text: entry.state.text, styles: entry.state.styles },
          current: { text: current.text, styles: current.styles },
        });
      }
    }
    send('classroom:visual-changes', { edits, unmappedCount: unmappedEditCount });
  };

  const restoreEditState = (element, snapshot) => {
    for (const [property, value] of Object.entries(snapshot.styles)) {
      if (value.value) element.style.setProperty(property, value.value, value.priority);
      else element.style.removeProperty(property);
    }
    if (snapshot.transform) transformState.set(element, { ...snapshot.transform });
    else transformState.delete(element);
    const text = getSimpleTextNode(element);
    if (text && snapshot.text !== null) text.data = snapshot.text;
    scheduleOutlineUpdate();
    sendStyleState();
    sendPendingVisualEdits();
  };

  const sameSnapshot = (left, right) => JSON.stringify(left) === JSON.stringify(right);

  const publishHistory = (operation) => {
    if (sameSnapshot(operation.before, operation.after)) return;
    if (!sourceBaselines.has(operation.element)) {
      const locator = sourceLocator(operation.element, operation.before.fingerprintText);
      if (locator) sourceBaselines.set(operation.element, { state: operation.before, locator });
      else {
        unmappedEditCount += 1;
        send('classroom:visual-mapping-error', { reason: 'This element has no bounded structural source locator. Save is disabled until the preview is reloaded or the edit is discarded.' });
      }
    }
    history.push(operation);
    if (history.length > historyLimit) history.shift();
    redoHistory = [];
    sendHistory();
    sendPendingVisualEdits();
  };

  const applyHistory = (operation, snapshot) => {
    restoreEditState(operation.element, snapshot);
    if (operation.kind === 'delete') {
      if (snapshot.styles.visibility.value === 'hidden') setSelection(null);
    }
  };

  const undo = () => {
    const operation = history.pop();
    if (!operation) { send('classroom:visual-history-empty', { action: 'undo' }); return; }
    applyHistory(operation, operation.before);
    redoHistory.push(operation);
    sendHistory();
  };

  const redo = () => {
    const operation = redoHistory.pop();
    if (!operation) { send('classroom:visual-history-empty', { action: 'redo' }); return; }
    applyHistory(operation, operation.after);
    history.push(operation);
    sendHistory();
  };

  const createOverlay = () => {
    if (overlayHost?.isConnected) return;
    overlayHost = document.createElement('div');
    overlayHost.setAttribute('aria-hidden', 'true');
    overlayHost.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;z-index:2147483647!important;pointer-events:none!important;contain:strict!important;';
    const shadow = overlayHost.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = ':host{all:initial}.outline{position:fixed;box-sizing:border-box;border:2px solid #1685ff;background:rgba(22,133,255,.035);pointer-events:auto;cursor:move;display:none}.handle{position:absolute;transform:translate(-50%,-50%);width:12px;height:12px;box-sizing:border-box;border:1px solid #1685ff;border-radius:2px;background:#fff;box-shadow:0 1px 4px #0008;pointer-events:auto}.nw,.se{cursor:nwse-resize}.ne,.sw{cursor:nesw-resize}.n,.s{cursor:ns-resize}.e,.w{cursor:ew-resize}.outline.no-move{cursor:default;pointer-events:none}.handle.hidden{display:none!important}';
    outline = document.createElement('div');
    outline.className = 'outline';
    outline.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target !== outline || !selectedChain[0]) return;
      beginMove(selectedChain[0], event);
    });
    handles = RESIZE_HANDLES.map((handleName) => {
      const handle = document.createElement('div');
      handle.className = `handle ${handleName}`;
      handle.dataset.handle = handleName;
      handle.setAttribute('aria-label', `Resize selected element from ${handleName}`);
      handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || !selectedChain[0]) return;
        beginResize(selectedChain[0], handleName, event);
      });
      outline.append(handle);
      return handle;
    });
    shadow.append(style, outline);
    document.documentElement.append(overlayHost);
  };

  const updateOutline = () => {
    pendingFrame = 0;
    if (!active || !selectedChain.length || !outline || !selectedChain[0].isConnected) {
      if (outline) outline.style.display = 'none';
      return;
    }
    const element = selectedChain[0];
    const rect = element.getBoundingClientRect();
    const capabilities = getCapabilities(element);
    outline.style.display = rect.width > 0 && rect.height > 0 ? 'block' : 'none';
    outline.style.left = `${rect.left}px`;
    outline.style.top = `${rect.top}px`;
    outline.style.width = `${rect.width}px`;
    outline.classList.toggle('no-move', !capabilities.canMove);
    const centers = resizeHandleCenters({ left: 0, top: 0, width: rect.width, height: rect.height });
    for (const handle of handles) {
      const center = centers[handle.dataset.handle];
      handle.style.left = `${center.x}px`;
      handle.style.top = `${center.y}px`;
      handle.classList.toggle('hidden', !capabilities.canResize);
    }
  };

  const scheduleOutlineUpdate = () => {
    if (active && !pendingFrame) pendingFrame = requestAnimationFrame(updateOutline);
  };

  const setSelection = (element) => {
    if (!active) return;
    resizeObserver?.disconnect();
    resizeObserver = null;
    selectedChain = [];
    if (element) {
      for (let current = element; current && current !== document.body && current !== document.documentElement && selectedChain.length < 12; current = current.parentElement) {
        if (!ignoredTags.has(current.tagName)) selectedChain.push(current);
      }
      if (selectedChain.length && typeof ResizeObserver === 'function') {
        resizeObserver = new ResizeObserver(scheduleOutlineUpdate);
        resizeObserver.observe(selectedChain[0]);
      }
    }
    createOverlay();
    scheduleOutlineUpdate();
    sendSelection();
  };

  const findTarget = (event) => {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
    for (const item of path) {
      if (!(item instanceof Element) || item === overlayHost || overlayHost?.contains(item)) continue;
      if (!ignoredTags.has(item.tagName)) return item;
    }
    return null;
  };

  const readTransform = (element) => transformState.get(element) ?? {
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    baseWidth: element.getBoundingClientRect().width,
    baseHeight: element.getBoundingClientRect().height,
  };

  const writeTransform = (element, state) => {
    const scaleX = Math.max(0.1, Math.min(8, state.scaleX));
    const scaleY = Math.max(0.1, Math.min(8, state.scaleY));
    state.scaleX = scaleX;
    state.scaleY = scaleY;
    element.style.setProperty('translate', toLocalTranslateCss(state.x, state.y, scaleX, scaleY), 'important');
    if (scaleX !== 1 || scaleY !== 1) {
      element.style.setProperty('scale', `${scaleX} ${scaleY}`, 'important');
      element.style.setProperty('transform-origin', '0px 0px', 'important');
    }
    transformState.set(element, { ...state });
    scheduleOutlineUpdate();
  };

  const setOperationListeners = (enabled) => {
    if (enabled) {
      window.addEventListener('pointermove', onPointerMove, true);
      window.addEventListener('pointerup', finishOperation, true);
      window.addEventListener('pointercancel', cancelOperation, true);
    } else {
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', finishOperation, true);
      window.removeEventListener('pointercancel', cancelOperation, true);
    }
  };

  const beginMove = (element, event) => {
    const capabilities = getCapabilities(element);
    if (!capabilities.canMove || activeOperation) return;
    const before = snapshotEditState(element);
    const transform = readTransform(element);
    activeOperation = {
      kind: 'move', element, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      initialTransform: transform, before, changed: false,
    };
    try { (event.target instanceof Element ? event.target : event.currentTarget).setPointerCapture(event.pointerId); } catch { /* Window listeners still handle the drag. */ }
    setOperationListeners(true);
    event.preventDefault();
    event.stopPropagation();
  };

  const beginResize = (element, handle, event) => {
    const capabilities = getCapabilities(element);
    if (!capabilities.canResize || activeOperation) return;
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const transform = readTransform(element);
    const before = snapshotEditState(element);
    activeOperation = {
      kind: 'resize', element, pointerId: event.pointerId, handle, startX: event.clientX, startY: event.clientY,
      startWidth: rect.width, startHeight: rect.height,
      initialTransform: transform, before, changed: false, aspectLocked: capabilities.aspectLocked,
    };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Window listeners still handle the drag. */ }
    setOperationListeners(true);
    event.preventDefault();
    event.stopPropagation();
  };

  const onPointerMove = (event) => {
    if (!activeOperation || event.pointerId !== activeOperation.pointerId) return;
    const samples = event.getCoalescedEvents?.();
    const sample = samples?.length ? samples[samples.length - 1] : event;
    const operation = activeOperation;
    const dx = sample.clientX - operation.startX;
    const dy = sample.clientY - operation.startY;
    event.preventDefault();
    if (!operation.changed && Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    operation.changed = true;

    if (operation.kind === 'move') {
      writeTransform(operation.element, {
        ...operation.initialTransform,
        x: operation.initialTransform.x + dx,
        y: operation.initialTransform.y + dy,
      });
      return;
    }

    const resized = calculateResize({
      handle: operation.handle,
      startWidth: operation.startWidth,
      startHeight: operation.startHeight,
      deltaX: dx,
      deltaY: dy,
      aspectLocked: operation.aspectLocked,
      freeResize: event.shiftKey,
      startScaleX: operation.initialTransform.scaleX,
      startScaleY: operation.initialTransform.scaleY,
    });
    writeTransform(operation.element, {
      ...operation.initialTransform,
      x: operation.initialTransform.x + resized.offsetX,
      y: operation.initialTransform.y + resized.offsetY,
      scaleX: resized.scaleX,
      scaleY: resized.scaleY,
    });
  };

  const finishOperation = (event) => {
    if (!activeOperation || event.pointerId !== activeOperation.pointerId) return;
    const operation = activeOperation;
    activeOperation = null;
    setOperationListeners(false);
    if (operation.changed) {
      publishHistory({ kind: operation.kind, element: operation.element, before: operation.before, after: snapshotEditState(operation.element) });
      sendCapabilities();
    }
  };

  const cancelOperation = (event) => {
    if (!activeOperation || (event.pointerId !== undefined && event.pointerId !== activeOperation.pointerId)) return;
    const operation = activeOperation;
    activeOperation = null;
    setOperationListeners(false);
    restoreEditState(operation.element, operation.before);
    sendCapabilities();
  };

  const nudge = (element, dx, dy) => {
    if (!getCapabilities(element).canMove) return;
    const before = snapshotEditState(element);
    const transform = readTransform(element);
    writeTransform(element, { ...transform, x: transform.x + dx, y: transform.y + dy });
    publishHistory({ kind: 'move', element, before, after: snapshotEditState(element) });
  };

  const temporaryDelete = (element) => {
    const before = snapshotEditState(element);
    element.style.setProperty('visibility', 'hidden', 'important');
    element.style.setProperty('pointer-events', 'none', 'important');
    const after = snapshotEditState(element);
    publishHistory({ kind: 'delete', element, before, after });
    setSelection(null);
  };

  const requestTextEdit = (element) => {
    const text = getSimpleTextNode(element);
    const editable = !!text;
    send('classroom:visual-text-edit', {
      editable,
      text: editable ? text.data.slice(0, 10000) : '',
      reason: editable ? '' : 'Only a standalone text node can be edited here. Nested markup, links, buttons, form controls, and rich content remain unchanged.',
    });
  };

  const applyTextEdit = (command) => {
    const element = selectedChain[0];
    if (!element) return false;
    const before = snapshotEditState(element);
    if (!applyVisualTextCommand(element, command)) return false;
    const after = snapshotEditState(element);
    publishHistory({ kind: 'text', element, before, after });
    sendStyleState();
    sendCapabilities();
    return true;
  };

  const applyStyle = (property, value) => {
    const element = selectedChain[0];
    if (!element) return;
    const change = sanitizeVisualStyleChange(property, value);
    if (!change) return;
    const before = snapshotEditState(element);
    element.style.setProperty(change.cssProperty, change.cssValue, 'important');
    if (property === 'borderWidth' && Number(value) > 0) element.style.setProperty('border-style', 'solid', 'important');
    const after = snapshotEditState(element);
    publishHistory({ kind: 'style', element, before, after });
    scheduleOutlineUpdate();
    sendStyleState();
  };

  const isEditableTarget = (target) => target instanceof Element && (
    target.isContentEditable || target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !== null
  );

  const handleKeyboardCommand = ({ key, shiftKey = false, ctrlKey = false, metaKey = false }, target = null) => {
    if (isEditableTarget(target)) return false;
    if (key === 'Escape') {
      setSelection(null);
      return true;
    }
    if ((ctrlKey || metaKey) && key.toLowerCase() === 'z') {
      if (shiftKey) redo();
      else undo();
      return true;
    }
    if ((ctrlKey || metaKey) && key.toLowerCase() === 'y') {
      redo();
      return true;
    }
    if (ctrlKey || metaKey) return false;
    if ((key === 'Delete' || key === 'Backspace') && selectedChain[0]) {
      temporaryDelete(selectedChain[0]);
      return true;
    }
    const delta = calculateNudge(key, shiftKey);
    if (delta) {
      if (selectedChain[0]) nudge(selectedChain[0], delta.x, delta.y);
      return true;
    }
    return ['Delete', 'Backspace', 'PageUp', 'PageDown', 'Enter', ' '].includes(key);
  };

  const onPointerDown = (event) => {
    if (!active || saveLocked || event.button !== 0 || event.isPrimary === false) return;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    if (overlayHost && path.includes(overlayHost)) return;
    const target = findTarget(event);
    setSelection(target);
    if (target) beginMove(target, event);
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  const onClick = (event) => {
    if (!active) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  const onKeyDown = (event) => {
    if (active && saveLocked) { event.preventDefault(); event.stopImmediatePropagation(); return; }
    if (!active || !handleKeyboardCommand(event, event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  const onDoubleClick = (event) => {
    if (!active || saveLocked) return;
    const target = findTarget(event);
    if (!target) return;
    setSelection(target);
    requestTextEdit(target);
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  const onScrollOrResize = () => scheduleOutlineUpdate();

  const onMessage = (event) => {
    if (!active || event.source !== parent || !parentOrigin || event.origin !== parentOrigin || !event.data || event.data.version !== 1) return;
    if (saveLocked && !['classroom:visual-save-ack', 'classroom:visual-save-lock'].includes(event.data.type)) return;
    if (event.data.type === 'classroom:visual-clear') {
      setSelection(null);
    } else if (event.data.type === 'classroom:visual-parent' && Number.isInteger(event.data.depth)) {
      const depth = event.data.depth;
      if (depth >= 0 && depth < selectedChain.length) setSelection(selectedChain[depth]);
    } else if (event.data.type === 'classroom:visual-undo') {
      undo();
    } else if (event.data.type === 'classroom:visual-redo') {
      redo();
    } else if (event.data.type === 'classroom:visual-delete' && selectedChain[0]) {
      temporaryDelete(selectedChain[0]);
    } else if (event.data.type === 'classroom:visual-key'
      && typeof event.data.key === 'string'
      && typeof event.data.shiftKey === 'boolean'
      && typeof event.data.ctrlKey === 'boolean'
      && typeof event.data.metaKey === 'boolean') {
      handleKeyboardCommand(event.data);
    } else if (event.data.type === 'classroom:visual-text-apply') {
      const applied = applyTextEdit(event.data);
      send('classroom:visual-text-result', {
        applied,
        reason: applied ? '' : 'The selected element is no longer an editable simple text node. Select it again and retry.',
      });
    } else if (event.data.type === 'classroom:visual-save-ack') {
      unmappedEditCount = 0;
      for (const element of sourceBaselines.keys()) {
        const state = snapshotEditState(element);
        const locator = sourceLocator(element, state.fingerprintText);
        if (locator) sourceBaselines.set(element, { state, locator });
      }
      sendPendingVisualEdits();
      if (event.data.clearHistory === true) { history = []; redoHistory = []; sendHistory(); }
      saveLocked = false;
    } else if (event.data.type === 'classroom:visual-save-lock' && typeof event.data.locked === 'boolean') {
      saveLocked = event.data.locked;
    } else if (event.data.type === 'classroom:visual-style') {
      applyStyle(event.data.property, event.data.value);
    }
  };

  const activate = () => {
    if (active) return;
    active = true;
    createOverlay();
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('dblclick', onDoubleClick, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize, { passive: true });
    window.addEventListener('message', onMessage);
    if (selectedChain[0] && typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(scheduleOutlineUpdate);
      resizeObserver.observe(selectedChain[0]);
    }
    scheduleOutlineUpdate();
    sendSelection();
  };

  const deactivate = () => {
    if (!active) return;
    if (activeOperation) cancelOperation({ pointerId: activeOperation.pointerId });
    active = false;
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('dblclick', onDoubleClick, true);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('scroll', onScrollOrResize, true);
    window.removeEventListener('resize', onScrollOrResize);
    window.removeEventListener('message', onMessage);
    resizeObserver?.disconnect();
    resizeObserver = null;
    if (pendingFrame) cancelAnimationFrame(pendingFrame);
    pendingFrame = 0;
    overlayHost?.remove();
    overlayHost = null;
    outline = null;
    handles = [];
  };

  Object.defineProperty(window, '__classroomStudioSelection', {
    value: { activate, deactivate },
    configurable: true,
  });
})();
