#!/usr/bin/env bash
# Boots one iOS Simulator and one Android emulator for the spike.
#   IOS_DEVICE="iPhone 16"  AVD=<name>  bash spike/boot-devices.sh
#   (IOS_DEVICE not found: uses the newest available iPhone)
#   ONLY=android bash spike/boot-devices.sh   (or ONLY=ios) boots one platform
set -euo pipefail
ONLY="${ONLY:-}"
SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
IOS_DEVICE="${IOS_DEVICE:-iPhone 16}"
AVD="${AVD:-$("$SDK/emulator/emulator" -list-avds 2>/dev/null | head -1)}"

if [ "$ONLY" != android ]; then
if ! xcrun simctl help >/dev/null 2>&1; then
  [ "$ONLY" = ios ] && { echo "No iOS Simulator: install Xcode and run: sudo xcode-select -s /Applications/Xcode.app"; exit 1; }
  echo "iOS:     skipped (no Xcode yet). Android only."
else
# The named simulator, or else the newest available iPhone
UDID=$(xcrun simctl list devices available -j | python3 -c "
import json,sys
d=json.load(sys.stdin)['devices']
ios=[(r,x) for r,l in d.items() if 'iOS' in r for x in l]
m=[x for r,x in ios if x['name']==sys.argv[1]] or [x for r,x in sorted(ios, key=lambda t: t[0]) if x['name'].startswith('iPhone')]
print(m[-1]['udid']+'|'+m[-1]['name'] if m else '')" "$IOS_DEVICE")
[ -n "$UDID" ] || { echo "No iPhone simulator. Add an iOS runtime in Xcode > Settings > Components"; exit 1; }
NAME="${UDID#*|}"; UDID="${UDID%%|*}"
xcrun simctl boot "$UDID" 2>/dev/null || true
open -a Simulator
echo "iOS:     $NAME ($UDID)"
fi
fi

if [ "$ONLY" != ios ]; then
[ -n "$AVD" ] || { echo "No Android AVD. Create one in Android Studio > Device Manager"; exit 1; }
if ! "$SDK/platform-tools/adb" devices | grep -q emulator; then
  nohup "$SDK/emulator/emulator" -avd "$AVD" -no-snapshot-save >/tmp/agent-testers-emulator.log 2>&1 &
  "$SDK/platform-tools/adb" wait-for-device
  until [ "$("$SDK/platform-tools/adb" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ]; do sleep 2; done
fi
echo "Android: $AVD ($("$SDK/platform-tools/adb" devices | awk '/emulator/{print $1; exit}'))"
fi
echo
echo "Devices are up. Next: node spike/mcp-latency.mjs"
