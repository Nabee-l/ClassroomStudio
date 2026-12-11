# Windows HTML Classroom Presentation Application

A Windows desktop application for opening, editing, and presenting HTML classroom presentations, with teacher annotation and geometry tools. It renders the deck as web content so its HTML, CSS, JavaScript, animation, and interaction remain intact.

## Product Overview

Version 1 supports standalone HTML files and folders of HTML slides, referenced CSS/JavaScript, images and SVG, local fonts, video, and other local assets. It is designed around an editing workspace and a low-overhead presentation mode. It does not import React projects in version 1.

See [Product Specification](docs/PRODUCT_SPEC.md), [Architecture](docs/ARCHITECTURE.md), and [Implementation Plan](docs/IMPLEMENTATION_PLAN.md) for detailed requirements and decisions.

## Planned Technology

- Tauri 2 and Rust for the Windows desktop shell and bounded filesystem operations.
- React, TypeScript, and Vite for application UI and separate editing/presentation entry points.
- Microsoft WebView2 for rendering the actual presentation.
- Monaco, loaded only when the source editor is opened, for HTML/CSS/JavaScript editing.
- Canvas 2D for freehand annotations and SVG for geometry tools.

The preferred presentation layout is one minimal trusted Tauri WebView containing a separate-origin sandboxed deck iframe. This remains subject to compatibility, security, and comparative resource benchmarks against a two-WebView layout.

## Development Prerequisites

- Windows 10 or later.
- Node.js and npm.
- Rust stable with Cargo.
- Microsoft C++ Build Tools with the Desktop development with C++ workload.
- Microsoft Edge WebView2 Runtime.

The relocated workspace has Node.js `v26.14.0`, npm `11.21.3`, Rust/Cargo `1.100.1`, Visual Studio Build Tools, and WebView2 Runtime `158.0.4370.61`. Tauri's current [Windows prerequisites](https://tauri.app/start/prerequisites/) are the source of truth.

## Development Commands

```powershell
npm install
npm run build
npm run tauri dev
```

The frontend can be built with Node.js alone. Native Tauri execution also requires Rust/Cargo and the Microsoft C++ Build Tools. Sample decks for manual preview checks are under `tests/fixtures/`; see the [Milestone 1 manual test guide](docs/MILESTONE_1_MANUAL_TEST_GUIDE.md) for exact import steps and security checks. For a release-build process-tree memory/CPU capture, run `./scripts/capture-process-metrics.ps1 -RootProcessId <app-pid> -DurationSeconds 60`; use ETW/WPA or equivalent separately for GPU and frame pacing.

## Project Status

Milestones 1, 2, and 3.1 have been manually verified and accepted by the user. Milestone 3.2 direct manipulation is implemented and awaiting manual verification; see [Milestone 3.2 manual test guide](docs/MILESTONE_3_2_MANUAL_TEST_GUIDE.md). Comparative resource benchmarks remain pending, and the one-WebView layout has not been selected as the measured winner.
