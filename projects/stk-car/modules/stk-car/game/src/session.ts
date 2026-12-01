import { Circuit, Race, clamp } from "./race.js";
import { trackData } from "./track-data.js";
import { MenuState } from "./menu-state.js";
import type { UiLanguage } from "./localization.js";
import { courseFor, defaultCourse, type Course } from "./courses.js";
import { GrandPrix, grandPrixCourses } from "./grand-prix.js";
import { menuData } from "./menu-data.js";
import { wallsForCourse, type SceneWalls } from "./scene-walls.js";
import { defaultBindings, parseBindings, type KeyBindings } from "./keyboard.js";

export type Screen = "main" | "kart" | "setup" | "tracks" | "track-info" | "scene-preview" | "options" | "help" | "notice" | "menu" | "race" | "paused" | "finished" | "downloading" | "scene-loading" | "gp-ready";
export interface Settings { trackId: string; kartId: string; difficulty: number; mode: "normal" | "time-trial"; laps: number; aiCount: number; reverse: boolean; wasd: boolean; steeringAssist: boolean; musicVolume: number; sfxVolume: number; language: UiLanguage; keyboard: KeyBindings; }
export const defaultSettings = (): Settings => ({ trackId: defaultCourse.id, kartId: "tux", difficulty: 1, mode: "normal", laps: defaultCourse.defaultLaps, aiCount: 3, reverse: false, wasd: false, steeringAssist: false, musicVolume: 0.6, sfxVolume: 0.7, language: "system", keyboard: defaultBindings() });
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
    if (typeof data.steeringAssist === "boolean") defaults.steeringAssist = data.steeringAssist;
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
  noticeTitle = "";
  noticeText = "";
  resourceText = "";
  resourceFailed = false;
  resultLapPage = 0;
  grandPrix: GrandPrix | undefined;
  menu = new MenuState();
  menuHistory: { screen: Screen; page: string }[] = [];
  get course() { return this.grandPrix?.course ?? courseFor(this.settings.trackId) ?? defaultCourse; }
  get bestKey(): string { return `pc-${this.course.id}-${this.settings.mode}-${this.settings.laps}-${this.settings.reverse ? "reverse" : "forward"}-${this.settings.difficulty}`; }
  createRace(course: Course, walls?: SceneWalls): Race {
    const gp = this.grandPrix;
    const route = !gp && this.settings.reverse ? [...course.route].reverse() : course.route;
    const laps = gp ? (gp.sprint ? 1 : course.defaultLaps) : this.settings.laps;
    const options = gp ? { ...this.settings, mode: "normal" as const, aiCount: Math.max(1, this.settings.aiCount) } : this.settings;
    return new Race(new Circuit(route), course.pickups, laps, options, walls);
  }
  start(): void {
    this.race = this.createRace(this.course, wallsForCourse(this.course.id, !this.grandPrix && this.settings.reverse));
    this.resultLapPage = 0;
    this.race.start(); this.screen = "race";
  }
  back(): void {
    if (this.menu.dialog) { this.menu.close(); return; }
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
  beginGrandPrix(): boolean {
    const event = menuData.grandPrix.find((entry) => entry.id === this.menu.grandPrix);
    const rounds = event ? grandPrixCourses(event.id) : [];
    if (!event || rounds.length < 2 || this.menu.players !== 1) return false;
    this.grandPrix = new GrandPrix(event.name, rounds, this.menu.grandPrixSprint);
    this.screen = "gp-ready";
    return true;
  }
  leaveGrandPrix(): void {
    this.grandPrix = undefined;
    this.screen = "menu";
    this.menu.show("gp_info");
  }
  chooseNewRace(): void {
    this.grandPrix = undefined;
    this.screen = "main"; this.menu.show("");
    this.openMenu("karts", "kart");
  }
  chooseRaceTrack(): void {
    this.chooseNewRace();
    this.menu.raceMode = this.settings.mode;
    this.menu.trackSection = "races";
    this.openMenu("race_setup", "setup");
    this.openMenu("tracks_and_gp", "tracks");
  }
  openMenu(page: string, screen: Screen = "menu"): void {
    if (this.screen === "main") this.menuHistory = [];
    this.menuHistory.push({ screen: this.screen, page: this.menu.page }); this.menu.close(); this.screen = screen; this.menu.show(page);
  }
  notice(title: string, text: string): void { this.returnScreen = this.screen; this.noticeTitle = title; this.noticeText = text; this.screen = "notice"; }
}
