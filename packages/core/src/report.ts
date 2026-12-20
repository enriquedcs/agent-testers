// report.md shared by the mobile and web testers.
// Layout: runs/<run>/<persona>-<platform>/report.md next to NNN.png screenshots and, per saved
// path, <name>.trace.json, the replayable flow (<name>.yaml on mobile, <name>.spec.ts on web)
// and <name>.params.json (typed values, git-ignored).
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export type FindingKind = 'bug' | 'check-failed' | 'a11y' | 'crash' | 'note';

export interface Finding {
  n: number;
  kind: FindingKind;
  summary: string;
  step?: number;
  screenshot?: string;
  /** What has to be visible (or hidden) for the finding to hold, when there is one. */
  assertion?: string;
}

export interface Step {
  n: number;
  command: string;
  ok: boolean;
  /** One line on what happened, e.g. the selector used or the error. */
  detail?: string;
  screenshot?: string;
  ms?: number;
}

export interface ReportModel {
  persona: { id: string; name: string; goal: string };
  platform: string;
  app: string;
  device: string;
  run: string;
  started: string;
  /** Persona settings as applied, and the ones this platform could not apply. */
  applied: string[];
  notApplied: string[];
  steps: Step[];
  findings: Finding[];
  /** Saved paths: name -> file of the replayable flow, relative to the report. */
  flows: { name: string; file: string; steps: number }[];
}

export function newReport(init: Omit<ReportModel, 'steps' | 'findings' | 'flows'>): ReportModel {
  return { ...init, steps: [], findings: [], flows: [] };
}

const KIND_LABEL: Record<FindingKind, string> = {
  bug: 'Bug', 'check-failed': 'Check failed', a11y: 'Accessibility', crash: 'Crash', note: 'Note',
};

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const pad3 = (n: number) => String(n).padStart(3, '0');

export function renderReport(r: ReportModel): string {
  const out: string[] = [];
  out.push(`# ${r.persona.name} · ${r.platform} · ${r.app}`, '');
  out.push(`- Run: \`${r.run}\`, started ${r.started}`);
  out.push(`- Device: ${r.device}`);
  out.push(`- Persona: \`${r.persona.id}\`. Goal: ${r.persona.goal}`);
  if (r.applied.length) out.push(`- Applied: ${r.applied.join(', ')}`);
  if (r.notApplied.length) out.push(`- Not applied on ${r.platform}: ${r.notApplied.join(', ')}`);
  out.push('');

  out.push(`## Findings (${r.findings.length})`, '');
  if (!r.findings.length) out.push('None.', '');
  else {
    out.push('| # | Kind | Summary | Step | Screenshot |', '|---|---|---|---|---|');
    for (const f of r.findings) {
      const shot = f.screenshot ? `[${f.screenshot}](${f.screenshot})` : '';
      const summary = f.assertion ? `${f.summary} (${f.assertion})` : f.summary;
      out.push(`| ${f.n} | ${KIND_LABEL[f.kind]} | ${cell(summary)} | ${f.step ? pad3(f.step) : ''} | ${shot} |`);
    }
    out.push('');
  }

  out.push(`## Saved flows (${r.flows.length})`, '');
  if (!r.flows.length) out.push('None yet.', '');
  else {
    for (const f of r.flows) out.push(`- **${f.name}**: [${f.file}](${f.file}), ${f.steps} steps`);
    out.push('');
  }

  out.push(`## Steps (${r.steps.length})`, '');
  for (const s of r.steps) {
    const time = s.ms != null ? ` · ${(s.ms / 1000).toFixed(1)} s` : '';
    out.push(`### ${pad3(s.n)} \`${s.command}\`${s.ok ? '' : ' (failed)'}${time}`, '');
    if (s.detail) out.push(s.detail, '');
    if (s.screenshot) out.push(`<img src="${s.screenshot}" width="280" alt="step ${s.n}">`, '');
  }
  return out.join('\n');
}

export function writeReport(dir: string, r: ReportModel): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'report.md');
  writeFileSync(file, renderReport(r));
  return file;
}
