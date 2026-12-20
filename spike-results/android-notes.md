# Android spike notes

Device used: `emulator-5554` (Pixel_8), as given.

## Steps taken

1. `run`: `launchApp: {stopApp: true}` on `com.android.settings`.
2. `inspect_screen`: Settings homepage list. "About emulated device" was not on the first
   visible page (list ends at "Storage"); needed a scroll before it appeared.
3. `run`: `scroll`.
4. `inspect_screen`: After scrolling, "About emulated device" visible with unique `text:`
   selector (`rid: android:id/title`, text "About emulated device").
5. `run`: `tapOn: "About emulated device"`.
6. `inspect_screen`: the About screen itself already shows "Android version" (value "17")
   and "Build number" directly — no further navigation needed past this one tap.
   Used `assertVisible: "Android version"` — unique, no index or point selector needed.

No selector failed on first try. No `point:` selector was needed.

## Anything surprising

- Android's "About emulated device" screen surfaces the software version directly on that
  page (no extra "Software information" sub-screen on this emulator image), one tap fewer
  than iOS's General → About path.
- The home list required exactly one `scroll` before the target row appeared — worth noting
  for the CLI's `look`/`swipe` loop, since the agent can't assume the target is on the first
  screen.

## Replay result: FAILED (reproducible)

`maestro --device emulator-5554 test spike-results/android-flow.yaml`, from a cold
`launchApp`: `launchApp` and `scroll` both reported **COMPLETED** (scroll took ~3s, no
error), but the screen hierarchy captured at the next step's failure shows the homepage
still at its unscrolled top position ("Google" / "Network & internet" / ... / "Storage"),
identical to the very first, pre-scroll screenshot taken during interactive exploration.
`tapOn: "About emulated device"` then timed out after 17s retrying against that unscrolled
hierarchy and failed with `Element not found`.

The bare `- scroll` command (no direction/distance given) does not reliably reproduce, on an
unattended cold-launch replay, the same list position it reached during interactive,
paced exploration — even though both runs issued the identical single `scroll` command. This
is the Android counterpart to the iOS finding above: a YAML flow recorded from live
exploration is not guaranteed to replay deterministically with no model, for any screen whose
layout depends on load/animation timing. A more robust recorded flow would need an explicit
`scroll: {direction: DOWN}` with a wait for the list to settle, or a repeat-until-visible
scroll loop, rather than a single bare `scroll`.
