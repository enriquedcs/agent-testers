/**
 * The trace of one path: what the tester did, step by step, with the exact locator each step
 * used. It is the source of the Playwright test (compile.ts) and is kept next to it.
 */

export const TRACE_SCHEMA = "agent-testers.web-trace/1";

/** How a step finds its element. Every target was checked on the live page before it was used. */
export type Target =
  | { by: "testid"; value: string }
  | { by: "role"; role: string; name: string; nth?: number; within?: Within }
  | { by: "label"; value: string; nth?: number; within?: Within }
  | { by: "placeholder"; value: string; nth?: number; within?: Within }
  | { by: "text"; value: string; nth?: number; within?: Within }
  | { by: "alt"; value: string }
  | { by: "css"; value: string };

/** A box (CSS of its kind) that holds a given text: the Rent button in the card that says "Cargo bike". */
export interface Within {
  css: string;
  text: string;
}

/** A typed value: a parameter kept in <path>.params.json (git-ignored), or a secret read from the environment. */
export type Typed = { param: string } | { secret: string };

export type Action =
  | { do: "tap"; target: Target }
  | { do: "type"; target: Target; text: Typed }
  | { do: "select"; target: Target; option: string }
  | { do: "press"; key: string }
  | { do: "swipe"; dir: "up" | "down" | "left" | "right" }
  | { do: "back" }
  | { do: "goto"; path: string }
  | { do: "launch" };

export type Check =
  | { kind: "visible" | "hidden"; text: string }
  | { kind: "visible" | "hidden"; target: Target }
  | { kind: "url"; path: string }
  | { kind: "title"; text: string };

/** A check recorded with `check` must hold; one recorded with `bug` should hold and does not (a known bug). */
export type Step = (Action | { do: "check"; check: Check; bug?: string }) & { why?: string; shot?: string };

export interface Persona {
  id: string;
  name?: string;
  profile?: string;
  goal?: string;
  locale?: string;
  darkMode?: boolean;
  textScale?: number;
  network?: string;
  reduceMotion?: boolean;
  increaseContrast?: boolean;
  web?: { device?: string; browser?: Browser };
}

export type Browser = "chromium" | "webkit" | "firefox";

export interface Trace {
  schema: typeof TRACE_SCHEMA;
  name: string;
  persona: Persona;
  device: string;
  browser: Browser;
  /** The page the path starts on. Its origin is replaced by BASE_URL at replay when that is set. */
  start: string;
  steps: Step[];
}

export function describeTarget(t: Target): string {
  const nth =
    ("nth" in t && t.nth !== undefined ? ` #${t.nth + 1}` : "") +
    ("within" in t && t.within ? ` in the ${t.within.css} with "${t.within.text}"` : "");
  switch (t.by) {
    case "testid":
      return `test id "${t.value}"`;
    case "role":
      return `${t.role} "${t.name}"${nth}`;
    case "label":
      return `field labelled "${t.value}"${nth}`;
    case "placeholder":
      return `field with placeholder "${t.value}"${nth}`;
    case "text":
      return `text "${t.value}"${nth}`;
    case "alt":
      return `image "${t.value}"`;
    case "css":
      return `css ${t.value}`;
  }
}

/** Whether a locator is fragile: chosen by order among equals, or by page structure. */
export function fragile(t: Target): string | undefined {
  if (t.by === "css") return "found by page structure (no name, label or test id): breaks when the layout changes";
  if ("nth" in t && t.nth !== undefined) return "several elements share this name: chosen by its order on the page";
  return undefined;
}

const q = (s: string) => JSON.stringify(s);

/** The locator as TypeScript source, rooted at `page`. */
export function locatorCode(t: Target, page = "page"): string {
  const nth = "nth" in t && t.nth !== undefined ? `.nth(${t.nth})` : "";
  const root =
    "within" in t && t.within
      ? `${page}.locator(${q(t.within.css)}).filter({ has: ${page}.getByText(${q(t.within.text)}, { exact: true }) })`
      : page;
  switch (t.by) {
    case "testid":
      return `${root}.getByTestId(${q(t.value)})`;
    case "role":
      return `${root}.getByRole(${q(t.role)}, { name: ${q(t.name)}, exact: true })${nth}`;
    case "label":
      return `${root}.getByLabel(${q(t.value)}, { exact: true })${nth}`;
    case "placeholder":
      return `${root}.getByPlaceholder(${q(t.value)}, { exact: true })${nth}`;
    case "text":
      return `${root}.getByText(${q(t.value)}, { exact: true })${nth}`;
    case "alt":
      return `${root}.getByAltText(${q(t.value)}, { exact: true })`;
    case "css":
      return `${root}.locator(${q(t.value)})`;
  }
}

/** The same locator, built on a live Playwright page. */
export function toLocator(page: any, t: Target): any {
  let l: any;
  const root =
    "within" in t && t.within ? page.locator(t.within.css).filter({ has: page.getByText(t.within.text, { exact: true }) }) : page;
  switch (t.by) {
    case "testid":
      return page.getByTestId(t.value);
    case "role":
      l = root.getByRole(t.role, { name: t.name, exact: true });
      break;
    case "label":
      l = root.getByLabel(t.value, { exact: true });
      break;
    case "placeholder":
      l = root.getByPlaceholder(t.value, { exact: true });
      break;
    case "text":
      l = root.getByText(t.value, { exact: true });
      break;
    case "alt":
      return page.getByAltText(t.value, { exact: true });
    case "css":
      return page.locator(t.value);
  }
  return t.nth !== undefined ? l.nth(t.nth) : l;
}

/** Text checks match the text anywhere in an element, ignoring case, among visible elements. */
export function textLocatorCode(text: string): string {
  return `page.getByText(${q(text)}).filter({ visible: true })`;
}

export function textLocator(page: any, text: string): any {
  return page.getByText(text).filter({ visible: true });
}

export function checkLabel(c: Check): string {
  if (c.kind === "url") return `url ${c.path}`;
  if (c.kind === "title") return `title "${c.text}"`;
  return "text" in c ? `${c.kind} "${c.text}"` : `${c.kind} ${describeTarget(c.target)}`;
}

/** Path and query of a URL, relative to its origin. */
export function pathOf(url: string): string {
  const u = new URL(url);
  return u.pathname + u.search + u.hash;
}
