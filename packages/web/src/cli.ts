#!/usr/bin/env node
/**
 * at-web: the commands a web tester uses, one browser per persona. Same surface as the mobile
 * CLI (look, tap N, type N, swipe, back, launch, check, bug, save), on Playwright.
 *
 *   at-web personas                                   the personas (personas/<id>.json) and their browser
 *   at-web start <url> --as <id> [--run <name>]       open the site in the persona's browser
 *         [--device "Pixel 7"] [--browser chromium|webkit|firefox] [--headed]
 *   at-web look                                       screenshot + numbered list of what is on the screen
 *   at-web tap N | type N "text" | type N --secret NAME | select N "option"
 *   at-web press Enter | swipe up|down|left|right | back | launch | goto /path
 *   at-web check visible|hidden "text"|N | check url /path | check title "text"    must hold now
 *   at-web bug   visible|hidden "text"|N "what is wrong" | bug url|title ... "..."  should hold, does not
 *   at-web save <path-name> [--no-replay]             write trace + Playwright test, replay it, fresh start
 *   at-web stop [--all]
 *   at-web replay [folder|file.spec.ts ...] [--repeat N] [--base-url URL] [--headed]   no model
 *   at-web compile <name.trace.json ...>              rewrite the tests from their traces
 *
 * Page commands take --as <id> (or AT_AS) when several browsers run, and --why "..." (the
 * persona's reason, kept in the trace). Output goes to AT_OUT (default ./runs):
 * runs/<run>/<persona>-web/ with NNN.png, <path>.trace.json, <path>.spec.ts, <path>.params.json.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "./compile.ts";
import { listPersonas, loadPersona, webTarget } from "./personas.ts";
import { newToken, replaySpecs, type SessionConfig } from "./session.ts";
import type { Trace } from "./trace.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(process.env.AT_OUT ?? "runs");
const SESSIONS = join(OUT, ".sessions");
const VALUE_FLAGS = new Set(["as", "run", "device", "browser", "why", "secret", "repeat", "base-url"]);

function die(message: string): never {
  console.error(message);
  process.exit(1);
}

function parse(argv: string[]): { words: string[]; flags: Record<string, string | true> } {
  const words: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--") && a.length > 2) {
      const key = a.slice(2);
      if (VALUE_FLAGS.has(key)) {
        if (i + 1 >= argv.length) die(`--${key} needs a value`);
        flags[key] = argv[++i];
      } else flags[key] = true;
    } else words.push(a);
  }
  return { words, flags };
}

interface SessionInfo {
  port: number;
  token: string;
  pid: number;
  dir: string;
  persona: string;
}

function sessionFile(persona: string): string {
  return join(SESSIONS, `${persona}-web.json`);
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function openSessions(): SessionInfo[] {
  if (!existsSync(SESSIONS)) return [];
  return readdirSync(SESSIONS)
    .filter((f) => f.endsWith("-web.json"))
    .map((f) => JSON.parse(readFileSync(join(SESSIONS, f), "utf8")) as SessionInfo)
    .filter((s) => alive(s.pid) || (rmSync(sessionFile(s.persona), { force: true }), false));
}

function findSession(as: string | undefined): SessionInfo {
  const id = as ?? process.env.AT_AS;
  const open = openSessions();
  if (id) {
    const s = open.find((x) => x.persona === id);
    if (!s) die(`No browser open for ${id}. Run: at-web start <url> --as ${id}`);
    return s;
  }
  if (open.length === 1) return open[0];
  if (!open.length) die("No browser open. Run: at-web start <url> --as <persona>");
  die(`Several browsers are open (${open.map((s) => s.persona).join(", ")}): add --as <persona>.`);
}

async function send(s: SessionInfo, cmd: string, args: Record<string, unknown>): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`http://127.0.0.1:${s.port}/`, { method: "POST", body: JSON.stringify({ token: s.token, cmd, args }) });
  } catch {
    rmSync(sessionFile(s.persona), { force: true });
    die(`The browser of ${s.persona} is not answering. Start it again.`);
  }
  const reply = (await res.json()) as { ok: boolean; text: string };
  if (!reply.ok) die(reply.text);
  console.log(reply.text);
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

async function start(words: string[], flags: Record<string, string | true>): Promise<void> {
  const url = words[1];
  const id = typeof flags.as === "string" ? flags.as : process.env.AT_AS;
  if (!url || !id) die("at-web start <url> --as <persona>");
  try {
    new URL(url);
  } catch {
    die(`Not a URL: ${url}. Give the whole address, such as http://localhost:3000/`);
  }
  const persona = loadPersona(id);
  const { device, browser } = webTarget(persona, flags.device as string | undefined, flags.browser as string | undefined);
  const old = openSessions().find((s) => s.persona === id);
  if (old) {
    await send(old, "stop", {}).catch(() => {});
  }
  const run = typeof flags.run === "string" ? flags.run : stamp();
  const dir = join(OUT, run, `${id}-web`);
  const file = sessionFile(id);
  rmSync(file, { force: true });
  mkdirSync(dir, { recursive: true });
  mkdirSync(SESSIONS, { recursive: true });
  const config: SessionConfig = { persona, device, browser, start: url, dir, headed: flags.headed === true, sessionFile: file, token: newToken() };
  const log = join(dir, "browser.log");
  const { openSync } = await import("node:fs");
  const fd = openSync(log, "a");
  const child = spawn(process.execPath, [join(HERE, "session.ts"), JSON.stringify(config)], { detached: true, stdio: ["ignore", fd, fd] });
  child.unref();
  for (let i = 0; i < 300; i++) {
    if (existsSync(file)) break;
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!existsSync(file)) die(`The browser did not start (${browser}, ${device}). Log: ${log}\n${readFileSync(log, "utf8").split("\n").slice(-15).join("\n")}`);
  console.log(`${id}: ${persona.name ?? ""}${persona.goal ? ` - goal: ${persona.goal}` : ""}`);
  console.log(`browser ${browser}, device ${device}${persona.locale ? `, ${persona.locale}` : ""}${persona.darkMode ? ", dark mode" : ""}; output ${dir}`);
  await send(JSON.parse(readFileSync(file, "utf8")), "look", {});
}

function specsUnder(paths: string[]): { dir: string; files: string[] }[] {
  const groups = new Map<string, string[]>();
  const add = (f: string) => {
    const d = dirname(f);
    groups.set(d, [...(groups.get(d) ?? []), basename(f)]);
  };
  const walk = (p: string) => {
    if (statSync(p).isDirectory()) {
      for (const e of readdirSync(p)) if (!e.startsWith(".") && e !== "node_modules") walk(join(p, e));
    } else if (p.endsWith(".spec.ts")) add(resolve(p));
  };
  for (const p of paths) {
    if (!existsSync(p)) die(`Not found: ${p}`);
    walk(p);
  }
  return [...groups].map(([dir, files]) => ({ dir, files }));
}

async function main(): Promise<void> {
  const { words, flags } = parse(process.argv.slice(2));
  const cmd = words[0];
  const why = typeof flags.why === "string" ? flags.why : undefined;
  const as = typeof flags.as === "string" ? flags.as : undefined;
  switch (cmd) {
    case undefined:
    case "help":
    case "--help": {
      const src = readFileSync(fileURLToPath(import.meta.url), "utf8");
      console.log(src.split("/**")[1].split("*/")[0].replace(/^ \* ?/gm, "").trim());
      return;
    }
    case "personas": {
      const all = listPersonas();
      if (!all.length) die("No personas found: add personas/<id>.json at the root of the repository (or set AT_PERSONAS).");
      for (const p of all) {
        let where: string;
        try {
          const t = webTarget(p);
          where = `${t.device}, ${t.browser}`;
        } catch (e) {
          where = `BAD: ${(e as Error).message}`;
        }
        const traits = [p.locale, p.darkMode ? "dark mode" : "", p.reduceMotion ? "reduced motion" : "", p.increaseContrast ? "more contrast" : ""].filter(Boolean).join(", ");
        console.log(`${p.id}: ${p.name ?? ""} [${where}${traits ? "; " + traits : ""}]${p.goal ? `\n   goal: ${p.goal}` : ""}`);
      }
      return;
    }
    case "start":
      return start(words, flags);
    case "look":
    case "back":
    case "launch":
      return send(findSession(as), cmd, { why });
    case "tap":
      return send(findSession(as), cmd, { n: words[1], why });
    case "type":
      if (!words[1] || (words[2] === undefined && !flags.secret)) die('at-web type N "text"   or   at-web type N --secret NAME');
      return send(findSession(as), cmd, { n: words[1], text: words[2], secret: flags.secret, why });
    case "select":
      return send(findSession(as), cmd, { n: words[1], option: words[2], why });
    case "press":
      return send(findSession(as), cmd, { key: words[1], why });
    case "swipe":
      return send(findSession(as), cmd, { dir: words[1], why });
    case "goto":
      return send(findSession(as), cmd, { path: words[1], why });
    case "check":
    case "bug": {
      const [, kind, value, description] = words;
      if (!kind || value === undefined) die(`at-web ${cmd} visible|hidden "text"|N | url /path | title "text"${cmd === "bug" ? ' "what is wrong"' : ""}`);
      const v = /^\d+$/.test(value) && (kind === "visible" || kind === "hidden") ? Number(value) : value;
      return send(findSession(as), cmd, { kind, value: v, description, why });
    }
    case "save":
      return send(findSession(as), cmd, { name: words[1], noReplay: flags["no-replay"] === true });
    case "stop": {
      const targets = flags.all ? openSessions() : [findSession(as)];
      for (const s of targets) await send(s, "stop", {});
      return;
    }
    case "replay": {
      const groups = specsUnder(words.length > 1 ? words.slice(1) : [OUT]);
      if (!groups.length) die("No .spec.ts found.");
      let failed = 0;
      for (const g of groups) {
        const r = replaySpecs(g.dir, g.files, {
          headed: flags.headed === true,
          repeat: flags.repeat ? Number(flags.repeat) : undefined,
          baseUrl: typeof flags["base-url"] === "string" ? flags["base-url"] : undefined,
        });
        console.log(`${g.dir}: ${g.files.length} path(s) ${r.ok ? "passed" : "FAILED"} in ${r.seconds}s`);
        if (!r.ok) {
          failed++;
          console.log(r.output);
        } else {
          const notes = r.output.split("\n").filter((l) => /bug fixed/.test(l));
          for (const n of notes) console.log(`  ${n.trim()}`);
        }
      }
      if (failed) process.exit(1);
      return;
    }
    case "compile": {
      if (words.length < 2) die("at-web compile <name.trace.json ...>");
      for (const f of words.slice(1)) {
        const trace = JSON.parse(readFileSync(f, "utf8")) as Trace;
        const spec = f.replace(/\.trace\.json$/, ".spec.ts");
        writeFileSync(spec, compile(trace, `${trace.name}.params.json`));
        console.log(`wrote ${spec}`);
      }
      return;
    }
    default:
      die(`Unknown command ${cmd}. Run at-web help.`);
  }
}

main().catch((e) => die(String(e?.message ?? e)));
