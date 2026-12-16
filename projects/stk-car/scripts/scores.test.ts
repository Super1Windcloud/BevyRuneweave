import assert from "node:assert/strict";
import test from "node:test";
import { courseFor } from "../modules/stk-car/game/src/courses.ts";
import { menuData } from "../modules/stk-car/game/src/menu-data.ts";
import { fixedStep, formatTime } from "../modules/stk-car/game/src/race.ts";
import { ScoreStore, type ScoreRules } from "../modules/stk-car/game/src/scores.ts";
import { PcSession, parseSettings } from "../modules/stk-car/game/src/session.ts";
import { load } from "./game-fixture.ts";

const lighthouse = { id: "lighthouse", mode: "normal", difficulty: 1, reverse: false, aiCount: 2, laps: 4 } as const;
const timeTrial = { ...lighthouse, mode: "time-trial", aiCount: 0 } as const;
const driver = { kartId: "tux", player: "Ada" };

function memoryStore(files = new Map<string, string>(), failures = new Set<string>()) {
  return new ScoreStore({
    read: (key) => files.has(key) ? { state: "ok", value: files.get(key)! } : { state: "missing" },
    write: (key, value) => {
      if (failures.has(key) || Buffer.byteLength(value) > 64 * 1024) return { state: "error", error: "io" };
      files.set(key, value);
      return { state: "ok" };
    },
    remove: (key) => failures.has(key) ? { state: "error", error: "io" } : { state: files.delete(key) ? "ok" : "missing" },
  });
}

test("PC scores keep the five fastest runs per exact race configuration and preserve ties", () => {
  const files = new Map<string, string>(), store = memoryStore(files);
  for (const seconds of [72, 70, 74, 73, 69, 71]) assert.equal(store.record(lighthouse, { ...driver, seconds }).saved, true);
  assert.deepEqual(store.record(lighthouse, { ...driver, seconds: 90 }), { best: 69, rank: 0, saved: true });
  assert.equal(store.record(lighthouse, { ...driver, player: "Bea", seconds: 70 }).rank, 3);
  assert.deepEqual(store.entries(lighthouse).map(({ seconds, player }) => [seconds, player]), [[69, "Ada"], [70, "Ada"], [70, "Bea"], [71, "Ada"], [72, "Ada"]]);
  const variants: ScoreRules[] = [
    { ...lighthouse, aiCount: 0 }, { ...lighthouse, laps: 1 }, { ...lighthouse, difficulty: 0 },
    { ...lighthouse, reverse: true }, { ...lighthouse, id: "hacienda" }, timeTrial,
  ];
  for (const rules of variants) assert.equal(store.record(rules, { ...driver, seconds: 60 }).rank, 1);
  const reloaded = memoryStore(files);
  assert.equal(reloaded.list("normal").length, 6);
  assert.equal(reloaded.list("time-trial").length, 1);
  assert.equal(reloaded.entries(lighthouse)[0].seconds, 69);
  assert.ok(variants.every((rules) => reloaded.entries(rules)[0].seconds === 60));
});

test("PC score groups remain writable across every lap and field size at the native storage limit", () => {
  const files = new Map<string, string>(), store = memoryStore(files);
  const player = "車".repeat(32);
  for (let laps = 1; laps <= 20; laps++) for (let aiCount = 0; aiCount < 4; aiCount++) {
    for (let seconds = 70; seconds < 75; seconds++) assert.ok(store.record({ ...lighthouse, laps, aiCount }, { ...driver, player, seconds }).saved);
  }
  assert.equal(files.size, 1);
  assert.equal(store.list("normal").filter(({ entries }) => entries.length === 5).length, 80);
  assert.equal(store.entries(lighthouse)[0].player, player);
});

test("a failed PC score write retains the previous result and deletion only touches leaderboard data", () => {
  const files = new Map([["pc-lighthouse-normal-4-forward-1", "95"]]), failures = new Set<string>(), store = memoryStore(files, failures);
  store.record(lighthouse, { ...driver, seconds: 80 });
  store.record({ ...lighthouse, laps: 3 }, { ...driver, seconds: 75 });
  const shard = "scores-v1-normal-lighthouse-1-f";
  failures.add(shard);
  assert.deepEqual(store.record(lighthouse, { ...driver, seconds: 70 }), { rank: 0, best: 80, saved: false });
  files.set("scores-v1-time-trial-lighthouse-1-f", "invalid JSON");
  assert.equal(store.record(timeTrial, { ...driver, seconds: 75 }).saved, false);
  assert.equal(files.get("scores-v1-time-trial-lighthouse-1-f"), "invalid JSON");
  const board = store.list("normal").find(({ rules }) => rules.mode === "normal" && rules.laps === 4)!;
  assert.equal(store.remove(board), false);
  failures.delete(shard);
  assert.equal(store.remove(board), true);
  assert.equal(store.list("normal").length, 1);
  assert.equal(store.clear(), true);
  assert.deepEqual([...files], [["pc-lighthouse-normal-4-forward-1", "95"]]);
});

function finishRound(session: PcSession, seconds: number) {
  session.race.elapsed = seconds;
  session.race.player.finishedAt = seconds;
  session.race.phase = "finished";
  session.finishRace();
}

test("PC race and Grand Prix finishes publish scores once and skip abandoned runs", () => {
  const store = memoryStore(), session = new PcSession(false, store);
  assert.ok(session.prepareScoreRace(lighthouse));
  session.start(); finishRound(session, 72);
  session.finishRace();
  assert.equal(session.scoreRank, 1);
  assert.equal(store.entries(lighthouse).length, 1);
  session.start(); session.race.phase = "racing"; session.race.elapsed = fixedStep;
  session.screen = "paused"; session.endRaceEarly();
  assert.equal(session.scoreRank, 0);
  assert.equal(store.entries(lighthouse).length, 1);

  const cup: ScoreRules = { mode: "grand-prix", id: menuData.grandPrix[0].id, difficulty: 2, aiCount: 1, sprint: true };
  for (const skip of [true, false]) {
    assert.ok(session.prepareScoreRace(cup));
    const gp = session.grandPrix!;
    for (let n = 0; n < gp.rounds.length; n++) {
      session.start();
      if (skip && n === 0) {
        session.race.phase = "racing"; session.race.elapsed = 4;
        session.screen = "paused"; session.endRaceEarly();
      } else finishRound(session, 30);
      gp.nextRound();
    }
    assert.deepEqual(store.entries(cup).map(({ seconds }) => seconds), skip ? [] : [30 * gp.rounds.length]);
  }
});

test("PC Time Trial records and replays AI fields separately from solo and normal cups", () => {
  const files = new Map<string, string>(), store = memoryStore(files), session = new PcSession(false, store);
  const single = { ...timeTrial, aiCount: 2 };
  assert.ok(session.prepareScoreRace(single));
  session.start(); finishRound(session, 66);
  assert.equal(memoryStore(files).entries(single)[0].seconds, 66);
  assert.deepEqual(store.entries(timeTrial), []);
  const normal: ScoreRules = { id: menuData.grandPrix[0].id, mode: "grand-prix", aiCount: 1, sprint: true, difficulty: 2 };
  const trial = { ...normal, raceMode: "time-trial", aiCount: 0 } as const;
  assert.ok(store.record(normal, { ...driver, seconds: 150 }).saved);
  assert.ok(session.prepareScoreRace(trial));
  const gp = session.grandPrix!;
  for (const _course of gp.rounds) {
    session.start();
    assert.equal(session.race.options.mode, "time-trial");
    assert.equal(session.race.racers.length, 1);
    assert.equal(session.race.player.zipperCount, 1);
    finishRound(session, 30);
    gp.nextRound();
  }
  const reloaded = memoryStore(files);
  assert.equal(reloaded.entries(normal)[0].seconds, 150);
  assert.equal(reloaded.entries(trial)[0].seconds, 30 * gp.rounds.length);
  assert.equal(reloaded.list("grand-prix").length, 2);
  assert.equal(store.record({ ...normal, aiCount: 4 }, { ...driver, seconds: 10 }).saved, false);
});

test("PC Grand Prix scores preserve the existing defaults and replay the chosen direction across rounds", () => {
  const files = new Map<string, string>(), store = memoryStore(files), session = new PcSession(false, store);
  const defaults = { mode: "grand-prix", id: menuData.grandPrix[0].id, aiCount: 1, sprint: true, difficulty: 1 } as const;
  const reversed = { ...defaults, direction: "reverse" } as const;
  store.record(defaults, { ...driver, seconds: 150 });
  assert.ok(session.prepareScoreRace(reversed));
  const gp = session.grandPrix!;
  for (const course of gp.rounds) {
    session.start();
    assert.equal(session.raceReverse, true);
    assert.equal(session.race.circuit.nodes[0], course.route.at(-1));
    finishRound(session, 24);
    gp.nextRound();
  }
  const reloaded = memoryStore(files);
  assert.equal(reloaded.entries(defaults)[0].seconds, 150);
  const board = reloaded.list("grand-prix").find(({ rules }) => rules.mode === "grand-prix" && rules.direction === "reverse")!;
  assert.equal(board.entries[0].seconds, 24 * gp.rounds.length);
  assert.ok(session.prepareScoreRace(board.rules));
  session.start();
  assert.equal(session.raceReverse, true);
  assert.ok(session.prepareScoreRace(defaults));
  assert.equal(session.raceReverse, false);
});

test("PC leaderboard tabs, score details and start use the saved race setup", () => {
  const game = load("en-US", "windows"), store = memoryStore(game.saved);
  const normal = { ...lighthouse, reverse: true, aiCount: 1, laps: 2, difficulty: 3 };
  store.record(normal, { ...driver, seconds: 74 });
  store.record(normal, { ...driver, player: "Bea", kartId: "wilber", seconds: 68 });
  store.record(timeTrial, { ...driver, seconds: 63 });
  const row = `gui:high_score_selection:score:${store.list("normal")[0].id}`;
  game.click("highscores");
  assert.match(game.texts.get(`${row}:label:text`) ?? "", /Lighthouse.+SuperTux.+2 karts.+2 laps.+Reverse/);
  game.click("gui:high_score_selection:tab_time_trial");
  assert.equal(game.nodes.has(row), false);
  const ttRow = `gui:high_score_selection:score:${store.list("time-trial")[0].id}`;
  assert.ok(game.nodes.has(ttRow));
  game.click("gui:high_score_selection:tab_normal_race");
  game.click(row);
  const dialog = "gui:high_score_info_dialog";
  assert.match(game.texts.get(`${dialog}:rank:1:text`) ?? "", /Bea · Wilber/);
  assert.match(game.texts.get(`${dialog}:rank:2:text`) ?? "", /Ada · Tux/);
  game.click(`${dialog}:start`);
  const settings = parseSettings(game.saved.get("pc-race-settings-v1")!);
  assert.deepEqual([settings.trackId, settings.mode, settings.reverse, settings.aiCount, settings.laps, settings.difficulty, settings.kartId],
    ["lighthouse", "normal", true, 1, 2, 3, "tux"]);
  assert.equal(game.texts.get("lap"), "1 / 2");
  assert.equal(game.models.get("track"), courseFor("lighthouse")!.trackModel);
  game.press("Escape");
  assert.ok(game.nodes.has("resume"));
});

test("PC time trial and Grand Prix score rows start the matching modes", () => {
  for (const mode of ["time-trial", "grand-prix"] as const) {
    const game = load("zh-CN", "macos"), store = memoryStore(game.saved);
    const event = menuData.grandPrix[0];
    const rules: ScoreRules = mode === "time-trial" ? timeTrial : { id: event.id, mode, sprint: true, aiCount: 2, difficulty: 3 };
    store.record(rules, { ...driver, seconds: 74 });
    game.click("highscores");
    game.click(`gui:high_score_selection:tab_${mode.replace("-", "_")}`);
    game.click(`gui:high_score_selection:score:${store.list(mode)[0].id}`);
    game.click("gui:high_score_info_dialog:start");
    if (mode === "time-trial") {
      assert.equal(game.texts.get("lap"), "1 / 4");
      assert.equal(game.models.has("comet"), false);
      assert.equal(parseSettings(game.saved.get("pc-race-settings-v1")!).mode, "time-trial");
    } else {
      assert.equal(game.texts.get("lap"), "1 / 1");
      assert.equal(game.texts.get("gp-race-round"), `站次 1 / ${event.tracks.length}`);
      assert.equal(game.models.get("track"), courseFor(event.tracks[0])!.trackModel);
    }
  }
});

test("PC score dialogs confirm removal scope and track details retain the legacy best", () => {
  const game = load("en-US", "windows"), store = memoryStore(game.saved);
  store.record({ ...lighthouse, aiCount: 3 }, { ...driver, seconds: 80 });
  store.record(timeTrial, { ...driver, seconds: 74 });
  const legacyKey = "pc-lighthouse-normal-4-forward-1";
  game.saved.set(legacyKey, "95");
  game.click("highscores");
  const row = `gui:high_score_selection:score:${store.list("normal")[0].id}`;
  game.click(row);
  game.click("gui:high_score_info_dialog:remove");
  game.click("gui:confirm_dialog:cancel");
  assert.ok(game.nodes.has(row));
  game.click(row);
  game.click("gui:high_score_info_dialog:remove");
  game.click("gui:confirm_dialog:confirm");
  assert.equal(game.nodes.has(row), false);
  assert.equal(store.list("time-trial").length, 1);
  game.click("gui:high_score_selection:remove-all");
  game.click("gui:confirm_dialog:confirm");
  assert.equal(store.list("time-trial").length, 0);
  assert.equal(game.saved.get(legacyKey), "95");
  game.press("Escape");
  for (let i = 0; i < 3; i++) game.press("Enter");
  game.click("gui:tracks_and_gp:track:lighthouse");
  assert.equal(game.texts.get("gui:track_info:legacy-score:text"), `Legacy best · ${formatTime(95)}`);
});

test("solo normal GP scores coexist with the original normal and time trial variants", () => {
  const files = new Map<string, string>(), store = memoryStore(files);
  const cup = { mode: "grand-prix", id: menuData.grandPrix[0].id, difficulty: 1 } as const;
  for (const raceMode of ["normal", "time-trial"] as const) for (let aiCount = 0; aiCount <= 3; aiCount++) {
    for (const sprint of [true, false]) {
      assert.ok(store.record({ ...cup, raceMode, aiCount, sprint }, { ...driver, seconds: 50 }).saved);
    }
  }
  const boards = memoryStore(files).list("grand-prix");
  assert.equal(boards.length, 16);
  const solo = boards.find(({ rules }) => rules.mode === "grand-prix" && rules.raceMode === "normal" && !rules.sprint && !rules.aiCount)!;
  const session = new PcSession();
  assert.ok(session.prepareScoreRace(solo.rules));
  session.start();
  assert.equal(session.race.racers.length, 1);
});
