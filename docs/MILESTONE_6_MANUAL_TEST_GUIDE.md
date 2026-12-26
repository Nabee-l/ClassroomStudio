# Milestone 6 Manual Test Guide — Geometry Instruments and Precision Tools

Use a copy of the project fixtures so test marks do not affect working annotations. Phase 6.1 has been accepted. Phase 6.2 is gated on the user's manual verification and approval.

For Phase 6.1, expand the annotation dock and select an instrument. Click the slide to place it. Drag its labeled body/legs to move it; use the dedicated blue/orange controls to resize or rotate. The shared virtual scale is 40 slide CSS coordinate units per cm and 4 units per mm; these are teaching units, not physically calibrated centimetres. Zoom changes visual size only. Select Interact to return pointer input to the presentation; instruments are temporary and are cleared on slide change.

## Phase 6.1 — Geometry Foundation and Physical Instruments

### Ruler

1. Place the ruler. Confirm it has numbered centimetre markings and ten smaller millimetre divisions per centimetre. Confirm the default ruler length reads 16 cm and each centimetre division is 40 slide CSS coordinate units.
2. Drag each endpoint independently. Confirm the opposite endpoint remains fixed, its orientation does not change, and the numeric orientation field reflects the current angle after both pointer rotation and exact numeric entry (test 0°, 45°, and 90°).
3. Draw along both edges with mouse, touch, and supported stylus. Confirm a live cm measurement tracks the endpoint and the committed line retains the same value after zoom, scroll, resize, and reopening. Undo/redo must affect the line and measurement together; the ruler itself remains temporary.

### Protractor

1. Place the protractor. Switch between 180° and 360° and confirm its center, radius, and position stay fixed. Move it, resize with the designated handle, rotate it, and use the orientation field.
2. Drag the angle knob and enter exact angles (45°, 90°, 120°, and 270° in 360° mode). Confirm the knob and live degree readout agree. At multiple zoom levels, confirm the center and ticks remain aligned.
3. In each mode, use both the outer arc drag and **Add Angle/Arc/Sector**. Confirm Angle shows two rays and an angle marker, Arc shows only the arc, and Sector shows a filled wedge. Check exact degree labels, cancellation, undo/redo, persistence, and reopening.

### Compass

1. Place the compass and identify the fixed center pin, hinge, orange radius-adjustment control, and separate pencil tip. Drag the radius control; confirm the center does not move and the live radius appears in cm. Rotate around the center and verify the orientation.
2. Tap the pencil tip to commit a full circle. Drag from the tip around the path to commit partial arcs in both directions. Confirm the live center/radius and preview remain visible and the saved geometry has a cm radius label and degree label where applicable.
3. Verify circle/arc bounds and radius at multiple zoom levels, after resize, navigation, undo/redo, and reopening. Confirm the radius adjustment control and pencil tip are not ambiguous touch targets.

### Set squares

1. Place the 45° set square. Drag each of its three corner handles and confirm it scales while preserving exactly 45°/45°/90°. Check each angle label, move the body, rotate, and enter exact orientations before drawing on every edge.
2. Repeat with the 30°/60° set square. Drag each corner and confirm the 30°/60°/90° angles remain exact. Check movement, dedicated rotation, numeric orientation, and line drawing on all three edges.
3. Verify touch-sized corner targets remain separately selectable at multiple zooms. Confirm committed lines remain aligned after zoom and moving/resizing/rotating the temporary instrument does not alter earlier marks.

### Phase 6.1 shared checks

1. Repeat instrument placement, movement, rotation, and drawing with mouse, touch, and a supported stylus. If touch or a stylus is unavailable, record that input as not tested.
2. Repeat at multiple presentation zoom levels, after window resize, and in fullscreen and windowed modes. Confirm pointer alignment and saved geometry use slide-relative coordinates.
3. Commit marks on two slides, navigate between them, close/reopen the presentation, and confirm marks remain independent and attached to the correct slide. Confirm undo/redo affects the active slide's last committed operation.
4. Compare fixture HTML/CSS/JavaScript before and after. Confirm geometry is stored only in `.classroom/annotations/`, and existing annotations still load.
5. In the imported frame's developer tools, confirm it cannot access the trusted parent DOM or Tauri APIs. Confirm geometry is created through the trusted overlay and the imported frame receives no annotation-write command.
6. Leave each instrument stationary. Confirm it does not animate or continuously repaint. Record CPU/GPU utilization, frame pacing, missed refresh intervals, and input latency while idle and while operating the instruments; compare against the same-device baseline.
7. Capture screenshots of each instrument in its normal, adjustment, and drawing states. Confirm cm/mm labels are consistent on two different slides and after closing/reopening the same session; these values use the fixed classroom scale and are not physically calibrated.

**Phase 6.1 acceptance:** all four instruments behave correctly; committed geometry persists, remains slide-specific, and participates in undo/redo; temporary instruments do not persist; input/zoom/fullscreen checks pass; existing annotation and isolation checks pass; and no unexplained performance regression remains. Stop here for user verification and approval before Phase 6.2.

## Phase 6.2 — Precision Tools, Measurements, and Hardening

### Grid, snapping, and alignment

1. Expand the annotation dock. Show and hide the grid; confirm it appears only over the visible slide area and does not intercept slide input. Change spacing through 0.5, 1, 2, 3, and 5 cm; confirm line alignment follows the same slide coordinates while zooming and scrolling.
2. Confirm the grid is part of the trusted overlay only: it is absent from imported slide content and saved annotation data.
3. Enable/disable Snap grid and draw line, dimension, rectangle, and guide endpoints near known grid intersections. Confirm marks snap to the nearest grid point only when selected.
4. Enable/disable Snap 15° and draw lines, dimensions, rectangles, and construction guides at horizontal, vertical, diagonal, and intermediate angles. Confirm the angle snap takes priority over grid snapping when both are enabled and the free mode remains available when disabled.
5. Draw near existing line endpoints and midpoints, rectangle/ellipse corners and centers, arc/angle defining points, and finite-line intersections. Confirm a geometry point within 12 screen pixels takes priority over angle and grid snapping, the closest candidate wins, and orange alignment guides appear only during the snap.

### Measurements and construction

1. Select Dimension and draw between known slide-coordinate points. Confirm extension lines, arrowheads, and a cm label; check the same value after zoom, scrolling, resize, fullscreen, navigation, reopening, undo, and redo.
2. Create angle markers and degree labels for known angles. Draw arcs and construction guides, then cancel some previews and commit others.
3. Confirm committed measurements and geometry persist per slide and participate in undo/redo. Confirm temporary previews and the grid disappear without becoming saved marks.
4. Confirm ruler, compass radius, dimensions, and other length labels show plain cm/mm notation without a “virtual” prefix. Internally, all lengths use the fixed 40-slide-CSS-unit-per-cm scale; zoom must not change a measurement. This scale is not physical display calibration. Angles remain mathematically accurate degrees.

### Combined input, persistence, security, and performance

1. Repeat representative ruler, protractor, compass, set-square, snap, and measurement workflows with mouse, touch, and supported stylus at multiple zoom levels in fullscreen and windowed modes.
2. Save work on multiple slides, navigate between them, close/reopen, and verify slide association, marks, dimensions, labels, and undo/redo behavior. Confirm earlier annotation documents remain compatible.
3. Recheck that imported presentation scripts cannot access the trusted annotation layer, call Tauri APIs, or write annotation documents directly.
4. Measure CPU/GPU use and frame pacing with tools visible but stationary, during continuous handwriting, and during active geometry operations. Record input/event-to-paint latency and missed refresh intervals. Compare distributions and run-to-run variability on the same device and explain regressions beyond measurement variability.

**Phase 6.2 acceptance:** all precision and measurement behaviors pass, saved data survives navigation and reopening, security and backward compatibility checks pass, builds and automated checks pass, and performance results have been reviewed. Stop for the user's manual verification and approval before marking Milestone 6 complete.
