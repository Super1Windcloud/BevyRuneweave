import assert from "node:assert/strict";
import test from "node:test";
import { TouchControls, makeLayout, touchControlRects } from "../modules/stk-car/game/src/controls.ts";
import { Circuit, Race, angleDelta, clamp, emptyControls, fixedStep, interpolate } from "../modules/stk-car/game/src/race.ts";
import { trackData } from "../modules/stk-car/game/src/track-data.ts";
import { SceneWalls } from "../modules/stk-car/game/src/scene-walls.ts";

const circuit = new Circuit(trackData.route);
const start = (race: Race) => { race.start(); for (let i = 0; i < 361; i++) race.step(fixedStep, emptyControls()); };
function autopilot(race: Race) {
  const player = race.player;
  const target = circuit.sample(player.routeDistance + Math.max(5, player.speed * 0.35), -1);
  const heading = Math.atan2(target.x - player.x, -(target.z - player.z));
  const difference = angleDelta(heading - player.heading);
  return { ...emptyControls(), throttle: Math.abs(difference) > 0.4 && player.speed > 15 ? 0 : 1,
    steer: clamp(difference * 2.8, -1, 1), brake: Math.abs(difference) > 0.8 && player.speed > 12 };
}

test("the original Lighthouse driveline wraps, projects and preserves heights", () => {
  assert.equal(circuit.nodes.length, 115);
  assert.ok(circuit.length > 500 && circuit.length < 3000);
  for (let s = -5; s < circuit.length * 2; s += 5) {
    const pose = circuit.sample(s);
    const projected = circuit.project(pose.x, pose.z, pose.segment);
    const difference = Math.abs(circuit.wrap(projected.distance) - circuit.wrap(s));
    assert.ok(difference < 0.001 || Math.abs(difference - circuit.length) < 0.001);
    assert.ok(Math.abs(projected.y - pose.y) < 0.001);
  }
});
test("three full laps finish with ordered AI, lap splits and finite render poses", () => {
  const race = new Race(circuit, []);
  const initial = { ...race.player };
  race.step(fixedStep, { ...emptyControls(), throttle: 1 });
  assert.equal(race.player.x, initial.x);
  start(race);
  let ticks = 0;
  for (; ticks < 90000 && race.phase !== "finished"; ticks++) race.step(fixedStep, autopilot(race));
  assert.equal(race.phase, "finished", `progress=${race.player.progress}, length=${circuit.length}, offRoad=${race.player.offRoad}`);
  assert.equal(race.lapTimes.length, 3);
  assert.ok(Math.abs(race.lapTimes.reduce((sum, time) => sum + time, 0) - race.elapsed) < 0.0001);
  assert.ok(race.rank >= 1 && race.rank <= 4);
  assert.deepEqual(new Set(race.ranking.map((racer) => racer.id)), new Set(["tux", "comet", "pepper", "ocean"]));
  for (const racer of race.racers) assert.ok(Object.values(interpolate(racer, 0.5)).every(Number.isFinite));
});
test("nitro consumes a bounded reserve and pickup cooldown prevents repeated collection", () => {
  const race = new Race(circuit, [{ kind: "big-nitro", position: [0, 0, 0] }]);
  start(race);
  race.player.speed = 10;
  race.player.nitro = 0;
  race.pickups[0].position = [race.player.x, race.player.y + 3, race.player.z];
  race.step(fixedStep, emptyControls());
  assert.equal(race.player.nitro, 0, "cannot collect nitro on a different road level");
  race.pickups[0].position = [race.player.x, race.player.y, race.player.z];
  race.step(fixedStep, { ...emptyControls(), throttle: 1 });
  assert.equal(race.player.nitro, 3);
  assert.ok(race.pickups[0].cooldown > 6);
  race.step(fixedStep, { ...emptyControls(), throttle: 1, nitro: true });
  assert.ok(race.player.nitro < 3 && race.player.nitro > 2.9);
  race.player.nitro = 0.001;
  race.step(fixedStep, { ...emptyControls(), throttle: 1, nitro: true });
  assert.equal(race.player.nitro, 0);
});
test("rescue and reverse cannot award a lap; item activation consumes one item", () => {
  const race = new Race(circuit, []);
  start(race);
  race.player.x += 90;
  const progress = race.player.progress;
  race.rescue();
  assert.equal(race.player.progress, progress);
  assert.equal(race.player.speed, 0);
  for (const rival of race.racers.slice(1)) {
    const distance = circuit.wrap(rival.routeDistance + 100);
    Object.assign(rival, circuit.sample(distance, rival.lane), { routeDistance: distance });
  }
  race.player.item = true;
  race.step(fixedStep, { ...emptyControls(), useItem: true });
  race.step(fixedStep, { ...emptyControls(), useItem: true });
  assert.equal(race.traps.length, 1);
  for (let i = 0; i < 100; i++) race.step(fixedStep, { ...emptyControls(), throttle: -1 });
  assert.ok(race.player.progress <= progress);
  assert.equal(race.lapTimes.length, 0);
});
test("PC manual and automatic rescue use the last drivable surface and lock driving until landing", () => {
  const route = new Circuit([[0, 0, 0], [0, 0, -100], [100, 0, -100], [100, 0, 0]].map((center) => ({ center, width: 12 })));
  for (const manual of [true, false]) {
    const race = new Race(route, [{ kind: "item", position: [20, 0.2, -20] }], 3,
      { desktopStart: true, desktopItems: true, difficulty: 1, aiCount: 0, mode: "normal", kartId: "tux" });
    const player = race.player;
    race.phase = "racing";
    Object.assign(player, route.sample(20, 1), { routeDistance: 20, progress: 20 });
    race.step(fixedStep, emptyControls());
    Object.assign(player, { x: 20, sideSpeed: 2, shieldTime: 10, powerup: { kind: "zipper", count: 1, readyAt: 0 } });
    race.step(fixedStep, { ...emptyControls(), rescue: manual });
    assert.ok(player.rescueAnimation);
    assert.equal(player.shieldTime, 0);
    assert.equal(race.pickups[0].cooldown, 0);
    const input = { ...emptyControls(), throttle: 1, useItem: true, rescue: true };
    for (let i = 0; i < 24; i++) race.step(fixedStep, input);
    assert.ok(player.x > 19 && player.y > 0.3);
    for (let i = 0; i < 48; i++) race.step(fixedStep, input);
    assert.ok(player.rescueAnimation && Math.abs(player.x) < 1e-6 && player.y > 0.7);
    for (let i = 0; i < 72; i++) race.step(fixedStep, emptyControls());
    assert.equal(player.rescueAnimation, undefined);
    assert.equal(player.y, 0);
    assert.equal(player.speed, 0);
    assert.equal(player.powerup?.kind, "zipper");
    assert.equal(player.progress, 20);
    assert.equal(race.completedLaps(), 0);
    race.step(fixedStep, { ...emptyControls(), throttle: 1 });
    assert.ok(player.speed > 0);
  }
});
test("simulation gives the same result at 30 and 120 render frames per second", () => {
  function run(fps: number): Race {
    const race = new Race(circuit, []); start(race);
    let accumulator = 0;
    for (let frame = 0; frame < fps * 12; frame++) {
      accumulator += 1 / fps;
      while (accumulator >= fixedStep) {
        race.step(fixedStep, autopilot(race));
        accumulator -= fixedStep;
      }
    }
    return race;
  }
  const a = run(30); const b = run(120);
  assert.ok(Math.abs(a.player.progress - b.player.progress) < 0.3);
  assert.ok(Math.abs(a.elapsed - b.elapsed) < 0.01);
});
test("touch steering slides between arrows while a released nitro tap keeps boosting", () => {
  const layout = makeLayout(1000, 600, { left: 0, right: 0, top: 0, bottom: 0 }, true), rects = touchControlRects(layout);
  const contact = (id: string, r: typeof rects.left, justPressed = true) => ({ id, justPressed, x: r.x + r.width / 2, y: r.y + r.height / 2 });
  const touch = new TouchControls();
  const input = emptyControls();
  touch.apply(input, [contact("a", rects.left), contact("b", rects.boost)], layout);
  assert.equal(input.steer, -1);
  assert.equal(input.throttle, 1);
  assert.equal(input.nitro, true);
  const switched = emptyControls(); touch.apply(switched, [contact("a", rects.right, false)], layout);
  assert.equal(switched.steer, 1); assert.equal(switched.nitro, true);
  const released = emptyControls();
  touch.apply(released, [], layout);
  assert.equal(released.steer, 0);
  assert.equal(released.throttle, 1);
});

test("PC rescue independently limits ascent and landing under stacked road decks", () => {
  const route = new Circuit([[0, 0, 0], [0, 0, -100], [100, 0, -100], [100, 0, 0]].map(center => ({ center, width: 12 })));
  const walls = new SceneWalls([], [[[-5, 1.1, -25], [5, 1.1, -25], [0, 1.1, -15]]]);
  for (const underRoof of [true, false]) {
    const race = new Race(route, [], 1, { desktopStart: true, difficulty: 0, mode: "normal", aiCount: 0, kartId: "tux" }, walls);
    const player = race.player;
    race.phase = "racing";
    const distance = underRoof ? 40 : 20;
    Object.assign(player, route.sample(distance), { routeDistance: distance, progress: distance });
    race.step(fixedStep, emptyControls());
    player.z = underRoof ? -20 : -40;
    race.step(fixedStep, { ...emptyControls(), rescue: true });
    const { rise, drop } = player.rescueAnimation!;
    assert.ok(underRoof ? rise < 0.26 && drop > 1 : rise > 0.7 && drop < 0.26);
    for (let i = 0; i < 145; i++) {
      race.step(fixedStep, emptyControls());
      if (player.z === -20) assert.ok(player.y < 0.26);
    }
    assert.equal(player.rescueAnimation, undefined);
    assert.equal(player.y, 0);
  }
});
