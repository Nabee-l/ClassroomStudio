# Milestone 7 Manual Test Guide — Reliability and Distribution

Recovery and presentation-return behavior have been manually verified by the user. The NSIS x64 installer was built at `src-tauri/target/release/bundle/nsis/Classroom Presenter_0.1.0_x64-setup.exe` (5,220,323 bytes; unsigned). Milestone 7 remains pending clean-device installer/runtime checks and performance acceptance. Use a copy of test fixtures and record Windows build, installer version, WebView2 Runtime version, display refresh rate, and power mode.

## Return from Presentation Mode — User verified

1. Open a folder-based presentation, select a non-first slide, change the preview layout or open the source editor, then click **Present** and the **×** control. Confirm the same project, selected slide, layout, and open editor return without a file picker or new project import.
2. Repeat with a single HTML file. Confirm exit returns to its preview and source editor context.
3. Make an unsaved source edit and click **Present**. Confirm presentation is blocked and the edit remains intact. Make a preview-only visual edit and confirm the existing save/discard/stay prompt still governs entry to presentation.
4. Open a text-edit draft and try **Present**. Confirm entry is blocked until the draft is applied or cancelled. Enter fullscreen, press **Esc**, and confirm this exits fullscreen only; use **×** to close Presentation Mode.

## Source recovery and conflict protection — User verified

1. Open an HTML project and open the source editor. Change an HTML, CSS, or JavaScript file; wait at least one second for the recovery status to report that a recovery draft was saved. Confirm the original source file has not changed yet.
2. Close ClassroomStudio without saving the source file (for this disposable test, force-close the process after the recovery status appears). Reopen the same project. Confirm a recovery prompt identifies the source file and offers **Review draft** and **Dismiss**.
3. Choose **Review draft**. Confirm the editor opens with the unsaved text and the project file remains unchanged until you explicitly save. Save it and confirm the project file updates once, the preview refreshes, and the recovery prompt does not return.
4. Repeat the recovery flow, then change the original file outside ClassroomStudio before selecting **Review draft** or saving. Confirm the app reports a conflict and refuses to overwrite the newer file. Use the reload/reconcile path and verify the chosen result explicitly.
5. Edit two different files in turn, force-close, and reopen. Confirm any retained recovery drafts are independently associated with their project and source path. Dismiss one and verify the other remains.
6. Change text and then undo it back to the loaded source snapshot. Confirm it is no longer dirty and no obsolete recovery prompt appears on next launch.
7. Confirm recovery data is kept under ClassroomStudio's application data directory and is not written into imported source folders, slide HTML, or annotation files.

## Windows installer and WebView2 runtime

Run these checks on clean supported Windows 10 and Windows 11 images, preferably once with WebView2 Runtime already installed and once without it. Do not use the development environment as the only installer test.

1. Install using the NSIS installer as a standard user. Record whether a WebView2 installation is requested, how online/offline bootstrapper failures are presented, and whether application setup reports a useful result.
2. Launch ClassroomStudio after install. Open the checked-in HTML fixtures, verify relative assets and JavaScript interactions, enter fullscreen, annotate, save, close, and relaunch.
3. Repeat without WebView2 initially present. Confirm the installer attempts the configured Evergreen bootstrapper path and that a missing runtime or unavailable network produces a clear, recoverable message.
4. Repeat with standard per-user permissions and a path containing spaces/non-ASCII characters. Confirm project path confinement and source/annotation saves still work.
5. Verify repair/reinstall and uninstall behavior. Confirm uninstall does not remove user projects or ClassroomStudio recovery drafts without an explicit application-data cleanup action.

## Presentation performance and reliability

1. Use the same reference machine, release build, WebView2 Runtime, power profile, refresh rate, and fixtures as the prior accepted baseline. Count all ClassroomStudio-owned WebView2 processes.
2. Run static slide, representative CSS/JavaScript/video animation, continuous handwriting, idle-between-strokes, and active geometry workflows. Record CPU/GPU utilization, delivered frame rate, frame-time distribution, missed refreshes, and end-to-end stylus latency where equipment permits.
3. Run a 60-minute presentation with slide changes, animation, and annotation. Sample process memory externally, and recheck after returning to a static slide. Report sustained growth and investigate any unexplained increase.
4. Repeat trials and report distributions and run-to-run variability. Compare with the same-device prior baseline; make no absolute resource claims or PowerPoint comparison without measurements.
5. Leave a slide and stationary instruments idle. Confirm no app-owned polling or continuous animation loop runs. Confirm no editor-only modules appear in the presentation entry.

**Milestone 7 acceptance:** recovery preserves unsaved work without silently overwriting changed source; installer and runtime checks pass on clean Windows targets; presentation reliability and the 60-minute soak have no unexplained regressions; and the full benchmark conditions/results are documented. Milestone 7 is not accepted until the user has reviewed and approved the results.
