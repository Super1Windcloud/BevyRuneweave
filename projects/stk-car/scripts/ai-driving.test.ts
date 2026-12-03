import assert from "node:assert/strict";
import test from "node:test";
import { Circuit, emptyControls, fixedStep, Race, type PickupPlacement, type Racer } from "../modules/stk-car/game/src/race.ts";

const route = new Circuit([[0, 0, 0], [0, 0, -200], [200, 0, -200], [200, 0, 0]].map((center) => ({ center, width: 14 })));
function place(racer: Racer, distance: number, lane: number, speed: number, circuit = route): void {
  Object.assign(racer, circuit.sample(distance, lane), { progress: distance, routeDistance: distance, speed });
}
function start(pickups: PickupPlacement[] = [], desktopStart = true): Race {
  const race = new Race(route, pickups, 3, { aiCount: 1, difficulty: 2, kartId: "tux", mode: "normal", desktopStart });
  race.phase = "racing";
  place(race.racers[1], 25, 1.5, 18);
  return race;
}

test("PC AI avoids an on-line banana, moves to a reachable pickup and ignores an upper deck", () => {
  const banana = { kind: "banana", position: [1.5, 0, -41] }, nitro = { kind: "small-nitro", position: [-2.2, 0, -48] };
  const desktop = start([banana, nitro]);
  const mobile = start([banana, nitro], false);
  const overhead = start([{ ...banana, position: [1.5, 6, -41] }]);
  for (let i = 0; i < 235; i++) {
    for (const race of [desktop, mobile, overhead]) race.step(fixedStep, emptyControls());
  }
  assert.equal(desktop.racers[1].stun, 0);
  assert.ok(desktop.racers[1].nitro > 0);
  assert.equal(desktop.pickups[0].cooldown, 0);
  assert.ok(mobile.pickups[0].cooldown > 0);
  assert.equal(overhead.pickups[0].cooldown, 0);
  assert.ok(Math.abs(overhead.racers[1].x - 1.5) < 0.4);
});

test("PC AI earns a straight-line slipstream after following a kart at racing speed", () => {
  const draft = start(), control = start();
  place(control.player, 180, -1.5, 0);
  for (let i = 0; i < 170; i++) {
    place(draft.player, draft.racers[1].routeDistance + 9, 1.5, 20);
    draft.step(fixedStep, emptyControls()); control.step(fixedStep, emptyControls());
  }
  assert.ok(draft.racers[1].speed > control.racers[1].speed + 2);
  assert.equal(draft.racers[1].nitro, 0);
  place(draft.racers[1], 191, 1.5, 21); place(draft.player, 203, 1.5, 21);
  const before = draft.racers[1].speed;
  for (let i = 0; i < 20; i++) draft.step(fixedStep, emptyControls());
  assert.ok(draft.racers[1].speed < before);
});

test("PC finishes after one second of automatic driving and allows nearby opponents to cross", () => {
  const circuit = new Circuit([{ center: [0, 0, -100], width: 14 }, ...route.nodes.slice(1), route.nodes[0]]);
  const race = new Race(circuit, [], 1, { aiCount: 1, difficulty: 2, kartId: "tux", mode: "normal", desktopStart: true });
  race.phase = "racing";
  place(race.player, circuit.length - 0.1, -1.5, 18, circuit);
  const opponent = race.racers[1];
  place(opponent, circuit.length - 5, 1.5, 18, circuit);
  race.step(fixedStep, emptyControls());
  assert.equal(race.phase, "finishing");
  const playerFinish = race.player.finishedAt, distance = race.player.routeDistance;
  assert.equal(playerFinish, fixedStep);
  assert.equal(race.canEndEarly, false);
  for (let i = 1; i < 120; i++) race.step(fixedStep, { ...emptyControls(), brake: true, rescue: true });
  assert.equal(race.phase, "finishing");
  assert.ok(circuit.wrap(race.player.routeDistance - distance) > 4);
  assert.equal(race.player.finishedAt, playerFinish);
  assert.ok(opponent.finishedAt !== null && opponent.finishedAt > playerFinish);
  race.step(fixedStep, emptyControls());
  assert.equal(race.phase, "finished");
});
