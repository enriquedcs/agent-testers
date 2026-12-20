#!/usr/bin/env node
// Phase 0: how fast can an agent act through Maestro?
// Starts `maestro mcp`, finds the booted iOS Simulator and Android emulator, and times the
// calls an agent makes on every step: read the screen, take a screenshot, run one command.
// Uses each platform's built-in Settings app, so no app build is needed.
//
//   node spike/mcp-latency.mjs [--rounds 10] [--out spike-results/latency.json]
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const ROUNDS = Number(opt('--rounds', 10));
const OUT = opt('--out', 'spike-results/latency.json');
const MAESTRO = process.env.MAESTRO_BIN || 'maestro';
const SETTINGS = { ios: 'com.apple.Preferences', android: 'com.android.settings' };

// --- minimal MCP client over stdio (newline-delimited JSON-RPC) ---
const server = spawn(MAESTRO, ['mcp', '--no-viewer'], { stdio: ['pipe', 'pipe', 'pipe'] });
server.stderr.on('data', () => {}); // Maestro logs there
server.on('exit', (code) => { if (!done) { console.error(`maestro mcp exited (${code})`); process.exit(1); } });
let done = false, nextId = 1, buf = '';
const pending = new Map();
server.stdout.on('data', (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
    if (!line) continue;
    let msg; try { msg = JSON.parse(line); } catch { continue; }
    const p = pending.get(msg.id);
    if (p) { pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result); }
  }
});
const send = (obj) => server.stdin.write(JSON.stringify(obj) + '\n');
const request = (method, params, timeoutMs = 120000) => new Promise((resolve, reject) => {
  const id = nextId++;
  const t = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, timeoutMs);
  pending.set(id, { resolve: (r) => { clearTimeout(t); resolve(r); }, reject: (e) => { clearTimeout(t); reject(e); } });
  send({ jsonrpc: '2.0', id, method, params });
});
async function tool(name, args) {
  const t0 = performance.now();
  const res = await request('tools/call', { name, arguments: args });
  const ms = performance.now() - t0;
  const text = (res.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  if (res.isError) throw new Error(`${name}: ${text.slice(0, 300)}`);
  return { ms, text, res };
}

// One retry after a pause: the first calls on a new iOS Simulator start Maestro's XCTest
// driver, which can drop the connection once. Every failure is counted, not fatal.
async function timed(name, args, errors) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try { return (await tool(name, args)).ms; }
    catch (e) {
      errors.push({ tool: name, attempt, error: e.message.slice(0, 300) });
      console.warn(`  ${name} failed (attempt ${attempt}): ${e.message.split('\n')[0].slice(0, 160)}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  return null;
}

// The same screenshot taken without Maestro, to compare (the CLI could take it this way).
function nativeScreenshotMs(platform, id) {
  const sdk = process.env.ANDROID_HOME || `${process.env.HOME}/Library/Android/sdk`;
  const t0 = performance.now();
  try {
    if (platform === 'ios') execFileSync('xcrun', ['simctl', 'io', id, 'screenshot', '/tmp/agent-testers-shot.png'], { stdio: 'ignore' });
    else execFileSync(`${sdk}/platform-tools/adb`, ['-s', id, 'exec-out', 'screencap', '-p'], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 });
  } catch { return null; }
  return performance.now() - t0;
}

const stats = (xs) => {
  xs = xs.filter((x) => x != null);
  if (!xs.length) return { n: 0 };
  const s = [...xs].sort((a, b) => a - b), q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, median_ms: Math.round(q(0.5)), p90_ms: Math.round(q(0.9)), max_ms: Math.round(s[s.length - 1]) };
};

async function main() {
  await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'agent-testers-spike', version: '0.0.0' } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });

  const { text } = await tool('list_devices', {});
  const devices = (JSON.parse(text).devices || []).filter((d) => d.connected);
  const pick = (platform) => devices.find((d) => d.platform === platform);
  const targets = ['ios', 'android'].map((p) => [p, pick(p)]).filter(([, d]) => d);
  if (!targets.length) throw new Error('No booted device. Run: bash spike/boot-devices.sh');
  for (const p of ['ios', 'android']) if (!pick(p)) console.warn(`warning: no booted ${p} device, skipping it`);

  const result = { date: new Date().toISOString(), rounds: ROUNDS, platforms: {} };
  for (const [platform, dev] of targets) {
    console.log(`\n${platform}: ${dev.name} (${dev.device_id})`);
    const id = dev.device_id;
    const errors = [];
    const appYaml = (cmd) => `appId: ${SETTINGS[platform]}\n---\n${cmd}`;
    const launchMs = await timed('run', { device_id: id, yaml: appYaml('- launchApp:\n    stopApp: true') }, errors);
    await timed('inspect_screen', { device_id: id }, errors); // warm-up, not counted
    const t = { inspect_screen: [], take_screenshot: [], native_screenshot: [], run_one_command: [] };
    let elements = 0;
    for (let i = 0; i < ROUNDS; i++) {
      const ins = await tool('inspect_screen', { device_id: id }).catch((e) => { errors.push({ tool: 'inspect_screen', error: e.message.slice(0, 300) }); return null; });
      t.inspect_screen.push(ins ? ins.ms : null);
      if (ins) elements = (ins.text.match(/"(txt|a11y|rid)"/g) || []).length;
      t.take_screenshot.push(await timed('take_screenshot', { device_id: id }, errors));
      t.native_screenshot.push(nativeScreenshotMs(platform, id));
      t.run_one_command.push(await timed('run', { device_id: id, yaml: appYaml('- waitForAnimationToEnd') }, errors));
    }
    const step = t.inspect_screen.map((v, i) => {
      const shot = t.take_screenshot[i] ?? t.native_screenshot[i];
      return v != null && shot != null && t.run_one_command[i] != null ? v + shot + t.run_one_command[i] : null;
    });
    const stepNative = t.inspect_screen.map((v, i) =>
      v != null && t.native_screenshot[i] != null && t.run_one_command[i] != null ? v + t.native_screenshot[i] + t.run_one_command[i] : null);
    result.platforms[platform] = {
      device: dev.name, launch_ms: launchMs && Math.round(launchMs), elements_with_text_or_id: elements,
      inspect_screen: stats(t.inspect_screen), take_screenshot: stats(t.take_screenshot),
      native_screenshot: stats(t.native_screenshot), run_one_command: stats(t.run_one_command),
      one_agent_step: stats(step), one_agent_step_native_shot: stats(stepNative),
      errors,
    };
    if (errors.length) console.log(`  ${errors.length} failed call(s), kept in the results file`);
    for (const [k, v] of Object.entries(result.platforms[platform]))
      if (v && typeof v === 'object' && 'n' in v)
        console.log(`  ${k.padEnd(27)} ${v.n ? `median ${v.median_ms} ms, p90 ${v.p90_ms} ms (n=${v.n})` : 'no successful call'}`);
  }
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(result, null, 2));
  console.log(`\nWritten: ${OUT}`);
}

main().then(() => { done = true; server.kill(); }, (e) => { done = true; console.error(e.message); server.kill(); process.exit(1); });
