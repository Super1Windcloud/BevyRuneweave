import { Circuit, Race, clamp } from "./race.js";
import { trackData } from "./track-data.js";
import { MenuState, renderScales } from "./menu-state.js";
import type { UiLanguage } from "./localization.js";
import { courseFor, defaultCourse, type Course } from "./courses.js";
import { cupSaveKey, GrandPrix, grandPrixCourses, grandPrixDirections, legacyCupSaveKey, randomGrandPrixId, restoreGrandPrix, type GrandPrixDirection } from "./grand-prix.js";
import { tr } from "./localization.js";
import { menuData } from "./menu-data.js";
import { wallsForCourse, type SceneWalls } from "./scene-walls.js";
import { defaultBindings, parseBindings, type KeyBindings } from "./keyboard.js";
import { defaultCameraSettings, parseCameraSettings, type CameraSettings } from "./camera-settings.js";
import { evaluateStoryRace, parseStoryProgress, storyChapters, storyStorageKey, storyUnlocked, type StoryChapter, type StoryProgress, type StoryResult } from "./story.js";
import { ScoreStore, type ScoreRules } from "./scores.js";
import type { MinimapPlacement } from "./hud-layout.js";
import { parseProfiles, profileStorageKey, type PlayerProfile } from "./profiles.js";
import { customGraphicsLevel, parseGraphics, type GraphicsSettings } from "./graphics-settings.js";
import { customCupStorageKey, maxCustomCups, parseCustomCups, validCupRounds, type CupRound, type CustomCups } from "./custom-cup.js";
import { lapChecks } from "./lap-check-data.js";

export type Screen = "main" | "kart" | "setup" | "tracks" | "track-info" | "scene-preview" | "options" | "help" | "notice" | "menu" | "race" | "paused" | "finished" | "downloading" | "scene-loading" | "gp-ready";
export const windowSizes = ["1280 × 720", "1600 × 900", "1920 × 1080"] as const;
type WindowSize = typeof windowSizes[number];
export interface Settings { trackId: string; kartId: string; difficulty: number; mode: "normal" | "time-trial"; laps: number; aiCount: number; reverse: boolean; wasd: boolean; steeringAssist: boolean; steeringSensitivity: number; musicVolume: number; sfxVolume: number; language: UiLanguage; keyboard: KeyBindings; camera: CameraSettings; minimap: MinimapPlacement; windowSize?: WindowSize; fullscreen?: boolean; renderScale: number; shadowQuality?: number; graphics?: GraphicsSettings; graphicsLevel?: number; particles?: number; grandPrixDirection?: GrandPrixDirection; }

export function applyDisplay(size: WindowSize, fullscreen: boolean): boolean {
  const [width, height] = size.split(" × ").map(Number);
  if (typeof window_set_display === "function") return window_set_display(width, height, fullscreen);
  return !fullscreen && typeof window_set_size === "function" && window_set_size(width, height);
}
export const defaultSettings = (): Settings => ({ trackId: defaultCourse.id, kartId: "tux", difficulty: 1, mode: "normal", laps: defaultCourse.defaultLaps, aiCount: 3, reverse: false, wasd: false, steeringAssist: false, steeringSensitivity: 50, musicVolume: 0.6, sfxVolume: 0.7, language: "system", keyboard: defaultBindings(), camera: defaultCameraSettings(), minimap: "bottom-left", renderScale: 100 });
export function parseSettings(value: string): Settings {
  const defaults = defaultSettings();
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return defaults;
    const data = parsed as Record<string, unknown>;
    if (typeof data.trackId === "string" && courseFor(data.trackId)) { defaults.trackId = data.trackId; defaults.laps = courseFor(data.trackId)!.defaultLaps; }
    for (const key of ["laps", "difficulty", "aiCount"] as const) if (typeof data[key] === "number" && Number.isFinite(data[key])) defaults[key] = clamp(Math.floor(data[key]), key === "laps" ? 1 : 0, key === "laps" ? 20 : 3);
    if (trackData.karts.some((kart) => kart.id === data.kartId)) defaults.kartId = data.kartId as string;
    if (data.mode === "normal" || data.mode === "time-trial") defaults.mode = data.mode;
    if (typeof data.reverse === "boolean") defaults.reverse = data.reverse;
    if (typeof data.wasd === "boolean") defaults.wasd = data.wasd;
    defaults.keyboard = parseBindings(data.keyboard);
    defaults.camera = parseCameraSettings(data.camera);
    if (data.minimap === "bottom-left" || data.minimap === "right" || data.minimap === "hidden" || data.minimap === "center") defaults.minimap = data.minimap;
    const size = windowSizes.find((candidate) => candidate === data.windowSize);
    if (size) defaults.windowSize = size;
    if (typeof data.fullscreen === "boolean") defaults.fullscreen = data.fullscreen;
    if (typeof data.renderScale === "number" && renderScales.includes(data.renderScale)) defaults.renderScale = data.renderScale;
    if (typeof data.shadowQuality === "number" && Number.isInteger(data.shadowQuality) && data.shadowQuality >= 0 && data.shadowQuality <= 4) defaults.shadowQuality = data.shadowQuality;
    const graphics = parseGraphics(data.graphics);
    if (graphics) defaults.graphics = graphics;
    if (typeof data.graphicsLevel === "number" && Number.isInteger(data.graphicsLevel) && data.graphicsLevel >= 1 && data.graphicsLevel <= customGraphicsLevel)
      defaults.graphicsLevel = data.graphicsLevel;
    if (data.particles === 0 || data.particles === 1 || data.particles === 2) defaults.particles = data.particles;
    const direction = grandPrixDirections.find((choice) => choice === data.grandPrixDirection);
    if (direction) defaults.grandPrixDirection = direction;
    if (typeof data.steeringAssist === "boolean") defaults.steeringAssist = data.steeringAssist;
    if (typeof data.steeringSensitivity === "number" && Number.isFinite(data.steeringSensitivity)) defaults.steeringSensitivity = clamp(Math.round(data.steeringSensitivity), 0, 100);
    for (const key of ["musicVolume", "sfxVolume"] as const) if (typeof data[key] === "number" && Number.isFinite(data[key])) defaults[key] = clamp(data[key], 0, 1);
    if (["system", "zh-CN", "en-US"].includes(data.language as string)) defaults.language = data.language as UiLanguage;
  } catch { /* Preserve defaults for invalid or old saved values. */ }
  return defaults;
}
export class PcSession {
  screen: Screen = "main";
  returnScreen: Screen = "main";
  settings = defaultSettings();
  race = new Race(new Circuit(defaultCourse.route), defaultCourse.pickups, defaultCourse.defaultLaps);
  best = 0;
  scoreRank = 0;
  scoreSaveFailed = false;
  noticeTitle = "";
  noticeText = "";
  resourceText = "";
  resourceFailed = false;
  resultLapPage = 0;
  grandPrix: GrandPrix | undefined;
  private cupOwner = 1;
  private rosterUnavailable = false;
  private customLibrary: CustomCups | undefined = { nextId: 1, cups: [] };
  cupSaveFailed = false;
  private mobileStoryProgress: StoryProgress = {};
  storyChapter: StoryChapter | undefined;
  storyResult: StoryResult | undefined;
  storySaveFailed = false;
  menu = new MenuState();
  menuHistory: { screen: Screen; page: string }[] = [];
  constructor(private readonly mobile = false, readonly scores = new ScoreStore()) {}
  get customCups() { return this.customLibrary?.cups ?? []; }
  get cupEntries() {
    return [...menuData.grandPrix, ...this.customCups.map(({ id, name, rounds }) => ({ id, name, tracks: rounds.map(({ track }) => track) }))];
  }
  get customCup() { return this.customCups.find((cup) => cup.id === this.menu.grandPrix); }
  get cupEntry() { return this.cupEntries.find((cup) => cup.id === this.menu.grandPrix); }
  get cupRounds(): Course[] {
    if (!this.mobile && this.menu.grandPrix === randomGrandPrixId) return [...this.menu.randomTracks];
    const custom = this.customCup;
    return custom ? custom.rounds.map(({ track }) => courseFor(track)!) : grandPrixCourses(this.menu.grandPrix);
  }
  loadCustomCups(): void {
    if (this.mobile) return;
    const stored = storage_read(customCupStorageKey);
    this.customLibrary = stored.state === "missing" ? { nextId: 1, cups: [] }
      : stored.state === "ok" ? parseCustomCups(stored.value) : undefined;
  }
  saveCustomCup(id: string | undefined, name: string, rounds: CupRound[]): boolean {
    const library = this.customLibrary;
    if (this.mobile || !library || !name.trim() || name.length > 32 || !validCupRounds(rounds)) return false;
    const previous = library.cups.find((cup) => cup.id === id);
    if (id && !previous || !previous && (library.cups.length >= maxCustomCups || library.nextId >= Number.MAX_SAFE_INTEGER)) return false;
    const changed = !previous || JSON.stringify(previous.rounds) !== JSON.stringify(rounds);
    if (changed && previous?.revision === Number.MAX_SAFE_INTEGER) return false;
    const cup = { id: id ?? `local-${library.nextId}`, name, revision: (previous?.revision ?? 0) + Number(changed),
      rounds: rounds.map((round) => ({ ...round })) };
    const next = { nextId: library.nextId + Number(!previous), cups: previous
      ? library.cups.map((entry) => entry.id === id ? cup : entry) : [...library.cups, cup] };
    if (storage_write(customCupStorageKey, JSON.stringify(next)).state !== "ok") return false;
    this.customLibrary = next;
    this.menu.grandPrix = cup.id;
    return true;
  }
  deleteCustomCup(): boolean {
    const library = this.customLibrary, cup = this.customCup;
    if (this.mobile || !library || !cup) return false;
    const next = { ...library, cups: library.cups.filter(({ id }) => id !== cup.id) };
    if (storage_write(customCupStorageKey, JSON.stringify(next)).state !== "ok") return false;
    this.customLibrary = next;
    if (typeof storage_remove === "function") {
      storage_remove(legacyCupSaveKey(cup.id));
      for (const { id } of this.menu.profiles) {
        storage_remove(cupSaveKey(cup.id, id, "normal"));
        storage_remove(cupSaveKey(cup.id, id, "time-trial"));
      }
    }
    this.menu.grandPrix = menuData.grandPrix[0]?.id ?? "";
    return true;
  }
  get storyProgress(): StoryProgress { return this.mobile ? this.mobileStoryProgress : this.menu.profile.story; }
  loadProfiles(): void {
    this.storySaveFailed = false;
    if (!this.mobile) {
      const saved = storage_read(profileStorageKey);
      const roster = saved.state === "ok" ? parseProfiles(saved.value) : undefined;
      this.rosterUnavailable = saved.state !== "missing" && !roster;
      if (this.rosterUnavailable) { this.storySaveFailed = true; return; }
      if (roster) {
        this.menu.profiles = roster.profiles;
        this.menu.player = roster.player;
        this.menu.nextProfileId = roster.nextId;
        return;
      }
    }
    const legacy = storage_read(storyStorageKey);
    const story = parseStoryProgress(legacy.state === "ok" ? legacy.value : "{}");
    if (this.mobile) this.mobileStoryProgress = story;
    else { this.menu.profiles = [{ id: 1, name: "Player", story }]; this.menu.player = 0; }
  }
  updateProfiles(profiles: PlayerProfile[], player: number): boolean {
    if (this.rosterUnavailable || !profiles[player]) return false;
    const nextId = Math.max(this.menu.nextProfileId, ...profiles.map(({ id }) => id + 1));
    if (!Number.isSafeInteger(nextId)) return false;
    if (!this.mobile && storage_write(profileStorageKey, JSON.stringify({ profiles, player, nextId })).state !== "ok") return false;
    this.menu.nextProfileId = nextId;
    this.menu.profiles = profiles;
    this.menu.player = player;
    if (!this.mobile) this.storySaveFailed = false;
    return true;
  }
  get course() { return this.storyChapter?.course ?? this.grandPrix?.course ?? courseFor(this.settings.trackId) ?? defaultCourse; }
  get raceReverse(): boolean { return this.storyChapter ? !!this.storyChapter.reverse : this.grandPrix?.reverse ?? this.settings.reverse; }
  get bestKey(): string { return `pc-${this.course.id}-${this.settings.mode}-${this.settings.laps}-${this.settings.reverse ? "reverse" : "forward"}-${this.settings.difficulty}`; }
  get trackScoreRules(): ScoreRules {
    const { trackId, mode, laps, difficulty, reverse, aiCount } = this.settings;
    return { id: trackId, mode, laps, difficulty, reverse, aiCount: this.mobile && mode === "time-trial" ? 0 : aiCount };
  }
  openScores(): void {
    this.openMenu("high_score_selection");
    if (!this.mobile) this.refreshScores();
  }
  refreshScores(): void {
    delete this.menu.listPages["gui:high_score_selection:high_scores_list"];
    this.menu.scoreBoards = this.scores.list(this.menu.activeScoreMode);
  }
  prepareScoreRace(rules: ScoreRules): boolean {
    const { difficulty, aiCount } = rules;
    this.grandPrix = undefined; this.storyChapter = undefined; this.storyResult = undefined;
    this.menu.players = 1;
    this.settings.difficulty = difficulty;
    this.settings.aiCount = aiCount;
    this.menu.close();
    if (rules.mode === "grand-prix") {
      this.menu.grandPrix = rules.id;
      this.menu.grandPrixSprint = rules.sprint;
      this.settings.grandPrixDirection = rules.direction ?? "default";
      this.settings.mode = this.menu.raceMode = rules.raceMode ?? "normal";
      return this.beginGrandPrix();
    }
    this.settings.trackId = this.menu.track = rules.id;
    this.settings.mode = this.menu.raceMode = rules.mode;
    this.settings.laps = rules.laps;
    this.settings.reverse = rules.reverse;
    delete this.menu.values["track_info:ai-spinner"];
    return true;
  }
  createRace(course: Course, walls?: SceneWalls): Race {
    const gp = this.grandPrix, desktopStart = !this.mobile;
    const reverse = this.raceReverse;
    const route = reverse ? [...course.route].reverse() : course.route;
    const lapCourse = desktopStart && lapChecks[course.id] ? { data: lapChecks[course.id], reverse } : undefined;
    const chapter = this.storyChapter;
    if (chapter) {
      const { goal, difficulty } = chapter;
      return new Race(new Circuit(route), course.pickups, 1, { kartId: this.settings.kartId, difficulty, mode: goal.mode,
        aiCount: goal.mode === "normal" ? goal.aiCount : 0, desktopStart }, walls, lapCourse);
    }
    const laps = gp?.laps ?? this.settings.laps;
    const options = gp ? { ...this.settings, mode: gp.mode,
      aiCount: this.mobile && gp.mode === "normal" ? Math.max(1, this.settings.aiCount) : this.settings.aiCount,
      grid: desktopStart && gp.roundIndex > 0 ? gp.standings.map(({ id }) => id) : undefined } : this.settings;
    return new Race(new Circuit(route), course.pickups, laps, { ...options, desktopStart, desktopItems: !this.mobile }, walls, lapCourse);
  }
  start(): void {
    this.race = this.createRace(this.course, wallsForCourse(this.course.id, this.raceReverse));
    this.storyResult = undefined;
    this.resultLapPage = 0;
    this.scoreRank = 0;
    this.scoreSaveFailed = false;
    this.race.start(); this.screen = "race";
  }
  get canEndRaceEarly(): boolean {
    return !this.mobile && !this.storyChapter && this.screen === "paused" && this.race.canEndEarly;
  }
  endRaceEarly(): void {
    if (this.canEndRaceEarly && this.race.endEarly()) this.finishRace();
  }
  finishRace(): void {
    if (this.race.phase !== "finished" || (this.screen !== "race" && this.screen !== "paused")) return;
    if (this.storyChapter) this.finishStoryRace();
    else {
      this.grandPrix?.scoreRound(this.race);
      if (this.race.player.finishedAt !== null && !this.race.endedEarly) {
        if (!this.mobile) this.recordDesktopScores(this.race.player.finishedAt);
        else if (!this.grandPrix) this.recordLegacyBest(this.race.player.finishedAt);
      }
      this.saveGrandPrix();
    }
    this.screen = "finished";
  }
  private recordLegacyBest(seconds: number): void {
    const stored = storage_read(this.bestKey), previous = stored.state === "ok" ? Number(stored.value) : 0;
    this.best = Number.isFinite(previous) && previous > 0 ? Math.min(previous, seconds) : seconds;
    if (this.best !== previous) {
      const saved = storage_write(this.bestKey, `${seconds}`);
      if (saved.state === "error") console.log(`Could not save race time: ${saved.error}`);
    }
  }
  private recordDesktopScores(seconds: number): void {
    const { race, grandPrix: gp } = this, { difficulty, mode, kartId } = race.options;
    const aiCount = race.racers.length - 1, player = this.menu.profile.name;
    const result = this.scores.record({ id: this.course.id, mode, laps: race.laps, difficulty, aiCount, reverse: this.raceReverse }, { seconds, kartId, player });
    this.best = result.best;
    this.scoreRank = gp ? 0 : result.rank;
    this.scoreSaveFailed = !result.saved;
    if (gp?.finished && gp.id !== randomGrandPrixId && !gp.custom && gp.skippedRounds === 0) {
      const total = gp.standings.find((standing) => standing.id === race.player.id)!.totalTime;
      const cup = this.scores.record({ id: gp.id, mode: "grand-prix", raceMode: gp.mode, direction: gp.direction, sprint: gp.sprint, difficulty, aiCount }, { seconds: total, kartId, player });
      this.scoreRank = cup.rank;
      this.scoreSaveFailed ||= !cup.saved;
    }
  }
  back(): void {
    if (this.menu.dialog) { this.menu.close(); return; }
    if (this.storyChapter && this.screen === "finished") { this.returnToStory(); return; }
    if (this.screen === "menu" && this.menu.page === "story-challenge") { this.returnToStory(); return; }
    if (this.grandPrix && (this.screen === "finished" || this.screen === "gp-ready")) {
      this.leaveGrandPrix(); return;
    }
    if (this.menuHistory.length && ["menu", "options", "help", "kart", "setup", "tracks", "track-info"].includes(this.screen)) {
      const previous = this.menuHistory.pop()!; this.screen = previous.screen; this.menu.show(previous.page); return;
    }
    const previous: Partial<Record<Screen, Screen>> = { kart: "main", setup: "kart", tracks: "setup", "track-info": "tracks", "scene-preview": "track-info", paused: "race", finished: "track-info", race: "paused" };
    this.screen = ["options", "help", "notice", "downloading", "scene-loading"].includes(this.screen) ? this.returnScreen : previous[this.screen] ?? "main";
  }
  open(screen: "options" | "help"): void { this.returnScreen = this.screen; this.openMenu(screen === "options" ? "options_audio" : "help1", screen); }
  selectStoryChapter(id: string): boolean {
    const chapter = storyChapters.find((entry) => entry.id === id);
    if (!chapter || !storyUnlocked(chapter, this.storyProgress)) return false;
    this.grandPrix = undefined;
    this.storyChapter = chapter;
    this.storyResult = undefined;
    this.menu.close();
    this.menu.show("story-challenge");
    this.screen = "menu";
    return true;
  }
  get nextStoryChapter(): StoryChapter | undefined {
    if (!this.storyChapter || !this.storyResult?.passed) return undefined;
    return storyChapters[storyChapters.indexOf(this.storyChapter) + 1];
  }
  returnToStory(): void {
    this.storyChapter = undefined;
    this.storyResult = undefined;
    this.screen = "menu";
    this.menuHistory = [{ screen: "main", page: "" }];
    this.menu.close();
    this.menu.show("story");
  }
  finishStoryRace(): void {
    const chapter = this.storyChapter;
    if (!chapter) return;
    this.storyResult = evaluateStoryRace(chapter, this.race);
    if (!this.storyResult?.passed) return;
    const previous = this.storyProgress[chapter.id], seconds = this.storyResult.seconds;
    if (previous === undefined || seconds < previous) {
      this.storyProgress[chapter.id] = seconds;
      this.saveStoryProgress();
    } else if (this.storySaveFailed) this.saveStoryProgress();
  }
  saveStoryProgress(): void {
    this.storySaveFailed = this.mobile ? storage_write(storyStorageKey, JSON.stringify(this.storyProgress)).state !== "ok"
      : !this.updateProfiles(this.menu.profiles, this.menu.player);
  }
  beginGrandPrix(): boolean {
    const mode = this.menu.raceMode;
    if (!this.mobile && mode !== "normal" && mode !== "time-trial") return false;
    const id = this.menu.grandPrix;
    const event = this.cupEntry;
    const random = !this.mobile && id === randomGrandPrixId;
    const rounds = this.cupRounds;
    if (rounds.length < 2 || this.menu.players !== 1 || !random && !event) return false;
    const raceMode = !this.mobile && mode === "time-trial" ? "time-trial" : "normal";
    const direction = this.mobile ? "default" : this.settings.grandPrixDirection ?? "default";
    this.cupOwner = this.menu.profile.id;
    this.grandPrix = new GrandPrix(event?.name ?? tr("Random Grand Prix", "随机大奖赛"), rounds, this.menu.grandPrixSprint, !this.mobile, id, raceMode, direction, undefined, this.customCup);
    this.cupSaveFailed = false;
    this.screen = "gp-ready";
    return true;
  }
  saveGrandPrix(): void {
    const cup = this.grandPrix;
    if (this.mobile || !cup?.completedRounds || typeof storage_write !== "function") return;
    if (this.rosterUnavailable) { this.cupSaveFailed = true; return; }
    const key = cupSaveKey(cup.id, this.cupOwner, cup.mode);
    // Keep a completion marker if deleting the new key could expose an old shared save.
    const maskLegacy = cup.finished && this.cupOwner === 1 && typeof storage_read === "function" &&
      storage_read(legacyCupSaveKey(cup.id)).state !== "missing";
    if (cup.finished && !maskLegacy && typeof storage_remove === "function" && storage_remove(key).state !== "error") {
      this.cupSaveFailed = false;
      return;
    }
    const data = cup.finished ? "null" : JSON.stringify(cup.checkpoint(this.race));
    this.cupSaveFailed = storage_write(key, data).state !== "ok";
  }
  savedGrandPrix() {
    if (this.mobile || this.rosterUnavailable || typeof storage_read !== "function") return undefined;
    const id = this.menu.grandPrix, event = this.cupEntry;
    if (id !== randomGrandPrixId && !event) return undefined;
    const mode = this.menu.raceMode, owner = this.menu.profile.id;
    if (this.menu.players !== 1 || (mode !== "normal" && mode !== "time-trial")) return undefined;
    let saved = storage_read(cupSaveKey(id, owner, mode));
    if (saved.state === "missing" && owner === 1) saved = storage_read(legacyCupSaveKey(id));
    if (saved.state !== "ok") return undefined;
    const restored = restoreGrandPrix(id, event?.name ?? tr("Random Grand Prix", "随机大奖赛"), saved.value, this.customCup);
    return restored?.cup.mode === mode ? restored : undefined;
  }
  resumeGrandPrix(): boolean {
    const saved = this.savedGrandPrix();
    if (!saved || this.menu.players !== 1) return false;
    const { cup, aiCount, difficulty, kartId } = saved;
    this.cupOwner = this.menu.profile.id;
    this.grandPrix = cup;
    this.storyChapter = undefined;
    this.storyResult = undefined;
    this.cupSaveFailed = false;
    Object.assign(this.settings, { aiCount, difficulty, kartId, mode: cup.mode, grandPrixDirection: cup.direction });
    this.menu.raceMode = cup.mode;
    this.menu.grandPrixSprint = cup.sprint;
    if (cup.id === randomGrandPrixId) this.menu.randomTracks = [...cup.rounds];
    this.screen = "gp-ready";
    return true;
  }
  leaveGrandPrix(): void {
    this.grandPrix = undefined;
    this.screen = "menu";
    this.menu.show("gp_info");
  }
  chooseNewRace(reselectKart = true): void {
    this.grandPrix = undefined;
    this.storyChapter = undefined;
    this.storyResult = undefined;
    this.screen = "main"; this.menu.show("");
    this.menu.players = 1;
    if (reselectKart) this.openMenu("karts", "kart");
    else this.openMenu("race_setup", "setup");
  }
  chooseRaceTrack(reselectKart = true): void {
    this.chooseNewRace(reselectKart);
    this.menu.raceMode = this.settings.mode;
    this.menu.trackSection = "races";
    if (reselectKart) this.openMenu("race_setup", "setup");
    this.openMenu("tracks_and_gp", "tracks");
  }
  openMenu(page: string, screen: Screen = "menu"): void {
    if (this.screen === "main") this.menuHistory = [];
    this.menuHistory.push({ screen: this.screen, page: this.menu.page }); this.menu.close(); this.screen = screen; this.menu.show(page);
  }
  notice(title: string, text: string): void { this.returnScreen = this.screen; this.noticeTitle = title; this.noticeText = text; this.screen = "notice"; }
}
