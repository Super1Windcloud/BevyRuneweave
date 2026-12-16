import assert from "node:assert/strict";
import test from "node:test";
import { courseFor, courses } from "../modules/stk-car/game/src/courses.ts";
import { lapChecks } from "../modules/stk-car/game/src/lap-check-data.ts";
import { LapProgress } from "../modules/stk-car/game/src/lap-checks.ts";
import { angleDelta, Circuit, clamp, emptyControls, fixedStep, Race } from "../modules/stk-car/game/src/race.ts";
import { PcSession } from "../modules/stk-car/game/src/session.ts";

test("all authored check groups can be traversed along their course in both directions", () => {
  for (const course of courses) for (const reverse of [false, true]) {
    const circuit = new Circuit(reverse ? [...course.route].reverse() : course.route);
    const lap = new LapProgress(lapChecks[course.id], reverse);
    let from = circuit.sample(0);
    for (let distance = 0.2; distance < circuit.length; distance += 0.2) {
      const to = circuit.sample(distance);
      lap.advance(from, to, false);
      from = to;
    }
    lap.advance(from, circuit.sample(0), true);
    assert.equal(lap.laps, 1, `${course.id}, reverse=${reverse}`);
  }
});

test("checkpoints require the lap sequence and reject a crossing on another level", () => {
  const line = (z: number) => ({ a: [-3, 0, z] as const, b: [3, 0, z] as const });
  const data = { groups: [[line(0)], [line(-10)]], finish: [line(-20)] };
  const course = new LapProgress(data, false), reverse = new LapProgress(data, true);
  const crossing = (lap: LapProgress, z: number, y = 0) => lap.advance({ x: 0, y, z: z + 1 }, { x: 0, y, z: z - 1 }, false);
  crossing(course, -10); crossing(course, -20); assert.equal(course.laps, 0);
  crossing(course, 0, 8); crossing(course, -10); crossing(course, -20); assert.equal(course.laps, 0);
  crossing(course, 0); crossing(course, -10); crossing(course, -20); assert.equal(course.laps, 1);
  crossing(course, -20); assert.equal(course.laps, 1);
  crossing(reverse, -10); crossing(reverse, 0); crossing(reverse, -20); assert.equal(reverse.laps, 1);
});

test("the race does not activate an authored checkpoint when crossing it backwards", () => {
  const circuit = new Circuit([[0, 0, 0], [0, 0, -100], [100, 0, -100], [100, 0, 0]].map((center) => ({ center, width: 12 })));
  const line = (z: number) => ({ a: [-3, 0, z] as const, b: [3, 0, z] as const });
  const race = new Race(circuit, [], 3, { desktopStart: true, difficulty: 1, aiCount: 0, mode: "normal", kartId: "tux" },
    undefined, { data: { groups: [[line(-20)]], finish: [line(-40)] }, reverse: false });
  race.phase = "racing";
  const cross = (distance: number, speed: number) => {
    Object.assign(race.player, circuit.sample(distance), { routeDistance: distance, progress: distance, speed });
    race.step(fixedStep, emptyControls());
  };
  cross(20.01, -5);
  assert.ok(race.player.routeDistance < 20);
  cross(39.99, 5);
  assert.equal(race.completedLaps(), 0);
  cross(19.99, 5);
  cross(39.99, 5);
  assert.equal(race.completedLaps(), 1);
});

test("PC race entry counts verified laps, including forward and reverse steering on the startup tracks", () => {
  for (const id of ["hacienda", "lighthouse"]) for (const reverse of [false, true]) {
    const session = new PcSession();
    session.settings = { ...session.settings, trackId: id, aiCount: 0, laps: 1, reverse, mode: "time-trial" };
    const race = session.createRace(courseFor(id)!);
    race.start();
    race.player.progress = race.circuit.length - 0.01;
    race.rescue();
    assert.equal(race.completedLaps(), 0);
    for (let tick = 0; tick < 30_000 && race.phase !== "finished"; tick++) {
      const player = race.player, target = race.circuit.sample(player.routeDistance + Math.max(4.5, player.speed * 0.4));
      const error = angleDelta(Math.atan2(target.x - player.x, player.z - target.z) - player.heading);
      race.step(fixedStep, { ...emptyControls(), throttle: race.phase === "countdown" || player.speed > 8 ? 0 : 0.8,
        steer: clamp(error * 3.4, -1, 1), brake: player.speed > 9 || Math.abs(error) > 0.65 && player.speed > 5 });
    }
    assert.equal(race.phase, "finished", `${id}, reverse=${reverse}`);
    assert.equal(race.completedLaps(), 1);
    assert.equal(race.lapTimes.length, 1);
  }
});

for (const driver of ["player", "AI"]) {
  for (const course of courses) for (const reverse of [false, true]) {
    test(`PC ${driver} finishes ${course.id} ${reverse ? "reverse" : "forward"} with scene collision`, () => {
      const session = new PcSession();
      Object.assign(session.settings, { trackId: course.id, reverse, aiCount: driver === "AI" ? 1 : 0, laps: 1, mode: "time-trial" });
      session.start();
      const race = session.race, racer = race.racers[driver === "AI" ? 1 : 0], input = emptyControls();
      for (let tick = 0; tick < 600 / fixedStep && racer.finishedAt === null; tick++) {
        if (driver === "player") {
          const target = race.circuit.sample(racer.routeDistance + Math.max(4.5, racer.speed * 0.4));
          const error = angleDelta(Math.atan2(target.x - racer.x, racer.z - target.z) - racer.heading);
          input.throttle = race.phase === "countdown" || racer.speed > 8 ? 0 : 0.8;
          input.steer = clamp(error * 3.4, -1, 1);
          input.brake = racer.speed > 9 || Math.abs(error) > 0.65 && racer.speed > 5;
        }
        race.step(fixedStep, input);
      }
      assert.ok(racer.finishedAt !== null, `Stopped at ${racer.progress} / ${race.circuit.length}`);
      assert.equal(race.completedLaps(racer), 1);
    });
  }
}
