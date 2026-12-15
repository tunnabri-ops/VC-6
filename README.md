# VC-6

**Talk, it plans — you approve, it acts.**

VC-6 is a small, local-first voice/text desktop agent. You say or type a
command; VC-6 turns it into a short, inspectable action plan with a risk
level on every step; nothing runs until you approve the plan. Arbitrary
shell commands are refused by design, not by blocklist.

Zero dependencies. Node.js 18+. macOS, Linux and Windows.

```bash
node src/cli.js serve          # studio with voice input → http://127.0.0.1:4766
node src/cli.js run "search youtube for lofi beats"
node src/cli.js run "open gmail then remind me in 25 minutes to stretch"
node src/cli.js plan "set volume to 40 then pause music"   # plan only, runs nothing
```

## Why a plan first?

Desktop agents that click and type for you are powerful and unnerving in
equal measure: a misheard word becomes a real action. VC-6 splits the
job in two. Planning is free and instant; execution needs your approval
whenever a step is more than opening a web page. You always see exactly
what will run — including the actual OS command, as an argv array — before
it runs.

## What it understands

| Say | What happens | Risk |
|---|---|---|
| `search youtube for lofi beats` | Opens the search results | low |
| `google node test runner` | Google search | low |
| `open github` / `open example.com/docs` | Opens the site | low |
| `copy standup moved to 10am to clipboard` | Copies the text | low |
| `note: buy milk` | Appends to `~/.vc6/notes.md` | low |
| `remind me in 25 minutes to stretch` | Timer with a spoken/bell alert | low |
| `say meeting at five` | Text-to-speech | low |
| `open calculator` | Launches a known app | medium |
| `open ~/Documents` | Opens the folder | medium |
| `take a screenshot` | Saves a PNG to your home folder | medium |
| `set volume to 40`, `mute`, `pause music`, `next track` | System controls | medium |
| `lock my computer` | Locks the screen | medium |
| `close spotify` | Quits a known app | high |
| `restart`, `shutdown`, `sleep` | Power action (extra opt-in) | high |

Chain steps with `then`, `;` or `তারপর`:

```
open gmail then set a timer for 10 minutes; note: check the deploy
```

Bangla works too:

```
ইউটিউবে রবীন্দ্রসংগীত খুঁজো
গুগলে আবহাওয়া খুঁজো তারপর নোট করো ছাতা নিতে হবে
টাইমার ৫ মিনিট
```

## Safety model

- **No shell, ever.** Execution is `spawn(cmd, args)` with argv arrays.
  Text you dictate can end up on a clipboard or in a note, but it can
  never become part of a shell command line.
- **Shell-style requests are refused.** `run command rm -rf /` produces a
  blocked plan, not an execution. The same goes for steps proposed by the
  optional model planner or sent to the API — everything passes one
  validator with a fixed list of step types.
- **Risk gates.** Low-risk steps (web, notes, timers) run directly.
  Medium and high steps need an explicit confirmation: a checkbox in the
  studio, `--yes` or an interactive prompt in the CLI, `confirmed: true`
  over MCP. Power actions additionally need `--allow-power` and are
  refused entirely from the web studio and MCP.
- **Known apps only.** VC-6 launches and closes apps from an allowlist
  (calculator, terminal, VS Code, Chrome, Spotify, …). Extend it with a
  `vc6.config.json` next to where you run it, or `~/.vc6/config.json`:

  ```json
  {
    "apps": {
      "obsidian": {
        "darwin": ["open", "-a", "Obsidian"],
        "linux": ["obsidian"],
        "win32": ["cmd.exe", "/c", "start", "obsidian:"]
      }
    }
  }
  ```
- **Localhost only.** The studio server binds to `127.0.0.1`. It can open
  apps and change your volume, so it never listens on the network.
- **URLs are checked.** Only `http:`/`https:` pages open;
  `javascript:`, `data:` and `file:` URLs are rejected.

## Routines

Save a multi-step command under a name and replay it:

```bash
node src/cli.js routine save morning "open gmail then open github then note: standup notes"
node src/cli.js routine run morning
node src/cli.js routine list
node src/cli.js history
```

Routines, history and notes live in `~/.vc6/` (override with `VC6_HOME`).

## Optional model planner

The built-in parser is deterministic and offline. If you run a local
model (Ollama, LM Studio, llama.cpp server, …) or any OpenAI-compatible
endpoint, it can propose steps for phrasings the parser does not know:

```bash
VC6_API_KEY=... node src/cli.js model-plan "put on something relaxing" \
  --endpoint http://localhost:11434/v1 --model llama3.1
```

The model's output is validated by exactly the same rules as everything
else: unknown step types, shell commands and unknown apps are dropped to
blocked steps, and the plan still needs your approval to run. No key is
needed for a local endpoint; keys are read from the environment only.

## MCP server

For AI agents, VC-6 speaks MCP over stdio:

```bash
node src/cli.js mcp
```

Tools: `plan_command`, `execute_command` (dry-run by default; medium/high
steps need `confirmed: true`; power refused), `list_routines`,
`run_routine`, `history`, `capabilities`. See [SKILL.md](SKILL.md).

## Honest limits

- **No screen vision.** VC-6 does not see your screen and does not click
  or type into other apps. "Type this" becomes "copy this to the
  clipboard" — you paste. This is deliberate: it is what makes the plan
  fully inspectable.
- **Voice recognition is the browser's.** The studio uses the Web Speech
  API (Chrome/Edge). The transcript lands in the text box first and is
  planned, never executed directly. Other browsers get the same studio
  with typing.
- **Platform helpers vary.** Clipboard on Linux wants `xclip` or
  `wl-copy`; media keys want `playerctl`; speech wants `spd-say` or
  `espeak`; screenshots want `gnome-screenshot` or `scrot`. On Windows,
  volume, media keys and screenshots have no built-in helper and report
  as unsupported instead of pretending. `node src/cli.js capabilities`
  tells you what your machine can actually do.
- **The parser knows a fixed vocabulary** (plus Bangla forms for search,
  notes and timers). Anything else is "not understood" with suggestions —
  or hand it to the optional model planner.

## Development

```bash
node --test        # 24 tests, no dependencies to install
node src/cli.js demo
```

## License

MIT — see [LICENSE](LICENSE).

Inspired by [walidboulanouar/freefall](https://github.com/walidboulanouar/freefall)
and the wave of voice desktop agents; VC-6 is an independent, original
implementation with a plan-and-approve safety model.
