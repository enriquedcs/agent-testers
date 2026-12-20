import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdirSync } from 'node:fs';
import { loadPersona, parsePersona } from '../src/persona.ts';
import { newReport, renderReport } from '../src/report.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

test('every persona in personas/ loads', () => {
  const ids = readdirSync(join(ROOT, 'personas')).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
  assert.ok(ids.length >= 2);
  for (const id of ids) {
    const p = loadPersona(id, ROOT);
    assert.ok(p.ios && p.android && p.web, `${id} has ios, android and web blocks`);
  }
});

test('persona validation names every bad field', () => {
  assert.throws(() => parsePersona('x', { name: 'X', goal: 'g', textScale: 9, network: '5g', darkMode: 'yes' }),
    /textScale.*; network.*|darkMode/);
});

test('report lists findings, flows and steps', () => {
  const r = newReport({ persona: { id: 'p', name: 'P', goal: 'G' }, platform: 'ios', app: 'com.x', device: 'iPhone 17', run: 'r', started: '2026-12-20 10:00', applied: ['dark mode'], notApplied: ['network 3g'] });
  r.steps.push({ n: 1, command: 'look', ok: true, screenshot: '001.png', ms: 900 });
  r.findings.push({ n: 1, kind: 'bug', summary: 'BUG-1: a | b', step: 1, screenshot: '001.png', assertion: 'visible "Error"' });
  r.flows.push({ name: 'f', file: 'f.yaml', steps: 3 });
  const md = renderReport(r);
  assert.match(md, /^# P · ios · com\.x/);
  assert.match(md, /\| 1 \| Bug \| BUG-1: a \\\| b \(visible "Error"\) \| 001 \| \[001\.png\]\(001\.png\) \|/);
  assert.match(md, /- \*\*f\*\*: \[f\.yaml\]\(f\.yaml\), 3 steps/);
  assert.match(md, /### 001 `look` · 0\.9 s/);
  assert.match(md, /Not applied on ios: network 3g/);
});
