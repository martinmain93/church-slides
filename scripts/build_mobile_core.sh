#!/usr/bin/env bash
# Build the phone apps' core (crates/mobile) for iOS: the Rust library for
# iPhones and the simulator, its Swift bindings (UniFFI), packaged as
# build/mobile/ChurchSlidesCore.xcframework with ChurchSlidesCore.swift beside it.
#
#   scripts/build_mobile_core.sh            # release
#   PROFILE=debug scripts/build_mobile_core.sh
#
# Needs: rustup target add aarch64-apple-ios aarch64-apple-ios-sim; Xcode.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../crates/mobile"

profile="${PROFILE:-release}"
flag=$([[ "$profile" == release ]] && echo --release || true)
out="../../build/mobile"
lib="libchurch_slides_mobile"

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
