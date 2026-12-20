# @agent-testers/web

Persona testers for websites, on [Playwright](https://playwright.dev). Same idea and command
surface as the mobile testers: an agent explores the site through a small CLI, every action
goes through a locator checked on the live page, and each path it saves is a plain Playwright
test that replays with no model.

## Setup

```bash
cd packages/web
npm install
npx playwright install chromium   # add webkit for iPhone/Safari personas, firefox for Firefox
```

Node 22.18 or later (TypeScript runs directly, no build).

## Try it on the demo site

```bash
node test/serve.ts 4173 &                       # a small site with reflow traps
export AT_PERSONAS=$PWD/test/personas           # or use the repo's personas/ folder
node src/cli.ts start http://127.0.0.1:4173/ --as tester
node src/cli.ts look
node src/cli.ts tap 9 --why "the cheapest bike"
node src/cli.ts check visible "Cargo bike added to your cart"
node src/cli.ts bug visible "Cart (1)" "cart counter stays at 0"
node src/cli.ts save rent-a-bike                # writes trace + test, replays it once
node src/cli.ts replay runs --repeat 5          # no model
node src/cli.ts stop --all
```

In Claude Code, the `explore-web` skill (`.claude/skills/explore-web/`) tells an agent how to
play a persona with these commands.

## Commands

| Command | What it does | In the test |
|---|---|---|
| `start <url> --as <id>` | opens the site in the persona's browser (`personas/<id>.json`, `web` block) | `test.use({ ...devices[...] })` |
| `look` | screenshot + numbered list of what is on the screen, with a11y flags and console/network errors | none |
| `tap N` | clicks element N through its verified locator | `.click()` |
| `type N "text"` / `type N --secret NAME` | fills field N; the value goes to `<path>.params.json` (git-ignored) or comes from the environment | `.fill(param("TEXT_1"))` |
| `select N "option"` | picks an option | `.selectOption({ label })` |
| `press KEY`, `swipe up/down/left/right`, `back`, `goto /path`, `launch` | keyboard, scroll, navigation | same |
| `check visible\|hidden "text"\|N`, `check url /path`, `check title "x"` | an assertion that holds now | `expect(...)` |
| `bug ... "what is wrong"` | an assertion that should hold and does not | `knownBug(...)`: "known bug", or "bug fixed" once it holds |
| `save <name>` | writes `<name>.trace.json` and `<name>.spec.ts`, replays it once, fresh start | |
| `replay [dir\|spec] [--repeat N] [--base-url URL]` | runs saved tests with Playwright, no model | |

Output: `runs/<run>/<persona>-web/` (or `$AT_OUT`), with `NNN.png` screenshots (the element about
to be used is ringed in green), and per path `<name>.trace.json`, `<name>.spec.ts`,
`<name>.params.json`.

## Locator choice (in order)

1. Test id (`data-testid`)
2. Role and accessible name, exact (`getByRole("button", { name: "Book" })`)
3. Label, placeholder, image alt, exact text
4. `#id`
5. Role/label/text **inside a box that holds a unique text**: the Rent button in the card that
   says "Cargo bike" (`locator("div.bike").filter({ has: getByText("Cargo bike") }).getByRole(...)`)
6. Same name chosen by order (`.nth(i)`), flagged as fragile
7. CSS path, flagged as fragile

A locator is used only if, on the page as it is right before the action, it finds exactly one
element and that element is the one the agent chose.

## Why the paths replay (lessons from the mobile spike)

In the mobile spike, flows recorded during slow exploration did not replay: the screen
reflowed between reading it and tapping, and a scroll had not settled. Here:

- **Settle before reading and before acting**: wait for load, then for the DOM to stay quiet
  for 300 ms (at most 3 s). The compiled test runs the same `settle()` after every step.
- **Re-resolve right before acting**: the element chosen from the last screen is looked up
  again; if it is gone the command does nothing and shows the new screen.
- **Act through the locator, not a point**: Playwright waits until the element is visible,
  stable and not covered, at exploration and at replay alike.
- **Order-proof locators**: an element among equals is named by its container's text before
  falling back to its order.
- **Replay on save**: every saved path is replayed headless at once, so a path that does not
  reproduce is known before the agent moves on.

The demo site (`test/site/`) has those traps on purpose: a banner that pushes the page down
after the first paint, a bike list that loads late and in random order, a notice that moves the
form, and a booking answer that comes late. `npm test` explores it through the CLI, saves two
paths and replays them 5 times each.

## Not yet

- Iframes and popups/new tabs are noted on the screen but not driven.
- Report writer shared with mobile (`packages/core`) once it is merged; for now the agent
  writes `report.md`.
- Typed values that show up in later checks are kept as literal text in the test.
