# agent-testers-mobile

The CLI an agent uses to explore an iOS or Android app as a persona. It talks to the device
through one persistent `maestro mcp` process per session, and every action it takes is written
as a Maestro step, so each saved path replays with plain `maestro test`.

```
agent-testers-mobile start --persona <id> --platform ios|android --app <appId> [--device <id>] [--run <name>]
agent-testers-mobile look | tap N | type N "text" | swipe up|down|left|right | back | launch
agent-testers-mobile check visible|hidden "text"
agent-testers-mobile bug "description"  |  bug visible|hidden "text" "description"
agent-testers-mobile save <name> | stop | sessions
agent-testers-mobile replay <flow.yaml> [--device <id>]
```

Run it as `node packages/mobile/src/cli.ts ...` or `packages/mobile/bin/agent-testers-mobile ...`
(Node 22.18+ runs the TypeScript directly). The [explore-mobile skill](../../.claude/skills/explore-mobile/SKILL.md)
tells Claude Code how to use it.

## How a command works

`start` launches a background process for the session (`runs/.sessions/<persona>-<platform>.json`
points to its socket). It finds or boots the simulator/emulator named by the persona, applies the
persona, starts `maestro mcp`, launches the app and waits until the screen settles. The
following commands go to that process, so the Maestro driver stays warm between steps.

`look` reads the hierarchy (`inspect_screen`) and a screenshot, and prints a numbered,
de-duplicated list: an iOS cell and its own label are one element; an Android row is shown
through its texts.

`tap N` / `type N`:

1. Reads the screen again and finds the same element (same text, id and kind). If it moved
   since `look`, it waits until it stops moving. This is the check phase 0 was missing.
2. Picks the selector: unique `id` (not a full-screen container) > unique full `text` >
   `text` + `index` > `text` + `below/above/rightOf/leftOf` a unique text > `point` in percent.
   It is used only if it resolves, on that read and the way Maestro resolves selectors, to
   exactly that element. A `point` is reported as an accessibility finding.
3. Runs the step and appends it to the path. Typed text goes to the flow as `${TEXT_n}`; the
   values go to `<name>.params.json` (git-ignored).

## What a saved flow looks like

Phase 0 showed that the YAML an agent runs does not replay as is. The saved flow differs from
what ran during exploration in three ways:

- After `launchApp`: `waitForAnimationToEnd`, then `extendedWaitUntil: notVisible` (optional)
  for every text that was on screen right after launch and gone once it settled. That is the
  iOS Settings case, where two banners collapsed and the replayed tap on "General" hit
  "Apple Intelligence & Siri".
- Swipes that only brought the next target into view become `scrollUntilVisible` on that
  target. That is the Android case, where a bare `scroll` did not take on replay.
- Other swipes keep an explicit direction and a settle wait. `back` on iOS is the left-edge
  swipe.

```yaml
appId: com.android.settings
name: "default-en android: smoke-version"
---
- launchApp:
    appId: "com.android.settings"
    stopApp: true
- waitForAnimationToEnd:
    timeout: 5000
- scrollUntilVisible:
    element: "About emulated device"
    direction: DOWN
    timeout: 20000
- tapOn: "About emulated device"
- assertVisible: "Android version"
```

## Output

`runs/<run>/<persona>-<platform>/`: `report.md` (findings, saved flows, every step with its
screenshot), `NNN.png`, `trace.json`, `session.log`, and per saved path `<name>.yaml`,
`<name>.trace.json`, `<name>.params.json`. Same layout as the web tester.

## Personas

Applied before the app starts, and listed in the report header with what could not be applied:

| Field | iOS Simulator | Android emulator |
|---|---|---|
| darkMode | `simctl ui appearance` | `cmd uimode night` |
| textScale | `simctl ui content_size` (nearest size) | `settings put system font_scale` |
| increaseContrast | `simctl ui increase_contrast` | high-contrast text |
| locale | `AppleLanguages` / `AppleLocale` defaults | per-app locale (Android 13+) |
| reduceMotion | Accessibility defaults (best effort) | animation scales to 0 |
| network | not applied (uses the Mac's network) | emulator `network speed/delay`, `svc` for offline |

## When Maestro loses the device

Maestro keeps one driver session per device for the life of `maestro mcp` and never drops it, so
an iOS XCTest driver that went stale ("Device became unreachable") stays broken even after a
simulator reboot (phase 0). The CLI runs one `maestro mcp` per session, and on that error checks
the device is still booted, restarts the process and retries the step once. If it fails again it
says so and suggests another simulator.

## Tests

`npm test` from the repo root. The mobile tests run the real CLI and background process
against a fake `maestro mcp` ([test/fake-maestro.ts](test/fake-maestro.ts)) with scripted iOS
and Android Settings screens, including the launch banners and a stale driver. No device needed.

On a Mac with devices, [scripts/smoke.ts](scripts/smoke.ts) runs the phase 0 task with no model
(explore, save, then 3 replays with plain `maestro test` per platform).

## Limits (phase 1)

- One session per platform at a time on iOS: Maestro's iOS driver uses a fixed local port.
  Parallel personas are phase 2.
- Matching is emulated on `inspect_screen`'s compact tree, which drops zero-size nodes. A hidden
  zero-size node with the same text could still change what Maestro taps.
- `bug visible "x"` steps replay as a conditional `runFlow` that takes a screenshot when the bug
  is still there; reporting "fixed" from a replay is phase 2.
