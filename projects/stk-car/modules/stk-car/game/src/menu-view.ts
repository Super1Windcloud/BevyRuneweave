import type { Layout } from "./controls.js";
import { guiLayout, guiLength, type GuiBox, type Rect } from "./gui-layout.js";
import { resources } from "./resources.js";
import { menuData } from "./menu-data.js";
import type { GuiNode } from "./menu-data-types.js";
import { menuAction, menuPageFor } from "./menu-actions.js";
import { cameraPresetLabel, modeChoices, optionPages, optionTabs, trackSections } from "./menu-state.js";
import { isChinese, sourceText, tr } from "./localization.js";
import { formatTime } from "./race.js";
import { windowSizes, type PcSession } from "./session.js";
import { trackData } from "./track-data.js";
import { courseFor, courses, sceneFor } from "./courses.js";
import { kartMenuSource, menuGeometry, playerKartRects } from "./kart-layout.js";
import { randomGrandPrixId, type GrandPrixDirection } from "./grand-prix.js";
import { bindingRows } from "./keyboard.js";
import { appTitle, isSourceStoryIcon, isSourceWordmark } from "./branding.js";
import { storyChapters, storyGoal, storyUnlocked } from "./story.js";
import type { ScoreEntry, ScoreRules } from "./scores.js";

export interface MenuButton {
  id: string; action: () => void; base: number[];
  bounds?: Rect;
  adjust?: (direction: -1 | 1) => void;
  face?: { id: string; normal: string; focused: string; selected: boolean; slices?: { id: string; normal: string; focused: string }[] };
  caption?: { id: string; text: string; size: number };
  field?: { inner: string; editing: boolean };
}
export interface MenuHost { register(button: MenuButton): void; modal(): void; focus(id: string): void; resourceStatus(rect: Rect): void; viewScene(): void; }
export const menuWidgetId = (page: string, id: string): string => `gui:${page}:${id}`;
const transparent = [0, 0, 0, 0], ink = [0, 0, 0, 1], blue = [0, 0, 0.7, 1];
const mobileText = [0.96, 0.96, 0.92, 1], mobileSurface = [0.06, 0.09, 0.13, 0.97];
const mobileCard = [0.11, 0.16, 0.22, 0.95], mobileSelection = [0.19, 0.33, 0.40, 0.98];
const mobileDialogSurface = [0.96, 0.96, 0.95, 1], mobileSetting = [0.85, 0.88, 0.91, 1];
// Classic stkskin.xml text_field colors; STK edit boxes use solid fills, not button textures.
export const textFieldColors = { border: [138 / 255, 138 / 255, 138 / 255, 1], focus: [243 / 255, 164 / 255, 80 / 255, 1], background: [200 / 255, 200 / 255, 200 / 255, 1], editing: [236 / 255, 226 / 255, 201 / 255, 1] };
const containerTags = new Set(["stkgui", "div", "box", "bottombar"]);
const gridTags = new Set(["ribbon_grid", "scrollable_ribbon", "scrollable_toolbar", "ribbon", "buttonbar", "tabs", "vertical-tabs"]);

export function sourceImage(name: string): string {
  const path = menuData.images[name]?.path ?? name;
  resources.ensure([path], 10);
  return resources.path(path) || "ui/background.jpg";
}
function skin(name: string): string { return menuData.images[`skins/classic/${name}.png`] ? `skins/classic/${name}.png` : `skins/common/${name}.png`; }
function spawn(id: string, kind: "node" | "button" | "image" | "text", parent: string, style: Record<string, unknown>): void {
  if (!ui_spawn(id, parent, kind) || !ui_set_style(id, JSON.stringify(style))) throw new Error(`Cannot create menu widget ${id}`);
}
function position(rect: Rect): Record<string, unknown> { return { position: "absolute", left: rect.x, top: rect.y, width: Math.max(0, rect.width), height: Math.max(0, rect.height) }; }
function picture(id: string, path: string, rect: Rect, stretch = false, parent = "root"): void {
  if (isSourceStoryIcon(path)) { mountStoryIcon(id, parent, rect); return; }
  const image = menuData.images[path];
  if (!stretch) {
    const aspect = image ? image.width / image.height : trackData.karts.some((kart) => kart.icon === path) ? 1 : undefined;
    if (aspect) {
      const width = Math.min(rect.width, rect.height * aspect), height = width / aspect;
      rect = { x: rect.x + (rect.width - width) / 2, y: rect.y + (rect.height - height) / 2, width, height };
    }
  }
  spawn(id, "image", parent, { ...position(rect), imageMode: "stretch" });
  if (!ui_set_image(id, sourceImage(path))) throw new Error(`Missing menu image ${path}`);
}
function skinPicture(id: string, path: string, rect: Rect, scale: number, parent = "root"): void {
  const image = menuData.images[path];
  if (!image?.borders || !image.slices) { picture(id, path, rect, true, parent); return; }
  spawn(id, "node", parent, position(rect));
  const [left, right, top, bottom] = image.borders;
  const vertical = Math.min(scale, rect.height / image.height);
  const horizontal = Math.min(image.preserveHorizontal ? rect.height / image.height : vertical, rect.width / Math.max(1, left + right));
  const xs = [0, left * horizontal, rect.width - right * horizontal, rect.width], ys = [0, top * vertical, rect.height - bottom * vertical, rect.height];
  image.slices.forEach((slice, index) => {
    if (!slice) return;
    const x = index % 3, y = Math.floor(index / 3);
    picture(`${id}:slice-${index}`, slice, { x: xs[x], y: ys[y], width: xs[x + 1] - xs[x], height: ys[y + 1] - ys[y] }, true, id);
  });
}
function text(id: string, value: string, rect: Rect, size: number, color = ink, align = "center", parent = "root"): void {
  spawn(id, "node", parent, { ...position(rect), flexDirection: "column", alignItems: align === "left" ? "start" : "center", justifyContent: "center" });
  spawn(`${id}:text`, "text", id, { maxWidth: "100%", flexShrink: 1 });
  ui_set_text(`${id}:text`, value, size, color[0], color[1], color[2], color[3]);
  ui_set_font(`${id}:text`, isChinese() ? "fonts/wqy-microhei.ttf" : "fonts/Cantarell-Regular.otf");
}
function mountWordmark(id: string, parent: string, rect: Rect): void {
  const size = Math.min(rect.width * 0.17, rect.height * 0.62);
  text(id, appTitle, rect, size, [1, 0.89, 0.62, 1], "center", parent);
  ui_set_style(id, JSON.stringify({ background: [0.055, 0.075, 0.105, 0.94], borderRadius: size * 0.28 }));
  if (!ui_set_font(`${id}:text`, "fonts/SigmarOne.otf")) throw new Error(`Cannot set wordmark font for ${id}`);
}
export function mountStoryIcon(id: string, parent: string, rect: Rect): void {
  const size = Math.min(rect.width, rect.height);
  const cover = { x: rect.x + (rect.width - size) / 2 + size * 0.11,
    y: rect.y + (rect.height - size) / 2 + size * 0.16, width: size * 0.78, height: size * 0.68 };
  spawn(id, "node", parent, { ...position(cover), background: [0.44, 0.15, 0.09, 1], borderRadius: size * 0.07 });
  for (const [side, x] of [["left", 0.045], ["right", 0.405]] as const) {
    const page = { x: size * x, y: size * 0.045, width: size * 0.33, height: size * 0.55 };
    spawn(`${id}:${side}`, "node", id, { ...position(page), background: [1, 0.90, 0.68, 1], borderRadius: size * 0.04 });
  }
}
interface Item { id: string; text: string; image?: string; selected?: boolean; }

function scoreCourseName(rules: ScoreRules): string {
  const name = rules.mode === "grand-prix" ? menuData.grandPrix.find((event) => event.id === rules.id)?.name : courseFor(rules.id)?.name;
  return sourceText(name ?? rules.id);
}
function scoreDifficulty(difficulty: number): string {
  return tr(["Novice", "Intermediate", "Expert", "SuperTux"][difficulty], ["新手", "中级", "专家", "超级"][difficulty]);
}
function cupDirectionLabel(direction: GrandPrixDirection = "default"): string {
  const labels = { default: tr("Track defaults", "赛程默认"), forward: tr("All forward", "全部正向"),
    reverse: tr("Reverse available tracks", "可反向赛道全部反向"), random: tr("Random direction", "随机方向") };
  return labels[direction];
}
function scoreFormat(rules: ScoreRules): string {
  if (rules.mode === "grand-prix") {
    const laps = rules.sprint ? tr("One lap per race", "每站一圈") : tr("Track laps", "赛道默认圈数");
    const mode = rules.raceMode === "time-trial" ? tr("Time Trial", "计时赛") : tr("Normal Race", "普通赛");
    return `${mode} · ${laps} · ${cupDirectionLabel(rules.direction)}`;
  }
  return tr(`${rules.laps} laps · ${rules.reverse ? "Reverse" : "Forward"}`, `${rules.laps} 圈 · ${rules.reverse ? "反向" : "正向"}`);
}
function scoreRows(entries: ScoreEntry[]): Item[] {
  return entries.map((entry, index) => {
    const kart = trackData.karts.find((kart) => kart.id === entry.kartId)!;
    const name = !entry.player || entry.player === "Player" ? tr("Player", "玩家") : entry.player;
    return { id: `rank:${index + 1}`, text: `${index + 1}.  ${name} · ${kart.name} · ${formatTime(entry.seconds)}`, image: kart.icon };
  });
}

export function mountSourceMenu(session: PcSession, layout: Layout, host: MenuHost, changed: () => void, start: () => void): boolean {
  if (!["kart", "setup", "tracks", "track-info", "menu", "options", "help"].includes(session.screen) && !(session.screen === "main" && session.menu.dialog)) return false;
  const m = session.menu, page = menuPageFor(session);
  m.page = page;
  const mobile = !!layout.mobile;
  const playableTrack = page === "track_info" && !!courseFor(m.track);
  const viewableScene = page === "track_info" && !!sceneFor(m.track)?.view;
  const previewNote = tr("Preview only. This track has no race available.", "仅供预览，当前赛道暂未开放比赛。");
  const viewSceneLabel = tr("View 3D Scene", "查看 3D 场景");
  const singleRaceLabel = tr("Choose a Single Race Track", "选择单场比赛赛道");
  const { rect: safeRect, scale } = menuGeometry(layout);
  const counts = new Map<string, number>();
  const uid = (key: string) => { const count = counts.get(key) ?? 0; counts.set(key, count + 1); return count ? `${key}:${count}` : key; };
  const action = (id: string) => () => { m.editing = ""; menuAction(session, id, changed, start, mobile); };

  function button(id: string, rect: Rect, label: string, click: () => void, options: { image?: string; normal?: string; focused?: string; selected?: boolean; horizontal?: boolean; background?: number[]; textColor?: number[]; adjust?: MenuButton["adjust"] } = {}): void {
    spawn(id, "button", "root", { ...position(rect), background: transparent });
    const raceStart = id === menuWidgetId("track_info", "start") || id === menuWidgetId("gp_info", "start");
    const background = raceStart ? [0.43, 0.24, 0.04, 1] : options.background;
    const normal = raceStart ? "" : options.normal ?? skin("glassbutton");
    const focused = options.focused ?? skin("glassbutton_focused");
    if (normal) skinPicture(`${id}:face`, normal, { x: 0, y: 0, width: rect.width, height: rect.height }, scale, id);
    const captionHeight = label ? options.background && options.image ? Math.min(rect.height * 0.44, Math.max(32, 42 * scale))
      : Math.min(rect.height * (options.image && !options.horizontal ? 0.31 : 1), 42 * scale) : 0;
    if (options.image) {
      const imageRect = options.horizontal ? { x: 6 * scale, y: 3 * scale, width: Math.min(rect.height - 6 * scale, rect.width * 0.28), height: rect.height - 6 * scale }
        : { x: 4 * scale, y: 2 * scale, width: rect.width - 8 * scale, height: rect.height - captionHeight - 4 * scale };
      picture(`${id}:icon`, options.image, imageRect, false, id);
    }
    if (label) text(`${id}:label`, label, options.horizontal && options.image ? { x: rect.width * 0.25, y: 0, width: rect.width * 0.74, height: rect.height }
      : { x: 4 * scale, y: options.image ? rect.height - captionHeight : (rect.height - captionHeight) / 2, width: rect.width - 8 * scale, height: captionHeight }, Math.max(13, 18 * scale), raceStart ? mobileText : options.textColor ?? ink, "center", id);
    const base = background ?? (options.selected && !normal ? [0, 0.65, 0.7, 0.32] : transparent);
    if (!normal && (background || options.selected)) ui_set_style(id, JSON.stringify({ background: base, ...(background ? { borderRadius: 6 } : {}) }));
    const slices = menuData.images[normal]?.slices?.flatMap((path, index) => path ? [{ id: `${id}:face:slice-${index}`, normal: path, focused: menuData.images[focused]?.slices?.[index] || path }] : []);
    host.register({ id, action: click, base, bounds: rect, adjust: options.adjust, face: normal ? { id: `${id}:face`, normal: sourceImage(normal), focused: sourceImage(focused), selected: !!options.selected, slices } : undefined,
      caption: label ? { id: `${id}:label:text`, text: label, size: Math.max(13, 18 * scale) } : undefined });
  }
  function items(id: string, currentPage: string): Item[] {
    if (id === "karts") return trackData.karts.map((kart) => ({ id: `choose-${kart.id}`, text: kart.name, image: kart.icon, selected: session.settings.kartId === kart.id }));
    if (id === "gamemode") return modeChoices.map(([mode, name, icon]) => ({ id: `mode-${mode}`, text: sourceText(name), image: `gui/icons/${icon}.png`, selected: m.raceMode === mode }));
    if (id === "kartgroups") return ["All", "Standard", "Favorites"].map((name) => ({ id: `group:${name}`, text: sourceText(name) }));
    if (id === "trackgroups" || id === "gpgroups") {
      const groups = !mobile && id === "gpgroups" && session.customCups.length ? ["All", "Standard", "Favorites", "Local"] : ["All", "Standard", "Favorites"];
      return groups.map((name) => ({ id: `group:${name}`, text: name === "Local" ? tr("Local", "本地") : sourceText(name) }));
    }
    if (id === "gps" || id === "gplist") {
      const group = m.values[`${currentPage}:group`];
      const entries = group === "Standard" ? menuData.grandPrix : session.cupEntries;
      return entries.filter(({ id }) => group !== "Local" || id.startsWith("local-")).map((gp) => ({ id: `gp:${gp.id}`,
        text: gp.id.startsWith("local-") ? gp.name : sourceText(gp.name), image: menuData.tracks.find((track) => track.id === gp.tracks[0])?.image, selected: gp.id === m.grandPrix }));
    }
    if (id === "tracks" && currentPage !== "edit_gp") {
      const gp = currentPage === "grand_prix_editor" || currentPage === "gp_info" ? session.cupEntry : undefined;
      const query = m.fields[`${currentPage}:search`]?.toLocaleLowerCase() ?? "";
      const priority = (id: string) => { const index = courses.findIndex((course) => course.id === id); return index < 0 ? courses.length : index; };
      if (currentPage === "edit_track") return courses.filter((course) => !query || `${course.name} ${sourceText(course.name)}`.toLocaleLowerCase().includes(query))
        .map((course) => ({ id: `track:${course.id}`, text: sourceText(course.name), image: menuData.tracks.find((track) => track.id === course.id)?.image,
          selected: course.id === m.draftRound?.track }));
      return menuData.tracks.filter((track) => (currentPage === "tracks_and_gp" ? sceneFor(track.id) : !track.internal && track.id !== "overworld") && (gp ? gp.tracks.includes(track.id) : true) && (!query || `${track.name} ${sourceText(track.name)}`.toLocaleLowerCase().includes(query))).sort((a, b) => priority(a.id) - priority(b.id)).map((track) => ({ id: `track:${track.id}`, text: sourceText(track.name) + (!mobile && currentPage === "tracks_and_gp" && !courseFor(track.id) ? tr(" · 3D Scene", " · 3D 场景") : ""), image: track.image, selected: track.id === m.track }));
    }
    if (id === "players") return m.profiles.map(({ name }, index) => ({ id: `profile:${index}`, text: name === "Player" ? tr("Player", "玩家") : name, image: trackData.karts[index % trackData.karts.length].icon, selected: m.player === index }));
    if (id === "resolutions") return windowSizes.map((label) => ({ id: `resolution:${label}`, text: label, selected: label === (m.values.resolution ?? session.settings.windowSize ?? windowSizes[0]) }));
    return [];
  }
  function rows(id: string, currentPage: string): Item[] {
    if (id === "language") return [{ id: "language:system", text: tr("System Language (default)", "系统语言（默认）"), selected: session.settings.language === "system" }, { id: "language:en-US", text: "English", selected: session.settings.language === "en-US" }, { id: "language:zh-CN", text: "简体中文", selected: session.settings.language === "zh-CN" }];
    if (id === "devices") return [...(mobile ? [{ id: "device:touch", text: tr("Touchscreen · Driving controls", "触摸屏 · 驾驶控制"), image: "gui/icons/options_input.png" }] : []), { id: "device:keyboard", text: tr("Keyboard 0", "键盘 0"), image: "gui/icons/options_input.png" }];
    if (id === "actions") return bindingRows(session.settings.keyboard, mobile);
    if (id === "achievements_list") return menuData.achievements.map((item, index) => ({ id: `achievement:${index}`, text: `${sourceText(item.name)}                           0%` }));
    if (id === "tracks" && currentPage === "edit_gp") return m.draftRounds.map(({ track, laps, reverse }, index) => ({ id: `draft-row:${index}`,
      text: `${index + 1}. ${sourceText(courseFor(track)?.name ?? track)} · ${tr(`${laps} laps`, `${laps} 圈`)}${reverse ? tr(" · Reverse", " · 反向") : ""}`, selected: m.selectedRow === index }));
    if (!mobile && id === "high_scores_list") return m.scoreBoards.map(({ id, entries, rules }) => ({
      id: `score:${id}`, text: [scoreCourseName(rules), scoreDifficulty(rules.difficulty), tr(`${rules.aiCount + 1} karts`, `${rules.aiCount + 1} 辆车`),
        scoreFormat(rules), formatTime(entries[0].seconds)].join(" · "),
    }));
    if (!mobile && id === "high_score_list") return scoreRows(m.selectedScoreBoard?.entries ?? []);
    if (!mobile && id === "highscore_entries") {
      if (!playableTrack || !["normal", "time-trial"].includes(m.raceMode)) return [];
      const entries = m.number("ai-spinner", session) > 3 ? [] : scoreRows(session.scores.entries(session.trackScoreRules));
      const legacy = storage_read(session.bestKey), seconds = legacy.state === "ok" ? Number(legacy.value) : 0;
      if (Number.isFinite(seconds) && seconds > 0) entries.push({ id: "legacy-score", text: tr(`Legacy best · ${formatTime(seconds)}`, `旧版最佳 · ${formatTime(seconds)}`) });
      return entries;
    }
    if (["high_scores_list", "highscore_entries", "high_score_list"].includes(id)) {
      const stored = storage_read(session.bestKey), best = stored.state === "ok" ? Number(stored.value) : 0;
      return Number.isFinite(best) && best > 0 ? [{ id: `score:${session.course.id}`, text: `${sourceText(session.course.name)}     ${sourceText(session.settings.mode === "normal" ? "Normal Race" : "Time Trial")}     ${formatTime(best)}` }] : [];
    }
    if (id === "player-list" || id === "players-list") return [{ id: "local-player", text: tr("Local interface preview — not connected", "本地界面预览——尚未连接") }];
    return [];
  }
  function labelValue(id: string, fallback: string, currentPage: string): string {
    if (!mobile && currentPage === "custom_video_settings") {
      if (fallback === "Advanced pipeline (lights, etc.)") return tr("Directional lighting", "方向光照");
      if (fallback === "Anti-aliasing") return tr("Anti-aliasing (FXAA)", "抗锯齿（FXAA）");
    }
    if (m.cameraDraft && id === "camera_name") return cameraPresetLabel(session.settings.camera.preset);
    if (mobile && currentPage === "options_input" && id === "help1") return tr("Tap a device to view its controls.", "点击设备查看操作方式。");
    if (mobile && currentPage === "options_input" && id === "help2") return tr("Hold either arrow to steer. Use another finger for the action buttons.", "按住左右方向键转向，另一根手指可同时操作技能按钮。");
    if (m.dialog && id === "title") return m.dialog.title;
    const score = currentPage === "high_score_info_dialog" ? m.selectedScoreBoard?.rules : undefined;
    if (score) {
      const labels: Record<string, string> = {
        name: scoreCourseName(score),
        "track-name": score.mode === "grand-prix" ? tr("Grand Prix", "大奖赛") : score.mode === "time-trial" ? tr("Time Trial", "计时赛") : tr("Normal Race", "普通赛"),
        difficulty: tr(`Difficulty · ${scoreDifficulty(score.difficulty)}`, `难度 · ${scoreDifficulty(score.difficulty)}`),
        "num-karts": tr(`Karts · ${score.aiCount + 1}`, `赛车数 · ${score.aiCount + 1}`),
        "num-laps": scoreFormat(score),
        reverse: "",
      };
      return labels[id] ?? sourceText(fallback);
    }
    if (id === "selected_track" && currentPage === "edit_track") return sourceText(courseFor(m.draftRound?.track ?? "")?.name ?? "");
    if (id === "name" && currentPage === "track_info" || id === "selected_track") return sourceText(m.selectedTrack.name);
    if (id === "author") return m.selectedTrack.designer;
    if (id === "title" && currentPage === "options_device") return tr("Keyboard 0", "键盘 0");
    if (id === "title" && ["profile_friends", "profile_settings", "profile_achievements"].includes(currentPage)) return `${sourceText(currentPage === "profile_friends" ? "Friends" : currentPage === "profile_settings" ? "Account Settings" : "Achievements")} — ${m.profile.name}`;
    if (id === "highscores") return sourceText("High Scores");
    if (id === "target-type-text") return sourceText("Race target");
    if (id === "option-text") return sourceText("Reverse");
    if (id === "gpname") return session.customCup?.name ?? sourceText(session.cupEntry?.name ?? "Grand Prix");
    if (id === "title" && currentPage === "edit_gp" && m.draftName) return m.draftName;
    const achievement = menuData.achievements[m.achievement];
    if (currentPage === "achievement_progress_dialog") {
      if (id === "description" || id === "main-goal-description") return sourceText(achievement?.description ?? "");
      if (id === "main-goal-progress") return tr("Not tracked in this preview", "此预览尚未记录进度");
    }
    if (id === "message" || id === "info") return m.status;
    if (id === "terms") return tr("Account registration is not connected. No account or password will be sent from this interface preview.", "账号注册尚未接入，此界面预览不会发送账号或密码。");
    return sourceText(fallback);
  }
  function drawPage(currentPage: string, rect: Rect): void {
    const source = menuData.pages[currentPage];
    if (!source) return;
    const draw = (box: GuiBox) => {
      const { node, path } = box, a = node.attributes, logical = a.id ?? `node-${path}`, r = box.rect;
      if (r.width < 1 || r.height < 1 || node.tag === "spacer" || logical.startsWith("test_")) return;
      if (mobile && currentPage === "credits" && logical === "stk-website") return;
      if (m.cameraDraft && node.children.some((child) => child.attributes.id === "use_soccer_camera")) return;
      const id = uid(menuWidgetId(currentPage, logical));
      if (currentPage === "track_info") {
        if (!playableTrack && logical === "race-options-box") return;
        if (!playableTrack && logical === "buttons") {
          if (viewableScene) button(menuWidgetId(currentPage, "view-scene"), r, viewSceneLabel, host.viewScene);
          return;
        }
        if (logical === "max-arena-players") {
          if (playableTrack || viewableScene) host.resourceStatus(r);
          else text(id, previewNote, r, Math.max(12, 15 * scale));
          return;
        }
      }
      if (containerTags.has(node.tag)) {
        if (node.tag === "box") skinPicture(`${id}:box`, skin("glass_section"), r, scale);
        if (logical === "animated_area") { drawCredits(id, r); return; }
        box.children.forEach(draw); return;
      }
      if (gridTags.has(node.tag)) {
        let list = items(logical, currentPage);
        if (!list.length && node.children.length) list = node.children.map((child, index) => ({ id: child.attributes.id ?? `item-${index}`, text: sourceText(child.attributes.text ?? ""), image: child.attributes.icon, selected: selected(child.attributes.id ?? "", currentPage) }));
        if (currentPage === "race_setup" && logical === "difficulty") list = list.map((item, index) => ({ ...item, selected: session.settings.difficulty === index }));
        drawItems(id, logical, list, node, r, currentPage); return;
      }
      if (node.tag === "list") { drawList(id, logical, rows(logical, currentPage), r, currentPage); return; }
      if (node.tag === "placeholder") {
        const kart = trackData.karts.find((kart) => kart.id === session.settings.kartId)!;
        const areas = playerKartRects(r, scale);
        const player = m.profile.name === "Player" ? tr("Player", "玩家") : m.profile.name;
        button(`${id}:player`, areas.player, player, action("user-id"), { normal: skin("glassspinner"), focused: skin("glassspinner_focus") });
        text(`${id}:name`, kart.name, areas.name, 22 * scale, blue); return;
      }
      if (node.tag === "checkbox") {
        const checked = m.checked(logical, session), side = Math.min(r.height, r.width, 30 * scale), square = { x: r.x, y: r.y + (r.height - side) / 2, width: side, height: side };
        button(id, square, "", () => { m.editing = ""; m.toggle(logical, session); changed(); }, { normal: skin(checked ? "glasscheckbox_checked" : "glasscheckbox"), focused: skin(checked ? "glasscheckbox_checked_focus" : "glasscheckbox_focus") }); return;
      }
      if (node.tag === "gauge" || node.tag === "spinner") { drawSpinner(id, logical, node, r); return; }
      if (node.tag === "progressbar" || node.tag === "ratingbar") {
        picture(id, skin("glassspinner"), r, true); text(`${id}:value`, node.tag === "ratingbar" ? "☆☆☆☆☆" : "0%", r, 17 * scale); return;
      }
      if (node.tag === "textbox") {
        const value = m.text(logical), display = logical.includes("password") ? "●".repeat(value.length) : value;
        const border = Math.min(3 * scale, r.width / 2, r.height / 2), inner = `${id}:inner`;
        spawn(id, "button", "root", { ...position(r), background: textFieldColors.border });
        spawn(inner, "node", id, { ...position({ x: border, y: border, width: r.width - border * 2, height: r.height - border * 2 }), background: textFieldColors.background });
        text(`${id}:value`, `${display}${m.editing === logical ? "|" : ""}`, { x: border + 3 * scale, y: border, width: r.width - border * 2 - 6 * scale, height: r.height - border * 2 }, 18 * scale, ink, "left", id);
        host.register({ id, action: () => { m.editing = logical; changed(); }, base: textFieldColors.border, bounds: r, field: { inner, editing: m.editing === logical } }); return;
      }
      if (node.tag === "icon" || node.tag === "icon-button") {
        let icon: string | undefined = a.icon;
        if (currentPage === "high_score_info_dialog" && logical === "track_screenshot" && m.selectedScoreBoard) {
          const rules = m.selectedScoreBoard.rules;
          const trackId = rules.mode === "grand-prix" ? menuData.grandPrix.find((event) => event.id === rules.id)?.tracks[0] : rules.id;
          const preview = menuData.tracks.find((track) => track.id === trackId)?.image;
          if (preview) picture(id, preview, r);
          return;
        }
        if (!icon && ["screenshot", "track_screenshot"].includes(logical)) icon = currentPage === "edit_track"
          ? menuData.tracks.find(({ id }) => id === m.draftRound?.track)?.image : m.selectedTrack.image;
        if (node.tag === "icon" && icon) {
          if (isSourceWordmark(icon)) {
            const width = Math.min(r.width, r.height * 3.6);
            mountWordmark(id, "root", { ...r, x: r.x + (r.width - width) / 2, width });
          } else picture(id, icon, r);
        }
        if (node.tag === "icon-button") button(id, r, sourceText(a.text ?? ""), action(logical), { image: icon, normal: "", focused: "" });
        return;
      }
      if (node.tag === "button") { button(id, r, logical === "user-id" ? m.profile.name : sourceText(a.text ?? ""), action(logical)); return; }
      if (node.tag === "bubble") picture(`${id}:bubble`, skin("textbubble"), r, true);
      const header = ["header", "small-header", "tiny-header"].includes(node.tag);
      const size = (node.tag === "header" ? 32 : node.tag === "small-header" ? 24 : node.tag === "bubble" ? 15.5 : 18) * scale;
      text(id, labelValue(logical, a.text ?? "", currentPage), r, Math.max(12, size), header ? blue : ink, a.text_align ?? (node.tag === "bubble" ? "left" : "center"));
    };
    const filtered = (node: GuiNode): GuiNode => {
      const attributes = mobile && currentPage === "high_score_selection" && node.attributes.id === "race_mode"
        ? { ...node.attributes, height: `${44 / scale + 10}` }
        : node.attributes;
      const children = node.children.filter((child) => {
        if (mobile && currentPage === "options_display" && ["fullscreen", "fullscreenText"].includes(child.attributes.id)) return false;
        if (currentPage === "track_info" && child.attributes.id === "ai-blue-div" && m.raceMode !== "soccer") return false;
        return mobile || currentPage !== "high_score_selection" || !["tab_egg_hunt", "tab_lap_trial"].includes(child.attributes.id);
      });
      return { ...node, attributes, children: children.map(filtered) };
    };
    draw(guiLayout(filtered(currentPage === "karts" && !mobile ? kartMenuSource() : source), rect, scale));
  }
  function selected(id: string, currentPage: string): boolean {
    const index = optionTabs.indexOf(id);
    if (index >= 0) return optionPages[index] === currentPage;
    if (/page[1-7]/.test(id)) return currentPage === `help${id.slice(4)}`;
    if (currentPage === "addons_screen") return id === (m.values["addon-category"] ?? "tab_kart");
    if (currentPage === "high_score_selection") return id === (m.scoreMode === "normal" ? "tab_normal_race" : m.scoreMode);
    return false;
  }
  function drawSpinner(id: string, logical: string, node: GuiNode, r: Rect): void {
    const range = m.range(logical, node.attributes);
    const adjust = (direction: -1 | 1) => { m.editing = ""; m.adjust(logical, direction, session, range, mobile); changed(); };
    if (node.tag === "gauge" && !m.choices(logical).length) {
      const height = Math.min(r.height, mobile ? 44 : 36 * scale);
      const y = r.y + (r.height - height) / 2;
      const arrow = Math.min(mobile ? 44 : height, r.width * 0.23);
      const gap = Math.min(6 * scale, r.width * 0.04);
      const x = r.x + arrow + gap;
      const width = r.width - 2 * (arrow + gap);
      const inline = height < 24 * scale;
      const inlineWidth = inline ? Math.min(width * 0.46, 62 * scale) : 0;
      const trackHeight = Math.min(8 * scale, height * 0.23);
      const track = { x, y: y + (inline ? (height - trackHeight) / 2 : height - trackHeight),
        width: inline ? width - inlineWidth - gap : width, height: trackHeight };
      const valueRect = inline ? { x: x + width - inlineWidth, y, width: inlineWidth, height }
        : { x, y, width, height: height - trackHeight - Math.min(2 * scale, height * 0.06) };
      const label = m.display(logical, session, mobile);
      const labelSize = Math.min(17 * scale, valueRect.height * 0.8, valueRect.width / (label.length * 0.65));
      const fraction = range.max > range.min ? (m.number(logical, session) - range.min) / (range.max - range.min) : 0;
      const filled = track.width * Math.max(0, Math.min(1, fraction));

      spawn(`${id}:track`, "node", "root", { ...position(track), background: [0.24, 0.28, 0.34, 1], borderRadius: trackHeight / 2 });
      if (filled > 0) spawn(`${id}:fill`, "node", "root", { ...position({ ...track, width: filled }),
        background: [1, 0.68, 0.26, 1], borderRadius: Math.min(filled, trackHeight) / 2 });
      text(`${id}:value`, label, valueRect, labelSize);

      const arrowStyle = { normal: "", background: [0.16, 0.22, 0.30, 1], textColor: mobileText, adjust };
      button(`${id}:down`, { x: r.x, y, width: arrow, height }, "−", () => adjust(-1), arrowStyle);
      button(`${id}:up`, { x: r.x + r.width - arrow, y, width: arrow, height }, "+", () => adjust(1), arrowStyle);
      return;
    }
    skinPicture(`${id}:background`, skin("glassspinner"), r, scale);
    const arrow = Math.min(mobile ? 44 : 30 * scale, r.width * (mobile ? 0.28 : 0.18)), size = Math.min(r.height, mobile ? 44 : 32 * scale), y = r.y + (r.height - size) / 2;
    // The source spinner skin already contains both arrows; these are hit regions only.
    button(`${id}:down`, { x: r.x, y, width: arrow, height: size }, "", () => adjust(-1), { normal: "", focused: "", adjust });
    button(`${id}:up`, { x: r.x + r.width - arrow, y, width: arrow, height: size }, "", () => adjust(1), { normal: "", focused: "", adjust });
    text(`${id}:value`, m.display(logical, session, mobile), { x: r.x + arrow, y, width: r.width - arrow * 2, height: size }, 18 * scale);
  }
  function drawItems(id: string, logical: string, list: Item[], node: GuiNode, r: Rect, currentPage: string): void {
    const vertical = node.tag === "vertical-tabs", tabs = node.tag === "tabs" || vertical;
    const width = guiLength(node.attributes.child_width, r.width, scale) ?? (tabs ? r.width / Math.max(1, list.length) : 128 * scale);
    const height = guiLength(node.attributes.child_height, r.height, scale) ?? (tabs ? 46 * scale : width + 32 * scale);
    const columns = vertical ? 1 : logical !== "gps" && (tabs || ["ribbon", "buttonbar", "scrollable_toolbar", "scrollable_ribbon"].includes(node.tag))
      ? Math.max(1, list.length) : Math.max(1, Math.floor(r.width / (width + 8 * scale)));
    const rows = vertical ? list.length : tabs || ["ribbon", "buttonbar", "scrollable_toolbar", "scrollable_ribbon"].includes(node.tag) ? 1 : Math.max(1, Math.floor(r.height / Math.max(height, 1)));
    const capacity = Math.max(1, columns * rows), total = Math.max(1, Math.ceil(list.length / capacity));
    m.listPages[id] = Math.min(m.listPages[id] ?? 0, total - 1);
    const offset = m.listPages[id] * capacity, visible = list.slice(offset, offset + capacity);
    visible.forEach((item, index) => {
      const cellWidth = r.width / columns, cellHeight = (r.height - (list.length > capacity ? 30 * scale : 0)) / Math.max(1, rows), gap = 5 * scale;
      const cell = { x: r.x + (index % columns) * cellWidth + gap, y: r.y + Math.floor(index / columns) * cellHeight + gap,
        width: cellWidth - gap * 2, height: Math.min(cellHeight - gap * 2, tabs ? cellHeight : height) };
      const normal = tabs ? skin(vertical ? "glasstab_vert" : "glasstab") : "", focused = tabs ? skin(vertical ? "glasstab_vert_focus" : "glasstab_focus") : "";
      button(menuWidgetId(currentPage, item.id), cell, item.text, action(item.id), { image: item.image, normal, focused, selected: item.selected, horizontal: tabs });
    });
    if (list.length > capacity) pagination(id, r, Math.ceil(list.length / capacity));
    if (logical === "gamemode") host.focus(menuWidgetId(currentPage, `mode-${session.settings.mode}`));
    if (logical === "karts") host.focus(menuWidgetId(currentPage, `choose-${session.settings.kartId}`));
    if (logical === "tracks" && currentPage === "tracks_and_gp") host.focus(menuWidgetId(currentPage, `track:${m.track}`));
  }
  function drawList(id: string, logical: string, list: Item[], r: Rect, currentPage: string): void {
    spawn(`${id}:background`, "node", "root", { ...position(r), background: [1, 1, 1, 0.3] });
    const scoreEntries = !mobile && ["high_score_list", "highscore_entries"].includes(logical);
    const rowHeight = (scoreEntries ? 30 : 38) * scale, capacity = Math.max(1, Math.floor((r.height - (list.length * rowHeight > r.height ? 28 * scale : 0)) / rowHeight));
    m.listPages[id] = Math.min(m.listPages[id] ?? 0, Math.max(0, Math.ceil(list.length / capacity) - 1));
    const offset = m.listPages[id] * capacity;
    list.slice(offset, offset + capacity).forEach((item, index) => {
      const itemId = menuWidgetId(currentPage, item.id), row = { x: r.x + 5 * scale, y: r.y + index * rowHeight, width: r.width - 10 * scale, height: rowHeight };
      if (scoreEntries) {
        const iconWidth = item.image ? rowHeight : 0;
        if (item.image) picture(`${itemId}:kart`, item.image, { ...row, width: iconWidth });
        text(itemId, item.text, { ...row, x: row.x + iconWidth, width: row.width - iconWidth }, 16 * scale, ink, "left");
      } else button(itemId, row, item.text, action(item.id), { selected: item.selected, horizontal: true, image: item.image });
    });
    if (!list.length) text(`${id}:empty`, logical.includes("score") ? tr("No high scores yet", "暂无最高成绩")
      : sourceText(["server_list", "friends_list", "users"].includes(logical) ? "Not connected" : "No items available"), r, 18 * scale);
    if (list.length > capacity) pagination(id, r, Math.ceil(list.length / capacity));
  }
  function pagination(id: string, r: Rect, total: number): void {
    const touchPager = id.startsWith("mobile-tracks:");
    const pageNumber = m.listPages[id] ?? 0, side = touchPager ? 44 : 26 * scale, y = r.y + r.height - side;
    if (touchPager) {
      const x = r.x + r.width - side;
      for (const direction of [-1, 1]) button(`${id}:page-${direction}`, { x: x - (direction < 0 ? 100 : 0), y, width: side, height: side }, direction < 0 ? "‹" : "›", () => { m.listPages[id] = (pageNumber + direction + total) % total; changed(); });
      text(`${id}:page-number`, `${pageNumber + 1}/${total}`, { x: x - 56, y, width: 56, height: side }, 14, mobileText);
      return;
    }
    for (const direction of [-1, 1]) button(`${id}:page-${direction}`, { x: r.x + r.width - (direction < 0 ? 110 : 30) * scale, y, width: side, height: side }, direction < 0 ? "‹" : "›", () => { m.listPages[id] = (pageNumber + direction + total) % total; changed(); });
    text(`${id}:page-number`, `${pageNumber + 1}/${total}`, { x: r.x + r.width - 82 * scale, y, width: 50 * scale, height: side }, 14 * scale);
  }
  function drawCredits(id: string, r: Rect): void {
    const pageNumber = m.listPages[id] ?? 0, lines = Math.max(1, Math.floor((r.height - 34 * scale) / (26 * scale)));
    const credits = menuData.credits.filter((line) => line !== "- Visit us at supertuxkart.net");
    const edition = mobile ? tr("Mobile Edition", "移动版") : tr("PC Edition", "桌面版");
    const pageLines = credits.slice(pageNumber * lines, (pageNumber + 1) * lines).map((line) => {
      if (line === "- SuperTuxKart is released under GPL 3.0") return tr("- Original game code is licensed under GPL 3.0", "- 原版游戏代码采用 GPL 3.0 许可证");
      if (line === "- SuperTuxKart Blog") return tr("- Original project blog", "- 原项目博客");
      return sourceText(line.replace(/\$STKVERSION\$/g, edition));
    });
    text(`${id}:credits`, pageLines.join("\n"), { ...r, height: r.height - 34 * scale }, 18 * scale, [0.25, 0.06, 0, 1]);
    pagination(id, r, Math.ceil(credits.length / lines));
  }
  function drawStory(r: Rect): void {
    const { storyChapter: chapter, storyProgress: progress } = session;
    const local = (x: number, y: number, width: number, height: number): Rect => ({ x: r.x + x, y: r.y + y, width, height });
    const title = chapter ? tr(...chapter.title) : tr("Story Mode", "故事模式");
    const header = Math.max(44, Math.min(72, r.height * 0.18));
    const caption = Math.max(13, 17 * scale), gold = [1, 0.84, 0.48, 1];
    spawn("story-panel", "node", "root", { ...position(r), background: mobileSurface, borderRadius: 14 });
    button("story-back", local(4, 4, 52, 44), "", action("back"), { image: "gui/icons/back.png", normal: "", background: mobileCard });
    text("story-title", title, local(60, 0, r.width - 120, header), Math.max(21, 34 * scale), mobileText);
    if (chapter) {
      const actionWidth = Math.min(256, r.width * 0.47), footer = r.height - 52;
      const photo = menuData.tracks.find((track) => track.id === chapter.course.id)?.image;
      const photoWidth = photo && r.width >= 540 ? r.width * 0.42 : 0;
      if (photo && photoWidth) picture("story-track-photo", photo, local(16, header + 6, photoWidth - 16, footer - header - 14));
      const x = photoWidth + 16, infoWidth = r.width - x - 16, body = footer - header;
      text("story-course", sourceText(chapter.course.name), local(x, header, infoWidth, body * 0.19), Math.max(17, 23 * scale), mobileText, "left");
      text("story-briefing", tr(...chapter.briefing), local(x, header + body * 0.20, infoWidth, body * 0.39), caption, mobileText, "left");
      text("story-goal", storyGoal(chapter), local(x, header + body * 0.60, infoWidth, body * 0.20), Math.max(17, 22 * scale), gold, "left");
      const settings = chapter.reverse ? tr("1 lap · Reverse course", "1 圈 · 反向赛道") : tr("1 lap · Forward course", "1 圈 · 正向赛道");
      text("story-rules", settings, local(x, header + body * 0.80, infoWidth, body * 0.16), caption, mobileText, "left");
      host.resourceStatus(local(14, footer, r.width - actionWidth - 28, 44));
      button("story-start", local(r.width - actionWidth - 12, footer, actionWidth, 44), tr("Start Challenge", "开始挑战"), action("story-start"),
        { normal: "", background: [0.43, 0.24, 0.04, 1], textColor: mobileText });
      host.focus("story-start");
      return;
    }
    const trophies = Object.keys(progress).length;
    text("story-progress", tr(`${trophies} / ${storyChapters.length} trophies`, `${trophies} / ${storyChapters.length} 座奖杯`),
      local(56, header - 1, r.width - 112, 30), caption, gold);
    const columns = r.width < 500 ? 2 : 3, rows = Math.ceil(storyChapters.length / columns);
    const gap = 10, top = header + 34, footer = session.storySaveFailed ? 51 : 10;
    const cardWidth = (r.width - gap * (columns + 1)) / columns, cardHeight = (r.height - top - footer - gap * (rows - 1)) / rows;
    const next = storyChapters.find((entry) => progress[entry.id] === undefined) ?? storyChapters[0];
    storyChapters.forEach((entry, index) => {
      const id = `story-chapter:${entry.id}`, best = progress[entry.id];
      const left = gap + index % columns * (cardWidth + gap), y = top + Math.floor(index / columns) * (cardHeight + gap);
      const unlocked = storyUnlocked(entry, progress), rect = local(left, y, cardWidth, cardHeight);
      const name = `${index + 1}. ${tr(...entry.title)}`;
      const state = best !== undefined ? tr(`Completed · ${formatTime(best)}`, `已通关 · ${formatTime(best)}`)
        : unlocked ? tr("Ready", "可挑战") : tr("Complete previous chapter", "须完成上一章");
      if (unlocked) button(id, rect, "", action(`challenge:${entry.id}`), { normal: "", background: best !== undefined ? mobileSelection : mobileCard });
      else spawn(`${id}:locked`, "node", "root", { ...position(rect), background: [0.11, 0.13, 0.16, 1], borderRadius: 6 });
      text(`${id}:name`, name, local(left + 2, y + cardHeight * 0.06, cardWidth - 4, cardHeight * 0.49), caption, unlocked ? mobileText : [0.68, 0.72, 0.77, 1]);
      text(`${id}:state`, state, local(left + 2, y + cardHeight * 0.52, cardWidth - 4, cardHeight * 0.40),
        Math.max(11, 14 * scale), best !== undefined ? gold : [0.68, 0.76, 0.83, 1]);
    });
    if (session.storySaveFailed) {
      text("story-save-warning", tr("Could not save story progress.", "未能保存故事进度。"), local(12, r.height - 46, r.width * 0.58, 42), caption, gold, "left");
      button("story-save", local(r.width * 0.62, r.height - 46, r.width * 0.36, 42), tr("Retry Save", "重试保存"), action("story-save"), { normal: "", background: mobileCard, textColor: mobileText });
    }
    host.focus(`story-chapter:${next.id}`);
  }

  function drawMobilePage(r: Rect): boolean {
    if (!["karts", "race_setup", "tracks_and_gp", "track_info", "gp_info", "touch_controls"].includes(page)) return false;
    const rect = (x: number, y: number, width: number, height: number): Rect => ({ x: r.x + x, y: r.y + y, width, height });
    const gp = session.cupEntry;
    const random = !mobile && m.grandPrix === randomGrandPrixId;
    const gpTitle = random ? tr("Random Grand Prix", "随机大奖赛") : session.customCup?.name ?? sourceText(gp?.name ?? "Grand Prix");
    const title = page === "gp_info" ? gpTitle : page === "touch_controls" ? tr("Touch Controls", "触控操作") : page === "karts" ? tr("Choose a Kart", "选择赛车") : page === "race_setup" ? sourceText("Race Setup") : page === "tracks_and_gp" ? tr("Choose a Track", "选择赛道") : sourceText(m.selectedTrack.name);
    spawn("mobile-page-surface", "node", "root", { ...position(rect(0, 0, r.width, page === "karts" ? 48 : r.height)), background: mobileSurface, borderRadius: 10 });
    text("mobile-page-title", title, rect(56, 0, r.width - 112, 42), 24, mobileText);
    button(menuWidgetId(page, "back"), rect(0, 0, 48, 44), "", action("back"), { image: "gui/icons/back.png", normal: "", background: mobileCard });
    const card = (item: Item, bounds: Rect) => button(menuWidgetId(page, item.id), bounds, item.text, action(item.id), {
      image: item.image, normal: "", background: item.selected ? mobileSelection : mobileCard, textColor: mobileText,
    });
    if (page === "touch_controls") {
      const controlsWidth = Math.min(340, (r.width - 44) / 2);
      button(menuWidgetId(page, "steering-assist"), rect(18, 60, controlsWidth, 44), session.settings.steeringAssist ? tr("Steering assist: On", "辅助转向：开启") : tr("Steering assist: Off", "辅助转向：关闭"), action("steering-assist"), { selected: session.settings.steeringAssist });
      const x = 26 + controlsWidth;
      button(menuWidgetId(page, "sensitivity-down"), rect(x, 60, 44, 44), "−", action("sensitivity-down"));
      text("touch-steering-sensitivity", tr(`Sensitivity ${session.settings.steeringSensitivity}%`, `转向灵敏度 ${session.settings.steeringSensitivity}%`), rect(x + 48, 60, controlsWidth - 96, 44), 16, mobileText);
      button(menuWidgetId(page, "sensitivity-up"), rect(x + controlsWidth - 44, 60, 44, 44), "+", action("sensitivity-up"));
      const rules = [tr("Automatic acceleration. Hold either arrow to steer.", "自动加速，按住左键或右键转向。"), tr("Hold Brake to slow down. Tap Brake while turning to start a drift.", "按住刹车减速，转向时点按刹车进入漂移。"), tr("A drift lasts while steering. Tap Nitro to boost until empty or braking.", "保持转向可持续漂移。点按氮气持续加速，刹车或耗尽时停止。"), tr("Tap Fire or Rescue once. Hold Rear to look back.", "点按道具或救援触发一次，按住回看查看后方。")];
      rules.forEach((rule, index) => { text(`touch-control-rule-${index}`, rule, rect(18, 112 + index * (r.height - 120) / rules.length, r.width - 36, (r.height - 120) / rules.length), 17, mobileText, "left"); });
    } else if (page === "karts") {
      const height = Math.min(112, r.height * 0.33), width = Math.min(150, r.width / 5);
      items("karts", page).forEach((item, index) => { card(item, rect((r.width - width * 4) / 2 + index * width, r.height - height, width - 8, height)); });
      button(menuWidgetId(page, "continue"), rect(r.width - 110, 0, 110, 44), tr("Continue", "继续"), action("continue"));
      host.focus(menuWidgetId(page, "continue"));
    } else if (page === "race_setup") {
      const names = ["Novice", "Intermediate", "Expert", "SuperTux"], ids = ["novice", "intermediate", "expert", "best"], icons = ["easy", "medium", "hard", "best"];
      const difficultyHeight = Math.min(92, r.height * 0.27);
      names.forEach((name, index) => { card({ id: ids[index], text: sourceText(name), image: `gui/icons/difficulty_${icons[index]}.png`, selected: session.settings.difficulty === index }, rect(r.width / 4 * index + 4, 46, r.width / 4 - 8, difficultyHeight)); });
      const y = 52 + difficultyHeight, height = (r.height - y) / 2;
      items("gamemode", page).forEach((item, index) => {
        const mode = modeChoices[index][0];
        const name = mode === "follow" ? tr("Follow the Leader", "跟随领跑者") : mode === "ghost" ? tr("Ghost Replay", "幽灵回放") : item.text;
        const label = mode === "normal" || mode === "time-trial" ? name : name + tr(" · Preview", " · 预览");
        card({ ...item, text: label }, rect(r.width / 4 * (index % 4) + 4, y + Math.floor(index / 4) * height, r.width / 4 - 8, height - 4));
      });
      host.focus(menuWidgetId(page, `mode-${session.settings.mode}`));
    } else if (page === "tracks_and_gp") {
      const labels = [tr("Race Tracks", "比赛赛道"), tr("3D Scenes", "3D 场景"), tr("Grand Prix", "大奖赛")];
      const sectionWidth = Math.min(190, (r.width - 24) / 3), sectionLeft = (r.width - sectionWidth * 3) / 2;
      trackSections.forEach((section, index) => {
        button(menuWidgetId(page, `track-section:${section}`), rect(sectionLeft + index * sectionWidth + 4, 49, sectionWidth - 8, 44), labels[index], action(`track-section:${section}`), {
          normal: "", background: m.trackSection === section ? mobileSelection : mobileCard, textColor: mobileText,
        });
      });
      const isGp = m.trackSection === "grand-prix";
      const list = isGp ? items("gps", page) : items("tracks", page).filter((item) => !!courseFor(item.id.slice(6)) === (m.trackSection === "races"));
      const columns = isGp ? 4 : Math.max(3, Math.min(5, Math.floor(r.width / 154)));
      const rows = isGp || r.height < 248 ? 1 : 2, capacity = columns * rows;
      const key = `mobile-tracks:${m.trackSection}`;
      const total = Math.max(1, Math.ceil(list.length / capacity)), number = Math.min(m.listPages[key] ?? 0, total - 1);
      m.listPages[key] = number;
      const showRandom = m.trackSection === "races";
      const y = 101, height = Math.max(49, (r.height - y - (showRandom || total > 1 ? 49 : 4)) / rows);
      const visible = list.slice(number * capacity, (number + 1) * capacity);
      visible.forEach((item, index) => { card(item, rect(index % columns * r.width / columns + 4, y + Math.floor(index / columns) * height, r.width / columns - 8, height - 5)); });
      if (showRandom) button(menuWidgetId(page, "random_track"), rect(4, r.height - 44, 156, 44), tr("Random Track", "随机赛道"), action("random_track"), { normal: "", background: mobileCard, textColor: mobileText });
      if (total > 1) pagination(key, r, total);
      host.focus(menuWidgetId(page, visible.find((item) => item.selected)?.id ?? visible[0]?.id ?? `track-section:${m.trackSection}`));
    } else if (page === "gp_info") {
      const tracks = (random ? m.randomTracks.map(({ id }) => id) : gp?.tracks ?? []).map((id) => menuData.tracks.find((track) => track.id === id)).filter((track) => !!track);
      const playable = m.players === 1 && session.cupRounds.length >= 2;
      const chooseAi = !mobile && playable && (m.raceMode === "normal" || m.raceMode === "time-trial");
      const left = r.width * 0.48, right = left + 16, column = r.width - right, footer = r.height - 52;
      const directionRow = !mobile && playable;
      const savedCup = !mobile && playable ? session.savedGrandPrix()?.cup : undefined;
      const extraRows = Number(random) + Number(directionRow);
      if (tracks[0]) picture("gp-preview", tracks[0].image, rect(0, 50, left, Math.max(24, footer - 58 - 48 * extraRows)));
      const listHeight = footer - (chooseAi ? 150 : 106) - (savedCup ? 48 : 0);
      const count = Math.max(1, Math.floor(listHeight / 21));
      const visible = (random || session.customCup) && tracks.length > count ? count - 1 : tracks.length;
      const names = tracks.slice(0, visible).map((track, index) => {
        const round = session.customCup?.rounds[index];
        const details = round ? ` · ${tr(`${m.grandPrixSprint ? 1 : round.laps} laps`, `${m.grandPrixSprint ? 1 : round.laps} 圈`)}` : "";
        return `${index + 1}. ${sourceText(track.name)}${details}`;
      });
      if (visible < tracks.length) names.push(tr(`+ ${tracks.length - visible} more tracks`, `另有 ${tracks.length - visible} 条赛道`));
      text("gp-tracks", names.join("\n"), rect(right, 52, column, listHeight), 16, mobileText, "left");
      if (random) {
        const trackCountTop = footer - 48 * extraRows;
        text("gp-track-count-label", tr("Tracks", "赛道数"), rect(0, trackCountTop, left * 0.48, 44), 16, mobileText, "left");
        drawSpinner(menuWidgetId(page, "track-spinner"), "track-spinner", { tag: "spinner", attributes: { min_value: "2", max_value: `${courses.length}` }, children: [] },
          rect(left * 0.48, trackCountTop, left * 0.52, 44));
      }
      if (directionRow) button(menuWidgetId(page, "direction"), rect(0, footer - 48, left, 44),
        `${tr("Direction", "方向")} · ${cupDirectionLabel(session.settings.grandPrixDirection)}`, action("direction"));
      button(menuWidgetId(page, random ? "reroll" : "single-race"), rect(0, footer, left, 48), random ? tr("Draw New Tracks", "重新抽签") : singleRaceLabel, action(random ? "reroll" : "single-race"));
      if (playable) {
        if (chooseAi) {
          text("gp-ai-label", tr("AI karts", "AI 赛车"), rect(right, footer - 94, column * 0.48, 42), 16, mobileText, "left");
          drawSpinner(menuWidgetId(page, "ai-spinner"), "ai-spinner", { tag: "spinner", attributes: { min_value: "0", max_value: "3" }, children: [] },
            rect(right + column * 0.48, footer - 94, column * 0.52, 42));
        }
        if (savedCup) {
          const top = footer - (chooseAi ? 142 : 94);
          const round = savedCup.roundIndex + 1, total = savedCup.rounds.length;
          button(menuWidgetId(page, "resume-cup"), rect(right, top, column, 42),
            tr(`Resume · Round ${round} / ${total}`, `继续 · 第 ${round} / ${total} 站`), action("resume-cup"));
        }
        const laps = m.grandPrixSprint ? tr("Format · One Lap", "赛制 · 每站一圈") : tr("Format · Track Defaults", "赛制 · 赛道默认圈数");
        button(menuWidgetId(page, "sprint"), rect(right, footer - 48, column, 44), laps, action("sprint"));
        button(menuWidgetId(page, "start"), rect(right, footer, column, 48), tr("Start Grand Prix", "开始大奖赛"), action("start"));
        host.focus(menuWidgetId(page, "start"));
      }
    } else {
      const left = r.width * 0.43, right = left + 20, column = r.width - right;
      const compact = playableTrack && r.height < 294, rowPitch = compact ? 46 : 52;
      picture("mobile-track-preview", m.selectedTrack.image, rect(0, 56, left, Math.max(70, r.height - (compact ? 138 : 110))));
      if (!playableTrack) {
        if (viewableScene) {
          host.resourceStatus(rect(right, r.height - 88, column, 32));
          button(menuWidgetId(page, "view-scene"), rect(right, r.height - 52, column, 48), viewSceneLabel, host.viewScene);
        } else text("mobile-track-preview-note", previewNote, rect(right, 56, column, Math.max(70, r.height - 110)), 16, mobileText);
        return true;
      }
      text("mobile-track-best", session.best > 0 ? `${tr("Best time", "最佳成绩")}  ${formatTime(session.best)}` : tr("No high score yet", "暂无最高成绩"), rect(0, r.height - (compact ? 78 : 48), left, 40), 16, mobileText);
      const spinner = (id: string, label: string, y: number) => {
        text(`mobile-${id}-label`, label, rect(right, y, column * 0.48, 44), 16, mobileText, "left");
        drawSpinner(menuWidgetId(page, id), id, { tag: "spinner", attributes: { min_value: "0", max_value: id === "ai-spinner" ? "3" : "20" }, children: [] }, rect(right + column * 0.48, y, column * 0.52, 44));
      };
      spinner("target-value-spinner", tr("Number of laps", "圈数"), 54);
      if (m.raceMode !== "time-trial") spinner("ai-spinner", tr("AI karts", "AI 赛车"), 54 + rowPitch);
      button(menuWidgetId(page, "option"), rect(right, 54 + rowPitch * (m.raceMode === "time-trial" ? 1 : 2), column, 44), session.settings.reverse ? tr("Reverse track · On", "反向赛道 · 开") : tr("Reverse track · Off", "反向赛道 · 关"), () => { session.settings.reverse = !session.settings.reverse; changed(); });
      host.resourceStatus(compact ? rect(0, r.height - 37, left, 32) : rect(right, r.height - 88, column, 32));
      button(menuWidgetId(page, "start"), rect(right, r.height - 52, column, 48), tr("Start Race", "开始比赛"), action("start"));
    }
    return true;
  }

  function drawTouchKeyboard(r: Rect): void {
    host.modal();
    const field = m.editing, rows = ["1234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm@._-"], height = 248;
    const top = Math.max(r.y, r.y + r.height - height);
    spawn("touch-keyboard", "node", "root", { position: "absolute", left: r.x, top, width: r.width, height, background: [0.08, 0.1, 0.13, 0.98] });
    const value = m.text(field), masked = field.includes("password") ? "●".repeat(value.length) : value;
    text("touch-keyboard-value", `${masked}|`, { x: r.x + 8, y: top, width: r.width - 16, height: 28 }, 17, [1, 1, 1, 1]);
    rows.forEach((row, index) => {
      const width = r.width / row.length;
      [...row].forEach((key, column) => { button(`touch-key:${key}`, { x: r.x + column * width + 2, y: top + 28 + index * 44, width: width - 4, height: 42 }, key, () => { m.setText(field, m.text(field) + key); changed(); }); });
    });
    const tools = [tr("Delete", "删除"), tr("Space", "空格"), tr("Done", "完成")];
    tools.forEach((name, index) => { button(`touch-key-tool:${index}`, { x: r.x + index * r.width / 3 + 2, y: top + 204, width: r.width / 3 - 4, height: 44 }, name, () => {
      if (index === 0) m.setText(field, m.text(field).slice(0, -1));
      else if (index === 1) m.setText(field, `${m.text(field)} `);
      else m.editing = "";
      changed();
    }); });
  }

  function drawMobileSettingsDialog(currentPage: string, r: Rect): void {
    const options = new Map<string, { node: GuiNode; label: string }>();
    const collect = ({ children }: GuiNode) => {
      children.forEach((node, index) => {
        if (["checkbox", "gauge", "spinner"].includes(node.tag)) {
          const label = node.tag === "checkbox"
            ? children.slice(index + 1).find((child) => child.tag === "label")
            : children.slice(0, index).findLast((child) => child.tag === "label");
          options.set(node.attributes.id, { node, label: label?.attributes.text ?? "" });
        }
        collect(node);
      });
    };
    collect(menuData.pages[currentPage]);
    const id = (key: string) => menuWidgetId(currentPage, key);
    const rect = (x: number, y: number, width: number, height: number): Rect => ({ x: r.x + x, y: r.y + y, width, height });
    const labels: Record<string, string> = {
      speedstreaks: tr("Speed streaks", "速度线"), ssr: tr("Screen space reflection", "屏幕空间反射"),
      render_driver: tr("Render driver", "渲染驱动"), fov: tr("FOV", "视野"),
      camera_angle: tr("Pitch", "俯仰角"), smooth_rotation: tr("Pitch", "俯仰角"),
      backward_camera_angle: tr("Pitch", "俯仰角"),
    };
    const setting = (key: string, bounds: Rect) => {
      const option = options.get(key);
      if (!option) throw new Error(`Missing setting ${id(key)}`);
      const label = labels[key] ?? sourceText(option.label);
      if (option.node.tag === "checkbox") {
        const checked = m.checked(key, session);
        button(id(key), bounds, label, () => { m.toggle(key, session); changed(); },
          { image: skin(checked ? "glasscheckbox_checked" : "glasscheckbox"), horizontal: true, normal: "",
            background: checked ? mobileSelection : mobileCard, textColor: mobileText });
        return;
      }
      const labelWidth = Math.min(160, bounds.width * 0.44);
      text(`${id(key)}:label`, label, { ...bounds, width: labelWidth - 5 }, Math.max(13, 16 * scale), ink, "left");
      drawSpinner(id(key), key, option.node, { ...bounds, x: bounds.x + labelWidth, width: bounds.width - labelWidth });
    };
    const gap = 8, footer = r.height - 44;
    text(id("title"), m.dialog?.title ?? "", rect(0, 0, r.width, 34), 23);
    const graphics = currentPage === "custom_video_settings";
    const actions = graphics ? [["cancel", tr("Cancel", "取消")], ["apply", tr("Apply", "应用")]]
      : [["reset", tr("Reset", "重置")], ["cancel", tr("Cancel", "取消")], ["apply", tr("Apply", "应用")]];
    const actionWidth = Math.min(160, (r.width - gap * (actions.length - 1)) / actions.length);
    const actionX = r.width - actions.length * actionWidth - gap * (actions.length - 1);
    actions.forEach(([key, label], index) => {
      button(id(key), rect(actionX + index * (actionWidth + gap), footer, actionWidth, 44),
        label, action(key), { normal: "", background: key === "apply" ? mobileSelection : mobileCard, textColor: mobileText });
    });
    if (graphics) {
      const tabKey = id("section"), section = m.listPages[tabKey] ?? 0;
      const sections = [
        { key: "quality", label: tr("Quality", "画质"), ids: ["shadows", "particles_effects", "image_quality", "geometry_detail", "render_driver", "dynamiclight"], columns: 2 },
        { key: "lighting", label: tr("Lighting", "光照"), ids: ["lightscattering", "glow", "ssr", "ibl", "lightshaft", "bloom", "ssao"], columns: 3 },
        { key: "effects", label: tr("Effects", "特效"), ids: ["mlaa", "speedstreaks", "motionblur", "dof", "animated_characters", "texture_compression"], columns: 3 },
      ];
      const tabWidth = Math.min(174, (r.width - gap * (sections.length - 1)) / sections.length);
      sections.forEach(({ key, label }, index) => {
        button(id(key), rect(index * (tabWidth + gap), 36, tabWidth, 40), label, () => {
          m.listPages[tabKey] = index; changed();
        }, { normal: "", background: section === index ? mobileSelection : mobileCard, textColor: mobileText });
      });
      const { ids, columns } = sections[section];
      const top = 82, rows = Math.ceil(ids.length / columns);
      const pitch = Math.min(58, (footer - top - 4) / rows), width = (r.width - (columns - 1) * gap) / columns;
      ids.forEach((key, index) => {
        setting(key, rect((index % columns) * (width + gap), top + Math.floor(index / columns) * pitch, width, pitch - 3));
      });
      host.focus(id(sections[section].key));
      return;
    }
    const groups = [
      { key: "player", label: tr("Player camera", "玩家相机"), ids: ["fov", "camera_distance", "camera_angle"] },
      { key: "smoothing", label: tr("Smoothing", "相机平滑"), ids: ["smooth_position", "smooth_rotation"] },
      { key: "rear", label: tr("Rear camera", "后视相机"), ids: ["backward_camera_distance", "backward_camera_angle"] },
    ];
    const top = 68, toggleTop = footer - 43, pitch = (toggleTop - top - 4) / 3;
    const width = (r.width - gap * (groups.length - 1)) / groups.length;
    groups.forEach(({ key, label, ids }, index) => {
      const x = index * (width + gap);
      spawn(id(key), "node", "root", { ...position(rect(x, 36, width, toggleTop - 40)), background: mobileSetting, borderRadius: 8 });
      text(`${id(key)}:label`, label, rect(x + 6, 37, width - 12, 25), 16);
      ids.forEach((entry, row) => {
        setting(entry, rect(x + 8, top + row * pitch, width - 16, pitch - 2));
      });
    });
    setting("use_soccer_camera", rect(0, toggleTop, Math.min(310, r.width), 36));
    host.focus(`${id("fov")}:down`);
  }

  if (page === "story" || page === "story-challenge") drawStory(safeRect);
  else if (session.screen !== "main" && !((mobile || page === "gp_info") && drawMobilePage(safeRect))) drawPage(page, safeRect);
  if (playableTrack) host.focus(menuWidgetId(page, "start"));
  else if (viewableScene) host.focus(menuWidgetId(page, "view-scene"));
  if (m.dialog) {
    spawn("menu-dialog-shade", "node", "root", { position: "absolute", left: 0, top: 0, width: "100%", height: "100%", background: [0, 0, 0, 0.55] });
    host.modal();
    if (mobile && m.dialog.purpose === "preview") {
      const width = Math.min(420, safeRect.width - 24), height = 150;
      const x = safeRect.x + (safeRect.width - width) / 2, y = safeRect.y + (safeRect.height - height) / 2;
      spawn("menu-dialog-frame", "node", "root", { ...position({ x, y, width, height }), background: mobileSurface, borderRadius: 12 });
      text("menu-dialog-message", m.dialog.title, { x: x + 16, y: y + 12, width: width - 32, height: 74 }, 18, mobileText);
      const id = menuWidgetId(m.dialog.page, "ok");
      button(id, { x: x + width / 2 - 76, y: y + 92, width: 152, height: 44 }, tr("OK", "知道了"), action("ok"));
      host.focus(id);
      return true;
    }
    const settingsDialog = ["custom_video_settings", "custom_camera_settings"].includes(m.dialog.page);
    const large = settingsDialog || m.dialog.page === "select_challenge";
    const marginX = mobile ? settingsDialog ? 0.015 : 0.03 : large ? 0.1 : 0.2;
    const marginY = mobile ? settingsDialog ? 0.015 : 0.03 : large ? 0.1 : 0.18;
    const r = { x: safeRect.x + safeRect.width * marginX, y: safeRect.y + safeRect.height * marginY, width: safeRect.width * (1 - marginX * 2), height: safeRect.height * (1 - marginY * 2) };
    if (mobile) spawn("menu-dialog-frame", "node", "root", { ...position(r), background: mobileDialogSurface, borderRadius: 12 });
    else picture("menu-dialog-frame", skin("dialog"), r, true);
    if (mobile && settingsDialog) drawMobileSettingsDialog(m.dialog.page, { x: r.x + 12, y: r.y + 8, width: r.width - 24, height: r.height - 16 });
    else drawPage(m.dialog.page, { x: r.x + 18 * scale, y: r.y + 15 * scale, width: r.width - 36 * scale, height: r.height - 30 * scale });
  }
  if (m.status) text("menu-status", m.status, { x: layout.width * 0.22, y: layout.height * 0.94, width: layout.width * 0.75, height: layout.height * 0.05 }, 15 * scale, [0.55, 0.05, 0, 1]);
  if (mobile && m.editing) drawTouchKeyboard(safeRect);
  return true;
}
