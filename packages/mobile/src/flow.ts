// Builds the Maestro flow for a path, step by step, in the form that replays with no model.
// Phase 0 showed that the exact YAML an agent ran does not replay reliably, so the flow differs
// from what ran during exploration in three ways:
//   - after launchApp: wait for animations, then for transient texts seen at launch to go away
//     (iOS Settings banners reflowed the list and the replayed tap hit the wrong row);
//   - swipes that only brought the next target into view become scrollUntilVisible on that
//     target (a bare `scroll` did not take on Android replay);
//   - a swipe with no element step after it is kept, with an explicit direction and a settle.
import { type Selector, selectorYaml } from './selector.ts';

export type Direction = 'up' | 'down' | 'left' | 'right';

export type FlowStep =
  | { kind: 'launch'; appId: string; transient: string[] }
  | { kind: 'tap'; selector: Selector; note?: string }
  | { kind: 'type'; selector: Selector; variable: string }
  | { kind: 'swipe'; direction: Direction }
  | { kind: 'back'; platform: 'ios' | 'android' }
  | { kind: 'assert'; visible: boolean; text: string }
  | { kind: 'bug'; id: string; visible: boolean; text: string; description: string };

const q = (s: string) => JSON.stringify(s);

/** Finger direction -> the way the content scrolls, as scrollUntilVisible names it. */
const SCROLL_FOR_SWIPE: Record<Direction, string> = { up: 'DOWN', down: 'UP', left: 'RIGHT', right: 'LEFT' };

export const SETTLE_AFTER_LAUNCH_MS = 5000;
export const TRANSIENT_WAIT_MS = 10000;
export const SCROLL_TIMEOUT_MS = 20000;

/** YAML for one step as it runs live, during exploration. */
export function stepYaml(step: FlowStep): string {
  switch (step.kind) {
    case 'launch': {
      const out = [`- launchApp:\n    appId: ${q(step.appId)}\n    stopApp: true`, `- waitForAnimationToEnd:\n    timeout: ${SETTLE_AFTER_LAUNCH_MS}`];
      for (const t of step.transient)
        out.push(`- extendedWaitUntil:\n    notVisible: ${q(t)}\n    timeout: ${TRANSIENT_WAIT_MS}\n    optional: true`);
      return out.join('\n');
    }
    case 'tap':
      return `- tapOn:${selectorYaml(step.selector, '    ')}`;
    case 'type':
      return `- tapOn:${selectorYaml(step.selector, '    ')}\n- inputText: \${${step.variable}}`;
    case 'swipe':
      return `- swipe:\n    direction: ${step.direction.toUpperCase()}\n    duration: 400\n- waitForAnimationToEnd:\n    timeout: 3000`;
    case 'back':
      // iOS has no back key: swipe from the left edge, the system back gesture.
      return step.platform === 'android' ? '- back' : '- swipe:\n    start: "1%,50%"\n    end: "85%,50%"\n    duration: 300\n- waitForAnimationToEnd:\n    timeout: 3000';
    case 'assert':
      return `- ${step.visible ? 'assertVisible' : 'assertNotVisible'}: ${q(step.text)}`;
    case 'bug':
      return [
        `# ${step.id}: ${step.description.replace(/\n/g, ' ')}`,
        `- runFlow:`,
        `    label: ${q(`${step.id} still present: ${step.description}`)}`,
        `    when:`,
        `      ${step.visible ? 'visible' : 'notVisible'}: ${q(step.text)}`,
        `    commands:`,
        `      - takeScreenshot: ${step.id}`,
      ].join('\n');
  }
}

function elementSelector(step: FlowStep): Selector | null {
  if ((step.kind === 'tap' || step.kind === 'type') && !step.selector.point) return step.selector;
  if (step.kind === 'assert' && step.visible) return { text: step.text };
  return null;
}

/** The flow file: header, then the steps with swipes folded into scrollUntilVisible. */
export function renderFlow(appId: string, steps: FlowStep[], name: string): string {
  const out: string[] = [`appId: ${appId}`, `name: ${q(name)}`, '---'];
  let swipes: Direction[] = [];
  const flushSwipes = () => { for (const d of swipes) out.push(stepYaml({ kind: 'swipe', direction: d })); swipes = []; };
  for (const step of steps) {
    if (step.kind === 'swipe') { swipes.push(step.direction); continue; }
    if (swipes.length) {
      const sel = elementSelector(step);
      const dirs = new Set(swipes);
      if (sel && dirs.size === 1) {
        out.push(
          `- scrollUntilVisible:\n    element:${selectorYaml(sel, '      ')}\n    direction: ${SCROLL_FOR_SWIPE[swipes[0]]}\n    timeout: ${SCROLL_TIMEOUT_MS}`,
        );
        swipes = [];
      } else flushSwipes();
    }
    out.push(stepYaml(step));
  }
  flushSwipes();
  return out.join('\n') + '\n';
}
