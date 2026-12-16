import { menuData } from "./menu-data.js";
import { sourceText, tr } from "./localization.js";
import type { PcSession } from "./session.js";
import { courses, defaultCourse, type Course } from "./courses.js";
import type { ScoreBoard, ScoreMode } from "./scores.js";
import type { PlayerProfile } from "./profiles.js";
import { drawGrandPrixTracks } from "./grand-prix.js";
import { cameraPresets, cameraRanges, isCameraOption, type CameraPreset, type CameraProfile } from "./camera-settings.js";
import { applyGraphicsPreset, customGraphicsLevel, defaultGraphics, graphicsOption, graphicsPresets, type GraphicsSettings } from "./graphics-settings.js";
import { cupTrackCanReverse, type CupRound } from "./custom-cup.js";

export interface MenuDialog { page: string; title: string; purpose?: string; }
export interface MenuChoice { value: string | number; label: string; }
interface MenuRange { min: number; max: number; step?: number; }
export const renderScales = [30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 125, 150, 200];
const settingRanges: Record<string, MenuRange> = {
  music_volume: { min: 0, max: 10 },
  sfx_volume: { min: 0, max: 10 },
  scale_rtts: { min: renderScales[0], max: renderScales.at(-1)! },
  font_size: { min: 50, max: 150, step: 10 },
};
export function cameraPresetLabel(preset: CameraPreset): string {
  const labels = { custom: tr("Custom", "自定义"), standard: tr("Standard", "标准"), drone: tr("Drone chase", "无人机跟随") };
  return labels[preset];
}
export const optionPages = ["options_general", "options_display", "options_video", "options_audio", "options_ui", "user_screen_tab", "options_input", "options_language"];
export const optionTabs = ["tab_general", "tab_display", "tab_video", "tab_audio", "tab_ui", "tab_players", "tab_controls", "tab_language"];
export const modeChoices = [
  ["normal", "Normal Race", "mode_normal"], ["time-trial", "Time Trial", "mode_tt"], ["follow", "Follow the Leader", "mode_ftl"],
  ["battle", "Battle", "mode_weapons"], ["soccer", "Soccer", "mode_soccer"], ["eggs", "Egg Hunt", "mode_easter"], ["ghost", "Ghost Replay", "mode_ghost"], ["lap", "Lap Trial", "mode_laptrial"],
] as const;
export const trackSections = ["races", "scenes", "grand-prix"] as const;
const minimapPlacements = ["bottom-left", "right", "hidden", "center"] as const;

function minimapOptions() {
  return [tr("Bottom-left", "左下角"), tr("Right", "右侧"), tr("Hidden", "隐藏"), tr("Centered", "居中")];
}

export class MenuState {
  page = "";
  dialog: MenuDialog | null = null;
  values: Record<string, string | number | boolean> = {};
  fields: Record<string, string> = {};
  editing = "";
  bindingKey: string | undefined;
  cameraDraft: CameraProfile | undefined;
  fullscreenDraft: boolean | undefined;
  shadowDraft: number | undefined;
  particlesDraft: number | undefined;
  graphicsDraft: GraphicsSettings | undefined;
  status = "";
  track = defaultCourse.id;
  grandPrix = menuData.grandPrix[0]?.id ?? "";
  grandPrixSprint = false;
  randomTracks: Course[] = [];
  raceMode = "normal";
  trackSection: typeof trackSections[number] = "races";
  scoreMode = "normal";
  scoreBoards: ScoreBoard[] = [];
  get activeScoreMode(): ScoreMode {
    return this.scoreMode === "tab_time_trial" ? "time-trial" : this.scoreMode === "tab_grand_prix" ? "grand-prix" : "normal";
  }
  get selectedScoreBoard(): ScoreBoard | undefined {
    return this.scoreBoards.find((board) => board.id === this.dialog?.purpose);
  }
  profiles: PlayerProfile[] = [{ id: 1, name: "Player", story: {} }];
  nextProfileId = 2;
  player = 0;
  get profile(): PlayerProfile { return this.profiles[this.player]; }
  players = 1;
  achievement = 0;
  listPages: Record<string, number> = {};
  draftRounds: CupRound[] = [];
  draftName = "";
  draftCupId: string | undefined;
  draftRound: CupRound | undefined;
  replacingRound = false;
  selectedRow = 0;
  show(page: string): void {
    if (this.page === "options_display" && page !== this.page) {
      this.fullscreenDraft = undefined;
      delete this.values.resolution;
    }
    this.page = page; this.status = ""; this.editing = "";
  }
  popup(page: string, title: string, purpose = ""): void { this.close(); this.dialog = { page, title, purpose }; }
  close(): void { this.dialog = null; this.editing = ""; this.bindingKey = undefined; this.cameraDraft = undefined; this.shadowDraft = undefined; this.graphicsDraft = undefined; this.particlesDraft = undefined; this.status = ""; }
  get activePage(): string { return this.dialog?.page ?? this.page; }
  get selectedTrack() { return menuData.tracks.find((track) => track.id === this.track) ?? menuData.tracks.find((track) => track.id === "lighthouse")!; }
  key(id: string): string { return `${this.activePage}:${id}`; }
  text(id: string, fallback = ""): string { return this.fields[this.key(id)] ?? fallback; }
  setText(id: string, value: string): void { this.fields[this.key(id)] = value.slice(0, 96); }
  checked(id: string, session: PcSession): boolean {
    if (id === "reverse" && this.activePage === "edit_track") return this.draftRound?.reverse ?? false;
    const graphics = graphicsOption(id);
    if (graphics && this.graphicsDraft) return this.graphicsDraft[graphics];
    if (id === "fullscreen") return this.fullscreenDraft ?? session.settings.fullscreen ?? false;
    if (id === "music_enabled") return session.settings.musicVolume > 0;
    if (id === "sfx_enabled") return session.settings.sfxVolume > 0;
    if (id === "option" || id === "reverse") return session.settings.reverse;
    return Boolean(this.values[this.key(id)]);
  }
  toggle(id: string, session: PcSession): void {
    const graphics = graphicsOption(id);
    if (id === "reverse" && this.activePage === "edit_track") {
      if (this.draftRound && cupTrackCanReverse(this.draftRound.track)) this.draftRound.reverse = !this.draftRound.reverse;
    } else if (graphics && this.graphicsDraft) this.graphicsDraft[graphics] = !this.graphicsDraft[graphics];
    else if (id === "music_enabled" || id === "sfx_enabled") {
      const key = id === "music_enabled" ? "musicVolume" : "sfxVolume", last = `last-${key}`;
      if (session.settings[key]) { this.values[last] = session.settings[key]; session.settings[key] = 0; }
      else session.settings[key] = Number(this.values[last]) || 0.6;
    } else if (id === "fullscreen") { this.fullscreenDraft = !this.checked(id, session); this.status = ""; }
    else if (id === "option" || id === "reverse") session.settings.reverse = !session.settings.reverse;
    else this.values[this.key(id)] = !this.checked(id, session);
  }
  choices(id: string): MenuChoice[] {
    const options: Record<string, string[]> = {
      kart_class: ["All", "Light", "Medium", "Heavy"], base_skinchoice: ["Classic", "Cartoon"], variant_skinchoice: ["Default", "Ocean", "Forest", "Ruby"],
      minimap: ["Bottom-left", "Right", "Hidden"], camera_preset: ["Standard", "Close", "Far", "Custom"], splitscreen_method: ["Vertical", "Horizontal"],
      vsync: ["Off", "30", "60", "120", "Unlimited"], benchmarkSelect: ["Lighthouse", "Overworld"], render_driver: ["Automatic", "OpenGL", "Vulkan"],
      filter_date: ["Any time", "Last week", "Last month"], filter_rating: ["0", "1", "2", "3"], filter_installation: ["All", "Installed", "Not installed"], filter_featured: ["All", "Featured"],
      server_type: ["All", "Ranked", "Private", "Public"], "more-options-spinner": ["Normal Race", "Grand Prix"], "target-type-spinner": ["Laps", "Time"], "name-spinner": this.profiles.map(({ name }) => name),
    };
    return (options[id] ?? []).map((value) => ({ value, label: sourceText(value) }));
  }
  number(id: string, session: PcSession): number {
    if (id === "laps" && this.activePage === "edit_track") return this.draftRound?.laps ?? 1;
    if (this.cameraDraft && isCameraOption(id)) return this.cameraDraft[id];
    if (id === "music_volume") return Math.round(session.settings.musicVolume * 10);
    if (id === "sfx_volume") return Math.round(session.settings.sfxVolume * 10);
    if (id === "scale_rtts") return Number(this.values[this.key(id)] ?? session.settings.renderScale);
    if (id === "gfx_level") return session.settings.graphicsLevel ?? Number(this.values[this.key(id)] ?? (session.settings.graphics || session.settings.shadowQuality !== undefined ? customGraphicsLevel : 3));
    if (id === "shadows") return this.shadowDraft ?? session.settings.shadowQuality ?? Number(this.values[this.key(id)] ?? 2);
    if (id === "particles_effects" && this.graphicsDraft) return this.particlesDraft ?? session.settings.particles ?? 2;
    if (id === "target-value-spinner" || id === "laps") return session.settings.laps;
    if (id === "track-spinner" && this.page === "gp_info") return this.randomTracks.length;
    if (id === "ai-spinner") return this.page === "gp_info" ? session.settings.aiCount : Number(this.values[this.key(id)] ?? session.settings.aiCount);
    const defaults: Record<string, number> = {
      scale_rtts: 100, gfx_level: 3, blur_level: 2, max_players: 8, font_size: 100,
      fov: 80, camera_distance: 1, smooth_position: 0.2, smooth_rotation: 0.125,
      backward_camera_distance: 2, backward_camera_angle: 5,
      shadows: 2, particles_effects: 1, image_quality: 2, geometry_detail: 2,
    };
    return Number(this.values[this.key(id)] ?? defaults[id] ?? 0);
  }
  range(id: string, attributes: Record<string, string>): MenuRange {
    if (isCameraOption(id)) return cameraRanges[id];
    if (id === "particles_effects" && this.graphicsDraft) return { min: 0, max: 2 };
    return settingRanges[id] ?? { min: Number(attributes.min_value ?? 0), max: Number(attributes.max_value ?? 10) };
  }
  adjust(id: string, direction: -1 | 1, session: PcSession, { min, max, step = 1 }: MenuRange, mobile: boolean): void {
    if (!mobile && id === "minimap") {
      const index = minimapPlacements.indexOf(session.settings.minimap);
      session.settings.minimap = minimapPlacements[(index + direction + minimapPlacements.length) % minimapPlacements.length];
      return;
    }
    if (!mobile && id === "camera_preset") {
      const camera = session.settings.camera, index = cameraPresets.indexOf(camera.preset);
      camera.preset = cameraPresets[(index + direction + cameraPresets.length) % cameraPresets.length];
      return;
    }
    const choices = this.choices(id);
    if (choices.length) {
      const current = this.values[this.key(id)] ?? choices[0].value, index = choices.findIndex((choice) => choice.value === current);
      this.values[this.key(id)] = choices[(index + direction + choices.length) % choices.length].value; return;
    }
    if (id === "target-value-spinner" || id === "laps") { min = 1; max = 20; }
    if (id === "ai-spinner") min = 0;
    const current = this.number(id, session);
    if (!mobile && id === "gfx_level") {
      if (current === customGraphicsLevel && direction > 0) return;
      const level = Math.max(1, Math.min(graphicsPresets.length, current + direction));
      if (level === current) return;
      const graphics = applyGraphicsPreset(level, session.settings.graphics ?? defaultGraphics);
      if (graphics) {
        session.settings.graphics = graphics;
        session.settings.shadowQuality = graphicsPresets[level - 1].shadows;
        session.settings.particles = graphicsPresets[level - 1].particles;
        session.settings.graphicsLevel = level;
      }
      this.status = graphics ? "" : tr("The runtime could not apply this graphics preset.", "运行时未能应用此画质预设。");
      return;
    }
    const next = id === "scale_rtts"
      ? (direction === 1 ? renderScales.find((value) => value > current) : renderScales.findLast((value) => value < current)) ?? current
      : Number((current + direction * step).toFixed(3));
    const value = Math.max(min, Math.min(max, next));
    if (this.cameraDraft && isCameraOption(id)) this.cameraDraft[id] = value;
    else if (!mobile && id === "particles_effects") this.particlesDraft = value === (session.settings.particles ?? 2) ? undefined : value;
    else if (!mobile && id === "shadows") {
      if (value !== current) this.shadowDraft = value;
    } else if (!mobile && id === "scale_rtts") {
      if (value === current) return;
      const applied = typeof scene_set_render_scale === "function" && scene_set_render_scale(value);
      if (applied) session.settings.renderScale = value;
      this.status = applied ? "" : tr("The runtime could not change the render resolution.", "运行时未能调整渲染分辨率。");
    }
    else if (id === "music_volume") session.settings.musicVolume = value / 10;
    else if (id === "sfx_volume") session.settings.sfxVolume = value / 10;
    else if (id === "laps" && this.activePage === "edit_track") {
      if (this.draftRound) this.draftRound.laps = value;
    } else if (id === "target-value-spinner" || id === "laps") session.settings.laps = value;
    else if (id === "track-spinner" && this.page === "gp_info") this.randomTracks = drawGrandPrixTracks(Math.min(value, courses.length), this.randomTracks);
    else if (id === "ai-spinner" && this.page === "gp_info") {
      session.settings.aiCount = value;
      delete this.values["track_info:ai-spinner"];
    }
    else { this.values[this.key(id)] = value; if (id === "ai-spinner" && value <= 3) session.settings.aiCount = value; }
  }
  display(id: string, session: PcSession, mobile: boolean): string {
    if (!mobile && id === "minimap") return minimapOptions()[minimapPlacements.indexOf(session.settings.minimap)];
    if (!mobile && id === "camera_preset") return cameraPresetLabel(session.settings.camera.preset);
    const choices = this.choices(id);
    if (choices.length) { const value = this.values[this.key(id)] ?? choices[0].value; return choices.find((choice) => choice.value === value)?.label ?? `${value}`; }
    const value = this.number(id, session);
    if (!mobile && id === "gfx_level" && value === customGraphicsLevel) return tr("Custom", "自定义");
    if (!mobile && id === "particles_effects") return [tr("Disabled", "关闭"), tr("Important only", "仅重要效果"), tr("Enabled", "启用")][value];
    return id === "scale_rtts" || id === "font_size" ? `${value}%` : `${value}`;
  }
  preview(): void { this.status = tr("Interface preview. This service or game mode is not connected yet.", "界面预览：此服务或游戏模式暂未接入。"); }
}
