#!/usr/bin/env bash
# Checks that the tools the spike needs are installed. Read-only: installs nothing.
set -u
ok=0
check() { # name, command
  if out=$(eval "$2" 2>&1); then printf 'OK    %-16s %s\n' "$1" "$(echo "$out" | head -1)"
  else printf 'MISS  %-16s %s\n' "$1" "$3"; ok=1; fi
}
check "macOS"          "sw_vers -productVersion"            "the spike needs a Mac for the iOS Simulator"
check "Xcode"          "xcodebuild -version"                "install Xcode from the App Store, then: sudo xcode-select -s /Applications/Xcode.app"
check "simctl"         "xcrun simctl list runtimes | grep -m1 iOS" "open Xcode > Settings > Components and add an iOS runtime"
check "Java 17+"       "java -version 2>&1 | head -1"       "brew install openjdk@17"
check "Android SDK"    "ls \"\${ANDROID_HOME:-$HOME/Library/Android/sdk}/platform-tools/adb\"" "install Android Studio, or set ANDROID_HOME"
check "emulator"       "\"\${ANDROID_HOME:-$HOME/Library/Android/sdk}/emulator/emulator\" -list-avds | head -1 | grep ." "create an AVD in Android Studio > Device Manager"
check "Maestro"        "maestro --version"                  "curl -fsSL https://get.maestro.mobile.dev | bash"
check "Node.js 22+"    "node --version"                     "brew install node"
check "Claude Code"    "claude --version"                   "npm install -g @anthropic-ai/claude-code"
exit $ok
