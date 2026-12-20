// A stand-in for `maestro mcp` for tests: serves scripted iOS/Android Settings screens in Maestro's
// compact inspect_screen format, and understands the handful of commands the CLI sends.
// State lives in FAKE_STATE (a JSON file) so it survives the CLI restarting this process.
//   FAKE_PLATFORM=ios|android   FAKE_STALE_AT=<n>: the n-th inspect_screen fails as a stale driver
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';

import { type El, type State, screenJson as render, initialState } from './fixtures.ts';

const platform = process.env.FAKE_PLATFORM === 'android' ? 'android' : 'ios';
const stateFile = process.env.FAKE_STATE!;
const load = (): State => existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : initialState();
const save = (s: State) => writeFileSync(stateFile, JSON.stringify(s));
const screenJson = (s: State) => render(platform, s);

function labels(s: State): string[] {
  const out: string[] = [];
  const walk = (els: El[]) => { for (const e of els) { for (const k of ['txt', 'a11y', 'hint', 'rid']) if (e[k]) out.push(String(e[k])); if (e.c) walk(e.c as El[]); } };
  walk(JSON.parse(screenJson(s)).elements);
  return out;
}

const NEXT: Record<string, Record<string, string>> = platform === 'ios'
  ? { home: { General: 'general', 'com.apple.settings.general': 'general' }, general: { About: 'about' } }
  : { home: { 'About emulated device': 'about' } };

function runYaml(yaml: string, s: State): string | null {
  const body = yaml.split('---').slice(1).join('---');
  const lines = body.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m: RegExpExecArray | null;
    if (/^- launchApp/.test(line)) { s.screen = 'home'; s.sinceLaunch = 0; s.scrolled = false; s.stack = []; continue; }
    if ((m = /^- tapOn: "(.*)"$/.exec(line)) || (/^- tapOn:$/.test(line) && (m = /^\s+(?:text|id): "(.*)"$/.exec(lines[i + 1] ?? '')))) {
      const target = m[1];
      if (/^\s+point:/.test(lines[i + 1] ?? '')) continue;
      if (!labels(s).includes(target)) return `Element not found: Text matching regex: ${target}`;
      const to = NEXT[s.screen]?.[target];
      if (to) { s.stack.push(s.screen); s.screen = to; }
      continue;
    }
    if (/^- swipe:$/.test(line) && /direction: UP/.test(lines[i + 1] ?? '')) { s.scrolled = true; continue; }
    if (/start: "1%,50%"/.test(line) || /^- back$/.test(line)) { s.screen = s.stack.pop() ?? s.screen; continue; }
    if ((m = /^- assertVisible: "(.*)"$/.exec(line))) { if (!labels(s).includes(m[1])) return `Assertion is false: "${m[1]}" is visible`; continue; }
    if ((m = /^- assertNotVisible: "(.*)"$/.exec(line))) { if (labels(s).includes(m[1])) return `Assertion is false: "${m[1]}" is not visible`; continue; }
  }
  return null;
}

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.id == null) continue;
    const reply = (result: unknown) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\n');
    if (msg.method === 'initialize') { reply({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake-maestro', version: '0' } }); continue; }
    if (msg.method !== 'tools/call') { reply({}); continue; }
    const { name, arguments: args } = msg.params;
    const s = load();
    if (process.env.FAKE_LOG) appendFileSync(process.env.FAKE_LOG, `${process.pid} ${name} ${name === 'run' ? JSON.stringify(args.yaml) + (args.env ? ' env=' + JSON.stringify(args.env) : '') : ''}\n`);
    if (name === 'inspect_screen') {
      s.inspects++;
      if (String(s.inspects) === process.env.FAKE_STALE_AT) { save(s); reply({ content: [{ type: 'text', text: 'Failed to inspect screen: Device became unreachable during deviceInfo' }], isError: true }); continue; }
      const text = screenJson(s);
      s.sinceLaunch++;
      save(s);
      reply({ content: [{ type: 'text', text }] });
    } else if (name === 'run') {
      const err = runYaml(args.yaml, s);
      save(s);
      reply({ content: [{ type: 'text', text: err ? `{"success":false,"error":${JSON.stringify(err)}}` : '{"success":true}' }], isError: !!err });
    } else if (name === 'take_screenshot') {
      reply({ content: [{ type: 'image', data: PNG, mimeType: 'image/jpeg' }] });
    } else reply({ content: [{ type: 'text', text: `unknown tool ${name}` }], isError: true });
  }
});
