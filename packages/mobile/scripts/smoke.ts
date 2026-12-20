#!/usr/bin/env node
// Phase 1 smoke test on a Mac, no model involved: drives the CLI through the same task as the
// phase 0 spike (Settings > the software version screen), saves the flow, then replays it with
// plain `maestro test` several times. Phase 0's recorded flows failed this replay on both platforms.
//
//   node packages/mobile/scripts/smoke.ts [ios] [android] [--replays 3] [--ios-device <udid>]
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, '..', 'src', 'cli.ts');
const args = process.argv.slice(2);
const opt = (name: string, def?: string) => { const i = args.indexOf(name); if (i < 0) return def; const v = args[i + 1]; args.splice(i, 2); return v; };
const REPLAYS = Number(opt('--replays', '3'));
const IOS_DEVICE = opt('--ios-device');
const ANDROID_DEVICE = opt('--android-device');
const platforms = args.filter((a) => a === 'ios' || a === 'android');
if (!platforms.length) platforms.push('ios', 'android');
const RUN = `smoke-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}`;

function cli(session: string, ...a: string[]): string {
  const r = spawnSync(process.execPath, [CLI, ...a, ...(a[0] === 'start' ? [] : ['--session', session])], {
    encoding: 'utf8', env: { ...process.env, AGENT_TESTERS_RUN: RUN }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const out = (r.stdout + r.stderr).trim();
  console.log(`  $ agent-testers-mobile ${a.join(' ')}\n${out.split('\n').map((l) => `    ${l}`).join('\n')}`);
  if (r.status !== 0) throw new Error(`${a[0]} failed`);
  return r.stdout;
}

const find = (look: string, label: RegExp): string | null => {
  for (const line of look.split('\n')) {
    const m = /^\[(\d+)\] \w+ "([^"]*)"/.exec(line);
    if (m && label.test(m[2])) return m[1];
  }
  return null;
};

function explore(platform: 'ios' | 'android'): { flow: string; device: string } {
  const session = `default-en-${platform}`;
  const app = platform === 'ios' ? 'com.apple.Preferences' : 'com.android.settings';
  const device = platform === 'ios' ? IOS_DEVICE : ANDROID_DEVICE;
  cli(session, 'start', '--persona', 'default-en', '--platform', platform, '--app', app, ...(device ? ['--device', device] : []));
  try {
    const path = platform === 'ios'
      ? [/^General$/, /^About$/]
      : [/^About (emulated device|phone)$/];
    for (const label of path) {
      let look = cli(session, 'look');
      for (let i = 0; !find(look, label) && i < 6; i++) { cli(session, 'swipe', 'up'); look = cli(session, 'look'); }
      const n = find(look, label);
      if (!n) throw new Error(`${label} not found`);
      cli(session, 'tap', n);
    }
    cli(session, 'look');
    cli(session, 'check', 'visible', platform === 'ios' ? 'iOS Version' : 'Android version');
    const saved = cli(session, 'save', 'smoke-version');
    const flow = /saved (\S+\.yaml)/.exec(saved)![1];
    const dev = /--device (\S+)/.exec(saved)![1];
    return { flow, device: dev };
  } finally {
    cli(session, 'stop');
  }
}

const results: string[] = [];
for (const p of platforms as ('ios' | 'android')[]) {
  console.log(`\n== ${p}: explore with the CLI`);
  let flow: string, device: string;
  try { ({ flow, device } = explore(p)); }
  catch (e) { results.push(`${p}: exploration FAILED (${(e as Error).message})`); continue; }
  console.log(`\n== ${p}: replay ${flow} ${REPLAYS} times with plain maestro test`);
  let pass = 0;
  for (let i = 1; i <= REPLAYS; i++) {
    const r = spawnSync(process.env.MAESTRO_BIN || 'maestro', ['--device', device, 'test', flow], { stdio: 'inherit' });
    if (r.status === 0) pass++;
    console.log(`  replay ${i}: ${r.status === 0 ? 'PASS' : 'FAIL'}`);
  }
  results.push(`${p}: ${pass}/${REPLAYS} replays passed (${flow})`);
}
console.log(`\n== Summary (run ${RUN})\n${results.join('\n')}`);
process.exit(results.every((r) => new RegExp(`${REPLAYS}/${REPLAYS}`).test(r)) ? 0 : 1);
