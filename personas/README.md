# Personas

One JSON file per persona, `personas/<id>.json`. Shared by the mobile and web testers.

| Field | Type | Meaning |
|---|---|---|
| `name` | string | Who the persona is, shown in the report |
| `goal` | string | What they try to do, in their words |
| `locale` | string | BCP 47 tag, e.g. `es-MX` |
| `darkMode` | boolean | Dark appearance |
| `textScale` | number | 1.0 = default; 1.5 = large text; 2.0 = largest accessibility size |
| `network` | `"wifi"` \| `"4g"` \| `"3g"` \| `"edge"` \| `"offline"` | Network condition |
| `reduceMotion` | boolean | Reduce motion / animations off |
| `increaseContrast` | boolean | Increase contrast / high-contrast text |
| `ios` | `{ "device": "iPhone 17" }` | Simulator name (`xcrun simctl list devices`) |
| `android` | `{ "avd": "Pixel_8" }` | AVD name (`emulator -list-avds`) |
| `web` | `{ "device": "Desktop Chrome", "browser"?: "chromium" \| "webkit" \| "firefox" }` | Playwright device name |

A platform block is required only for the platforms the persona runs on. How each field is
applied per platform, and which ones a platform cannot apply, is written in the report header.
