// Picks the Maestro selector for an element, and checks it the way Maestro resolves it
// (maestro-client Filters.kt / Orchestra.buildFilter, Apache-2.0): text matches text, hintText or
// accessibilityText as a full, case-insensitive regex or as the exact string; id matches
// resource-id in full or after its last '/'; only the deepest matching node counts; `index`
// sorts matches by top, then left; relative selectors compare top-left corners.
import { type Screen, type Entry, type UiNode, type Bounds, area, center, isAncestor } from './hierarchy.ts';

export type Relation = 'below' | 'above' | 'leftOf' | 'rightOf';

export interface Selector {
  text?: string;
  id?: string;
  index?: number;
  relation?: { kind: Relation; text: string };
  /** "x%,y%" */
  point?: string;
}

export interface Choice {
  selector: Selector;
  strategy: 'id' | 'text' | 'text+index' | 'relative' | 'point';
  /** The node the selector resolves to now. */
  node: number | null;
}

function regexFor(pattern: string): RegExp | null {
  try { return new RegExp(`^(?:${pattern})$`, 'is'); } catch { return null; }
}

function strMatches(pattern: string, re: RegExp | null, value: string | undefined): boolean {
  if (value == null) return false;
  const stripped = value.replace(/\n/g, ' ');
  return value === pattern || stripped === pattern || (re != null && (re.test(value) || re.test(stripped)));
}

export const textMatchesNode = (pattern: string, re: RegExp | null, n: UiNode) =>
  strMatches(pattern, re, n.txt) || strMatches(pattern, re, n.hint) || strMatches(pattern, re, n.a11y);

function idMatchesNode(pattern: string, re: RegExp | null, n: UiNode): boolean {
  if (!n.rid) return false;
  const short = n.rid.slice(n.rid.lastIndexOf('/') + 1);
  return n.rid === pattern || (re != null && (re.test(n.rid) || re.test(short)));
}

/** Nodes matching the basic (text/id) part, deepest only, in tree order. */
function basicMatches(screen: Screen, sel: Selector): number[] {
  const tRe = sel.text != null ? regexFor(sel.text) : null;
  const iRe = sel.id != null ? regexFor(sel.id) : null;
  const ok = (n: UiNode) =>
    (sel.text == null || textMatchesNode(sel.text, tRe, n)) && (sel.id == null || idMatchesNode(sel.id, iRe, n));
  const hits = screen.nodes.filter((n) => n.b && ok(n)).map((n) => n.i);
  const set = new Set(hits);
  return hits.filter((i) => !hits.some((j) => j !== i && set.has(j) && isAncestor(screen, i, j)));
}

const rel: Record<Relation, (it: Bounds, other: Bounds) => boolean> = {
  below: (it, o) => it.y1 > o.y1,
  above: (it, o) => it.y1 < o.y1,
  leftOf: (it, o) => it.x1 < o.x1,
  rightOf: (it, o) => it.x1 > o.x1,
};

/** What Maestro would match for this selector on this screen (before it picks the first). */
export function resolve(screen: Screen, sel: Selector): number[] {
  if (sel.point) return [];
  let hits = basicMatches(screen, sel);
  if (sel.relation) {
    const anchors = basicMatches(screen, { text: sel.relation.text }).map((i) => screen.nodes[i].b!);
    const test = rel[sel.relation.kind];
    hits = hits.filter((i) => anchors.some((a) => test(screen.nodes[i].b!, a)));
  }
  if (sel.index != null) {
    const sorted = [...hits].sort((a, b) => {
      const A = screen.nodes[a].b!, B = screen.nodes[b].b!;
      return A.y1 - B.y1 || A.x1 - B.x1;
    });
    const k = sel.index >= 0 ? sel.index : sorted.length + sel.index;
    return sorted[k] != null ? [sorted[k]] : [];
  }
  return hits;
}

/** True when `node` is the entry's element or inside it (Maestro taps the deepest match). */
function belongs(screen: Screen, entry: Entry, node: number): boolean {
  return entry.members.includes(node) || entry.members.some((m) => isAncestor(screen, m, node));
}

const unique = (screen: Screen, entry: Entry, sel: Selector): number | null => {
  const r = resolve(screen, sel);
  return r.length === 1 && belongs(screen, entry, r[0]) ? r[0] : null;
};

/** Selector candidates in order of preference; the first that resolves to this element wins. */
export function chooseSelector(screen: Screen, entry: Entry, entries: Entry[]): Choice {
  const screenArea = screen.width * screen.height || 1;
  const members = entry.members.map((i) => screen.nodes[i]);

  // 1. Stable id, unique, not a container that covers most of the screen.
  for (const n of members) {
    if (!n.rid || area(n.b!) > 0.5 * screenArea) continue;
    const sel = { id: n.rid };
    const node = unique(screen, entry, sel);
    if (node != null) return { selector: sel, strategy: 'id', node };
  }

  // 2. Full visible text, unique.
  const texts = [...new Set(members.flatMap((n) => [n.txt, n.a11y, n.hint]).filter((t): t is string => !!t))];
  for (const text of texts) {
    const sel = { text };
    const node = unique(screen, entry, sel);
    if (node != null) return { selector: sel, strategy: 'text', node };
  }

  // 3. Text + index.
  for (const text of texts) {
    const all = resolve(screen, { text });
    for (let k = 0; k < all.length; k++) {
      const sel = { text, index: k };
      const node = unique(screen, entry, sel);
      if (node != null) return { selector: sel, strategy: 'text+index', node };
    }
  }

  // 4. Text relative to the nearest element whose text is unique.
  const c = center(entry.bounds);
  const anchors = entries
    .filter((e) => e !== entry && e.label && resolve(screen, { text: e.label }).length === 1)
    .sort((a, b) => {
      const ca = center(a.bounds), cb = center(b.bounds);
      return Math.hypot(ca.x - c.x, ca.y - c.y) - Math.hypot(cb.x - c.x, cb.y - c.y);
    })
    .slice(0, 6);
  for (const text of texts) {
    for (const a of anchors) {
      for (const kind of ['below', 'above', 'rightOf', 'leftOf'] as Relation[]) {
        const sel = { text, relation: { kind, text: a.label } };
        const node = unique(screen, entry, sel);
        if (node != null) return { selector: sel, strategy: 'relative', node };
      }
    }
  }

  // 5. Point, in percent of the screen.
  const px = Math.round((c.x / (screen.width || 1)) * 100);
  const py = Math.round((c.y / (screen.height || 1)) * 100);
  return { selector: { point: `${px}%,${py}%` }, strategy: 'point', node: null };
}

const q = (s: string) => JSON.stringify(s);

/** The selector as YAML, inline (`"General"`) or as a block under a key. */
export function selectorYaml(sel: Selector, indent: string): string {
  if (sel.point) return `\n${indent}point: ${q(sel.point)}`;
  if (sel.text != null && sel.id == null && sel.index == null && !sel.relation) return ` ${q(sel.text)}`;
  const lines: string[] = [];
  if (sel.id != null) lines.push(`id: ${q(sel.id)}`);
  if (sel.text != null) lines.push(`text: ${q(sel.text)}`);
  if (sel.index != null) lines.push(`index: ${sel.index}`);
  if (sel.relation) lines.push(`${sel.relation.kind}: ${q(sel.relation.text)}`);
  return lines.map((l) => `\n${indent}${l}`).join('');
}

export function describeSelector(sel: Selector): string {
  if (sel.point) return `point ${sel.point}`;
  const parts: string[] = [];
  if (sel.id != null) parts.push(`id ${q(sel.id)}`);
  if (sel.text != null) parts.push(`text ${q(sel.text)}`);
  if (sel.index != null) parts.push(`index ${sel.index}`);
  if (sel.relation) parts.push(`${sel.relation.kind} ${q(sel.relation.text)}`);
  return parts.join(', ');
}

/** The same element on a newer read of the screen: same selector result and same identity. */
export function sameElement(before: Screen, beforeNode: number, after: Screen, afterNode: number): boolean {
  const a = before.nodes[beforeNode], b = after.nodes[afterNode];
  return (a.txt ?? '') === (b.txt ?? '') && (a.a11y ?? '') === (b.a11y ?? '') && (a.rid ?? '') === (b.rid ?? '');
}
