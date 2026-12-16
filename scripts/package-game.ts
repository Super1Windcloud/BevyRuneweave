import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createZip, discoverProjects, prepareAssets, prepareScript } from "./publish-release.js";

const root = resolve(import.meta.dirname, "..");
const host = process.platform === "darwin" ? "macos" : process.platform === "win32" ? "windows" : process.platform;
const usage = "just package-game <project> [macos|windows|linux] [--release] [--embed|--external]";
const windowsTarget = "x86_64-pc-windows-msvc";

export function options([game, ...args]: string[], buildHost: string = host) {
  if (!game || !/^[\w-]+$/.test(game)) throw new Error(usage);
  const platform = args[0] && !args[0].startsWith("-") ? args.shift() : buildHost;
  const cross = buildHost === "macos" && platform === "windows";
  if (!platform || !["macos", "windows", "linux"].includes(platform) || (platform !== buildHost && !cross)) {
    throw new Error(`Unsupported target on ${buildHost}. ${usage}`);
  }
  if (args.some(arg => !["--release", "--embed", "--external"].includes(arg)) ||
      (args.includes("--external") && args.includes("--embed"))) throw new Error(usage);
  return { game, platform, cross, profile: args.includes("--release") ? "release" : "debug",
    mode: args.includes("--external") ? "external" : "embed" };
}

function windowsEnvironment() {
  // Homebrew's LLVM is keg-only on both Apple Silicon and Intel Macs.
  const paths = [process.env.PATH, "/opt/homebrew/opt/llvm/bin", "/usr/local/opt/llvm/bin"].filter(Boolean);
  const env = { ...process.env, PATH: paths.join(delimiter) };
  try {
    execFileSync("cargo", ["xwin", "--version"], { stdio: "ignore", env });
  } catch {
    throw new Error("Install cargo-xwin with cargo install cargo-xwin");
  }
  const installed = execFileSync("rustup", ["target", "list", "--installed"], { encoding: "utf8" });
  if (!installed.split(/\s+/).includes(windowsTarget)) throw new Error(`Run rustup target add ${windowsTarget}`);
  try {
    execFileSync("llvm-rc", ["/?"], { stdio: "ignore", env });
    execFileSync("llvm-readobj", ["--version"], { stdio: "ignore", env });
  } catch {
    throw new Error("Install LLVM with brew install llvm or add llvm-rc and llvm-readobj to PATH");
  }
  return env;
}

export function gameInfo(assets: string, language: string, entry: string) {
  const config = JSON.parse(readFileSync(join(assets, "engineConfig.json"), "utf8"));
  const { name, version, appName, script, icon } = config;
  if (config.schemaVersion !== 1 || typeof name !== "string" || !/^[a-zA-Z0-9][\w-]{0,63}$/.test(name) ||
      typeof version !== "string" || !version.trim() || /[\x00-\x1f"]/.test(version) ||
      script?.language !== (language === "ts" ? "typescript" : language) || script.entry !== entry ||
      /[\\:\x00-\x1f]/.test(entry) || entry.split("/").some(part => ["", ".", ".."].includes(part))) {
    throw new Error("Invalid engineConfig.json or script mismatch with module.json");
  }
  const title = typeof appName === "string" && appName.trim() ? appName.trim() : name;
  if (/[<>:"/\\|?*\x00-\x1f]|\.$/.test(title) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(title)) {
    throw new Error("appName must be a portable file name");
  }
  const local = typeof icon === "string" && !/^https?:\/\//i.test(icon);
  if (local && (!icon.endsWith(".png") || /[\\:]/.test(icon) ||
      icon.split("/").some((p: string) => ["", ".", ".."].includes(p)))) throw new Error("Invalid local PNG icon");
  const png = local ? join(assets, icon) : join(root, "assets/branding/bevy_icon.png");
  return { name, title, version, png };
}

type Info = ReturnType<typeof gameInfo>;

function macBundle(contents: string, info: Info, staging: string) {
  const icons = join(staging, "Game.iconset");
  mkdirSync(icons);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const side = String(size * scale);
      const file = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
      execFileSync("sips", ["-z", side, side, info.png, "--out", join(icons, file)]);
    }
  }
  const resources = join(contents, "Resources");
  mkdirSync(resources, { recursive: true });
  execFileSync("iconutil", ["-c", "icns", icons, "-o", join(resources, "Game.icns")]);
  const plist = join(contents, "Info.plist");
  writeFileSync(plist, JSON.stringify({
    CFBundlePackageType: "APPL", CFBundleExecutable: info.name, CFBundleIconFile: "Game.icns",
    CFBundleIdentifier: "org.runeweave.game." + info.name.replaceAll("_", "-"),
    CFBundleName: info.title, CFBundleDisplayName: info.title, NSHighResolutionCapable: true,
    CFBundleVersion: info.version, CFBundleShortVersionString: info.version,
  }));
  execFileSync("plutil", ["-convert", "xml1", plist]);
}

function windowsIcon(png: string, staging: string) {
  const data = readFileSync(png);
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  if (width !== height || width > 256 || width < 1) throw new Error("Windows icons require a square PNG up to 256px");
  const header = Buffer.alloc(22);
  header.set([0, 0, 1, 0, 1, 0, width % 256, height % 256, 0, 0, 1, 0, 32, 0]);
  header.writeUInt32LE(data.length, 14);
  header.writeUInt32LE(header.length, 18);
  const path = join(staging, "game.ico");
  writeFileSync(path, Buffer.concat([header, data]));
  return path;
}

async function main() {
  const { game, platform, profile, mode, cross } = options(process.argv.slice(2));
  const env = cross ? windowsEnvironment() : process.env;
  const [project] = discoverProjects(game);
  if (!project) throw new Error(`Unknown project: ${game}`);
  const info = gameInfo(project.assets, project.language, project.scriptEntry);
  const base = join(root, "dist/games", game, platform, profile);
  mkdirSync(base, { recursive: true });
  const staging = mkdtempSync(join(base, ".build-"));
  const output = join(staging, "output");
  const app = join(output, info.title + ".app");
  const contents = join(app, "Contents");
  const mac = platform === "macos";
  const win = platform === "windows";
  const bin = mac ? join(contents, "MacOS") : output;
  const executable = join(bin, mac ? info.name : info.title + (win ? ".exe" : ""));
  const assets = join(mode === "embed" ? staging : mac ? join(contents, "Resources") : output, "assets");
  try {
    mkdirSync(bin, { recursive: true });
    prepareAssets(project, assets, await prepareScript(project));
    gameInfo(assets, project.language, project.scriptEntry);
    const archive = mode === "embed" ? join(staging, "game.zip") : "";
    if (archive) createZip(assets, archive);
    if (mac) macBundle(contents, info, staging);
    const build = cross ? ["xwin", "build", "--target", windowsTarget] : ["build"];
    const messages = execFileSync("cargo", [...build, "-p", "game-runner", "--message-format=json-render-diagnostics",
      ...(profile === "release" ? ["--release"] : [])], {
      cwd: root, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
      env: { ...env,
        RUNEWEAVE_GAME_ZIP: archive, RUNEWEAVE_GAME_ID: info.name,
        RUNEWEAVE_GAME_TITLE: info.title, RUNEWEAVE_GAME_VERSION: info.version,
        ...(win ? { RUNEWEAVE_GAME_ICON: windowsIcon(info.png, staging) } : {}),
      },
    });
    const artifact = messages.trim().split("\n").map(line => JSON.parse(line))
      .find(message => message.reason === "compiler-artifact" && message.target.name === "game-runner" && message.executable);
    if (!artifact) throw new Error("Cargo did not produce a game runner");
    cpSync(artifact.executable, executable);
    if (mac) {
      execFileSync("codesign", ["--force", "--sign", "-", app]);
      execFileSync("codesign", ["--verify", "--strict", app]);
    }
    if (cross) {
      const headers = execFileSync("llvm-readobj", ["--file-header", "--coff-resources", executable],
        { env, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
      const binary = readFileSync(executable);
      if (!headers.includes("IMAGE_FILE_MACHINE_AMD64") || !headers.includes("GROUP_ICON") ||
          !headers.includes("VERSIONINFO") || !binary.includes(readFileSync(info.png)) ||
          !binary.includes(Buffer.from(info.title, "utf16le")) || !binary.includes(Buffer.from(info.version, "utf16le"))) {
        throw new Error("Windows x64 executable or game resources failed verification");
      }
      if (archive && !binary.includes(readFileSync(archive))) throw new Error("Embedded game ZIP is missing");
      if (!readFileSync(join(assets, project.scriptEntry)).subarray(0, 5).equals(Buffer.from("RWSC\x01"))) {
        throw new Error("Expected an encrypted script entry");
      }
      console.log("Verified Windows x64 package statically. Run the EXE with --check-package on Windows.");
    } else {
      execFileSync(executable, ["--check-package"], {
        cwd: staging, stdio: "inherit",
        env: { ...process.env, HOME: staging, XDG_CACHE_HOME: staging, LOCALAPPDATA: staging },
      });
    }
    const destination = join(base, mode);
    const previous = staging + ".previous";
    if (existsSync(destination)) renameSync(destination, previous);
    try {
      renameSync(output, destination);
    } catch (error) {
      if (existsSync(previous)) renameSync(previous, destination);
      throw error;
    }
    if (existsSync(previous)) rmSync(previous, { recursive: true, force: true });
    console.log(`Packaged ${info.title} ${info.version} → ${destination}`);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
