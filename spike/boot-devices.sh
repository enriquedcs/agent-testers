#!/usr/bin/env bash
# Boots one iOS Simulator and one Android emulator for the spike.
#   IOS_DEVICE="iPhone 16"  AVD=<name>  bash spike/boot-devices.sh
#   ONLY=android bash spike/boot-devices.sh   (or ONLY=ios) boots one platform
set -euo pipefail
ONLY="${ONLY:-}"
SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
IOS_DEVICE="${IOS_DEVICE:-iPhone 16}"
AVD="${AVD:-$("$SDK/emulator/emulator" -list-avds 2>/dev/null | head -1)}"

if [ "$ONLY" != android ]; then
UDID=$(xcrun simctl list devices available -j | python3 -c "
import json,sys
d=json.load(sys.stdin)['devices']
m=[x['udid'] for r,l in d.items() if 'iOS' in r for x in l if x['name']==sys.argv[1]]
print(m[-1] if m else '')" "$IOS_DEVICE")
[ -n "$UDID" ] || { echo "No simulator named '$IOS_DEVICE'. Pick one from: xcrun simctl list devices available"; exit 1; }
xcrun simctl boot "$UDID" 2>/dev/null || true
open -a Simulator
echo "iOS:     $IOS_DEVICE ($UDID)"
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
