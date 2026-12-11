# Milestone 6 Manual Test Guide — Geometry Instruments and Precision Tools

Use a copy of the project fixtures so test marks do not affect working annotations. Phase 6.2 is gated on the user's manual verification and approval of Phase 6.1.

## Phase 6.1 — Geometry Foundation and Physical Instruments

### Ruler

1. Select the ruler in the trusted presentation tools. Place it on a slide, move it, and rotate it to horizontal, vertical, and diagonal positions.
2. Draw along each usable edge with mouse, touch, and a supported stylus. Confirm the preview follows the edge and the committed line remains aligned after zooming, scrolling, and resizing the window.
3. Confirm a completed line is a persistent mark that can be undone and redone. Confirm the ruler itself is temporary and is not restored as an annotation after closing/reopening the presentation.

### Protractor

1. Place, move, and rotate the protractor. Confirm degree markings remain legible at presentation zoom levels.
2. Measure known 45°, 90°, and 120° angles. Confirm live angle feedback follows the pointer and reports the intended angle.
3. Draw and commit an angle and an arc. Cancel another in-progress construction and confirm it is not saved. Check undo/redo and position after zoom, resize, and slide navigation.

### Compass

1. Set a center and radius, then adjust the radius before drawing. Confirm center and radius feedback tracks the input.
2. Draw and commit a complete circle and partial arcs in both directions. Cancel an in-progress arc and confirm no mark is committed.
3. Verify the circle/arc bounds and center remain correct after zoom, resize, navigation, undo/redo, and reopening the presentation.

### Set squares

1. Place, move, and rotate the 45° set square. Draw along each supported edge and construct a 45° line.
2. Repeat with the 30°/60° set square and check its supported edge angles.
3. Confirm the committed lines remain aligned after zoom and that moving/rotating the temporary instrument does not alter earlier marks.

### Phase 6.1 shared checks

1. Repeat instrument placement, movement, rotation, and drawing with mouse, touch, and a supported stylus. If touch or a stylus is unavailable, record that input as not tested.
2. Repeat at multiple presentation zoom levels, after window resize, and in fullscreen and windowed modes. Confirm pointer alignment and saved geometry use slide-relative coordinates.
3. Commit marks on two slides, navigate between them, close/reopen the presentation, and confirm marks remain independent and attached to the correct slide. Confirm undo/redo affects the active slide's last committed operation.
4. Compare fixture HTML/CSS/JavaScript before and after. Confirm geometry is stored only in `.classroom/annotations/`, and existing annotations still load.
5. In the imported frame's developer tools, confirm it cannot access the trusted parent DOM or Tauri APIs. Confirm geometry is created through the trusted overlay and the imported frame receives no annotation-write command.
6. Leave each instrument stationary. Confirm it does not animate or continuously repaint. Record CPU/GPU utilization, frame pacing, missed refresh intervals, and input latency while idle and while operating the instruments; compare against the same-device baseline.

**Phase 6.1 acceptance:** all four instruments behave correctly; committed geometry persists, remains slide-specific, and participates in undo/redo; temporary instruments do not persist; input/zoom/fullscreen checks pass; existing annotation and isolation checks pass; and no unexplained performance regression remains. Stop here for user verification and approval before Phase 6.2.

## Phase 6.2 — Precision Tools, Measurements, and Hardening

### Grid, snapping, and alignment

1. Show and hide the grid; change spacing and confirm the new spacing is visible and consistent in slide coordinates.
2. Confirm the grid is part of the trusted overlay only: it is absent from imported slide content and saved annotation data.
3. Enable/disable grid snapping and place/draw at known positions. Confirm the documented snap priority and tie-breaking behavior are predictable.
4. Enable/disable angle snapping and test common angles, including horizontal, vertical, and diagonal directions. Confirm the unsnapped mode remains freely positionable.
5. Test endpoint, midpoint, center, and intersection snapping/guides where applicable. Confirm guides are temporary, aligned to the correct geometry, and do not obscure slide content.

### Measurements and construction

1. Create dimension lines and distance measurements between known slide-coordinate points. Check labels before and after zoom changes; values should remain unchanged by presentation zoom.
2. Create angle markers and degree labels for known angles. Draw arcs and construction guides, then cancel some previews and commit others.
3. Confirm committed measurements and geometry persist per slide and participate in undo/redo. Confirm temporary previews and the grid disappear without becoming saved marks.
4. Treat distances as slide-local CSS units unless the app explicitly offers a calibrated physical scale. Do not interpret CSS units as centimeters or inches without calibration.

### Combined input, persistence, security, and performance

1. Repeat representative ruler, protractor, compass, set-square, snap, and measurement workflows with mouse, touch, and supported stylus at multiple zoom levels in fullscreen and windowed modes.
2. Save work on multiple slides, navigate between them, close/reopen, and verify slide association, marks, dimensions, labels, and undo/redo behavior. Confirm earlier annotation documents remain compatible.
3. Recheck that imported presentation scripts cannot access the trusted annotation layer, call Tauri APIs, or write annotation documents directly.
4. Measure CPU/GPU use and frame pacing with tools visible but stationary, during continuous handwriting, and during active geometry operations. Record input/event-to-paint latency and missed refresh intervals. Compare distributions and run-to-run variability on the same device and explain regressions beyond measurement variability.

**Phase 6.2 acceptance:** all precision and measurement behaviors pass, saved data survives navigation and reopening, security and backward compatibility checks pass, builds and automated checks pass, and performance results have been reviewed. Stop for the user's manual verification and approval before marking Milestone 6 complete.
