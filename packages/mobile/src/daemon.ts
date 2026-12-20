// Background process that holds one Session (and its `maestro mcp`) between CLI calls.
// Started by `agent-testers-mobile start`; talks newline-delimited JSON over a Unix socket.
import { createServer, type Socket } from 'node:net';
import { appendFileSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadPersona } from '../../core/src/persona.ts';
import { resolveDevice, type Platform } from './device.ts';
import { Session, CommandError } from './session.ts';
import { registerSession, unregisterSession, socketPath } from './registry.ts';

export interface DaemonConfig {
  root: string;
  id: string;
  persona: string;
  platform: Platform;
  app: string;
  device?: string;
  runName: string;
  runDir: string;
}

export interface Request { cmd: string; args: string[] }
export interface Response { ok: boolean; out: string }

async function main() {
  const cfg = JSON.parse(readFileSync(process.argv[2], 'utf8')) as DaemonConfig;
  const logFile = join(cfg.runDir, 'session.log');
  const log = (line: string) => appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`);
  const status = (s: Response) => writeFileSync(join(cfg.runDir, '.start-status.json'), JSON.stringify(s));
  let session: Session | null = null;
  const sock = socketPath(cfg.root, cfg.id);

  const shutdown = (code: number) => {
    unregisterSession(cfg.root, cfg.id);
    rmSync(sock, { force: true });
    session?.mcp.stop();
    process.exit(code);
  };
  process.on('SIGTERM', () => shutdown(0));
  process.on('SIGINT', () => shutdown(0));

  try {
    const persona = loadPersona(cfg.persona, cfg.root);
    log(`resolving ${cfg.platform} device`);
    const device = await resolveDevice(cfg.platform, persona, cfg.device);
    log(`device ${device.name} (${device.id})`);
    session = new Session({ persona, device, appId: cfg.app, runDir: cfg.runDir, runName: cfg.runName, log });
    const out = await session.open();

    if (existsSync(sock)) rmSync(sock, { force: true });
    let queue: Promise<unknown> = Promise.resolve();
    const server = createServer((conn: Socket) => {
      let buf = '';
      conn.setEncoding('utf8');
      conn.on('data', (d: string) => {
        buf += d;
        const nl = buf.indexOf('\n');
        if (nl < 0) return;
        const req = JSON.parse(buf.slice(0, nl)) as Request;
        buf = '';
        // One command at a time, in arrival order.
        queue = queue.then(async () => {
          const res = await handle(session!, req, log);
          conn.end(JSON.stringify(res) + '\n');
          if (req.cmd === 'stop') setTimeout(() => shutdown(0), 100);
        });
      });
    });
    await new Promise<void>((r) => server.listen(sock, r));
    registerSession(cfg.root, { id: cfg.id, pid: process.pid, socket: sock, runDir: cfg.runDir, platform: cfg.platform, device: device.id, app: cfg.app });
    status({ ok: true, out });
    log('ready');
  } catch (e) {
    log(`start failed: ${(e as Error).stack ?? e}`);
    status({ ok: false, out: (e as Error).message });
    shutdown(1);
  }
}

async function handle(s: Session, req: Request, log: (l: string) => void): Promise<Response> {
  const a = req.args;
  log(`> ${req.cmd} ${a.map((x) => JSON.stringify(x)).join(' ')}`);
  try {
    let out: string;
    switch (req.cmd) {
      case 'look': out = await s.look(); break;
      case 'tap': out = await s.tap(need(a[0], 'tap N')); break;
      case 'type': out = await s.type(need(a[0], 'type N "text"'), need(a[1], 'type N "text"')); break;
      case 'swipe': out = await s.swipe(need(a[0], 'swipe up|down|left|right')); break;
      case 'back': out = await s.back(); break;
      case 'launch': case 'relaunch': out = await s.launch(); break;
      case 'check': out = await s.check(need(a[0], 'check visible|hidden "text"'), need(a[1], 'check visible|hidden "text"')); break;
      case 'bug': out = await s.bug(a); break;
      case 'save': out = await s.save(need(a[0], 'save name')); break;
      case 'stop': out = await s.close(); break;
      default: return { ok: false, out: `Unknown command ${req.cmd}` };
    }
    log(`< ok`);
    return { ok: true, out };
  } catch (e) {
    const msg = e instanceof CommandError ? e.message : `${(e as Error).message}`;
    log(`< error ${msg}`);
    return { ok: false, out: msg };
  }
}

function need(v: string | undefined, usage: string): string {
  if (v == null || v === '') throw new CommandError(`Usage: ${usage}`);
  return v;
}

main();
