# Milestone 3.2 Manual Test Guide — Move, Resize, and Keyboard

Phase 3.2 is preview-only. It must not write HTML, CSS, JavaScript, or `.classroom` settings. Use the checked-in fixtures read-only and verify file timestamps or hashes before and after.

The selection box has eight handles: four corners and four side centres. Corner handles resize proportionally by default; side-centre handles resize along one axis. Hold **Shift** during a resize to temporarily allow free aspect-ratio resizing. Images keep their aspect ratio by default. Alignment guides are deferred as a later enhancement.

## Move and resize

1. Start the app with `npm run tauri dev` and open `tests\fixtures\folder-deck`.
2. Click **Select element**. Click each of the eight handles and confirm four appear at the corners and four at the side centres. Drag inside the selection box to move the `h1` without resizing it.
3. Drag each corner handle and confirm proportional resizing with the opposite corner anchored. Drag top/bottom handles and confirm only height changes; drag left/right handles and confirm only width changes. Hold **Shift** during both corner and side-handle drags and confirm free aspect-ratio resizing.
4. Select the local SVG image. Resize from corners and side handles and confirm its aspect ratio remains fixed by default. Hold **Shift** to temporarily resize freely.
5. With the selected element active, press each arrow key and confirm movement is exactly one CSS pixel. Hold **Shift** with an arrow key and confirm movement is exactly ten CSS pixels. Repeat after clicking the workspace around the preview so the parent workspace has focus.
6. Focus a text input or editable field in the workspace, if present, and confirm arrow keys edit or move the caret without moving the selected element. Exit selection mode and confirm arrow keys return to normal app or deck behavior.
7. Repeat on the Reveal fixture’s image and text. Confirm the same operations work at the displayed preview size.

## Undo, redo, and temporary deletion

1. Move or resize an element. Use the toolbar **Undo** button or `Ctrl+Z`; then use **Redo** or `Ctrl+Y`. Confirm its prior and next preview positions/sizes return.
2. Select an element and click **Delete**, or press `Delete`/`Backspace`. It should become invisible while its layout space remains reserved.
3. Undo the deletion and confirm the element returns. Redo it and confirm it hides again.
4. Exit and re-enter selection mode. Preview changes in the current document should remain. Switch to another slide and back; the separate-file slide is reloaded, so its temporary changes should be discarded and the source version restored. This loss is intentional in the preview-only phase.

## Unsafe targets and source integrity

1. Select an animated or already transformed element. The UI should explain when move or resize controls are disabled. Existing CSS `transform` values must remain unchanged.
2. Select a child in a flex/grid layout, move and resize it, and confirm neighboring elements do not reflow.
3. Click **Exit selection mode** and verify the fixture’s JavaScript button works normally.
4. Confirm the fixture HTML, CSS, JavaScript, and `.classroom` files are unchanged. Direct manipulation in this phase is temporary and does not save.

## Report before Phase 3.3

Report whether inside-box movement, all eight resize handles and positions, corner and side resizing, image aspect lock, Shift free resize, exact arrow increments from both preview and workspace focus, editable-field keyboard behavior, temporary delete, undo/redo, interaction resumption, unsupported-target messaging, and source integrity passed. Include any layout-specific failures. Phase 3.3 remains gated on your manual verification and approval of Phase 3.2.
