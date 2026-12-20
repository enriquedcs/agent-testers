import assert from "node:assert/strict";
import { test } from "node:test";
import { compile } from "../src/compile.ts";
import { TRACE_SCHEMA, locatorCode, type Trace } from "../src/trace.ts";

const trace: Trace = {
  schema: TRACE_SCHEMA,
  name: "sign-up",
  persona: { id: "ana", locale: "es-MX", darkMode: true, reduceMotion: true, increaseContrast: true },
  device: "iPhone 15",
  browser: "webkit",
  start: "http://localhost:3000/home?x=1",
  steps: [
    { do: "tap", target: { by: "role", role: "link", name: "Sign up" }, why: "wants news" },
    { do: "type", target: { by: "label", value: "Email" }, text: { param: "TEXT_1" } },
    { do: "type", target: { by: "label", value: "Password" }, text: { secret: "PW" } },
    { do: "select", target: { by: "role", role: "combobox", name: "Country" }, option: "México" },
    { do: "swipe", dir: "down" },
    { do: "press", key: "Enter" },
    { do: "goto", path: "/done" },
    { do: "check", check: { kind: "visible", text: "Welcome" } },
    { do: "check", check: { kind: "hidden", text: "Error" } },
    { do: "check", check: { kind: "url", path: "/done" } },
    { do: "check", check: { kind: "title", text: "Done" }, bug: "title is wrong" },
  ],
};

test("a trace compiles to a Playwright test with the persona's settings", () => {
  const spec = compile(trace, "sign-up.params.json");
  assert.match(spec, /devices\["iPhone 15"\]/);
  assert.match(spec, /browserName: "webkit", locale: "es-MX", colorScheme: "dark", reducedMotion: "reduce", contrast: "more"/);
  assert.match(spec, /getByRole\("link", \{ name: "Sign up", exact: true \}\)\.click\(\);  \/\/ wants news/);
  assert.match(spec, /fill\(param\("TEXT_1"\)\)/);
  assert.match(spec, /fill\(secret\("PW"\)\)/);
  assert.match(spec, /selectOption\(\{ label: "México" \}\)/);
  assert.match(spec, /await swipe\(page, "down"\)/);
  assert.match(spec, /toHaveCount\(0\)/);
  assert.match(spec, /knownBug\("title is wrong"/);
  assert.match(spec, /sign-up\.params\.json/);
  // Every action is followed by the same settle wait as during exploration
  const actions = spec.split("\n").filter((l) => /^\s+await (.*\.(click|fill|selectOption)\(|swipe\(page|page\.keyboard\.press|page\.goto\(url)/.test(l)).length;
  const settles = spec.split("\n").filter((l) => /^\s+await settle\(page\);$/.test(l)).length;
  assert.equal(settles, actions + 1, spec);
});

test("a target inside a box with a text", () => {
  const code = locatorCode({ by: "role", role: "button", name: "Rent", within: { css: "div.bike", text: "Cargo bike" } });
  assert.equal(code, 'page.locator("div.bike").filter({ has: page.getByText("Cargo bike", { exact: true }) }).getByRole("button", { name: "Rent", exact: true })');
});
