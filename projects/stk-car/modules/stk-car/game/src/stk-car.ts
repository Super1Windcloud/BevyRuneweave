import { TouchControls, readTouchControls, type Layout } from "./controls.js";
import { DesktopKeyboard, pressedBinding } from "./keyboard.js";
import { mountHud, pollButtons, readLayout, updateHud, updateTouchControls, updatePerformance, updateResourceStatus } from "./hud.js";
import { FrameProfiler, type FrameMetrics } from "./performance.js";
import { angleDelta, engineMaxSpeed, fixedStep, interpolate, type PickupPlacement, type Pose, type Race } from "./race.js";
import { applyDisplay, PcSession, parseSettings, windowSizes } from "./session.js";
import { applyGraphics } from "./graphics-settings.js";
import { trackData } from "./track-data.js";
import { GameAudio } from "./sound.js";
import { advanceWheelSpin, DesktopRaceCamera, kartFrame, raceCamera, supportedPose, wheelTransform } from "./kart-transform.js";
import { kartCenterHeight, kartModelBounds } from "./kart-collision.js";
import { setUiLanguage, tr } from "./localization.js";
import { resources } from "./resources.js";
import { kartBackdropTransform, kartPreviewCamera } from "./kart-layout.js";
import { type Course, type MapScene, courseFor, courseModelPaths, sceneFor } from "./courses.js";
import { kartParticles, Weather, weatherModel } from "./weather.js";
import { powerupModels } from "./powerups.js";

const callbacks = globalThis as unknown as RuneweaveCallbacks;
const mobile = ["android", "ios"].includes(app_platform());
const session = new PcSession(mobile);
const touch = new TouchControls();
let keyboard = new DesktopKeyboard();
const profiler = new FrameProfiler();
const sound = new GameAudio();
let showPerformance = !mobile;
let lastMetrics: FrameMetrics | null = null;
const wheelAngles = new Map<string, number>();
const pickupVisuals = new Map<number, { kind: string; visible: boolean }>();
const propModels = new Map<string, string>();
let accumulator = 0, uiClock = 0;
let viewport = "", mountedScreen = "";
let layout: Layout;
let layoutClock = 0;
let pendingRescue = false, pendingItem: boolean | undefined, lookBack = false;
let worldReady = false;
let previewId = "", previewAngle = 0;
let camera: Pose = { ...session.race.player };
let desktopCamera = new DesktopRaceCamera();
const weatherId = "track-weather";
let weather: Weather | undefined;
type SceneLoad = { kind: "race"; course: Course; paths: string[] } | { kind: "preview"; scene: MapScene; view: NonNullable<MapScene["view"]>; paths: string[] };
let pendingLoad: SceneLoad | undefined;
let scenePreview: { scene: MapScene; view: NonNullable<MapScene["view"]>; angle: number } | undefined;
let preparedTrack: { id: string; models: string[]; weatherParticles: boolean } | undefined;
type SceneWarmup = { models: string[]; elapsed: number; firstReadyFrame: number };
let preparedRace: { key: string; actors: string[]; models: string[]; prewarm: SceneWarmup | undefined } | undefined;
let detailWarmup: SceneWarmup | undefined;
let warmup: (SceneWarmup & { target: "race" | "scene-preview"; keepTrackDetails: boolean }) | undefined;
const loadingPromptDelay = 0.15;
const canWaitForScene = typeof scene_models_state === "function" && typeof scene_render_ready_frame === "function";
let supportsSunShadows = true;
function setEnvironment(lighting: MapScene["environment"], shadows: boolean): boolean {
  if (supportsSunShadows) {
    if (scene_set_environment(JSON.stringify({ ...lighting, shadows }))) return true;
    supportsSunShadows = false;
  }
  return scene_set_environment(JSON.stringify(lighting));
}
function raceResources(course: Course, race = session.createRace(course)): string[] {
  return [...courseModelPaths(course), course.minimap.image, ...race.racers.flatMap((racer) => {
    const kart = trackData.karts.find((kart) => kart.id === racer.kartId)!;
    return [kart.model, ...kart.wheels.map((wheel) => wheel.path)];
  })];
}
function resourceStatus(): void {
  const scene = session.screen === "track-info" ? sceneFor(session.menu.track)
    : session.screen === "menu" && session.menu.page === "story-challenge" ? session.storyChapter?.course : undefined;
  if (session.screen === "track-info" && !scene) return;
  const readyRound = session.screen === "gp-ready";
  const home = session.screen === "main";
  const track = scene ?? (readyRound || home ? session.course : undefined);
  const status = resources.status(track ? courseModelPaths(track) : pendingLoad?.paths);
  session.resourceFailed = !!status.error;
  session.resourceText = status.error === "runtime_update_required" ? tr("Update the game runtime to download resources.", "请更新游戏运行时以下载资源。")
    : status.error ? home ? tr("Track download failed.", "赛道下载失败。") : tr("Download failed. Please retry.", "资源下载失败，请重试。")
    : status.ready ? tr("Resources ready", "资源已就绪")
    : home && !status.total ? tr("Preparing track resources…", "正在准备赛道资源…")
    : `${tr("Downloading resources", "正在下载资源")} ${(status.received / 1048576).toFixed(1)} / ${(status.total / 1048576).toFixed(1)} MiB`;
  const homeState = status.error ? "error" : status.ready ? "" : "loading";
  if (home || session.screen === "downloading" || readyRound || scene)
    updateResourceStatus(session.resourceText, home ? homeState : "");
}
const zeroPose = (): Pose => ({ x: 0, y: 0, z: 0, heading: 0, pitch: 0 });

function spawn(id: string, path: string, pose: Pose, scale = 1): void {
  const resolved = resources.path(path);
  if (!resolved || !scene_spawn(id, pose.x, pose.y, pose.z) || !scene_set_model(id, resolved)) throw new Error(`Cannot create model ${id}`);
  scene_set_transform_3d(id, pose.x, pose.y, pose.z, pose.pitch, -pose.heading, 0, scale);
}
function setPickupTransform(id: string, pickup: PickupPlacement, visible: boolean): void {
  const [x, y, z] = pickup.position, [nx, ny, nz] = pickup.normal ?? [0, 1, 0];
  // Rx * Rz maps the model's up axis onto the sampled floor normal.
  scene_set_transform_3d(id, x, visible ? y : y - 1000, z,
    Math.atan2(nz, ny), 0, Math.asin(Math.max(-1, Math.min(1, -nx))), 1);
}
function pickupModel(kind: string): string {
  return kind === "bubblegum" ? powerupModels.bubblegum : trackData.pickupModels[kind as keyof typeof trackData.pickupModels];
}
function updateItemModel(id: string, model: string): boolean {
  const path = resources.path(model);
  return !!path && scene_set_model(id, path);
}
function refreshUi(): void {
  if (session.screen !== "downloading") pendingLoad = undefined;
  if (warmup?.keepTrackDetails && session.screen === "scene-loading" && warmup.elapsed < loadingPromptDelay) return;
  if (warmup && session.screen !== "scene-loading" ||
      scenePreview && session.screen !== "scene-preview" && session.screen !== "scene-loading") {
    warmup = undefined; scenePreview = undefined; clearScene();
  }
  detailWarmup = undefined;
  layout = readLayout(mobile); layoutClock = 0;
  touch.reset(); accumulator = 0; pendingItem = undefined; pendingRescue = false; lookBack = false;
  if (session.screen === "kart") {
    preparePreview();
    const camera = kartPreviewCamera(layout), [x, y, z, tx, ty, tz, fov] = camera;
    scene_set_camera_3d(x, y, z, tx, ty, tz, fov);
    const [bx, by, bz, rx, ry, rz, scale] = kartBackdropTransform(layout, camera);
    scene_set_transform_3d("preview-background", bx, by, bz, rx, ry, rz, scale);
  }
  if (session.screen === "track-info") {
    const scene = sceneFor(session.menu.track);
    if (scene) resources.ensure(courseModelPaths(scene), 90);
    const course = courseFor(session.menu.track);
    if (course) {
      if (courseModelPaths(course).every((path) => resources.ready(path))) {
        prepareTrack(course);
        if (canWaitForScene) {
          const race = session.createRace(course);
          if (resources.ensure(raceResources(course, race), 90)) {
            detailWarmup = prepareRace(course, race).prewarm;
            if (detailWarmup) followCamera(race, race.player, false);
          }
        }
      }
      if (mobile) {
        const stored = storage_read(session.bestKey);
        const value = stored.state === "ok" ? Number(stored.value) : 0;
        session.best = Number.isFinite(value) && value > 0 ? value : 0;
      }
    }
  }
  const gp = session.grandPrix;
  const storyDetail = session.screen === "menu" && session.menu.page === "story-challenge" && session.storyChapter;
  if (storyDetail) resources.ensure(courseModelPaths(storyDetail.course), 90);
  if (gp && session.screen === "finished" && !gp.finished) resources.ensure(courseModelPaths(gp.rounds[gp.roundIndex + 1]), 70);
  scene_set_3d_enabled(!!detailWarmup || ["kart", "scene-preview", "scene-loading"].includes(session.screen) || worldReady && (["race", "paused", "finished"].includes(session.screen) || ["options", "help"].includes(session.screen) && session.returnScreen === "paused"));
  if (!mobile && worldReady && session.screen === "options" && session.returnScreen === "paused") {
    followCamera(session.race, session.race.player, false);
  }
  storage_write("pc-race-settings-v1", JSON.stringify(session.settings));
  mountHud(session, layout, refreshUi, startRace, viewScene, mobile, (id) => {
    if (!mobile && session.screen === "kart" && id.startsWith("gui:karts:choose-")) {
      const kart = trackData.karts.find((kart) => `gui:karts:choose-${kart.id}` === id);
      if (kart && session.settings.kartId !== kart.id) { session.settings.kartId = kart.id; refreshUi(); }
    }
  }, retryHomeResources);
  if (session.screen === "track-info" || storyDetail || session.screen === "main") resourceStatus();
  viewport = JSON.stringify(layout); mountedScreen = session.screen;
  updatePerformance(lastMetrics, showPerformance && session.screen !== "main");
}
function retryHomeResources(): void {
  resources.ensure(raceResources(session.course), 100, true);
  resources.tick();
  refreshUi();
}
function clearScene(): void {
  scene_clear(); worldReady = false; preparedTrack = undefined; preparedRace = undefined; previewId = ""; weather = undefined;
  propModels.clear();
}
function preparePreview(): void {
  if (previewId === session.settings.kartId) return;
  clearScene(); previewAngle = 0;
  const kart = trackData.karts.find((kart) => kart.id === session.settings.kartId)!;
  setEnvironment({ ambient: [1, 1, 1], brightness: 600, sun: [1, 0.95, 0.9], illuminance: 12000, direction: [1, 3, 2], background: [0.2, 0.17, 0.12], fog: null }, false);
  spawn("preview-background", trackData.menuSkyModel, zeroPose());
  if (!resources.ensure([kart.model, ...kart.wheels.map((wheel) => wheel.path)], 80)) return;
  previewId = session.settings.kartId;
  spawn("preview-body", kart.model, zeroPose());
  for (let i = 0; i < kart.wheels.length; i++) spawn(`preview-wheel-${i}`, kart.wheels[i].path, zeroPose());
}
function renderPreview(dt: number): void {
  if (!previewId) return;
  previewAngle = (previewAngle + dt * 0.55) % (Math.PI * 2);
  const frame = kartFrame({ ...zeroPose(), heading: -previewAngle }, 0, 0);
  scene_set_transform_3d("preview-body", 0, 0, 0, ...frame.rotation, 1);
  const kart = trackData.karts.find((kart) => kart.id === session.settings.kartId)!;
  for (let i = 0; i < kart.wheels.length; i++) {
    const wheel = wheelTransform(frame, kart.wheels[i].position, 0, 0);
    scene_set_transform_3d(`preview-wheel-${i}`, wheel.position.x, wheel.position.y, wheel.position.z, ...wheel.rotation, 1);
  }
}
function prepareTrack(scene: MapScene): string[] {
  const weatherParticles = mobile || (session.settings.particles ?? 2) === 2;
  if (preparedTrack?.id === scene.id && preparedTrack.weatherParticles === weatherParticles && !worldReady) return preparedTrack.models;
  clearScene();
  const models: string[] = [];
  const add = (id: string, path: string) => { spawn(id, path, zeroPose()); models.push(id); };
  add("track", scene.trackModel);
  for (const [index, path] of (scene.trackModelParts ?? []).entries()) add(`track-part-${index}`, path);
  if (scene.skyModel) add("sky", scene.skyModel);
  if (scene.weather) {
    weather = new Weather(scene.weather);
    if (weatherParticles) add(weatherId, weatherModel(scene.weather.kind));
  }
  preparedTrack = { id: scene.id, models, weatherParticles };
  return models;
}
function applyEnvironment(scene: MapScene, flash = 0): void {
  const environment = scene.environment;
  const linear = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  const [r, g, b] = environment.sun.map(linear);
  const luminance = r * 0.2126 + g * 0.7152 + b * 0.0722;
  // STK's RGB light colors are relative. The runtime's PBR camera expects photometric intensities.
  const lighting = environment.illuminance >= 30_000 ? { ...environment,
    brightness: Math.min(environment.brightness, 600),
    illuminance: Math.min(environment.illuminance, 18_000, 10_000 / Math.sqrt(Math.max(luminance, 0.1))),
  } : environment;
  const illuminated = flash > 0 ? { ...lighting, ambient: lighting.ambient.map((channel) => channel + (1 - channel) * 0.35 * flash),
    brightness: lighting.brightness + 420 * flash } : lighting;
  const shadowQuality = mobile || typeof scene_set_shadow_quality !== "function" ? undefined : session.settings.shadowQuality;
  const shadows = shadowQuality === undefined ? environment.illuminance >= 30_000 : shadowQuality > 0;
  if (!setEnvironment(illuminated, shadows)) throw new Error(`Cannot set environment for ${scene.id}`);
}
function prepareRace(course: Course, race: Race): NonNullable<typeof preparedRace> {
  const track = prepareTrack(course);
  const key = JSON.stringify([course.id, session.raceReverse, race.options.mode, race.racers.map((racer) => racer.kartId)]);
  if (preparedRace?.key === key) return preparedRace;
  for (const id of preparedRace?.actors ?? []) scene_despawn(id);
  applyEnvironment(course);
  const actors: string[] = [];
  const add = (id: string, path: string, pose: Pose) => { spawn(id, path, pose); actors.push(id); };
  for (const racer of race.racers) {
    const kart = trackData.karts.find((kart) => kart.id === racer.kartId)!;
    add(racer.id, kart.model, racer);
    for (let i = 0; i < kart.wheels.length; i++) add(`${racer.id}-wheel-${i}`, kart.wheels[i].path, racer);
  }
  for (let i = 0; i < race.pickups.length; i++) {
    const pickup = race.pickups[i], id = `pickup-${i}`, [x, y, z] = pickup.position;
    add(id, pickupModel(pickup.kind), { x, y, z, heading: 0, pitch: 0 });
    setPickupTransform(id, pickup, true);
  }
  const models = [...track, ...actors];
  preparedRace = { key, actors, models, prewarm: { models, elapsed: 0, firstReadyFrame: 0 } };
  return preparedRace;
}
function renderScenePreview(dt: number): void {
  if (!scenePreview) return;
  const { center: [x, y, z], radius } = scenePreview.view;
  scenePreview.angle = (scenePreview.angle + dt * 0.18) % (2 * Math.PI);
  const distance = Math.max(8, Math.min(650, radius * 1.35));
  const eyeX = x + Math.cos(scenePreview.angle) * distance, eyeY = y + distance * 0.75, eyeZ = z + Math.sin(scenePreview.angle) * distance;
  scene_set_camera_3d(eyeX, eyeY, eyeZ, x, y, z, 65);
  renderWeather(scenePreview.scene, eyeX, eyeY, eyeZ, Math.atan2(x - eyeX, eyeZ - z), dt);
}
function loadScene(load: SceneLoad): void {
  pendingLoad = load;
  if (!resources.ensure(load.paths, 100, true)) {
    if (session.screen !== "downloading") session.returnScreen = session.storyChapter ? "menu" : session.screen;
    session.screen = "downloading"; resourceStatus(); refreshUi(); return;
  }
  const origin = session.screen === "downloading" ? session.returnScreen : session.screen;
  if (load.kind === "preview") {
    const models = prepareTrack(load.scene);
    applyEnvironment(load.scene);
    scenePreview = { scene: load.scene, view: load.view, angle: Math.PI / 4 };
    renderScenePreview(0);
    presentScene("scene-preview", models, origin);
    return;
  }
  const { course } = load;
  if (!session.grandPrix && !session.storyChapter) session.settings.trackId = course.id;
  session.start(); accumulator = 0; uiClock = 0; lookBack = false;
  keyboard = new DesktopKeyboard();
  wheelAngles.clear(); pickupVisuals.clear();
  camera = { ...session.race.player };
  desktopCamera = new DesktopRaceCamera();
  const raceScene = prepareRace(course, session.race);
  worldReady = true; render(1, 0);
  presentScene("race", raceScene.models, origin);
}
function presentScene(target: "race" | "scene-preview", models: string[], origin: PcSession["screen"]): void {
  if (canWaitForScene) {
    const keepTrackDetails = !mobile && target === "race" && origin === "track-info" && mountedScreen === "track-info";
    warmup = { target, models, elapsed: 0, firstReadyFrame: 0, keepTrackDetails };
    session.returnScreen = session.storyChapter ? "menu" : session.grandPrix ? "gp-ready" : origin === "paused" || origin === "finished" ? "track-info" : origin;
    session.screen = "scene-loading";
    if (keepTrackDetails) {
      // The opaque details page already covers the scene while the race camera warms up.
      detailWarmup = undefined;
      scene_set_3d_enabled(true);
    }
  } else session.screen = target;
  refreshUi();
}
function sceneWarmupStatus(preparation: SceneWarmup, dt: number): "loading" | "ready" | "failed" {
  preparation.elapsed += dt;
  const status = scene_models_state(preparation.models);
  if (status === "failed" || preparation.elapsed >= 30) return "failed";
  const frame = status === "ready" ? scene_render_ready_frame() : 0;
  if (!frame || !preparation.firstReadyFrame) preparation.firstReadyFrame = frame;
  else if (frame >= preparation.firstReadyFrame + 2) return "ready";
  return "loading";
}
function tickSceneWarmup(dt: number): void {
  if (!warmup) return;
  const status = sceneWarmupStatus(warmup, dt);
  if (status === "failed") {
    session.back();
    session.notice(tr("Could not load the map", "无法加载地图"), session.storyChapter
      ? tr("Return to the chapter and retry.", "返回章节后重试。")
      : tr("Return to the map details and retry.", "返回地图详情后重试。"));
    refreshUi();
  } else if (status === "ready") {
    session.screen = warmup.target;
    warmup = undefined;
    refreshUi();
  }
}
function startRace(): void {
  if (pendingLoad) { loadScene(pendingLoad); return; }
  const course = session.course;
  loadScene({ kind: "race", course, paths: raceResources(course) });
}
function viewScene(): void {
  const scene = sceneFor(session.menu.track);
  if (scene?.view) loadScene({ kind: "preview", scene, view: scene.view, paths: courseModelPaths(scene) });
}
function renderKartParticles(race: Race, poses: readonly Pose[], active: Set<string>): void {
  const level = session.settings.particles ?? 2;
  if (mobile || level === 0) return;
  for (const [index, racer] of race.racers.entries()) {
    if (racer.finishedAt !== null || racer.rescueAnimation) continue;
    const boost = racer.nitroActive || racer.zipperTime > 0 || racer.boost > 0;
    if (!boost && (level < 2 || !racer.driftCharge && !racer.wallImpact)) continue;
    const kind = boost ? "boost" : "sparks", model = kartParticles[kind];
    const pose = poses[index], { max } = kartModelBounds(racer.kartId);
    const cos = Math.cos(pose.heading), sin = Math.sin(pose.heading);
    // Fixed slots per rear wheel keep the scene bounded even during a long boost.
    for (let i = 0; i < 6; i++) {
      const id = `fx-${kind}-${racer.id}-${i}`;
      const t = (race.elapsed * (boost ? 6 : 4) + i / 6) % 1;
      const back = max[2] + 0.12 + t * (boost ? 1.6 : 0.85);
      const side = (i % 2 ? 1 : -1) * max[0] * (boost ? 0.6 : 0.9 + t * 0.6);
      const x = pose.x + side * cos - back * sin, z = pose.z + side * sin + back * cos;
      const y = pose.y + (boost ? 0.23 : 0.09 + t * (1 - t)) - back * Math.sin(pose.pitch);
      const scale = 1 - 0.9 * t;
      active.add(id);
      if (!propModels.has(id)) {
        spawn(id, model, { ...pose, x, y, z }, scale);
        propModels.set(id, model);
      } else scene_set_transform_3d(id, x, y, z, pose.pitch, -pose.heading, 0, scale);
    }
  }
}
function render(alpha: number, dt: number): void {
  if (!worldReady) return;
  const race = session.race;
  const poses = race.racers.map(racer => {
    const kart = trackData.karts.find((kart) => kart.id === racer.kartId)!;
    const pose = supportedPose(interpolate(racer, alpha), kart.wheels, race.sceneWalls);
    const lean = racer.stun > 0 && (!racer.falseStart || race.options.desktopStart)
      ? Math.sin(race.elapsed * 20) * 0.2 : -racer.steering * Math.min(0.09, Math.abs(racer.speed) * 0.003);
    const frame = kartFrame(pose, lean, -kartModelBounds(racer.kartId).min[1]);
    scene_set_transform_3d(racer.id, frame.position.x, frame.position.y, frame.position.z, ...frame.rotation, 1);
    for (let i = 0; i < kart.wheels.length; i++) {
      const wheel = kart.wheels[i], id = `${racer.id}-wheel-${i}`;
      const spin = advanceWheelSpin(wheelAngles.get(id) ?? 0, racer.speed, dt, wheel.radius);
      wheelAngles.set(id, spin);
      const transform = wheelTransform(frame, wheel.position, spin, wheel.front ? -racer.steering * 0.35 : 0);
      scene_set_transform_3d(id, transform.position.x, transform.position.y, transform.position.z, ...transform.rotation, 1);
    }
    return pose;
  });
  const target = poses[0];
  if (mobile) {
    const response = 1 - Math.exp(-Math.min(dt, 0.1) * 9);
    camera.x += (target.x - camera.x) * response; camera.y += (target.y - camera.y) * response; camera.z += (target.z - camera.z) * response;
    const lagX = camera.x - target.x, lagZ = camera.z - target.z, lag = Math.hypot(lagX, lagZ);
    if (lag > 0.75) { camera.x = target.x + lagX * 0.75 / lag; camera.z = target.z + lagZ * 0.75 / lag; }
    camera.heading += angleDelta(target.heading - camera.heading) * response;
    camera.pitch += angleDelta(target.pitch - camera.pitch) * response;
  }
  followCamera(race, mobile ? camera : target, lookBack, dt);
  for (let i = 0; i < race.pickups.length; i++) {
    const pickup = race.pickups[i], visible = pickup.cooldown <= 0;
    const last = pickupVisuals.get(i), id = `pickup-${i}`;
    if (last?.kind === pickup.kind && last.visible === visible) continue;
    if (last?.kind !== pickup.kind && !updateItemModel(id, pickupModel(pickup.kind))) continue;
    setPickupTransform(id, pickup, visible);
    pickupVisuals.set(i, { kind: pickup.kind, visible });
  }
  const active = new Set<string>();
  renderKartParticles(race, poses, active);
  for (const trap of race.traps) {
    const id = `trap-${trap.x.toFixed(3)}-${trap.z.toFixed(3)}`; active.add(id);
    if (!propModels.has(id)) {
      spawn(id, trackData.pickupModels.banana, { ...trap, heading: 0, pitch: 0 });
      propModels.set(id, trackData.pickupModels.banana);
    }
  }
  if (race.powerups) {
    for (const prop of race.powerups.props) {
      const id = `powerup-${prop.id}`;
      const model = prop.kind === "bubblegum" && race.powerups.switched ? pickupModel("big-nitro") : powerupModels[prop.kind];
      const heading = "vx" in prop ? Math.atan2(prop.vx, -prop.vz) : 0;
      const pitch = "spin" in prop ? prop.spin : prop.kind === "plunger" ? -Math.PI / 2 : 0;
      active.add(id);
      if (!propModels.has(id)) {
        spawn(id, model, { ...prop, heading, pitch }); propModels.set(id, model);
      } else if (prop.kind === "bubblegum" && propModels.get(id) !== model && updateItemModel(id, model)) {
        propModels.set(id, model);
      } else if (prop.kind !== "bubblegum") scene_set_transform_3d(id, prop.x, prop.y, prop.z, pitch, -heading, 0, 1);
    }
  }
  if (race.options.desktopItems) for (const [index, racer] of race.racers.entries()) {
    if (racer.finishedAt !== null || racer.rescueAnimation) continue;
    for (const kind of ["shield", "swatter", "anvil", "bomb"] as const) {
      if (racer[`${kind}Time`] <= 0) continue;
      const id = `powerup-${kind}-${racer.id}`, pose = { ...poses[index] };
      pose.y += kind === "shield" ? kartCenterHeight(racer.kartId) : kind === "swatter" ? 0.8 : 1.65;
      if (kind === "swatter") pose.pitch += race.powerups?.swatterAngle(racer) ?? 0;
      active.add(id);
      if (!propModels.has(id)) { spawn(id, powerupModels[kind], pose); propModels.set(id, powerupModels[kind]); }
      else scene_set_transform_3d(id, pose.x, pose.y, pose.z, pose.pitch, -pose.heading, 0, 1);
    }
  }
  for (const id of propModels.keys()) if (!active.has(id)) { scene_despawn(id); propModels.delete(id); }
}
function followCamera(race: Race, pose: Pose, rear: boolean, dt = 0): void {
  const { kartId, speed } = race.player;
  const { preset, profiles } = session.settings.camera;
  const view = mobile ? raceCamera(pose, session.settings.kartId, speed, engineMaxSpeed(session.settings.kartId, session.settings.difficulty), rear)
    : desktopCamera.view(pose, kartId, speed, engineMaxSpeed(kartId, race.options.difficulty), rear, profiles[preset], dt);
  if (!scene_set_camera_3d(...view)) throw new Error("3D follow camera unavailable");
  const [x, y, z] = view;
  renderWeather(session.course, x, y, z, pose.heading + (rear ? Math.PI : 0), dt);
}
function renderWeather(scene: MapScene, x: number, y: number, z: number, heading: number, dt: number): void {
  if (!weather) return;
  const { offset, flash } = weather.update(dt);
  if (preparedTrack?.weatherParticles) scene_set_transform_3d(weatherId, x, y + offset, z, 0, -heading, 0, 1);
  if (flash !== undefined) applyEnvironment(scene, flash);
}
function load(): void {
  sound.reset();
  const stored = storage_read("pc-race-settings-v1");
  session.settings = parseSettings(stored.state === "ok" ? stored.value : "{}"); session.screen = "main";
  delete session.menu.values.resolution;
  session.menu.fullscreenDraft = undefined;
  if (!mobile) {
    if (session.settings.windowSize || session.settings.fullscreen) applyDisplay(session.settings.windowSize ?? windowSizes[0], session.settings.fullscreen ?? false);
    if (typeof scene_set_render_scale === "function") scene_set_render_scale(session.settings.renderScale);
    if (typeof scene_set_shadow_quality === "function" && session.settings.shadowQuality !== undefined) scene_set_shadow_quality(session.settings.shadowQuality);
    if (session.settings.graphics) applyGraphics(session.settings.graphics);
  }
  session.loadProfiles();
  session.loadCustomCups();
  session.storyChapter = undefined; session.storyResult = undefined;
  keyboard = new DesktopKeyboard();
  session.grandPrix = undefined;
  session.menu.track = session.settings.trackId;
  setUiLanguage(session.settings.language); session.menu.close(); session.menuHistory = [];
  clearScene(); scene_set_3d_enabled(false);
  scenePreview = undefined; warmup = undefined;
  accumulator = 0; uiClock = 0; wheelAngles.clear(); pickupVisuals.clear(); refreshUi();
  resources.ensure(raceResources(session.course), 0); resources.tick(); resourceStatus();
  sound.update(session, 0);
}
callbacks.on_script_loaded = load;
callbacks.on_script_reloaded = load;
callbacks.on_suspend = () => { if (session.screen === "race") { session.screen = "paused"; refreshUi(); } };
function updateGame(frameDt: number): void {
  if (!Number.isFinite(frameDt) || frameDt < 0) return;
  const { wasd, keyboard: bindings, steeringAssist, steeringSensitivity } = session.settings;
  if (input_key_just_pressed("F3") && (mobile || session.menu.dialog?.page !== "press_a_key_dialog" && !Object.values(bindings).includes("F3"))) {
    showPerformance = !showPerformance; updatePerformance(lastMetrics, showPerformance && session.screen !== "main");
  }
  const inRace = session.screen === "race" || session.screen === "paused";
  if (mobile ? input_key_just_pressed("Escape") : inRace && pressedBinding(bindings.pause)) {
    if (session.menu.editing) session.menu.editing = ""; else session.back(); refreshUi(); return;
  }
  const previousScreen = session.screen;
  if (previousScreen !== "scene-loading" || mountedScreen === "scene-loading") pollButtons();
  // Honor Back/selection input before a completed download can replace the current menu.
  const resourcesChanged = resources.tick(); resourceStatus();
  if (session.screen === "downloading" && pendingLoad?.paths.every((path) => resources.ready(path))) { loadScene(pendingLoad); return; }
  if (resourcesChanged && session.screen !== "race" && session.screen !== "paused") refreshUi();
  const dt = Math.min(frameDt, 0.1);
  layoutClock += dt;
  if (mobile || layoutClock >= 0.1) {
    layoutClock = 0;
    if (viewport !== JSON.stringify(readLayout(mobile))) refreshUi();
  }
  if (mountedScreen !== session.screen) refreshUi();
  if (detailWarmup && preparedRace && sceneWarmupStatus(detailWarmup, dt) !== "loading") {
    preparedRace.prewarm = undefined;
    detailWarmup = undefined;
    scene_set_3d_enabled(false);
  }
  if (session.screen === "scene-loading") { tickSceneWarmup(dt); return; }
  if (session.screen === "kart") renderPreview(dt);
  if (session.screen === "scene-preview") renderScenePreview(dt);
  if (session.screen !== "race") {
    if (previousScreen === "race") { pendingItem = undefined; pendingRescue = false; }
    if (worldReady && ["paused", "finished"].includes(session.screen)) render(1, 0);
    return;
  }
  if (!mobile && previousScreen !== "race") return;
  const race = session.race, startSignal = race.startSignal, falseStart = race.player.falseStart, phase = race.phase;
  const controls = mobile
    ? readTouchControls(touch, layout, wasd, { race, steeringAssist, steeringSensitivity })
    : keyboard.read(bindings, wasd, input_key_pressed, input_key_just_pressed);
  lookBack = race.phase !== "finishing" && (controls.lookBack ?? false);
  if (mobile) updateTouchControls(touch, layout);
  if (race.phase === "racing") {
    if (controls.useItem) pendingItem ??= lookBack;
    pendingRescue ||= controls.rescue;
  }
  accumulator += dt;
  if (accumulator < fixedStep) race.recordStartInput(controls);
  while (accumulator >= fixedStep) {
    controls.useItem = pendingItem !== undefined; controls.itemRear = pendingItem; controls.rescue = pendingRescue;
    race.step(fixedStep, controls); pendingItem = undefined; pendingRescue = false; accumulator -= fixedStep;
    if (session.race.phase === "finished") {
      session.finishRace(); refreshUi(); break;
    }
  }
  render(accumulator / fixedStep, dt); uiClock += dt;
  if (uiClock >= 0.1 || race.options.desktopStart && (phase !== race.phase || startSignal !== race.startSignal || falseStart !== race.player.falseStart)) {
    uiClock = 0; updateHud(session);
  }
}
callbacks.on_update = (frameDt) => {
  profiler.begin(Date.now());
  try { updateGame(frameDt); }
  finally {
    sound.update(session, Number.isFinite(frameDt) ? Math.max(0, Math.min(frameDt, 0.1)) : 0);
    const metrics = profiler.end(Date.now());
    if (metrics) {
      lastMetrics = metrics; updatePerformance(metrics, showPerformance && session.screen !== "main");
      if (showPerformance) console.log(`[stk-perf] ${JSON.stringify({ screen: session.screen, ...metrics })}`);
    }
  }
};
