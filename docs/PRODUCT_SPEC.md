# Product Specification

## Purpose and Audience

Provide teachers with a Windows desktop application for opening, editing, and presenting HTML-based classroom slide decks on interactive digital boards. Presentation must remain responsive for stylus writing while adding as little resource overhead as practical.

## Version 1 Requirements

### Import and project support

- Open a single HTML presentation or a folder of slide HTML files.
- Support HTML, CSS, JavaScript, images/SVG, local fonts, video, and other referenced local assets while preserving original files and relative paths.
- Recognise common slide structures, including Reveal.js where practical; provide manual slide-file and slide-boundary configuration when detection is ambiguous or fails.
- Keep React project importing out of version 1 while leaving room for a future importer.

### View and edit

- Render actual HTML content, including styling, animation, and interactions; show slide thumbnails and support navigation, zoom, and aspect-ratio-preserving fit.
- Provide source editing for HTML, CSS, and JavaScript with syntax highlighting, live preview, and saving to source files.
- Provide an editing-only visual canvas for selecting supported HTML elements and making direct changes to position, size, text, typography, color, background, and border. Show a Canva/PowerPoint-style bounding box with four corner and four side-centre handles. Dragging inside the box moves the element; corner handles resize proportionally by default; side handles resize along one axis. Support nested selection, deselection, and keyboard movement/deletion where the element can be mapped safely to source. Alignment guides are a later enhancement.
- Support direct text editing for simple text nodes and common HTML elements. Keep unsupported structures available through source editing; explain when a visual edit cannot be mapped or safely saved.
- Do not attempt to reproduce arbitrary HTML layouts in a separate rendering engine. Unsupported or ambiguous structures remain editable in source mode.
- Persist accepted visual edits to the original HTML/CSS project with focused source changes, and provide undo/redo. Do not serialize a browser DOM back over the original document. Keep annotations independent of the slide source.
- Track unsaved visual changes by slide/source identity. When navigation would discard unsaved changes, let the teacher save, discard, or stay; never silently lose them. Saved edits must reappear when returning to the slide.
- Autosave unsaved source-editor drafts to a bounded, app-private recovery journal. Restore drafts only after review, show source conflicts, and never overwrite a changed source snapshot silently; writes to original source files remain explicit user actions.
- Install and launch on supported Windows devices with a clear WebView2 runtime installation path and useful diagnostics when prerequisites are unavailable.

### Present and annotate

- Provide fullscreen presentation, previous/next navigation, keyboard, touch, mouse, and stylus support; preserve deck interactions and animations.
- Hide editing UI in presentation mode and show a floating teacher toolbar.
- Provide pen, pencil, highlighter, eraser, undo/redo, lines, shapes, text, ruler, protractor, compass, and 45° and 30°/60° set squares. Geometry instruments are temporary; only explicitly committed lines, circles, arcs, angles, dimensions, measurements, and construction marks persist per slide.
- Geometry instruments use slide-relative coordinates and a consistent virtual teaching scale of 40 slide CSS units per displayed centimetre (4 units per millimetre). Show cm/mm markings and degree measurements; do not imply physical centimetres or require board calibration. Zoom affects visual size only, not measurement values.
- Display distances with familiar `cm` and `mm` notation only; do not prefix the visible unit labels with “virtual”. The fixed classroom scale remains internal and is not physical display calibration.
- Provide resizable ruler endpoints anchored at the opposite end, resizable set-square corners that preserve their exact angles, adjustable 180°/360° protractors with distinct Angle/Arc/Sector operations, and a two-leg compass with a fixed center and separate radius and pencil-tip controls.
- Provide an optional trusted-layer grid, configurable spacing, grid/common-angle/geometry-point snapping, and alignment guides. Add distance and angle measurements that remain consistent when presentation zoom changes. Measurement previews remain temporary until committed.
- Provide direct dimension-line and construction-guide tools. Dimension values display in cm and angle values in degrees. Geometry snapping covers endpoints, midpoints, centers, and finite-line intersections.
- Support pressure input when exposed by the device. Save annotations separately for each slide and provide distinct annotation and slide-interaction modes.

## Performance and Resource Usage

Low additional RAM, CPU, and GPU use during presentation is a top-level product requirement, especially on lower-powered classroom boards. Do not assume Tauri or WebView2 automatically makes the application lightweight, and do not claim lower RAM use than PowerPoint without measurements.

- Presentation mode must be measurably lighter than the comparable editing mode. Its entry point must not load Monaco, inspectors, thumbnail views, or editing panels.
- Canvas selection, inspector controls, visual-editing helpers, Monaco, and edit history are editing-only. Disable and dispose edit helpers before navigating to presentation mode.
- Avoid unnecessary React renders, DOM mutation, Canvas redraws, polling, background tasks, and continuous rendering when slides are static.
- Keep only the active separate-file slide loaded. Pause app-managed animation/media and release app-owned timers, observers, and listeners for inactive slides. Arbitrary third-party code may continue its own timers; document and test this limitation.
- Optimize freehand annotations for low input latency: process stylus samples directly, draw only changed stroke segments, and avoid a permanent animation loop.
- Compare one Tauri WebView with a separate-origin sandboxed iframe against two independent WebViews. Use the iframe design only if compatibility and isolation checks pass; make the final choice from measured resource and behavior results.

### Resource benchmark definitions

Use release builds, fixed project fixtures, the same Windows machine, display refresh rate, power profile, and WebView2 Runtime for paired runs. Record the app process tree, including WebView2 processes. Report repeated-run distributions and observed variability. Acceptance is relative to editing mode and the previous accepted build on the same device; there are no invented absolute caps.

| Measure | Workload and recorded evidence |
|---|---|
| Idle application memory | No project open; aggregate private bytes and working set after startup settles. |
| Presentation memory | Same deck in presentation and editing modes; aggregate private bytes and working set for all app-owned processes. |
| Static CPU | Static slide after settling; CPU time and utilization over a fixed observation window, plus confirmation that no app-owned polling or continuous render loop is active. |
| Animation CPU/GPU | Fixed CSS, JavaScript-canvas, and video fixtures; process CPU, GPU-engine utilization, frame intervals, and missed refresh intervals. |
| Continuous handwriting CPU/GPU | Reproducible stylus stroke task; CPU/GPU use while drawing and in pauses between strokes. |
| Frame rate and dropped frames | Actual display refresh rate, delivered rate, frame-time distribution, and missed refresh intervals, measured with external tracing and lightweight diagnostics. |
| Stylus-to-screen latency | Physical contact to visible mark, reporting median and tail distribution using high-speed video or equivalent; report event-to-paint timing separately when available. |
| Long-session memory growth | 60-minute presentation with slide changes, animation, and annotation; memory over time and after returning to static slides. |

Presentation memory and idle CPU must be lower than editing mode by more than observed run-to-run variation. Animation and handwriting frame/latency distributions must not regress beyond measurement variability against the prior accepted build on the same device. Report sustained memory growth; unexplained growth blocks acceptance until investigated. Publish conditions and results without extrapolating to unmeasured hardware.
