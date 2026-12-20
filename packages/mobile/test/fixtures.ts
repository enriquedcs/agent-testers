// Scripted Settings screens in Maestro's compact inspect_screen format, for tests.
export type El = Record<string, unknown>;
export interface State { screen: string; sinceLaunch: number; scrolled: boolean; inspects: number; stack: string[]; log: string[] }


const b = (x1: number, y1: number, x2: number, y2: number) => `[${x1},${y1}][${x2},${y2}]`;

function iosCell(label: string, rid: string | null, y: number): El {
  const cell: El = { b: b(16, y, 386, y + 52), a11y: label, c: [{ b: b(60, y + 14, 300, y + 38), txt: label }] };
  if (rid) cell.rid = rid;
  return cell;
}

export function iosScreen(name: string, s: State): El[] {
  const W = 402, H = 874;
  const nav = (title: string, back?: string): El[] => [
    { b: b(0, 54, W, 98), a11y: title, c: back ? [{ b: b(8, 60, 90, 92), a11y: back, rid: 'BackButton' }] : [] },
  ];
  if (name === 'home') {
    const banners = s.sinceLaunch < 2;
    let y = banners ? 360 : 168;
    const kids: El[] = [...nav('Settings')];
    if (banners) {
      kids.push({ b: b(16, 168, 386, 258), a11y: 'Apple Account, Sign in to access your iCloud data', rid: 'com.apple.settings.primaryAppleAccount' });
      kids.push({ b: b(16, 293, 386, 345), a11y: 'Ready for Apple Intelligence' });
    }
    for (const [label, rid] of [['General', 'com.apple.settings.general'], ['Accessibility', 'com.apple.settings.accessibility'],
      ['Apple Intelligence & Siri', 'com.apple.settings.siri'], ['Camera', null], ['Edit', null], ['Edit', null],
      ['Privacy & Security', 'com.apple.settings.privacy']] as [string, string | null][]) {
      kids.push(iosCell(label, rid, y));
      y += 60;
    }
    kids.push({ b: b(340, 800, 380, 840), clickable: true }); // icon button with no label
    kids.push(iosCell('Developer', null, 1200));                // below the fold
    return [{ b: b(0, 0, W, H), a11y: 'Settings', c: kids }];
  }
  if (name === 'general') return [{ b: b(0, 0, W, H), c: [...nav('General', 'Settings'), iosCell('About', 'About', 200), iosCell('Software Update', null, 260)] }];
  if (name === 'about') return [{ b: b(0, 0, W, H), c: [...nav('About', 'General'),
    { b: b(16, 200, 386, 252), a11y: 'iOS Version, 26.5', rid: 'SW_VERSION_SPECIFIER', c: [{ b: b(30, 210, 200, 240), txt: 'iOS Version' }, { b: b(300, 210, 370, 240), txt: '26.5' }] },
    { b: b(16, 260, 386, 312), a11y: 'Name, iPhone', c: [{ b: b(30, 270, 200, 300), txt: 'Name' }, { b: b(30, 330, 370, 360), hint: 'Device name', cls: 'XCUIElementTypeTextField', clickable: true }] }] }];
  throw new Error(name);
}

function androidRow(title: string, summary: string, y: number): El {
  return { b: b(0, y, 1080, y + 200), clickable: true, c: [
    { b: b(180, y + 40, 900, y + 100), txt: title, rid: 'android:id/title' },
    { b: b(180, y + 110, 900, y + 160), txt: summary, rid: 'android:id/summary' },
  ] };
}

export function androidScreen(name: string, s: State): El[] {
  const W = 1080, H = 2400;
  if (name === 'home') {
    const off = s.scrolled ? -1400 : 0;
    const rows = ['Network & internet', 'Connected devices', 'Apps', 'Notifications', 'Battery', 'Storage', 'Sound', 'Display', 'Security', 'Privacy', 'System', 'About emulated device']
      .map((t, i) => androidRow(t, `${t} settings`, 300 + i * 220 + off));
    return [{ b: b(0, 0, W, H), c: [{ b: b(0, 200, W, H), scroll: true, rid: 'com.android.settings:id/recycler_view', c: rows }] }];
  }
  if (name === 'about') return [{ b: b(0, 0, W, H), c: [
    { b: b(0, 120, W, 260), txt: 'About emulated device', rid: 'com.android.settings:id/collapsing_toolbar' },
    androidRow('Android version', '17', 400), androidRow('Build number', 'sdk_gphone64_arm64', 620)] }];
  throw new Error(name);
}

export function screenJson(platform: 'ios' | 'android', s: State): string {
  const elements = platform === 'ios' ? iosScreen(s.screen, s) : androidScreen(s.screen, s);
  return JSON.stringify({ ui_schema: { platform, abbreviations: {}, defaults: {} }, elements });
}


export const initialState = (): State => ({ screen: 'home', sinceLaunch: 99, scrolled: false, inspects: 0, stack: [], log: [] });
