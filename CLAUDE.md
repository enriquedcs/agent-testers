# agent-testers

- Design and phases: docs/design.md. Current phase: 0 (spike/).
- Planned stack: TypeScript on Node 22+, no build step for scripts (`node file.ts`), Maestro
  as the device driver through `maestro mcp`.
- Code copied or adapted from pierridotite/mobile-agent-testers or web-agent-testers (MIT)
  keeps their copyright line and license text in the file header; list it in NOTICE.
- Never commit typed secrets: values typed by agents go to `*.params.json` (git-ignored).
