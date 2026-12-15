# Changelog

## 1.0.0 — 2026-12-15

- Deterministic offline command parser (English + Bangla forms) producing
  inspectable action plans with per-step risk levels.
- Safe executor: argv-only spawn, no shell, confirmation gates for
  medium/high steps, extra opt-in for power actions, shell-style requests
  refused by design.
- Local web studio (127.0.0.1) with browser voice input, plan preview,
  approve/dry-run, routines and history.
- CLI: plan, run, serve, routine save/list/run/delete, history,
  capabilities, model-plan, mcp, demo.
- Optional OpenAI-compatible model planner; output passes the same
  validator as every other step source.
- MCP stdio server with dry-run-by-default execution tools.
- 24 automated tests.
