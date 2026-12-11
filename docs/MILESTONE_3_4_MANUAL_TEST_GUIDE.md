# Milestone 3.4 Manual Test Guide — Save, Undo, and Source Conflicts

Use copies of the checked-in fixtures. Phase 3.4 writes visual edits to the selected slide's HTML file. Inspect diffs and keep the original fixtures unchanged.

## Save and round trip

1. Start the app with `npm run tauri dev`, open a copy of `tests\fixtures\folder-deck`, and enable **Select element**.
2. Double-click the first heading, change its text, click **Apply text**, and choose **Save visual changes**. Confirm the heading updates in the preview and the HTML diff changes only its text span, escaping characters such as `<`, `&`, and `>` as text.
3. Select the heading again. Change its font size/color and move or resize it. Save. Inspect the diff: edits should be localized to the uniquely mapped element's inline style attribute/property. Comments, scripts, relative paths, other elements, and CSS files should remain untouched.
4. Reload the slide and reopen the project. Confirm text, style, position, and size persist and that relative assets and deck JavaScript still work.
5. Change text or style again and save. Press Undo; confirm the saved value is reverted in the source and the preview reloads. Press Redo; confirm the saved change is reapplied. Confirm saved undo/redo works within the same editing session. Separately, make an unsaved edit and use Undo/Redo before saving; confirm it remains preview-only until saved.

## Shape movement and resizing regression

1. In a copy of the fixture, select a normal shape or image, move it by a small amount, and save. Confirm the source receives a `translate` declaration and the preview position is preserved after reload.
2. Resize from a corner and a side handle, then save each result. Confirm the saved transform includes the expected `translate` and `scale` values and that the element stays at the intended anchor after reload.
3. Very small floating point coordinates are normalized when saved. Translate coordinates beyond ±100,000 local CSS pixels, malformed values, and non-finite numbers are rejected; no partial source write should occur.

## Navigation and conflict handling

1. Make an unsaved visual change and click another slide. Choose **Stay**; confirm the current slide and edit remain. Repeat and choose **Discard**; confirm the other slide loads and source is unchanged. Repeat and choose **Save**; confirm it saves before navigation.
2. Make a visual edit, then modify the same HTML file with an external editor before saving. Try **Save visual changes**. Confirm the app reports a source conflict and does not overwrite the external change.
3. Choose to discard or stay after a conflict. Reload the source/preview, make a fresh edit, and confirm a save succeeds against the refreshed source snapshot.

## Mapping, scope, and security

1. Save an edit to an element with a unique ID, then to one without an ID but with a unique structural location and fingerprint. Confirm both preserve unrelated source text.
2. Try duplicate IDs, changed/script-generated text, an ambiguous locator, duplicate style declarations, unsupported CSS values, and a stale source span. Confirm the entire visual save is rejected with a useful explanation and no partial source write.
3. Attempt traversal paths, symlink targets, malformed patch ranges, and forged messages from the imported frame. Confirm native writes remain project-root confined, stale/overlapping byte ranges are rejected, and the imported frame cannot invoke Tauri commands.
4. Confirm **Save visual changes** is available only in editing UI, the presenter entry point loads no visual editor code, and no source files change until the trusted workspace save action is used.

Report source diffs, round-trip behavior, saved and unsaved undo/redo, Save/Discard/Stay, conflict recovery, mapping fallbacks, and isolation. Phase 3.4 was manually verified and accepted by the user on 2026-12-08.
