/**
 * Turns a trace into a plain Playwright test. No model and no agent-testers code at replay:
 * the test needs only @playwright/test. Each step runs through the same locator the tester
 * used, after the same settle wait, so what was explored is what replays.
 */
import { quiet } from "./page.js";
import { checkLabel, locatorCode, textLocatorCode, type Check, type Step, type Trace } from "./trace.ts";

const q = (s: string) => JSON.stringify(s);

function checkLine(c: Check, timeout?: number): string {
  const opt = timeout ? `{ timeout: ${timeout} }` : "";
  if (c.kind === "url") return `await expect(page).toHaveURL(url(${q(c.path)})${opt ? ", " + opt : ""});`;
  if (c.kind === "title") return `await expect(page).toHaveTitle(${q(c.text)}${opt ? ", " + opt : ""});`;
  if ("text" in c) {
    return c.kind === "visible"
      ? `await expect(${textLocatorCode(c.text)}.first()).toBeVisible(${opt});`
      : `await expect(${textLocatorCode(c.text)}).toHaveCount(0${opt ? ", " + opt : ""});`;
  }
  return `await expect(${locatorCode(c.target)}).${c.kind === "visible" ? "toBeVisible" : "toBeHidden"}(${opt});`;
}

function stepLines(step: Step): string[] {
  const why = step.why ? `  // ${step.why.replace(/\s+/g, " ")}` : "";
  switch (step.do) {
    case "tap":
      return [`await ${locatorCode(step.target)}.click();${why}`, "await settle(page);"];
    case "type": {
      const value = "param" in step.text ? `param(${q(step.text.param)})` : `secret(${q(step.text.secret)})`;
      return [`await ${locatorCode(step.target)}.fill(${value});${why}`, "await settle(page);"];
    }
    case "select":
      return [`await ${locatorCode(step.target)}.selectOption({ label: ${q(step.option)} });${why}`, "await settle(page);"];
    case "press":
      return [`await page.keyboard.press(${q(step.key)});${why}`, "await settle(page);"];
    case "swipe":
      return [`await swipe(page, ${q(step.dir)});${why}`, "await settle(page);"];
    case "back":
      return [`await page.goBack();${why}`, "await settle(page);"];
    case "goto":
      return [`await page.goto(url(${q(step.path)}));${why}`, "await settle(page);"];
    case "launch":
      return [`await page.goto(START);${why}`, "await settle(page);"];
    case "check":
      if (step.bug !== undefined) {
        return [`await knownBug(${q(step.bug || checkLabel(step.check))}, async () => {`, `  ${checkLine(step.check, 2000)}`, `});`];
      }
      return [checkLine(step.check) + why];
  }
}

export function compile(trace: Trace, paramsFile: string): string {
  const p = trace.persona;
  const use: string[] = [`...device`, `browserName: ${q(trace.browser)}`];
  if (p.locale) use.push(`locale: ${q(p.locale)}`);
  if (p.darkMode !== undefined) use.push(`colorScheme: ${q(p.darkMode ? "dark" : "light")}`);
  if (p.reduceMotion) use.push(`reducedMotion: "reduce"`);
  if (p.increaseContrast) use.push(`contrast: "more"`);
  const usesParams = trace.steps.some((s) => s.do === "type" && "param" in s.text);
  const usesSecrets = trace.steps.some((s) => s.do === "type" && "secret" in s.text);
  const usesBugs = trace.steps.some((s) => s.do === "check" && s.bug !== undefined);
  const usesSwipe = trace.steps.some((s) => s.do === "swipe");

  const out: string[] = [
    `// Recorded by agent-testers (web) from ${trace.name}.trace.json. Edit the trace and run`,
    `// \`at-web compile\` rather than editing this file. Replays with no model:`,
    `//   npx playwright test <this file>   (BASE_URL=https://staging.example.com to change the site)`,
    `// Persona: ${p.id}${p.name ? ` (${p.name})` : ""}, ${trace.device}, ${trace.browser}${p.locale ? `, ${p.locale}` : ""}`,
    ...(p.goal ? [`// Goal: ${p.goal.replace(/\s+/g, " ")}`] : []),
    `import { test, expect, devices, type Page } from "@playwright/test";`,
  ];
  if (usesParams) {
    out.push(`import { existsSync, readFileSync } from "node:fs";`, `import { dirname, join } from "node:path";`);
  }
  out.push(
    "",
    `const { defaultBrowserType, ...device } = devices[${q(trace.device)}];`,
    `test.use({ ${use.join(", ")} });`,
    "",
    `const START = rebase(${q(trace.start)});`,
    "",
    "/** The recorded page on BASE_URL when it is set, else on the site that was explored. */",
    "function rebase(recorded: string): string {",
    "  if (!process.env.BASE_URL) return recorded;",
    "  const u = new URL(recorded);",
    "  return new URL(u.pathname + u.search + u.hash, process.env.BASE_URL).href;",
    "}",
    "",
    "function url(path: string): string {",
    "  return new URL(path, START).href;",
    "}",
    "",
    "/** Waits until the page has loaded and its DOM has stopped changing (late banners, lists that load). */",
    "async function settle(page: Page): Promise<void> {",
    `  await page.waitForLoadState("domcontentloaded");`,
    `  await page.waitForLoadState("load", { timeout: 5000 }).catch(() => {});`,
    "  await page.evaluate(quiet, { quietMs: 300, maxMs: 3000 }).catch(() => {});",
    "}",
    "",
    `const quiet = ${quiet.toString()};`,
  );
  if (usesParams) {
    out.push(
      "",
      "/** A value the tester typed: from the environment, else from the params file next to this test (git-ignored). */",
      "function param(name: string): string {",
      `  const file = join(dirname(test.info().file), ${q(paramsFile)});`,
      `  const params = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};`,
      "  const value = process.env[name] ?? params[name];",
      "  if (value === undefined) throw new Error(`Set ${name} in the environment or in ${file}`);",
      "  return value;",
      "}",
    );
  }
  if (usesSecrets) {
    out.push(
      "",
      "function secret(name: string): string {",
      "  const value = process.env[name];",
      "  if (value === undefined) throw new Error(`Set the secret ${name} in the environment`);",
      "  return value;",
      "}",
    );
  }
  if (usesSwipe) {
    out.push(
      "",
      `async function swipe(page: Page, dir: "up" | "down" | "left" | "right"): Promise<void> {`,
      "  const { width, height } = page.viewportSize() ?? { width: 1280, height: 720 };",
      `  const dx = dir === "left" ? -width * 0.8 : dir === "right" ? width * 0.8 : 0;`,
      `  const dy = dir === "up" ? -height * 0.8 : dir === "down" ? height * 0.8 : 0;`,
      "  await page.mouse.move(width / 2, height / 2);",
      "  await page.mouse.wheel(dx, dy);",
      "}",
    );
  }
  if (usesBugs) {
    out.push(
      "",
      "/** A known bug: the check should hold and did not when recorded. The test goes on either way. */",
      "async function knownBug(what: string, check: () => Promise<void>): Promise<void> {",
      "  try {",
      "    await check();",
      "  } catch {",
      `    test.info().annotations.push({ type: "known bug", description: what });`,
      "    return;",
      "  }",
      `  test.info().annotations.push({ type: "bug fixed", description: what });`,
      "  console.log(`bug fixed: ${what}`);",
      "}",
    );
  }
  out.push(
    "",
    `test(${q(`${p.id}: ${trace.name}`)}, async ({ page }) => {`,
    `  page.on("dialog", (d) => (d.type() === "alert" ? d.accept() : d.dismiss()));`,
    "  await page.goto(START);",
    "  await settle(page);",
  );
  for (const step of trace.steps) for (const line of stepLines(step)) out.push("  " + line);
  out.push("});", "");
  return out.join("\n");
}
