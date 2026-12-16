import { makeLayout, touchButtonImages, touchControlRects, type Layout, type TouchAction, type TouchControls } from "./controls.js";
import { clamp, formatTime, nitroCapacity } from "./race.js";
import type { PcSession } from "./session.js";
import { trackData } from "./track-data.js";
import type { FrameMetrics } from "./performance.js";
import { menuSound } from "./sound.js";
import { isChinese, sourceText, tr } from "./localization.js";
import { mountSourceMenu, mountStoryIcon, textFieldColors, type MenuButton, type MenuHost } from "./menu-view.js";
import { appTitle } from "./branding.js";
import { storyChapters, storyGoal } from "./story.js";
import { pollMenuBinding, pollMenuText } from "./menu-actions.js";
import { keyboardKeyLabel, pressedMenuAction } from "./keyboard.js";
import type { Rect } from "./gui-layout.js";
import { raceHudLayout } from "./hud-layout.js";
import { homeMenuLayout } from "./home-layout.js";
import { resources } from "./resources.js";
import { courseModelPaths } from "./courses.js";

export { tr } from "./localization.js";
const labels = new Map<string, string>();
const buttons: (MenuButton & { focusColor?: number[] })[] = [];
const panel = [0.09, 0.055, 0.025, 0.86];
const cream = [1, 0.93, 0.7, 1];
let focus = 0;
let previousScreen = "";
let pointerPosition = "";
let focused: (id: string) => void = () => {};
let dimensions: Layout;
let menuSession: PcSession;
let menuChanged = () => {};
let touchState = "";
function touchBackground(id: TouchAction, active = false): number[] {
  if (id === "drift") return active ? [0.95, 0.5, 0.08, 0.95] : [0.2, 0.13, 0.06, 0.8];
  return active ? [0.1, 0.65, 0.75, 0.9] : [0.04, 0.08, 0.12, 0.65];
}
function hasTouchImage(id: TouchAction): id is keyof typeof touchButtonImages { return Object.hasOwn(touchButtonImages, id); }
function touchImageTint(id: keyof typeof touchButtonImages, active = false): number[] {
  if (id === "boost") return active ? [1, 1, 1, 1] : [0.8, 0.88, 0.92, 0.88];
  return active ? [0.53, 1, 1, 1] : [1, 1, 1, 0.87];
}
export const style = (id: string, value: Record<string, unknown>): void => { ui_set_style(id, JSON.stringify(value)); };
function node(id: string, parent: string, spec: Record<string, unknown>, kind: "node" | "button" = "node"): void {
  if (!ui_spawn(id, parent, kind)) throw new Error(`Cannot create UI ${id}`);
  style(id, spec);
}
function label(id: string, parent: string, value: string, size = 20, spec: Record<string, unknown> = {}, color = cream): void {
  if (!ui_spawn(id, parent, "text")) throw new Error(`Cannot create label ${id}`);
  style(id, spec); ui_set_text(id, value, size, color[0], color[1], color[2], color[3]); ui_set_font(id, isChinese() ? "fonts/wqy-microhei.ttf" : size >= 29 ? "fonts/SigmarOne.otf" : "fonts/Cantarell-Regular.otf"); labels.set(id, value);
}
function image(id: string, parent: string, path: string, spec: Record<string, unknown>): void {
  if (!ui_spawn(id, parent, "image") || !ui_set_image(id, path)) throw new Error(`Cannot create image ${id}`);
  style(id, spec);
}
function setLabel(id: string, value: string, size = 20): void {
  if (labels.get(id) === value) return;
  ui_set_text(id, value, size, cream[0], cream[1], cream[2], 1); labels.set(id, value);
}
function button(id: string, parent: string, value: string, action: () => void, spec: Record<string, unknown> = {}, icon?: string): void {
  node(id, parent, { background: panel, borderRadius: 12, padding: 12, gap: 8, flexDirection: icon && typeof spec.height === "number" && spec.height < 100 ? "row" : "column", alignItems: "center", justifyContent: "center", ...spec }, "button");
  if (icon) image(`${id}-icon`, id, icon, { width: typeof spec.height === "number" && spec.height < 100 ? 30 : 78, height: typeof spec.height === "number" && spec.height < 100 ? 30 : 78 });
  label(`${id}-label`, id, value, 20);
  buttons.push({ id, action, base: panel });
}
function setRowBounds(first: number, row: Rect, width: number): void {
  const count = buttons.length - first;
  const gap = (row.width - width * count) / Math.max(1, count - 1);
  for (let i = 0; i < count; i++) buttons[first + i].bounds = { ...row, x: row.x + (width + gap) * i, width };
}
const homeInk = [1, 0.985, 0.94, 1], homeMuted = [0.77, 0.85, 0.97, 1];
const homeSurface = [0.048, 0.105, 0.21, 0.94], homeFocus = [0.1, 0.37, 0.65, 1];
const gold = [1, 0.81, 0.23, 1];
function absolute(rect: Rect) {
  return { position: "absolute", left: rect.x, top: rect.y, width: rect.width, height: rect.height };
}
function homeButton(id: string, rect: Rect, action: () => void, spec: Record<string, unknown> = {},
  base = homeSurface, focusColor = homeFocus): void {
  node(id, "main-surface", { ...absolute(rect), alignItems: "center", justifyContent: "center", borderRadius: 10, background: base, ...spec }, "button");
  buttons.push({ id, action, base, focusColor, bounds: rect });
}

function mountMainMenu(session: PcSession, act: (action: () => void) => () => void, layout: Layout, retryResources: () => void): void {
  const parent = "main-surface", bounds = homeMenuLayout(layout);
  node(parent, "root", { position: "absolute", left: 0, top: 0, width: "100%", height: "100%", background: [0.035, 0.055, 0.08, 1] });
  image("home-coast", parent, "branding/coast.jpg", { ...absolute(bounds.backdrop), imageMode: "stretch" });
  const open = (page: string) => act(() => session.openMenu(page));
  const chooseKarts = (players: number) => act(() => {
    session.menu.players = players;
    session.menu.raceMode = "normal";
    session.settings.mode = "normal";
    session.openMenu("karts", "kart");
    if (players > 1) session.menu.popup("splitscreen_player_dialog", tr("Splitscreen Multiplayer", "分屏多人游戏"), "splitscreen");
  });
  const logoSize = Math.min(bounds.logo.width * 0.172, bounds.logo.height * 0.72);
  node("logo", parent, { ...absolute(bounds.logo), justifyContent: "start", alignItems: "center" });
  for (const shadow of [true, false]) {
    const id = shadow ? "logo:shadow" : "logo:text";
    label(id, "logo", appTitle, logoSize, { position: "absolute", left: shadow ? 2 : 0, top: shadow ? logoSize * 0.065 : 0 },
      shadow ? [0.88, 0.2, 0.09, 1] : homeInk);
    ui_set_font(id, "fonts/SigmarOne.otf");
  }
  const square = Math.max(2, Math.round(logoSize * 0.081));
  const stripe = logoSize * 1.27;
  for (let i = 0; i < 10; i++) node(`flag-${i}`, "logo", { position: "absolute", top: stripe + i % 2 * square,
    left: square * i, width: square, height: square, background: homeInk });
  node("logo-stripe", "logo", { position: "absolute", left: 12 * square, top: stripe, width: logoSize * 3.85,
    height: 2 * square, background: gold, borderRadius: square });
  const failure = resources.status(courseModelPaths(session.course)).error;
  const retryWidth = failure && failure !== "runtime_update_required" ? clamp(bounds.status.width * 0.30, 44, 116) : 0;
  const statusWidth = retryWidth ? bounds.status.width - retryWidth - 6 : bounds.status.width;
  node("resource-status-row", parent, { ...absolute({ ...bounds.status, width: statusWidth }), padding: 5, justifyContent: "center", alignItems: "center", display: "none" });
  label("resource-status", "resource-status-row", "", layout.mobile ? 12 : 15, { maxWidth: "100%" }, homeMuted);
  if (retryWidth) {
    const rect = { ...bounds.status, x: bounds.status.x + statusWidth + 6, width: retryWidth };
    homeButton("retry-home-resources", rect, retryResources, { padding: 4 }, [0.43, 0.25, 0.09, 1], [0.56, 0.35, 0.15, 1]);
    label("retry-home-resources-label", "retry-home-resources", tr("Retry", "重试"), layout.mobile ? 13 : 17, {}, homeInk);
  }

  const primary = (id: string, value: string, subtitle: string, r: Rect, action: () => void, icon?: string) => {
    const amber = id === "singleplayer", ink = amber ? [0.08, 0.1, 0.18, 1] : homeInk;
    const size = clamp(r.height * 0.58, 26, 76), padding = clamp(r.width * 0.052, 8, 26);
    const titleSize = clamp(Math.min(r.height * 0.3, r.width * 0.065), 15, 34);
    node(`${id}-shadow`, parent, { ...absolute(r), top: r.y + Math.min(5, r.height * 0.06), borderRadius: 14,
      background: amber ? [0.85, 0.31, 0.035, 1] : [0.015, 0.045, 0.105, 1] });
    homeButton(id, r, action, { flexDirection: "row", padding, gap: padding * 0.6, justifyContent: "start", borderRadius: 14 },
      amber ? [0.99, 0.62, 0.105, 1] : [0.085, 0.19, 0.36, 0.97], amber ? gold : homeFocus);
    if (icon) image(`${id}-icon`, id, icon, { width: size, height: size, flexShrink: 0 });
    else {
      node(`${id}-icon`, id, { width: size, height: size, flexShrink: 0 });
      mountStoryIcon(`${id}-book`, `${id}-icon`, { x: 0, y: 0, width: size, height: size });
    }
    node(`${id}-copy`, id, { width: r.width - size - padding * 3.5 - titleSize, flexDirection: "column", gap: 1 });
    label(`${id}-label`, `${id}-copy`, value, titleSize, { maxWidth: "100%" }, ink);
    label(`${id}-detail`, `${id}-copy`, subtitle, clamp(r.height * 0.15, 11, 17), { maxWidth: "100%" }, amber ? [0.28, 0.18, 0.05, 1] : homeMuted);
    label(`${id}-arrow`, id, ">", titleSize, {}, amber ? ink : gold);
    ui_set_font(`${id}-arrow`, "fonts/SigmarOne.otf");
  };
  primary("singleplayer", tr("Singleplayer", "单人游戏"), tr("Race or time trial", "普通赛 · 计时赛"), bounds.primary[0], chooseKarts(1), "ui/source/gui/icons/karts.png");
  const trophies = Object.keys(session.storyProgress).length;
  primary("story", tr("Story Mode", "故事模式"), tr(`${trophies} / ${storyChapters.length} trophies`, `${trophies} / ${storyChapters.length} 座奖杯`), bounds.primary[1], open("story"));
  if (bounds.primary[1].height >= 86) {
    node("story-progress", "story-copy", { flexDirection: "row", gap: 4, padding: 2 });
    for (const index of storyChapters.keys()) node(`story-stage-${index}`, "story-progress", {
      width: Math.min(31, bounds.primary[1].width * 0.065), height: 5, borderRadius: 3,
      background: index < trophies ? gold : [0.65, 0.79, 0.95, 0.32],
    });
  }

  const secondary: [string, string, string, () => void][] = [
    ["multiplayer", tr("Split Screen", "分屏多人"), "player_view", chooseKarts(2)],
    ["online", tr("Online", "联机"), "main_network", open("online")],
    ["addons", tr("Add-ons", "附加组件"), "package-update", open("addons_screen")],
  ];
  secondary.forEach(([id, value, icon, action], index) => {
    const r = bounds.secondary[index], size = r.height >= 68 ? clamp(r.height * 0.39, 24, 36) : 0;
    homeButton(id, r, action, { flexDirection: "column", gap: 2, padding: 2 });
    if (size) image(`${id}-icon`, id, `ui/source/gui/icons/${icon}.png`, { width: size, height: size, flexShrink: 0 });
    label(`${id}-label`, id, value, clamp(r.width * 0.12, 12, 17), {}, homeInk);
    label(`${id}-availability`, id, tr("Preview", "预览"), 11, {}, homeMuted);
  });

  homeButton("profile", bounds.profile, open("user_screen"), { flexDirection: "row", gap: 7, padding: 5, borderRadius: 32 });
  const profileName = session.menu.profile.name, kart = trackData.karts.find((entry) => entry.id === session.settings.kartId)!;
  const avatar = Math.min(32, bounds.profile.height * 0.6);
  image("profile-icon", "profile", kart.icon, { width: avatar, height: avatar, flexShrink: 0 });
  const profileSize = clamp(bounds.profile.height * 0.31, 13, 19), nameWidth = bounds.profile.width - avatar - 17;
  const displayName = profileName === "Player" ? tr("Player", "玩家") : profileName;
  const characters = Array.from(displayName);
  const estimate = (char: string) => /[a-z0-9 ]/.test(char) ? 0.56 : 1;
  let units = characters.reduce((sum, char) => sum + estimate(char), 0);
  if (units * profileSize > nameWidth) {
    while (characters.length && (units + 1) * profileSize > nameWidth) units -= estimate(characters.pop()!);
    characters.push("…");
  }
  label("profile-name", "profile", characters.join(""), profileSize, { maxWidth: nameWidth }, homeInk);

  const tools: [string, string, string, () => void][] = [
    ["options", tr("Options", "选项"), "main_options", act(() => session.open("options"))],
    ["help", tr("Help", "帮助"), "main_help", act(() => session.open("help"))],
    ["tutorial", tr("Tutorial", "教程"), "tutorial", act(() => session.open("help"))],
    ["highscores", tr("Scores", "最高成绩"), "crown", act(() => session.openScores())],
    ["achievements", tr("Awards", "成就"), "gp_copy", open("profile_achievements")],
    ["gpeditor", tr("GP Editor", "编辑赛程"), "gpeditor", open("grand_prix_editor")],
    ["about", tr("About", "关于"), "main_about", open("credits")],
    ["quit", tr("Quit", "退出"), "main_quit", act(() => session.menu.popup("confirm_dialog", tr(`Quit ${appTitle}?`, `退出 ${appTitle}？`), "quit"))],
  ];
  node("home-dock", parent, { ...absolute(bounds.dock), background: [0.017, 0.046, 0.105, 0.94] });
  tools.forEach(([id, name, icon, action], index) => {
    const r = bounds.tools[index], size = clamp(r.height * 0.39, 18, 26);
    const wide = r.width >= 118;
    homeButton(id, r, action, { flexDirection: wide ? "row" : "column", gap: wide ? 9 : 1, padding: 2 }, [0, 0, 0, 0]);
    image(`${id}-icon`, id, `ui/${icon}.png`, { width: size, height: size, flexShrink: 0 });
    label(`${id}-label`, id, name, wide ? 16 : r.width < 80 ? 11 : 13, { maxWidth: "100%" }, homeInk);
  });
}
function heading(title: string, subtitle: string): void {
  label("title", "root", title, dimensions.mobile ? 26 : 38, { position: "absolute", top: dimensions.top, left: "16%" });
  label("subtitle", "root", subtitle, dimensions.mobile ? 16 : 18, { position: "absolute", top: dimensions.top + (dimensions.mobile ? 34 : 58), left: "16%" });
}
function centeredPanel(id: string, spec: Record<string, unknown> = {}): void {
  node(id, "root", { position: "absolute", left: "14%", top: "23%", width: "72%", height: "62%", padding: 22, gap: 16, background: panel, borderRadius: 18, flexDirection: "column", ...spec });
}
function mountPauseMenu(session: PcSession, layout: Layout, changed: () => void, start: () => void): void {
  const { mobile } = layout, gp = session.grandPrix, story = session.storyChapter;
  const actions: { id: string; title: string; icon: string; run: () => void }[] = [];
  const add = (id: string, title: string, icon: string, run: () => void) => actions.push({ id, title, icon, run });
  const refresh = (run: () => void) => () => { run(); changed(); };
  heading(tr("Paused", "已暂停"), tr("Race clock is stopped", "比赛计时已暂停"));
  add("resume", mobile ? tr("Resume Race", "继续比赛") : tr("Resume", "继续比赛"), "ui/back.png", refresh(() => { session.screen = "race"; }));
  if (mobile || !gp) add("restart-race", mobile ? tr("Restart Race", "重新比赛") : tr("Restart", "重新比赛"), "ui/restart.png", start);
  if (!gp && !story) add("new-race", tr("New Race", "新的比赛"), "ui/menu_race.png", refresh(() => session.chooseNewRace(mobile)));
  if (session.canEndRaceEarly) add("end-race", gp ? tr("End Round", "结束本站") : tr("End Race", "结束比赛"), "ui/green_check.png", refresh(() => session.endRaceEarly()));
  if (!mobile) {
    add("pause-options", tr("Options", "选项"), "ui/main_options.png", refresh(() => session.open("options")));
    add("pause-help", tr("Help", "帮助"), "ui/main_help.png", refresh(() => session.open("help")));
  }
  const exit = story ? tr("Chapters", "返回章节") : gp ? tr("Leave Grand Prix", "退出大奖赛")
    : mobile ? tr("Exit to Menu", "返回主菜单") : tr("Main Menu", "主菜单");
  add("leave-race", exit, "ui/main_quit.png", refresh(() => {
    if (story) session.returnToStory(); else if (gp) session.leaveGrandPrix(); else session.screen = "main";
  }));
  if (mobile) {
    centeredPanel("pause-panel", { flexDirection: "row", alignItems: "center", height: "50%", top: "30%", justifyContent: "space-between" });
    for (const action of actions) button(action.id, "pause-panel", action.title, action.run, { width: `${96 / actions.length}%` }, action.icon);
    return;
  }
  const x = layout.width * 0.1, y = layout.height * 0.3, width = layout.width * 0.8, height = layout.height * 0.54;
  node("pause-panel", "root", { ...absolute({ x, y, width, height }), background: panel, borderRadius: 18 });
  const columns = Math.ceil(actions.length / 2), padding = 12, gap = 8;
  const tileWidth = (width - padding * 2 - gap * (columns - 1)) / columns, tileHeight = (height - padding * 2 - gap) / 2;
  actions.forEach((action, index) => {
    const bounds = { x: padding + (index % columns) * (tileWidth + gap), y: padding + Math.floor(index / columns) * (tileHeight + gap),
      width: tileWidth, height: tileHeight };
    button(action.id, "pause-panel", action.title, action.run, { ...absolute(bounds), padding: 8 }, tileWidth >= 130 ? action.icon : undefined);
    buttons[buttons.length - 1].bounds = { ...bounds, x: x + bounds.x, y: y + bounds.y };
  });
}
function mountRaceResults(session: PcSession, layout: Layout, changed: () => void, start: () => void): void {
  const { race } = session, { mobile } = layout;
  const inset = mobile ? 0 : Math.min(84, layout.width * 0.06);
  const left = layout.left + inset, top = layout.top + inset * 0.5;
  const width = layout.width - layout.left - layout.right - inset * 2, height = layout.height - layout.top - layout.bottom - inset;
  const gap = 10, standingsWidth = Math.floor((width - gap) * 0.55), lapsWidth = width - gap - standingsWidth;
  const bodyHeight = height - 108;
  node("results-panel", "root", { position: "absolute", left, top, width, height });
  const surface = [0.05, 0.09, 0.14, 0.94];
  node("result-header", "results-panel", { width, height: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 10, background: surface, borderRadius: 10 });
  label("title", "result-header", tr("Race Results", "比赛结果"), 23);
  label("result-track", "result-header", sourceText(session.course.name), 17);
  node("result-body", "results-panel", { position: "absolute", top: 52, width, height: bodyHeight, flexDirection: "row", gap });
  const card = { height: bodyHeight, padding: 10, borderRadius: 10, background: surface, flexDirection: "column" };
  node("result-standings", "result-body", { ...card, width: standingsWidth });
  label("result-standings-title", "result-standings", tr("Standings", "比赛排名"), 19, { margin: 2 });
  const rowHeight = Math.min(32, Math.floor((bodyHeight - 48) / 4));
  for (const [index, racer] of race.ranking.entries()) {
    const kart = trackData.karts.find((kart) => kart.id === racer.kartId);
    const id = `result-row-${index}`, player = racer === race.player;
    node(id, "result-standings", { width: "100%", height: rowHeight, flexDirection: "row", alignItems: "center", justifyContent: "space-between",
      padding: 2, borderRadius: 5, background: player ? [0.46, 0.28, 0.06, 0.9] : [0, 0, 0, 0] });
    label(`result-${index}`, id, `${index + 1}.  ${kart?.name ?? racer.kartId}${player ? tr(" (You)", "（你）") : ""}`, 16);
    const time = racer.finishedAt !== null ? formatTime(racer.finishedAt) : mobile ? tr("Racing", "比赛中")
      : player && race.endedEarly ? tr("DNF", "未完赛") : `≈ ${formatTime(race.resultTime(racer, index))}`;
    label(`result-time-${index}`, id, time, 16);
  }
  if (!mobile && !race.endedEarly && session.best > 0) {
    label("result-best", "result-standings", tr(`Personal best · ${formatTime(session.best)}`, `个人最佳 · ${formatTime(session.best)}`), 16, { margin: 5 });
  }
  if (session.scoreSaveFailed) label("result-score-error", "result-standings", tr("Could not save the score", "成绩保存失败"), 16, { margin: 5 });
  else if (session.scoreRank) label("result-score-rank", "result-standings", tr(`Leaderboard · #${session.scoreRank}`, `排行榜 · 第 ${session.scoreRank} 名`), 16, { margin: 5 });
  node("result-laps", "result-body", { ...card, width: lapsWidth });
  const fastest = Math.min(...race.lapTimes), pageSize = Math.max(1, Math.floor((bodyHeight - 90) / 23));
  const lapTitle = mobile || !Number.isFinite(fastest) ? tr("Lap Times", "分圈用时")
    : tr(`Fastest lap · ${formatTime(fastest)}`, `最快圈 · ${formatTime(fastest)}`);
  label("result-laps-title", "result-laps", lapTitle, 19, { margin: 2 });
  if (!mobile && !race.lapTimes.length) label("result-laps-empty", "result-laps", tr("No completed laps", "没有完成的圈"), 16);
  const pages = Math.max(1, Math.ceil(race.lapTimes.length / pageSize));
  const page = Math.min(session.resultLapPage, pages - 1);
  session.resultLapPage = page;
  race.lapTimes.slice(page * pageSize, (page + 1) * pageSize).forEach((time, row) => {
    const index = page * pageSize + row, id = `result-lap-${index}`;
    node(id, "result-laps", { width: "100%", height: 23, flexDirection: "row", alignItems: "center", justifyContent: "space-between" });
    label(`${id}-name`, id, tr(`Lap ${index + 1}`, `第 ${index + 1} 圈`), 16);
    label(`${id}-time`, id, formatTime(time), 16, {}, time === fastest ? [1, 0.76, 0.26, 1] : cream);
  });
  if (pages > 1) {
    node("result-lap-pages", "result-laps", { position: "absolute", right: 10, bottom: 6, flexDirection: "row", alignItems: "center", gap: 8 });
    const turnPage = (direction: number) => () => { session.resultLapPage = (page + direction + pages) % pages; changed(); };
    button("result-laps-prev", "result-lap-pages", "‹", turnPage(-1), { width: 44, height: 44, padding: 0 });
    label("result-page", "result-lap-pages", `${page + 1}/${pages}`, 15);
    button("result-laps-next", "result-lap-pages", "›", turnPage(1), { width: 44, height: 44, padding: 0 });
  }
  node("result-actions", "results-panel", { position: "absolute", bottom: 0, width, height: 48, flexDirection: "row", gap });
  const firstAction = buttons.length, buttonWidth = Math.floor((width - gap * 3) / 4);
  const actionStyle = { width: buttonWidth, height: 48, padding: 4 };
  button("race-again", "result-actions", tr("Race Again", "再来一局"), start, actionStyle);
  button("change-track", "result-actions", tr("Change Track", "更换赛道"), () => { session.chooseRaceTrack(mobile); changed(); }, actionStyle);
  button("choose-new-race", "result-actions", tr("New Race", "新的比赛"), () => { session.chooseNewRace(mobile); changed(); }, actionStyle);
  button("result-menu", "result-actions", tr("Main Menu", "主菜单"), () => { session.screen = "main"; changed(); }, actionStyle);
  if (!mobile) setRowBounds(firstAction, { x: left, y: top + height - 48, width, height: 48 }, buttonWidth);
}
function mountGrandPrix(session: PcSession, layout: Layout, changed: () => void, start: () => void): string {
  const gp = session.grandPrix!;
  const width = layout.width - layout.left - layout.right, height = layout.height - layout.top - layout.bottom;
  const ready = session.screen === "gp-ready";
  const completed = gp.finished;
  const surface = [0.05, 0.09, 0.14, 0.96];
  node("gp-panel", "root", { position: "absolute", left: layout.left, top: layout.top, width, height, background: surface, borderRadius: 12 });
  label("gp-title", "gp-panel", sourceText(gp.name), 23, { position: "absolute", top: 10, left: 12 });
  const progress = `${gp.roundIndex + 1} / ${gp.rounds.length}`;
  const early = !ready && session.race.endedEarly ? tr(" · Round ended early", " · 提前结束本站") : "";
  label("gp-round", "gp-panel", `${tr("Round", "站次")} ${progress} · ${sourceText(gp.course.name)}${early}`, 16, { position: "absolute", top: 42, left: 12 });
  const tableWidth = width - 24;
  const tableHeight = Math.max(100, height - 136);
  node("gp-table", "gp-panel", { position: "absolute", left: 12, top: 70, width: tableWidth, height: tableHeight, flexDirection: "column" });
  const rowHeight = Math.min(36, Math.floor(tableHeight / 5));
  const standings = gp.standings;
  const row = (id: string, kart: string, round: string, total: string, time: string, player = false) => {
    node(id, "gp-table", { width: tableWidth, height: rowHeight, flexDirection: "row", alignItems: "center", padding: 2, borderRadius: 5, background: player ? [0.46, 0.28, 0.06, 0.9] : surface });
    label(`${id}-kart`, id, kart, 16, { width: gp.desktopRules ? "40%" : "50%" });
    label(`${id}-round`, id, round, 16, { width: gp.desktopRules ? "20%" : "25%" });
    label(`${id}-points`, id, total, 16, { width: gp.desktopRules ? "20%" : "25%" });
    if (gp.desktopRules) label(`${id}-time`, id, time, 16, { width: "20%" });
  };
  if (standings.length) {
    row("gp-columns", completed ? tr("Final Standings", "最终排名") : tr("Standings", "总排名"), tr("Last Round", "上一站"), tr("Total Points", "总积分"), tr("Overall Time", "累计用时"));
    let rank = 1;
    standings.forEach((standing, index) => {
      const prior = standings[index - 1];
      if (prior && (prior.points !== standing.points || (gp.desktopRules ? prior.totalTime !== standing.totalTime : prior.wins !== standing.wins))) rank = index + 1;
      const kart = trackData.karts.find((entry) => entry.id === standing.kartId)!;
      const player = standing.id === session.race.player.id;
      row(`gp-standing-${index}`, `${rank}. ${kart.name}${player ? tr(" (You)", "（你）") : ""}`, `+${standing.lastPoints}`, `${standing.points}`, formatTime(standing.totalTime), player);
    });
  }
  if (ready) label("resource-status", "gp-panel", session.resourceText, 14, { position: "absolute", left: 12, bottom: 58 });
  if (!ready && session.scoreSaveFailed) label("gp-score-error", "gp-panel", tr("Could not save the score", "成绩保存失败"), 16, { position: "absolute", left: 12, bottom: 58 });
  else if (completed && session.scoreRank) label("gp-score-rank", "gp-panel", tr(`Leaderboard · #${session.scoreRank}`, `排行榜 · 第 ${session.scoreRank} 名`), 16, { position: "absolute", left: 12, bottom: 58 });
  if (!ready && session.cupSaveFailed) button("gp-save-retry", "gp-panel", tr("Retry saving Grand Prix", "重试保存大奖赛"),
    () => { session.saveGrandPrix(); changed(); }, { position: "absolute", right: 12, bottom: 55, width: Math.floor((width - 34) / 2), height: 40 });
  const leave = () => { session.leaveGrandPrix(); changed(); };
  const footer = { position: "absolute", bottom: 8, width: Math.floor((width - 34) / 2), height: 44, padding: 4 };
  button("gp-exit", "gp-panel", completed ? tr("Back to Grand Prix", "返回大奖赛") : tr("Leave Grand Prix", "退出大奖赛"), leave, { ...footer, left: 12 });
  if (completed) return "gp-exit";
  button("gp-continue", "gp-panel", ready ? tr("Start Round", "开始本站") : tr("Next Round", "下一站"), () => {
    if (!ready) gp.nextRound();
    session.screen = "gp-ready";
    start();
  }, { ...footer, right: 12 });
  return "gp-continue";
}
function mountStoryResult(session: PcSession, layout: Layout, changed: () => void, start: () => void): string {
  const chapter = session.storyChapter!, result = session.storyResult, next = session.nextStoryChapter;
  const width = layout.width - layout.left - layout.right, height = layout.height - layout.top - layout.bottom;
  const complete = result?.passed && !next;
  const title = complete ? tr("Season complete", "赛季完成")
    : result?.passed ? tr("Challenge complete", "挑战成功") : tr("Challenge not completed", "挑战未完成");
  node("story-result", "root", { position: "absolute", left: layout.left, top: layout.top, width, height, padding: 12,
    background: [0.06, 0.09, 0.14, 0.96], borderRadius: 14, flexDirection: "column", alignItems: "center", justifyContent: "space-between" });
  label("story-result-title", "story-result", title, layout.mobile ? 25 : 36);
  label("story-result-chapter", "story-result", tr(...chapter.title), 21);
  label("story-result-goal", "story-result", storyGoal(chapter), 18);
  if (result) {
    const time = formatTime(result.seconds);
    const outcome = chapter.goal.mode === "time-trial" ? time : tr(`Place ${result.position} · ${time}`, `第 ${result.position} 名 · ${time}`);
    label("story-result-outcome", "story-result", outcome, 23);
  }
  if (session.storySaveFailed) label("story-result-save-warning", "story-result",
    tr("Story progress could not be saved.", "未能保存故事进度。"), 14);
  node("story-result-actions", "story-result", { width: "100%", height: 50, flexDirection: "row", gap: 8 });
  const count = 2 + Number(!!next) + Number(session.storySaveFailed);
  const spec = { width: (width - 24 - (count - 1) * 8) / count, height: 48, padding: 4 };
  button("story-result-retry", "story-result-actions", tr("Retry Challenge", "重试挑战"), start, spec);
  button("story-result-back", "story-result-actions", tr("Chapters", "返回章节"), () => { session.returnToStory(); changed(); }, spec);
  if (next) button("story-result-next", "story-result-actions", tr("Next Chapter", "下一章"), () => { session.selectStoryChapter(next.id); changed(); }, spec);
  if (session.storySaveFailed) button("story-result-save", "story-result-actions", tr("Retry Save", "重试保存"), () => { session.saveStoryProgress(); changed(); }, spec);
  if (!layout.mobile) setRowBounds(0, { x: layout.left + 12, y: layout.top + height - 62, width: width - 24, height: 48 }, spec.width);
  return session.storySaveFailed ? "story-result-save" : next ? "story-result-next" : result?.passed ? "story-result-back" : "story-result-retry";
}
function highlight(): void {
  for (let i = 0; i < buttons.length; i++) {
    const button = buttons[i];
    if (button.field) {
      const active = i === focus || button.field.editing;
      style(button.id, { background: active ? textFieldColors.focus : textFieldColors.border });
      style(button.field.inner, { background: active ? textFieldColors.editing : textFieldColors.background });
    } else if (button.face) {
      const active = i === focus || button.face.selected;
      if (button.face.slices) for (const slice of button.face.slices) ui_set_image(slice.id, active ? slice.focused : slice.normal);
      else ui_set_image(button.face.id, active ? button.face.focused || button.face.normal : button.face.normal);
      if (button.caption) {
        const c = button.caption, channel = active && !dimensions.mobile ? 1 : 0;
        ui_set_text(c.id, c.text, c.size, channel, channel, channel, 1);
      }
    } else style(button.id, { background: i === focus ? button.focusColor ?? [0.52, 0.3, 0.045, 0.95] : button.base });
  }
}
function moveFocus(next: number): void {
  if (next === focus) return;
  focus = next; highlight(); menuSound("plopp"); focused(buttons[focus].id);
}
function advanceFocus(direction: -1 | 1): void {
  moveFocus((focus + direction + buttons.length) % buttons.length);
}
function navigate(horizontal: boolean, direction: -1 | 1): void {
  const current = buttons[focus], origin = current.bounds;
  if (horizontal && current.adjust) { current.adjust(direction); return; }
  if (!origin) { advanceFocus(direction); return; }
  const axis = horizontal ? "x" : "y", size = horizontal ? "width" : "height";
  const cross = horizontal ? "y" : "x", crossSize = horizontal ? "height" : "width";
  let nearest = focus, wrap = focus, distance = Infinity, wrapDistance = Infinity;
  for (const [index, button] of buttons.entries()) {
    const target = button.bounds;
    if (index === focus || !target || current.adjust && current.adjust === button.adjust) continue;
    const gap = direction > 0 ? target[axis] - origin[axis] - origin[size] : origin[axis] - target[axis] - target[size];
    const overlap = Math.min(origin[cross] + origin[crossSize], target[cross] + target[crossSize]) - Math.max(origin[cross], target[cross]);
    if (horizontal && overlap <= 0) continue;
    const offset = Math.abs(origin[cross] + origin[crossSize] / 2 - target[cross] - target[crossSize] / 2);
    const score = gap * (horizontal ? 1 : 10) + offset;
    if (gap >= -0.01 && score < distance) { nearest = index; distance = score; }
    if (score < wrapDistance) { wrap = index; wrapDistance = score; }
  }
  moveFocus(nearest === focus ? wrap : nearest);
}
export function pollButtons(): void {
  if (!buttons.length) return;
  const pointer = input_primary_pointer(), position = `${pointer.x}:${pointer.y}`;
  if (position !== pointerPosition && !dimensions.mobile && typeof ui_button_hovered === "function") {
    pointerPosition = position;
    const hovered = buttons.findIndex((button) => ui_button_hovered(button.id));
    if (hovered >= 0) moveFocus(hovered);
  }
  for (let i = 0; i < buttons.length; i++) if (ui_button_just_pressed(buttons[i].id)) { focus = i; menuSound("appear"); buttons[i].action(); return; }
  if (pollMenuText(menuSession, menuChanged)) return;
  if (!dimensions.mobile) {
    if (pollMenuBinding(menuSession, menuChanged)) return;
    const action = pressedMenuAction(menuSession.settings.keyboard);
    switch (action) {
      case "menuUp": navigate(false, -1); break;
      case "menuDown": navigate(false, 1); break;
      case "menuLeft": navigate(true, -1); break;
      case "menuRight": navigate(true, 1); break;
      case "menuSelect": menuSound("appear"); buttons[focus]?.action(); break;
      case "menuCancel":
        if (menuSession.screen === "main" && !menuSession.menu.dialog) buttons.find((button) => button.id === "quit")?.action();
        else { menuSession.back(); menuChanged(); }
        break;
      default:
        if (input_key_just_pressed("Tab")) advanceFocus(input_key_pressed("ShiftLeft") || input_key_pressed("ShiftRight") ? -1 : 1);
    }
    return;
  }
  const previous = input_key_just_pressed("ArrowLeft") || input_key_just_pressed("ArrowUp");
  const next = input_key_just_pressed("ArrowRight") || input_key_just_pressed("ArrowDown") || input_key_just_pressed("Tab");
  if (previous || next) advanceFocus(previous ? -1 : 1);
  if (input_key_just_pressed("Enter")) { menuSound("appear"); buttons[focus]?.action(); }
}
export function readLayout(mobile = false): Layout {
  const size = window_metrics(), safe = window_safe_area(), pointer = input_primary_pointer();
  const factor = size.height / Math.max(1, pointer.viewportHeight);
  return makeLayout(size.width, size.height, { left: safe.leftInset * factor, right: safe.rightInset * factor, top: safe.topInset * factor, bottom: safe.bottomInset * factor }, mobile);
}
export function mountHud(session: PcSession, layout: Layout, changed: () => void, start: () => void, viewScene: () => void, mobile = false,
  focusChanged: (id: string) => void = () => {}, retryResources: () => void = () => {}): void {
  const screenKey = `${session.screen}:${session.menu.page}:${session.menu.dialog?.page ?? ""}`;
  const focusedId = previousScreen === screenKey ? buttons[focus]?.id : undefined;
  ui_clear(); labels.clear(); buttons.length = 0; focus = 0; dimensions = layout; touchState = "";
  focused = focusChanged;
  menuSession = session; menuChanged = changed;
  const screen = session.screen;
  let preferredFocus = "";
  const host: MenuHost = {
    register: (button) => buttons.push(button),
    modal: () => { buttons.length = 0; focus = 0; preferredFocus = ""; },
    focus: (id) => { preferredFocus = id; },
    viewScene,
    resourceStatus: ({ x, y, width, height }) => {
      node("track-resource-status", "root", { position: "absolute", left: x, top: y, width, height, alignItems: "center", justifyContent: "center" });
      label("resource-status", "track-resource-status", session.resourceText, mobile ? 12 : 15, { maxWidth: "100%", background: [0, 0, 0, 0.6], borderRadius: 5, padding: 3 });
    },
  };
  const finish = () => {
    const wanted = focusedId ?? preferredFocus, index = buttons.findIndex((button) => button.id === wanted);
    if (index >= 0) focus = index;
    previousScreen = `${session.screen}:${session.menu.page}:${session.menu.dialog?.page ?? ""}`; highlight(); performanceLabel();
  };
  node("root", "", { width: "100%", height: "100%", position: "absolute" });
  const act = (action: () => void) => () => { action(); changed(); };
  const back = act(() => session.back());
  if (screen === "downloading") {
    image("menu-background", "root", "ui/background.jpg", { position: "absolute", width: "100%", height: "100%", imageMode: "stretch" });
    heading(tr("Preparing game resources", "正在准备游戏资源"), ""); centeredPanel("download-panel");
    label("resource-status", "download-panel", session.resourceText, 20);
    button("download-retry", "download-panel", tr("Retry", "重试"), start, { height: 48 });
    button("download-back", "download-panel", tr("Back", "返回"), back, { height: 48 });
    finish(); return;
  }
  if (screen === "scene-loading") {
    node("scene-loading-cover", "root", { position: "absolute", width: "100%", height: "100%", background: mobile ? [0.05, 0.09, 0.14, 1] : [0.055, 0.055, 0.055, 1] });
    heading(tr("Loading Track", "正在加载地图"), "");
    button("scene-loading-back", "root", tr("Back", "返回"), back, { position: "absolute", left: layout.left, bottom: layout.bottom, width: 110, height: 48 });
    finish(); return;
  }
  if (screen === "scene-preview") {
    button("scene-back", "root", tr("Back", "返回"), back, { position: "absolute", left: layout.left, top: layout.top, height: 48 });
    label("scene-name", "root", sourceText(session.menu.selectedTrack.name), 20, { position: "absolute", top: layout.top, right: layout.right, padding: 8, borderRadius: 8, background: panel });
    finish(); return;
  }
  const racing = screen === "race" || screen === "paused" || screen === "finished" || (screen === "options" || screen === "help") && session.returnScreen === "paused";
  if (!racing && screen !== "kart" && screen !== "main") {
    if (screen === "track-info") node("track-detail-cover", "root", { position: "absolute", width: "100%", height: "100%", background: [0.05, 0.09, 0.14, 1] });
    image("menu-background", "root", "ui/background.jpg", { position: "absolute", width: "100%", height: "100%", imageMode: "stretch" });
  } else if (racing && (!mobile || screen === "race")) mountRaceHud(session, layout, mobile, changed);
  if (screen === "race") { performanceLabel(); updateHud(session); return; }
  if (racing) node("shade", "root", { position: "absolute", width: "100%", height: "100%", background: [0, 0.01, 0.02, 0.65] });
  if (screen !== "main" && mountSourceMenu(session, layout, host, changed, start)) { finish(); return; }
  if (screen === "main") {
    mountMainMenu(session, act, layout, retryResources);
    preferredFocus = "singleplayer";
    if (session.menu.dialog) mountSourceMenu(session, layout, host, changed, start);
  } else if (screen === "paused") {
    mountPauseMenu(session, layout, changed, start);
  } else if (session.storyChapter && screen === "finished") {
    preferredFocus = mountStoryResult(session, layout, changed, start);
  } else if (session.grandPrix && (screen === "finished" || screen === "gp-ready")) {
    preferredFocus = mountGrandPrix(session, layout, changed, start);
  } else if (screen === "finished") {
    mountRaceResults(session, layout, changed, start);
    preferredFocus = "race-again";
  } else if (screen === "notice") {
    heading(session.noticeTitle, ""); centeredPanel("notice-panel");
    label("notice-text", "notice-panel", session.noticeText, 22);
    button("notice-done", "notice-panel", tr("Back", "返回"), back, { height: 48 });
  }
  if (!["main", "paused", "finished", "gp-ready"].includes(screen)) button("back", "root", tr("Back", "返回"), back, { position: "absolute", left: 18, top: 18, width: 110, height: 60 });
  finish();
}
function performanceLabel(): void {
  const placement = menuSession.screen === "kart" ? { left: "55%", top: "14%" } : { left: "40%", bottom: 6 };
  label("performance", "root", "", 14, { position: "absolute", ...placement, display: "none", background: [0, 0, 0, 0.65] });
}
export function updateResourceStatus(value: string, homeStatus: "" | "loading" | "error" = ""): void {
  if (menuSession.screen === "main") {
    const state = homeStatus || "ready";
    if (labels.get("resource-status-row") !== state) {
      style("resource-status-row", { display: homeStatus ? "flex" : "none", background: homeStatus === "error" ? [0.30, 0.13, 0.10, 1] : homeSurface, borderRadius: 8 });
      labels.set("resource-status-row", state);
    }
  }
  setLabel("resource-status", value, menuSession.screen === "downloading" ? 20 : dimensions.mobile ? 12 : 15);
}
export function updatePerformance(metrics: FrameMetrics | null, visible: boolean): void {
  style("performance", { display: visible && metrics ? "flex" : "none" });
  if (metrics) setLabel("performance", `FPS ${metrics.fps.toFixed(1)}  |  ${tr("Script", "脚本")} ${metrics.scriptMeanMs.toFixed(1)} ms  |  P95 ${metrics.frameP95Ms.toFixed(0)} ms  [F3]`, 14);
}

function mountRaceHud(session: PcSession, layout: Layout, mobile: boolean, changed: () => void): void {
  const { mapSize, mapLeft, mapBottom, mapVisible, speedUnit: unit, speedBottom } = raceHudLayout(layout, session.settings.minimap);
  label("time", "root", "", 25, { position: "absolute", top: layout.top, left: "45%" });
  if (session.grandPrix) label("gp-race-round", "root", `${tr("Round", "站次")} ${session.grandPrix.roundIndex + 1} / ${session.grandPrix.rounds.length}`, 14, { position: "absolute", top: layout.top + 31, left: "45%" });
  if (session.storyChapter) label("story-race-goal", "root", storyGoal(session.storyChapter), 14,
    { position: "absolute", top: layout.top + 29, left: "45%", background: [0.03, 0.04, 0.07, 0.8], padding: 3, borderRadius: 4 });
  image("lap-flag", "root", "ui/lap_flag.png", { position: "absolute", top: layout.top, right: layout.right + 115, width: 42, height: 42 });
  label("lap", "root", "", 30, { position: "absolute", top: layout.top + 3, right: layout.right });
  label("status", "root", "", 48, { position: "absolute", top: "30%", left: "43%" });
  if (session.race.options.desktopStart) label("start-penalty", "root", "", 24,
    { position: "absolute", top: "41%", left: "43%" });
  image("item-icon", "root", "ui/power.png", { position: "absolute", top: layout.top, left: "34%", width: 48, height: 48 });
  label("item-hint", "root", "", 16, { position: "absolute", top: layout.top + 50, left: "32%" });
  if (session.race.options.desktopItems) {
    label("powerup-effect", "root", "", 15, { position: "absolute", top: layout.top + 75, left: "32%" });
    if (session.race.powerups) image("blocked-view", "root", "ui/source/gui/icons/plunger-icon.png",
      { position: "absolute", top: "29%", left: "36%", width: "28%", height: "42%", display: "none" });
  }
  node("positions", "root", { position: "absolute", top: layout.top + (mobile ? 0 : 12), left: layout.left, flexDirection: mobile ? "row" : "column", gap: mobile ? 4 : 8 });
  for (let i = 0; i < session.race.racers.length; i++) {
    node(`position-${i}`, "positions", { flexDirection: "row", alignItems: "center", gap: 8, padding: 5, borderRadius: 10, background: [0, 0.01, 0.02, 0.5] });
    label(`position-number-${i}`, `position-${i}`, `${i + 1}`, mobile ? 16 : 23);
    image(`position-icon-${i}`, `position-${i}`, trackData.karts[0].icon, { width: mobile ? 26 : 36, height: mobile ? 26 : 36 });
    if (!mobile) label(`position-name-${i}`, `position-${i}`, "", 17);
  }
  if (mapVisible) {
    image("map", "root", resources.path(session.course.minimap.image), { position: "absolute", left: mapLeft, bottom: mapBottom, width: mapSize, height: mapSize });
    for (const racer of session.race.racers) image(`map-${racer.id}`, "root", trackData.karts.find((kart) => kart.id === racer.kartId)!.icon, { position: "absolute", width: racer === session.race.player ? 22 : 16, height: racer === session.race.player ? 22 : 16 });
  }
  image("speed-meter", "root", "ui/speedback.png", { position: "absolute", right: layout.right + 28, bottom: speedBottom, width: 145 * unit, height: 145 * unit });
  label("speed", "root", "", 29, { position: "absolute", right: layout.right + 57 * unit, bottom: speedBottom + 52 * unit });
  label("speed-unit", "root", "km/h", 14, { position: "absolute", right: layout.right + 60 * unit, bottom: speedBottom + 30 * unit });
  image("nitro-bottle", "root", "ui/nitro.png", { position: "absolute", right: layout.right + 5, bottom: speedBottom + 13, width: 29 * unit, height: 40 * unit });
  node("nitro-bar", "root", { position: "absolute", right: layout.right + 5, bottom: speedBottom + 62 * unit, width: 16 * unit, height: 90 * unit, background: [0, 0.03, 0.06, 0.8], borderRadius: 6 });
  node("nitro-fill", "nitro-bar", { position: "absolute", bottom: 0, width: "100%", height: "0%", background: [0.2, 0.75, 1, 1], borderRadius: 6 });
  if (mobile && session.screen === "race") {
    const rects = touchControlRects(layout);
    for (const id of ["left", "right", "boost"] as const) {
      const { x, y, width, height } = rects[id];
      image(id, "root", touchButtonImages[id], { position: "absolute", left: x, top: y, width, height, imageTint: touchImageTint(id) });
    }
    for (const [id, name] of [["drift", tr("Brake", "刹车")], ["item", tr("Fire", "道具")], ["rescue", tr("Rescue", "救援")], ["look-back", tr("Rear", "回看")]] as const) {
      const { x, y, width, height } = rects[id], secondary = id === "rescue" || id === "look-back";
      node(id, "root", { position: "absolute", left: x, top: y, width, height, borderRadius: width / 2, background: touchBackground(id), alignItems: "center", justifyContent: "center" });
      label(`${id}-label`, id, name, secondary ? 11 : 15, { maxWidth: "95%" });
    }
    node("drift-charge", "drift", { position: "absolute", left: "15%", bottom: 8, width: "70%", height: 4, background: [0.1, 0.08, 0.04, 0.8], borderRadius: 2 });
    node("drift-charge-fill", "drift-charge", { width: "0%", height: "100%", background: [1, 0.68, 0.15, 1], borderRadius: 2 });
    button("pause", "root", "Ⅱ", () => { session.screen = "paused"; changed(); }, { position: "absolute", left: layout.left, top: layout.top + 44, width: 44, height: 44 });
  }
}
export function updateTouchControls(touch: TouchControls, layout: Layout): void {
  const state = `${touch.drifting}:${touch.boosting}:${[...touch.active].sort().join(",")}`;
  if (state === touchState) return;
  touchState = state;
  for (const id of Object.keys(touchControlRects(layout)) as TouchAction[]) {
    const active = touch.active.has(id) || id === "drift" && touch.drifting || id === "boost" && touch.boosting;
    if (hasTouchImage(id)) style(id, { imageTint: touchImageTint(id, active) });
    else style(id, { background: touchBackground(id, active) });
  }
  setLabel("drift-label", touch.drifting ? tr("Drift", "漂移") : tr("Brake", "刹车"), 15);
}
export function updateHud(session: PcSession): void {
  const race = session.race, player = race.player;
  const signal = race.startSignal;
  const signalText = signal === "ready" ? tr("Ready!", "预备！") : signal === "set" ? tr("Set!", "准备！")
    : signal === "go" ? tr("GO!", "开始！") : "";
  setLabel("lap", `${Math.min(race.laps, race.completedLaps(player) + 1)} / ${race.laps}`, 30);
  setLabel("time", formatTime(player.finishedAt ?? race.elapsed), 25);
  setLabel("speed", `${Math.round(Math.abs(player.speed) * 3.6)}`, 29);
  setLabel("status", race.phase === "finishing" ? tr("Finish!", "冲线！") : race.showLastLap ? tr("Final lap!", "最后一圈！")
    : race.phase === "countdown" || signal === "go" && race.options.desktopStart ? signalText
    : !race.options.desktopStart && player.falseStart && race.elapsed < 1 ? tr("False start!", "抢跑！")
    : player.offRoad > 0.3 ? tr("Off Road", "驶离赛道")
    : player.driftCharge >= 1 ? tr("Turbo Ready", "加速就绪") : signalText, 48);
  if (race.options.desktopStart) {
    const penalty = player.falseStart && (race.phase === "countdown" || race.startPenaltyActive);
    setLabel("start-penalty", penalty ? tr("False start · 1 s penalty", "抢跑 · 罚时 1 秒") : "", 24);
  }
  const item = player.powerup?.kind ?? (player.zipperCount > 0 ? "zipper" : player.item ? "banana" : undefined);
  const count = player.powerup?.count ?? player.zipperCount;
  const itemLabels = {
    zipper: tr("Zipper", "加速"), banana: tr("Banana", "香蕉"), bowling: tr("Bowling ball", "保龄球"),
    bubblegum: tr("Bubblegum", "泡泡糖"), parachute: tr("Parachute", "降落伞"),
    switch: tr("Switch", "道具交换"), swatter: tr("Swatter", "拍子"), anvil: tr("Anvil", "铁砧"),
    cake: tr("Cake", "蛋糕"), plunger: tr("Plunger", "吸盘"), rubberBall: tr("Rubber ball", "橡胶球"),
  };
  const itemIcons = {
    zipper: "ui/zipper_collect.png", banana: "ui/banana.png", bowling: "ui/source/gui/icons/bowling-icon.png",
    bubblegum: "ui/source/gui/icons/bubblegum-icon.png", parachute: "ui/source/gui/icons/parachute-icon.png",
    switch: "ui/source/gui/icons/swap-icon.png", swatter: "ui/source/gui/icons/swatter-icon.png", anvil: "ui/source/gui/icons/anchor-icon.png",
    cake: "ui/source/gui/icons/cake-icon.png", plunger: "ui/source/gui/icons/plunger-icon.png", rubberBall: "ui/source/gui/icons/rubber_ball-icon.png",
  };
  const fire = keyboardKeyLabel(session.settings.keyboard.fire);
  const itemName = item === "banana" ? tr("Drop banana", "放置香蕉") : item ? itemLabels[item] : "";
  const hint = dimensions.mobile ? player.zipperCount > 0 ? `${tr("Fire: zipper", "道具：加速")} ×${player.zipperCount}`
    : player.item ? tr("Fire: banana", "道具：香蕉") : ""
    : item ? `${fire}: ${itemName}${count ? ` ×${count}` : ""}` : "";
  setLabel("item-hint", hint, 16);
  style("item-icon", { display: item ? "flex" : "none" });
  const itemPath = item ? itemIcons[item] : "ui/power.png";
  if (labels.get("item-icon") !== itemPath) { ui_set_image("item-icon", itemPath); labels.set("item-icon", itemPath); }
  if (race.powerups) style("blocked-view", { display: player.blockedTime > 0 ? "flex" : "none" });
  if (race.options.desktopItems) setLabel("powerup-effect", [
    player.bombTime > 0 ? tr(`Bomb · ${Math.ceil(player.bombTime)} s`, `炸弹 · ${Math.ceil(player.bombTime)} 秒`) : "",
    player.pullTime > 0 ? tr("Pulled forward", "牵引中") : "",
    player.shieldTime > 0 ? tr(`Shield · ${Math.ceil(player.shieldTime)} s`, `护盾 · ${Math.ceil(player.shieldTime)} 秒`) : "",
    player.gumTime > 0 || player.parachuteTime > 0 || player.anvilTime > 0 || player.squashTime > 0 ? tr("Slowed", "减速中") : "",
    player.swatterTime > 0 ? tr(`Swatter · ${Math.ceil(player.swatterTime)} s`, `拍子 · ${Math.ceil(player.swatterTime)} 秒`) : "",
  ].filter(Boolean).join(" · "), 15);
  style("nitro-fill", { height: `${player.nitro / nitroCapacity * 100}%` });
  if (dimensions.mobile && session.screen === "race") {
    style("drift-charge-fill", { width: `${Math.min(1, player.driftCharge / 3) * 100}%`, background: player.driftCharge >= 1 ? [1, 0.85, 0.2, 1] : [1, 0.5, 0.15, 1] });
  }
  const ranking = race.ranking;
  for (let i = 0; i < ranking.length; i++) {
    const kart = trackData.karts.find((kart) => kart.id === ranking[i].kartId)!;
    if (!dimensions.mobile) setLabel(`position-name-${i}`, `${kart.name}${ranking[i] === player ? tr(" · You", " · 你") : ""}`, 17);
    const key = `position-icon-${i}`;
    if (labels.get(key) !== kart.icon) { ui_set_image(key, kart.icon); labels.set(key, kart.icon); }
  }
  const { mapSize: size, mapLeft, mapBottom, mapVisible } = raceHudLayout(dimensions, session.settings.minimap);
  if (!mapVisible) return;
  for (const racer of race.racers) {
    const iconSize = racer === player ? 22 : 16;
    const left = mapLeft + (racer.x - session.course.minimap.minX) / session.course.minimap.size * size - iconSize / 2;
    const bottom = mapBottom + (1 - (racer.z - session.course.minimap.minZ) / session.course.minimap.size) * size - iconSize / 2;
    style(`map-${racer.id}`, { left, bottom });
  }
}
