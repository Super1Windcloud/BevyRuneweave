import assert from "node:assert/strict";
import test from "node:test";
import { bonusPowerup, powerupModels, powerupSpeedFactor, type PowerupKind } from "../modules/stk-car/game/src/powerups.ts";
import { angleDelta, Circuit, Race, emptyControls, fixedStep, type PickupPlacement, type Racer } from "../modules/stk-car/game/src/race.ts";
import { courseFor } from "../modules/stk-car/game/src/courses.ts";
import { SceneWalls } from "../modules/stk-car/game/src/scene-walls.ts";
import { readLocalAsset } from "./asset-fixture.ts";
import { preparePowerupModels } from "./prepare-powerup-models.ts";
import { kartParticles } from "../modules/stk-car/game/src/weather.ts";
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
  assert.equal(count(1, 1, 0, "bowling"), 600);
  assert.equal(count(1, 1, 0, "plunger"), 450);
  for (const kind of ["cake", "rubberBall"] as const) {
    assert.equal(count(4, 4, 14.99, kind), 0);
    assert.ok(count(4, 4, 15, kind) > 0);
  }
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

test("switch changes course pickups and dropped gum without resetting pickup cooldowns", () => {
  const race = setup(0, ["item", "banana", "small-nitro", "big-nitro"].map((kind, i) => ({ kind, position: [0, 0, -40 - i * 5] })));
  const items = race.powerups!;
  place(race.player, 20);
  race.pickups[1].cooldown = 1;
  equip(race.player, "switch", 3);
  race.step(fixedStep, fire);
  assert.deepEqual(race.pickups.map(({ kind }) => kind), ["banana", "item", "bubblegum", "bubblegum"]);
  assert.equal(race.pickups[1].cooldown, 1 - fixedStep);
  race.step(fixedStep, fire);
  assert.deepEqual(race.pickups.map(({ kind }) => kind), ["item", "banana", "small-nitro", "big-nitro"]);
  race.step(fixedStep, fire);
  assert.equal(race.player.powerup, undefined);
  equip(race.player, "bubblegum");
  race.step(fixedStep, { ...fire, itemRear: true });
  assert.equal(items.props.length, 1);
  items.step(2);
  const { x, y, z } = items.props[0];
  Object.assign(race.player, { x, y, z });
  items.step(fixedStep);
  assert.equal(race.player.nitro, 3);
  assert.equal(race.player.gumTime, 0);
  assert.equal(items.props.length, 0);
  items.step(3);
  assert.equal(items.switched, false);
  assert.deepEqual(race.pickups.map(({ kind }) => kind), ["item", "banana", "small-nitro", "big-nitro"]);
  equip(race.player, "switch");
  place(race.player, 50);
  race.step(fixedStep, fire);
  assert.ok(race.player.gumTime > 0);
  assert.equal(race.player.nitro, 3);
});

test("anvils slow the live race leader and clear on rescue", () => {
  const race = setup(2);
  const [player, leader, third] = race.racers;
  for (const [i, distance] of [20, 35, 30].entries()) place(race.racers[i], distance);
  leader.speed = 20;
  equip(player, "anvil");
  race.step(fixedStep, fire);
  assert.ok(leader.speed < 3);
  assert.equal(powerupSpeedFactor(leader), 0.2);
  assert.equal(third.anvilTime, 0);
  race.rescue(leader);
  assert.equal(powerupSpeedFactor(leader), 1);
  place(player, 40);
  equip(player, "anvil");
  race.step(fixedStep, fire);
  assert.equal(leader.anvilTime, 0);
  assert.equal(player.powerup, undefined);
});

test("a swatter winds up before striking, consumes a shield, and ignores other levels", () => {
  const race = setup(2);
  const [player, target, upstairs] = race.racers;
  place(player, 20); place(target, 18); place(upstairs, 19, 4);
  target.shieldTime = 10;
  const items = race.powerups!;
  equip(player, "swatter");
  items.use(player, false, race.elapsed, race.ranking);
  const tick = (dt: number) => {
    for (const racer of race.racers) items.tickKart(racer, dt);
    items.step(dt);
  };
  tick(0.4);
  assert.ok(target.shieldTime > 0);
  tick(0.15); tick(0.2);
  assert.equal(target.shieldTime, 0);
  assert.equal(target.squashTime, 0);
  tick(0.5); tick(0.2);
  assert.equal(powerupSpeedFactor(target), 0.5);
  assert.equal(upstairs.squashTime, 0);
  tick(5);
  assert.equal(powerupSpeedFactor(target), 1);
  race.rescue(player);
  assert.equal(player.swatterTime, 0);
});

function driveToLighthouseItem(game: ReturnType<typeof load>): void {
  const route = new Circuit(courseFor("lighthouse")!.route);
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
  game.held.clear();
}

test("bundled plunger and swatter appear on use and are removed on restart", () => {
  for (const [wait, kind, id] of [[0, "plunger", "powerup-1"], [9, "swatter", "powerup-swatter-tux"]] as const) {
    const game = load("en-US", "windows");
    game.saved.set("pc-race-settings-v1", JSON.stringify({ aiCount: 0, difficulty: 0, keyboard: { fire: "KeyJ" } }));
    game.callbacks.on_script_reloaded(); game.settle(); game.start();
    for (let i = 0; i < wait; i++) game.frame();
    driveToLighthouseItem(game);
    assert.ok(game.images.get("item-icon")?.endsWith(`/${kind}-icon.png`));
    game.press("KeyJ"); game.frame();
    assert.equal(game.models.get(id), powerupModels[kind]);
    game.press("Escape"); game.click("restart-race");
    assert.ok(!game.models.has(id));
  }
});

test("the bundled switch changes pickup models and restores them after five seconds", () => {
  const game = load("en-US", "windows");
  game.saved.set("pc-race-settings-v1", JSON.stringify({ aiCount: 0, difficulty: 0, keyboard: { fire: "KeyJ" } }));
  game.callbacks.on_script_reloaded(); game.settle(); game.start();
  for (let i = 0; i < 30; i++) game.frame();
  driveToLighthouseItem(game);
  assert.equal(game.texts.get("item-hint"), "J: Switch ×1");
  const pickups = [...game.models.entries()].filter(([id]) => id.startsWith("pickup-"));
  const box = pickups.find(([, path]) => path === "models/item.glb")![0];
  const nitro = pickups.find(([, path]) => path === "models/big-nitro.glb" || path === "models/small-nitro.glb")![0];
  game.press("KeyJ");
  assert.equal(game.models.get(box), "models/banana.glb");
  assert.equal(game.models.get(nitro), powerupModels.bubblegum);
  for (let frame = 0; frame < 300; frame++) game.frame();
  for (const [id, model] of pickups) assert.equal(game.models.get(id), model);
});

test("bundled desktop races display the remapped fire key and retain rear aim until the next physics tick", () => {
  for (const rear of [false, true]) {
    const game = load("en-US", "windows");
    game.saved.set("pc-race-settings-v1", JSON.stringify({ aiCount: 0, difficulty: 0, keyboard: { fire: "KeyJ" } }));
    game.callbacks.on_script_reloaded(); game.settle(); game.start();
    // A short wait selects bowling from the expanded deterministic item pool.
    for (let i = 0; i < 6; i++) game.frame();
    driveToLighthouseItem(game);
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
  for (const path of [...Object.values(powerupModels), ...Object.values(kartParticles)]) {
    assert.ok(manifest.files.includes(path));
    const stored = readLocalAsset(path)!;
    assert.deepEqual(stored, generated.get(path));
    assert.equal(stored.toString("ascii", 0, 4), "glTF");
    const json = JSON.parse(stored.toString("utf8", 20, 20 + stored.readUInt32LE(12))) as { materials: { alphaMode: string }[] };
    assert.equal(json.materials[0].alphaMode, path === powerupModels.shield ? "BLEND" : "OPAQUE");
  }
});

test("cake aims across lanes in both directions, ignores other decks and stops at walls or shields", () => {
  for (const rear of [false, true]) {
    const race = setup(2), [player, target, upper] = race.racers;
    place(player, 40); place(target, rear ? 24 : 56); place(upper, rear ? 35 : 45, 6);
    target.x = 3;
    if (rear) target.shieldTime = 5;
    equip(player, "cake");
    race.powerups!.use(player, rear, 0, race.ranking);
    const prop = race.powerups!.props[0];
    for (let i = 0; i < 18; i++) race.powerups!.step(fixedStep);
    assert.ok(prop.y > 1);
    for (let i = 0; i < 40; i++) race.powerups!.step(fixedStep);
    assert.equal(target.stun > 0, !rear);
    assert.equal(upper.stun, 0);
    assert.equal(target.shieldTime, 0);
    assert.equal(race.powerups!.props.length, 0);
  }
  const race = setup(1, [], new SceneWalls([[[-6, 0, -25], [6, 0, -25], [-6, 3, -25]], [[6, 0, -25], [6, 3, -25], [-6, 3, -25]]]));
  place(race.player, 20); place(race.racers[1], 29);
  equip(race.player, "cake");
  race.powerups!.use(race.player, false, 0, race.ranking);
  for (let i = 0; i < 36; i++) race.powerups!.step(fixedStep);
  assert.equal(race.racers[1].stun, 0);
  assert.equal(race.powerups!.props.length, 0);
});

test("plunger pulls forward, releases during rescue and blocks rear targets for 4.5 seconds", () => {
  const race = setup(), [player, target] = race.racers;
  place(player, 20); place(target, 30);
  const items = race.powerups!;
  equip(player, "plunger"); items.use(player, false, 0, race.ranking);
  for (let i = 0; i < 40; i++) items.step(fixedStep);
  assert.equal(player.anchor, target);
  items.tickKart(player, 0.25);
  assert.ok(player.speed > 0);
  race.rescue(player);
  assert.equal(player.pullTime, 0);
  assert.equal(player.anchor, undefined);
  equip(target, "plunger"); items.useAi(target, 1, 0, race.ranking);
  for (let i = 0; i < 40; i++) items.step(fixedStep);
  assert.equal(player.blockedTime, 4.5);
  items.tickKart(player, 4.5);
  assert.equal(player.blockedTime, 0);
});

test("rubber ball switches to the current leader, squashes intermediates and respects shields", () => {
  const race = setup(3), [owner, first, second, third] = race.racers;
  place(owner, 15); place(first, 50); place(second, 38); place(third, 23);
  equip(owner, "rubberBall");
  const items = race.powerups!;
  items.use(owner, false, 0, race.ranking);
  for (let i = 0; i < 40; i++) items.step(fixedStep, race.ranking);
  assert.equal(third.squashTime, 2);
  first.finishedAt = 1; second.shieldTime = 4;
  for (let i = 0; i < 60; i++) items.step(fixedStep, race.ranking);
  assert.equal(items.props.length, 0);
  assert.equal(second.shieldTime, 0);
  assert.equal(second.stun, 0);
  assert.equal(first.stun, 0);
});

test("banana penalties stack, transfer on contact, expire and exclude bombs in time trials", () => {
  const race = setup(2), [owner, other, third] = race.racers, items = race.powerups!;
  items.hitBanana(owner, 0);
  items.hitBanana(owner, 0.15);
  assert.equal(owner.parachuteTime, 6);
  items.hitBanana(other, 0.15);
  items.hitBanana(other, 0.3);
  assert.equal(other.anvilTime, 4);
  items.hitBanana(third, 0.3);
  assert.equal(third.bombTime, 30);
  place(owner, 30); place(other, 50); place(third, 30.2);
  race.step(fixedStep, emptyControls());
  assert.ok(owner.bombTime > 29);
  assert.equal(owner.parachuteTime, 0);
  assert.equal(third.bombTime, 0);
  items.contact(owner, third);
  assert.equal(third.bombTime, 0);
  items.tickKart(owner, 30);
  assert.equal(owner.bombTime, 0);
  assert.ok(owner.stun > 0);
  items.hitBanana(third, 0.3, true);
  assert.equal(third.bombTime, 0);
  assert.equal(third.parachuteTime, 3);
});

test("bowling curves toward a nearby opponent but ignores a closer kart on another level", () => {
  const race = setup(2), [owner, target, upper] = race.racers;
  place(owner, 20); place(target, 36); place(upper, 26, 5);
  target.x = 3; upper.x = -1;
  equip(owner, "bowling"); race.powerups!.use(owner, false, 0, race.ranking);
  for (let i = 0; i < 70; i++) race.powerups!.step(fixedStep);
  assert.ok(target.stun > 0);
  assert.equal(upper.stun, 0);
});
