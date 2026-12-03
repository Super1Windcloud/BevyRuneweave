import assert from "node:assert/strict";
import test from "node:test";
import { bonusPowerup, powerupModels, type PowerupKind } from "../modules/stk-car/game/src/powerups.ts";
import { angleDelta, Circuit, Race, emptyControls, fixedStep, type PickupPlacement, type Racer } from "../modules/stk-car/game/src/race.ts";
import { courseFor } from "../modules/stk-car/game/src/courses.ts";
import { SceneWalls } from "../modules/stk-car/game/src/scene-walls.ts";
import { readLocalAsset } from "./asset-fixture.ts";
import { preparePowerupModels } from "./prepare-powerup-models.ts";
import { load } from "./game-fixture.ts";

const circuit = new Circuit([[0, 0, 0], [0, 0, -100], [100, 0, -100], [100, 0, 0]].map((center) => ({ center, width: 12 })));
function setup(aiCount = 1, pickups: PickupPlacement[] = [], walls?: SceneWalls, desktopItems = true) {
  const race = new Race(circuit, pickups, 3, { desktopItems, mode: "normal", kartId: "tux", difficulty: 1, aiCount }, walls);
  race.phase = "racing"; race.elapsed = 10;
  return race;
}
function place(racer: Racer, distance: number, y = 0) {
  Object.assign(racer, circuit.sample(distance), { y, routeDistance: distance, progress: distance, lane: 0 });
}
function equip(racer: Racer, kind: PowerupKind, count = 1) {
  racer.powerup = { kind, count, readyAt: 0 };
}
const fire = { ...emptyControls(), useItem: true };

test("desktop bonus boxes favor catch-up items behind the leader and replace the held stack", () => {
  const rolls = Array.from({ length: 100 }, (_, i) => (i + 0.5) / 100);
  const leading = rolls.map((roll) => bonusPowerup(roll, 1, 4)), trailing = rolls.map((roll) => bonusPowerup(roll, 4, 4));
  assert.ok(leading.filter((item) => item.kind === "bowling").length > trailing.filter((item) => item.kind === "bowling").length);
  assert.ok(trailing.some((item) => item.kind === "parachute"));
  assert.ok(trailing.some((item) => item.count === 3));
  assert.ok(!leading.some((item) => item.kind === "parachute"));
  const pickup = { kind: "item", position: [0, 0.25, -20] };
  const race = setup(0, [pickup]); place(race.player, 20); equip(race.player, "parachute", 3);
  race.step(fixedStep, emptyControls());
  assert.notEqual(race.player.powerup?.kind, "parachute");
  assert.equal(race.player.powerup?.count, 1);
  assert.equal(race.pickups[0].cooldown, 2 - fixedStep);
  assert.equal(race.player.item, false);
  const mobile = setup(0, [pickup], undefined, false); place(mobile.player, 20);
  mobile.step(fixedStep, emptyControls());
  assert.equal(mobile.player.item, true);
  assert.equal(mobile.pickups[0].cooldown, 7 - fixedStep);
});

test("desktop item weights sample the source field and rank curves and substitute early explosives", () => {
  const rolls = Array.from({ length: 2000 }, (_, i) => (i + 0.5) / 2000);
  const count = (field: number, rank: number, elapsed: number, kind: PowerupKind, stack = 1) =>
    rolls.filter((roll) => { const item = bonusPowerup(roll, rank, field, elapsed); return item.kind === kind && item.count === stack; }).length;
  // Solo weights 140:300:100 for gum, bowling and zipper.
  assert.ok(Math.abs(count(1, 1, 0, "bowling") - 2000 * 300 / 540) <= 1);
  assert.equal(count(1, 1, 0, "bowling", 3), 0);
  assert.ok(count(4, 4, 15, "zipper", 3) > count(2, 2, 15, "zipper", 3));
  assert.ok(count(4, 4, 15, "zipper", 3) > count(4, 2, 15, "zipper", 3));
  assert.ok(count(4, 4, 14.99, "bowling") > count(4, 4, 15, "bowling"));
  assert.equal(count(1, 1, 0, "bowling"), count(1, 1, 15, "bowling"));
});

test("one desktop item press consumes one charge even across collision substeps", () => {
  const race = setup(0); place(race.player, 20); race.player.speed = 25; equip(race.player, "zipper", 3);
  race.step(0.05, { ...fire, throttle: 1 });
  assert.equal(race.player.powerup?.count, 2);
  assert.ok(race.player.zipperTime > 4.4);
  assert.ok(race.player.speed > 29);
  race.step(0.05, { ...emptyControls(), throttle: 1 });
  assert.equal(race.player.powerup?.count, 2);
});

test("bubblegum protects forward and leaves a slowing trap when fired rearward", () => {
  const race = setup(1, [{ kind: "banana", position: [0, 0.25, -20] }]);
  place(race.player, 20); place(race.racers[1], 13); equip(race.player, "bubblegum", 2);
  race.step(fixedStep, fire);
  assert.equal(race.player.stun, 0);
  assert.equal(race.player.shieldTime, 0, "the banana consumes the shield");
  assert.equal(race.player.powerup?.count, 1);
  race.step(fixedStep, { ...fire, itemRear: true, lookBack: false });
  const prop = race.powerups!.props[0];
  assert.equal(prop.kind, "bubblegum");
  assert.ok(prop.z > race.player.z);
  assert.equal(race.player.powerup, undefined);
  place(race.racers[1], -prop.z);
  race.step(fixedStep, emptyControls());
  assert.ok(race.racers[1].gumTime > 0);
  assert.equal(race.powerups!.props.length, 0);
});

test("rolling shots work in both directions, respect shields and rebound from walls", () => {
  for (const rear of [false, true]) {
    const race = setup(); place(race.player, 20); place(race.racers[1], rear ? 13 : 27);
    equip(race.player, "bowling");
    if (rear) race.racers[1].shieldTime = 10;
    race.step(fixedStep, { ...fire, lookBack: rear });
    const ball = race.powerups!.props[0];
    assert.equal(ball.kind, "bowling");
    if (ball.kind === "bowling") assert.equal(ball.vz > 0, rear);
    for (let step = 0; step < 100 && race.powerups!.props.length; step++) race.step(fixedStep, emptyControls());
    assert.equal(race.powerups!.props.length, 0);
    assert.equal(race.player.stun, 0);
    assert.equal(race.racers[1].shieldTime, 0);
    assert.equal(race.racers[1].stun > 0, !rear);
  }
  const walls = new SceneWalls([[[-6, 0, -25], [6, 0, -25], [-6, 3, -25]], [[6, 0, -25], [6, 3, -25], [-6, 3, -25]]]);
  assert.equal(walls.rollingContact({ x: 0, y: 5, z: -24 }, { x: 0, y: 5, z: -26 }, 0.32), undefined);
  const race = setup(1, [], walls);
  place(race.player, 20); place(race.racers[1], 28); equip(race.player, "bowling");
  race.step(fixedStep, fire);
  const ball = race.powerups!.props[0];
  assert.equal(ball.kind, "bowling");
  if (ball.kind !== "bowling") return;
  for (let step = 0; step < 40 && ball.bounces === 0; step++) race.step(fixedStep, emptyControls());
  assert.equal(ball.bounces, 1);
  assert.ok(ball.vz > 0 && ball.z > -25);
  assert.equal(race.racers[1].stun, 0);
});

test("parachutes affect only live karts ahead and AI can use a picked-up item", () => {
  const race = setup(3);
  for (const [i, distance] of [20, 30, 26, 10].entries()) place(race.racers[i], distance);
  race.racers[1].shieldTime = 10;
  equip(race.player, "parachute");
  race.step(fixedStep, fire);
  assert.equal(race.racers[1].shieldTime, 0);
  assert.equal(race.racers[1].parachuteTime, 0);
  assert.ok(race.racers[2].parachuteTime > 2.4);
  assert.equal(race.racers[3].parachuteTime, 0);
  race.racers[3].speed = 11;
  equip(race.racers[3], "zipper");
  race.step(fixedStep, emptyControls());
  assert.equal(race.racers[3].powerup, undefined);
  assert.ok(race.racers[3].zipperTime > 4);
});

test("bundled desktop races display the remapped fire key and retain rear aim until the next physics tick", () => {
  const route = new Circuit(courseFor("lighthouse")!.route);
  for (const rear of [false, true]) {
    const game = load("en-US", "windows");
    game.saved.set("pc-race-settings-v1", JSON.stringify({ aiCount: 0, difficulty: 0, keyboard: { fire: "KeyJ" } }));
    game.callbacks.on_script_reloaded(); game.settle(); game.start();
    let segment = route.nodes.length - 1;
    for (let frame = 0; frame < 600 && !game.texts.get("item-hint"); frame++) {
      const [x, , z, pitch, yaw] = game.transforms.get("tux")!;
      const heading = Math.atan2(-Math.sin(yaw), Math.cos(pitch) * Math.cos(yaw));
      const road = route.project(x, z, segment);
      segment = road.segment;
      const target = route.sample(road.distance + 9, -1.5);
      const error = angleDelta(Math.atan2(target.x - x, z - target.z) - heading);
      game.held.clear(); game.held.add("ArrowUp");
      if (Math.abs(error) > 0.045) game.held.add(error > 0 ? "ArrowRight" : "ArrowLeft");
      game.frame();
    }
    assert.equal(game.texts.get("item-hint"), "J: Bowling ball ×1");
    assert.match(game.images.get("item-icon") ?? "", /bowling-icon\.png$/);
    game.held.clear();
    game.press("Space");
    assert.equal(game.texts.get("item-hint"), "J: Bowling ball ×1");
    if (rear) game.held.add("KeyB");
    const [x, , z, pitch, yaw] = game.transforms.get("tux")!;
    const heading = Math.atan2(-Math.sin(yaw), Math.cos(pitch) * Math.cos(yaw));
    game.press("KeyJ", 0);
    assert.ok(!game.models.has("powerup-1") && !game.models.has("powerup-shield-tux"));
    game.held.clear();
    for (let frame = 0; frame < 9; frame++) game.frame();
    assert.equal(game.models.get("powerup-1"), powerupModels.bowling);
    const [ballX, , ballZ] = game.transforms.get("powerup-1")!;
    const offset = (ballX - x) * Math.sin(heading) - (ballZ - z) * Math.cos(heading);
    assert.ok(rear ? offset < -1 : offset > 1);
    assert.equal(game.texts.get("item-hint"), "");
    game.press("Escape"); game.click("restart-race");
    assert.ok(!game.models.has("powerup-1") && !game.models.has("powerup-shield-tux"));
  }
});

test("the procedural PC props are reproducible and in the startup manifest", () => {
  const manifest = JSON.parse(readLocalAsset("startup-manifest.json")!.toString()) as { files: string[] };
  const generated = new Map<string, Buffer>();
  preparePowerupModels((path, bytes) => generated.set(path, bytes));
  for (const path of Object.values(powerupModels)) {
    assert.ok(manifest.files.includes(path));
    const stored = readLocalAsset(path)!;
    assert.deepEqual(stored, generated.get(path));
    assert.equal(stored.toString("ascii", 0, 4), "glTF");
    const json = JSON.parse(stored.toString("utf8", 20, 20 + stored.readUInt32LE(12))) as { materials: { alphaMode: string }[] };
    assert.equal(json.materials[0].alphaMode, path === powerupModels.shield ? "BLEND" : "OPAQUE");
  }
});
