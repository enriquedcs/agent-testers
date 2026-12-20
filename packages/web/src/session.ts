/**
 * The browser of one persona, kept open between CLI commands. The CLI starts this file as a
 * background process; it listens on 127.0.0.1 and runs one command at a time.
 *
 * Every action goes through a locator that was checked, on the live page and right before
 * acting, to find exactly the element the tester chose. The page is left to settle (loaded,
 * DOM quiet) before the element list is read and again before each action, and the test
 * compiled from the trace does the same waits, so the path replays as it was explored.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, devices, expect, firefox, webkit } from "@playwright/test";
import { compile } from "./compile.ts";
import { containers, describeElement, isListed, listElements, quiet, ring } from "./page.js";
import {
  TRACE_SCHEMA,
  checkLabel,
  describeTarget,
  fragile,
  pathOf,
  textLocator,
  toLocator,
  type Browser,
  type Check,
  type Persona,
  type Step,
  type Target,
  type Trace,
  type Typed,
} from "./trace.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
export const PACKAGE = resolve(HERE, "..");

export interface SessionConfig {
  persona: Persona;
  device: string;
  browser: Browser;
  start: string;
  dir: string;
  headed: boolean;
  sessionFile: string;
  token: string;
}

interface Item {
  n: number;
  control: boolean;
  role: string;
  name: string;
  level?: number;
  value?: string;
  flags?: string[];
}

const ENGINES = { chromium, webkit, firefox };
const ROLES = new Set([
  "link", "button", "checkbox", "radio", "tab", "switch", "menuitem", "option", "combobox", "listbox",
  "textbox", "searchbox", "spinbutton", "slider", "heading", "img",
]);

export class Session {
  config: SessionConfig;
  browser: any;
  context: any;
  page: any;
  steps: Step[] = [];
  params: Record<string, string> = {};
  listed: Item[] = [];
  events: string[] = [];
  secrets = new Set<string>();
  shot = 0;

  constructor(config: SessionConfig) {
    this.config = config;
    mkdirSync(config.dir, { recursive: true });
    this.shot = readdirSync(config.dir).filter((f) => /^\d{3}\.png$/.test(f)).length;
  }

  async open(): Promise<void> {
    const engine = ENGINES[this.config.browser];
    this.browser = await engine.launch({ headless: !this.config.headed });
    await this.newContext();
  }

  async newContext(): Promise<void> {
    if (this.context) await this.context.close().catch(() => {});
    const p = this.config.persona;
    const { defaultBrowserType, ...device } = devices[this.config.device] as any;
    const options: Record<string, unknown> = { ...device };
    if (p.locale) options.locale = p.locale;
    if (p.darkMode !== undefined) options.colorScheme = p.darkMode ? "dark" : "light";
    if (p.reduceMotion) options.reducedMotion = "reduce";
    if (p.increaseContrast) options.contrast = "more";
    if (this.config.browser === "firefox") delete options.isMobile;
    this.context = await this.browser.newContext(options);
    this.page = await this.context.newPage();
    this.watch(this.page);
    this.context.on("page", (other: any) => {
      if (other !== this.page) this.events.push(`the site opened a new tab (${other.url() || "about:blank"}); testers stay in the first tab`);
    });
    this.steps = [];
    this.params = {};
    this.listed = [];
    await this.page.goto(this.config.start);
  }

  watch(page: any): void {
    page.on("console", (m: any) => {
      if (m.type() === "error") this.events.push(`console error: ${m.text().slice(0, 300)}`);
    });
    page.on("pageerror", (e: Error) => this.events.push(`page error: ${e.message.slice(0, 300)}`));
    page.on("requestfailed", (r: any) => this.events.push(`request failed: ${r.method()} ${r.url()} (${r.failure()?.errorText ?? "?"})`));
    page.on("response", (r: any) => {
      if (r.status() >= 400) this.events.push(`HTTP ${r.status()}: ${r.request().method()} ${r.url()}`);
    });
    // Same answer as the compiled test: OK on an alert, Cancel on a confirmation or a prompt
    page.on("dialog", (d: any) => {
      this.events.push(`dialog (${d.type()}): "${d.message()}", answered ${d.type() === "alert" ? "OK" : "Cancel"}`);
      (d.type() === "alert" ? d.accept() : d.dismiss()).catch(() => {});
    });
  }

  /** Loaded, and the DOM has not changed for 300 ms (at most 3 s): the same wait as the test's settle(). */
  async settle(): Promise<void> {
    await this.page.waitForLoadState("domcontentloaded").catch(() => {});
    await this.page.waitForLoadState("load", { timeout: 5000 }).catch(() => {});
    await this.page.evaluate(quiet, { quietMs: 300, maxMs: 3000 }).catch(() => {});
  }

  nextShot(): string {
    this.shot += 1;
    return String(this.shot).padStart(3, "0") + ".png";
  }

  async screenshot(): Promise<string> {
    const name = this.nextShot();
    await this.page.screenshot({ path: join(this.config.dir, name) }).catch(() => {});
    return name;
  }

  async look(note?: string): Promise<string> {
    await this.settle();
    const seen = await this.page.evaluate(listElements, 200);
    this.listed = seen.items;
    const shot = await this.screenshot();
    const lines: string[] = [];
    if (note) lines.push(note, "");
    lines.push(`screen ${join(this.config.dir, shot)}`);
    lines.push(`page ${this.page.url()}  title "${await this.page.title().catch(() => "")}"`);
    lines.push(
      seen.scrollMax > 0
        ? `scrolled ${seen.scrollY} of ${seen.scrollMax} px${seen.scrollY < seen.scrollMax ? " (more below: swipe up)" : ""}`
        : "the page fits the screen (no vertical scroll)",
    );
    if (seen.wide) lines.push("the page scrolls sideways: wider than the screen");
    const hide = (t: string) => [...this.secrets].reduce((acc, v) => acc.split(v).join("[secret]"), t);
    for (const it of seen.items as Item[]) {
      it.name = hide(it.name);
      if (it.value !== undefined) it.value = hide(it.value);
      const kind = it.role === "heading" && it.level ? `heading${it.level}` : it.role;
      let line = `[${it.n}] ${kind} "${it.name}"`;
      if (it.value !== undefined) line += ` value="${it.value}"`;
      if (it.flags?.length) line += ` (${it.flags.join(", ")})`;
      lines.push(line);
    }
    if (!seen.items.length) lines.push("(nothing readable on the screen)");
    if (seen.more) lines.push("(list cut at 200 elements)");
    if (seen.frames) lines.push(`not listed: ${seen.frames} iframe(s); look at the screenshot`);
    if (this.events.length) {
      lines.push("since the last screen:");
      for (const e of this.events.slice(0, 20)) lines.push(`  ${e}`);
      if (this.events.length > 20) lines.push(`  ... and ${this.events.length - 20} more`);
      this.events = [];
    }
    return lines.join("\n");
  }

  /**
   * The best locator for element n of the last list, checked on the live page: it must find
   * exactly one element, and that element must be the one listed as n.
   */
  async targetFor(n: number): Promise<{ target: Target; warning?: string } | null> {
    const item = this.listed[n - 1];
    if (!item) throw new Error(`There is no element ${n} on the last screen. Run look.`);
    const info = await this.page.evaluate(describeElement, n);
    if (!info) return null;
    const exact: Target[] = [];
    if (info.testid) exact.push({ by: "testid", value: info.testid });
    if (ROLES.has(item.role) && item.name) exact.push({ by: "role", role: item.role, name: item.name });
    if (info.label) exact.push({ by: "label", value: info.label });
    if (info.placeholder) exact.push({ by: "placeholder", value: info.placeholder });
    if (item.role === "img" && info.alt) exact.push({ by: "alt", value: info.alt });
    if (info.text && info.text.length <= 120 && !/^(input|select|textarea)$/.test(info.tag)) exact.push({ by: "text", value: info.text });
    for (const t of exact) {
      const l = toLocator(this.page, t);
      if ((await l.count()) === 1 && (await l.evaluate(isListed, n).catch(() => false))) return { target: t };
    }
    if (info.id) {
      const t: Target = { by: "css", value: `#${info.id}` };
      const l = toLocator(this.page, t);
      if ((await l.count()) === 1 && (await l.evaluate(isListed, n).catch(() => false))) return { target: t };
    }
    // Several elements share the name: the one inside a box that holds a text of its own
    const boxes: { css: string[]; texts: string[] }[] = await this.page.evaluate(containers, n);
    for (const t of exact) {
      if (t.by === "testid" || t.by === "alt" || t.by === "css") continue;
      for (const box of boxes) {
        for (const css of box.css) {
          for (const text of box.texts) {
            const target = { ...t, within: { css, text } } as Target;
            const l = toLocator(this.page, target);
            if ((await l.count()) === 1 && (await l.evaluate(isListed, n).catch(() => false))) return { target };
          }
        }
      }
    }
    // Else the one at its place among them
    for (const t of exact) {
      if (t.by === "testid" || t.by === "alt" || t.by === "css") continue;
      const all = toLocator(this.page, t);
      const nth: number = await all.evaluateAll((els: Element[], k: number) => els.findIndex((e) => (window as any).__at?.els[k - 1] === e), n);
      if (nth >= 0) {
        const target = { ...t, nth } as Target;
        return { target, warning: fragile(target) };
      }
    }
    const t: Target = { by: "css", value: info.css };
    const l = toLocator(this.page, t);
    if ((await l.count()) === 1 && (await l.evaluate(isListed, n).catch(() => false))) return { target: t, warning: fragile(t) };
    throw new Error(`No locator finds element ${n} alone. Try another element, or report it.`);
  }

  /** Re-resolves element n right before acting; refuses if the screen changed under it. */
  async act(n: number, verb: string, run: (locator: any) => Promise<void>, step: (t: Target) => Step): Promise<string> {
    await this.settle();
    const found = await this.targetFor(n);
    if (!found) return this.look(`The screen changed since your last look: element ${n} is gone. Nothing was done. Here is the screen now:`);
    await this.page.evaluate(ring, { n, on: true }).catch(() => {});
    const shot = await this.screenshot();
    await this.page.evaluate(ring, { n, on: false }).catch(() => {});
    const locator = toLocator(this.page, found.target);
    try {
      await run(locator);
    } catch (e) {
      return this.look(`${verb} ${describeTarget(found.target)} failed, nothing recorded: ${firstLine(e)}`);
    }
    this.steps.push({ ...step(found.target), shot });
    const head = [`${verb} ${describeTarget(found.target)} (before: ${shot})`];
    if (found.warning) head.push(`warning: ${found.warning}`);
    return this.look(head.join("\n"));
  }

  async run(cmd: string, a: Record<string, any>): Promise<string> {
    const why = typeof a.why === "string" && a.why ? a.why : undefined;
    const withWhy = (s: Step): Step => (why ? { ...s, why } : s);
    switch (cmd) {
      case "look":
        return this.look();
      case "tap":
        return this.act(num(a.n), "tapped", (l) => l.click({ timeout: 10_000 }), (target) => withWhy({ do: "tap", target }));
      case "type": {
        let typed: Typed;
        let value: string;
        if (a.secret) {
          value = process.env[a.secret] ?? "";
          if (!value) throw new Error(`The secret ${a.secret} is not set in the environment.`);
          typed = { secret: a.secret };
          this.secrets.add(value);
        } else {
          if (typeof a.text !== "string") throw new Error('type N "text"');
          const name = `TEXT_${Object.keys(this.params).length + 1}`;
          typed = { param: name };
          value = a.text;
        }
        const out = await this.act(num(a.n), "typed into", (l) => l.fill(value, { timeout: 10_000 }), (target) => withWhy({ do: "type", target, text: typed }));
        const last = this.steps[this.steps.length - 1];
        if (last?.do === "type" && "param" in last.text && last.text.param === (typed as any).param) this.params[(typed as any).param] = value;
        return out;
      }
      case "select":
        return this.act(num(a.n), "selected in", (l) => l.selectOption({ label: String(a.option) }, { timeout: 10_000 }), (target) =>
          withWhy({ do: "select", target, option: String(a.option) }),
        );
      case "press": {
        await this.settle();
        await this.page.keyboard.press(String(a.key));
        this.steps.push(withWhy({ do: "press", key: String(a.key) }));
        return this.look(`pressed ${a.key}`);
      }
      case "swipe": {
        const dir = String(a.dir);
        if (!/^(up|down|left|right)$/.test(dir)) throw new Error("swipe up|down|left|right");
        await this.settle();
        // As on a phone: swiping up moves the content up, showing what is below
        const map: Record<string, "up" | "down" | "left" | "right"> = { up: "down", down: "up", left: "right", right: "left" };
        const scroll = map[dir];
        const { width, height } = this.page.viewportSize() ?? { width: 1280, height: 720 };
        await this.page.mouse.move(width / 2, height / 2);
        await this.page.mouse.wheel(scroll === "left" ? -width * 0.8 : scroll === "right" ? width * 0.8 : 0, scroll === "up" ? -height * 0.8 : scroll === "down" ? height * 0.8 : 0);
        this.steps.push(withWhy({ do: "swipe", dir: scroll }));
        return this.look(`swiped ${dir}`);
      }
      case "back":
        await this.page.goBack().catch(() => {});
        this.steps.push(withWhy({ do: "back" }));
        return this.look("went back");
      case "launch":
        await this.page.goto(this.config.start);
        this.steps.push(withWhy({ do: "launch" }));
        return this.look("back on the start page");
      case "goto": {
        const path = String(a.path ?? "");
        if (!path.startsWith("/")) throw new Error("goto takes a path of this site, such as /pricing");
        await this.page.goto(new URL(path, this.config.start).href);
        this.steps.push(withWhy({ do: "goto", path }));
        return this.look(`opened ${path}`);
      }
      case "check":
      case "bug":
        return this.check(cmd === "bug", a);
      case "save":
        return this.save(String(a.name ?? ""), !a.noReplay);
      default:
        throw new Error(`Unknown command ${cmd}`);
    }
  }

  async check(bug: boolean, a: Record<string, any>): Promise<string> {
    const kind = String(a.kind ?? "");
    const value = a.value;
    let check: Check;
    if (kind === "url") check = { kind, path: String(value) };
    else if (kind === "title") check = { kind, text: String(value) };
    else if (kind === "visible" || kind === "hidden") {
      if (/^\d+$/.test(String(value)) && typeof value === "number") {
        const found = await this.targetFor(value);
        if (!found) return this.look(`The screen changed since your last look: element ${value} is gone. Nothing was recorded.`);
        check = { kind, target: found.target };
      } else check = { kind, text: String(value) };
    } else throw new Error('check visible|hidden "text"|N, check url /path, check title "text"');

    await this.settle();
    const holds = await this.holds(check, bug ? 2000 : 5000);
    if (!bug && !holds) throw new Error(`Not recorded: ${checkLabel(check)} does not hold now. If it should, record it with bug.`);
    if (bug && holds) throw new Error(`Not recorded: ${checkLabel(check)} holds now, so it is not a bug.`);
    const step: Step = bug ? { do: "check", check, bug: String(a.description ?? "") } : { do: "check", check };
    if (a.why) step.why = String(a.why);
    step.shot = await this.screenshot();
    this.steps.push(step);
    return `${bug ? "bug recorded" : "check recorded"}: ${checkLabel(check)}${bug && a.description ? ` (${a.description})` : ""} (screen ${join(this.config.dir, step.shot)})`;
  }

  /** The check, measured with the same Playwright assertion the test will run. */
  async holds(check: Check, timeout: number): Promise<boolean> {
    const page = this.page;
    try {
      if (check.kind === "url") await expect(page).toHaveURL(new URL(check.path, page.url()).href, { timeout });
      else if (check.kind === "title") await expect(page).toHaveTitle(check.text, { timeout });
      else if ("text" in check) {
        if (check.kind === "visible") await expect(textLocator(page, check.text).first()).toBeVisible({ timeout });
        else await expect(textLocator(page, check.text)).toHaveCount(0, { timeout });
      } else if (check.kind === "visible") await expect(toLocator(page, check.target)).toBeVisible({ timeout });
      else await expect(toLocator(page, check.target)).toBeHidden({ timeout });
      return true;
    } catch {
      return false;
    }
  }

  async save(raw: string, replay: boolean): Promise<string> {
    const name = raw.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "");
    if (!name) throw new Error("save <name>, such as save sign-up");
    if (!this.steps.length) throw new Error("Nothing to save: this path has no step yet.");
    const trace: Trace = {
      schema: TRACE_SCHEMA,
      name,
      persona: this.config.persona,
      device: this.config.device,
      browser: this.config.browser,
      start: this.config.start,
      steps: this.steps,
    };
    const dir = this.config.dir;
    const paramsFile = `${name}.params.json`;
    writeFileSync(join(dir, `${name}.trace.json`), JSON.stringify(trace, null, 2) + "\n");
    writeFileSync(join(dir, `${name}.spec.ts`), compile(trace, paramsFile));
    if (Object.keys(this.params).length) writeFileSync(join(dir, paramsFile), JSON.stringify(this.params, null, 2) + "\n");
    else rmSync(join(dir, paramsFile), { force: true });
    const lines = [`saved ${join(dir, name)}.trace.json and .spec.ts (${this.steps.length} steps)`];
    const weak = this.steps.flatMap((s) => ("target" in s && fragile(s.target) ? [`  ${describeTarget(s.target)}: ${fragile(s.target)}`] : []));
    if (weak.length) lines.push("fragile locators (also an accessibility hint):", ...weak);
    if (replay) {
      const r = replaySpecs(dir, [`${name}.spec.ts`], { headed: false });
      lines.push(r.ok ? `replay with no model: passed (${r.seconds}s)` : `replay with no model: FAILED\n${r.output}`);
    }
    await this.newContext();
    return lines.join("\n") + "\n\n" + (await this.look("Fresh session on the start page, for the next path:"));
  }

  async close(): Promise<void> {
    await this.browser?.close().catch(() => {});
    rmSync(this.config.sessionFile, { force: true });
  }
}

function num(v: unknown): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error(`Expected an element number, got ${JSON.stringify(v)}`);
  return n;
}

function firstLine(e: unknown): string {
  return String((e as Error)?.message ?? e).split("\n").find((l) => l.trim()) ?? "error";
}

/** Runs saved tests with Playwright, headless, with no model. */
export function replaySpecs(dir: string, files: string[], opts: { headed: boolean; repeat?: number; baseUrl?: string }): { ok: boolean; seconds: string; output: string } {
  const t0 = Date.now();
  const cli = join(PACKAGE, "node_modules", "@playwright", "test", "cli.js");
  const args = [cli, "test", "--config", join(PACKAGE, "replay.config.ts"), "--reporter=line"];
  if (opts.headed) args.push("--headed");
  if (opts.repeat && opts.repeat > 1) args.push("--repeat-each", String(opts.repeat));
  args.push(...files.map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  // The tests import @playwright/test: found from this package when the run folder has none of its own
  const nodePath = [join(PACKAGE, "node_modules"), process.env.NODE_PATH].filter(Boolean).join(delimiter);
  const env: NodeJS.ProcessEnv = { ...process.env, AT_TEST_DIR: resolve(dir), NODE_PATH: nodePath, AT_RESULTS_DIR: join(resolve(dir), ".replay") };
  if (opts.baseUrl) env.BASE_URL = opts.baseUrl;
  const r = spawnSync(process.execPath, args, { env, encoding: "utf8", cwd: PACKAGE });
  const output = (r.stdout + r.stderr).trim().split("\n").slice(-40).join("\n");
  return { ok: r.status === 0, seconds: ((Date.now() - t0) / 1000).toFixed(1), output };
}

/** Background process entry: node session.ts '<config json>'. */
async function main(): Promise<void> {
  const config: SessionConfig = JSON.parse(process.argv[2]);
  const session = new Session(config);
  await session.open();
  let queue = Promise.resolve();
  let idle: NodeJS.Timeout;
  const bump = () => {
    clearTimeout(idle);
    idle = setTimeout(() => void session.close().then(() => process.exit(0)), 60 * 60 * 1000);
  };
  bump();
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      queue = queue.then(async () => {
        bump();
        let reply: { ok: boolean; text: string };
        try {
          const msg = JSON.parse(body);
          if (msg.token !== config.token) throw new Error("bad token");
          if (msg.cmd === "stop") {
            res.end(JSON.stringify({ ok: true, text: "browser closed" }));
            await session.close();
            process.exit(0);
          }
          reply = { ok: true, text: await session.run(msg.cmd, msg.args ?? {}) };
        } catch (e) {
          reply = { ok: false, text: firstLine(e) };
        }
        res.end(JSON.stringify(reply));
      });
    });
  });
  server.listen(0, "127.0.0.1", () => {
    const port = (server.address() as any).port;
    mkdirSync(dirname(config.sessionFile), { recursive: true });
    writeFileSync(config.sessionFile, JSON.stringify({ port, token: config.token, pid: process.pid, dir: config.dir, persona: config.persona.id }), { mode: 0o600 });
  });
}

export function newToken(): string {
  return randomBytes(16).toString("hex");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

