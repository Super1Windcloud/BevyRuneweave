import assert from "node:assert/strict";
import test from "node:test";
import { makeLayout } from "../modules/stk-car/game/src/controls.ts";
import { homeMenuLayout } from "../modules/stk-car/game/src/home-layout.ts";
import { load } from "./game-fixture.ts";

test("home actions stay inside safe areas with separate touch targets", () => {
  for (const [width, height, left, right] of [[1280, 720, 0, 0], [914, 411, 78, 22], [852, 393, 112, 0], [670, 290, 34, 0], [568, 256, 18, 0], [550, 360, 20, 0]]) {
    const layout = makeLayout(width, height, { left, right, top: 4, bottom: 6 }, true), home = homeMenuLayout(layout);
    const actions = [...home.primary, ...home.secondary, home.profile, ...home.tools];
    assert.equal(actions.length, 14);
    for (const [index, r] of actions.entries()) {
      assert.ok(r.x >= layout.left && r.y >= layout.top, JSON.stringify({ width, height, r }));
      assert.ok(r.width >= 44 && r.height >= 44, JSON.stringify({ width, height, r }));
      assert.ok(r.x + r.width <= width - layout.right + 1e-6 && r.y + r.height <= height - layout.bottom + 1e-6);
      for (const other of actions.slice(index + 1)) {
        assert.ok(r.x + r.width <= other.x || other.x + other.width <= r.x || r.y + r.height <= other.y || other.y + other.height <= r.y);
      }
    }
    assert.ok(home.backdrop.width >= width && home.backdrop.height >= height - 1e-6);
    assert.ok(Math.abs(home.backdrop.width / home.backdrop.height - 1672 / 941) < 1e-6);
  }
});

test("home previews, utilities and story progress have visible labels on mobile", () => {
  const game = load("zh-CN", "android", { width: 670, height: 290, leftInset: 34, rightInset: 0 });
  assert.equal(game.images.get("home-coast"), "branding/coast.jpg");
  assert.equal(game.texts.get("story-detail"), "0 / 5 座奖杯");
  assert.equal(game.texts.get("gpeditor-label"), "编辑赛程");
  for (const id of ["multiplayer", "online", "addons"]) assert.equal(game.texts.get(`${id}-availability`), "预览");
  game.saved.set("supercar-story-v1", '{"first-lap":100}');
  game.callbacks.on_script_reloaded();
  assert.equal(game.texts.get("story-detail"), "1 / 5 座奖杯");
  game.click("story");
  assert.ok(game.nodes.has("story-chapter:coast-rivals"));
});

test("desktop home shows saved trophies and truncates long profile names only for display", () => {
  const game = load("en-US", "macos"), name = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const roster = JSON.stringify({ nextId: 2, player: 0, profiles: [{ id: 1, name, story: { "first-lap": 100 } }] });
  game.saved.set("supercar-profiles-v1", roster);
  game.callbacks.on_script_reloaded();
  assert.match(game.texts.get("profile-name")!, /^ABC.*…$/);
  assert.equal(game.saved.get("supercar-profiles-v1"), roster);
  assert.equal(game.texts.get("story-detail"), "1 / 5 trophies");
  assert.notDeepEqual(game.styles.get("story-stage-0")?.background, game.styles.get("story-stage-1")?.background);
  assert.ok(game.nodes.has("story-stage-4"));
});

test("home status appears for pending or failed track assets and disappears when ready", () => {
  const downloads = { hold: true, error: "", root: "cache://home/" };
  const waiting = load("en-US", "android", undefined, [], downloads);
  waiting.frame();
  assert.equal(waiting.styles.get("resource-status-row")?.display, "flex");
  assert.match(waiting.texts.get("resource-status") ?? "", /Downloading|Preparing/);
  downloads.hold = false;
  waiting.settle();
  assert.equal(waiting.styles.get("resource-status-row")?.display, "none");

  const unavailable = { hold: false, error: "offline", root: "cache://retry/" };
  const failed = load("en-US", "android", undefined, [], unavailable);
  assert.equal(failed.styles.get("resource-status-row")?.display, "flex");
  assert.match(failed.texts.get("resource-status") ?? "", /download failed/);
  assert.ok(failed.nodes.has("story") && failed.nodes.has("singleplayer"));
  const requested = failed.packRequests.size;
  unavailable.error = "";
  failed.click("retry-home-resources");
  assert.ok(failed.packRequests.size > requested);
  assert.equal(failed.styles.get("resource-status-row")?.display, "none");
  assert.ok(!failed.nodes.has("retry-home-resources"));
  assert.ok(!failed.models.has("track"));
});
