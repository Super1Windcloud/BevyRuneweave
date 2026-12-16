import assert from "node:assert/strict";
import test from "node:test";
import { makeLayout, steeringAssist, TouchControls } from "../modules/stk-car/game/src/controls.ts";
import { emptyControls, fixedStep } from "../modules/stk-car/game/src/race.ts";
import { parseSettings, PcSession } from "../modules/stk-car/game/src/session.ts";
import { evaluateStoryRace, parseStoryProgress, storyChapters, storyStorageKey, storyUnlocked } from "../modules/stk-car/game/src/story.ts";
import { parseProfiles, profileStorageKey } from "../modules/stk-car/game/src/profiles.ts";
import { load } from "./game-fixture.ts";

test("story unlocks only consecutive completed chapters and enforces time and place goals", () => {
  const [first, second, third] = storyChapters;
  const best = parseStoryProgress(JSON.stringify({ [first.id]: 109, [third.id]: 65, bogus: 1 }));
  assert.deepEqual(best, { [first.id]: 109 });
  assert.deepEqual(parseStoryProgress(JSON.stringify({ [first.id]: 121 })), {});
  assert.deepEqual(parseStoryProgress("invalid"), {});
  assert.equal(storyUnlocked(second, best), true);
  assert.equal(storyUnlocked(third, best), false);

  const session = new PcSession();
  assert.equal(session.selectStoryChapter(third.id), false);
  assert.equal(session.selectStoryChapter(first.id), true);
  session.start();
  const race = session.race;
  assert.equal(evaluateStoryRace(first, race), undefined);
  race.phase = "finished";
  race.player.finishedAt = 121;
  assert.equal(evaluateStoryRace(first, race)?.passed, false);
  session.finishStoryRace();
  assert.deepEqual(session.storyProgress, {});
  race.player.finishedAt = 120;
  assert.equal(evaluateStoryRace(first, race)?.passed, true);

  Object.assign(session.storyProgress, best);
  assert.equal(session.selectStoryChapter(second.id), true);
  session.start();
  const ranked = session.race;
  ranked.phase = "finished";
  [ranked.player.finishedAt, ranked.racers[1].finishedAt, ranked.racers[2].finishedAt] = [100, 96, 98];
  assert.deepEqual(evaluateStoryRace(second, ranked), { passed: false, position: 3, seconds: 100 });
  ranked.racers[2].finishedAt = 103;
  assert.deepEqual(evaluateStoryRace(second, ranked), { passed: true, position: 2, seconds: 100 });
});

test("all five story chapters have a reachable trophy with mobile gameplay controls", () => {
  const session = new PcSession(), layout = makeLayout(914, 411, { left: 0, right: 0, top: 0, bottom: 0 }, true);
  for (const chapter of storyChapters) {
    assert.ok(session.selectStoryChapter(chapter.id));
    session.start();
    const race = session.race, touch = new TouchControls();
    assert.equal(race.laps, 1);
    assert.equal(race.circuit.nodes[0], chapter.reverse ? chapter.course.route.at(-1) : chapter.course.route[0]);
    for (let i = 0; i < 60 * 240 && race.phase !== "finished"; i++) {
      const input = emptyControls(), racing = race.phase === "racing";
      touch.apply(input, [], layout, racing, racing ? steeringAssist(race) : undefined);
      race.step(fixedStep, input);
      race.step(fixedStep, input);
    }
    const result = evaluateStoryRace(chapter, race);
    assert.ok(result?.passed, JSON.stringify({ id: chapter.id, result }));
    session.storyProgress[chapter.id] = result.seconds;
  }
});

test("PC local profiles import legacy trophies and keep progress separate through renames and reloads", () => {
  const game = load("en-US", "macos");
  const legacy = '{"first-lap":100}';
  game.saved.set(storyStorageKey, legacy);
  game.callbacks.on_script_reloaded();
  game.click("profile");
  game.click("gui:user_screen:new_user");
  const dialog = "gui:general_text_field_dialog";
  game.click(`${dialog}:ok`);
  const roster = () => parseProfiles(game.saved.get(profileStorageKey)!)!;
  assert.deepEqual(roster(), { player: 1, nextId: 3, profiles: [{ id: 1, name: "Player", story: { "first-lap": 100 } }, { id: 2, name: "Player 2", story: {} }] });
  game.press("Escape"); game.click("story");
  assert.ok(game.nodes.has("story-chapter:coast-rivals:locked"));
  game.callbacks.on_script_reloaded();
  assert.equal(game.texts.get("profile-name"), "Player 2");
  game.click("profile");
  game.storageWriteFailures.add(profileStorageKey);
  game.click("gui:user_screen:profile:0");
  assert.equal(roster().player, 1);
  assert.ok([...game.texts.values()].includes("Could not save the selected player."));
  game.storageWriteFailures.delete(profileStorageKey);
  game.click("gui:user_screen:profile:0");
  game.click("gui:user_screen:rename");
  game.click(`${dialog}:textfield`); game.press("Backspace"); game.press("Enter");
  game.click(`${dialog}:ok`);
  assert.equal(roster().profiles[0].name, "Playe");
  assert.equal(roster().profiles[0].story["first-lap"], 100);
  game.press("Escape"); game.click("story");
  assert.ok(game.nodes.has("story-chapter:coast-rivals"));
  game.callbacks.on_script_reloaded(); game.click("profile");
  game.click("gui:user_screen:profile:1"); game.click("gui:user_screen:delete");
  game.click("gui:confirm_dialog:confirm");
  assert.deepEqual(roster(), { player: 0, nextId: 3, profiles: [{ id: 1, name: "Playe", story: { "first-lap": 100 } }] });
  game.click("gui:user_screen:new_user"); game.click(`${dialog}:ok`);
  assert.equal(roster().profiles[1].id, 3);
  assert.equal(game.saved.get(storyStorageKey), legacy);
});

test("Android story starts the selected track, awards a trophy, retries saving and restores progress", () => {
  const game = load("zh-CN", "android", { width: 670, height: 290, leftInset: 34, rightInset: 0 });
  const settingsKey = "pc-race-settings-v1";
  game.saved.set(settingsKey, JSON.stringify({ trackId: "lighthouse", reverse: true, aiCount: 3, laps: 8, steeringAssist: true }));
  game.callbacks.on_script_reloaded();
  const before = game.saved.get(settingsKey);
  game.click("story");
  assert.equal(game.texts.get("story-progress:text"), "0 / 5 座奖杯");
  assert.ok(game.nodes.has("story-chapter:coast-rivals:locked"));
  game.click("story-chapter:first-lap");
  assert.equal(game.texts.get("story-goal:text"), "120 秒内完赛");
  assert.ok(Number(game.styles.get("story-start")?.height) >= 44);
  game.click("story-start");
  assert.equal(game.models.get("track"), storyChapters[0].course.trackModel);
  assert.equal(game.texts.get("story-race-goal"), "120 秒内完赛");
  assert.ok(!game.nodes.has("position-1"));
  game.storageWriteFailures.add(storyStorageKey);
  for (let frame = 0; frame < 2400 && !game.nodes.has("story-result"); frame++) game.frame(0.06);
  assert.equal(game.texts.get("story-result-title"), "挑战成功");
  assert.ok(game.nodes.has("story-result-save"));
  assert.equal(game.saved.has(storyStorageKey), false);
  assert.equal(game.saved.get(settingsKey), before);
  game.storageWriteFailures.delete(storyStorageKey);
  game.click("story-result-save");
  const result = parseStoryProgress(game.saved.get(storyStorageKey)!);
  assert.ok(result["first-lap"] > 0);
  assert.ok(!game.nodes.has("story-result-save"));
  game.click("story-result-next");
  assert.equal(game.texts.get("story-goal:text"), "进入前 2 名");
  game.click("story-back");
  assert.equal(game.texts.get("story-progress:text"), "1 / 5 座奖杯");
  game.callbacks.on_script_reloaded();
  game.click("story");
  assert.ok(game.nodes.has("story-chapter:coast-rivals"));
  assert.match(game.texts.get("story-chapter:first-lap:state:text") ?? "", /已通关/);
  game.click("story-chapter:coast-rivals");
  for (const [index, chapter] of storyChapters.slice(1).entries()) {
    game.click("story-start");
    assert.equal(game.models.get("track"), chapter.course.trackModel);
    for (let frame = 0; frame < 4000 && !game.nodes.has("story-result"); frame++) game.frame(0.06);
    const finale = index === storyChapters.length - 2;
    assert.equal(game.texts.get("story-result-title"), finale ? "赛季完成" : "挑战成功");
    assert.equal(game.nodes.has("story-result-next"), !finale);
    assert.ok(game.voices.get("music")?.path.endsWith("race_win_theme.ogg"));
    game.click(finale ? "story-result-back" : "story-result-next");
  }
  assert.equal(game.texts.get("story-progress:text"), "5 / 5 座奖杯");
  assert.equal(Object.keys(parseStoryProgress(game.saved.get(storyStorageKey)!)).length, 5);
  assert.deepEqual(parseSettings(game.saved.get(settingsKey)!), parseSettings(before!));
});

test("cancelling or retrying a story download keeps the chosen chapter and skips race progress", () => {
  const downloads = { hold: true, error: "", root: "cache://story/" };
  const game = load("en-US", "macos", undefined, [], downloads);
  game.click("story");
  game.press("Enter");
  assert.equal(game.texts.get("story-title:text"), "The First Lap");
  game.press("Enter");
  assert.ok(game.nodes.has("download-retry"));
  downloads.hold = false;
  downloads.error = "offline";
  game.settle();
  assert.match(game.texts.get("resource-status") ?? "", /failed/);
  game.click("download-back");
  assert.equal(game.texts.get("story-title:text"), "The First Lap");
  downloads.error = "";
  game.settle();
  assert.equal(game.models.has("track"), false);
  assert.equal(game.saved.has(storyStorageKey), false);
  game.click("story-start");
  assert.equal(game.models.get("track"), "cache://story/" + storyChapters[0].course.trackModel);
  game.press("Escape");
  game.click("leave-race");
  assert.equal(game.texts.get("story-progress:text"), "0 / 5 trophies");
  assert.equal(game.saved.has(storyStorageKey), false);
});
