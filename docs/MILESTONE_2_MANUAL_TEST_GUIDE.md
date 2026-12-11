# Milestone 2 Manual Test Guide

Use a copy of the fixture so source edits do not alter the checked-in test files.

## Prepare and open the fixture

1. In PowerShell, run:

   ```powershell
   $fixture = Join-Path $env:TEMP 'ClassroomStudio-M2-folder-deck'
   Remove-Item -LiteralPath $fixture -Recurse -Force -ErrorAction SilentlyContinue
   Copy-Item -LiteralPath 'C:\Projects\ClassroomStudio\tests\fixtures\folder-deck' -Destination $fixture -Recurse
   ```

2. Start the app from `C:\Projects\ClassroomStudio` with `npm run tauri dev`.
3. Choose **Open presentation folder** and open the copied `ClassroomStudio-M2-folder-deck` directory.
4. Click **Edit source**. The source list should include `01-introduction.html`, `02-interaction.html`, `assets/local.css`, and `assets/module.js`.

## Verify HTML, CSS, and JavaScript save and preview

1. Select `01-introduction.html`. Make a small visible text change, click **Save source**, and confirm the preview shows it.
2. Select `assets/local.css`. Change a visible color, save, and confirm the preview updates while relative SVG and stylesheet loading still work.
3. Select `assets/module.js`. Change the interaction message, save, then open the second slide and click **Run interaction**. Confirm the changed message appears.
4. Close and reopen the source editor. Confirm each saved change remains in its file.
5. Close the app, reopen it, and import the copied folder again. Confirm all three changes persist and the presentation still navigates.
6. Click **Present** and confirm the edited deck still works. Return to the workspace and confirm there are no unsaved-change warnings after saving.

## Confirm editor code is absent from presentation mode

In the development app, open WebView2 DevTools (`Ctrl+Shift+I`) before presenting. After presentation starts, run in the shell context:

```js
performance.getEntriesByType('resource')
  .map((entry) => entry.name)
  .filter((name) => /monaco|ts\.worker|css\.worker|html\.worker/i.test(name));
```

The result should be an empty array. The presentation document is a separate entry point and navigation replaces the editing JavaScript context; the editor's Monaco chunk and workers are loaded only when the source editor is opened in the workspace.

## Record the result

Record whether editing, preview refresh, saving, close/reopen persistence, relative assets, JavaScript interaction, presentation navigation, and the no-Monaco check passed. Include the Windows and WebView2 versions if any behavior differs from the prior Milestone 1 check. The user manually verified and accepted Milestone 2.
