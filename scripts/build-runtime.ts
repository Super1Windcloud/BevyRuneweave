import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { publishRuntime, runtimeFingerprint, type RuntimePlatform as Platform } from "./runtime-build-cache.js";

const platforms: Platform[] = ["windows", "macos", "linux", "android", "ios"];
const root = resolve(import.meta.dirname, "..");
const dist = resolve(process.env.RUNEWEAVE_DIST_DIR ?? join(root, "dist", "runtimes"));
const targetDir = resolve(process.env.CARGO_TARGET_DIR ?? join(root, "target"));
const platformArg = process.argv[2];
const options = process.argv.slice(3);
const capabilityOptions = {
  "--documentation": "documentation",
  "--dynamic-components": "dynamic_components",
  "--script-systems": "script_systems",
  "--full-scripting": "full_scripting",
} as const;
const supportedOptions = new Set(["--release", "--if-needed", ...Object.keys(capabilityOptions)]);
const unknownOptions = options.filter((option) => !supportedOptions.has(option));
if (unknownOptions.length) throw new Error(`Unsupported argument: ${unknownOptions.join(", ")}`);
const profile = options.includes("--release") ? "release" : "debug";
const ifNeeded = options.includes("--if-needed");
const cargoProfileArgs = profile === "release" ? ["--release"] : [];
const cargoFeatures = [...new Set(options.flatMap((option) => option in capabilityOptions
  ? [capabilityOptions[option as keyof typeof capabilityOptions]]
  : []))].sort();
const cargoFeatureArgs = cargoFeatures.length ? ["--features", cargoFeatures.join(",")] : [];
const capabilities = cargoFeatures.includes("full_scripting")
  ? ["documentation", "dynamic_components", "script_systems"]
  : cargoFeatures;

function run(command: string, args: string[], env?: NodeJS.ProcessEnv) {
  execFileSync(command, args, { cwd: root, stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: targetDir, ...env } });
}
function output(command: string, args: string[]) {
  return execFileSync(command, args, { cwd: root, encoding: "utf8" }).trim();
}
let compiler: string, cargo: string;
function hostTarget() { return compiler.split(/\r?\n/).find((line) => line.startsWith("host: "))!.slice(6); }
function hostOs(): Platform | "unknown" {
  const target = hostTarget();
  return target.includes("apple-darwin") ? "macos" : target.includes("pc-windows") ? "windows" : target.includes("unknown-linux") ? "linux" : "unknown";
}
function values(name: string, fallback: string) { return (process.env[name] ?? fallback).split(",").map((item) => item.trim()).filter(Boolean); }
function requireTarget(target: string) {
  if (!output("rustup", ["target", "list", "--installed"]).split(/\r?\n/).includes(target)) throw new Error(`Rust target '${target}' is not installed; run: rustup target add ${target}`);
}
function targetPlatform(target: string): Exclude<Platform, "android" | "ios"> | "unknown" {
  return target.includes("windows") ? "windows" : target.includes("apple-darwin") ? "macos" : target.includes("linux") ? "linux" : "unknown";
}
function crossCargoArgs(target: string) {
  if (target.endsWith("-pc-windows-msvc")) {
    try {
      output("cargo", ["xwin", "--version"]);
    } catch {
      throw new Error("Cross-compiling MSVC Windows runtimes requires cargo-xwin; install it with 'cargo install cargo-xwin'");
    }
    return ["xwin", "build"];
  }
  try {
    output("zig", ["version"]);
    output("cargo-zigbuild", ["--version"]);
  } catch {
    throw new Error("Cross-compiling GNU desktop runtimes requires Zig and cargo-zigbuild; install them with 'brew install zig' and 'cargo install cargo-zigbuild'");
  }
  return ["zigbuild"];
}
function isAndroidNdk(directory: string) {
  return existsSync(join(directory, "source.properties")) && existsSync(join(directory, "toolchains", "llvm", "prebuilt"));
}
function androidNdk() {
  const configured = process.env.ANDROID_NDK_HOME ?? process.env.ANDROID_NDK_ROOT;
  if (configured) {
    const directory = resolve(configured);
    if (!isAndroidNdk(directory)) throw new Error(`Configured Android NDK is invalid: ${directory}`);
    return directory;
  }

  const defaults = process.platform === "darwin"
    ? [join(homedir(), "Library", "Android", "sdk")]
    : process.platform === "win32"
      ? [join(process.env.LOCALAPPDATA ?? homedir(), "Android", "Sdk")]
      : [join(homedir(), "Android", "Sdk")];
  const sdkRoots = [...new Set([
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    ...defaults,
  ].filter((value): value is string => Boolean(value)).map((value) => resolve(value)))];

  for (const sdk of sdkRoots) {
    const sideBySide = join(sdk, "ndk");
    if (existsSync(sideBySide)) {
      const versions = readdirSync(sideBySide, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && isAndroidNdk(join(sideBySide, entry.name)))
        .map((entry) => entry.name)
        .sort((left, right) => right.localeCompare(left, undefined, { numeric: true }));
      if (versions[0]) return join(sideBySide, versions[0]);
    }
    const legacy = join(sdk, "ndk-bundle");
    if (isAndroidNdk(legacy)) return legacy;
  }
  throw new Error("Android NDK was not found; install it with sdkmanager 'ndk;<version>' or set ANDROID_NDK_HOME");
}
function buildPackage(platform: Platform, architecture: string, target: string, toolchain: unknown, build: (staging: string) => void) {
  const destination = resolve(dist, platform, architecture);
  if (!destination.toLowerCase().startsWith(`${dist.toLowerCase()}${process.platform === "win32" ? "\\" : "/"}`)) throw new Error(`Refusing to replace output outside ${dist}`);
  const metadata = `package=${platform === "ios" ? "bevy-runeweave-runtime-staticlib" : "bevy-runeweave-runtime-cdylib"}\nplatform=${platform}\nbackends=lua,quickjs\nscript_languages=lua,js,typescript\ncapabilities=${capabilities.join(",")}\ntarget=${target}\nprofile=${profile}\n`;
  const fingerprint = () => runtimeFingerprint(root, platform, { compiler, cargo, target, profile, cargoFeatures, toolchain });
  const built = publishRuntime(destination, fingerprint, metadata, (staging) => {
    console.log(`Building runtime: ${platform}/${architecture} (${profile})`);
    cpSync(join(root, "include", "game_runtime.h"), join(staging, "game_runtime.h"));
    build(staging);
  }, ifNeeded);
  console.log(`${built ? "Runtime package" : "Runtime up to date"}: ${destination}`);
}
function desktop(platform: Exclude<Platform, "android" | "ios">) {
  if (platform === "macos" && hostOs() !== "macos") throw new Error("macOS runtimes can only be built on macOS");
  const fallback = platform === hostOs() ? hostTarget() : platform === "windows" ? "x86_64-pc-windows-msvc" : "x86_64-unknown-linux-gnu";
  for (const target of values(`${platform.toUpperCase()}_TARGETS`, fallback)) {
    if (targetPlatform(target) !== platform) throw new Error(`Target '${target}' does not belong to platform '${platform}'`);
    const cross = target !== hostTarget();
    const extension = platform === "windows" ? ".dll" : platform === "macos" ? ".dylib" : ".so";
    const libraryName = platform === "windows" ? "bevy_runeweave.dll" : `libbevy_runeweave${extension}`;
    buildPackage(platform, target, target, null, (staging) => {
      requireTarget(target);
      const cargoArgs = cross ? crossCargoArgs(target) : ["build"];
      run("cargo", [...cargoArgs, ...cargoProfileArgs, ...cargoFeatureArgs, "--lib", "-p", "bevy-runeweave-runtime-cdylib", "--target", target]);
      cpSync(join(targetDir, target, profile, libraryName), join(staging, "lib", libraryName));
      if (platform === "macos") run("install_name_tool", ["-id", "@rpath/libbevy_runeweave.dylib", join(staging, "lib", libraryName)]);
    });
  }
}
function android() {
  const mapping: Record<string, string> = {
    "arm64-v8a": "aarch64-linux-android",
    x86_64: "x86_64-linux-android",
  };
  const ndk = androidNdk();
  const api = process.env.ANDROID_PLATFORM ?? "26";
  const ndkVersion = readFileSync(join(ndk, "source.properties"), "utf8");
  console.log(`Android NDK: ${ndk}`);
  for (const abi of values("ANDROID_ABIS", "arm64-v8a")) {
    if (!Object.hasOwn(mapping, abi)) throw new Error(`Unsupported Android ABI '${abi}'; supported ABIs: arm64-v8a, x86_64`);
    const target = mapping[abi];
    buildPackage("android", abi, target, { ndk, ndkVersion, api }, (staging) => {
      requireTarget(target);
      run("cargo", ["ndk", "-t", abi, "-P", api, "-o", join(staging, "lib"), "build", ...cargoProfileArgs, ...cargoFeatureArgs, "--lib", "-p", "bevy-runeweave-runtime-cdylib"], { ANDROID_NDK_HOME: ndk, ANDROID_NDK_ROOT: ndk });
      const abiDirectory = join(staging, "lib", abi);
      const nested = join(abiDirectory, "libbevy_runeweave.so");
      if (!existsSync(nested)) throw new Error(`Android runtime was not produced for ${abi}`);
      renameSync(nested, join(staging, "lib", "libbevy_runeweave.so"));
      rmdirSync(abiDirectory);
    });
  }
}
function vendoredLua(target: string) {
  const buildRoot = join(targetDir, target, profile, "build");
  const library = readdirSync(buildRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("mlua-sys-"))
    .map((entry) => join(buildRoot, entry.name, "out", "lib", "liblua5.5.a"))
    .find((candidate) => existsSync(candidate));
  if (!library) throw new Error(`Vendored Lua library was not produced for ${target}`);
  return library;
}
function ios() {
  if (hostOs() !== "macos") throw new Error("iOS runtimes can only be built on macOS");
  const device = [...new Set(values("IOS_DEVICE_TARGETS", "aarch64-apple-ios"))].sort();
  const simulator = [...new Set(values("IOS_SIMULATOR_TARGETS", ""))].sort();
  if (!device.length && !simulator.length) throw new Error("No iOS device or simulator targets were configured");
  if (device.some((target) => !/^aarch64e?-apple-ios$/.test(target)) ||
    simulator.some((target) => !["aarch64-apple-ios-sim", "x86_64-apple-ios"].includes(target))) {
    throw new Error("iOS targets must match their configured device or simulator SDK");
  }
  const deploymentTarget = process.env.IOS_DEPLOYMENT_TARGET ?? "13.0";
  const toolchain = { xcode: output("xcodebuild", ["-version"]), deploymentTarget };
  buildPackage("ios", "xcframework", [...device, ...simulator].join(","), toolchain, (staging) => {
    const work = mkdtempSync(join(staging, ".ios-"));
    try {
      const framework = ["-create-xcframework"];
      for (const [variant, targets] of [["device", device], ["simulator", simulator]] as const) {
        if (!targets.length) continue;
        const archives = targets.map((target) => {
          requireTarget(target);
          run("cargo", ["build", ...cargoProfileArgs, ...cargoFeatureArgs, "--lib", "-p", "bevy-runeweave-runtime-staticlib", "--target", target], { IPHONEOS_DEPLOYMENT_TARGET: deploymentTarget });
          const archive = join(work, `${target}.a`);
          run("libtool", ["-static", "-o", archive, join(targetDir, target, profile, "libbevy_runeweave.a"), vendoredLua(target)]);
          return archive;
        });
        // An XCFramework can contain a device library and a separate simulator library.
        const variantDirectory = join(work, variant);
        mkdirSync(variantDirectory);
        const library = join(variantDirectory, "libbevy_runeweave.a");
        if (archives.length === 1) renameSync(archives[0], library);
        else run("lipo", ["-create", ...archives, "-output", library]);
        framework.push("-library", library, "-headers", join(root, "include"));
      }
      const destination = join(staging, "lib", "BevyRuneweave.xcframework");
      run("xcodebuild", [...framework, "-output", destination]);
      if (!existsSync(join(destination, "Info.plist"))) throw new Error("iOS XCFramework was not produced");
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
}

if (["-h", "--help"].includes(platformArg)) { console.log("Usage: npm exec -- tsx scripts/build-runtime.ts <windows|macos|linux|android|ios> [--if-needed] [--release] [--documentation] [--dynamic-components] [--script-systems] [--full-scripting]"); process.exit(0); }
if (!platforms.includes(platformArg as Platform)) throw new Error("Unsupported or missing platform");
compiler = output(process.env.RUSTC ?? "rustc", ["-vV"]);
cargo = output("cargo", ["--version"]);
const platform = platformArg as Platform;
platform === "android" ? android() : platform === "ios" ? ios() : desktop(platform);
console.log(`Runtime packages are available under ${dist}`);
