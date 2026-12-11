# Milestone 5 Manual Test Guide — Annotation Foundation

Milestone 5 has been manually verified and accepted by the user. This guide retains the reproducible checks for future regression testing. Use a copy of the project when checking persistence; resource results remain part of the overall release benchmark suite.

## Modes and drawing tools

1. Start a presentation and confirm **Interact** mode leaves slide buttons, links, and native deck navigation usable.
2. Select **Pen** and draw with mouse, touch, and a supported stylus. Confirm the canvas shows the new segments during the stroke, does not block the presentation toolbar, and returns to the slide when **Interact** is selected.
3. Select **Pencil** and **Highlighter**; compare appearance and opacity. Change color and width and confirm each setting applies to the next stroke.
4. Select **Eraser** and erase part of earlier ink without changing the underlying HTML slide or hiding slide elements.
5. Select **Line**, **Rectangle**, and **Ellipse**. Drag each shape and confirm only the annotation preview updates while dragging.
6. Select **Text**, click a location, type a short label, and use Add, Enter, and Escape to apply or cancel it.

## Undo, redo, and persistence

1. Add several marks of different types. Use toolbar undo/redo and Ctrl+Z/Ctrl+Y. Confirm order is correct and redo history clears after a new mark.
2. Switch between the internal slides in tests/fixtures/reveal-local. Confirm each slide restores only its own annotations.
3. Switch between separate HTML slides in tests/fixtures/folder-deck. Confirm annotations stay with the corresponding HTML file.
4. Exit presentation and reopen the project. Confirm annotations restore and original HTML, CSS, JavaScript, and relative assets remain unchanged. Confirm data is stored under .classroom/annotations/ and is not served to the imported deck.
5. Make a stroke and change slides immediately. Confirm the completed stroke is saved to its original slide.
6. Leave a presentation in Interact mode and confirm annotation canvases do not intercept deck input. Confirm a forged message from the deck cannot invoke native storage commands or escape the project root.

## Resource and input measurements

On the reference device, measure CPU/GPU use while static, during continuous handwriting, and idle between strokes. Record event-to-paint latency, end-to-end stylus-to-screen latency (high-speed video or equivalent), frame-time and dropped-frame distributions, display refresh rate, WebView2 version, Windows power mode, and run-to-run variability. Check that no idle animation loop runs, freehand input draws incremental segments, and undo/resize paints occur only on demand. Compare results with the previous accepted build; investigate any regression beyond measurement variability.
