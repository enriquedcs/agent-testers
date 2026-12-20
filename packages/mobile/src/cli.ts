#!/usr/bin/env node
// agent-testers-mobile: the commands an agent uses to explore an iOS or Android app.
//
//   start --persona <id> --platform ios|android --app <appId> [--device <id>] [--run <name>]
//   look | tap N | type N "text" | swipe up|down|left|right | back | launch
//   check visible|hidden "text" | bug "description" | bug visible|hidden "text" "description"
//   save <name> | stop | sessions
//   replay <flow.yaml> [--device <id>]
//
// Every command after start goes to the session's background process. With several live
// sessions, pass --session <persona>-<platform> or set AGENT_TESTERS_SESSION.
import { spawn, spawnSync } from 'node:child_process';
import { connect } from 'node:net';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, openSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findRepoRoot, loadPersona } from '../../core/src/persona.ts';
import { listSessions, pickSession, socketPath } from './registry.ts';
import type { DaemonConfig, Request, Response } from './daemon.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const USAGE = `Usage:
  agent-testers-mobile start --persona <id> --platform ios|android --app <appId> [--device <id>] [--run <name>]
  agent-testers-mobile look
  agent-testers-mobile tap <N>
  agent-testers-mobile type <N> "<text>"
  agent-testers-mobile swipe up|down|left|right      (finger direction: up scrolls a list down)
  agent-testers-mobile back
  agent-testers-mobile launch                        (relaunch the app; starts a new path)
  agent-testers-mobile check visible|hidden "<text>"
  agent-testers-mobile bug "<description>"
  agent-testers-mobile bug visible|hidden "<text>" "<description>"
  agent-testers-mobile save <name>
  agent-testers-mobile stop
  agent-testers-mobile sessions
  agent-testers-mobile replay <flow.yaml> [--device <id>]
Options for session commands: --session <persona>-<platform> (or AGENT_TESTERS_SESSION)`;

function takeOpt(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function start(args: string[], root: string): Promise<number> {
  const persona = takeOpt(args, '--persona');
  const platform = takeOpt(args, '--platform');
  const app = takeOpt(args, '--app');
  const device = takeOpt(args, '--device');
  let runName = takeOpt(args, '--run') ?? process.env.AGENT_TESTERS_RUN ?? new Date().toISOString().slice(0, 10);
  if (!persona || !app || (platform !== 'ios' && platform !== 'android')) { console.error(USAGE); return 2; }
  loadPersona(persona, root); // fail fast on a bad persona file
  const id = `${persona}-${platform}`;
  if (listSessions(root).some((s) => s.id === id)) { console.error(`Session ${id} is already running. Stop it first: agent-testers-mobile stop --session ${id}`); return 1; }
  runName = runName.replace(/[^\w.-]+/g, '-');
  let runDir = join(root, 'runs', runName, id);
  for (let k = 2; existsSync(join(runDir, 'report.md')); k++) runDir = join(root, 'runs', runName, `${id}-${k}`);
  mkdirSync(runDir, { recursive: true });
  const cfg: DaemonConfig = { root, id, persona, platform, app, device, runName, runDir };
  const cfgFile = join(runDir, '.session.json');
  writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));
  const statusFile = join(runDir, '.start-status.json');
  rmSync(statusFile, { force: true });
  const out = openSync(join(runDir, 'session.log'), 'a');
  const child = spawn(process.execPath, [join(HERE, 'daemon.ts'), cfgFile], { detached: true, stdio: ['ignore', out, out], env: process.env });
  child.unref();
  console.error(`starting ${id} (booting the device and Maestro's driver can take a few minutes the first time)...`);
  const t0 = Date.now();
  for (;;) {
    if (existsSync(statusFile)) {
      const s = JSON.parse(readFileSync(statusFile, 'utf8')) as Response;
      console.log(s.out);
      if (!s.ok) console.error(`See ${join(runDir, 'session.log')}`);
      return s.ok ? 0 : 1;
    }
    if (child.exitCode != null) { console.error(`The session process exited (${child.exitCode}). See ${join(runDir, 'session.log')}`); return 1; }
    if (Date.now() - t0 > 600000) { console.error(`Gave up after 10 minutes. See ${join(runDir, 'session.log')}`); return 1; }
    await sleep(500);
  }
}

function send(socket: string, req: Request): Promise<Response> {
  return new Promise((resolvePromise, reject) => {
    const c = connect(socket);
    let buf = '';
    c.setEncoding('utf8');
    c.on('connect', () => c.write(JSON.stringify(req) + '\n'));
    c.on('data', (d: string) => { buf += d; });
    c.on('end', () => { try { resolvePromise(JSON.parse(buf)); } catch { reject(new Error(`Bad reply from session: ${buf.slice(0, 200)}`)); } });
    c.on('error', reject);
  });
}

function replay(args: string[]): number {
  const device = takeOpt(args, '--device');
  const flow = args[0];
  if (!flow || !existsSync(flow)) { console.error('Usage: agent-testers-mobile replay <flow.yaml> [--device <id>]'); return 2; }
  const paramsFile = flow.replace(/\.yaml$/, '.params.json');
  const params = existsSync(paramsFile) ? JSON.parse(readFileSync(paramsFile, 'utf8')) as Record<string, string> : {};
  const maestro = process.env.MAESTRO_BIN || 'maestro';
  const margs = [...(device ? ['--device', device] : []), 'test', resolve(flow), ...Object.entries(params).flatMap(([k, v]) => ['-e', `${k}=${v}`])];
  const shown = margs.map((a, i) => (margs[i - 1] === '-e' ? a.replace(/=.*/s, '=***') : a));
  console.error(`${maestro} ${shown.join(' ')}`);
  return spawnSync(maestro, margs, { stdio: 'inherit' }).status ?? 1;
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') { console.log(USAGE); return cmd ? 0 : 2; }
  const root = findRepoRoot();
  if (cmd === 'start') return start(args, root);
  if (cmd === 'replay') return replay(args);
  if (cmd === 'sessions') {
    const all = listSessions(root);
    if (!all.length) console.log('No live sessions.');
    for (const s of all) console.log(`${s.id}\t${s.platform}\t${s.device}\t${s.app}\t${s.runDir}`);
    return 0;
  }
  const wanted = takeOpt(args, '--session') ?? process.env.AGENT_TESTERS_SESSION;
  let s;
  try { s = pickSession(root, wanted); } catch (e) { console.error((e as Error).message); return 1; }
  if (s.socket !== socketPath(root, s.id)) console.error(`warning: socket path for ${s.id} differs from expected`);
  let res: Response;
  try { res = await send(s.socket, { cmd, args }); }
  catch (e) { console.error(`Could not reach session ${s.id}: ${(e as Error).message}. Its log: ${join(s.runDir, 'session.log')}`); return 1; }
  (res.ok ? console.log : console.error)(res.out);
  if (cmd === 'stop') {
    // Return once the session process is gone, so a new start right after does not collide.
    for (let i = 0; i < 50; i++) {
      try { process.kill(s.pid, 0); } catch { break; }
      await sleep(100);
    }
  }
  return res.ok ? 0 : 1;
}

main().then((code) => process.exit(code), (e) => { console.error(e?.message ?? e); process.exit(1); });

