/**
 * End to end, as a tester agent would do it: explore the demo site through the CLI, save two
 * paths, and check that each saved test replays with no model, several times. The demo site
 * has the traps that broke replay in the mobile spike: a banner that pushes the page down
 * after the first paint, a list that loads late in a random order, an answer that comes late.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const OUT = mkdtempSync(join(tmpdir(), "at-web-"));
const { NODE_TEST_CONTEXT, ...parentEnv } = process.env;
const env = { ...parentEnv, AT_OUT: OUT, AT_PERSONAS: fileURLToPath(new URL("./personas/", import.meta.url)) };
const SERVE = fileURLToPath(new URL("./serve.ts", import.meta.url));
// The site runs in its own process: the CLI calls below block this one
let server: ChildProcess;
const site = { url: "" };

function at(...args: string[]): string {
  const r = spawnSync(process.execPath, [CLI, ...args], { env, encoding: "utf8", timeout: 120_000 });
  if (r.status !== 0) throw new Error(`at-web ${args.join(" ")} failed:\n${r.stdout}${r.stderr}`);
  return r.stdout;
}

/** The number of the first line of the screen list that matches. */
function find(screen: string, re: RegExp): string {
  const line = screen.split("\n").find((l) => /^\[\d+\]/.test(l) && re.test(l));
  assert.ok(line, `no element matches ${re} in:\n${screen}`);
  return line.match(/^\[(\d+)\]/)![1];
}

before(async () => {
  server = spawn(process.execPath, [SERVE, "0"], { stdio: ["ignore", "pipe", "inherit"] });
  site.url = await new Promise<string>((done) => server.stdout!.on("data", (d) => done(String(d).match(/on (\S+)/)![1])));
});

after(() => {
  spawnSync(process.execPath, [CLI, "stop", "--all"], { env });
  server.kill();
  rmSync(OUT, { recursive: true, force: true });
});

test("rent a bike: a button among equals, a check and a known bug", { timeout: 180_000 }, () => {
  at("start", site.url, "--as", "tester", "--run", "e2e");
  // Wait for the late list, as a tester would by looking again
  let screen = "";
  for (let i = 0; i < 10 && !/button "Rent"/.test(screen); i++) screen = at("look", "--as", "tester");
  const lines = screen.split("\n");
  const rent = lines.findIndex((l) => /button "Rent"/.test(l));
  const bike = lines.slice(0, rent).reverse().find((l) => /text "(City|Mountain|Cargo) bike"$/.test(l))!.match(/"(.*)"/)![1];
  const tapped = at("tap", find(screen, /button "Rent"/), "--as", "tester");
  assert.match(tapped, new RegExp(`tapped button "Rent" in the div\\.bike with "${bike}"`));
  at("check", "visible", `${bike} added to your cart`, "--as", "tester");
  assert.throws(() => at("check", "visible", "Cart (1)", "--as", "tester"), /does not hold now/);
  at("bug", "visible", "Cart (1)", "cart counter stays at 0", "--as", "tester");
  const saved = at("save", "rent-a-bike", "--as", "tester");
  assert.match(saved, /replay with no model: passed/);
  const dir = join(OUT, "e2e", "tester-web");
  const spec = readFileSync(join(dir, "rent-a-bike.spec.ts"), "utf8");
  assert.match(spec, /knownBug\("cart counter stays at 0"/);
  assert.doesNotMatch(spec, /\.nth\(/, "the Rent button is found by its card, not by its order");
  assert.ok(existsSync(join(dir, "001.png")));
});

test("book a ride on a phone: type, select, checkbox, late answer", { timeout: 180_000 }, () => {
  let screen = at("start", site.url, "--as", "phone", "--run", "e2e");
  screen = at("tap", find(screen, /link "Book a ride"/), "--as", "phone");
  screen = at("type", find(screen, /textbox "Your name"/), "Ana", "--as", "phone");
  screen = at("select", find(screen, /combobox "Pickup station"/), "Harbour", "--as", "phone");
  screen = at("tap", find(screen, /checkbox "I accept/), "--as", "phone");
  screen = at("tap", find(screen, /button "Book"/), "--as", "phone");
  at("check", "visible", "Thanks, Ana! Your bike waits at Harbour.", "--as", "phone");
  at("check", "url", "/book.html", "--as", "phone");
  const saved = at("save", "book-a-ride", "--as", "phone");
  assert.match(saved, /replay with no model: passed/);
  const dir = join(OUT, "e2e", "phone-web");
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "book-a-ride.params.json"), "utf8")), { TEXT_1: "Ana" });
  const trace = JSON.parse(readFileSync(join(dir, "book-a-ride.trace.json"), "utf8"));
  assert.ok(!JSON.stringify(trace.steps).includes('"Ana"') || trace.steps.every((s: any) => s.do !== "type" || "param" in s.text));
});

test("a stale element number is refused, nothing is recorded", { timeout: 60_000 }, () => {
  const screen = at("start", site.url, "--as", "tester", "--run", "e2e-stale");
  const loading = screen.split("\n").find((l) => /text "Loading bikes\.\.\."/.test(l));
  if (!loading) return; // the list was already there: nothing to test on this machine
  spawnSync("sleep", ["1"]);
  const out = at("tap", loading.match(/^\[(\d+)\]/)![1], "--as", "tester");
  assert.match(out, /element \d+ is gone\. Nothing was done/);
  assert.throws(() => at("save", "nothing", "--as", "tester"), /no step yet/);
});

test("the saved paths replay with no model, again and again", { timeout: 300_000 }, () => {
  const out = at("replay", join(OUT, "e2e"), "--repeat", "5");
  assert.match(out, /tester-web: 1 path\(s\) passed/);
  assert.match(out, /phone-web: 1 path\(s\) passed/);
});
