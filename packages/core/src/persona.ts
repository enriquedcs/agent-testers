// Persona files shared by the mobile and web testers: personas/<id>.json at the repo root.
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export type Network = 'wifi' | '4g' | '3g' | 'edge' | 'offline';

export interface Persona {
  id: string;
  name: string;
  goal: string;
  locale: string;
  darkMode: boolean;
  textScale: number;
  network: Network;
  reduceMotion: boolean;
  increaseContrast: boolean;
  ios?: { device: string };
  android?: { avd: string };
  web?: { device: string; browser?: 'chromium' | 'webkit' | 'firefox' };
}

const NETWORKS: Network[] = ['wifi', '4g', '3g', 'edge', 'offline'];

/** Walks up from `from` to the folder that holds personas/. */
export function findRepoRoot(from: string = process.cwd()): string {
  let dir = resolve(from);
  for (;;) {
    if (existsSync(join(dir, 'personas'))) return dir;
    const up = resolve(dir, '..');
    if (up === dir) return resolve(from);
    dir = up;
  }
}

export function parsePersona(id: string, raw: unknown): Persona {
  if (!raw || typeof raw !== 'object') throw new Error(`persona ${id}: not a JSON object`);
  const o = raw as Record<string, unknown>;
  const errors: string[] = [];
  const str = (k: string, def?: string): string => {
    const v = o[k] ?? def;
    if (typeof v !== 'string' || !v) errors.push(`${k} must be a non-empty string`);
    return String(v ?? '');
  };
  const bool = (k: string): boolean => {
    const v = o[k] ?? false;
    if (typeof v !== 'boolean') errors.push(`${k} must be true or false`);
    return Boolean(v);
  };
  const textScale = o.textScale ?? 1;
  if (typeof textScale !== 'number' || textScale < 0.8 || textScale > 3) errors.push('textScale must be a number from 0.8 to 3');
  const network = (o.network ?? 'wifi') as Network;
  if (!NETWORKS.includes(network)) errors.push(`network must be one of ${NETWORKS.join(', ')}`);
  const persona: Persona = {
    id,
    name: str('name'),
    goal: str('goal'),
    locale: str('locale', 'en-US'),
    darkMode: bool('darkMode'),
    textScale: Number(textScale),
    network,
    reduceMotion: bool('reduceMotion'),
    increaseContrast: bool('increaseContrast'),
  };
  if (o.ios !== undefined) {
    const d = (o.ios as Record<string, unknown>)?.device;
    if (typeof d !== 'string' || !d) errors.push('ios.device must be a simulator name');
    persona.ios = { device: String(d) };
  }
  if (o.android !== undefined) {
    const a = (o.android as Record<string, unknown>)?.avd;
    if (typeof a !== 'string' || !a) errors.push('android.avd must be an AVD name');
    persona.android = { avd: String(a) };
  }
  if (o.web !== undefined) persona.web = o.web as Persona['web'];
  if (errors.length) throw new Error(`persona ${id}: ${errors.join('; ')}`);
  return persona;
}

export function loadPersona(id: string, root: string = findRepoRoot()): Persona {
  const file = join(root, 'personas', `${id}.json`);
  if (!existsSync(file)) throw new Error(`No persona file ${file}`);
  return parsePersona(id, JSON.parse(readFileSync(file, 'utf8')));
}
