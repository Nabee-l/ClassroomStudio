# Implementation Plan

## Current Milestone Status

Milestones 1, 2, 3.1–3.4, 5, and 6 (Phases 6.1 and 6.2) have been manually verified and accepted by the user. Milestone 4's manual acceptance and animation performance gate remain pending, as does the Milestone 3 exit review and its presentation performance comparison. Comparative resource benchmarks remain a release requirement; no layout has been selected as the measured winner.

## Milestone 1 — Desktop Foundation and HTML Rendering

- Scaffold Tauri 2, Rust, React, TypeScript, and Vite with distinct editing and minimal presentation entry points.
- Prototype one WebView plus a separate-origin sandboxed deck iframe and two independent WebViews. Verify app bridge isolation and compare resources before locking the layout.
- Add project opening, scoped local preview serving, HTML/file discovery, common slide detection, manual mapping, thumbnails, navigation, and fullscreen.
- **Acceptance:** open a single HTML deck and a multi-file folder; resolve CSS, JS, images, fonts, video, modules/workers where supported; check a Reveal.js fixture; verify relative assets and source files remain intact; verify deck code cannot invoke Tauri commands or read outside the selected project root.
- **Performance gate:** capture idle memory, static presentation memory and CPU, and editing-mode memory/CPU for both candidate layouts. Record complete app/WebView2 process trees, paired runs, environment, and measurement variability. Choose the iframe layout only if required content/isolation checks pass; do not claim it is lighter without evidence.

## Milestone 2 — Source Editor

- Add on-demand Monaco HTML/CSS/JavaScript editing, syntax highlighting, live preview, and source persistence.
- **Acceptance:** edit, preview, save, close, and reopen each supported source type without breaking relative assets. The presenter entry point contains no Monaco or editing modules.
- User manually verified and accepted Milestone 2. Reference steps remain in [Milestone 2 manual test guide](MILESTONE_2_MANUAL_TEST_GUIDE.md).
- **Performance gate:** profile editing separately; after mode transition the editor context/modules are unloaded by navigating to the minimal presenter entry point. Re-run idle/static presentation memory and static CPU comparisons.

## Milestone 3 — Visual Editor (Phased; 3.1–3.4 Accepted, Exit Review Pending)

Implement the actual HTML canvas in the trusted editing entry point. Reuse the existing separate-origin sandboxed iframe; do not add a WebView for editing. Extend the current loopback bridge with an editor-only, versioned selection channel. The deck helper has no Tauri APIs and its messages are untrusted descriptions only. The parent validates origin, source window, schema, bounds, active slide, and source mapping; native saves remain explicit user actions scoped to the selected project root. Preserve original source with narrow source-span patches; never rewrite a whole document from the live DOM.

Each subphase is independently testable. After implementation of a subphase, stop and provide its manual test steps/results. Do not start the next subphase until the user manually verifies and approves the current one.

### Milestone 3.1 — Canvas Selection and Safe Bridge

- Add a selection-mode toggle, outline for a selected text/image/SVG/common HTML element, nested parent breadcrumb or equivalent, and clear deselection. Keep normal deck interaction when selection mode is off.
- Load the editor helper only in the editing preview and dispose its event listeners, observers, overlay and pending work when disabled or when the slide changes. Add a strict message schema; reject stale or malformed messages. No source writes in this phase.
- **Manual verification:** use a copy of the folder and Reveal fixtures. Select nested heading/text, button, image/SVG, and basic shape; confirm the intended target and visible outline. Navigate to its parent and back, deselect with Escape/background, then confirm deck JavaScript interactions work when selection mode is off. Confirm select mode does not accidentally trigger the selected deck action. In DevTools, attempt malformed and stale selection messages; confirm they produce no app action or file change. Confirm app bridge calls remain unavailable from deck code.
- **Gate:** user manually verified Phase 3.1 selection behavior, ordinary deck interactions, and isolation. Phase 3.1 is accepted.

### Milestone 3.2 — Direct Move, Resize, and Keyboard (Preview Only)

- Add drag, resize handles, keyboard movement, aspect-ratio-preserving resize for images/SVG by default, an explicit free-resize modifier, and temporary deletion with undo/reload recovery. Initially apply changes only to the live preview; do not save source in this phase.
- Use a selection bounding box with eight handles: four corners and four side centres. Dragging inside the box moves; corner handles preserve aspect ratio by default; side handles resize along only their axis. Retain Shift free resize for supported targets. Alignment guides are a later enhancement and are outside this phase.
- Use preview-only CSS individual `translate` and `scale` properties without wrapping or serializing deck nodes, so normal flow and neighboring flex/grid items remain in place. Preserve original style declarations and only accept targets with supported, unanimated, untransformed boxes. Images and SVG keep their aspect ratio by default; Shift temporarily permits free resizing. Disable controls for targets whose existing transform, animation, CSS individual transform, or element type makes the mapping unsafe.
- Add arrow-key nudging (one CSS pixel; Shift+Arrow uses ten), temporary Delete/Backspace hiding without collapsing layout space, and preview undo/redo. Changes remain only in the live preview; toggling selection off keeps preview changes in that document, while reloading the slide restores original content. No project file is written.
- **Manual verification:** move and resize text, image, SVG, and a basic shape. Check all eight handles and positions, image/SVG ratio lock, Shift free resize, arrow-key increments, Shift+Arrow increments, Delete/Backspace, toolbar and Ctrl+Z/Ctrl+Y undo/redo. Confirm flex/grid siblings do not reflow because scaling is visual. Test an animated or already transformed target; unsafe move/resize controls should be disabled with an explanation. Exit and re-enter selection mode to confirm temporary changes/history remain in the current document; reload the slide to confirm the original layout returns. Verify project source files and settings remain unchanged.
- **Gate:** user manually verifies supported manipulation, keyboard behavior, preview-only undo/redo, and safe handling of unsupported layout cases. Phase 3.2 is accepted.

### Milestone 3.3 — Text and Basic Style Controls (Preview Only)

- Double-click to edit only supported simple text nodes using a trusted workspace text field. Apply plain text to the existing text node without changing adjacent markup. Add controls for font family, size, weight, color, alignment, background, and border. Keep changes preview-only in this subphase.
- Avoid making arbitrary nested content `contenteditable`. Do not enter edit mode for links, buttons, form fields, rich nested markup, pseudo-elements, or inaccessible frame/shadow content. Reject malformed style messages and limit changes to the validated property/value allowlist. Preserve original child structure and support undo/redo in the live preview. Dynamically generated nodes that cannot be distinguished from source nodes must be treated as a compatibility limitation and must never be persisted in this subphase.
- **Manual verification:** edit simple heading/body text, then apply each supported formatting property and background/border controls. Confirm the preview updates, selection remains stable, Escape cancels text entry, and deck links/buttons/form controls remain usable outside edit mode. Try nested formatted text, a link, a CSS pseudo-element, and script-generated content; unsupported cases must be explained and remain usable in source mode.
- **Gate:** user manually verifies text and style preview behavior plus fallback messaging. Phase 3.3 is accepted.

### Milestone 3.4 — Source Persistence, Undo, and Redo

- Map supported live targets to unique source anchors. Prefer an existing unique ID; otherwise require an exact structural path plus tag/class/text/attribute fingerprint. If mapping is ambiguous, allow source editing and do not save visually.
- Track visual edits by project and stable slide/source identity. In preview-only Phase 3.2, switching away from a separately loaded slide intentionally destroys its iframe and loses temporary transforms; returning reloads source. Once persistence is implemented, saved changes must be attached to the owning source and survive slide navigation/reload. If a slide has unsaved visual changes, navigation must offer **Save**, **Discard**, or **Stay** and must not silently drop them.
- Apply minimal source-span edits to the owning HTML file: patch targeted text or supported style declarations on the uniquely mapped element. A minimal inline style attribute may be inserted on that exact element when needed; do not add generated IDs or broad override rules. Preserve comments, whitespace, scripts, relative asset paths, and unrelated declarations. Reject stale source snapshots rather than overwriting external changes. External CSS declaration editing remains a source-editor fallback.
- Add explicit save plus undo/redo for visual operations, with before/after source patch data and atomic, project-root-confined file writes. Undo/redo must restore the exact prior affected source spans; committed edits must survive app restart. Keep history separate from annotations. Undo/redo history is guaranteed within the current editing session; persisting history across application restarts is out of scope unless separately approved.
- **Manual verification:** edit and save text, position, size, image geometry, typography, color, background, and border in copies of the fixtures. Inspect diffs: only the intended source span/property changes. Reopen the folder and verify edits persist; verify relative CSS, module JavaScript, navigation, and interactions still work. Navigate away with unsaved edits and verify **Save**, **Discard**, and **Stay** each behave correctly. Save edits, navigate away and back, and confirm they persist. Undo and redo both unsaved and saved edits in the same session, save the result, close/reopen, and confirm the source matches. Modify the same source externally before saving and confirm the app detects the conflict without clobbering it. Probe traversal/symlink paths and forged bridge messages; no out-of-root read/write or message-triggered save is allowed.
- **Gate:** user manually verified round-trip persistence, diffs, undo/redo, conflict handling, and security. Phase 3.4 is accepted; the Milestone 3 exit review remains pending.

### Milestone 3 Exit Criteria

- Supported visual operations persist to original project files without whole-document serialization; unsupported or ambiguous content remains accessible in source mode with a clear explanation.
- Re-run fixture import, JavaScript, relative-asset, navigation, and security checks. Confirm no app IPC or filesystem capability is exposed to the imported frame and no forged bridge message can trigger a native command.
- Confirm the presenter bundle and presenter document do not load selection/editor helpers, Monaco, inspectors, or editing controls. Record the applicable static presentation memory/CPU and frame-pacing comparison against the previous accepted build; unexplained regressions block milestone acceptance.
- Report known compatibility limits for Shadow DOM, cross-origin nested frames, canvas-rendered content, script-generated nodes, responsive/flex/grid layout, CSS animations, and ambiguous cascade/source mappings.

## Milestone 4 — Presentation Compatibility

- **Status:** implementation in progress; manual acceptance and performance gate pending.
- Improve keyboard, touch, mouse, zoom, fullscreen, interactions, animations, hidden-slide pause/cleanup, and media behavior.
- **Acceptance:** representative CSS, JavaScript, and framework animations/interactions remain usable; only active separate-file slide is loaded; app-managed tasks pause and clean up on slide/mode changes. Verify keyboard navigation across internal and separate-file slides, touch swipe on generic decks, fullscreen entry/exit, zoom range/reset, and media/animation lifecycle.
- **Performance gate:** collect animation CPU/GPU utilization, delivered frame rate, frame-time distribution, and missed refresh intervals. Compare paired runs to the previous accepted build and explain any regression beyond measurement variability.
- **Manual guide:** follow `docs/MILESTONE_4_MANUAL_TEST_GUIDE.md`; do not accept Milestone 4 until compatibility and performance checks are reviewed.

## Milestone 5 — Annotation Foundation

- **Status:** manually verified and accepted by the user. Applicable resource measurements remain part of the overall release benchmark suite.
- Add pen, pencil, highlighter, eraser, undo/redo, lines/shapes, text, independent per-slide storage, and explicit annotation/slide-interaction modes.
- **Acceptance:** annotations save and restore in `.classroom/annotations/` without altering slide source; mouse, touch, and supported stylus input work; pointer input draws incremental segments and does not trigger full-canvas redraws or idle rendering loops. Internal multi-slide decks and separate-file decks keep annotations associated with the active slide.
- **Performance gate:** profile continuous handwriting CPU/GPU and event-to-paint latency; measure end-to-end stylus-to-screen latency on available hardware. Compare frame and latency distributions to the prior accepted build.
- **Manual guide:** [Milestone 5 manual test guide](MILESTONE_5_MANUAL_TEST_GUIDE.md) records the reproducible checks. Milestone 5 has been manually verified and accepted by the user; resource results remain in the overall release benchmark suite.

## Milestone 6 — Geometry Instruments and Precision Tools

- **Status:** Phase 6.1 and Phase 6.2 manually verified and accepted by the user. Milestone 6 is complete.
Implement Milestone 6 in two phases. After each phase, provide build/test results and the manual checklist, then stop for the user's manual verification and approval before proceeding.

### Phase 6.1 — Geometry Foundation and Physical Instruments

- Add a trusted SVG instrument layer to the existing `AnnotationLayer`. Reuse its slide-relative coordinates, pointer handling, annotation/interaction modes, and per-slide identity. Do not create a second annotation engine or expose app APIs to the deck iframe.
- Add temporary instrument state for placement, movement, rotation, active instrument, and compass radius. Temporary instruments must not be saved as annotations.
- Implement a long ruler with opposite-endpoint-anchored resizing, both-edge drawing, numerical orientation entry, cm/mm markings, live/final cm length labels, and touch-sized controls.
- Implement exact-angle-preserving corner resizing for both set squares, dedicated rotation controls, numerical orientation entry, degree markings, and all-edge drawing.
- Implement adjustable 180°/360° protractors with preserved center/position on form change, a live angle knob/number field, and separate Angle, Arc, and Sector operations with degree labels.
- Implement a two-leg compass with a fixed center, separate radius adjustment and pencil-tip drawing controls, dedicated rotation, live cm radius, and circle/partial-arc drawing.
- Use a consistent virtual scale of 40 slide CSS coordinate units per cm (4 per mm), independent of zoom and presentation session; this is a display scale, not physical calibration.
- Extend the persistent annotation schema with validated sectors and explicitly unit-tagged measurements. Keep existing saved annotation documents readable; commit geometry through the current per-slide storage, undo, and redo flow. Do not change imported HTML/CSS/JavaScript.
- Render only in response to input or relevant viewport changes. Release pointer capture and listeners on completion, cancellation, slide change, and mode exit. A stationary instrument must not keep an animation loop running.
- **Automated checks and build:** add focused geometry and schema tests for coordinate conversion, placement/rotation math, geometry serialization and validation, legacy-document loading, and undo/redo integration. Run relevant existing tests and the production build.
- **Manual acceptance:** follow [Milestone 6 manual test guide](MILESTONE_6_MANUAL_TEST_GUIDE.md), Phase 6.1. Test all four instruments with mouse, touch, and supported stylus at multiple zoom levels; verify movement, rotation, edge drawing, protractor feedback, compass radius and arcs, fullscreen/windowed use, slide-specific persistence, and undo/redo.
- **Phase gate:** verify iframe isolation and existing annotation behavior. Profile CPU/GPU, frame pacing, missed refreshes, and input latency with instruments visible and active, and confirm stationary instruments do not cause continuous work. Compare against the same-device baseline and report measurement variability. **Satisfied by manual acceptance.**

### Phase 6.2 — Precision Tools, Measurements, and Milestone Hardening

- Add an optional grid drawn only in the trusted annotation layer, with show/hide and configurable slide-coordinate spacing (0.5, 1, 2, 3, or 5 cm).
- Add independent grid, 15-degree, and geometry-point snapping. Priority is: nearest geometry point within 12 screen pixels; otherwise angle snap when enabled; otherwise grid snap when enabled. Apply tie-breaking to choose the nearest candidate.
- Add uncluttered temporary alignment guides and endpoint, midpoint, center, and finite-line intersection snapping.
- Add dimension lines, distance values, angle markers and degree labels, measurement annotations, arcs, and construction guides. Keep measurement previews temporary until explicitly committed; persist committed marks through the same validated per-slide schema, undo, and redo flow. Display distances as cm/mm and angles in degrees without a visible “virtual” prefix; keep the fixed non-calibrated scale and mathematical angle values unchanged by zoom.
- Verify all instruments and precision tools together with mouse, touch, and supported stylus at different zoom levels, in fullscreen and windowed presentation. Check existing annotation compatibility, persistence across navigation/reopen, and that grid/guides never alter imported presentation content.
- **Automated checks and build:** add focused tests for grid/snap behavior, geometry-point matching, measurement math, committed versus temporary state, storage validation, and undo/redo. Run the relevant suite and production build.
- **Acceptance and performance gate:** run the complete manual guide, verify iframe isolation, and evaluate CPU/GPU utilization, input latency, frame pacing, and missed refresh intervals with the tools visible, stationary, and active. Compare measurements to the same-device baseline and explain regressions beyond measurement variability. Do not accept Milestone 6 until the user has manually verified Phase 6.2 and approved it.
- **Manual guide:** follow [Milestone 6 manual test guide](MILESTONE_6_MANUAL_TEST_GUIDE.md), Phase 6.2.

## Milestone 7 — Reliability and Distribution

- **Status:** Recovery and presentation-return behavior were manually verified by the user. The release build successfully downloaded and hash-validated NSIS 3.13 plus Tauri's NSIS utilities and produced `src-tauri/target/release/bundle/nsis/Classroom Presenter_0.1.0_x64-setup.exe` (5,220,323 bytes). The artifact metadata identifies Classroom Presenter 0.1.0; it is unsigned. Clean-device installer/runtime checks and same-device performance acceptance remain pending.
- Debounce source-editor changes into a recovery journal under app data; retain a source baseline, recover only after review, and keep original-file writes explicit. Refuse stale saves when an external edit changed the source and provide a clear recovery/reload path.
- Verify the NSIS installer on clean Windows 10/11 devices with WebView2 present and absent, network available/unavailable, and ordinary per-user permissions. Document runtime prerequisites, installer outcome, and diagnostics; test installation, launch, update/repair as supported, and uninstall.
- Audit hot-path work for unnecessary React renders, DOM writes, polling, and background tasks. Preserve the minimal presenter entry and measure the final release build rather than infer efficiency from Tauri or bundle structure.
- **Automated checks:** recovery and stale-source tests pass along with existing geometry and visual-edit tests; frontend production build, Rust test suite, optimized Windows executable, and NSIS x64 bundle pass. The installer file and Windows version metadata were verified. An archive-inspection CLI is unavailable, so no archive-content check was run. Clean-device installer validation remains pending.
- **Acceptance:** recover interrupted work without changing source until the user chooses to save; install and launch on supported clean Windows devices; provide helpful handling for missing WebView2; complete a 60-minute presentation soak without unexplained sustained memory growth.
- **Performance gate:** re-run the full benchmark suite and publish machine, Windows build, WebView2 version, power profile, display refresh rate, fixtures, process accounting method, repeated-run distributions, and limitations. No absolute resource promises without a named hardware target and measurements.

## Benchmark Protocol and Release Gate

- Use release builds and identical fixtures/conditions for paired editing, presentation, and layout comparisons. Run repeated trials, include warm-up/settling, and report distributions and run-to-run variability rather than a single best result.
- Count all application-owned processes, including WebView2 browser, renderer, GPU, and utility processes. Use Windows Performance Recorder/Analyzer or equivalent for CPU/memory, GPU-engine counters for GPU, and PresentMon or equivalent for frame pacing. Check that instrumentation itself does not materially alter results.
- Measure idle app memory with no project, presentation memory with the same deck, static CPU after settling, CSS/JS-canvas/video animation CPU/GPU, continuous handwriting CPU/GPU, frame rate/missed refresh intervals, stylus contact-to-visible latency, and 60-minute memory growth with slide changes, animation, and annotations.
- Use high-speed video or equivalent for end-to-end stylus latency and report median and tail distribution; event-to-paint timing is a separate diagnostic measure.
- Every presentation-related milestone must record the applicable metrics. Presentation memory and static CPU must be lower than comparable editing mode beyond observed measurement variability. Animation and handwriting frame/latency distributions must not regress beyond variability against the prior accepted build on the same device. Investigate unexplained sustained memory growth before acceptance.
- No absolute RAM/CPU/GPU/latency caps or PowerPoint superiority claims are set in this plan. The agreed acceptance basis is relative measurement on the same device.
