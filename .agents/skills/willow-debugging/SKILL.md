---
name: willow-debugging
description: Use when tracing hard-to-reproduce Willow bugs across the React shell, classic editor, Rust adapters or Electron runtime, including unexpected save, canvas or startup behavior.
---

# Debug a Willow runtime boundary

Use [`systematic-debugging`](../systematic-debugging/SKILL.md) for the investigation method. Use the steps below to find the owning layer in Willow.

1. Record the user action, minimal fixture, expected versus observed state and runtime mode. Identify browser or Electron, Rust or explicit legacy mode, and dev or built renderer. Add OS, theme, language, zoom and tab only when they affect reproduction.
2. Trace from the affected React element or classic event handler to the first observable difference. [`useCiffEditorRuntime.ts`](../../../src/hooks/useCiffEditorRuntime.ts) defines the load order. In Rust mode, inspect the relevant `public/modules/rust-*-adapter.js` and its dispatch target. Compare legacy behavior when it helps localize a migration discrepancy.
3. Check the first affected boundary with the smallest evidence needed. Use model state versus Konva state for interaction bugs, prepared XML versus encoded bytes for saves, and renderer ↔ preload ↔ main ↔ native request/response for desktop bugs. Find named events via [`07-logging.js`](../../../public/modules/07-logging.js) and see [logging guidance](../../../LOGGING.md) when existing events can answer the question. Keep project data and logs local.
4. Test one hypothesis against the smallest stable fixture or input and fix the owning layer. Use [`willow-regression-tests`](../willow-regression-tests/SKILL.md) for a regression check. Route domain details via [AGENTS.md](../../../AGENTS.md).

Report the exact reproduction mode, first failing boundary, evidence for the cause, fix and verification. Mark intermittent or environment-specific behavior when coverage remains uncertain.
