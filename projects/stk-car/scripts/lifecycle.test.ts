import assert from "node:assert/strict";
import test from "node:test";
import { load } from "./game-fixture.ts";

test("PC menus follow system language and exclude touch HUD", () => {
  for (const locale of ["en-US", "zh-CN", "zh-TW", "fr-FR"]) {
    const game = load(locale);
    assert.equal(game.texts.get("singleplayer-label"), locale.startsWith("zh") ? "单人游戏" : "Singleplayer");
    assert.equal(game.texts.get("logo:text"), "SuperCar");
    assert.equal(game.images.get("home-track-image"), "branding/lighthouse.jpg");
    assert.equal(game.transforms.size, 0);
    game.resize(); game.frame(); game.start();
    assert.equal(game.nodes.has("stick"), false);
    assert.equal(game.nodes.has("gas"), false);
    assert.equal(game.nodes.has("speed-meter"), true);
    game.callbacks.on_script_reloaded();
    assert.ok(game.texts.has("singleplayer-label"));
  }
});
test("SuperCar is the only player-facing game brand across the host layouts", () => {
  for (const platform of ["macos", "android", "ios"]) for (const locale of ["en-US", "zh-CN"]) {
    const game = load(locale, platform);
    const check = () => {
      const text = [...game.texts.values()].join("\n");
      assert.match(text, /SuperCar/);
      assert.doesNotMatch(text, /super\s*tux\s*kart/i);
      assert.ok(![...game.images.values()].some((path) => /(?:^|\/)(logo(_slim)?|menu_story(_focus)?|story_mode_book)\.png$/.test(path)));
    };
    check();
    assert.ok(game.nodes.has("story-book:left"));
    for (const page of ["options", "help", "addons", "online", "about", "quit"]) {
      game.click(page);
      check();
      game.press("Escape");
    }
  }
});
test("keyboard navigation traverses source menus and preserves the race configuration on return", () => {
  const game = load("en-US");
  game.press("Enter"); assert.ok(game.nodes.has("gui:karts:choose-tux"));
  const preview = game.transforms.get("preview-body"); game.frame();
  assert.notDeepEqual(game.transforms.get("preview-body"), preview);
  game.press("ArrowRight"); game.press("Enter"); assert.ok(game.nodes.has("gui:race_setup:mode-normal"));
  game.press("Enter"); assert.ok(game.nodes.has("gui:tracks_and_gp:track:lighthouse"));
  game.click("gui:tracks_and_gp:track:lighthouse"); assert.equal(game.texts.get("gui:track_info:name:text"), "Around the Lighthouse");
  assert.equal(game.texts.get("gui:track_info:target-value-spinner:value:text"), "4");
  assert.ok([...game.texts.values()].some((text) => text.includes("2:00.400")));
  game.press("Escape"); assert.ok(game.nodes.has("gui:tracks_and_gp:track:lighthouse"));
  game.press("Escape"); assert.ok(game.nodes.has("gui:race_setup:mode-normal"));
});
test("reference home entries navigate to source pages and audio volume remains functional", () => {
  const game = load("en-US");
  for (const name of ["story", "singleplayer", "multiplayer", "online", "addons", "options", "help", "tutorial", "highscores", "achievements", "gpeditor", "about", "quit"]) assert.ok(game.nodes.has(name));
  assert.equal(game.images.get("singleplayer-icon"), "ui/source/gui/icons/karts.png");
  assert.equal(game.texts.get("options-label"), "Options");
  assert.ok(game.voices.get("music")?.path.endsWith("menutheme.ogg"));
  game.click("story"); assert.equal(game.texts.get("story-title:text"), "Story Mode");
  game.press("Escape"); game.click("options");
  game.click("gui:options_audio:music_volume:down"); assert.equal(game.voices.get("music")?.volume, 0.5);
});
test("settings gauges keep the labels, fill and controls aligned on desktop and compact touch screens", () => {
  for (const [platform, locale, width, height] of [["macos", "en-US", 1280, 720], ["android", "zh-CN", 844, 390], ["ios", "en-US", 812, 375]] as const) {
    const game = load(locale, platform, { width, height, leftInset: 20, rightInset: 20 });
    const style = (id: string) => {
      const { left, top, width, height } = game.styles.get(id) ?? {};
      assert.ok(typeof left === "number" && typeof top === "number" && typeof width === "number" && typeof height === "number", id);
      return { left, top, width, height };
    };
    const gauge = (id: string, label: string, fraction: number) => {
      const track = style(`${id}:track`), value = style(`${id}:value`);
      const down = style(`${id}:down`), up = style(`${id}:up`);
      assert.equal(game.texts.get(`${id}:value:text`), label, id);
      assert.equal(game.texts.get(`${id}:down:label:text`), "−");
      assert.equal(game.texts.get(`${id}:up:label:text`), "+");
      assert.ok(value.top + value.height < track.top || track.left + track.width < value.left, id);
      assert.ok(down.left + down.width < track.left && Math.max(track.left + track.width, value.left + value.width) < up.left, id);
      assert.ok(track.width > 0 && track.height > 0);
      if (fraction === 0) assert.equal(game.nodes.has(`${id}:fill`), false, id);
      else {
        const fill = style(`${id}:fill`);
        assert.equal(fill.left, track.left);
        assert.equal(fill.top, track.top);
        assert.equal(fill.height, track.height);
        assert.ok(Math.abs(fill.width / track.width - fraction) < 1e-8, id);
      }
    };
    game.click("options");
    const volume = "gui:options_audio:music_volume";
    gauge(volume, "6", 0.6);
    gauge("gui:options_audio:sfx_volume", "7", 0.7);
    game.click("gui:options_audio:music_enabled");
    gauge(volume, "0", 0);
    game.click("gui:options_audio:music_enabled");
    for (let i = 0; i < 5; i++) game.click(`${volume}:up`);
    gauge(volume, "10", 1);

    game.click("gui:options_audio:tab_video");
    const resolution = "gui:options_video:scale_rtts";
    gauge(resolution, "100%", 70 / 170);
    game.click(`${resolution}:down`);
    gauge(resolution, "95%", 65 / 170);
    gauge("gui:options_video:gfx_level", "3", 2 / 7);
    gauge("gui:options_video:blur_level", "2", 1);
    game.click("gui:options_video:custom");
    const desktop = platform === "macos";
    for (const [id, label, fraction] of [["shadows", "2", 0.5], ["particles_effects", desktop ? "Enabled" : "1", desktop ? 1 : 0], ["image_quality", "2", 1], ["geometry_detail", "2", 0.4]] as const) {
      gauge(`gui:custom_video_settings:${id}`, label, fraction);
    }
    game.press("Escape");

    game.click("gui:options_video:tab_ui");
    gauge("gui:options_ui:font_size", "100%", 0.5);
    game.click("gui:options_ui:tab_display");
    game.click("gui:options_display:custom_camera");
    const smoothing = "gui:custom_camera_settings:smooth_rotation";
    gauge("gui:custom_camera_settings:fov", "80", 0.125);
    gauge("gui:custom_camera_settings:camera_distance", "1", 0.95 / 19.95);
    gauge("gui:custom_camera_settings:camera_angle", "0", 0);
    gauge("gui:custom_camera_settings:smooth_position", "0.2", 0.4);
    gauge(smoothing, "0.125", 0.25);
    game.click(`${smoothing}:up`);
    gauge(smoothing, "0.13", 0.26);
    gauge("gui:custom_camera_settings:backward_camera_distance", "2", 1.95 / 19.95);
    gauge("gui:custom_camera_settings:backward_camera_angle", "5", 0.0625);
  }
});
test("compact mobile menus keep back, profile portraits, score filters and settings usable", () => {
  for (const [platform, locale, width, height] of [["android", "zh-CN", 667, 320], ["ios", "en-US", 812, 375]] as const) {
    const game = load(locale, platform, { width, height, leftInset: 27, rightInset: 27 });
    const bounds = (id: string) => {
      const { left, top, width, height } = game.styles.get(id) ?? {};
      assert.ok(typeof left === "number" && typeof top === "number" && typeof width === "number" && typeof height === "number", id);
      return { left, top, width, height };
    };
    const square = (id: string) => {
      const icon = bounds(id);
      assert.ok(icon.width > 0);
      assert.equal(icon.width, icon.height, id);
    };
    game.click("about");
    assert.equal(game.nodes.has("gui:credits:stk-website"), false);
    game.click("gui:credits:back");

    game.click("profile");
    square("gui:user_screen:profile:0:icon");
    game.press("Escape");
    game.click("highscores");
    for (const tab of ["normal_race", "time_trial", "egg_hunt", "lap_trial", "grand_prix"]) {
      const id = `gui:high_score_selection:tab_${tab}`;
      assert.ok(bounds(id).height >= 44 - 1e-8, id);
      game.click(id);
    }
    game.press("Escape");

    game.click("options");
    game.click("gui:options_audio:tab_players");
    square("gui:user_screen_tab:profile:0:icon");
    game.click("gui:user_screen_tab:tab_video");
    game.click("gui:options_video:custom");
    const video = "gui:custom_video_settings";
    assert.deepEqual(game.styles.get("menu-dialog-frame")?.background, [0.96, 0.96, 0.95, 1]);
    game.click(`${video}:shadows:up`);
    game.click(`${video}:lighting`);
    for (const key of ["lightscattering", "glow", "ssr", "ibl", "lightshaft", "bloom", "ssao"]) {
      assert.ok(bounds(`${video}:${key}`).height >= 40, key);
    }
    assert.ok(bounds(`${video}:ssr`).top < bounds(`${video}:ibl`).top);
    game.click(`${video}:ssr`);
    game.click(`${video}:effects`);
    for (const key of ["mlaa", "speedstreaks", "motionblur", "dof", "animated_characters", "texture_compression"]) {
      assert.ok(bounds(`${video}:${key}`).height >= 40, key);
    }
    game.click(`${video}:lighting`);
    assert.match(game.images.get(`${video}:ssr:icon`) ?? "", /glasscheckbox_checked\.png$/);
    game.click(`${video}:quality`);
    assert.equal(game.texts.get(`${video}:shadows:value:text`), "3");
    game.click(`${video}:apply`);

    game.click("gui:options_video:tab_display");
    game.click("gui:options_display:custom_camera");
    const camera = "gui:custom_camera_settings";
    const player = bounds(`${camera}:player`), smoothing = bounds(`${camera}:smoothing`), rear = bounds(`${camera}:rear`);
    assert.ok(player.left + player.width < smoothing.left && smoothing.left + smoothing.width < rear.left);
    for (const key of ["smooth_rotation", "backward_camera_angle"]) {
      const label = bounds(`${camera}:${key}:label`);
      assert.ok(label.left + label.width < bounds(`${camera}:${key}:down`).left);
      assert.equal(game.texts.get(`${camera}:${key}:label:text`), locale === "zh-CN" ? "俯仰角" : "Pitch");
    }
    game.click(`${camera}:cancel`);
    assert.equal(game.nodes.has("menu-dialog-frame"), false);
  }
});
test("bundled PC callbacks drive, look back and stop on suspend until resumed", () => {
  const game = load("en-US"); game.start();
  assert.ok(game.voices.get("music")?.path.endsWith("klabauter_dance.ogg"));
  const initial = game.transforms.get("tux")!;
  const startCamera = game.cameras.at(-1)!;
  assert.equal(startCamera[6], 80);
  assert.ok(Math.hypot(startCamera[0] - initial[0], startCamera[2] - initial[2]) < 5, "chase camera keeps the stationary car readable");
  game.held.add("ArrowUp"); for (let i = 0; i < 40; i++) game.frame();
  assert.notDeepEqual(game.transforms.get("tux"), initial);
  const camera = game.cameras.at(-1)!;
  const moving = game.transforms.get("tux")!;
  assert.ok(Math.hypot(camera[0] - moving[0], camera[2] - moving[2]) < 5, "acceleration must not shrink the car through camera lag");
  game.held.add("KeyB"); game.frame();
  assert.notDeepEqual(game.cameras.at(-1), camera); game.held.delete("KeyB");
  game.callbacks.on_suspend?.(); game.frame(); assert.equal(game.texts.get("title"), "Paused");
  assert.equal(game.voices.get("music")?.paused, true);
  const paused = game.transforms.get("tux");
  for (let i = 0; i < 20; i++) game.frame();
  assert.deepEqual(game.transforms.get("tux"), paused);
  game.press("Enter"); for (let i = 0; i < 10; i++) game.frame();
  assert.equal(game.texts.has("title"), false); assert.notDeepEqual(game.transforms.get("tux"), paused);
});
test("bundled racing wheels keep their axle aligned with the body while driving through a turn", () => {
  const game = load("en-US"); game.start();
  const axle = (transform: number[]) => {
    const [x, y, z] = transform.slice(3, 6);
    return [Math.cos(y) * Math.cos(z), Math.cos(x) * Math.sin(z) + Math.sin(x) * Math.sin(y) * Math.cos(z),
      Math.sin(x) * Math.sin(z) - Math.cos(x) * Math.sin(y) * Math.cos(z)];
  };
  const initialWheel = [...game.transforms.get("tux-wheel-2")!];
  game.held.add("ArrowUp"); game.held.add("ArrowRight");
  for (let frame = 0; frame < 120; frame++) {
    game.frame();
    const body = axle(game.transforms.get("tux")!);
    for (const index of [2, 3]) {
      const wheel = axle(game.transforms.get(`tux-wheel-${index}`)!);
      assert.ok(body.every((value, axis) => Math.abs(value - wheel[axis]) < 1e-8), "rolling must not wobble the rear axle");
    }
  }
  assert.notDeepEqual(game.transforms.get("tux-wheel-2")!.slice(3, 6), initialWheel.slice(3, 6));
});
