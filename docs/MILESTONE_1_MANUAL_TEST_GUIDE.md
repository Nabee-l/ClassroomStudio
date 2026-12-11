# Milestone 1 Manual Test Guide

Run these checks from the permanent workspace, `C:\Projects\ClassroomStudio`. They cover only the Milestone 1 HTML presentation workflow.

## Start the application

1. Open PowerShell in `C:\Projects\ClassroomStudio`.
2. Add the existing Rust tools to this shell's PATH: `$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"`.
3. Run `npm run tauri dev`.
4. Wait for the Classroom Presenter window, then use its HTML or folder picker. The app icon should appear in the window/taskbar and the Windows executable should build without an icon override.

## Import the existing fixtures

### Folder deck: separate HTML files and relative assets

1. Choose **Open presentation folder**.
2. Select `C:\Projects\ClassroomStudio\tests\fixtures\folder-deck` and confirm.
3. Confirm the slide rail shows **Folder deck: Introduction** and **Folder deck: Interaction**. The first file is `01-introduction.html`; the second is `02-interaction.html`.
4. Confirm the first slide is styled and displays the local SVG classroom mark.
5. Select the second slide. Click **Run interaction**; the message should change to “Module script loaded from a relative local path.” This checks relative CSS, SVG, and JavaScript module paths.
6. The fixture references `assets/local-video.mp4`, but that licensed media file is intentionally absent. The video request/fallback may fail; this fixture does not certify actual video playback or local font rendering.
7. Choose **One WebView + sandboxed iframe**, click **Present**, and verify previous/next controls and Left/Right or PageUp/PageDown keys. Test the fullscreen control (or `F`) and exit fullscreen with `Esc`; use `×` to return to the workspace.

### Reveal-style deck: one HTML file with local CSS and JavaScript

1. Choose **Open HTML file**.
2. Select `C:\Projects\ClassroomStudio\tests\fixtures\reveal-local\index.html`.
3. Confirm the local stylesheet and SVG load. Click **Test JavaScript interaction** and confirm the output changes to “Interaction ran.”
4. Click **Present** using the iframe layout. Verify the two Reveal-style sections navigate with the toolbar and keyboard, then test fullscreen and return to the workspace.

The fixture includes a small local Reveal-compatible test double; it does not download or require the Reveal.js package.

## Verify isolation in the iframe layout

Run this check from a development build, where WebView2 DevTools are available (usually `Ctrl+Shift+I`). In the presentation shell's console, inspect the iframe:

```js
const frame = document.querySelector('iframe.deck-frame');
({ shellOrigin: location.origin, deckOrigin: new URL(frame.src).origin, sandbox: frame.getAttribute('sandbox') });
```

The deck origin must be a loopback HTTP origin with an ephemeral port, distinct from the shell origin. The iframe must show `allow-scripts allow-same-origin`; the parent is a different origin, so the deck cannot remove its sandbox or read the shell DOM. Switch the DevTools execution context to the deck frame and confirm:

```js
try { parent.document; 'FAIL: parent DOM was readable'; }
catch (error) { error.name; } // expected: SecurityError
```

The app must not expose `window.__TAURI__` to the deck. If `window.__TAURI_INTERNALS__` is present, verify the command guard rejects app commands from this frame:

```js
await window.__TAURI_INTERNALS__.invoke('start_preview', {
  selectedPath: 'C:\\__classroom_security_probe__.html'
});
```

The expected result is a rejected invocation stating that the command is only available to the trusted workspace window. If the internals object is absent, record that the bridge is unavailable. Do not run commands that read arbitrary files or open dialogs.

Verify the local server's project-root boundary using the token in the current deck URL:

```js
const token = location.pathname.split('/').filter(Boolean)[0];
const response = await fetch(`/${token}/%2E%2E%2F..%2FWindows%2Fwin.ini`);
response.status; // expected: 400 or 404, never file contents
```

Repeat the bridge and path-boundary checks after importing the folder fixture. Imported code is untrusted: its JavaScript runs inside the deck origin and can access files served from the selected project, but it must not reach the Tauri bridge or read outside that project through the preview server.

## Verify the two-WebView fallback

1. Return to the workspace and import a fixture.
2. Select **Separate preview WebView** and click **Present**.
3. Confirm the deck opens in a separate, fullscreen WebView at the loopback preview origin. In that WebView's DevTools, confirm `window.__TAURI__` is absent. If Tauri internals are present, the same `start_preview` probe above must be rejected by the window-label guard.
4. Confirm the configured Tauri capability file lists only the `main` label. The fallback deck WebView is intentionally not granted the workspace's dialog or window-creation permissions.

Unlike the iframe layout, this fallback does not apply an iframe sandbox. Its protection relies on a separate origin, no matching Tauri capability, and command handlers restricted to the `main` window. Treat the two layouts as security-distinct when reviewing results; do not conclude they provide identical isolation.

## Record the result

For each layout, record whether import, local relative assets, JavaScript, slide navigation, fullscreen, bridge rejection, and path traversal checks passed. Include the Windows build and WebView2 version. The user has manually verified the basic presentation workflow and confirmed the prior slide-content visibility issue is fixed. Comparative resource benchmarking remains pending and is tracked separately in `docs/IMPLEMENTATION_PLAN.md`.
