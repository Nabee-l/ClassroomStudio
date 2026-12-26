# Architecture

## System Shape

Use Tauri 2, Rust, React, TypeScript, and Vite. WebView2 renders presentation HTML; the app does not implement a replacement slide renderer. Keep these subsystems separate: desktop shell, importer, renderer, slide detection/navigation, visual editor, source editor, presentation engine, annotations, geometry tools, and project persistence.

```text
src/
  entries/                 # editor and minimal presenter entry points
  app/                     # shell, routing, shared state
  features/
    library/ slides/ visual-editor/ source-editor/
    presentation/ annotations/ geometry/
  shared/                  # types, messaging, utilities
src-tauri/
  src/commands/             # narrow, validated desktop commands
  src/importer/             # project discovery and slide detection
  src/preview/               # scoped loopback serving and lifecycle
  src/project/               # metadata, source persistence, recovery
  capabilities/              # least privilege per trusted WebView
docs/
tests/fixtures/              # representative imported decks
```

## Presentation Resource Efficiency

### Layout choice and trade-offs

Benchmark two candidates before fixing the host layout:

| Candidate | Benefits | Costs and limits |
|---|---|---|
| One Tauri WebView with minimal trusted presenter and separate-origin sandboxed deck iframe | Avoids a second top-level WebView control; clean presentation entry point avoids editor modules. The iframe can be isolated from the shell by origin and sandbox. | Site isolation may create a separate renderer for the iframe anyway. Cross-origin editing and messaging need a narrow bridge. Some decks may require sandbox permissions or top-level behavior that must be tested. |
| Two independent WebViews for shell/editor and deck | Stronger WebView-level separation and direct control of the rendered deck. | An additional WebView control can add renderer and lifecycle overhead. Presentation must close/dispose editing UI and unused WebView rather than leave it resident. |

WebView count alone does not predict process or memory count: WebView2 has a browser process group with one or more renderer processes; site isolation can create a renderer for a cross-origin frame. Reusing an environment can share the browser process group but does not guarantee one renderer. Measure aggregate application and WebView2 processes on the same device. See [WebView2 process model](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/process-model) and [performance guidance](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/performance).

The preferred candidate is one Tauri WebView with separate editor and presenter entry points. Entering presentation navigates to a small presenter entry point to reset the editor JavaScript context; the entry point contains only toolbar, deck frame, annotation surface, and required state. Monaco is loaded on demand from the editor entry point and disposed on editor exit. If the iframe fails required compatibility or security checks, use two WebViews and close/dispose the editing WebView before presentation. Do not declare the preferred layout lighter without benchmark evidence.

### Imported content security boundary

- Serve opened files from a per-session loopback origin distinct from the Tauri app origin. Canonicalize resolved paths and restrict reads to the selected project root; support MIME types and range requests needed for normal assets and video.
- Load the deck in a restrictive iframe sandbox. Add permissions only for validated needs (such as scripts, workers, or fullscreen). Do not combine `allow-scripts` and `allow-same-origin` when the frame shares the parent origin. The project frame has its own origin, separate from the app shell, so normal same-project asset resolution can be tested without same-origin access to the shell.
- Do not grant the imported frame Tauri IPC, app filesystem commands, or native host objects. Validate `postMessage` origin and schema; messages may report narrow presentation state but must never be treated as arbitrary privileged file operations.
- Tauri capabilities are scoped to the `main` workspace window. Registered app commands also check the caller's WebviewWindow label and reject every window except `main`; command registration alone is not an authorization boundary.
- The two-WebView fallback has no iframe sandbox. Its deck WebView must remain on the loopback preview origin, receive no Tauri capability, and be unable to pass the workspace-window command guard. Treat this as distinct and weaker isolation than the sandboxed iframe, and verify both paths separately.
- Remote resources are allowed by default per product decision. Imported scripts can make network requests and can read files intentionally served from the opened project origin. The design isolates them from app privileges; it is not a promise that arbitrary imported JavaScript is harmless or network-contained.
- Tauri capabilities are associated with windows/webviews, so document and audit the exact capability assignment and iframe behavior for Windows. See [Tauri capabilities](https://v2.tauri.app/security/capabilities/) and [iframe sandbox guidance](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe).

Use the [Milestone 1 manual test guide](MILESTONE_1_MANUAL_TEST_GUIDE.md) to verify fixture import, local assets, navigation, fullscreen, and each isolation boundary.

## Import, Slides, and Persistence

- A file import opens its parent project context; a folder import discovers HTML files and referenced assets without copying or rewriting them.
- Detect known structures (including Reveal.js section conventions and common slide markers). For folders, prefer an obvious entry file; when ambiguous, present a file map. Allow a manual configuration for slide boundaries and ordering.
- Keep app metadata under `.classroom/`, separate from deck source. `.classroom/presentation.json` stores relative entry/slide mapping and app configuration, including the manual slide selector. `.classroom/annotations/<stable-slide-id>.json` stores versioned annotations by slide. Paths in metadata remain project-relative. The preview server must not serve `.classroom/` to imported scripts.
- Keep an explicit source mapping for selectable visual elements. Apply supported edits through HTML/CSS-aware source transformations; avoid serializing the entire live DOM back to source because that can damage formatting, scripts, and unsupported content. If a mapping is ambiguous, keep the operation in source editing.
- Annotation documents are independent of HTML/CSS. Save them only after edits and recover interrupted changes through project persistence/autosave work in the final milestone.

## Visual Editor and Canvas Bridge

The visual editor belongs only to the trusted editing entry point. Reuse its existing preview iframe and the separate-origin loopback deck; do not create another WebView for canvas editing. The presenter entry point must not load selection overlays, edit controls, source maps, visual-edit helpers, or Monaco.

- Extend the existing preview bridge with an editor-only helper, loaded only while the editing canvas is active. Keep it out of presenter documents. The helper may observe pointer/keyboard input, identify a candidate element, draw a selection outline in an isolated overlay, and apply temporary preview changes. Dispose listeners, observers, overlays, and pending paint work when selection mode ends or the preview changes.
- Preserve an explicit selection mode. In that mode, pointer input selects the deepest supported element; a parent breadcrumb or equivalent allows moving up a nested element chain, and Escape/canvas background clears selection. Normal deck interaction remains available when selection mode is off. Do not wrap or restructure selected deck nodes merely to draw editor controls.
- Use an eight-handle bounding box: four corners and four side centres. Dragging the box interior moves; corner drags preserve aspect ratio by default; side handles adjust only their axis. Alignment guides are deferred until basic movement, resize, and persistence are accepted.
- For preview-only text edits, double-click to request a simple-text edit. Render the text field in the trusted workspace, then send bounded plain text through the existing origin/source-validated bridge. In the deck, update only the existing single text node; never apply `contenteditable`, HTML parsing, or DOM serialization. Apply style changes through a small property/value allowlist, snapshot original inline declarations for preview undo/redo, and keep all changes in memory until the source persistence phase. Rich nested text, links, controls, pseudo-elements, and ambiguous/dynamic content remain unsupported for direct text editing.
- Reuse the existing `postMessage` boundary. The trusted parent checks the exact current preview origin and `event.source === iframe.contentWindow`, validates a small versioned message schema and numeric bounds, and binds messages to the active slide/session. Treat every field as untrusted: imported JavaScript runs in the same deck origin and can forge or alter messages. A session token is correlation data, not authentication.
- The deck helper never receives Tauri APIs, filesystem commands, or project paths. It can report candidate element metadata and preview geometry only. The trusted shell derives the active HTML file and project-relative paths from its own project state. Only explicit user actions in the trusted shell may call a native command; the native side rechecks the workspace window, project-root boundary, HTML-file scope, exact expected source snapshot, UTF-8 patch boundaries, and expected patch spans. The trusted source mapper enforces the visual property/value allowlist before constructing those spans.
- Never insert untrusted message text as app HTML or CSS. Render labels as text; validate edit properties and values against the supported schema. A malformed, stale, forged, or out-of-range message is ignored and cannot save a file.
- Use stable source anchors and source-span-aware HTML/CSS edits. Prefer an existing unique `id`; otherwise require a unique structural anchor plus a source fingerprint. If the live node was created by script, is inside inaccessible cross-origin content, has no unique source mapping, or cannot be mapped to one unambiguous local style declaration/source tag, allow inspection/temporary preview where safe but disable persistence and direct the user to source editing.
- Preserve unrelated markup, comments, whitespace, scripts, and relative URLs. Patch only the targeted text/attribute/declaration. Do not serialize `outerHTML` or a normalized DOM over the source file. Detect external source changes before writing; never overwrite a stale source snapshot silently. Keep before/after patch data for undo/redo and use the existing project-root and atomic-save protections.
- Bind pending visual changes and source-mapped undo history to the project and stable slide/source identity. Before navigating away from unsaved visual edits, prompt to save, discard, or stay; never drop them silently.
- For visual persistence, the helper reports a bounded locator chain and source fingerprint. The trusted workspace maps that locator into the original HTML without executing it, then creates minimal UTF-8 source-span patches for a single text node and supported inline style declarations. A narrowly targeted inline `style` attribute may be inserted only when the element mapping is unique and the source fingerprint matches; no generated IDs, broad override rules, or whole-document serialization are used. Ambiguous paths, duplicate IDs/declarations, dynamic text mismatches, unsupported CSS values, and parser uncertainty block the entire save. External stylesheet declaration editing remains a source-editor fallback in this phase.
- The native visual-save command is available only to the trusted workspace window. It re-resolves the project-confined HTML path, checks the exact source snapshot and every expected byte span, rejects overlaps/out-of-range UTF-8 offsets, then writes the patched file atomically. The imported frame receives no Tauri command. After a successful save, the live iframe history remains available; its source baseline advances so subsequent undo/redo can create new source changes.
- Start with a bounded support set: ordinary HTML elements, simple text nodes, images, inline SVG/basic CSS shapes, and local HTML/CSS source mappings. Treat Shadow DOM, cross-origin nested frames, canvas-rendered content, rich nested text, ambiguous CSS cascade, layout-sensitive flex/grid elements, pseudo-elements, and animated/transformed targets as unsupported until a dedicated compatibility test proves a safe edit path. A live DOM alone cannot reliably reveal whether a simple node was created by script; the preview-only editor must not treat editability as proof of source provenance, and the persistence phase must require an unambiguous source mapping before writing.
- Do not run an idle animation loop. Update selection geometry from input, scroll, resize, and relevant resize/mutation events; schedule a paint only when geometry changes. During a drag, process pointer events and paint only the changed overlay/preview property. Stop work when the canvas is inactive and before presentation starts.

Phase 3.4 implements a bounded source mapper for uniquely located HTML elements, simple direct text nodes, and supported inline style properties. It applies minimal UTF-8 source-span patches and leaves external stylesheet declarations to the source editor. This is a deliberately narrow first save surface; broaden it only after compatibility tests prove that additional HTML/CSS forms can be mapped without rewriting unrelated source. The ordinary HTML preview remains the renderer; editing helpers operate on the live frame and the trusted source files, not on a replacement slide renderer.

## Editing and Presentation Data Flow

- The editing entry point owns navigation, thumbnail creation, visual selection, source editor, inspectors, and project controls. Load Monaco only on opening the source editor. Generate/cache thumbnails on demand rather than continuously rendering inactive slides.
- The presenter entry point receives the project URL, active slide, and presentation preferences through trusted state. Keep React state to low-frequency controls such as slide changes and toolbar state; never place each stylus sample in React state.
- Separate-slide projects load only the active document and release the previous frame on navigation. Multi-slide HTML documents retain one document; hide inactive slides, pause app-managed animations/media, and dispose app-owned resources. Arbitrary third-party timers cannot reliably be stopped without changing deck behavior; test common frameworks and record exceptions.
- Static slides do not start requestAnimationFrame loops or polling. For annotation, collect coalesced pointer events, draw incremental segments, schedule a frame only when there is queued paint work, and persist after a stroke. Use one Canvas 2D mark layer for freehand and simple line/shape/text annotations so erasing and undo share one ordered surface; keep geometry instruments in SVG. Avoid full surface redraws for each sample.
- Honor page visibility and presentation state to pause app-managed animation, media, and geometry work when hidden. Use event-driven listeners with explicit cleanup on slide change and mode exit.

## Geometry Instruments and Precision Tools

- Integrate geometry tools into the trusted `AnnotationLayer`. Render physical instruments, grid, snapping feedback, alignment guides, and temporary measurement previews in an SVG overlay; keep freehand strokes and committed annotations on the existing annotation surface. Reuse slide-relative pointer conversion and viewport metrics for scroll, zoom, resize, and fullscreen behavior.
- Keep temporary instrument state (placement, rotation, dimensions, protractor form/angle, compass center/radius, and in-progress measurements) separate from persisted marks. An instrument is never persisted merely by placing or moving it. Only an explicit commit creates a geometry annotation.
- Use one fixed classroom teaching scale across slides and sessions: 40 slide CSS coordinate units per displayed cm, with 4 coordinate units per mm. Show familiar `cm`, `mm`, and mathematically computed degree labels without a visible “virtual” prefix. This is not physical display calibration. Zoom changes only rendered size, never saved geometry or measurement values. If configurable later, version the selected scale so existing measurements retain their meaning.
- Give each instrument distinct control zones: body moves, a dedicated handle rotates, endpoint/corner controls resize, dedicated knobs adjust radius/angle, and edges/tips/rings draw. Compensate handles to at least 44 screen pixels and resolve overlapping touch targets by geometry.
- Represent committed geometry as a bounded, typed extension of the existing per-slide annotation document, including sectors and explicit measurement units. Preserve loading of existing documents, validate geometry and measurement fields in both trusted frontend parsing and native save validation, and route commits through existing per-slide storage and undo/redo. Never let imported deck messages issue geometry commands or write annotation files.
- Update SVG only in response to pointer input or relevant viewport/settings changes. Do not keep requestAnimationFrame loops running for stationary instruments or a hidden presentation. Use pointer capture and clean up on pointer cancellation, slide change, mode exit, and application teardown.
- Keep geometry in slide-relative coordinates. Convert lengths to the fixed virtual teaching scale only for measurement labels; app zoom must not change the value. Grid spacing uses the same slide coordinate system and the trusted overlay never modifies imported slide DOM or source files.
- Draw grid lines from slide-coordinate multiples and clip them to the visible slide rectangle. Grid spacing options are 0.5, 1, 2, 3, or 5 cm. Snapping is optional and event-driven: a nearby geometry point within 12 screen pixels wins first; otherwise a 15-degree angle snap wins when enabled; otherwise grid snapping applies when enabled. Geometry candidates include line endpoints and midpoints, rectangle/ellipse corners and centers, arc/angle/sector defining points, and intersections of finite line segments. Keep alignment guides transient in the trusted overlay.
- Committed dimensions store normalized slide endpoints plus a validated cm measurement and render extension lines, arrows, and a label. Construction guides are committed dashed line marks; arcs and angle/sector annotations reuse the existing typed geometry schema. Preview geometry remains temporary until pointer release commits it.

## Technology and Runtime Notes

- Vite provides separate editor and presenter bundles, with presenter kept free of Monaco and editing-only dependencies.
- WebView2 Evergreen is the default runtime distribution assumption; installation and missing-runtime behavior must be verified for target Windows devices. Tauri uses the system WebView2 runtime on Windows. See [Tauri prerequisites](https://tauri.app/start/prerequisites/) and [WebView2 distribution](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution).

## Reliability, Recovery, and Windows Distribution

- Source-editor autosave writes only a recovery draft to the application data folder after a short idle debounce. It does not modify the project source file. The record is bounded, atomically replaced, keyed by canonical project root and relative source path, and stores the original source snapshot with the draft so recovery can detect conflicts.
- On reopening a project, enumerate recovery drafts for that project and offer each for review. Never silently restore over a source file. The user must explicitly open the draft; original-file saves compare against the stored baseline and reject external changes. Clear the recovery record after a successful source save or explicit dismissal. A corrupt or unreadable draft must report its error and remain available for inspection; do not silently delete it.
- Recovery commands are registered only on the trusted workspace window and accept only validated project-relative HTML/CSS/JavaScript paths. The deck iframe receives no recovery API or filesystem access. Recovery payloads remain in application data, separate from the imported project and annotation storage.
- Keep explicit Save for the original source. Compare the disk contents with the source snapshot before an editor save, then use the existing atomic write. This prevents a stale Monaco buffer from overwriting changes made outside ClassroomStudio.
- Package the NSIS installer with Tauri's Evergreen WebView2 bootstrapper mode. The bootstrapper runs visibly when needed so missing-runtime/network errors are actionable; avoid bundling a fixed runtime unless a target deployment requires offline version pinning. Verify the actual installer behavior on clean Windows images because Tauri/WebView2 do not guarantee low resource use or runtime availability.
- Keep recovery writes debounced and serialized. Do not poll for unsaved state; cancel pending timers on save, source switch, project change, and component teardown. Measure editing and presentation again after distribution changes, and run the 60-minute presentation soak with the final release build.
- Rust owns scoped filesystem operations, the loopback preview server, and native fullscreen integration. Expose narrow commands with explicit validation and file scopes.
- Preserve presentation aspect ratio and letterbox when needed. Use detected metadata/source dimensions; use 16:9 only when no ratio can be determined.

## Performance Measurement

Compare candidate layouts and each release build on the same Windows machine, display refresh rate, power profile, WebView2 runtime, and fixed fixtures. Count the complete app process tree, not only the Tauri parent. Use Windows performance counters/ETW or WPA for CPU and memory, GPU engine counters for GPU, and PresentMon or equivalent for frame pacing; validate diagnostic overhead. Measure stylus end-to-end latency with high-speed video or equivalent, and separately record event-to-paint timing.

The required suite records idle and presentation memory (private bytes and working set), static CPU, animation CPU/GPU, continuous handwriting CPU/GPU, delivered frame rate and missed refresh intervals, stylus-to-screen latency distribution, and memory growth in a 60-minute soak. Report paired-run distributions and variability. Do not set absolute caps or infer PowerPoint comparisons without measurements.

Presentation is accepted only when memory and static CPU are lower than comparable editing mode beyond observed variability; animation and handwriting frame/latency results do not regress beyond measurement variability against the prior accepted build on the same device; and unexplained sustained soak-test growth has been investigated. Each presentation-related milestone records its applicable subset and conditions.
