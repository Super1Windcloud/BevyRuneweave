import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { gameInfo, options } from "./package-game.js";
import { discoverProjects } from "./publish-release.js";

test("defaults to a local embedded debug game and rejects unsupported targets and modes", () => {
  const { platform, profile, mode, cross } = options(["ts"]);
  assert.equal(cross, false);
  assert.equal(profile, "debug");
  assert.equal(mode, "embed");
  assert.deepEqual(options(["lua", platform, "--external", "--release"]),
    { game: "lua", platform, mode: "external", profile: "release", cross: false });
  for (const args of [["../ts"], ["ts", "--embed", "--external"], ["ts", "--unknown"],
    ["ts", "android"]]) {
    assert.throws(() => options(args));
  }
});

test("only macOS to Windows uses xwin, with both asset layouts and profiles", () => {
  assert.deepEqual(options(["stk-car", "windows", "--release"], "macos"), {
    game: "stk-car", platform: "windows", mode: "embed", profile: "release", cross: true,
  });
  assert.deepEqual(options(["ts", "windows", "--external"], "macos"), {
    game: "ts", platform: "windows", mode: "external", profile: "debug", cross: true,
  });
  assert.equal(options(["lua", "windows"], "windows").cross, false);
  assert.throws(() => options(["js", "linux"], "macos"));
  assert.throws(() => options(["js", "windows"], "linux"));
  assert.throws(() => options(["js", "macos"], "windows"));
});

test("selects one project and validates existing game metadata across languages", () => {
  for (const directory of ["ts", "lua", "js", "stk-car", "ember-arena"]) {
    const projects = discoverProjects(directory);
    assert.deepEqual(projects.map(project => project.directory), [directory]);
    const [project] = projects;
    const info = gameInfo(project.assets, project.language, project.scriptEntry);
    assert.ok(info.title && info.name && info.version);
  }
});

test("rejects mismatched scripts, unsafe paths and invalid display names", t => {
  const base = join(import.meta.dirname, "../dist/games");
  mkdirSync(base, { recursive: true });
  const assets = mkdtempSync(join(base, ".config-"));
  t.after(() => rmSync(assets, { recursive: true, force: true }));
  const config = { schemaVersion: 1, name: "demo", version: "1.0.0", script: { language: "typescript", entry: "game.js" } };
  for (const change of [{ name: "../escape" }, { appName: "CON" }, { icon: "../bad.png" },
    { version: "" }, { script: { language: "js", entry: "game.js" } },
    { script: { language: "typescript", entry: "../game.js" } }]) {
    writeFileSync(join(assets, "engineConfig.json"), JSON.stringify({ ...config, ...change }));
    assert.throws(() => gameInfo(assets, "ts", "game.js"));
  }
});
