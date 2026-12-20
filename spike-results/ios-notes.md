# iOS spike notes

Device used: **iPhone 17 Pro** (`649DA938-E158-4E5B-89D3-A820B429D4FE`), not the originally
intended `A69F08C0-DB31-41C0-BC31-130D457BB228` (iPhone 17) — see blocker below.

## Steps taken

1. `run`: `launchApp: {stopApp: true}` on `com.apple.Preferences`.
2. `inspect_screen`: Settings root list. "General" resolved as a unique `text:` selector
   (`a11y: "General"`, `rid: com.apple.settings.general`) — no index needed.
3. `run`: `tapOn: "General"`.
4. `inspect_screen`: General screen. "About" resolved as a unique `text:` selector
   (`a11y: "About"`, `rid: About`).
5. `run`: `tapOn: "About"`.
6. `inspect_screen`: About screen shows `"iOS Version, 26.5"` as one element
   (`rid: SW_VERSION_SPECIFIER`), rendered as two visible labels "iOS Version" / "26.5".
   Used `assertVisible: "iOS Version"` — unique, no index or point selector needed.

No selector failed on first try. No `point:` selector was needed — every element had unique
visible text.

## Blocker: original device (`A69F08C0...`) went unreachable

Every Maestro call against `A69F08C0-DB31-41C0-BC31-130D457BB228` (`list_devices`,
`inspect_screen`, `take_screenshot`, `run`) failed with:

```
Device became unreachable during deviceInfo
```

Diagnosis:
- `xcrun simctl list devices` showed the simulator itself as `Booted` and healthy throughout.
- A full `simctl shutdown` + `simctl boot` (twice, with up to 10s settle time) did not clear it.
- A second, freshly booted simulator (`649DA938...`, iPhone 17 Pro) worked immediately with
  the same Maestro MCP connection — ruling out a systemic iOS/Maestro problem.

Conclusion: the Maestro MCP server was holding a stale/broken driver session scoped to that
one device UDID, independent of the simulator's actual OS-level state. The simulator-level
fix (`simctl` reboot) doesn't reach that cached session; only restarting the `maestro mcp`
connection (e.g. via `/mcp` in Claude Code) would have cleared it. Decided with the user to
switch devices rather than restart the MCP connection mid-task.

This is itself a relevant phase-0 finding: Maestro's per-device driver session can get stuck
in a way that survives a simulator reboot, and the only tool-visible symptom is a generic
"Device became unreachable" error with no distinguishing detail between "simulator is down"
and "driver session is stuck."

## Anything surprising

- The "About" screen is reached in exactly two taps from Settings root on this iOS version
  (General → About), matching the design doc's expectation.
- All selectors on this screen were stable, unique visible text — no accessibility gaps
  encountered that would force a `point:` fallback.

## Replay result: FAILED (reproducible, not a flake)

`maestro --device 649DA938-E158-4E5B-89D3-A820B429D4FE test spike-results/ios-flow.yaml`,
run three times from a cold `launchApp`:

- Run 1: XCUITest driver connection itself dropped mid-flow (`Device became unreachable
  while processing viewHierarchy`, `Connection refused` to the local XCUITest HTTP port) —
  an infra-level failure, same symptom class as the original `A69F08C0` blocker, this time on
  the device that had just worked fine interactively through the MCP connection.
- Runs 2 and 3: driver stayed up, but `tapOn: "General"` reported **COMPLETED** while the
  screenshot taken on the next step shows the app landed on **Settings → Apple Intelligence &
  Siri**, not General. Identical outcome both times.

Root cause (inferred from bounds): on a cold launch, the Settings root list shows two
transient banners above "General" — "Apple Account, Sign in to..." and "Ready for Apple
Intelligence" (recorded bounds `y:168-258` and `y:293-345` during interactive exploration).
These resolve/collapse shortly after launch once their account/network check completes,
which reflows every row below upward. Maestro's `tapOn` resolves "General"'s screen
coordinates once, then taps that fixed point; if the reflow finishes between the lookup and
the physical tap, the tap lands wherever the list has shifted to — in this case "Apple
Intelligence & Siri," about one row-height's worth of collapse away from General's original
position, which lines up with the banners' heights.

**So: the exact YAML recorded from live, human/agent-paced exploration does not reliably
replay unattended.** The interactive exploration was slow enough (an MCP round-trip per
step) that the banners had already settled before each tap; the replay runs the same taps
back-to-back fast enough to race the UI settling. This is the clearest answer phase 0 found
to design question 2 ("does the YAML an agent runs replay as a flow?"): not as-is, for
screens with async/transient content — the CLI will need either a post-launch settle wait
(e.g. `waitForAnimationToEnd` or a fixed delay after `launchApp` on screens known to have
network-backed banners) or tap-time re-verification (re-resolve the selector immediately
before tapping, not just when the agent originally looked), not just "copy the exact YAML
the agent ran."
