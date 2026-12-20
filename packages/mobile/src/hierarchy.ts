// Parses Maestro MCP's `inspect_screen` output (compact JSON: { ui_schema, elements }) into a flat
// node list, and builds the numbered, de-duplicated element list that `look` prints.

export interface Bounds { x1: number; y1: number; x2: number; y2: number }

export interface UiNode {
  i: number;            // preorder index in the compact tree
  parent: number | null;
  depth: number;
  b: Bounds | null;
  txt?: string;
  a11y?: string;
  hint?: string;
  val?: string;
  rid?: string;
  cls?: string;
  clickable: boolean;
  enabled: boolean;
  checked: boolean;
  selected: boolean;
  focused: boolean;
  scroll: boolean;
  children: number[];
}

export interface Screen {
  platform: 'ios' | 'android';
  nodes: UiNode[];
  width: number;
  height: number;
}

export interface Entry {
  n: number;
  kind: string;
  label: string;
  id?: string;
  flags: string[];
  /** Nodes shown as this one entry (e.g. an iOS cell and its own label). First is the outermost. */
  members: number[];
  bounds: Bounds;
}

const BOUNDS_RE = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/;

export function parseBounds(s: unknown): Bounds | null {
  if (typeof s !== 'string') return null;
  const m = BOUNDS_RE.exec(s);
  return m ? { x1: +m[1], y1: +m[2], x2: +m[3], y2: +m[4] } : null;
}

export const area = (b: Bounds) => Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1);
export const center = (b: Bounds) => ({ x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2 });

export function parseScreen(json: string, platformHint?: 'ios' | 'android'): Screen {
  let data: { ui_schema?: { platform?: string }; elements?: unknown[] };
  try { data = JSON.parse(json); } catch { throw new Error(`inspect_screen did not return JSON: ${json.slice(0, 200)}`); }
  const platform = (data.ui_schema?.platform === 'android' ? 'android' : data.ui_schema?.platform === 'ios' ? 'ios' : platformHint ?? 'ios');
  const nodes: UiNode[] = [];
  const walk = (els: unknown[], parent: number | null, depth: number) => {
    for (const raw of els) {
      const e = raw as Record<string, unknown>;
      const s = (k: string) => (typeof e[k] === 'string' && (e[k] as string).trim() ? (e[k] as string) : undefined);
      const node: UiNode = {
        i: nodes.length, parent, depth, b: parseBounds(e.b),
        txt: s('txt'), a11y: s('a11y'), hint: s('hint'), val: s('val'), rid: s('rid'), cls: s('cls'),
        clickable: e.clickable === true, enabled: e.enabled !== false, checked: e.checked === true,
        selected: e.selected === true, focused: e.focused === true, scroll: e.scroll === true, children: [],
      };
      nodes.push(node);
      if (parent != null) nodes[parent].children.push(node.i);
      if (Array.isArray(e.c)) walk(e.c, node.i, depth + 1);
    }
  };
  walk(Array.isArray(data.elements) ? data.elements : [], null, 0);
  let width = 0, height = 0;
  for (const n of nodes) if (n.b && n.depth === 0) { width = Math.max(width, n.b.x2); height = Math.max(height, n.b.y2); }
  if (!width) for (const n of nodes) if (n.b) { width = Math.max(width, n.b.x2); height = Math.max(height, n.b.y2); }
  return { platform, nodes, width, height };
}

/** The text a person sees or a screen reader reads for a node. */
export const labelOf = (n: UiNode) => n.txt ?? n.a11y ?? n.hint ?? '';

export function isAncestor(screen: Screen, anc: number, node: number): boolean {
  for (let p = screen.nodes[node].parent; p != null; p = screen.nodes[p].parent) if (p === anc) return true;
  return false;
}

export function onScreen(screen: Screen, b: Bounds | null): boolean {
  if (!b || area(b) === 0) return false;
  const w = Math.min(b.x2, screen.width) - Math.max(b.x1, 0);
  const h = Math.min(b.y2, screen.height) - Math.max(b.y1, 0);
  return w > 0 && h > 0;
}

function kindOf(n: UiNode, clickable: boolean): string {
  const c = (n.cls ?? '').toLowerCase();
  if (c.includes('edittext') || c.includes('textfield') || c.includes('searchfield') || (n.hint && !n.txt)) return 'input';
  if (c.includes('switch') || c.includes('toggle')) return 'switch';
  if (c.includes('checkbox')) return 'checkbox';
  if (c.includes('radio')) return 'radio';
  if (c.includes('button')) return 'button';
  if (c.includes('image')) return clickable ? 'button' : 'image';
  if (clickable) return 'button';
  if (n.scroll) return 'list';
  if (n.txt || n.a11y) return 'text';
  return 'element';
}

/**
 * Numbered list of what is on screen. An unlabelled clickable container whose labelled children
 * say what it is (an Android list row) is shown through those children; a node and a descendant
 * with the same label (an iOS cell and its text) are shown once.
 */
export function buildEntries(screen: Screen): Entry[] {
  const { nodes } = screen;
  const screenArea = screen.width * screen.height || 1;
  const hasLabelledDescendant = (i: number): boolean => nodes[i].children.some((c) => labelOf(nodes[c]) !== '' || hasLabelledDescendant(c));
  const clickableAncestor = (i: number): boolean => {
    for (let p = nodes[i].parent; p != null; p = nodes[p].parent) if (nodes[p].clickable) return true;
    return false;
  };
  const entries: Entry[] = [];
  const entryOf = new Map<number, Entry>();
  for (const n of nodes) {
    if (!onScreen(screen, n.b)) continue;
    const label = labelOf(n);
    const meaningful = label !== '' || n.rid !== undefined || n.clickable || n.val !== undefined;
    if (!meaningful) continue;
    if (!label && n.clickable && hasLabelledDescendant(n.i)) continue; // shown through its children
    if (!label && area(n.b!) > 0.6 * screenArea) continue;             // full-screen containers
    // Same label as the nearest listed ancestor: same thing, show once.
    let merged = false;
    for (let p = n.parent; p != null; p = nodes[p].parent) {
      const e = entryOf.get(p);
      if (!e) continue;
      if (label && e.label === label) {
        e.members.push(n.i);
        if (!e.id && n.rid) e.id = n.rid;
        entryOf.set(n.i, e);
        merged = true;
      }
      break;
    }
    if (merged) continue;
    const clickable = n.clickable || clickableAncestor(n.i);
    const flags: string[] = [];
    if (!n.enabled) flags.push('disabled');
    if (n.checked) flags.push('checked');
    if (n.selected) flags.push('selected');
    if (n.focused) flags.push('focused');
    if (n.scroll) flags.push('scrollable');
    if (n.val !== undefined && n.val !== label) flags.push(`value "${n.val}"`);
    const e: Entry = { n: entries.length + 1, kind: kindOf(n, clickable), label, id: n.rid, flags, members: [n.i], bounds: n.b! };
    entries.push(e);
    entryOf.set(n.i, e);
  }
  return entries;
}

const clip = (s: string, max = 80) => (s.length > max ? s.slice(0, max - 1) + '…' : s).replace(/\n/g, ' ');

export function formatEntry(e: Entry): string {
  let line = `[${e.n}] ${e.kind}`;
  if (e.label) line += ` "${clip(e.label)}"`;
  if (e.id) line += ` #${clip(e.id, 60)}`;
  if (e.flags.length) line += ` (${e.flags.join(', ')})`;
  return line;
}

/** A cheap fingerprint of the screen, to tell when it stopped changing. */
export function signature(screen: Screen): string {
  return screen.nodes.map((n) => `${labelOf(n)}|${n.rid ?? ''}|${n.b ? `${n.b.x1},${n.b.y1},${n.b.x2},${n.b.y2}` : ''}`).join('\n');
}

/** Labels present on `before` and gone on `after` (transient banners, spinners, toasts). */
export function vanishedLabels(before: Screen, after: Screen): string[] {
  const now = new Set(after.nodes.map(labelOf).filter(Boolean));
  const out = new Set<string>();
  for (const n of before.nodes) {
    const l = labelOf(n);
    if (l && !now.has(l) && onScreen(before, n.b)) out.add(l);
  }
  return [...out];
}
