# agent-testers

- Design and phases: docs/design.md. Current phase: 1 (MVP). Mobile CLI in packages/mobile,
  web tester in packages/web, shared persona loader and report writer in packages/core.
  Personas in personas/<id>.json (shared by mobile and web).
- Tests: `npm test` runs each package's own test script (node:test; mobile uses a fake
  `maestro mcp`, no device needed; web needs `npx playwright install chromium` once).
  Types: `npm run typecheck`. TypeScript must stay erasable (no enums, namespaces, parameter
  properties) so Node runs it directly.
- Planned stack: TypeScript on Node 22+, no build step for scripts (`node file.ts`), Maestro
  as the device driver through `maestro mcp`.
- Code copied or adapted from pierridotite/mobile-agent-testers or web-agent-testers (MIT)
  keeps their copyright line and license text in the file header; list it in NOTICE.
- Never commit typed secrets: values typed by agents go to `*.params.json` (git-ignored).
