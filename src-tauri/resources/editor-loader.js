(() => {
  let helperScript = null;
  let enabled = false;
  let parentOrigin = '';
  try {
    parentOrigin = new URLSearchParams(location.search).get('classroom-parent-origin') || '';
    if (new URL(parentOrigin).origin !== parentOrigin) parentOrigin = '';
  } catch {
    parentOrigin = '';
  }

  const stop = () => {
    enabled = false;
    window.__classroomStudioSelection?.deactivate?.();
  };

  const start = () => {
    enabled = true;
    if (helperScript) {
      window.__classroomStudioSelection?.activate?.();
      return;
    }
    const token = location.pathname.split('/').filter(Boolean)[0] || '';
    if (!/^[a-f0-9]{32}$/i.test(token)) return;
    helperScript = document.createElement('script');
    helperScript.type = 'module';
    helperScript.src = `/${token}/__classroom/editor-selection.js`;
    helperScript.onload = () => {
      if (enabled) window.__classroomStudioSelection?.activate?.();
      else window.__classroomStudioSelection?.deactivate?.();
    };
    helperScript.onerror = () => {
      helperScript?.remove();
      helperScript = null;
      if (parentOrigin) parent.postMessage({ type: 'classroom:editor-status', version: 1, status: 'unavailable' }, parentOrigin);
    };
    document.head.append(helperScript);
  };

  window.addEventListener('message', (event) => {
    if (event.source !== parent || !parentOrigin || event.origin !== parentOrigin) return;
    const message = event.data;
    if (!message || message.type !== 'classroom:editor-toggle' || message.version !== 1 || typeof message.enabled !== 'boolean') return;
    if (message.enabled) start();
    else stop();
  });
})();
