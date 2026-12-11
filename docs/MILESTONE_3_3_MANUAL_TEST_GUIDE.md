# Milestone 3.3 Manual Test Guide — Text and Basic Style Controls

Phase 3.3 changes are preview-only. Start the app with `npm run tauri dev` and test with copies of the folder and Reveal fixtures. Confirm HTML, CSS, JavaScript, and `.classroom` files remain unchanged throughout.

## Text editing

1. Open the folder fixture, enable **Select element**, and double-click its simple heading and paragraph text.
2. Confirm the workspace text field receives focus and contains the selected text. Replace text, then click **Apply text**. Confirm the existing heading changes immediately in the preview and the field closes only after the preview acknowledges the update.
3. Double-click another simple text element, change it, and press **Escape**. Confirm the edit is cancelled. Repeat with **Ctrl+Enter** to apply.
4. Undo and redo a text change with the toolbar and keyboard shortcuts. Confirm the preview content returns to the expected values. Try applying text after changing selection or reloading the slide; if the preview rejects the command, the field should remain open with an explanation.
5. Double-click nested formatted text, a link, a button, and a form field. Confirm no text editor opens for these unsupported structures and the UI explains the restriction. Exit selection mode and confirm their normal deck interactions work.

## Style controls

1. Select a text element and change font family, size, weight, text color, and alignment one at a time. Confirm each update appears in the preview.
2. Change its background color and border color/width. Confirm the border becomes visible when width is greater than zero and can be removed by setting width to zero.
3. Repeat applicable text and box styling on an image and a basic shape. Check that existing content remains visible and the selection outline tracks its size.
4. Undo and redo several style changes. Confirm the original preview styles return and the controls reflect the current values.
5. Try text that contains markup characters such as `<` and `&`. Confirm they appear as literal text and are not interpreted as HTML.
6. If the deck has JavaScript-generated text, note its behavior. This preview phase cannot reliably infer DOM source provenance; an editable preview result does not mean the element is safe to save. Source persistence must verify an unambiguous mapping first.

## Security and source integrity

1. Confirm selection/style/text messages remain limited to the trusted workspace and the isolated project preview. Imported scripts have no Tauri APIs or filesystem access.
2. In DevTools, send an unknown style property, an out-of-range number, and a non-hex color. Confirm they are ignored.
3. Verify no source file or project setting changes. Reload the slide and confirm all Phase 3.3 preview edits are discarded.
4. Exit selection mode and confirm presentation interactions work normally. Confirm the presenter entry point does not load the visual editor controls or helper.

Report simple text editing, cancellation, formatting controls, undo/redo, unsupported-target behavior, security checks, interaction restoration, and source integrity. Phase 3.3 remains pending manual verification; Phase 3.4 is gated on your approval.
