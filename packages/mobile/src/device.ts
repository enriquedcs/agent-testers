// Finding, booting and configuring the iOS Simulator / Android emulator, with xcrun simctl and adb.
// Set AGENT_TESTERS_DRY_RUN=1 to print these commands instead of running them (used by tests).
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Persona } from '../../core/src/persona.ts';

export type Platform = 'ios' | 'android';

export interface Device { platform: Platform; id: string; name: string }

const DRY = () => process.env.AGENT_TESTERS_DRY_RUN === '1';
export const dryLog: string[] = [];

function run(cmd: string, args: string[], opts: { timeout?: number; binary?: boolean } = {}): string {
  if (DRY()) { dryLog.push([cmd, ...args].join(' ')); return ''; }
  const out = execFileSync(cmd, args, { timeout: opts.timeout ?? 60000, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 });
  return out.toString('utf8');
}

function tryRun(cmd: string, args: string[], timeout?: number): { ok: boolean; out: string } {
  try { return { ok: true, out: run(cmd, args, { timeout }) }; }
  catch (e: any) { return { ok: false, out: String(e.stderr ?? e.message ?? e) }; }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- iOS ----------

interface Sim { udid: string; name: string; state: string; runtime: string }

function listSims(): Sim[] {
  const json = JSON.parse(run('xcrun', ['simctl', 'list', 'devices', 'available', '-j']) || '{"devices":{}}');
  const sims: Sim[] = [];
  for (const [runtime, list] of Object.entries(json.devices as Record<string, any[]>))
    for (const d of list) sims.push({ udid: d.udid, name: d.name, state: d.state, runtime });
  // Newest runtime first: "...iOS-26-5" sorts after "...iOS-18-0" with numeric compare.
  return sims.sort((a, b) => b.runtime.localeCompare(a.runtime, 'en', { numeric: true }));
}

async function iosDevice(name: string | undefined, id: string | undefined): Promise<Device> {
  if (DRY()) return { platform: 'ios', id: id ?? 'DRY-IOS', name: name ?? 'dry-run iPhone' };
  const sims = listSims();
  let sim = id ? sims.find((s) => s.udid === id) : undefined;
  if (id && !sim) throw new Error(`No available simulator with id ${id} (xcrun simctl list devices available)`);
  if (!sim && name) {
    const named = sims.filter((s) => s.name === name);
    sim = named.find((s) => s.state === 'Booted') ?? named[0];
    if (!sim) throw new Error(`No simulator named "${name}". Available: ${[...new Set(sims.map((s) => s.name))].join(', ')}`);
  }
  if (!sim) sim = sims.find((s) => s.state === 'Booted') ?? sims.find((s) => s.name.startsWith('iPhone'));
  if (!sim) throw new Error('No iOS simulator available. Install one in Xcode > Settings > Components.');
  if (sim.state !== 'Booted') {
    tryRun('xcrun', ['simctl', 'boot', sim.udid]);
    run('xcrun', ['simctl', 'bootstatus', sim.udid, '-b'], { timeout: 300000 });
    tryRun('open', ['-a', 'Simulator']);
  }
  return { platform: 'ios', id: sim.udid, name: `${sim.name} (${sim.runtime.split('.').pop()})` };
}

function iosContentSize(scale: number): string {
  const steps: [number, string][] = [
    [0.85, 'small'], [1.0, 'large'], [1.12, 'extra-large'], [1.25, 'extra-extra-large'], [1.4, 'extra-extra-extra-large'],
    [1.6, 'accessibility-medium'], [1.9, 'accessibility-large'], [2.2, 'accessibility-extra-large'],
    [2.6, 'accessibility-extra-extra-large'], [3.0, 'accessibility-extra-extra-extra-large'],
  ];
  let best = steps[1];
  for (const s of steps) if (Math.abs(s[0] - scale) < Math.abs(best[0] - scale)) best = s;
  return best[1];
}

function applyIos(d: Device, p: Persona): { applied: string[]; notApplied: string[] } {
  const applied: string[] = [], notApplied: string[] = [];
  const ui = (...a: string[]) => tryRun('xcrun', ['simctl', 'ui', d.id, ...a]);
  if (ui('appearance', p.darkMode ? 'dark' : 'light').ok) applied.push(p.darkMode ? 'dark mode' : 'light mode');
  else notApplied.push('appearance');
  const size = iosContentSize(p.textScale);
  if (ui('content_size', size).ok) applied.push(`text size ${size}`); else notApplied.push('text size');
  if (ui('increase_contrast', p.increaseContrast ? 'enabled' : 'disabled').ok) applied.push(`increase contrast ${p.increaseContrast ? 'on' : 'off'}`);
  else notApplied.push('increase contrast (needs Xcode 15+)');
  const [lang, region] = p.locale.split('-');
  const loc = region ? `${lang}_${region}` : lang;
  const a = tryRun('xcrun', ['simctl', 'spawn', d.id, 'defaults', 'write', '-g', 'AppleLanguages', '-array', p.locale, lang]);
  const b = tryRun('xcrun', ['simctl', 'spawn', d.id, 'defaults', 'write', '-g', 'AppleLocale', '-string', loc]);
  if (a.ok && b.ok) applied.push(`locale ${p.locale}`); else notApplied.push('locale');
  const rm = tryRun('xcrun', ['simctl', 'spawn', d.id, 'defaults', 'write', 'com.apple.Accessibility', 'ReduceMotionEnabled', '-bool', String(p.reduceMotion)]);
  if (rm.ok) applied.push(`reduce motion ${p.reduceMotion ? 'on' : 'off'} (best effort)`); else notApplied.push('reduce motion');
  if (p.network !== 'wifi') notApplied.push(`network ${p.network} (the simulator uses the Mac's network; use Network Link Conditioner)`);
  return { applied, notApplied };
}

// ---------- Android ----------

const sdk = () => process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(process.env.HOME ?? '', 'Library/Android/sdk');
const adbBin = () => { const p = join(sdk(), 'platform-tools', 'adb'); return existsSync(p) ? p : 'adb'; };
const emulatorBin = () => { const p = join(sdk(), 'emulator', 'emulator'); return existsSync(p) ? p : 'emulator'; };
export const adb = (serial: string, ...args: string[]) => run(adbBin(), ['-s', serial, ...args]);

function runningEmulators(): { serial: string; avd: string }[] {
  const lines = run(adbBin(), ['devices']).split('\n').slice(1);
  const out: { serial: string; avd: string }[] = [];
  for (const l of lines) {
    const [serial, state] = l.trim().split(/\s+/);
    if (!serial || state !== 'device') continue;
    let avd = '';
    try { avd = adb(serial, 'emu', 'avd', 'name').split('\n')[0].trim(); } catch { /* physical device */ }
    out.push({ serial, avd });
  }
  return out;
}

async function androidDevice(avd: string | undefined, id: string | undefined): Promise<Device> {
  if (DRY()) return { platform: 'android', id: id ?? 'emulator-5554', name: avd ?? 'dry-run Pixel' };
  let list = runningEmulators();
  if (id) {
    const d = list.find((e) => e.serial === id);
    if (!d) throw new Error(`No Android device ${id} in adb devices`);
    return { platform: 'android', id, name: d.avd || id };
  }
  let found = avd ? list.find((e) => e.avd === avd) : list[0];
  if (!found) {
    if (!avd) throw new Error('No Android device running and the persona names no AVD');
    const child = spawn(emulatorBin(), ['-avd', avd, '-no-snapshot-save', '-no-boot-anim'], { detached: true, stdio: 'ignore' });
    child.unref();
    const t0 = Date.now();
    while (!found) {
      if (Date.now() - t0 > 240000) throw new Error(`Emulator ${avd} did not come up in 4 minutes`);
      await sleep(3000);
      list = runningEmulators();
      found = list.find((e) => e.avd === avd);
    }
  }
  const t0 = Date.now();
  while (tryRun(adbBin(), ['-s', found.serial, 'shell', 'getprop', 'sys.boot_completed']).out.trim() !== '1') {
    if (Date.now() - t0 > 240000) throw new Error(`${found.serial} did not finish booting`);
    await sleep(2000);
  }
  return { platform: 'android', id: found.serial, name: found.avd || found.serial };
}

const NET: Record<string, [string, string]> = { wifi: ['full', 'none'], '4g': ['lte', 'none'], '3g': ['umts', 'umts'], edge: ['edge', 'edge'] };

function applyAndroid(d: Device, p: Persona, appId: string): { applied: string[]; notApplied: string[] } {
  const applied: string[] = [], notApplied: string[] = [];
  const sh = (...a: string[]) => tryRun(adbBin(), ['-s', d.id, 'shell', ...a]);
  if (sh('cmd', 'uimode', 'night', p.darkMode ? 'yes' : 'no').ok) applied.push(p.darkMode ? 'dark mode' : 'light mode'); else notApplied.push('appearance');
  if (sh('settings', 'put', 'system', 'font_scale', String(p.textScale)).ok) applied.push(`font scale ${p.textScale}`); else notApplied.push('text size');
  if (sh('settings', 'put', 'secure', 'high_text_contrast_enabled', p.increaseContrast ? '1' : '0').ok) applied.push(`high-contrast text ${p.increaseContrast ? 'on' : 'off'}`);
  else notApplied.push('increase contrast');
  const anim = p.reduceMotion ? '0' : '1';
  const okAnim = ['animator_duration_scale', 'transition_animation_scale', 'window_animation_scale']
    .every((k) => sh('settings', 'put', 'global', k, anim).ok);
  if (okAnim) applied.push(`animations ${p.reduceMotion ? 'off' : 'on'}`); else notApplied.push('reduce motion');
  const loc = sh('cmd', 'locale', 'set-app-locales', appId, '--locales', p.locale);
  if (loc.ok && !/error|unknown|exception/i.test(loc.out)) applied.push(`app locale ${p.locale}`);
  else notApplied.push(`locale (per-app locales need Android 13+)`);
  if (p.network === 'offline') {
    const ok = sh('svc', 'wifi', 'disable').ok && sh('svc', 'data', 'disable').ok;
    (ok ? applied : notApplied).push('network offline');
  } else {
    sh('svc', 'wifi', 'enable'); sh('svc', 'data', 'enable');
    const [speed, delay] = NET[p.network];
    const ok = tryRun(adbBin(), ['-s', d.id, 'emu', 'network', 'speed', speed]).ok && tryRun(adbBin(), ['-s', d.id, 'emu', 'network', 'delay', delay]).ok;
    (ok ? applied : notApplied).push(`network ${p.network}${ok ? '' : ' (emulator console only)'}`);
  }
  return { applied, notApplied };
}

// ---------- both ----------

export async function resolveDevice(platform: Platform, persona: Persona, id?: string): Promise<Device> {
  if (platform === 'ios') return iosDevice(persona.ios?.device, id);
  return androidDevice(persona.android?.avd, id);
}

export function applyPersona(d: Device, p: Persona, appId: string): { applied: string[]; notApplied: string[] } {
  return d.platform === 'ios' ? applyIos(d, p) : applyAndroid(d, p, appId);
}

/** Full-resolution PNG straight from the simulator/emulator. False when it could not be taken. */
export function nativeScreenshot(d: Device, file: string): boolean {
  if (DRY()) return false;
  try {
    if (d.platform === 'ios') run('xcrun', ['simctl', 'io', d.id, 'screenshot', '--type=png', file], { timeout: 20000 });
    else {
      const png = execFileSync(adbBin(), ['-s', d.id, 'exec-out', 'screencap', '-p'], { timeout: 20000, maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
      if (!png.length) return false;
      writeFileSync(file, png);
    }
    return existsSync(file);
  } catch { return false; }
}

/** Is the simulator/emulator itself still up? Used to tell a stale driver from a dead device. */
export function deviceAlive(d: Device): boolean {
  if (DRY()) return true;
  if (d.platform === 'ios') {
    const r = tryRun('xcrun', ['simctl', 'list', 'devices', '-j']);
    return r.ok && r.out.includes(d.id) && new RegExp(`"state"\\s*:\\s*"Booted"[^}]*"udid"\\s*:\\s*"${d.id}"|"udid"\\s*:\\s*"${d.id}"[^}]*"state"\\s*:\\s*"Booted"`).test(r.out);
  }
  return tryRun(adbBin(), ['-s', d.id, 'get-state']).out.trim() === 'device';
}
