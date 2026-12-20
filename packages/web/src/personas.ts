/**
 * Personas are shared with the mobile testers: one file per persona, personas/<id>.json at the
 * root of the repository. The web tester reads the common fields and the "web" block.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { devices } from "@playwright/test";
import type { Browser, Persona } from "./trace.ts";

/** The personas folder: AT_PERSONAS, else the nearest personas/ folder from here upwards. */
export function personasDir(from = process.cwd()): string | undefined {
  if (process.env.AT_PERSONAS) return resolve(process.env.AT_PERSONAS);
  for (let d = resolve(from); ; d = dirname(d)) {
    if (existsSync(join(d, "personas"))) return join(d, "personas");
    if (dirname(d) === d) return undefined;
  }
}

export function listPersonas(): Persona[] {
  const dir = personasDir();
  if (!dir) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => ({ ...JSON.parse(readFileSync(join(dir, f), "utf8")), id: f.replace(/\.json$/, "") }));
}

export function loadPersona(id: string): Persona {
  const dir = personasDir();
  const file = dir && join(dir, `${id}.json`);
  if (!file || !existsSync(file)) {
    throw new Error(`No persona "${id}": expected ${dir ? join(dir, id + ".json") : "a personas/ folder"}. Known: ${listPersonas().map((p) => p.id).join(", ") || "none"}`);
  }
  return { ...JSON.parse(readFileSync(file, "utf8")), id };
}

/** The Playwright device and engine of a persona: its web block, or --device / --browser. */
export function webTarget(p: Persona, device?: string, browser?: string): { device: string; browser: Browser } {
  const name = device ?? p.web?.device ?? "Desktop Chrome";
  const d = (devices as Record<string, any>)[name];
  if (!d) throw new Error(`Unknown Playwright device "${name}". See https://playwright.dev/docs/emulation#devices`);
  const engine = (browser ?? p.web?.browser ?? d.defaultBrowserType) as Browser;
  if (!["chromium", "webkit", "firefox"].includes(engine)) throw new Error(`Unknown browser ${engine}: chromium, webkit or firefox`);
  if (engine === "firefox" && d.isMobile) throw new Error(`Firefox cannot emulate the phone "${name}": use chromium or webkit`);
  return { device: name, browser: engine };
}
