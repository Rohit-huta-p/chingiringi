#!/bin/zsh

# ------------------------------------------------------------------------------
# Xcode Cloud — post-clone hook for the Chingiringi Expo (React Native) app.
#
# WHY THIS EXISTS
#   The native `ios/` project is intentionally NOT committed — it is gitignored
#   and regenerated from app.json + config plugins by `expo prebuild` (Continuous
#   Native Generation). So a fresh Xcode Cloud clone has no
#   `chingiring-app/ios/Chingiringi.xcworkspace` to open, and the build fails with
#   "Workspace Chingiringi.xcworkspace does not exist". This script runs right
#   after the clone and BEFORE Xcode Cloud resolves CocoaPods / builds, and it
#   generates that workspace (applying our patch-package + config-plugin fixes).
#
# PLACEMENT
#   Xcode Cloud looks for `ci_scripts/` next to the project/workspace it builds —
#   i.e. inside `ios/`. `ios/` is gitignored, so ONLY this `ci_scripts/` subpath
#   is un-ignored (see chingiring-app/.gitignore). `expo prebuild` below then
#   generates the rest of `ios/` around this folder.
# ------------------------------------------------------------------------------

set -e

# CocoaPods and some Ruby tooling crash without a UTF-8 locale, which CI images
# frequently leave unset (surfaces as a `String#unicode_normalize` error during
# `pod install`). Pin it up front.
export LANG=en_US.UTF-8
export LC_ALL=en_US.UTF-8

echo "▸ ci_post_clone: preparing the Expo native iOS project"

# 1. Node — not preinstalled on the Xcode Cloud image. Take the official build
#    from nodejs.org and check it against the SHA-256 published with it. Not
#    Homebrew: its node@22 could not start there (it wanted an older simdjson
#    library than the one installed with it). Xcode Cloud Macs are Apple silicon.
NODE_VERSION=22.24.0
NODE_SHA256=3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b
curl -fsSL --retry 3 -o /tmp/node.tar.gz "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-darwin-arm64.tar.gz"
echo "$NODE_SHA256  /tmp/node.tar.gz" | shasum -a 256 -c -
mkdir -p "$HOME/node"
tar -xzf /tmp/node.tar.gz -C "$HOME/node" --strip-components 1
export PATH="$HOME/node/bin:$PATH"
node -v   # if Node cannot start, stop here rather than at `npm ci`
npm -v
export HOMEBREW_NO_AUTO_UPDATE=1   # for the CocoaPods install further down

# 2. Install JS deps from the Expo app root (this repo is a monorepo:
#    backend/ + chingiring-app/). We install with --ignore-scripts and apply
#    patches ourselves: the `postinstall-postinstall` helper (a patch-package
#    companion) shells out to `yarn run postinstall` whenever it finds yarn on
#    PATH, which is unreliable on a CI image — so we skip lifecycle scripts and
#    run patch-package directly. This applies
#    patches/@api.video+react-native-livestream (portrait broadcast + the
#    New-Architecture GO-LIVE crash fix), which MUST be in node_modules before
#    prebuild generates the native project.
cd "$CI_PRIMARY_REPOSITORY_PATH/chingiring-app"
npm ci --ignore-scripts
npx patch-package

# The app reads EXPO_PUBLIC_* when Xcode bundles the JavaScript, and `.env` is
# not committed, so write one with the values the store builds use from eas.json.
# They ship inside the app, so they are not secrets. An existing .env is kept.
[ -f .env ] || node -e '
const env = require("./eas.json").build.production.env;
if (!env.EXPO_PUBLIC_API_URL) throw new Error("eas.json: production has no EXPO_PUBLIC_API_URL");
for (const [k, v] of Object.entries(env)) if (k.startsWith("EXPO_PUBLIC_")) console.log(`${k}=${v}`);
' > .env

# 3. Generate ios/ (and run ./plugins/withIosBuildFixes — the HaishinKit / Swift
#    build fix). --clean forces a fresh, complete project: on a clean Xcode Cloud
#    clone this folder holds only ci_scripts/, and --clean guarantees prebuild
#    regenerates the workspace instead of mistaking that for an existing build.
#    (It deletes ios/ first, including this script — harmless: the script is already
#    running, and git restores it on the next clone.) CI=1 normalizes Xcode Cloud's
#    own uppercase CI value, which has tripped Expo's non-interactive parsing.
export CI=1
npx expo prebuild --platform ios --no-install --clean

# 4. CocoaPods — ships on recent Xcode Cloud images; install via Homebrew if not
#    (brew keeps `pod` on PATH, unlike a --user-install gem on system Ruby).
if ! command -v pod > /dev/null 2>&1; then
  brew install cocoapods
fi
cd ios
pod install

# 5. Two phases inside xcodebuild run Metro, after this script has ended. Both
#    source .xcode.env.local:
#      a) expo-updates' "Generate updates resources" (Pods target, runs first).
#         It bundles the whole app without loading .env, and caches the result.
#      b) "Bundle React Native code and images". It does load .env, but with CI
#         set it reuses that cache instead of resetting it.
#    So the EXPO_PUBLIC_* settings must be real environment variables here, or the
#    app ships with them blank: no server address, so every request goes to
#    localhost. A local build does not show this (it resets the cache).
sed -n "s/^\(EXPO_PUBLIC_[A-Z0-9_]*\)=\(.*\)$/export \1='\2'/p" ../.env >> .xcode.env.local
grep -q "^export EXPO_PUBLIC_API_URL='http" .xcode.env.local \
  || { echo "▸ ci_post_clone: EXPO_PUBLIC_API_URL is missing from .env" >&2; exit 1; }
#    Also persist a normalized CI value so Metro / `expo export:embed` doesn't
#    choke on Xcode Cloud's uppercase one.
echo "export CI=1" >> .xcode.env.local

echo "▸ ci_post_clone: Chingiringi.xcworkspace is ready"
