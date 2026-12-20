import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScreen, buildEntries, formatEntry, vanishedLabels } from '../src/hierarchy.ts';
import { chooseSelector, resolve, selectorYaml } from '../src/selector.ts';
import { renderFlow } from '../src/flow.ts';
import { screenJson, initialState, type State } from './fixtures.ts';

const ios = (over: Partial<State> = {}) => parseScreen(screenJson('ios', { ...initialState(), ...over }));
const android = (over: Partial<State> = {}) => parseScreen(screenJson('android', { ...initialState(), ...over }));
const byLabel = (entries: ReturnType<typeof buildEntries>, label: string, nth = 0) => entries.filter((e) => e.label === label)[nth];

test('look lists an iOS cell and its own text once, with the cell id', () => {
  const s = ios();
  const entries = buildEntries(s);
  const general = entries.filter((e) => e.label === 'General');
  assert.equal(general.length, 1);
  assert.equal(general[0].id, 'com.apple.settings.general');
  assert.match(formatEntry(general[0]), /^\[\d+\] \w+ "General" #com\.apple\.settings\.general$/);
  assert.ok(!entries.some((e) => e.label === 'Developer'), 'off-screen rows are not listed');
});

test('stable unique id wins; Maestro resolves it to exactly that element', () => {
  const s = ios();
  const entries = buildEntries(s);
  const c = chooseSelector(s, byLabel(entries, 'General'), entries);
  assert.equal(c.strategy, 'id');
  assert.deepEqual(c.selector, { id: 'com.apple.settings.general' });
  assert.deepEqual(resolve(s, c.selector), [c.node]);
});

test('shared Android ids fall back to the full text', () => {
  const s = android({ scrolled: true });
  const entries = buildEntries(s);
  const about = byLabel(entries, 'About emulated device');
  assert.ok(about, 'row visible after scrolling');
  const c = chooseSelector(s, about, entries);
  assert.equal(c.strategy, 'text');
  assert.deepEqual(c.selector, { text: 'About emulated device' });
});

test('repeated text gets an index, in top-to-bottom order', () => {
  const s = ios();
  const entries = buildEntries(s);
  const second = byLabel(entries, 'Edit', 1);
  const c = chooseSelector(s, second, entries);
  assert.equal(c.strategy, 'text+index');
  assert.deepEqual(c.selector, { text: 'Edit', index: 1 });
});

test('an unlabelled icon falls back to a point in percent', () => {
  const s = ios();
  const entries = buildEntries(s);
  const icon = entries.find((e) => !e.label && e.kind === 'button')!;
  const c = chooseSelector(s, icon, entries);
  assert.equal(c.strategy, 'point');
  assert.match(c.selector.point!, /^\d+%,\d+%$/);
});

test('text with regex characters still resolves (Maestro also accepts the exact string)', () => {
  const s = ios();
  const entries = buildEntries(s);
  const c = chooseSelector(s, byLabel(entries, 'Apple Intelligence & Siri'), entries);
  assert.notEqual(c.strategy, 'point');
  assert.equal(resolve(s, { text: 'Privacy & Security' }).length, 1);
  assert.equal(resolve(s, { text: 'iOS Version.*' }).length, 0);
});

test('banners seen at launch and gone once settled are reported as transient', () => {
  const early = ios({ sinceLaunch: 0 }), settled = ios({ sinceLaunch: 5 });
  assert.deepEqual(vanishedLabels(early, settled).sort(), ['Apple Account, Sign in to access your iCloud data', 'Ready for Apple Intelligence']);
  // The reflow that broke phase 0: General moved up once the banners went away.
  const g0 = buildEntries(early).find((e) => e.label === 'General')!.bounds.y1;
  const g1 = buildEntries(settled).find((e) => e.label === 'General')!.bounds.y1;
  assert.ok(g0 > g1);
});

test('flow: launch waits for transients; swipes before a tap become scrollUntilVisible', () => {
  const yaml = renderFlow('com.android.settings', [
    { kind: 'launch', appId: 'com.android.settings', transient: ['Ready for Apple Intelligence'] },
    { kind: 'swipe', direction: 'up' },
    { kind: 'swipe', direction: 'up' },
    { kind: 'tap', selector: { text: 'About emulated device' } },
    { kind: 'assert', visible: true, text: 'Android version' },
    { kind: 'swipe', direction: 'left' },
  ], 'demo');
  assert.match(yaml, /^appId: com\.android\.settings\nname: "demo"\n---\n- launchApp:\n {4}appId: "com\.android\.settings"\n {4}stopApp: true\n- waitForAnimationToEnd:/);
  assert.match(yaml, /- extendedWaitUntil:\n {4}notVisible: "Ready for Apple Intelligence"\n {4}timeout: 10000\n {4}optional: true/);
  assert.match(yaml, /- scrollUntilVisible:\n {4}element: "About emulated device"\n {4}direction: DOWN\n {4}timeout: 20000\n- tapOn: "About emulated device"/);
  assert.ok(!/- scroll\n/.test(yaml), 'no bare scroll');
  assert.match(yaml, /- swipe:\n {4}direction: LEFT\n {4}duration: 400\n- waitForAnimationToEnd:\n {4}timeout: 3000\n$/);
});

test('selector YAML forms', () => {
  assert.equal(selectorYaml({ text: 'General' }, '    '), ' "General"');
  assert.equal(selectorYaml({ id: 'a.b' }, '    '), '\n    id: "a.b"');
  assert.equal(selectorYaml({ text: 'Edit', index: 1 }, '    '), '\n    text: "Edit"\n    index: 1');
  assert.equal(selectorYaml({ text: 'Edit', relation: { kind: 'below', text: 'Camera' } }, '  '), '\n  text: "Edit"\n  below: "Camera"');
  assert.equal(selectorYaml({ point: '50%,80%' }, '    '), '\n    point: "50%,80%"');
});
