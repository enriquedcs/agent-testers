# agent-testers

AI testers that use your mobile app like real people, on an **iOS Simulator and an
Android emulator at the same time**, and leave behind a **Maestro flow** for every
path they took, so it replays on both platforms with no model.

> Status: phase 1 (MVP). The mobile CLI is in [packages/mobile](packages/mobile); a web tester
> with Playwright is in progress in packages/web. See [docs/design.md](docs/design.md) for the plan.

## The idea

Each tester is a persona (device, language, text size, dark mode, contrast) played by a
Claude Code agent. The agent never taps raw coordinates: it acts through a small CLI on top
of [Maestro](https://maestro.dev). Before each action the CLI picks a Maestro selector for
the element the agent chose and checks on the live screen that it finds exactly that
element. The step it runs is the step it records. When the agent is done, its path is
already a Maestro flow.

What we add over existing agent testers:

- **Maestro during exploration, not only at the end**: replay on iOS and Android from day one.
- **Local first**: runs on your Mac (one iOS Simulator + one Android emulator), CI optional.
- **iOS x Android matrix**: one persona and one goal on both platforms, findings split into
  "iOS only", "Android only" and "both".
- **Findings confirmed by replay**: a finding counts as confirmed only when the replayed flow
  shows it again.
- **Human review in [ProofShot](https://github.com/enriquedcs/proofshot)**: annotate, confirm or
  dismiss each finding and export it as an issue with the flow that reproduces it.

## Requirements

- macOS with Xcode (iOS Simulator) and Android SDK (emulator)
- Java 17+ and the Maestro CLI
- Node.js 22.18+ (runs the TypeScript directly, no build)
- Claude Code

## Quick start (mobile)

```bash
npm install
node packages/mobile/scripts/smoke.ts        # no model: explore Settings, save, replay 3x
```

Then, in Claude Code in this folder: *"Explore com.apple.Preferences as persona ana-first-time
on iOS"*. The [explore-mobile](.claude/skills/explore-mobile/SKILL.md) skill drives the CLI.
Details: [packages/mobile/README.md](packages/mobile/README.md). Personas: [personas/](personas/).

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE) for credits.
