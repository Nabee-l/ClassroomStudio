# Milestone 4 Manual Test Guide — Presentation Compatibility

Use copies of the checked-in fixtures. Test with the same Windows device and WebView2 runtime used for the previous accepted build. Milestone 4 is in progress and remains pending manual verification.

## Navigation and input

1. Open `tests/fixtures/reveal-local`. Use toolbar controls, ArrowRight/ArrowLeft, PageDown/PageUp, and mouse clicks to navigate the internal slides. Confirm keyboard navigation works when focus is in the presentation host and inside the deck frame.
2. Open `tests/fixtures/folder-deck`. Navigate between separate HTML slides with the keyboard and toolbar. Confirm inner deck navigation is used first when the active HTML contains multiple slides, then separate-file navigation proceeds at its boundary.
3. On a touch-enabled device, swipe horizontally across the separate-file slides in `tests/fixtures/folder-deck`. Confirm horizontal swipes navigate, vertical gestures remain available, and taps on links, buttons, and media controls still work.
4. Focus a text field, link, or interactive control in a deck and use arrow keys. Confirm presentation navigation does not steal the control's keyboard interaction.

## Zoom and fullscreen

1. Use Zoom out, Zoom in, and Reset zoom. Confirm zoom stays between 60% and 200%, the slide remains centered, and pointer interaction still targets the visible content.
2. Enter and exit fullscreen with the toolbar and F/Escape keys. Confirm the deck remains interactive and the toolbar remains available.

## Animations, inactive slides, and media

1. Use a representative deck with CSS animation, Web Animations API animation, and JavaScript interaction. Confirm each works while its slide is active.
2. Navigate away from an animated slide and return. Confirm app-managed Web Animations pause while inactive and resume on return. Arbitrary third-party timers are not guaranteed to pause.
3. Start audio/video on a slide, navigate away, then return. Confirm playback pauses on departure and does not unexpectedly autoplay when revisited; use the deck's controls to resume.
4. Switch separate-file slides repeatedly. Confirm only the active HTML file is loaded in the presentation iframe and the prior document is discarded.

## Performance acceptance

On the reference device, compare the same animation fixtures against the previous accepted build. Record WebView2 process CPU/GPU utilization, delivered frame rate, frame-time distribution, and missed refresh intervals with display refresh rate, power mode, runtime version, and repeated-run variability. Explain regressions beyond measurement variability. Milestone 4 remains pending until the manual compatibility checks and performance comparison are reviewed.
