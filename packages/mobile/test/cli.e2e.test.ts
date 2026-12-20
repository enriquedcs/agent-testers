// End to end through the real CLI and background session, with a fake `maestro mcp`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, cpSync, chmodSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, '..', 'src', 'cli.ts');
const REPO = join(HERE, '..', '..', '..');

function setup(platform: 'ios' | 'android', extraEnv: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), `at-${platform}-`));
  cpSync(join(REPO, 'personas'), join(root, 'personas'), { recursive: true });
  const bin = join(root, 'fake-maestro.sh');
  writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${join(HERE, 'fake-maestro.ts')}"\n`);
  chmodSync(bin, 0o755);
  const env = {
    ...process.env, MAESTRO_BIN: bin, AGENT_TESTERS_DRY_RUN: '1', FAKE_PLATFORM: platform,
    FAKE_STATE: join(root, 'fake-state.json'), FAKE_LOG: join(root, 'fake.log'), AGENT_TESTERS_RUN: 'test-run', ...extraEnv,
  };
  const cli = (...args: string[]) => {
    const r = spawnSync(process.execPath, [CLI, ...args], { cwd: root, env, encoding: 'utf8', timeout: 60000 });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };
  return { root, cli };
}

const num = (look: string, label: string) => {
  const m = new RegExp(`^\\[(\\d+)\\] \\w+ "${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`, 'm').exec(look);
  assert.ok(m, `"${label}" not in:\n${look}`);
  return m[1];
};

test('iOS: explore Settings > General > About, save a flow that waits out the launch banners', () => {
  const { root, cli } = setup('ios');
  try {
    const start = cli('start', '--persona', 'ana-first-time', '--platform', 'ios', '--app', 'com.apple.Preferences');
    assert.equal(start.code, 0, start.err + start.out);
    assert.match(start.out, /Session ready/);
    assert.match(start.out, /transient: .*Ready for Apple Intelligence/);

    let look = cli('look');
    assert.equal(look.code, 0, look.err);
    assert.ok(!/Ready for Apple Intelligence/.test(look.out), 'banners are gone after settling');
    let r = cli('tap', num(look.out, 'General'));
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /via id "com\.apple\.settings\.general" \(id\)/);

    // Acting without a fresh look is refused.
    r = cli('tap', '1');
    assert.equal(r.code, 1);
    assert.match(r.err, /Run look again/);

    look = cli('look');
    cli('tap', num(look.out, 'About'));
    look = cli('look');
    assert.match(look.out, /"iOS Version, 26\.5"/);

    r = cli('type', num(look.out, 'Device name'), 'Ana’s phone');
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /\$\{TEXT_1\}/);

    r = cli('check', 'visible', 'iOS Version');
    assert.match(r.out, /check passed/);
    r = cli('check', 'visible', 'iPadOS Version');
    assert.equal(r.code, 0);
    assert.match(r.out, /CHECK FAILED/);
    r = cli('bug', 'visible', 'Name', 'Name row shows no value');
    assert.match(r.out, /BUG-1 reported and added to the flow/);

    r = cli('save', 'find-version');
    assert.equal(r.code, 0, r.err);
    r = cli('stop');
    assert.equal(r.code, 0, r.err);

    const dir = join(root, 'runs', 'test-run', 'ana-first-time-ios');
    const flow = readFileSync(join(dir, 'find-version.yaml'), 'utf8');
    assert.match(flow, /^appId: com\.apple\.Preferences\n/);
    assert.match(flow, /notVisible: "Ready for Apple Intelligence"/);
    assert.match(flow, /- tapOn:\n {4}id: "com\.apple\.settings\.general"\n- tapOn:/);
    assert.match(flow, /- inputText: \$\{TEXT_1\}/);
    assert.ok(!flow.includes('Ana’s phone'), 'typed text stays out of the flow');
    assert.match(flow, /- assertVisible: "iOS Version"/);
    assert.ok(!flow.includes('iPadOS'), 'a failed check is not in the flow');
    assert.match(flow, /# BUG-1: Name row shows no value\n- runFlow:/);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'find-version.params.json'), 'utf8')), { TEXT_1: 'Ana’s phone' });

    const report = readFileSync(join(dir, 'report.md'), 'utf8');
    assert.match(report, /^# Ana, first-time user · ios · com\.apple\.Preferences/);
    assert.match(report, /## Findings \(2\)/);
    assert.match(report, /Check failed \| Expected "iPadOS Version" to be visible/);
    assert.match(report, /\[find-version\.yaml\]\(find-version\.yaml\)/);
    assert.ok(readdirSync(dir).some((f) => /^\d{3}\.jpg$/.test(f)), 'screenshots saved');
    const trace = JSON.parse(readFileSync(join(dir, 'find-version.trace.json'), 'utf8'));
    assert.ok(trace.steps.some((s: any) => s.strategy === 'id'));
    assert.equal(cli('sessions').out, 'No live sessions.');
  } finally { cli('stop'); }
});

test('Android: a swipe before the tap is saved as scrollUntilVisible, not a bare scroll', () => {
  const { root, cli } = setup('android');
  try {
    assert.equal(cli('start', '--persona', 'ana-first-time', '--platform', 'android', '--app', 'com.android.settings').code, 0);
    let look = cli('look');
    assert.ok(!/About emulated device/.test(look.out));
    assert.equal(cli('swipe', 'up').code, 0);
    look = cli('look');
    const r = cli('tap', num(look.out, 'About emulated device'));
    assert.match(r.out, /via text "About emulated device" \(text\)/);
    assert.match(cli('check', 'visible', 'Android version').out, /check passed/);
    cli('back');
    cli('save', 'about');
    cli('stop');
    const flow = readFileSync(join(root, 'runs', 'test-run', 'ana-first-time-android', 'about.yaml'), 'utf8');
    assert.match(flow, /- scrollUntilVisible:\n {4}element: "About emulated device"\n {4}direction: DOWN/);
    assert.ok(!/^- swipe:/m.test(flow) && !/^- scroll$/m.test(flow));
    assert.match(flow, /- back\n$/);
  } finally { cli('stop'); }
});

test('a stale driver is detected and maestro mcp is restarted, once, without losing the step', () => {
  // inspect #1 is the warm-up, #2-#6 the launch settle, #7 the look; #8, the re-check right
  // before the tap, fails as "Device became unreachable".
  const { root, cli } = setup('ios', { FAKE_STALE_AT: '8' });
  try {
    assert.equal(cli('start', '--persona', 'ana-first-time', '--platform', 'ios', '--app', 'com.apple.Preferences').code, 0);
    const look = cli('look');
    assert.equal(look.code, 0, look.err);
    const r = cli('tap', num(look.out, 'General'));
    assert.equal(r.code, 0, r.err);
    const pids = new Set(readFileSync(join(root, 'fake.log'), 'utf8').trim().split('\n').map((l) => l.split(' ')[0]));
    assert.equal(pids.size, 2, 'one restart');
    const log = readFileSync(join(root, 'runs', 'test-run', 'ana-first-time-ios', 'session.log'), 'utf8');
    assert.match(log, /driver looks stale .*restarting maestro mcp/);
  } finally { cli('stop'); }
});

test('persona settings are applied with simctl / adb', () => {
  const { root, cli } = setup('android');
  try {
    assert.equal(cli('start', '--persona', 'raul-low-vision', '--platform', 'android', '--app', 'com.android.settings').code, 0);
    cli('stop');
    const report = readFileSync(join(root, 'runs', 'test-run', 'raul-low-vision-android', 'report.md'), 'utf8');
    assert.match(report, /Applied: dark mode, font scale 1\.5, high-contrast text on, animations off, app locale en-US, network 3g/);
    assert.ok(existsSync(join(root, 'runs', 'test-run', 'raul-low-vision-android', 'trace.json')));
  } finally { cli('stop'); }
});
