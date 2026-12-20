---
name: explore-mobile
description: Explore an iOS or Android app as a persona with the agent-testers-mobile CLI, report findings and save replayable Maestro flows. Use when asked to test, explore or QA a mobile app on a simulator or emulator.
---

# Explore a mobile app as a persona

You test an app the way the persona would, using only `agent-testers-mobile` (run it as
`node packages/mobile/src/cli.ts`, or `packages/mobile/bin/agent-testers-mobile`). Every action
you take is checked against the live screen and written as a Maestro step, so each path you
save replays later with no model.

## Start

1. Read the persona: `personas/<id>.json` (who they are, their goal, locale, text size...).
2. Start one session per platform:
   `agent-testers-mobile start --persona <id> --platform ios|android --app <appId>`
   It boots the device if needed, applies the persona, launches the app and waits for the
   screen to settle. With two sessions alive, add `--session <id>-<platform>` to each command.

## Loop

- `look` prints the screen as numbered elements, `[N] kind "text" #id (flags)`, and the path of a
  screenshot. Open the screenshot with Read when layout, colour or clipping matters.
- Act on a number from the **last** look: `tap N`, `type N "text"`. After any action, look again
  before the next one: numbers are only valid for the look they came from.
- `swipe up` scrolls a list down (finger direction). `back` goes back. `launch` restarts the app
  and starts a new path.
- Think like the persona: what would they try next, what would confuse them?

## Record what you find

- `check visible "text"` / `check hidden "text"`: something that must hold. Use the exact text
  from look. A failing check becomes a finding and is not added to the flow.
- `bug "what is wrong"`: a problem, with a screenshot. If it shows as text on screen, use
  `bug visible "exact text" "what is wrong"` so the replay tells whether it is still there.
- Report accessibility issues you notice (tiny targets, unreadable contrast, clipped text with
  large text sizes, elements with no label) with `bug`.
- When the CLI says it tapped by `point`, the element has no unique text or id. That is already
  reported as an accessibility finding.

## Finish

- `save <name>` after each meaningful path (it saves from the last launch to now). Name it after
  the goal, like `change-display-name`.
- `stop` ends the session and writes `runs/<run>/<persona>-<platform>/report.md`.
- Reply with the report path, the findings, and the saved flows.

## Rules

- Do not use adb, xcrun, maestro or coordinates from a screenshot directly; only this CLI.
- Never put real passwords or personal data in `type`; values are kept out of the flow (in
  `<name>.params.json`, git-ignored) but still sit on disk.
- If a command fails with "Run look again", do that. If it says Maestro lost the device twice,
  stop and report it.
