set shell := ["zsh", "-cu"]
# Use PowerShell for recipes on Windows; the recipes below use POSIX-style
# command syntax that the default `cmd` shell cannot interpret.
set windows-shell := ["powershell.exe", "-NoLogo", "-NoProfile", "-Command"]

ts_dir := "projects/ts"
bms_base_packages := "-p bevy_mod_scripting -p bevy_mod_scripting_asset -p bevy_mod_scripting_bindings -p bevy_mod_scripting_bindings_domain -p bevy_mod_scripting_core -p bevy_mod_scripting_derive -p bevy_mod_scripting_display -p bevy_mod_scripting_script -p bevy_mod_scripting_world -p bevy_system_reflection -p test_utils"
bms_packages := bms_base_packages + " -p bevy_mod_scripting_lua -p bevy_mod_scripting_quickjs"

# List all available recipes.
default:
    @just --list

# Install the pinned TypeScript toolchain.
ts-install:
    npm --prefix {{ts_dir}} install

# Create an independent game project from a template (TypeScript by default).
create-game name language="ts":
    npm exec -- tsx scripts/create-game-project.ts --name="{{name}}" --language="{{language}}"

# Compile TypeScript into its isolated QuickJS asset directory.
ts-build:
    npm --prefix {{ts_dir}} run build

# Type-check the TypeScript game without emitting files.
ts-check:
    npm --prefix {{ts_dir}} run check

# Run the Lua 5.5 game.
run-lua:
    cargo run -p script-squadron-lua

# Run the JavaScript game with QuickJS.
run-js:
    cargo run -p script-squadron-js

# Build and run the standalone desktop launcher (debug by default).
run-desktop-demo profile="":
    cargo run --manifest-path examples/desktop-demo-host/Cargo.toml --target-dir target {{profile}}

# Build the TypeScript project and run the Ember Arena acceptance game.
run-ember-arena profile="":
    cargo run {{profile}} -p ember-arena-ts

# Build and run the TypeScript STK racing project.
run-stk-car profile="":
    cargo run {{profile}} -p stk-car-ts

# Convert a local SuperTuxKart asset checkout into portable GLB game resources.
prepare-stk-car source code:
    npm --prefix projects/stk-car run prepare:assets -- --source="{{source}}" --code="{{code}}"

# Type-check, bundle, and simulate Ember Arena gameplay contracts.
test-ember-arena:
    npm --prefix projects/ember-arena test

# Watch, compile, and run the TypeScript game with QuickJS.
run-ts:
    {{ if os_family() == "windows" { "just run-ts-windows" } else { "just run-ts-unix" } }}

# Unix implementation of the TypeScript watch workflow.
run-ts-unix:
    #!/usr/bin/env zsh
    set -e
    npm --prefix {{ts_dir}} run watch &
    watcher_pid=$!
    trap 'kill $watcher_pid 2>/dev/null || true' EXIT INT TERM
    cargo run -p script-squadron-typescript

# Windows/PowerShell variant of run-ts. The zsh recipe above remains the
# default for Unix hosts because its process and signal handling are shell
# specific.
run-ts-windows:
    powershell.exe -NoLogo -NoProfile -Command '$watcher = Start-Process npm -ArgumentList "--prefix","{{ts_dir}}","run","watch" -WindowStyle Hidden -PassThru; try { cargo run -p script-squadron-typescript } finally { Stop-Process -Id $watcher.Id -Force -ErrorAction SilentlyContinue }'

# Check the Lua 5.5 executable project.
check-lua:
    cargo check -p script-squadron-lua

# Check the JavaScript executable project.
check-js:
    cargo check -p script-squadron-js

# Check the TypeScript executable project.
check-ts: ts-check
    cargo check -p script-squadron-typescript

# Check all three isolated executable projects.
check: check-lua check-js check-ts

# Check all language-neutral BMS workspace targets.
bms-check-base:
    cargo check {{bms_base_packages}} --all-targets

# Check the BMS root and language crate with Lua 5.5.
bms-check-lua:
    cargo check -p bevy_mod_scripting --no-default-features --features lua55 --all-targets
    cargo check -p bevy_mod_scripting_lua --no-default-features --features lua55 --all-targets

# Check the BMS root and language crate with QuickJS.
bms-check-js:
    cargo check -p bevy_mod_scripting --no-default-features --features quickjs --all-targets
    cargo check -p bevy_mod_scripting_quickjs --all-targets

# Check the TypeScript alias over the QuickJS runtime.
bms-check-ts:
    cargo check -p bevy_mod_scripting --no-default-features --features typescript --all-targets

# Check the unified runtime with every optional BMS framework capability.
bms-check-full:
    cargo check -p bevy_mod_scripting --no-default-features --features lua55,quickjs,full_scripting --all-targets

# Check every supported BMS runtime configuration.
bms-check: bms-check-base bms-check-lua bms-check-js bms-check-ts bms-check-full

# Execute 600 gameplay frames with the Lua 5.5 VM.
test-lua:
    cargo test -p bevy-runeweave --no-default-features --features lua --lib


# Execute JavaScript gameplay frames with QuickJS.
test-js:
    cargo test -p bevy-runeweave --no-default-features --features js --lib

# Compile TypeScript, then execute it through its dedicated BMS feature.
test-ts: ts-build
    cargo test -p bevy-runeweave --no-default-features --features typescript --lib

# Run all script-engine gameplay tests.
test: test-lua test-js test-ts

# Measure script API hot paths in debug mode and compare them with the local
# baseline. `just bench save` records the baseline; `just bench compare 25`
# fails when any median regresses by more than 25%. Add --release for optimized timings.
bench *args="":
    npm exec -- tsx scripts/benchmark.ts {{args}}

# Test the BMS Lua 5.5 adapter.
bms-test-lua:
    cargo test -p bevy_mod_scripting_lua --no-default-features --features lua55


# Test the BMS QuickJS adapter.
bms-test-js:
    cargo test -p bevy_mod_scripting_quickjs

# Test every retained BMS language adapter.
bms-test: bms-test-lua bms-test-js

# Format all first-party Rust packages.
fmt:
    cargo fmt --all

# Verify first-party Rust formatting without changing files.
fmt-check:
    cargo fmt --all -- --check

# Remove the entire dist/ output directory.
clean:
    npm exec -- tsx scripts/clean.ts

# Remove generated BMS build artifacts.
clean-bms:
    cargo clean {{bms_packages}}

# Build the Lua 5.5 game (debug by default).
build-lua profile="":
    cargo build {{profile}} -p script-squadron-lua

# Build the JavaScript game (debug by default).
build-js profile="":
    cargo build {{profile}} -p script-squadron-js

# Compile TypeScript and build its game (debug by default).
build-ts profile="": ts-build
    cargo build {{profile}} -p script-squadron-typescript

# Build all three games (debug by default).
build profile="":
    just build-lua {{profile}}
    just build-js {{profile}}
    just build-ts {{profile}}

# Package one runtime for a platform. Options include --release and BMS capability flags.
build-runtime platform profile="" capabilities="":
    npm exec -- tsx scripts/build-runtime.ts "{{platform}}" {{profile}} {{capabilities}}

# Package the Windows Lua/QuickJS runtime library.
build-runtime-windows profile="" capabilities="":
    npm exec -- tsx scripts/build-runtime.ts windows {{profile}} {{capabilities}}

# Package a desktop game natively or for Windows x64 on macOS. Defaults to debug and embedded assets.
package-game game *options:
    npm run package:game -- {{if game =~ "^[a-zA-Z0-9_-]+$" { game } else { error("Invalid game directory") }}} {{if options =~ "^[a-zA-Z0-9 -]*$" { options } else { error("Invalid packaging options") }}}

# Package language assets and optionally upload them to a GitHub release.
package-assets language="all" tag="0.0.1":
    npm exec -- tsx --env-file-if-exists=.env scripts/publish-release.ts --tag="{{tag}}" --language="{{language}}" --no-upload

package-assets-js tag="0.0.1":
    just package-assets js "{{tag}}"

package-assets-typescript tag="0.0.1":
    just package-assets typescript "{{tag}}"

package-assets-lua tag="0.0.1":
    just package-assets lua "{{tag}}"

# Upload only changed or missing project assets to a GitHub release.
update-assets tag="0.0.1":
    npm exec -- tsx --env-file=.env scripts/publish-release.ts --tag="{{tag}}"

# Backward-compatible alias for update-assets.
upload-assets tag="0.0.1":
    just update-assets "{{tag}}"

# Singular alias for incremental project asset uploads.
upload-asset tag="0.0.1":
    just update-assets "{{tag}}"

# Package the macOS Lua/QuickJS runtime library.
build-runtime-macos profile="" capabilities="":
    npm exec -- tsx scripts/build-runtime.ts macos {{profile}} {{capabilities}}

# Package the Linux Lua/QuickJS runtime library.
build-runtime-linux profile="" capabilities="":
    npm exec -- tsx scripts/build-runtime.ts linux {{profile}} {{capabilities}}

# Package the Android runtime with Lua and QuickJS.
build-runtime-android profile="" capabilities="":
    npm exec -- tsx scripts/build-runtime.ts android {{profile}} {{capabilities}}

# Package the iOS XCFramework with Lua and QuickJS.
build-runtime-ios profile="" capabilities="":
    npm exec -- tsx scripts/build-runtime.ts ios {{profile}} {{capabilities}}

# Build the Windows runtime and package a complete NSIS installer.
package-windows-installer profile="":
    npm exec -- tsx scripts/package-desktop.ts windows {{profile}}

# Build the macOS runtime and package a signed application in a DMG.
package-macos-dmg profile="":
    npm exec -- tsx scripts/package-desktop.ts macos {{profile}}

# Install, launch, and stream Debug logcat, or assemble the unsigned Release host.
build-android-demo profile="" abis="arm64-v8a":
    npm exec -- tsx scripts/build-android-demo-host.ts {{profile}} --abis="{{abis}}"

# Refresh changed runtimes and package the APK without installation or device access.
package-android-apk profile="" abis="arm64-v8a":
    npm exec -- tsx scripts/package-android.ts {{profile}} --abis="{{abis}}"

# Install the existing Android Debug APK on the selected ADB device.
install artifact:
    {{ if artifact == "apk" { "adb install -r examples/android-demo-host/app/build/outputs/apk/debug/app-debug.apk" } else { error("Supported install target: apk (just install apk)") } }}

# Install and launch the Debug iOS host, or only build the Release host.
build-ios-demo profile="":
    {{ if profile == "--release" { "true" } else { "npm exec -- tsx scripts/prepare-ios-debug-secrets.ts" } }}
    npm exec -- tsx scripts/build-ios-demo-host.ts {{ if profile == "--release" { "--release" } else { "" } }}

# Update the underlying Bevy runtime version to latest (or specified version) and record changes into CHANGELOG.md.
update-bevy version="" check="true":
    npm exec -- tsx scripts/update-bevy-runtime.ts {{ if version != "" { "--version=" + version } else { "" } }} {{ if check == "false" { "--no-check" } else { "" } }}

# Run formatting, project checks, and gameplay tests.
verify: fmt-check bms-check check bms-test test
