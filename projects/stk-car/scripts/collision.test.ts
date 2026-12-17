import assert from "node:assert/strict";
import test from "node:test";
import { kartBodies } from "../modules/stk-car/game/src/kart-bodies.ts";
import { kartContact, resolveKartContacts } from "../modules/stk-car/game/src/kart-collision.ts";
import { kartFrame, supportedPose, wheelTransform } from "../modules/stk-car/game/src/kart-transform.ts";
import { Circuit, Race, emptyControls, fixedStep, type Racer } from "../modules/stk-car/game/src/race.ts";
import { trackData } from "../modules/stk-car/game/src/track-data.ts";
import { courseFor, courses } from "../modules/stk-car/game/src/courses.ts";
import { SceneWalls, wallsForCourse } from "../modules/stk-car/game/src/scene-walls.ts";
import { readLocalAsset } from "./asset-fixture.ts";

const circuit = new Circuit([{ center: [0, 0, 0], width: 30 }, { center: [0, 0, -200], width: 30 }, { center: [200, 0, -200], width: 30 }, { center: [200, 0, 0], width: 30 }]);
function race(count = 2): Race {
  const game = new Race(circuit, [], 3, { difficulty: 1, aiCount: count - 1, mode: "normal", kartId: "tux" });
  game.phase = "racing"; game.elapsed = 2;
  for (const racer of game.racers) { racer.startBoostApplied = true; place(racer, 50, 0); }
  return game;
}
function place(racer: Racer, distance: number, lane: number, speed = 0, heading = 0): void {
  const pose = circuit.sample(distance, lane);
  Object.assign(racer, pose, { heading, previous: { ...pose, heading }, routeDistance: circuit.wrap(distance), progress: distance, speed, sideSpeed: 0, lane });
}
function separated(racers: Racer[]): void {
  for (let i = 0; i < racers.length; i++) for (let j = i + 1; j < racers.length; j++) assert.ok((kartContact(racers[i], racers[j])?.depth ?? 0) < 0.001, `${racers[i].id}/${racers[j].id} overlap`);
  for (const racer of racers) for (const value of [racer.x, racer.y, racer.z, racer.speed, racer.sideSpeed, racer.progress]) assert.ok(Number.isFinite(value));
}
const energy = (racers: Racer[]) => racers.reduce((sum, racer) => sum + racer.speed ** 2 + racer.sideSpeed ** 2, 0);

test("static scene walls stop and deflect the chassis without blocking a different floor", () => {
  const walls = new SceneWalls([
    [[-4, 0, -60], [4, 0, -60], [4, 2, -60]],
    [[-4, 0, -60], [4, 2, -60], [-4, 2, -60]],
  ]);
  const racer = race(1).player;
  place(racer, 59.6, 0, 24);
  racer.sideSpeed = 5;
  assert.ok(walls.resolve(racer, { x: 0, z: -59 }) > 20);
  assert.ok(racer.z > -59.35);
  assert.ok(racer.speed < 0 && racer.speed > -3);
  assert.equal(racer.sideSpeed, 5);
  place(racer, 59.6, 0, 24);
  racer.y = 4;
  assert.equal(walls.resolve(racer, { x: 0, z: -59 }), 0);
  assert.equal(racer.speed, 24);
});

test("the swept chassis stops at a thin barrier that clips a front corner", () => {
  const walls = new SceneWalls([
    [[0.44, 0, -60], [0.55, 0, -60], [0.55, 1, -60]],
    [[0.44, 0, -60], [0.55, 1, -60], [0.44, 1, -60]],
  ]);
  const racer = race(1).player;
  place(racer, 62, 0, 28);
  assert.ok(walls.resolve(racer, { x: 0, z: -58 }) > 27);
  assert.ok(racer.z > -59.3);
  place(racer, 62, -0.15, 28);
  assert.equal(walls.resolve(racer, { x: -0.15, z: -58 }), 0);
  assert.equal(racer.z, -62);
});

test("a kart follows the banked deck and stays above lower terrain in a short mesh gap", () => {
  const ground = new SceneWalls([], [
    [[-4, 0, 10], [4, 0.8, 10], [4, 0.8, -50.1]],
    [[-4, 0, 10], [4, 0.8, -50.1], [-4, 0, -50.1]],
    [[-4, -1.6, 10], [4, -1.6, -80], [4, -1.6, 10]],
    [[-4, -1.6, 10], [-4, -1.6, -80], [4, -1.6, -80]],
  ]);
  assert.equal(ground.groundAt(0, -50, -1.6)?.y, -1.6);
  const game = new Race(circuit, [], 3, { difficulty: 1, aiCount: 0, mode: "time-trial", kartId: "tux" }, ground);
  game.phase = "racing";
  game.elapsed = 2;
  const kart = game.player;
  place(kart, 49.7, 0, 20);
  kart.y = 0.4;
  game.step(fixedStep, emptyControls());
  assert.ok(Math.abs(kart.y - 0.4) < 1e-8);
  assert.ok(Math.abs((kart.roll ?? 0) - Math.atan(0.1)) < 1e-8);
  for (let step = 0; step < 3; step++) game.step(fixedStep, emptyControls());
  assert.ok(kart.z < -50.1 && kart.y > 0.2);
});

test("Hacienda stays on the visible courtyard through both ramps and after rescue", () => {
  const course = courseFor("hacienda")!, route = new Circuit(course.route);
  const walls = wallsForCourse(course.id)!;
  const game = new Race(route, [], 1, { difficulty: 1, aiCount: 0, mode: "time-trial", kartId: "tux" }, walls);
  // The opaque courtyard in the GLB is at -0.410 m. The original trail
  // at about -0.97 m is still present underneath it.
  for (const lane of [-2, 0, 2]) for (let d = 140; d <= 195; d += 0.5) {
    game.player.routeDistance = d; game.player.lane = lane;
    game.rescue();
    assert.ok(Math.abs(game.player.y + 0.41) < 0.035, `lane=${lane} at ${d}m`);
  }
  assert.ok(route.sample(140).y < -0.95);
  game.phase = "racing"; game.elapsed = 5;
  game.player.routeDistance = 130; game.player.lane = 0; game.rescue();
  game.player.speed = 20;
  let samples = 0;
  for (let tick = 0; tick < 500; tick++) {
    const kart = game.player, target = route.sample(kart.routeDistance + 5);
    const turn = Math.atan2(target.x - kart.x, kart.z - target.z) - kart.heading;
    game.step(fixedStep, { ...emptyControls(), throttle: 1, steer: 3 * Math.sin(turn) });
    if (kart.routeDistance >= 140 && kart.routeDistance < 195) {
      assert.ok(Math.abs(kart.y + 0.41) < 0.035);
      samples++;
    }
    if (kart.routeDistance > 205) break;
  }
  assert.ok(samples > 200 && game.player.routeDistance > 205);
});

test("wheel contact follows a slope break without moving the physics pose or snapping to a bridge", () => {
  const walls = new SceneWalls([], [
    [[-3, 0, 0], [3, 0, 0], [0, 1, -3]],
    [[-3, 0, 0], [3, 0, 0], [0, 0, 3]],
    [[-3, 0.9, 2], [3, 0.9, 2], [0, 0.9, -3]],
  ]);
  const pose = { x: 0, y: 0, z: 0.1, pitch: 0, heading: 0 };
  for (const kart of trackData.karts) {
    const visible = supportedPose(pose, kart.wheels, walls);
    assert.ok(visible.pitch > 0 && visible.y > 0 && visible.y < 0.12);
    for (const { position: [x, , z] } of kart.wheels) {
      const { position } = wheelTransform(kartFrame(visible), [x, 0, z], 0, 0);
      assert.ok(position.y >= Math.max(0, -position.z / 3) - 1e-6, kart.id);
    }
  }
  assert.equal(pose.y, 0); assert.equal(pose.pitch, 0);
  assert.equal(walls.groundAt(0, 0, 0)?.y, 0);
  assert.equal(walls.groundAt(0, 0, 0.9)?.y, 0.9);
});

test("directional ramp covers support rendered karts without adding a physics floor to jumps", () => {
  // Heights measured from the merged GLBs, with one quantization step of tolerance.
  const probes = [["volcano_island", 1474, 18.76], ["cocoa_temple", 1154, 6.56],
    ["ravenbridge_mansion", 700, -9.37], ["cornfield_crossing", 590, 17.59]] as const;
  for (const [id, distance, height] of probes) for (const reverse of [false, true]) {
    const route = new Circuit(courseFor(id)!.route), walls = wallsForCourse(id, reverse)!;
    const road = route.sample(distance), floor = walls.groundAt(road.x, road.z, road.y);
    if (id === "volcano_island" && !reverse) assert.equal(floor, undefined);
    const pose = { ...road, y: floor?.y ?? road.y, heading: road.heading + (reverse ? Math.PI : 0) };
    const visible = supportedPose(pose, trackData.wheels, walls);
    assert.ok(visible.y >= height - 0.05 && visible.y < height + 0.2, `${id} reverse=${reverse} y=${visible.y}`);
  }
});

test("Cornfield's steep wooden chute remains road in both directions", () => {
  const course = courseFor("cornfield_crossing")!, route = new Circuit(course.route);
  for (const reverse of [false, true]) {
    const walls = wallsForCourse(course.id, reverse)!;
    for (let d = 625; d <= 629; d += 0.1) {
      const road = route.sample(d), grade = route.grades[road.segment];
      const floor = walls.groundAt(road.x, road.z, road.y, grade);
      assert.ok(floor && !floor.reset && Math.hypot(floor.slopeX, floor.slopeZ) > 1, `${d}m`);
      assert.ok(Math.abs(floor.y - road.y) < 1, `${d}m`);
    }
  }
});

test("Cocoa Temple's elevated shortcut cannot lift a kart on the dirt road alongside it", () => {
  const walls = wallsForCourse("cocoa_temple")!;
  const pose = { x: 254.56, y: 11.746, z: 153.55, heading: 4.471, pitch: -0.1725, roll: 0.0445 };
  for (const kart of trackData.karts) {
    const visible = supportedPose(pose, kart.wheels, walls);
    assert.ok(Math.abs(visible.pitch - pose.pitch) < 0.05 && visible.y - pose.y < 0.05, kart.id);
  }
});

test("Fort Magma positions the chassis on the mesh above its navigation line", () => {
  const course = courseFor("fortmagma")!;
  const route = new Circuit(course.route);
  const road = route.sample(456);
  const walls = wallsForCourse(course.id)!;
  const game = new Race(route, course.pickups, 1, { difficulty: 1, aiCount: 0, mode: "time-trial", kartId: "tux" }, walls);
  game.player.routeDistance = 456;
  game.player.lane = 0;
  game.rescue(game.player);
  assert.ok(game.player.y - road.y > 0.6);
  assert.equal(game.player.y, walls.groundAt(road.x, road.z, road.y)?.y);
});

test("the Lighthouse scenery stops a kart driven into the start-area fence", () => {
  const course = courseFor("lighthouse")!;
  const make = (walls?: SceneWalls) => {
    const race = new Race(new Circuit(course.route), course.pickups, 1, { difficulty: 0, aiCount: 0, mode: "time-trial", kartId: "wilber" }, walls);
    race.phase = "racing";
    return race;
  };
  const wall = make(wallsForCourse(course.id)), unbound = make();
  const controls = { ...emptyControls(), throttle: 1 };
  for (let step = 0; step < 6 * 120; step++) {
    wall.step(fixedStep, controls);
    unbound.step(fixedStep, controls);
    if (wall.player.wallImpact > 0 && wall.player.speed < 2) {
      assert.ok(unbound.player.speed > 5 && wall.player.x < unbound.player.x);
      return;
    }
  }
  assert.fail("The kart crossed the Lighthouse fence without contact");
});

test("collision bounds match each packaged chassis and all four wheel mounts", () => {
  for (const kart of trackData.karts) {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    const parts = [{ path: kart.model, position: [0, 0, 0] }, ...kart.wheels].map((part) => ({ ...part, data: readLocalAsset(part.path) }));
    if (parts.some((part) => !part.data)) continue;
    for (const part of parts) {
      const bytes = part.data!;
      const gltf = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString()) as { meshes: { primitives: { attributes: { POSITION: number } }[] }[]; accessors: { min: number[]; max: number[] }[] };
      for (const primitive of gltf.meshes[0].primitives) for (let axis = 0; axis < 3; axis++) {
        const bounds = gltf.accessors[primitive.attributes.POSITION];
        min[axis] = Math.min(min[axis], bounds.min[axis] + part.position[axis]); max[axis] = Math.max(max[axis], bounds.max[axis] + part.position[axis]);
      }
    }
    for (let axis = 0; axis < 3; axis++) {
      assert.ok(Math.abs(kartBodies[kart.id].min[axis] - min[axis]) < 1e-6);
      assert.ok(Math.abs(kartBodies[kart.id].max[axis] - max[axis]) < 1e-6);
    }
  }
});

test("all starting grids are free of chassis overlap on every course and in reverse", () => {
  for (const course of courses) for (const reverse of [false, true]) for (const kart of trackData.karts) {
    const game = new Race(new Circuit(reverse ? [...course.route].reverse() : course.route), [], 3, { difficulty: 1, aiCount: 3, mode: "normal", kartId: kart.id });
    separated(game.racers);
  }
});

test("oriented bodies collide before their centers meet and reject side-by-side false positives", () => {
  const [a, b] = race().racers;
  a.kartId = "tux"; b.kartId = "tux";
  place(a, 50, 0); place(b, 51.2, 0);
  assert.ok(kartContact(a, b));
  place(b, 50, 1.2); assert.equal(kartContact(a, b), null);
  place(a, 50, 0, 0, Math.PI / 2); place(b, 50, 1.2, 0, Math.PI / 2);
  assert.ok(kartContact(a, b), "length follows heading");
  place(b, 51.2, 0, 0, Math.PI / 2); assert.equal(kartContact(a, b), null);
  place(b, 50.8, 1.3); assert.equal(kartContact(a, b), null, "separating axes reject diagonal near misses");
});

test("rear impacts transfer speed symmetrically for player/AI, AI/player and AI/AI", () => {
  for (const [first, second] of [[0, 1], [1, 0], [1, 2]]) {
    const racers = race(3).racers, a = racers[first], b = racers[second];
    for (const racer of racers) place(racer, 80, 10);
    place(a, 50, 0, 20); place(b, 51.1, 0, 5);
    const before = energy([a, b]); resolveKartContacts([a, b]);
    separated([a, b]);
    assert.ok(a.speed < 20 && b.speed > 5 && b.speed >= a.speed);
    assert.ok(Math.abs(a.speed + b.speed - 25) < 1e-9, "longitudinal momentum is conserved");
    assert.ok(energy([a, b]) <= before + 1e-9);
  }
});

test("side impacts preserve lateral response without injecting energy or kicking separating cars", () => {
  const [a, b] = race().racers; place(a, 50, 0, 8); place(b, 50, 0.7, 8); a.sideSpeed = 6;
  const before = energy([a, b]); resolveKartContacts([a, b]); separated([a, b]);
  assert.ok(b.sideSpeed > 2 && a.sideSpeed < 4);
  assert.ok(energy([a, b]) <= before + 1e-9);
  place(a, 50, 0); place(b, 50, 0.7); a.sideSpeed = -3; b.sideSpeed = 3;
  resolveKartContacts([a, b]); assert.equal(a.sideSpeed, -3); assert.equal(b.sideSpeed, 3); separated([a, b]);
});

test("coincident centers and four-car pileups separate deterministically with finite poses", () => {
  const racers = race(4).racers;
  const before = racers.map((racer) => ({ ...racer, previous: { ...racer.previous } }));
  resolveKartContacts(racers); separated(racers);
  resolveKartContacts(before); assert.deepEqual(racers, before);
  const once = racers.map((racer) => [racer.x, racer.z, racer.speed, racer.sideSpeed]);
  resolveKartContacts(racers); assert.deepEqual(racers.map((racer) => [racer.x, racer.z, racer.speed, racer.sideSpeed]), once);
});

test("grade-separated crossings and finished karts do not produce phantom contacts", () => {
  const [a, b] = race().racers; b.y = 4;
  assert.equal(kartContact(a, b), null); assert.equal(resolveKartContacts([a, b]).size, 0);
  b.y = 0; b.finishedAt = 12;
  assert.equal(kartContact(a, b), null);
});

test("four-car contacts remain stable at arbitrary headings without adding kinetic energy", () => {
  let seed = 71429;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return (seed >>> 0) / 2 ** 32; };
  for (let trial = 0; trial < 200; trial++) {
    const racers = race(4).racers;
    for (const racer of racers) {
      place(racer, 50 + random() * 0.8, random() * 0.8, random() * 10 - 5, random() * Math.PI * 2);
      racer.sideSpeed = random() * 10 - 5;
    }
    const before = energy(racers); resolveKartContacts(racers); separated(racers);
    assert.ok(energy(racers) <= before + 1e-8);
  }
});

test("race integration stops fast rear and head-on impacts from tunneling during a 50ms tick", () => {
  for (const headOn of [false, true]) {
    const game = race(), [a, b] = game.racers;
    place(a, headOn ? 53 : 50, 0, 120, headOn ? Math.PI : 0); place(b, headOn ? 50 : 53, 0, headOn ? 120 : 0);
    game.step(0.05, emptyControls()); separated(game.racers);
    assert.ok(headOn ? a.routeDistance > b.routeDistance : a.routeDistance < b.routeDistance, "cars cannot swap sides through each other");
    assert.ok(a.speed < 100, "the impact must affect the actual race velocity");
  }
});

test("AI retains lateral displacement after impact and cannot snap through a parked player", () => {
  const game = race(), [a, b] = game.racers;
  place(a, 50, 0); place(b, 50, 0.7); b.lane = 0;
  game.step(fixedStep, emptyControls()); separated(game.racers);
  const displaced = b.x;
  game.step(fixedStep, emptyControls()); separated(game.racers);
  assert.ok(Math.abs(b.x - displaced) < 0.05, "lane correction is gradual");
  for (let tick = 0; tick < 240; tick++) { game.step(fixedStep, emptyControls()); separated(game.racers); }
});

test("separation and rescue cannot award a lap, and substeps consume each item press once", () => {
  const game = race(), [a, b] = game.racers;
  place(a, circuit.length - 0.01, 0); place(b, circuit.length - 0.8, 0);
  const progress = a.progress;
  game.step(0.00001, emptyControls());
  assert.equal(a.progress, progress); assert.equal(game.lapTimes.length, 0);
  a.sideSpeed = 5; game.rescue(); assert.equal(a.sideSpeed, 0); assert.equal(a.progress, progress);
  const trial = new Race(circuit, [], 3, { difficulty: 1, aiCount: 0, mode: "time-trial", kartId: "tux" });
  trial.phase = "racing"; trial.elapsed = 2; trial.player.speed = 100; trial.player.startBoostApplied = true;
  trial.step(0.05, { ...emptyControls(), useItem: true });
  assert.equal(trial.player.zipperCount, 2);
});

test("leaving the deck or entering a reset surface restores the previous safe road without awarding progress", () => {
  const walls = new SceneWalls([], [
    [[-10, 0, 0], [10, 0, 0], [10, 0, -100]], [[-10, 0, 0], [10, 0, -100], [-10, 0, -100]],
  ], [[[10, 0, 0], [14, 0, -50], [10, 0, -100]]]);
  for (const desktopStart of [false, true]) for (const side of [-1, 1]) {
    const game = new Race(circuit, [], 1, { desktopStart, difficulty: 0, aiCount: 0, mode: "normal", kartId: "tux" }, walls);
    game.phase = "racing"; game.elapsed = 5;
    const kart = game.player;
    place(kart, 50, 0);
    game.step(fixedStep, emptyControls());
    place(kart, 50, 11 * side, 8);
    for (let tick = 0; tick < (side > 0 ? 8 : 24); tick++) {
      game.step(fixedStep, emptyControls());
      assert.equal(kart.progress, 50);
    }
    assert.equal(!!kart.rescueAnimation, desktopStart);
    for (let tick = 0; tick < 150; tick++) game.step(fixedStep, emptyControls());
    assert.equal(kart.x, 0);
    assert.equal(kart.z, -50);
    assert.equal(kart.unsupported, 0);
    assert.equal(game.completedLaps(), 0);
  }
});

test("a short mesh seam and a supported shoulder inside the road width do not trigger rescue", () => {
  const walls = new SceneWalls([], [
    [[-16, 0, 0], [16, 0, 0], [16, 0, -100]], [[-16, 0, 0], [16, 0, -100], [-16, 0, -100]],
  ]);
  const game = new Race(circuit, [], 1, { desktopStart: true, difficulty: 0, aiCount: 0, mode: "normal", kartId: "tux" }, walls);
  game.phase = "racing"; game.elapsed = 5;
  place(game.player, 50, 16.1);
  for (let tick = 0; tick < 8; tick++) game.step(fixedStep, emptyControls());
  assert.ok(game.player.unsupported > 0);
  assert.equal(game.player.offRoad, 0);
  game.player.x = 14.8;
  for (let tick = 0; tick < 400; tick++) {
    game.step(fixedStep, emptyControls());
    assert.equal(game.player.rescueAnimation, undefined);
  }
  assert.equal(game.player.unsupported, 0);
  assert.equal(game.player.offRoad, 0);
});

for (const [speed, angle] of [[16, 90], [34, 45]]) test(`course edges at ${speed} m/s and ${angle} degrees avoid prolonged gaps and unsafe rescues`, () => {
  const controls = { ...emptyControls(), throttle: 1 };
  for (const course of courses) for (const reverse of [false, true]) {
    const route = new Circuit(reverse ? [...course.route].reverse() : course.route);
    const walls = wallsForCourse(course.id, reverse)!;
    let attempts = 0;
    for (let distance = 10; distance < route.length; distance += 20) for (const side of [-1, 1]) {
      const start = route.sample(distance), floor = walls.groundAt(start.x, start.z, start.y);
      if (!floor || floor.reset) continue;
      attempts++;
      const game = new Race(route, [], 3, { desktopStart: true, difficulty: 1, aiCount: 0, mode: "normal", kartId: "tux" }, walls);
      game.phase = "racing"; game.elapsed = 10;
      const kart = game.player;
      Object.assign(kart, start, { y: floor.y, progress: distance, routeDistance: distance, lane: 0 });
      game.step(fixedStep, emptyControls());
      kart.heading += side * angle * Math.PI / 180;
      kart.speed = speed;
      let missing = 0;
      const context = `${course.id} reverse=${reverse} at ${distance}m side=${side}`;
      for (let frame = 0; frame < 180; frame++) {
        game.step(fixedStep, controls);
        if (kart.rescueAnimation) {
          const { x, y, z } = kart.rescueAnimation.to;
          const landing = walls.groundAt(x, z, y);
          assert.ok(landing && !landing.reset, context);
          break;
        }
        if (kart.wallImpact > 0 || kart.speed < 1) break;
        const support = walls.groundAt(kart.x, kart.z, kart.y);
        missing = support && !support.reset ? 0 : missing + 1;
        assert.ok(missing < 48, context);
      }
    }
    assert.ok(attempts > 0, course.id);
  }
});

test("paved shoulders outside the navigation width allow sustained driving without slowdown or rescue", () => {
  const walls = new SceneWalls([], [
    [[-24, 0, 0], [24, 0, 0], [24, 0, -150]], [[-24, 0, 0], [24, 0, -150], [-24, 0, -150]],
  ]);
  for (const desktopStart of [false, true]) {
    const game = new Race(circuit, [], 3, { desktopStart, difficulty: 1, aiCount: 0, mode: "normal", kartId: "tux" }, walls);
    game.phase = "racing"; game.elapsed = 5;
    place(game.player, 20, 17, 12);
    for (let tick = 0; tick < 480; tick++) {
      game.step(fixedStep, { ...emptyControls(), throttle: 1 });
      assert.equal(game.player.rescueAnimation, undefined);
      assert.equal(game.player.offRoad, 0);
    }
    assert.ok(game.player.speed > 15);
    assert.equal(game.player.x, 17);
  }
});

test("Lighthouse grass limits speed by material but does not time out into rescue", () => {
  const course = courseFor("lighthouse")!, walls = wallsForCourse(course.id)!;
  const route = new Circuit(course.route), pose = route.sample(10, -route.sample(10).width * 0.56);
  const floor = walls.groundAt(pose.x, pose.z, pose.y)!;
  assert.equal(floor.maxSpeed, 0.75);
  assert.equal(floor.slowdown, 2);
  const game = new Race(route, [], 1, { desktopStart: true, difficulty: 1, aiCount: 0, mode: "normal", kartId: "tux" }, walls);
  game.phase = "racing"; game.elapsed = 10;
  Object.assign(game.player, pose, { y: floor.y, routeDistance: 10, progress: 10 });
  for (let i = 0; i < 450; i++) {
    game.step(fixedStep, emptyControls());
    assert.equal(game.player.rescueAnimation, undefined);
  }
  assert.ok(game.player.offRoad >= 2);
  game.player.speed = 20;
  game.step(fixedStep, { ...emptyControls(), throttle: 1 });
  assert.equal(game.player.speed, 15);
});
