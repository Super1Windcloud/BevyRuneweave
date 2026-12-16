import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { defaultCameraSettings } from "../modules/stk-car/game/src/camera-settings.ts";
import { courseFor, defaultCourse } from "../modules/stk-car/game/src/courses.ts";
import { customCupStorageKey, parseCustomCups } from "../modules/stk-car/game/src/custom-cup.ts";
import { cupSaveKey, GrandPrix, legacyCupSaveKey } from "../modules/stk-car/game/src/grand-prix.ts";
import { profileStorageKey } from "../modules/stk-car/game/src/profiles.ts";
import { DesktopRaceCamera } from "../modules/stk-car/game/src/kart-transform.ts";
import { menuData } from "../modules/stk-car/game/src/menu-data.ts";
import { defaultBindings, DesktopKeyboard } from "../modules/stk-car/game/src/keyboard.ts";
import { Circuit, Race, angleDelta, emptyControls, fixedStep } from "../modules/stk-car/game/src/race.ts";
import { PcSession, parseSettings } from "../modules/stk-car/game/src/session.ts";
import { GameAudio } from "../modules/stk-car/game/src/sound.ts";
import { trackData } from "../modules/stk-car/game/src/track-data.ts";
import { bakePrimitive, multiply, parseXml, sourceTransform, transformPoint } from "./scene-source.ts";
import { load } from "./game-fixture.ts";

const circuit = new Circuit(trackData.route);
test("PC keys match STK KeyboardConfig, separating fire, drift, nitro and reverse", () => {
  const held = new Set(["ArrowUp", "ArrowRight", "KeyN", "KeyV", "KeyB"]), pressed = new Set(["Space", "Backspace"]);
  const keyboard = new DesktopKeyboard(), bindings = defaultBindings();
  const input = keyboard.read(bindings, false, (key) => held.has(key), (key) => pressed.has(key));
  assert.deepEqual(input, { throttle: 1, steer: 1, brake: false, brakePressed: false, acceleratePressed: false, drift: true, driftDirection: 1, nitro: true, rescue: true, useItem: true, lookBack: true });
  const old = keyboard.read(bindings, false, (key) => ["Space", "ShiftLeft", "KeyS"].includes(key), () => false);
  assert.equal(old.drift, false); assert.equal(old.nitro, false); assert.equal(old.throttle, 0); assert.equal(old.brake, false);
  assert.equal(keyboard.read(bindings, false, (key) => key === "ArrowDown", () => false).brake, true);
  assert.equal(keyboard.read(bindings, true, (key) => key === "KeyS", () => false).brake, true);
});
test("PC steering and pedal pairs restore the held key on release", () => {
  const keyboard = new DesktopKeyboard(), bindings = defaultBindings(), held = new Set(["ArrowUp", "ArrowLeft", "KeyN"]);
  const read = (...pressed: string[]) => keyboard.read(bindings, false, (key) => held.has(key), (key) => pressed.includes(key));
  assert.equal(read("ArrowUp", "ArrowLeft").nitro, true);
  held.add("ArrowDown"); held.add("ArrowRight");
  const brake = read("ArrowDown", "ArrowRight");
  assert.deepEqual([brake.steer, brake.throttle, brake.brake, brake.nitro], [1, 0, true, false]);
  assert.equal(read().steer, 1);
  held.delete("ArrowDown"); held.delete("ArrowRight");
  const resumed = read();
  assert.deepEqual([resumed.steer, resumed.throttle, resumed.brake, resumed.nitro], [-1, 1, false, true]);
  held.add("ArrowDown"); read("ArrowDown");
  assert.equal(read("ArrowUp").throttle, 1);
  held.delete("ArrowUp");
  assert.equal(read().brake, true);
});
test("PC drift locks its initial direction until release and countersteer keeps the boost charge", () => {
  const keyboard = new DesktopKeyboard(), bindings = defaultBindings(), held = new Set(["ArrowUp", "KeyV"]);
  const race = new Race(circuit, [], 3, { difficulty: 1, aiCount: 0, mode: "normal", kartId: "tux" });
  race.start();
  const read = (...pressed: string[]) => keyboard.read(bindings, false, (key) => held.has(key), (key) => pressed.includes(key));
  assert.equal(read("KeyV").driftDirection, 0);
  for (let i = 0; i < 362; i++) race.step(fixedStep, emptyControls());
  race.player.speed = 18;
  race.player.startBoostApplied = true;
  held.add("ArrowRight");
  assert.equal(read("ArrowRight").driftDirection, 1);
  held.add("ArrowLeft");
  const skid = read("ArrowLeft");
  assert.deepEqual([skid.steer, skid.driftDirection], [-1, 1]);
  race.step(fixedStep, skid);
  assert.equal(race.player.steering, -fixedStep / 0.17);
  const heading = race.player.heading;
  race.player.driftCharge = 1.5;
  race.step(fixedStep, skid);
  assert.ok(angleDelta(race.player.heading - heading) > 0);
  assert.ok(race.player.driftCharge > 1.5);
  assert.equal(race.player.boost, 0);
  held.delete("KeyV");
  race.step(fixedStep, read());
  assert.equal(race.player.boost, 3);
  held.add("KeyV");
  assert.equal(read("KeyV").driftDirection, -1);
});
test("PC menu moves between rows, activates with Space, and cancels from the main menu", () => {
  const game = load("en-US", "windows");
  const muted = game.styles.get("multiplayer")?.background;
  game.press("ArrowDown");
  const storyFocus = game.styles.get("story")?.background;
  game.press("ArrowDown");
  assert.notDeepEqual(game.styles.get("story")?.background, storyFocus);
  assert.notDeepEqual(game.styles.get("online")?.background, muted);
  game.press("ArrowLeft");
  assert.notDeepEqual(game.styles.get("multiplayer")?.background, muted);
  game.press("ArrowRight");
  assert.deepEqual(game.styles.get("multiplayer")?.background, muted);
  game.press("ArrowDown");
  game.press("ArrowRight");
  game.press("Space");
  assert.ok(game.nodes.has("gui:help1:page1"));
  game.press("Backspace");
  assert.ok(game.nodes.has("singleplayer"));
  game.press("Escape");
  assert.ok(game.nodes.has("menu-dialog-frame"));
  game.press("Escape");
  assert.ok(!game.nodes.has("menu-dialog-frame"));
});
test("PC keyboard remapping waits for release, persists, and applies during a race", () => {
  const game = load("en-US", "windows");
  const settingsKey = "pc-race-settings-v1";
  const configure = () => {
    game.click("options"); game.click("gui:options_audio:tab_controls"); game.click("gui:options_input:device:keyboard");
  };
  configure();
  game.click("gui:options_device:binding:accelerate");
  game.press("KeyN");
  assert.match(game.texts.get("menu-status:text") ?? "", /already assigned/);
  game.held.add("KeyJ"); game.press("KeyJ");
  assert.ok(game.nodes.has("menu-dialog-frame"));
  game.held.delete("KeyJ"); game.frame();
  assert.ok(!game.nodes.has("menu-dialog-frame"));
  assert.equal(parseSettings(game.saved.get(settingsKey)!).keyboard.accelerate, "KeyJ");
  const settings = parseSettings(game.saved.get(settingsKey)!);
  settings.aiCount = 0;
  settings.keyboard.pause = "KeyP";
  settings.keyboard.menuSelect = "KeyM";
  game.saved.set(settingsKey, JSON.stringify(settings));
  game.callbacks.on_script_reloaded(); game.settle();
  configure();
  assert.match(game.texts.get("gui:options_device:binding:accelerate:label:text") ?? "", /J$/);
  game.press("Escape");
  game.press("KeyM");
  assert.ok(game.nodes.has("gui:karts:choose-tux"));
  game.press("Escape");
  game.start();
  const start = game.transforms.get("tux");
  assert.ok(start);
  game.held.add("ArrowUp");
  for (let i = 0; i < 30; i++) game.frame();
  assert.deepEqual(game.transforms.get("tux"), start);
  game.held.delete("ArrowUp"); game.held.add("KeyJ");
  for (let i = 0; i < 30; i++) game.frame();
  assert.notDeepEqual(game.transforms.get("tux"), start);
  game.press("Escape");
  assert.ok(!game.nodes.has("resume"));
  game.press("KeyP");
  assert.ok(game.nodes.has("resume"));
  game.press("KeyP");
  assert.ok(!game.nodes.has("resume"));
});
test("PC settings validate persisted data; selected kart, laps, AI and reverse reach the simulation", () => {
  const session = new PcSession();
  assert.equal(session.settings.laps, 3);
  assert.equal(session.settings.wasd, false);
  session.settings = parseSettings('{"trackId":"lighthouse","kartId":"wilber","laps":2,"aiCount":1,"difficulty":3,"reverse":true,"mode":"normal"}');
  session.start();
  assert.equal(session.race.player.kartId, "wilber"); assert.equal(session.race.laps, 2); assert.equal(session.race.racers.length, 2);
  assert.ok(Math.abs(angleDelta(session.race.circuit.sample(5).heading - circuit.sample(circuit.length - 5).heading)) > 2.8);
  assert.equal(parseSettings('{"laps":999,"aiCount":-99,"kartId":"unknown"}').laps, 20);
  assert.equal(parseSettings('null').kartId, "tux"); assert.equal(parseSettings('invalid').difficulty, 1);
  session.screen = "paused"; session.open("help"); session.back(); assert.equal(session.screen, "paused"); session.back(); assert.equal(session.screen, "race");
});
test("PC camera presets accept old saves and validate each saved profile independently", () => {
  const defaults = defaultCameraSettings();
  assert.deepEqual(parseSettings("{}").camera, defaults);
  const { camera } = parseSettings('{"camera":{"preset":"drone","profiles":{"drone":{"fov":500,"camera_distance":-1,"camera_angle":"invalid"},"custom":{"fov":90.7,"smooth_rotation":0.131}}}}');
  assert.equal(camera.preset, "drone");
  assert.deepEqual(camera.profiles.drone, { ...defaults.profiles.drone, fov: 115, camera_distance: 0.05 });
  assert.deepEqual(camera.profiles.custom, { ...defaults.profiles.custom, fov: 91, smooth_rotation: 0.13 });
  assert.deepEqual(camera.profiles.standard, defaults.profiles.standard);
  assert.equal(parseSettings('{"camera":{"preset":"invalid","profiles":[]}}').camera.preset, "standard");
});
test("PC chase smooths forward distance and rotation independently and switches rear view immediately", () => {
  const { standard, drone } = defaultCameraSettings().profiles;
  const pose = { x: 0, y: 7, z: 0, heading: 0, pitch: 0 };
  const camera = new DesktopRaceCamera();
  const offset = { ...standard, smooth_rotation: 0 };
  assert.equal(camera.view(pose, "tux", 0, 25, false, offset, 0)[2], 2);
  const target = { ...pose, x: 10, heading: Math.PI / 2 };
  const forward = camera.view(target, "tux", 25, 25, false, offset, 0.1);
  const wantedDistance = 8.4 * Math.sqrt(0.2);
  assert.ok(Math.abs(forward[0] - (10 - (2 + wantedDistance) / 2)) < 1e-8);
  const rear = camera.view(target, "tux", 25, 25, true, offset, 0.1);
  assert.ok(Math.abs(rear[0] - 12) < 1e-8);
  const returned = camera.view(target, "tux", 25, 25, false, offset, 0);
  assert.ok(returned[0] < forward[0]);
  camera.view(pose, "tux", 0, 25, false, standard, 0);
  const turning = camera.view(target, "tux", 0, 25, false, standard, 0.0625);
  assert.ok(Math.abs(turning[0] - (10 - Math.SQRT2)) < 1e-8);
  const droneView = camera.view(target, "tux", 25, 25, false, drone, 0);
  assert.ok(Math.abs(droneView[0] - 7.4) < 1e-8);
  assert.equal(droneView[6], 100);
});
test("PC pause options apply camera edits to the suspended race, save profiles and discard cancelled edits", () => {
  const game = load("en-US", "windows"), key = "pc-race-settings-v1";
  const preset = "gui:options_display:camera_preset", camera = "gui:custom_camera_settings";
  const openDisplay = () => game.click("gui:options_audio:tab_display");
  const openCamera = () => game.click("gui:options_display:custom_camera");
  const saved = () => parseSettings(game.saved.get(key)!).camera;
  game.start();
  game.press("Escape");
  const kart = game.transforms.get("tux");
  game.click("pause-options"); openDisplay();
  assert.equal(game.texts.get(`${preset}:value:text`), "Standard");
  game.click(`${preset}:up`);
  assert.equal(game.texts.get(`${preset}:value:text`), "Drone chase");
  assert.equal(game.cameras.at(-1)![6], 100);
  openCamera(); game.click(`${camera}:fov:up`);
  assert.equal(game.texts.get(`${camera}:fov:value:text`), "101");
  assert.equal(saved().profiles.drone.fov, 100);
  assert.equal(game.cameras.at(-1)![6], 100);
  game.press("Escape"); openCamera();
  assert.equal(game.texts.get(`${camera}:fov:value:text`), "100");
  game.click(`${camera}:fov:up`); game.click(`${camera}:reset`);
  assert.equal(game.texts.get(`${camera}:fov:value:text`), "100");
  game.click(`${camera}:fov:up`); game.click(`${camera}:backward_camera_distance:up`);
  game.click(`${camera}:apply`);
  assert.equal(saved().profiles.drone.fov, 101);
  assert.equal(game.cameras.at(-1)![6], 101);
  game.press("Escape");
  assert.ok(game.nodes.has("resume"));
  assert.deepEqual(game.transforms.get("tux"), kart);
  game.press("Escape");
  game.held.add("KeyB"); game.frame();
  const rear = game.cameras.at(-1)!;
  assert.ok(Math.abs(Math.hypot(rear[0] - rear[3], rear[2] - rear[5]) - 2.05) < 0.03);
  game.held.delete("KeyB");
  game.callbacks.on_script_reloaded(); game.settle();
  game.click("options"); openDisplay();
  assert.equal(game.texts.get(`${preset}:value:text`), "Drone chase");
  game.click(`${preset}:up`);
  assert.equal(game.texts.get(`${preset}:value:text`), "Custom");
  game.click(`${preset}:down`); openCamera();
  assert.equal(game.texts.get(`${camera}:fov:value:text`), "101");
});
test("mobile time trial stays solo and grants one zipper per lap", () => {
  const race = new Race(circuit, [{ kind: "item", position: [0, 0, 0] }, { kind: "small-nitro", position: [0, 0, 0] }], 4,
    { difficulty: 1, aiCount: 3, mode: "time-trial", kartId: "tux" });
  assert.equal(race.racers.length, 1); assert.equal(race.pickups.length, 1); assert.equal(race.pickups[0].kind, "small-nitro");
  assert.equal(race.player.zipperCount, 4); race.start();
  for (let i = 0; i < 362; i++) race.step(fixedStep, emptyControls());
  race.step(fixedStep, { ...emptyControls(), useItem: true });
  assert.equal(race.player.zipperCount, 3); assert.ok(race.player.boost > 3); assert.equal(race.traps.length, 0);
});
test("PC minimap positions and markers follow the saved HUD preference", () => {
  const game = load("en-US", "windows");
  game.start();
  const left = Number(game.styles.get("map")!.left), marker = Number(game.styles.get("map-tux")!.left);
  const mapBottom = Number(game.styles.get("map")!.bottom);
  const selector = "gui:options_ui:minimap";
  const adjustInRace = (direction: "up" | "down") => {
    game.press("Escape"); game.click("pause-options"); game.click("gui:options_audio:tab_ui");
    game.click(`${selector}:${direction}`);
    game.press("Escape"); game.click("resume");
  };
  adjustInRace("up");
  const right = Number(game.styles.get("map")!.left);
  assert.ok(right > left);
  assert.ok(Number(game.styles.get("map")!.bottom) > mapBottom);
  assert.ok(Math.abs((Number(game.styles.get("map-tux")!.left) - right) - (marker - left)) < 1);
  adjustInRace("up");
  assert.equal(game.nodes.has("map"), false);
  assert.equal(game.styles.has("map-tux"), false);
  assert.ok(game.nodes.has("position-icon-0"));
  assert.equal(parseSettings(game.saved.get("pc-race-settings-v1")!).minimap, "hidden");
  game.callbacks.on_script_reloaded(); game.settle();
  game.click("options"); game.click("gui:options_audio:tab_ui");
  assert.equal(game.texts.get(`${selector}:value:text`), "Hidden");
  game.click(`${selector}:up`); game.press("Escape");
  game.start();
  const centered = Number(game.styles.get("map")!.left);
  assert.ok(centered > left && centered < right);
  assert.equal(Number(game.styles.get("map")!.bottom), mapBottom);
  assert.equal(parseSettings('{"minimap":"bad"}').minimap, "bottom-left");
});
test("PC window size applies explicitly and restores the last successful selection", () => {
  const game = load("en-US", "linux");
  game.click("options"); game.click("gui:options_audio:tab_display");
  const page = "gui:options_display";
  game.click(`${page}:resolution:1600 × 900`);
  assert.deepEqual(game.windowSize.requests, []);
  game.click(`${page}:apply_resolution`);
  assert.deepEqual(game.windowSize.requests, [[1600, 900]]);
  assert.ok([...game.texts.values()].includes("Window size applied."));
  game.windowSize.accepts = false;
  game.click(`${page}:resolution:1280 × 720`); game.click(`${page}:apply_resolution`);
  assert.ok([...game.texts.values()].includes("The runtime could not change the window size."));
  assert.equal(parseSettings(game.saved.get("pc-race-settings-v1")!).windowSize, "1600 × 900");
  game.windowSize.accepts = true;
  game.callbacks.on_script_reloaded();
  assert.deepEqual(game.windowSize.requests, [[1600, 900], [1280, 720], [1600, 900]]);
});
test("PC fullscreen applies explicitly, restores on reload and returns to the selected window size", () => {
  const game = load("en-US", "macos"), page = "gui:options_display";
  const open = () => { game.click("options"); game.click("gui:options_audio:tab_display"); };
  open(); game.click(`${page}:fullscreen`);
  assert.deepEqual(game.windowSize.requests, []);
  game.click(`${page}:apply_resolution`);
  assert.equal(game.windowSize.fullscreen, true);
  assert.equal(parseSettings(game.saved.get("pc-race-settings-v1")!).fullscreen, true);
  game.callbacks.on_script_reloaded(); open();
  assert.match(game.images.get(`${page}:fullscreen:face`) ?? "", /checked/);
  game.click(`${page}:fullscreen`); game.click(`${page}:resolution:1600 × 900`); game.click(`${page}:apply_resolution`);
  assert.equal(game.windowSize.fullscreen, false);
  assert.deepEqual(game.windowSize.requests.at(-1), [1600, 900]);
});
test("PC render resolution persists only accepted settings and restores them on reload", () => {
  const game = load("zh-CN", "windows"), scale = "gui:options_video:scale_rtts";
  const open = () => { game.click("options"); game.click("gui:options_audio:tab_video"); };
  open(); game.click(`${scale}:down`);
  assert.deepEqual(game.renderScale.requests, [100, 95]);
  game.renderScale.accepts = false;
  game.click(`${scale}:down`);
  assert.deepEqual(game.renderScale.requests, [100, 95, 90]);
  assert.equal(game.texts.get(`${scale}:value:text`), "95%");
  assert.equal(parseSettings(game.saved.get("pc-race-settings-v1")!).renderScale, 95);
  game.renderScale.accepts = true;
  game.callbacks.on_script_reloaded(); open();
  assert.equal(game.renderScale.requests.at(-1), 95);
  assert.equal(game.texts.get(`${scale}:value:text`), "95%");
  for (let step = 0; step < 6; step++) game.click(`${scale}:up`);
  assert.deepEqual(game.renderScale.requests.slice(-4), [100, 125, 150, 200]);
  game.click(`${scale}:down`);
  assert.equal(game.texts.get(`${scale}:value:text`), "150%");
  const legacy = load("en-US", "macos", undefined, ["window_set_display", "scene_set_render_scale"]);
  legacy.click("options"); legacy.click("gui:options_audio:tab_video"); legacy.click(`${scale}:down`);
  assert.equal(legacy.texts.get(`${scale}:value:text`), "100%");
  assert.ok([...legacy.texts.values()].includes("The runtime could not change the render resolution."));
});
test("PC shadow quality is applied only on confirmation and controls the loaded scene", () => {
  const game = load("en-US", "windows"), dialog = "gui:custom_video_settings";
  const openVideo = () => { game.click("options"); game.click("gui:options_audio:tab_video"); };
  openVideo(); game.click("gui:options_video:custom"); game.click(`${dialog}:shadows:up`); game.press("Escape");
  assert.deepEqual(game.shadowQuality.requests, []);
  game.click("gui:options_video:custom");
  assert.equal(game.texts.get(`${dialog}:shadows:value:text`), "2");
  game.click(`${dialog}:shadows:up`); game.click(`${dialog}:apply`);
  assert.deepEqual(game.shadowQuality.requests, [3]);
  assert.equal(parseSettings(game.saved.get("pc-race-settings-v1")!).shadowQuality, 3);
  game.callbacks.on_script_reloaded(); game.start();
  assert.deepEqual(game.shadowQuality.requests, [3, 3]);
  assert.equal(game.environment.updates.at(-1)?.shadows, true);
  game.press("Escape"); game.click("pause-options"); game.click("gui:options_audio:tab_video"); game.click("gui:options_video:custom");
  for (let i = 0; i < 3; i++) game.click(`${dialog}:shadows:down`);
  game.shadowQuality.accepts = false; game.click(`${dialog}:apply`);
  assert.equal(parseSettings(game.saved.get("pc-race-settings-v1")!).shadowQuality, 3);
  game.shadowQuality.accepts = true; game.click(`${dialog}:apply`);
  assert.equal(game.shadowQuality.requests.at(-1), 0);
  assert.equal(parseSettings(game.saved.get("pc-race-settings-v1")!).shadowQuality, 0);
});
test("PC directional lighting, FXAA and bloom commit on Apply and restore on reload", () => {
  const game = load("en-US", "windows"), dialog = "gui:custom_video_settings";
  game.click("options"); game.click("gui:options_audio:tab_video"); game.click("gui:options_video:custom");
  game.click(`${dialog}:dynamiclight`); game.press("Escape");
  assert.deepEqual(game.graphics.requests, []);
  game.click("gui:options_video:custom");
  assert.ok([...game.texts.values()].includes("Anti-aliasing (FXAA)"));
  for (const option of ["dynamiclight", "mlaa", "bloom"]) game.click(`${dialog}:${option}`);
  game.graphics.accepts = false; game.click(`${dialog}:apply`);
  assert.equal(parseSettings(game.saved.get("pc-race-settings-v1")!).graphics, undefined);
  game.graphics.accepts = true; game.click(`${dialog}:apply`);
  assert.deepEqual(parseSettings(game.saved.get("pc-race-settings-v1")!).graphics, { lighting: false, fxaa: true, bloom: true });
  game.callbacks.on_script_reloaded();
  assert.deepEqual(game.graphics.requests, Array.from({ length: 3 }, () => [false, true, true]));
});
test("PC graphics presets set the supported renderer options and roll back after a rejected shadow request", () => {
  const game = load("en-US", "windows"), gauge = "gui:options_video:gfx_level";
  const open = () => { game.click("options"); game.click("gui:options_audio:tab_video"); };
  open(); game.click(`${gauge}:up`);
  assert.deepEqual(game.graphics.requests.at(-1), [true, true, false]);
  assert.equal(game.shadowQuality.requests.at(-1), 0);
  game.shadowQuality.accepts = false; game.click(`${gauge}:up`);
  assert.deepEqual(game.graphics.requests.slice(-2), [[true, true, true], [true, true, false]]);
  assert.equal(game.texts.get(`${gauge}:value:text`), "4");
  game.shadowQuality.accepts = true; game.click(`${gauge}:up`);
  assert.equal(parseSettings(game.saved.get("pc-race-settings-v1")!).graphicsLevel, 5);
  assert.equal(game.shadowQuality.requests.at(-1), 1);
  game.callbacks.on_script_reloaded(); open();
  assert.equal(game.texts.get(`${gauge}:value:text`), "5");
  assert.deepEqual(game.graphics.requests.at(-1), [true, true, true]);
  game.click("gui:options_video:custom"); game.click("gui:custom_video_settings:bloom"); game.click("gui:custom_video_settings:apply");
  assert.equal(game.texts.get(`${gauge}:value:text`), "Custom");
});
test("PC weather particles honor the preset and applied custom settings on the next launch", () => {
  const game = load("en-US", "windows"), level = "gui:options_video:gfx_level", particles = "gui:custom_video_settings:particles_effects";
  const open = () => { game.click("options"); game.click("gui:options_audio:tab_video"); };
  const reload = () => { game.callbacks.on_script_reloaded(); game.settle(); };
  open(); game.click(`${level}:down`); game.click(`${level}:down`);
  assert.equal(parseSettings(game.saved.get("pc-race-settings-v1")!).particles, 1);
  reload(); game.start();
  assert.equal(game.models.has("track-weather"), false);
  reload(); open(); game.click("gui:options_video:custom");
  assert.equal(game.texts.get(`${particles}:value:text`), "Important only");
  game.click(`${particles}:down`);
  assert.equal(game.texts.get(`${particles}:value:text`), "Disabled");
  game.press("Escape");
  assert.equal(parseSettings(game.saved.get("pc-race-settings-v1")!).particles, 1);
  game.click("gui:options_video:custom"); game.click(`${particles}:up`); game.click("gui:custom_video_settings:apply");
  assert.equal(game.texts.get(`${level}:value:text`), "Custom");
  assert.equal(parseSettings(game.saved.get("pc-race-settings-v1")!).particles, 2);
  reload(); game.start();
  assert.equal(game.models.get("track-weather"), "models/weather-rain.glb");
});
test("PC time trial uses the complete configured field without spawning bonus boxes", () => {
  for (let aiCount = 0; aiCount <= 3; aiCount++) {
    const session = new PcSession();
    session.settings.mode = "time-trial";
    session.settings.aiCount = aiCount;
    session.start();
    assert.equal(session.race.racers.length, aiCount + 1);
    assert.ok(session.race.racers.every((racer) => racer.zipperCount === session.race.laps));
    assert.ok(session.race.pickups.every(({ kind }) => kind !== "item"));
    assert.ok(session.race.pickups.some(({ kind }) => kind.endsWith("-nitro")));
  }
});
test("PC AI burns collected nitro on a straight, reserves it before corners and uses Time Trial zippers", () => {
  const route = new Circuit([[0, 0, 0], [0, 0, -200], [200, 0, -200], [200, 0, 0]].map((center) => ({ center, width: 16 })));
  const create = (distance: number, mode: "normal" | "time-trial" = "normal", desktopStart = true) => {
    const pose = route.sample(distance, 1.5);
    const race = new Race(route, [{ kind: "big-nitro", position: [pose.x, pose.y, pose.z] }], 3,
      { difficulty: 3, aiCount: 1, kartId: "tux", mode, desktopStart });
    const ai = race.racers[1];
    Object.assign(ai, pose, { routeDistance: distance, progress: distance, speed: 18, nitro: 7 });
    race.phase = "racing";
    race.step(fixedStep, emptyControls());
    assert.equal(ai.nitro, 10);
    return { race, ai };
  };
  const straight = create(30), corner = create(182), mobile = create(30, "normal", false);
  for (let i = 0; i < 130; i++) for (const { race } of [straight, corner, mobile]) race.step(fixedStep, emptyControls());
  assert.ok(straight.ai.speed > mobile.ai.speed + 3);
  assert.ok(straight.ai.nitro < 9);
  assert.equal(corner.ai.nitro, 10);
  assert.equal(mobile.ai.nitro, 10);
  const trial = create(30, "time-trial");
  assert.equal(trial.ai.zipperCount, 2);
  assert.ok(trial.ai.zipperTime > 4);
  trial.race.step(fixedStep, emptyControls());
  assert.equal(trial.ai.zipperCount, 2);
  assert.ok(trial.ai.zipperTime < 4.5);
});
test("PC final lap announces once, pauses its cue and resets on a new race", (context) => {
  const route = new Circuit([[0, 0, 0], [0, 0, -200], [200, 0, -200], [200, 0, 0]].map((center) => ({ center, width: 16 })));
  const session = new PcSession(), audio = new GameAudio();
  const cues: (string | boolean)[] = [];
  const play: typeof audio_play = (id, path) => { if (id === "last-lap") cues.push(path); return true; };
  const update: typeof audio_update = (id, _volume, _speed, paused) => { if (id === "last-lap") cues.push(paused); return true; };
  const stop: typeof audio_stop = (id) => { if (id === "last-lap") cues.push("stop"); return true; };
  Object.assign(globalThis, { audio_play: play, audio_update: update, audio_stop: stop });
  context.after(() => { for (const name of ["audio_play", "audio_update", "audio_stop"]) Reflect.deleteProperty(globalThis, name); });
  const enterLastLap = (laps: number) => {
    const race = new Race(route, [], laps, { difficulty: 1, aiCount: 0, kartId: "tux", mode: "normal", desktopStart: true });
    session.race = race; session.screen = "race";
    race.phase = "racing"; race.elapsed = 40;
    const pose = route.sample(0.05);
    Object.assign(race.player, pose, { progress: route.length - 0.05, routeDistance: route.length - 0.05, speed: 0 });
    race.step(fixedStep, emptyControls());
    audio.update(session, 0);
    return race;
  };
  const race = enterLastLap(2);
  assert.ok(race.showLastLap);
  assert.deepEqual(cues, ["audio/sfx/appear.ogg"]);
  session.screen = "paused"; audio.update(session, 0.1);
  assert.ok(race.showLastLap);
  session.screen = "race"; audio.update(session, 0.1);
  assert.deepEqual(cues.slice(1), [true, false]);
  race.elapsed += 3;
  audio.update(session, 0);
  assert.equal(race.showLastLap, false);
  assert.equal(cues.at(-1), "stop");
  assert.equal(enterLastLap(1).showLastLap, false);
  assert.ok(enterLastLap(2).showLastLap);
  session.screen = "finished"; audio.update(session, 0);
  assert.equal(cues.filter((cue) => cue === "audio/sfx/appear.ogg").length, 2);
  assert.equal(cues.at(-1), "stop");
});
test("countdown forbids early acceleration and down brakes before reversing", () => {
  const race = new Race(circuit, []); race.start();
  for (let i = 0; i < 362; i++) race.step(fixedStep, { ...emptyControls(), throttle: 1 });
  assert.equal(race.player.falseStart, true); assert.equal(race.player.speed, 0);
  for (let i = 0; i < 130; i++) race.step(fixedStep, emptyControls());
  race.player.speed = 10;
  const progress = race.player.progress;
  race.step(fixedStep, { ...emptyControls(), brake: true });
  assert.ok(race.player.speed > 0 && race.player.speed < 10); assert.ok(race.player.progress >= progress);
  for (let i = 0; i < 180; i++) race.step(fixedStep, { ...emptyControls(), brake: true });
  assert.ok(race.player.speed < 0);
});
function desktopStart(kartId = "tux", aiCount = 0): Race {
  const race = new Race(circuit, [], 3, { difficulty: 1, aiCount, kartId, mode: "normal", desktopStart: true });
  race.start();
  return race;
}
function advanceStart(race: Race, ticks: number, controls = emptyControls()): void {
  for (let i = 0; i < ticks; i++) race.step(fixedStep, controls);
}
test("PC Ready and Set last one second each, and the race clock starts at Go", () => {
  const race = desktopStart();
  advanceStart(race, 119, { ...emptyControls(), steer: 1, driftDirection: 0 });
  assert.equal(race.startSignal, "ready");
  assert.equal(race.elapsed, 0);
  assert.ok(race.player.steering > 0);
  advanceStart(race, 1);
  assert.equal(race.startSignal, "set");
  advanceStart(race, 119);
  assert.equal(race.startSignal, "set");
  assert.equal(race.player.speed, 0);
  advanceStart(race, 1);
  assert.equal(race.startSignal, "go");
  assert.equal(race.elapsed, 0);
  advanceStart(race, 1);
  assert.equal(race.elapsed, fixedStep);
});
test("PC startup boost uses the first Set press, both timing windows and each kart class", () => {
  const throttle = { ...emptyControls(), throttle: 1 };
  const trials = [
    { kart: "tux", afterSet: 0, gain: 6.4 },
    { kart: "wilber", afterSet: 36, gain: 8 },
    { kart: "tux", afterSet: 37, gain: 3.2 },
    { kart: "pidgin", afterSet: 60, gain: 2.4 },
    { kart: "suzanne", afterSet: 61, gain: 0 },
    { kart: "tux", afterSet: 120, gain: 0 },
  ];
  for (const { kart, afterSet, gain } of trials) {
    const race = desktopStart(kart);
    advanceStart(race, 120 + afterSet);
    advanceStart(race, 120 - afterSet, throttle);
    assert.equal(race.player.falseStart, false);
    assert.equal(race.player.speed, 0);
    advanceStart(race, 1, throttle);
    const expected = gain + ((gain > 0 ? 17 : 11) - 0.07 * gain) * fixedStep;
    assert.ok(Math.abs(race.player.speed - expected) < 1e-8, `${kart}, ${afterSet} ticks after Set`);
  }
  const released = desktopStart();
  advanceStart(released, 120);
  released.recordStartInput({ ...emptyControls(), acceleratePressed: true });
  advanceStart(released, 121);
  advanceStart(released, 1, throttle);
  assert.equal(released.player.speed, 11 * fixedStep);
  const pressedAgain = desktopStart();
  advanceStart(pressedAgain, 120);
  pressedAgain.recordStartInput({ ...emptyControls(), acceleratePressed: true });
  advanceStart(pressedAgain, 70);
  advanceStart(pressedAgain, 51, throttle);
  assert.ok(pressedAgain.player.speed > 6.4, "a later press before Go must not overwrite the first timed press");
});
test("PC Ready penalties last one race second and leave the opponents running", () => {
  for (const pedal of [{ throttle: 1 }, { brake: true }, { brakePressed: true }]) {
    const race = desktopStart("tux", 1);
    advanceStart(race, 1, { ...emptyControls(), ...pedal });
    assert.equal(race.player.falseStart, true);
    advanceStart(race, 239);
    assert.equal(race.startPenaltyActive, true);
    advanceStart(race, 60, { ...emptyControls(), throttle: 1 });
    advanceStart(race, 60, { ...emptyControls(), brake: true });
    assert.equal(race.player.speed, 0);
    assert.equal(race.startPenaltyActive, false);
    assert.ok(race.racers[1].speed > 0);
    advanceStart(race, 1, { ...emptyControls(), throttle: 1 });
    assert.equal(race.player.speed, 11 * fixedStep);
  }
  const race = desktopStart();
  advanceStart(race, 120);
  advanceStart(race, 120, { ...emptyControls(), brake: true });
  assert.equal(race.player.falseStart, false);
});
test("bundled PC countdown shows both signals, reports a short false-start press and pauses its clock", () => {
  const game = load("en-US", "windows");
  for (let i = 0; i < 3; i++) game.press("Enter");
  game.click("gui:tracks_and_gp:track:lighthouse"); game.press("Enter");
  assert.equal(game.texts.get("status"), "Ready!");
  const sounds = (name: string) => [...game.voices.values()].filter((voice) => voice.path.endsWith(`/${name}.ogg`)).length;
  assert.equal(sounds("pre_start_race"), 1);
  game.held.add("ArrowDown"); game.frame(fixedStep / 2); game.held.delete("ArrowDown");
  assert.equal(game.texts.get("start-penalty"), "False start · 1 s penalty");
  assert.equal(sounds("locked"), 1);
  game.press("Escape");
  for (let i = 0; i < 40; i++) game.frame(0.1);
  game.press("Escape");
  assert.equal(game.texts.get("status"), "Ready!");
  assert.equal(sounds("pre_start_race"), 1);
  for (let i = 0; i < 60; i++) game.frame();
  assert.equal(game.texts.get("status"), "Set!");
  assert.equal(sounds("pre_start_race"), 2);
  for (let i = 0; i < 60; i++) game.frame();
  assert.equal(game.texts.get("status"), "GO!");
  assert.equal(sounds("start_race"), 1);
  assert.equal(game.texts.get("start-penalty"), "False start · 1 s penalty");
  for (let i = 0; i < 60; i++) game.frame();
  assert.equal(game.texts.get("start-penalty"), "");
  assert.equal(sounds("locked"), 1);
});
test("desktop results preserve actual finishes and estimate unfinished karts in race order", () => {
  const race = desktopStart("tux", 3);
  assert.equal(race.endEarly(), false);
  advanceStart(race, 240);
  assert.equal(race.endEarly(), false);
  const [player, leader, next, last] = race.racers;
  race.elapsed = 120;
  race.phase = "finished";
  player.finishedAt = 120; leader.finishedAt = 118;
  next.progress = 320; last.progress = 190;
  assert.deepEqual(race.ranking, [leader, player, next, last]);
  const times = race.ranking.map((racer, rank) => race.resultTime(racer, rank));
  assert.deepEqual(times.slice(0, 2), [118, 120]);
  assert.ok(times[3] > times[2] && times[2] > 120);
  assert.equal(next.finishedAt, null);
  assert.equal(last.finishedAt, null);

  player.finishedAt = null; player.progress = 350; race.phase = "racing";
  assert.equal(race.endEarly(), true);
  assert.deepEqual(race.ranking, [leader, next, last, player]);
  assert.equal(player.finishedAt, null);
  assert.ok(race.resultTime(player, 3) > race.resultTime(last, 2));
  assert.equal(race.endEarly(), false);
});
test("desktop Grand Prix points depend on field size and cumulative time breaks a points tie", () => {
  for (const [aiCount, expected] of [[1, [1, 0]], [2, [2, 1, 0]], [3, [4, 2, 1, 0]]] as const) {
    const gp = new GrandPrix("Cup", [defaultCourse], false);
    const race = desktopStart("tux", aiCount);
    race.phase = "finished";
    race.racers.forEach((racer, index) => { racer.finishedAt = 30 + index; });
    gp.scoreRound(race);
    gp.scoreRound(race);
    assert.equal(gp.completedRounds, 1);
    assert.deepEqual(gp.standings.map((standing) => standing.points), expected);
  }
  const gp = new GrandPrix("Cup", [defaultCourse, defaultCourse], false);
  const race = desktopStart("tux", 1);
  race.phase = "finished";
  [race.racers[0].finishedAt, race.racers[1].finishedAt] = [30, 31];
  gp.scoreRound(race); gp.nextRound();
  [race.racers[0].finishedAt, race.racers[1].finishedAt] = [40, 28];
  gp.scoreRound(race);
  assert.ok(gp.finished);
  assert.deepEqual(gp.standings.map(({ id, points, totalTime }) => [id, points, totalTime]), [["comet", 1, 59], ["tux", 1, 70]]);
});
test("PC pause help returns to the same race, and ending a race leaves the best time intact", () => {
  const game = load("en-US", "windows");
  const bestKey = "pc-lighthouse-normal-4-forward-1";
  game.saved.set(bestKey, "123.4");
  for (let i = 0; i < 3; i++) game.press("Enter");
  game.click("gui:tracks_and_gp:track:lighthouse"); game.press("Enter");
  game.press("Escape");
  assert.equal(game.nodes.has("end-race"), false);
  const initial = game.transforms.get("tux");
  game.click("pause-help"); assert.ok(game.nodes.has("gui:help1:page1"));
  for (let i = 0; i < 30; i++) game.frame(0.1);
  game.press("Escape"); assert.ok(game.nodes.has("resume"));
  assert.deepEqual(game.transforms.get("tux"), initial);
  game.click("resume");
  for (let i = 0; i < 126; i++) game.frame();
  game.press("Escape"); game.click("end-race");
  assert.equal(game.texts.get("title"), "Race Results");
  assert.match(game.texts.get("result-time-0") ?? "", /^≈ /);
  assert.equal(game.texts.get("result-time-3"), "DNF");
  assert.equal(game.texts.get("result-laps-empty"), "No completed laps");
  assert.equal(game.saved.get(bestKey), "123.4");
  game.click("change-track"); assert.ok(game.nodes.has("gui:tracks_and_gp:track:hacienda"));
  game.press("Escape"); assert.ok(game.nodes.has("gui:race_setup:mode-normal"));
});
test("PC Grand Prix can finish a started round early and continues with the points scored once", () => {
  const game = load("en-US", "windows");
  for (let i = 0; i < 3; i++) game.press("Enter");
  game.click(`gui:tracks_and_gp:gp:${menuData.grandPrix[0].id}`);
  game.click("gui:gp_info:start");
  game.press("Escape");
  assert.equal(game.nodes.has("restart-race"), false);
  assert.equal(game.nodes.has("end-race"), false);
  game.press("Escape");
  for (let i = 0; i < 126; i++) game.frame();
  game.press("Escape"); game.click("end-race");
  assert.match(game.texts.get("gp-round") ?? "", /Round ended early/);
  assert.equal(game.texts.get("gp-standing-0-points"), "4");
  assert.match(game.texts.get("gp-standing-3-kart") ?? "", /You/);
  assert.equal(game.texts.get("gp-standing-3-points"), "0");
  assert.match(game.texts.get("gp-standing-0-time") ?? "", /:/);
  game.click("gp-continue");
  assert.equal(game.texts.get("gp-race-round"), `Round 2 / ${menuData.grandPrix[0].tracks.length}`);
});
test("PC Grand Prix preserves Time Trial and blocks unsupported modes", () => {
  for (const mode of ["time-trial", "soccer", "ghost"]) {
    const game = load("en-US", "windows");
    game.press("Enter"); game.press("Enter");
    game.click(`gui:race_setup:mode-${mode}`);
    game.click(`gui:tracks_and_gp:gp:${menuData.grandPrix[0].id}`);
    if (mode === "time-trial") game.click("gui:gp_info:ai-spinner:down");
    game.click("gui:gp_info:start");
    if (mode === "time-trial") {
      assert.match(game.texts.get("gp-race-round") ?? "", /^Round 1 /);
      assert.equal(game.models.has("pepper"), true);
      assert.equal(game.models.has("ocean"), false);
    } else {
      assert.ok(game.nodes.has("gui:confirm_dialog:confirm"));
      assert.equal(game.models.has("track"), false);
    }
  }
});
test("PC random Grand Prix draws playable and distinct tracks and starts the displayed schedule", () => {
  const game = load("en-US", "windows");
  for (let i = 0; i < 3; i++) game.press("Enter");
  game.click("gui:tracks_and_gp:rand-gp");
  assert.equal(game.texts.get("mobile-page-title:text"), "Random Grand Prix");
  const tracks = () => (game.texts.get("gp-tracks:text") ?? "").split("\n").map((name) => name.replace(/^\d+\. /, ""));
  const first = tracks();
  assert.equal(new Set(first).size, 4);
  game.click("gui:gp_info:track-spinner:down");
  assert.deepEqual(tracks(), first.slice(0, 3));
  game.click("gui:gp_info:reroll");
  const order = tracks();
  assert.equal(new Set(order).size, 3);
  game.click("gui:gp_info:start");
  const models = new Set([game.models.get("track")]);
  for (let n = 0; n < 2; n++) {
    for (let i = 0; i < 126; i++) game.frame();
    game.press("Escape"); game.click("end-race");
    game.click("gp-continue");
    models.add(game.models.get("track"));
  }
  assert.equal(models.size, 3);
  assert.equal(game.texts.get("gp-race-round"), "Round 3 / 3");
});
test("PC Grand Prix cycles and persists direction modes and limits reverse to eligible tracks", (context) => {
  const game = load("en-US", "macos");
  for (let i = 0; i < 3; i++) game.press("Enter");
  game.click(`gui:tracks_and_gp:gp:${menuData.grandPrix[0].id}`);
  const direction = "gui:gp_info:direction";
  for (const [rule, label] of [["forward", "All forward"], ["reverse", "Reverse available tracks"], ["random", "Random direction"], ["default", "Track defaults"]]) {
    game.click(direction);
    assert.match(game.texts.get(`${direction}:label:text`) ?? "", new RegExp(label));
    assert.equal(parseSettings(game.saved.get("pc-race-settings-v1")!).grandPrixDirection, rule);
  }
  const event = menuData.grandPrix[0], available = courseFor(event.tracks[0])!, missing = { ...available, id: "test-forward-only" };
  const chance = context.mock.method(Math, "random", () => 0.75);
  const mixed = new GrandPrix("Random direction", [available, missing], true, true, event.id, "normal", "random");
  chance.mock.mockImplementation(() => 0.25);
  assert.equal(mixed.reverse, true);
  mixed.roundIndex = 1;
  assert.equal(mixed.reverse, false);
});
test("PC Grand Prix resumes on the next round after reload with the original roster and direction", () => {
  const game = load("en-US", "windows"), event = menuData.grandPrix[0];
  const page = "gui:gp_info", key = cupSaveKey(event.id, 1, "normal");
  const openCup = () => {
    for (let i = 0; i < 3; i++) game.press("Enter");
    game.click(`gui:tracks_and_gp:gp:${event.id}`);
  };
  const endRound = () => {
    for (let i = 0; i < 126; i++) game.frame();
    game.press("Escape"); game.click("end-race");
  };
  openCup();
  game.click(`${page}:direction`); game.click(`${page}:direction`);
  game.click(`${page}:sprint`); game.click(`${page}:start`);
  game.storageWriteFailures.add(key); endRound();
  assert.ok(game.nodes.has("gp-save-retry"));
  assert.equal(game.saved.has(key), false);
  game.storageWriteFailures.delete(key); game.click("gp-save-retry");
  const checkpoint = JSON.parse(game.saved.get(key)!);
  assert.equal(checkpoint.completed, 1);
  assert.equal(checkpoint.skipped, 1);
  assert.equal(checkpoint.standings.length, 4);
  assert.ok(checkpoint.reversePlan.every((reverse: boolean) => reverse));
  game.callbacks.on_script_reloaded(); openCup();
  assert.match(game.texts.get(`${page}:resume-cup:label:text`) ?? "", /Round 2/);
  game.click(`${page}:resume-cup`);
  assert.equal(game.texts.get("gp-race-round"), `Round 2 / ${event.tracks.length}`);
  assert.equal(game.models.get("track"), courseFor(event.tracks[1])!.trackModel);
  assert.equal(game.texts.get("lap"), "1 / 1");
  for (let index = 1; index < event.tracks.length; index++) {
    endRound();
    if (index + 1 < event.tracks.length) game.click("gp-continue");
  }
  assert.equal(game.saved.has(key), false);
  game.click("gp-exit");
  assert.equal(game.nodes.has(`${page}:resume-cup`), false);
});
test("PC custom Grand Prix edits, saves, reloads and runs its per-track settings", () => {
  const game = load("en-US", "macos"), editor = "gui:grand_prix_editor", draft = "gui:edit_gp", track = "gui:edit_track";
  const picker = "gui:general_text_field_dialog";
  game.click("gpeditor"); game.click(`${editor}:new`); game.click(`${picker}:ok`);
  game.click(`${draft}:save`);
  assert.match(game.texts.get("menu-status:text") ?? "", /at least two/);
  game.click(`${draft}:add`); game.click(`${track}:track:lighthouse`); game.click(`${track}:laps:down`);
  game.click(`${track}:reverse`); game.click(`${track}:ok`);
  game.click(`${draft}:add`); game.click(`${track}:track:hacienda`); game.click(`${track}:ok`);
  game.click(`${draft}:draft-row:0`); game.click(`${draft}:edit`); game.click(`${track}:laps:down`); game.click(`${track}:ok`);
  game.storageWriteFailures.add(customCupStorageKey); game.click(`${draft}:save`);
  assert.equal(game.saved.has(customCupStorageKey), false);
  game.storageWriteFailures.delete(customCupStorageKey); game.click(`${draft}:save`);
  const first = parseCustomCups(game.saved.get(customCupStorageKey)!)!.cups[0];
  assert.deepEqual(first.rounds, [{ track: "lighthouse", laps: 2, reverse: true }, { track: "hacienda", laps: 3, reverse: false }]);
  assert.equal(parseSettings(game.saved.get("pc-race-settings-v1")!).trackId, defaultCourse.id);
  game.callbacks.on_script_reloaded();
  for (let i = 0; i < 3; i++) game.press("Enter");
  if (!game.nodes.has(`gui:tracks_and_gp:gp:${first.id}`)) game.click("gui:tracks_and_gp:gps:page-1");
  game.click(`gui:tracks_and_gp:gp:${first.id}`);
  game.click("gui:gp_info:start");
  assert.equal(game.models.get("track"), courseFor("lighthouse")!.trackModel);
  assert.equal(game.texts.get("lap"), "1 / 2");
  for (let i = 0; i < 126; i++) game.frame();
  game.press("Escape"); game.click("end-race");
  const checkpoint = JSON.parse(game.saved.get(cupSaveKey(first.id, 1, "normal"))!);
  assert.equal(checkpoint.revision, first.revision);
  assert.deepEqual(checkpoint.reversePlan, [true, false]);
  game.callbacks.on_script_reloaded();
  game.click("gpeditor"); game.click(`${editor}:group:Local`); game.click(`${editor}:gp:${first.id}`);
  game.click(`${editor}:edit`); game.click(`${draft}:draft-row:1`); game.click(`${draft}:up`); game.click(`${draft}:save`);
  const edited = parseCustomCups(game.saved.get(customCupStorageKey)!)!.cups[0];
  assert.equal(edited.revision, first.revision + 1);
  assert.equal(edited.rounds[0].track, "hacienda");
  game.click(`${editor}:remove`); game.click("gui:confirm_dialog:confirm");
  assert.deepEqual(parseCustomCups(game.saved.get(customCupStorageKey)!)!.cups, []);
  assert.equal(game.saved.has(cupSaveKey(first.id, 1, "normal")), false);
});
test("source hierarchy composes rotation and nonuniform scale without inheriting LOD prototype offsets", () => {
  const document = parseXml(`<?xml version="1.0"?><scene><!-- ignored --><object name="a'b" xyz='1 2 3'/></scene>`);
  assert.equal(document.children[0].attributes.name, "a'b"); assert.throws(() => parseXml("<scene><object></scene>"), /Mismatched/);
  const parent = sourceTransform({ xyz: "10 0 0", hpr: "0 90 0", scale: "2 3 4" });
  const child = sourceTransform({ xyz: "1 0 0" });
  const point = transformPoint(multiply(parent, child), [0, 0, 0]);
  assert.ok(Math.abs(point[0] - 10) < 0.0001 && Math.abs(point[2] + 2) < 0.0001);
  const primitive = { positions: [0, 0, 0, 1, 0, 0, 0, 0, 1], normals: [0, 1, 0, 0, 1, 0, 0, 1, 0], colors: new Array(12).fill(1), uvs: [], indices: [0, 1, 2], material: 0 };
  const baked = bakePrimitive(primitive, parent, 0);
  assert.ok(Math.abs(Math.hypot(...baked.normals.slice(0, 3)) - 1) < 1e-6);
  const instances = JSON.parse(readFileSync(resolve(import.meta.dirname, "../modules/stk-car/game/assets/licenses/scene-instances.json"), "utf8")) as { category: string; matrix: number[] }[];
  assert.equal(trackData.sceneMetadata.libraryInstances, 70); assert.equal(instances.length, 164);
  assert.ok(!instances.some((instance) => instance.category === "track-lod" && instance.matrix[12] === 266.88));
});

test("legacy cups follow the previously selected player and stay finished after reload", () => {
  const game = load("en-US", "windows"), event = menuData.grandPrix[0];
  const key = cupSaveKey(event.id, 1, "normal"), legacy = legacyCupSaveKey(event.id);
  const open = () => {
    for (let i = 0; i < 3; i++) game.press("Enter");
    game.click(`gui:tracks_and_gp:gp:${event.id}`);
  };
  const end = () => {
    for (let i = 0; i < 126; i++) game.frame();
    game.press("Escape"); game.click("end-race");
  };
  open(); game.click("gui:gp_info:start"); end();
  game.saved.set(legacy, game.saved.get(key)!); game.saved.delete(key);
  game.saved.set(profileStorageKey, JSON.stringify({ player: 0, nextId: 2, profiles: [{ id: 1, name: "A" }, { id: 1, name: "B" }] }));
  game.callbacks.on_script_reloaded(); open();
  assert.ok(!game.nodes.has("gui:gp_info:resume-cup"));
  game.saved.set(profileStorageKey, JSON.stringify({ player: 1, profiles: [{ name: "A" }, { name: "B" }] }));
  const select = (player: number) => {
    game.callbacks.on_script_reloaded(); game.click("profile");
    game.click(`gui:user_screen:profile:${player}`); game.press("Escape"); open();
  };
  select(0); assert.ok(!game.nodes.has("gui:gp_info:resume-cup"));
  select(1); game.click("gui:gp_info:resume-cup");
  for (let i = 1; i < event.tracks.length; i++) {
    end();
    if (i + 1 < event.tracks.length) game.click("gp-continue");
  }
  assert.equal(game.saved.get(key), "null");
  game.callbacks.on_script_reloaded(); open();
  assert.ok(!game.nodes.has("gui:gp_info:resume-cup"));
});

test("PC cups can start and resume a solo normal race without leaking across modes or players", () => {
  const game = load("en-US", "windows"), event = menuData.grandPrix[0];
  const open = (mode: string) => {
    game.press("Enter"); game.press("Enter");
    game.click(`gui:race_setup:mode-${mode}`);
    game.click(`gui:tracks_and_gp:gp:${event.id}`);
  };
  const resume = "gui:gp_info:resume-cup";
  open("normal");
  for (let i = 0; i < 3; i++) game.click("gui:gp_info:ai-spinner:down");
  game.click("gui:gp_info:start");
  assert.ok(game.models.has("tux") && !game.models.has("comet"));
  for (let i = 0; i < 126; i++) game.frame();
  game.press("Escape"); game.click("end-race");
  game.callbacks.on_script_reloaded(); open("time-trial");
  assert.ok(!game.nodes.has(resume));
  game.callbacks.on_script_reloaded(); game.click("profile");
  game.click("gui:user_screen:new_user"); game.click("gui:general_text_field_dialog:ok");
  game.press("Escape"); open("normal");
  assert.ok(!game.nodes.has(resume));
  game.callbacks.on_script_reloaded(); game.click("profile"); game.click("gui:user_screen:profile:0");
  game.press("Escape"); open("normal"); game.click(resume);
  assert.equal(game.texts.get("gp-race-round"), "Round 2 / 5");
  assert.ok(game.models.has("tux") && !game.models.has("comet"));
});

test("PC GP standings set the next grid without changing player controls or racer identities", () => {
  const session = new PcSession();
  session.menu.grandPrix = menuData.grandPrix[0].id;
  assert.ok(session.beginGrandPrix());
  session.start();
  const cup = session.grandPrix!, race = session.race;
  race.phase = "finished";
  race.racers.forEach((racer, i) => { racer.finishedAt = 40 - i; });
  cup.scoreRound(race); cup.nextRound(); session.start();
  assert.equal(session.race.player.id, "tux");
  assert.deepEqual(session.race.racers.map(({ progress, lane }) => [progress, lane]),
    race.racers.map(({ progress, lane }) => [progress, lane]).reverse());
});

test("PC nitro respawns in two seconds with or without bonus boxes", () => {
  for (const mode of ["normal", "time-trial"] as const) {
    const session = new PcSession();
    session.settings.mode = mode;
    session.settings.aiCount = 0;
    const race = session.createRace(session.course), { x, y, z } = race.player;
    race.pickups.splice(0, race.pickups.length, { kind: "small-nitro", position: [x, y, z], cooldown: 0 });
    race.phase = "racing";
    race.step(fixedStep, emptyControls());
    assert.equal(race.player.nitro, 1);
    assert.equal(race.pickups[0].cooldown, 2 - fixedStep);
  }
});

test("desktop particle levels distinguish boost trails from drift sparks and clear the previous scene", () => {
  for (const particles of [0, 1, 2]) {
    const game = load("en-US", "windows");
    game.saved.set("pc-race-settings-v1", JSON.stringify({ aiCount: 0, particles }));
    game.callbacks.on_script_reloaded(); game.settle();
    game.press("Enter"); game.press("Enter"); game.click("gui:race_setup:mode-time-trial");
    game.click("gui:tracks_and_gp:track:lighthouse"); game.press("Enter");
    for (let i = 0; i < 190; i++) game.frame();
    game.held.add("ArrowUp");
    for (let i = 0; i < 72; i++) game.frame();
    game.held.add("KeyV"); game.held.add("ArrowRight");
    for (let i = 0; i < 6; i++) game.frame();
    const count = (prefix: string) => [...game.models.keys()].filter(id => id.startsWith(prefix)).length;
    assert.equal(count("fx-sparks-"), particles === 2 ? 6 : 0);
    game.press("Space");
    assert.equal(count("fx-sparks-"), 0);
    assert.equal(count("fx-boost-"), particles > 0 ? 6 : 0);
    if (particles > 0) {
      const previous = game.transforms.get("fx-boost-tux-0");
      game.frame();
      assert.notDeepEqual(game.transforms.get("fx-boost-tux-0"), previous);
    }
    game.held.clear(); game.press("Escape"); game.click("restart-race");
    assert.equal(count("fx-"), 0);
  }
});
