import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import { publishRuntime, runtimeFingerprint, runtimeIsCurrent } from "./runtime-build-cache.js";

function fixture(t: TestContext) {
  const parent = resolve(import.meta.dirname, "../dist");
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, "runtime-cache-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path: string, contents: string) => {
    const filename = join(root, path);
    mkdirSync(dirname(filename), { recursive: true });
    writeFileSync(filename, contents);
  };
  return { root, write };
}

test("runtime fingerprints track dirty runtime sources and settings while ignoring game and host edits", (t) => {
  const { root, write } = fixture(t);
  write("Cargo.lock", "lock");
  write("src/lib.rs", "runtime");
  write("bevy_mod_scripting/src/lib.rs", "binding");
  write("include/game_runtime.h", "header");
  write("crates/runtime-cdylib/src/lib.rs", "dynamic");
  write("crates/runtime-staticlib/src/lib.rs", "static");
  write(".env", "GITHUB_TOKEN=fixture\nRUNEWEAVE_SCRIPT_KEY=example\n");
  const settings = { profile: "debug", target: "aarch64-linux-android" };
  const fingerprint = () => runtimeFingerprint(root, "android", settings, {});
  const initial = fingerprint();
  write("projects/stk-car/modules/stk-car/game/src/stk-car.ts", "game edit");
  write("examples/android-demo-host/app/src/main/Host.kt", "host edit");
  write(".env", "GITHUB_TOKEN=other-fixture\nRUNEWEAVE_SCRIPT_KEY=example\n");
  write("crates/runtime-staticlib/src/lib.rs", "iOS-only edit");
  assert.equal(fingerprint(), initial);
  assert.notEqual(runtimeFingerprint(root, "android", { ...settings, profile: "release" }, {}), initial);
  assert.notEqual(runtimeFingerprint(root, "android", { ...settings, target: "x86_64-linux-android" }, {}), initial);
  assert.notEqual(runtimeFingerprint(root, "android", settings, { RUSTFLAGS: "-C opt-level=3" }), initial);
  assert.notEqual(runtimeFingerprint(root, "android", settings, { RUNEWEAVE_SCRIPT_KEY: "other" }), initial);
  for (const path of ["src/lib.rs", "bevy_mod_scripting/src/lib.rs", "Cargo.lock", "include/game_runtime.h", "crates/runtime-cdylib/src/lib.rs"]) {
    const previous = fingerprint();
    write(path, "changed");
    assert.notEqual(fingerprint(), previous, path);
  }
});

test("legacy, stale, and incomplete runtime packages are rebuilt and failed builds preserve the last package", (t) => {
  const { root, write } = fixture(t);
  const destination = join(root, "android/arm64-v8a");
  write("android/arm64-v8a/build-info.txt", "profile=debug\n");
  let builds = 0;
  let inputs = "first";
  const build = (staging: string) => {
    builds++;
    writeFileSync(join(staging, "lib/libbevy_runeweave.so"), `runtime ${inputs}`);
  };
  const ensure = () => publishRuntime(destination, () => inputs, "profile=debug\n", build, true);
  assert.equal(ensure(), true);
  assert.equal(ensure(), false);
  assert.equal(builds, 1);
  inputs = "updated";
  assert.throws(() => publishRuntime(destination, () => inputs, "", () => { throw new Error("build failed"); }, true), /build failed/);
  assert.ok(runtimeIsCurrent(destination, "first"));
  assert.equal(ensure(), true);
  assert.match(readFileSync(join(destination, "lib/libbevy_runeweave.so"), "utf8"), /updated/);
  unlinkSync(join(destination, "lib/libbevy_runeweave.so"));
  assert.equal(ensure(), true);
  assert.equal(builds, 3);
});

test("input changes during a build are retried before publishing the package", (t) => {
  const { root } = fixture(t);
  const destination = join(root, "macos/aarch64-apple-darwin");
  let inputs = "starting";
  let builds = 0;
  const built = publishRuntime(destination, () => inputs, "", (staging) => {
    builds++;
    writeFileSync(join(staging, "lib/libbevy_runeweave.dylib"), inputs);
    inputs = "settled";
  }, true);
  assert.equal(built, true);
  assert.equal(builds, 2);
  assert.ok(runtimeIsCurrent(destination, "settled"));
  assert.equal(readFileSync(join(destination, "lib/libbevy_runeweave.dylib"), "utf8"), "settled");
});
