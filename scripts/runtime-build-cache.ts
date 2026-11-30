import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

export type RuntimePlatform = "windows" | "macos" | "linux" | "android" | "ios";
const root = resolve(import.meta.dirname, "..");

export function ensureRuntime(platform: RuntimePlatform, release: boolean, env: NodeJS.ProcessEnv = {}): void {
  execFileSync(process.execPath, [
    "--import", "tsx", join(root, "scripts/build-runtime.ts"), platform, "--if-needed", ...(release ? ["--release"] : []),
  ], { cwd: root, env: { ...process.env, ...env }, stdio: "inherit" });
}

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return ["target", ".git", "node_modules"].includes(entry.name) ? [] : files(path);
    return entry.isFile() || entry.isSymbolicLink() ? [path] : [];
  }).sort();
}

export function runtimeFingerprint(
  directory: string, platform: RuntimePlatform, settings: unknown, env: NodeJS.ProcessEnv = process.env,
): string {
  const hash = createHash("sha256");
  const add = (name: string, value: Buffer | string) => {
    const bytes = typeof value === "string" ? Buffer.from(value) : value;
    hash.update(JSON.stringify([name, bytes.byteLength])).update(bytes);
  };
  const addFile = (path: string) => {
    add(relative(directory, path), existsSync(path) ? readFileSync(path) : "");
  };
  add("settings", JSON.stringify(settings));
  for (const path of ["Cargo.toml", "Cargo.lock", "build.rs", "rust-toolchain.toml", "assets/branding/bevy_icon.png",
    "scripts/build-runtime.ts", "scripts/runtime-build-cache.ts"]) addFile(join(directory, path));
  for (const path of ["src", "bevy_mod_scripting", platform === "ios" ? "crates/runtime-staticlib" : "crates/runtime-cdylib",
    "include", ...(platform === "windows" ? ["build-support"] : [])]) {
    for (const file of files(join(directory, path))) addFile(file);
  }
  const cargoConfigs = new Set([resolve(env.CARGO_HOME ?? join(homedir(), ".cargo"))]);
  for (let current = directory; ; current = dirname(current)) {
    cargoConfigs.add(join(current, ".cargo"));
    if (current === dirname(current)) break;
  }
  for (const config of cargoConfigs) {
    addFile(join(config, "config"));
    addFile(join(config, "config.toml"));
  }
  for (const name of Object.keys(env).sort()) {
    if (/^(RUST(?:C(?:_WRAPPER|_WORKSPACE_WRAPPER)?|FLAGS|UP_TOOLCHAIN)|CARGO_ENCODED_RUSTFLAGS|CARGO_(?:BUILD|PROFILE|TARGET|FEATURE)_.*|(?:CFLAGS|CXXFLAGS|CPPFLAGS|LDFLAGS|CC|CXX|AR)(?:_.*)?|SDKROOT|DEVELOPER_DIR|MACOSX_DEPLOYMENT_TARGET)$/.test(name)) {
      add(name, env[name] ?? "");
    }
  }
  const dotenv = join(directory, ".env");
  const scriptKey = env.RUNEWEAVE_SCRIPT_KEY?.trim() ? env.RUNEWEAVE_SCRIPT_KEY : existsSync(dotenv)
    ? readFileSync(dotenv, "utf8").split(/\r?\n/).map((line) => line.trim())
      .find((line) => line.startsWith("RUNEWEAVE_SCRIPT_KEY="))?.slice("RUNEWEAVE_SCRIPT_KEY=".length).trim().replace(/^['"]+|['"]+$/g, "")
    : undefined;
  add("script-key", scriptKey ?? "");
  return hash.digest("hex");
}

function artifactInventory(directory: string): string {
  return JSON.stringify(files(directory).filter((file) => file !== join(directory, "build-info.txt"))
    .map((file) => [relative(directory, file).split(/[\\/]/).join("/"), statSync(file).size]));
}

export function runtimeIsCurrent(directory: string, fingerprint: string): boolean {
  try {
    const metadata = readFileSync(join(directory, "build-info.txt"), "utf8").split(/\r?\n/);
    return metadata.includes(`inputs_sha256=${fingerprint}`) && metadata.includes(`artifacts=${artifactInventory(directory)}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** Publish only after the build and the completeness checks have succeeded. */
export function publishRuntime(
  destination: string, fingerprint: () => string, metadata: string, build: (staging: string) => void, ifNeeded: boolean,
): boolean {
  for (let attempt = 0; attempt < 2; attempt++) {
    const inputs = fingerprint();
    if (ifNeeded && runtimeIsCurrent(destination, inputs)) return false;

    mkdirSync(dirname(destination), { recursive: true });
    const transaction = mkdtempSync(join(dirname(destination), ".runtime-staging-"));
    const staging = join(transaction, "package");
    const backup = join(transaction, "previous");
    mkdirSync(join(staging, "lib"), { recursive: true });
    try {
      build(staging);
      if (fingerprint() !== inputs) {
        if (attempt === 0) console.log("Runtime build inputs changed during the build. Retrying with the current inputs.");
        continue;
      }
      writeFileSync(join(staging, "build-info.txt"), `${metadata}inputs_sha256=${inputs}\nartifacts=${artifactInventory(staging)}\n`);
      if (existsSync(destination)) renameSync(destination, backup);
      try {
        renameSync(staging, destination);
      } catch (error) {
        if (existsSync(backup) && !existsSync(destination)) renameSync(backup, destination);
        throw error;
      }
      return true;
    } finally {
      rmSync(transaction, { recursive: true, force: true });
    }
  }
  throw new Error("Runtime build inputs kept changing during the build");
}
