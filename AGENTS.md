# Project Instructions

## Product and Architecture

This is a Windows classroom presentation application for opening, editing, and presenting HTML-based slide decks. Version 1 supports HTML projects and referenced local assets; React project import is future scope.

- Render original HTML in WebView2. Do not build a PowerPoint-style content renderer.
- Keep editing and presentation entry points separate. The presentation entry point must not load Monaco, inspectors, thumbnails, or editing panels.
- Treat imported HTML and JavaScript as untrusted content. Keep it on a separate origin, sandbox it, and do not expose Tauri commands or filesystem APIs to it. Resource paths must remain confined to the selected project root.
- Preserve original files and relative asset paths. Persist supported visual edits to project source; persist annotations separately by slide.
- Treat low resource use during presentation as a release requirement. Benchmark one WebView plus a sandboxed iframe against two WebViews before committing to a layout.
- Keep presentation and annotation rendering event-driven. Avoid idle loops, polling, unnecessary React renders, full-canvas redraws, and inactive slide work.

## Working Rules

- Read only files relevant to the current task; do not repeatedly inspect unchanged files.
- Do not regenerate existing documentation unnecessarily or repeat approved architecture discussions.
- Reuse existing code and dependencies; avoid unnecessary package installations.
- Implement only the requested milestone. Avoid unrelated refactoring.
- Run targeted tests first and broader tests when warranted. Do not add tests unrelated to the task.
- Keep progress updates and final reports concise; do not reproduce entire source files in reports.
- Investigate specific blockers instead of restarting work.
- Maintain a concise record of completed and remaining work.
- Prioritise correctness, security, maintainability, and measured resource use without unnecessary token consumption or rework.

See `docs/ARCHITECTURE.md` for boundaries and decisions, `docs/PRODUCT_SPEC.md` for behavior, and `docs/IMPLEMENTATION_PLAN.md` for milestone acceptance criteria.
