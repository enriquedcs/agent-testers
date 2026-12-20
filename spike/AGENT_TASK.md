# Spike task for Claude Code

You are testing whether an agent that acts only through Maestro leaves behind a flow that
replays. Use only the `maestro` MCP server's tools. Do not use `adb`, `xcrun` or coordinates
you read on a screenshot.

For each booted device (`list_devices`: one iOS, one Android):

1. Start the platform's Settings app with `run`:
   iOS `appId: com.apple.Preferences`, Android `appId: com.android.settings`, then `- launchApp`.
2. Goal, as a new user would: **find the screen that shows the device's software version**
   (iOS: General > About; Android: About phone / About emulated device).
3. Before every action, call `inspect_screen`. Act with one `run` call per step, using a
   selector copied verbatim from the hierarchy: `id:` if unique, else the full `text:`, else
   `text:` + `index:`. Use `point:` only when nothing else exists, and note it.
4. After each successful step, append exactly the YAML you ran to
   `spike-results/<platform>-flow.yaml`. The file starts with the `appId` header,
   `---` and `- launchApp: {stopApp: true}`.
5. At the end, add `- assertVisible:` with a text you saw on the version screen.
6. Write `spike-results/<platform>-notes.md`: steps taken, any selector that failed the first
   time and why, any step that needed `point:`, and anything that surprised you.

Then replay each flow with no model, from a terminal:

```
maestro --device <ios id>     test spike-results/ios-flow.yaml
maestro --device <android id> test spike-results/android-flow.yaml
```
