// One exploration session: one persona on one device, driven through a persistent `maestro mcp`.
// Every action picks a selector, checks it on a fresh read of the screen right before acting,
// runs it, and appends the replayable step to the current path.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Persona } from '../../core/src/persona.ts';
import { newReport, writeReport, type ReportModel, type FindingKind } from '../../core/src/report.ts';
import { MaestroMcp, McpError } from './mcp.ts';
import { type Device, applyPersona, nativeScreenshot, deviceAlive } from './device.ts';
import { type Screen, type Entry, parseScreen, buildEntries, formatEntry, signature, vanishedLabels, center } from './hierarchy.ts';
import { type Choice, chooseSelector, resolve, describeSelector } from './selector.ts';
import { type FlowStep, type Direction, stepYaml, renderFlow } from './flow.ts';

export interface SessionOptions {
  persona: Persona;
  device: Device;
  appId: string;
  runDir: string;
  runName: string;
  maestroBin?: string;
  log?: (line: string) => void;
}

interface TraceEntry {
  n: number;
  command: string;
  at: string;
  ms: number;
  ok: boolean;
  element?: string;
  selector?: string;
  strategy?: string;
  yaml?: string;
  error?: string;
  screenshot?: string;
  restarts?: number;
}

export class CommandError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pad3 = (n: number) => String(n).padStart(3, '0');

export class Session {
  readonly o: SessionOptions;
  readonly mcp: MaestroMcp;
  readonly report: ReportModel;
  private stepNo = 0;
  private screen: Screen | null = null;
  private entries: Entry[] = [];
  private lookStep = 0;
  /** Steps of the current path, from its launchApp. */
  private path: FlowStep[] = [];
  private pathTrace: TraceEntry[] = [];
  private trace: TraceEntry[] = [];
  private params: Record<string, string> = {};
  private textVars = 0;
  private bugs = 0;
  private a11yFlagged = new Set<string>();

  constructor(o: SessionOptions) {
    this.o = o;
    this.mcp = new MaestroMcp(o.maestroBin, o.log);
    this.report = newReport({
      persona: { id: o.persona.id, name: o.persona.name, goal: o.persona.goal },
      platform: o.device.platform, app: o.appId, device: o.device.name, run: o.runName,
      started: new Date().toISOString().replace('T', ' ').slice(0, 16), applied: [], notApplied: [],
    });
  }

  get platform() { return this.o.device.platform; }

  // ---------- driver plumbing ----------

  /** Runs `fn`; on a stale driver, restarts `maestro mcp` once and tries again. */
  private async driver<T>(what: string, fn: () => Promise<T>): Promise<T> {
    try { return await fn(); }
    catch (e) {
      if (!(e instanceof McpError) || !e.stale) throw e;
      this.o.log?.(`${what}: driver looks stale (${e.message.split('\n')[0]}), restarting maestro mcp`);
      if (!deviceAlive(this.o.device)) throw new CommandError(`The device ${this.o.device.name} is not running any more. Boot it and run start again.`);
      await this.mcp.restart();
      try { return await fn(); }
      catch (e2) {
        if (e2 instanceof McpError && e2.stale)
          throw new CommandError(`Maestro lost the device twice (${e2.message.split('\n')[0]}). ` +
            (this.platform === 'ios' ? 'Try another simulator (start --device <udid>), or erase this one: xcrun simctl shutdown <udid> && xcrun simctl erase <udid>.' : 'Restart the emulator.'));
        throw e2;
      }
    }
  }

  private async inspect(): Promise<Screen> {
    const r = await this.driver('inspect_screen', () => this.mcp.call('inspect_screen', { device_id: this.o.device.id }, 60000));
    return parseScreen(r.text, this.platform);
  }

  private async runYaml(yaml: string, env?: Record<string, string>, timeoutMs = 120000): Promise<void> {
    const doc = `appId: ${this.o.appId}\n---\n${yaml}\n`;
    const args: Record<string, unknown> = { device_id: this.o.device.id, yaml: doc };
    if (env && Object.keys(env).length) args.env = env;
    await this.driver('run', () => this.mcp.call('run', args, timeoutMs));
  }

  private async screenshot(n: number): Promise<string | undefined> {
    const png = join(this.o.runDir, `${pad3(n)}.png`);
    if (nativeScreenshot(this.o.device, png)) return `${pad3(n)}.png`;
    try {
      const r = await this.driver('take_screenshot', () => this.mcp.call('take_screenshot', { device_id: this.o.device.id }, 60000));
      const img = r.images[0];
      if (!img) return undefined;
      const name = `${pad3(n)}.${img.mimeType.includes('png') ? 'png' : 'jpg'}`;
      writeFileSync(join(this.o.runDir, name), Buffer.from(img.data, 'base64'));
      return name;
    } catch { return undefined; }
  }

  private record(t: Omit<TraceEntry, 'n' | 'at'> & { n?: number }, detail?: string): TraceEntry {
    const entry: TraceEntry = { n: t.n ?? ++this.stepNo, at: new Date().toISOString(), ...t } as TraceEntry;
    if (this.mcp.restarts) entry.restarts = this.mcp.restarts;
    this.trace.push(entry);
    this.pathTrace.push(entry);
    this.report.steps.push({ n: entry.n, command: entry.command, ok: entry.ok, detail: detail ?? entry.error, screenshot: entry.screenshot, ms: entry.ms });
    this.flush();
    return entry;
  }

  private finding(kind: FindingKind, summary: string, step?: number, screenshot?: string, assertion?: string) {
    this.report.findings.push({ n: this.report.findings.length + 1, kind, summary, step, screenshot, assertion });
  }

  flush() {
    writeReport(this.o.runDir, this.report);
    writeFileSync(join(this.o.runDir, 'trace.json'), JSON.stringify({ persona: this.o.persona, device: this.o.device, app: this.o.appId, steps: this.trace }, null, 2));
  }

  // ---------- commands ----------

  async open(): Promise<string> {
    mkdirSync(this.o.runDir, { recursive: true });
    await this.mcp.start();
    const { applied, notApplied } = applyPersona(this.o.device, this.o.persona, this.o.appId);
    this.report.applied = applied;
    this.report.notApplied = notApplied;
    // The first call on a new iOS Simulator starts Maestro's XCTest driver and can fail once.
    for (let attempt = 1; ; attempt++) {
      try { await this.inspect(); break; }
      catch (e) {
        if (attempt >= 3) throw e;
        this.o.log?.(`warm-up attempt ${attempt} failed: ${(e as Error).message.split('\n')[0]}`);
        await sleep(3000);
        if (e instanceof McpError) await this.mcp.restart();
      }
    }
    const out = await this.launch();
    return [
      `Session ready: ${this.o.persona.id} on ${this.o.device.name} (${this.platform}), app ${this.o.appId}`,
      `Run folder: ${this.o.runDir}`,
      applied.length ? `Persona applied: ${applied.join(', ')}` : '',
      notApplied.length ? `Not applied: ${notApplied.join(', ')}` : '',
      out,
    ].filter(Boolean).join('\n');
  }

  async look(): Promise<string> {
    const t0 = performance.now();
    const screen = await this.inspect();
    const n = ++this.stepNo;
    const shot = await this.screenshot(n);
    this.screen = screen;
    this.entries = buildEntries(screen);
    this.lookStep = n;
    const lines = this.entries.map(formatEntry);
    this.record({ n, command: 'look', ms: performance.now() - t0, ok: true, screenshot: shot }, `${this.entries.length} elements`);
    const head = `screen ${n} · ${screen.width}x${screen.height}${shot ? ` · screenshot ${join(this.o.runDir, shot)}` : ''}`;
    return [head, ...(lines.length ? lines : ['(no elements: the screen may still be loading; run look again)'])].join('\n');
  }

  private entry(nArg: string): Entry {
    if (!this.screen) throw new CommandError('Run look first.');
    if (!this.lookStep) throw new CommandError('The screen changed since the last look. Run look again.');
    const k = Number(nArg);
    const e = this.entries[k - 1];
    if (!Number.isInteger(k) || !e) throw new CommandError(`No element ${nArg}. The last look listed 1 to ${this.entries.length}.`);
    return e;
  }

  /**
   * Finds the element again on a fresh read, waits until it stops moving, and picks the selector
   * on that read. This is the check that phase 0 was missing: the iOS Settings list reflowed
   * between "look" and "tap" and the tap landed one row off.
   */
  private async reresolve(e: Entry): Promise<{ screen: Screen; entry: Entry; choice: Choice }> {
    const want = { label: e.label, id: e.id, c: center(e.bounds) };
    const find = (s: Screen): { entry: Entry; entries: Entry[] } | null => {
      const entries = buildEntries(s);
      const same = entries.filter((x) => x.label === want.label && x.id === want.id && x.kind === e.kind);
      if (!same.length) return null;
      same.sort((a, b) => {
        const ca = center(a.bounds), cb = center(b.bounds);
        return Math.hypot(ca.x - want.c.x, ca.y - want.c.y) - Math.hypot(cb.x - want.c.x, cb.y - want.c.y);
      });
      return { entry: same[0], entries };
    };
    let prevBounds = e.bounds;
    for (let i = 0; i < 8; i++) {
      const s = await this.inspect();
      const hit = find(s);
      if (!hit) throw new CommandError(`Element [${e.n}] ${JSON.stringify(e.label)} is no longer on screen. Run look again.`);
      const b = hit.entry.bounds;
      const still = b.x1 === prevBounds.x1 && b.y1 === prevBounds.y1 && b.x2 === prevBounds.x2 && b.y2 === prevBounds.y2;
      if (still) {
        const choice = chooseSelector(s, hit.entry, hit.entries);
        // chooseSelector only returns a non-point selector that resolves to exactly this element.
        if (choice.node != null) {
          const r = resolve(s, choice.selector);
          if (r.length !== 1 || r[0] !== choice.node) throw new CommandError(`Selector check failed for [${e.n}]. Run look again.`);
        }
        return { screen: s, entry: hit.entry, choice };
      }
      prevBounds = b;
      await sleep(500);
    }
    throw new CommandError(`Element [${e.n}] ${JSON.stringify(e.label)} keeps moving (animation or loading). Wait, then run look again.`);
  }

  private flagPoint(e: Entry, step: number) {
    const key = `${e.label}|${e.id}`;
    if (this.a11yFlagged.has(key)) return;
    this.a11yFlagged.add(key);
    this.finding('a11y', `${e.kind} ${e.label ? JSON.stringify(e.label) : 'with no label'} has no unique text or id; the flow taps it by screen position, which breaks on other screen sizes`, step, this.report.steps.find((s) => s.n === this.lookStep)?.screenshot);
  }

  private invalidate() { this.lookStep = 0; }

  async tap(nArg: string): Promise<string> {
    const t0 = performance.now();
    const e = this.entry(nArg);
    const { entry, choice } = await this.reresolve(e);
    const step: FlowStep = { kind: 'tap', selector: choice.selector };
    const yaml = stepYaml(step);
    const what = `[${e.n}] ${entry.kind} ${JSON.stringify(entry.label)}`;
    try { await this.runYaml(yaml); }
    catch (err) {
      this.invalidate();
      this.record({ command: `tap ${nArg}`, ms: performance.now() - t0, ok: false, element: what, selector: describeSelector(choice.selector), strategy: choice.strategy, yaml, error: (err as Error).message.slice(0, 500) });
      throw new CommandError(`tap failed: ${(err as Error).message.split('\n')[0]}`);
    }
    this.invalidate();
    this.path.push(step);
    const rec = this.record({ command: `tap ${nArg}`, ms: performance.now() - t0, ok: true, element: what, selector: describeSelector(choice.selector), strategy: choice.strategy, yaml },
      `${what} via ${describeSelector(choice.selector)}`);
    if (choice.strategy === 'point') this.flagPoint(entry, rec.n);
    return `tapped ${what} via ${describeSelector(choice.selector)} (${choice.strategy})`;
  }

  async type(nArg: string, text: string): Promise<string> {
    const t0 = performance.now();
    const e = this.entry(nArg);
    const { entry, choice } = await this.reresolve(e);
    const variable = `TEXT_${++this.textVars}`;
    const step: FlowStep = { kind: 'type', selector: choice.selector, variable };
    const yaml = stepYaml(step);
    const what = `[${e.n}] ${entry.kind} ${JSON.stringify(entry.label)}`;
    try { await this.runYaml(yaml, { [variable]: text }); }
    catch (err) {
      this.invalidate();
      this.record({ command: `type ${nArg}`, ms: performance.now() - t0, ok: false, element: what, yaml, error: (err as Error).message.slice(0, 500) });
      throw new CommandError(`type failed: ${(err as Error).message.split('\n')[0]}`);
    }
    this.invalidate();
    this.params[variable] = text;
    this.path.push(step);
    const rec = this.record({ command: `type ${nArg} \${${variable}}`, ms: performance.now() - t0, ok: true, element: what, selector: describeSelector(choice.selector), strategy: choice.strategy, yaml },
      `${what} via ${describeSelector(choice.selector)}, text stored as \${${variable}}`);
    if (choice.strategy === 'point') this.flagPoint(entry, rec.n);
    return `typed into ${what} via ${describeSelector(choice.selector)}; the flow uses \${${variable}}`;
  }

  async swipe(dir: string): Promise<string> {
    const d = dir.toLowerCase() as Direction;
    if (!['up', 'down', 'left', 'right'].includes(d)) throw new CommandError('swipe takes up, down, left or right (the way the finger moves: up scrolls the list down).');
    const t0 = performance.now();
    const step: FlowStep = { kind: 'swipe', direction: d };
    const yaml = stepYaml(step);
    await this.runYaml(yaml);
    this.invalidate();
    this.path.push(step);
    this.record({ command: `swipe ${d}`, ms: performance.now() - t0, ok: true, yaml });
    return `swiped ${d}`;
  }

  async back(): Promise<string> {
    const t0 = performance.now();
    const step: FlowStep = { kind: 'back', platform: this.platform };
    const yaml = stepYaml(step);
    await this.runYaml(yaml);
    this.invalidate();
    this.path.push(step);
    this.record({ command: 'back', ms: performance.now() - t0, ok: true, yaml });
    return this.platform === 'ios' ? 'went back (edge swipe; if the screen has a Back button, tap it instead)' : 'pressed back';
  }

  /** Launches the app fresh and waits until the screen stops changing. Starts a new path. */
  async launch(): Promise<string> {
    const t0 = performance.now();
    await this.runYaml(stepYaml({ kind: 'launch', appId: this.o.appId, transient: [] }), undefined, 180000);
    const first = await this.inspect();
    // Settled = three reads in a row, 700 ms apart, with the same elements in the same places.
    let last = first, same = 0, stable = false;
    const until = Date.now() + 10000;
    while (Date.now() < until) {
      await sleep(700);
      const next = await this.inspect();
      same = signature(next) === signature(last) ? same + 1 : 0;
      last = next;
      if (same >= 2) { stable = true; break; }
    }
    const transient = vanishedLabels(first, last);
    const step: FlowStep = { kind: 'launch', appId: this.o.appId, transient };
    this.path = [step];
    this.pathTrace = [];
    this.invalidate();
    const yaml = stepYaml(step);
    const settled = performance.now() - t0;
    this.record({ command: 'launch', ms: settled, ok: true, yaml },
      `${stable ? 'settled' : 'still changing after 10 s'}${transient.length ? `; waits for these to go away on replay: ${transient.map((t) => JSON.stringify(t)).join(', ')}` : ''}`);
    return `launched ${this.o.appId} (${(settled / 1000).toFixed(1)} s${stable ? '' : ', screen still changing'})${transient.length ? `; transient: ${transient.join(', ')}` : ''}. Run look.`;
  }

  async check(mode: string, text: string): Promise<string> {
    if (mode !== 'visible' && mode !== 'hidden') throw new CommandError('check takes visible or hidden, then the text: check visible "Saved"');
    if (!text) throw new CommandError('check needs the exact text, as look printed it');
    const t0 = performance.now();
    const step: FlowStep = { kind: 'assert', visible: mode === 'visible', text };
    const yaml = stepYaml(step);
    try { await this.runYaml(yaml, undefined, 60000); }
    catch (err) {
      if (err instanceof CommandError) throw err;
      const n = ++this.stepNo;
      const shot = await this.screenshot(n);
      this.finding('check-failed', `Expected ${JSON.stringify(text)} to be ${mode}`, n, shot, `${mode} "${text}"`);
      this.record({ n, command: `check ${mode} "${text}"`, ms: performance.now() - t0, ok: false, yaml, screenshot: shot, error: (err as Error).message.slice(0, 300) },
        `check failed, reported as a finding`);
      return `CHECK FAILED: ${JSON.stringify(text)} is not ${mode}. Reported as finding ${this.report.findings.length}; not added to the flow.`;
    }
    this.path.push(step);
    this.record({ command: `check ${mode} "${text}"`, ms: performance.now() - t0, ok: true, yaml });
    return `check passed: ${JSON.stringify(text)} is ${mode}; added to the flow`;
  }

  /** bug "description"  or  bug visible|hidden "text" "description" */
  async bug(args: string[]): Promise<string> {
    let mode: string | undefined, text: string | undefined, description: string;
    if ((args[0] === 'visible' || args[0] === 'hidden') && args.length >= 3) [mode, text, description] = [args[0], args[1], args.slice(2).join(' ')];
    else description = args.join(' ');
    if (!description) throw new CommandError('bug needs a description: bug "Save button does nothing"  or  bug visible "Error 500" "Saving fails"');
    const t0 = performance.now();
    const n = ++this.stepNo;
    const shot = await this.screenshot(n);
    const id = `BUG-${++this.bugs}`;
    let holds = false;
    if (mode && text) {
      try { await this.runYaml(stepYaml({ kind: 'assert', visible: mode === 'visible', text }), undefined, 30000); holds = true; }
      catch (err) { if (err instanceof CommandError) throw err; }
    }
    this.finding('bug', `${id}: ${description}`, n, shot, holds ? `${mode} "${text}"` : undefined);
    let yaml: string | undefined;
    if (holds) {
      const step: FlowStep = { kind: 'bug', id, visible: mode === 'visible', text: text!, description };
      yaml = stepYaml(step);
      this.path.push(step);
    }
    this.record({ n, command: `bug${mode ? ` ${mode} "${text}"` : ''}`, ms: performance.now() - t0, ok: true, screenshot: shot, yaml }, `${id}: ${description}`);
    if (mode && !holds) return `${id} reported, but ${JSON.stringify(text)} is not ${mode} right now, so it was not added to the flow. Use the exact text from look.`;
    return `${id} reported${holds ? ' and added to the flow (replay shows whether it is still present)' : ''}`;
  }

  async save(name: string): Promise<string> {
    const safe = (name || '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');
    if (!safe) throw new CommandError('save needs a name: save find-version');
    if (this.path[0]?.kind !== 'launch') throw new CommandError('Nothing to save yet: run launch first.');
    const flowFile = `${safe}.yaml`;
    const yaml = renderFlow(this.o.appId, this.path, `${this.o.persona.id} ${this.platform}: ${safe}`);
    writeFileSync(join(this.o.runDir, flowFile), yaml);
    const used = Object.fromEntries(Object.entries(this.params).filter(([k]) => yaml.includes(`\${${k}}`)));
    writeFileSync(join(this.o.runDir, `${safe}.params.json`), JSON.stringify(used, null, 2) + '\n');
    writeFileSync(join(this.o.runDir, `${safe}.trace.json`), JSON.stringify({
      persona: this.o.persona.id, platform: this.platform, device: this.o.device, app: this.o.appId, flow: flowFile, steps: this.pathTrace,
    }, null, 2));
    const existing = this.report.flows.find((f) => f.name === safe);
    const steps = this.path.length;
    if (existing) existing.steps = steps; else this.report.flows.push({ name: safe, file: flowFile, steps });
    this.flush();
    const rel = relative(process.cwd(), join(this.o.runDir, flowFile));
    return `saved ${rel} (${steps} steps). Replay with no model: maestro --device ${this.o.device.id} test ${rel}${Object.keys(used).length ? ' ' + Object.keys(used).map((k) => `-e ${k}=...`).join(' ') : ''}`;
  }

  async close(): Promise<string> {
    this.flush();
    this.mcp.stop();
    const reportPath = join(this.o.runDir, 'report.md');
    return `stopped. Report: ${existsSync(reportPath) ? reportPath : '(none)'}${this.path.length > 1 && !this.report.flows.length ? '\nNote: no path was saved.' : ''}`;
  }
}
