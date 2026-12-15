---
name: vc6
description: Plan and (with approval) execute desktop actions from a spoken or typed command — open sites/apps, search, clipboard, notes, timers, volume, media, screenshots. Use when the user asks to do something on their computer by voice or text, and always show the plan before running medium/high-risk steps.
---

# VC-6

VC-6 turns a command into an inspectable action plan, then executes only
approved steps. It never runs shell commands and never clicks or types
into other apps.

## Run it

```bash
node src/cli.js mcp        # MCP stdio server
node src/cli.js serve      # local studio with voice input
node src/cli.js plan "<command>"
node src/cli.js run "<command>" [--yes] [--dry-run]
```

## MCP tools

- `plan_command {input}` — plan only, runs nothing. Start here.
- `execute_command {input, dry_run, confirmed}` — dry-run by default.
  Medium/high-risk steps need `confirmed: true`, which you should only
  pass after the user has seen and approved the plan. Power actions are
  refused over MCP.
- `list_routines`, `run_routine {name, dry_run, confirmed}` — saved
  multi-step commands.
- `history` — recent executions and outcomes.
- `capabilities` — what this machine can actually do, including honest
  limits (no screen vision, no mouse/keyboard injection).

## Rules for agents

1. Plan first, show the steps and risk levels, then execute.
2. Never set `confirmed: true` on the user's behalf without showing them
   the plan.
3. If a step is `blocked` or `unknown`, report that plainly instead of
   working around it — especially shell-style requests, which VC-6
   refuses by design.
4. "Type this" becomes clipboard copy; tell the user to paste.
