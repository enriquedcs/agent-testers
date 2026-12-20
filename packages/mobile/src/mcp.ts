// A `maestro mcp` process for one device, over stdio (newline-delimited JSON-RPC).
// Maestro keeps one driver session per device for the life of the process and never drops it
// (McpMaestroSessionManager), so a stale iOS XCTest driver ("Device became unreachable") is only
// cleared by restarting the process. One process per device lets us restart it without touching
// other devices.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

export interface ToolResult { text: string; images: { data: string; mimeType: string }[]; isError: boolean; ms: number }

/** Errors that mean the driver session is gone, not that the command failed. */
export const STALE_RE = /became unreachable|connection refused|failed to connect|xctest.*(not running|timed out)|UNAVAILABLE|broken pipe|socket closed|maestro mcp exited/i;

export class McpError extends Error {
  stale: boolean;
  constructor(message: string, stale: boolean) { super(message); this.stale = stale; }
}

export class MaestroMcp {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buf = '';
  private nextId = 1;
  private pending = new Map<number, { resolve: (r: any) => void; reject: (e: Error) => void }>();
  private stderrTail = '';
  restarts = 0;
  readonly bin: string;
  readonly log: (line: string) => void;

  constructor(bin: string = process.env.MAESTRO_BIN || 'maestro', log: (line: string) => void = () => {}) {
    this.bin = bin;
    this.log = log;
  }

  async start(): Promise<void> {
    const proc = spawn(this.bin, ['mcp', '--no-viewer'], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = proc;
    this.buf = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => this.onData(chunk));
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (s: string) => { this.stderrTail = (this.stderrTail + s).slice(-4000); this.log(`[maestro] ${s.trimEnd()}`); });
    proc.on('error', (e) => this.failAll(new McpError(`could not start ${this.bin}: ${e.message}`, false)));
    proc.on('exit', (code) => {
      if (this.proc === proc) this.proc = null;
      this.failAll(new McpError(`maestro mcp exited (${code}). ${this.stderrTail.slice(-500)}`, true));
    });
    await this.request('initialize', {
      protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'agent-testers-mobile', version: '0.1.0' },
    }, 60000);
    this.notify('notifications/initialized');
  }

  async restart(): Promise<void> {
    this.restarts++;
    this.stop();
    await new Promise((r) => setTimeout(r, 1000));
    await this.start();
  }

  stop(): void {
    const p = this.proc;
    this.proc = null;
    if (p) { p.removeAllListeners('exit'); p.kill(); }
    this.failAll(new McpError('maestro mcp stopped', true));
  }

  private onData(chunk: string) {
    this.buf += chunk;
    let nl;
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      if (!line) continue;
      let msg: any;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id == null) continue;
      const p = this.pending.get(msg.id);
      if (!p) continue;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new McpError(msg.error.message ?? 'MCP error', STALE_RE.test(msg.error.message ?? '')));
      else p.resolve(msg.result);
    }
  }

  private failAll(e: Error) {
    for (const p of this.pending.values()) p.reject(e);
    this.pending.clear();
  }

  private notify(method: string, params?: unknown) {
    this.proc?.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  }

  private request(method: string, params: unknown, timeoutMs: number): Promise<any> {
    if (!this.proc) return Promise.reject(new McpError('maestro mcp is not running', true));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.pending.delete(id);
        reject(new McpError(`${method} timed out after ${Math.round(timeoutMs / 1000)} s`, true));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (r) => { clearTimeout(t); resolve(r); },
        reject: (e) => { clearTimeout(t); reject(e); },
      });
      this.proc!.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  /** One tool call. Throws McpError; `stale` says whether a restart may help. */
  async call(name: string, args: Record<string, unknown>, timeoutMs = 90000): Promise<ToolResult> {
    const t0 = performance.now();
    const res = await this.request('tools/call', { name, arguments: args }, timeoutMs);
    const content: any[] = res?.content ?? [];
    const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    const images = content.filter((c) => c.type === 'image').map((c) => ({ data: c.data, mimeType: c.mimeType }));
    const out = { text, images, isError: !!res?.isError, ms: performance.now() - t0 };
    if (out.isError) throw new McpError(`${name}: ${text.slice(0, 1500)}`, STALE_RE.test(text));
    return out;
  }
}
