// Where live sessions are listed, so each CLI call can find its daemon: runs/.sessions/<id>.json
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';

export interface SessionInfo {
  id: string;
  pid: number;
  socket: string;
  runDir: string;
  platform: string;
  device: string;
  app: string;
}

export const sessionsDir = (root: string) => join(root, 'runs', '.sessions');

export function socketPath(root: string, id: string): string {
  // macOS caps socket paths at 104 bytes, so keep it short and out of the repo.
  const h = createHash('sha1').update(`${root}:${id}`).digest('hex').slice(0, 12);
  return join(tmpdir(), `agent-testers-${h}.sock`);
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

export function listSessions(root: string): SessionInfo[] {
  const dir = sessionsDir(root);
  if (!existsSync(dir)) return [];
  const out: SessionInfo[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    try {
      const s = JSON.parse(readFileSync(join(dir, f), 'utf8')) as SessionInfo;
      if (alive(s.pid)) out.push(s); else rmSync(join(dir, f), { force: true });
    } catch { /* half-written */ }
  }
  return out;
}

export function registerSession(root: string, s: SessionInfo) {
  mkdirSync(sessionsDir(root), { recursive: true });
  writeFileSync(join(sessionsDir(root), `${s.id}.json`), JSON.stringify(s, null, 2));
}

export function unregisterSession(root: string, id: string) {
  rmSync(join(sessionsDir(root), `${id}.json`), { force: true });
}

export function pickSession(root: string, wanted?: string): SessionInfo {
  const all = listSessions(root);
  if (wanted) {
    const s = all.find((x) => x.id === wanted);
    if (!s) throw new Error(`No live session "${wanted}". Live: ${all.map((x) => x.id).join(', ') || 'none'}`);
    return s;
  }
  if (all.length === 1) return all[0];
  if (!all.length) throw new Error('No live session. Start one: agent-testers-mobile start --persona <id> --platform ios|android --app <appId>');
  throw new Error(`Several live sessions (${all.map((x) => x.id).join(', ')}): pass --session <id> or set AGENT_TESTERS_SESSION`);
}
