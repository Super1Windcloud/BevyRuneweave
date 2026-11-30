import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { courseFor, courses, defaultCourse } from "../modules/stk-car/game/src/courses.ts";
import { Circuit, Race, angleDelta, clamp, emptyControls, fixedStep } from "../modules/stk-car/game/src/race.ts";
import { PcSession } from "../modules/stk-car/game/src/session.ts";
import { load } from "./game-fixture.ts";

test("default course is the brighter Hacienda with complete models, audio, minimap and attribution", () => {
  assert.equal(defaultCourse.id, "hacienda"); assert.equal(defaultCourse.defaultLaps, 3);
  const night = courseFor("lighthouse")!;
  assert.ok(defaultCourse.environment.illuminance >= 30000);
  assert.ok(defaultCourse.environment.brightness > night.environment.brightness);
  assert.ok(defaultCourse.environment.sun[0] > night.environment.sun[0]);
  const assets = resolve(import.meta.dirname, "../modules/stk-car/game/assets");
  const manifest = JSON.parse(readFileSync(resolve(assets, "asset-manifest.json"), "utf8")) as { files: string[] };
  for (const path of [defaultCourse.trackModel, defaultCourse.skyModel, defaultCourse.music, defaultCourse.minimap.image, "licenses/hacienda.txt"]) assert.ok(manifest.files.includes(path), path);
  assert.match(readFileSync(resolve(assets, "licenses/hacienda.txt"), "utf8"), /CC-BY-SA/);
});

test("converted pickups use the collision surface and keep explicit no-drop coordinates", () => {
  const lighthouse = courseFor("lighthouse")!;
  const nitro = lighthouse.pickups.find((pickup) => pickup.kind === "small-nitro" && pickup.position[0] === 27.05)!;
  assert.ok(Math.abs(nitro.position[1] - -17.02848) < 0.0001);
  assert.ok(nitro.normal && Math.abs(Math.hypot(...nitro.normal) - 1) < 0.0001);
  const arroyo = defaultCourse.pickups.find((pickup) => pickup.kind === "item" && pickup.position[0] === 195.16)!;
  assert.ok(Math.abs(arroyo.position[1] - -12.48173) < 0.0001);
  const cocoa = courseFor("cocoa_temple")!;
  const airborne = cocoa.pickups.find((pickup) => pickup.kind === "big-nitro" && pickup.position[0] === -54.04)!;
  assert.deepEqual(airborne.position, [-54.04, 0.1, 117.15]);
  assert.equal(airborne.normal, undefined);
});
test("Hacienda driveline supports a full playable lap and keeps its high scores separate", () => {
  const circuit = new Circuit(defaultCourse.route), race = new Race(circuit, [], 1);
  assert.equal(circuit.nodes.length, 109); race.start();
  for (let tick = 0; tick < 90000 && race.phase !== "finished"; tick++) {
    const player = race.player, target = circuit.sample(player.routeDistance + Math.max(5, player.speed * 0.35), -1);
    const error = angleDelta(Math.atan2(target.x - player.x, -(target.z - player.z)) - player.heading);
    race.step(fixedStep, { ...emptyControls(), throttle: race.phase === "countdown" ? 0 : Math.abs(error) > 0.4 && player.speed > 15 ? 0 : 1,
      steer: clamp(error * 2.8, -1, 1), brake: Math.abs(error) > 0.8 && player.speed > 12 });
  }
  assert.equal(race.phase, "finished"); assert.equal(race.lapTimes.length, 1);
  const session = new PcSession(), dayKey = session.bestKey;
  session.settings.trackId = "lighthouse"; assert.notEqual(session.bestKey, dayKey); assert.ok(session.bestKey.startsWith("pc-lighthouse-"));
});
test("PC and mobile start the daylight map with its own model, music and minimap", () => {
  for (const platform of ["macos", "android", "ios"]) {
    const game = load("en-US", platform);
    for (let i = 0; i < 5; i++) game.press("Enter");
    assert.equal(game.models.get("track"), defaultCourse.trackModel);
    assert.equal(game.images.get("map"), defaultCourse.minimap.image);
    assert.equal(game.voices.get("music")?.path, defaultCourse.music);
    assert.equal(game.texts.get("lap"), "1 / 3");
  }
});
test("all 21 race courses support a complete lap in both directions", () => {
  assert.equal(courses.length, 21);
  for (const course of courses) for (const reverse of [false, true]) {
    const circuit = new Circuit(reverse ? [...course.route].reverse() : course.route);
    const race = new Race(circuit, [], 1, { difficulty: 1, aiCount: 0, mode: "time-trial", kartId: "tux" });
    race.start();
    for (let tick = 0; tick < 90_000 && race.phase !== "finished"; tick++) {
      const player = race.player;
      const target = circuit.sample(player.routeDistance + Math.max(4.5, player.speed * 0.4));
      const error = angleDelta(Math.atan2(target.x - player.x, -(target.z - player.z)) - player.heading);
      race.step(fixedStep, { ...emptyControls(), throttle: race.phase === "countdown" || player.speed > 8 ? 0 : 0.8,
        steer: clamp(error * 3.4, -1, 1), brake: player.speed > 9 || Math.abs(error) > 0.65 && player.speed > 5 });
    }
    assert.equal(race.phase, "finished", `${course.id}, reverse=${reverse}`);
    assert.equal(race.lapTimes.length, 1);
  }
});
