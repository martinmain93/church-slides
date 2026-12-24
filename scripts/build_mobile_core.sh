#!/usr/bin/env bash
# Build the phone apps' core (crates/mobile) for iOS: the Rust library for
# iPhones and the simulator, its Swift bindings (UniFFI), packaged as
# build/mobile/ChurchSlidesCore.xcframework with ChurchSlidesCore.swift beside it.
#
#   scripts/build_mobile_core.sh            # release
#   PROFILE=debug scripts/build_mobile_core.sh
#   CHURCH_SLIDES_SENTRY_DSN= scripts/build_mobile_core.sh   # from source: no feedback address
#
# Needs: rustup target add aarch64-apple-ios aarch64-apple-ios-sim; Xcode.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../crates/mobile"

profile="${PROFILE:-release}"
flag=$([[ "$profile" == release ]] && echo --release || true)
out="../../build/mobile"
lib="libchurch_slides_mobile"

# Where Send feedback goes: from the environment or scripts/release.local.env
# (git-ignored, so not in a work tree), as the web build does. Without it, the
# app offers email. A release build has to have it, or say it's meant to have
# none with CHURCH_SLIDES_SENTRY_DSN= (set, and empty).
said_none=$([[ -n "${CHURCH_SLIDES_SENTRY_DSN+set}" && -z "$CHURCH_SLIDES_SENTRY_DSN" ]] && echo yes || true)
if [[ -z "${CHURCH_SLIDES_SENTRY_DSN+set}" && -f ../../scripts/release.local.env ]]; then
  CHURCH_SLIDES_SENTRY_DSN="$(sed -nE "s/^CHURCH_SLIDES_SENTRY_DSN=[\"']?([^\"'[:space:]#]*).*/\1/p" ../../scripts/release.local.env | head -1)"
fi
export CHURCH_SLIDES_SENTRY_DSN="${CHURCH_SLIDES_SENTRY_DSN:-}"
if [[ -n "$CHURCH_SLIDES_SENTRY_DSN" ]]; then
  echo "feedback address: included"
elif [[ "$profile" == release && -z "$said_none" ]]; then
  echo "feedback address: none found. Put CHURCH_SLIDES_SENTRY_DSN in scripts/release.local.env," >&2
  echo "or to build without one: CHURCH_SLIDES_SENTRY_DSN= scripts/build_mobile_core.sh" >&2
  exit 1
else
  echo "feedback address: not included, so Send feedback offers email"
fi

# The app's minimum iOS (apps/ios/project.yml), so SQLite and the rest link
# without "built for newer iOS" warnings.
export IPHONEOS_DEPLOYMENT_TARGET=17.0
for target in aarch64-apple-ios aarch64-apple-ios-sim; do
  cargo build $flag --lib --target "$target"
done
# Bindings come from the library's own metadata, built for this Mac.
cargo build $flag --lib
rm -rf "$out" && mkdir -p "$out/bindings" "$out/headers"
cargo run $flag --quiet --bin uniffi-bindgen -- generate \
  --library "target/$profile/$lib.dylib" --language swift --out-dir "$out/bindings"

cp "$out"/bindings/*.h "$out/headers/"
cat "$out"/bindings/*.modulemap > "$out/headers/module.modulemap"
xcodebuild -create-xcframework \
  -library "target/aarch64-apple-ios/$profile/$lib.a" -headers "$out/headers" \
  -library "target/aarch64-apple-ios-sim/$profile/$lib.a" -headers "$out/headers" \
  -output "$out/ChurchSlidesCore.xcframework" >/dev/null
cp "$out"/bindings/*.swift "$out/"
echo "built $out/ChurchSlidesCore.xcframework and $(ls "$out"/*.swift)"
