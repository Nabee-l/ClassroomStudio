# Milestone 3.1 Manual Test Guide — Canvas Selection

Run these checks from `C:\Projects\ClassroomStudio` using a development build. Use the checked-in fixtures read-only; do not save any source changes in this phase.

## Start and select elements

1. In PowerShell, add Rust tools to PATH and run the app:

   ```powershell
   $env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"
   npm run tauri dev
   ```

2. Open the folder fixture at `C:\Projects\ClassroomStudio\tests\fixtures\folder-deck`.
3. Click **Select element** above the preview. Click the `h1`, paragraph, image, and main slide background in turn. Each target should show a teal outline. The breadcrumb should identify the selected element.
4. Use the breadcrumb to select a parent element, then choose **Deselect**. Press `Esc` on the preview to clear selection as well.
5. Select the second slide. Click **Select element**, then click **Run interaction**. It should select the button without running its action while selection mode is active. Click **Exit selection mode**, then click **Run interaction**; the message should change as before.
6. Repeat selection and parent navigation in `tests\fixtures\reveal-local\index.html`, including its image, nested heading, and interaction button.

## Check isolation and presentation resources

1. With selection mode off, use DevTools (`Ctrl+Shift+I`) in the app frame and confirm the preview remains on the loopback origin and does not expose `window.__TAURI__` or app commands.
2. In the parent workspace DevTools console, send a message from the wrong window/origin:

   ```js
   window.postMessage({
     type: 'classroom:visual-selection',
     version: 1,
     selection: [{ tag: 'h1', id: 'forged', classes: [] }],
   }, '*');
   ```

   The breadcrumb must not change because the sender is not the preview iframe.
3. Switch DevTools to the preview frame and confirm `typeof window.__TAURI__` and `typeof window.__TAURI_INTERNALS__` are both `"undefined"`. Send a malformed selection payload:

   ```js
   parent.postMessage({
     type: 'classroom:visual-selection',
     version: 1,
     selection: ['not-an-element'],
   }, location.origin);
   ```

   The breadcrumb must remain unchanged. Valid-looking messages from imported code can forge selection metadata because it shares the frame's origin; they must never invoke Tauri or save a file.
4. Click **Present** with selection mode off. Confirm presentation navigation still works. In the presentation frame's Network panel, `editor-loader.js` and `editor-selection.js` should not be requested.
5. Return to the workspace and confirm the fixtures' HTML, CSS, JavaScript, and `.classroom` settings remain unchanged.

## Report before Phase 3.2

The user manually verified Phase 3.1. It is accepted; Phase 3.2 is now in progress.
