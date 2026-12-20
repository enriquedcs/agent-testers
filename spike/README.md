# Phase 0 spike

Two questions decide the design. Run this on a Mac.

1. **Is Maestro fast enough to be the agent's driver?** One agent step is: read the screen,
   take a screenshot, run one command. If a step takes more than ~5 s, exploration gets slow
   and we need a lower-level driver for exploring (and keep Maestro for replay only).
2. **Does the YAML an agent runs replay as a flow?** If yes, the core idea holds on iOS and
   Android with no trace-to-flow compiler.

## Steps

```bash
bash spike/check-env.sh          # what is missing, and how to install it (installs nothing)
bash spike/boot-devices.sh       # boots an iOS Simulator and an Android emulator
                                 # ONLY=android (or ONLY=ios) to start with one platform
node spike/mcp-latency.mjs       # question 1 -> spike-results/latency.json
```

Question 2: open Claude Code in this folder (it loads `.mcp.json`, which starts
`maestro mcp`) and say:

```
Do the task in spike/AGENT_TASK.md
```

Then replay the two flows with the commands at the end of that file.

## What to bring back

- `spike-results/latency.json`
- the two flows, the two notes files, and whether each replay passed
- how long the agent took per platform

## Read before deciding

- Maestro's own guidance for agents is "prefer one full flow over many single-command
  calls". The CLI may need to batch a few steps per call if one command per call is slow.
- Maestro cannot drive a physical iPhone. Simulators only on iOS.
