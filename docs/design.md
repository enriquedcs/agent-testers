# Design

## Goal

Persona-driven AI exploration of mobile apps on iOS and Android, where every explored path
becomes a deterministic Maestro flow that replays on both platforms with no model.

## Architecture

```
Claude Code skill (orchestrator)
  starts one sub-agent per persona x platform
     |
     v
agent-testers CLI:  look | tap N | type N "text" | swipe dir | back | launch | check | bug | save
     |  picks a selector, verifies it on the live hierarchy, runs it, records the exact YAML step
     v
Maestro (one persistent session per device, over `maestro mcp`)
     |
     v
iOS Simulator  /  Android emulator (or Android device)
     |
     v
runs/<run>/<persona>-<platform>/: report.md, NNN.png, clips, flow.yaml, trace.json
     |
     v
replay with `maestro test` (no model), on the same and on the other platform
     |
     v
ProofShot: human review of findings
```

### CLI commands (phase 1)

| Command | What it does | Recorded step |
|---|---|---|
| `look` | screenshot + numbered list of visible elements (kind, text, id) from `inspect_screen` | none |
| `tap N` | taps element N through the best verified selector | `tapOn` |
| `type N "text"` | taps field N, types text stored as `${TEXT_k}` | `tapOn` + `inputText` |
| `swipe up/down/left/right` | swipes the screen | `swipe` / `scroll` |
| `back`, `launch`, `relaunch` | navigation | `back` (Android), `launchApp` |
| `check visible "x"` | assertion that must hold | `assertVisible` |
| `bug visible "x"` | known-bug assertion, reported as fixed when it stops holding | conditional `runFlow` |
| `save name` | writes the flow and trace for this path | - |

### Selector choice (in order)

1. Stable id (`id:`) when unique and not covering most of the screen
2. Full visible text (`text:`) when unique
3. Text + `index:` when several share it
4. Relative selector (`below:` / `rightOf:` an element with a unique text)
5. Point in percent (`point: "50%,80%"`), flagged in the report as an accessibility finding

A selector is used only when it resolves, on the hierarchy just read, to exactly the element
the agent chose.

### Personas

A persona sets device, locale, text size, dark mode, contrast and network. Applied with
`xcrun simctl` on iOS and `adb` on Android before the app starts.

## Phases

0. **Spike**: Claude Code + `maestro mcp` on the Mac, one iOS Simulator and one Android
   emulator. Measure latency per action and check that recorded YAML replays on both.
1. **MVP**: the CLI with selector verification, one persona per platform, report + flow.
2. **Differentiators**: persona matrix in parallel, iOS x Android report, confirmation by
   replay, video per finding, cross-platform replay.
3. **Integration**: GitHub Actions workflow, ProofShot import, web testers with Playwright.

## Known limits

- Maestro does not support physical iOS devices (simulators only).
- Apps without accessibility labels fall back to point selectors, which break on other
  screen sizes.
- iOS and Android ids differ: prefer visible text, or branch with `runFlow: when: platform`.
