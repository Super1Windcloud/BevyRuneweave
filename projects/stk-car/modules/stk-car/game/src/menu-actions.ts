import { menuData } from "./menu-data.js";
import { setUiLanguage, sourceText, tr } from "./localization.js";
import { optionPages, optionTabs, trackSections } from "./menu-state.js";
import { applyDisplay, windowSizes, type PcSession, type Screen } from "./session.js";
import { courseFor, courses } from "./courses.js";
import { bindingConflict, isKeyAction, sensedKey } from "./keyboard.js";
import { resetCameraProfile } from "./camera-settings.js";
import { maxProfiles } from "./profiles.js";
import { drawGrandPrixTracks, grandPrixDirections, randomGrandPrixId } from "./grand-prix.js";

function bindingAction(session: PcSession) {
  const dialog = session.menu.dialog;
  if (dialog?.page !== "press_a_key_dialog" || !dialog.purpose?.startsWith("binding:")) return undefined;
  const action = dialog.purpose.slice("binding:".length);
  return isKeyAction(action) ? action : undefined;
}

function assignBinding(session: PcSession, key: string | null): void {
  const action = bindingAction(session);
  if (!action) return;
  session.menu.bindingKey = undefined;
  if (key && bindingConflict(session.settings.keyboard, action, key)) {
    session.menu.status = tr("This key is already assigned in this section. Try another key.", "此键已绑定到本组的其他操作，请按另一个键。");
    return;
  }
  session.settings.keyboard[action] = key;
  session.menu.close();
}

export function menuPageFor(session: PcSession): string {
  const pages: Partial<Record<Screen, string>> = { kart: "karts", setup: "race_setup", tracks: "tracks_and_gp", "track-info": "track_info" };
  return pages[session.screen] ?? session.menu.page;
}
export function menuAction(session: PcSession, id: string, changed: () => void, start: () => void, mobile = false): void {
  const m = session.menu, page = m.activePage;
  const go = (target: string, screen: Screen = "menu") => session.openMenu(target, screen);
  const popup = (target: string, title: string, purpose = "") => m.popup(target, title, purpose);
  const selectTrack = (trackId: string) => {
    const course = courseFor(trackId);
    m.track = trackId;
    if (course && session.settings.trackId !== trackId) { session.settings.trackId = trackId; session.settings.laps = course.defaultLaps; }
    if (page !== "edit_track") go("track_info", "track-info");
  };
  if (id === "back" || id === "cancel" || id === "backbtn" || id === "back_to_device_list") {
    if (id === "back_to_device_list") m.show("options_input"); else session.back();
  } else if (page === "story" && id.startsWith("challenge:")) {
    session.selectStoryChapter(id.slice("challenge:".length));
  } else if (page === "story" && id === "story-save") {
    session.saveStoryProgress();
  } else if (page === "story-challenge" && id === "story-start" && session.storyChapter) {
    start(); return;
  } else if (id.startsWith("page") && /^page[1-7]$/.test(id)) m.show(`help${id.slice(4)}`);
  else if (optionTabs.includes(id)) m.show(optionPages[optionTabs.indexOf(id)]);
  else if (id === "tab_achievements") m.show("profile_achievements");
  else if (id === "tab_friends") m.show("profile_friends");
  else if (id === "tab_settings") m.show("profile_settings");
  else if (id.startsWith("choose-")) {
    const kart = id.slice(7);
    if (!mobile && session.settings.kartId === kart) go("race_setup", "setup");
    else session.settings.kartId = kart;
  } else if (page === "karts" && id === "continue") go("race_setup", "setup");
  else if (["novice", "intermediate", "expert", "best", "supertux"].includes(id)) session.settings.difficulty = Math.min(3, ["novice", "intermediate", "expert", "best", "supertux"].indexOf(id));
  else if (id.startsWith("mode-")) {
    const mode = id.slice(5);
    const playable = mode === "normal" || mode === "time-trial";
    if (mobile && !playable) {
      popup("confirm_dialog", tr("This mode is a preview. Normal Race and Time Trial are available.", "此模式暂供预览。可选择正常比赛或竞速模式。"), "preview");
    } else {
      m.raceMode = mode;
      if (playable) session.settings.mode = mode;
      m.trackSection = "races";
      go("tracks_and_gp", "tracks");
    }
  } else if (page === "tracks_and_gp" && id.startsWith("track-section:")) {
    const section = trackSections.find((section) => section === id.slice(14));
    if (section) m.trackSection = section;
  } else if (id.startsWith("track:")) selectTrack(id.slice(6));
  else if (id.startsWith("gp:")) {
    m.grandPrix = id.slice(3);
    if (page !== "grand_prix_editor") go("gp_info");
  } else if (page === "gp_info" && id === "single-race") {
    m.trackSection = "races";
    session.back();
  } else if (page === "gp_info" && id === "reroll") {
    m.randomTracks = drawGrandPrixTracks(m.randomTracks.length);
  } else if (page === "gp_info" && id === "sprint") {
    m.grandPrixSprint = !m.grandPrixSprint;
  } else if (!mobile && page === "gp_info" && id === "direction") {
    const index = grandPrixDirections.indexOf(session.settings.grandPrixDirection ?? "default");
    session.settings.grandPrixDirection = grandPrixDirections[(index + 1) % grandPrixDirections.length];
  } else if (!mobile && page === "gp_info" && id === "resume-cup") {
    if (session.resumeGrandPrix()) start();
    else m.status = tr("This Grand Prix save could not be loaded.", "无法载入这场大奖赛存档。");
  } else if (page === "gp_info" && id === "start") {
    if (!mobile && !["normal", "time-trial"].includes(m.raceMode)) popup("confirm_dialog", tr("Choose Normal Race or Time Trial for a Grand Prix.", "请先为大奖赛选择普通赛或计时赛。"), "preview");
    else if (session.beginGrandPrix()) start();
    else popup("confirm_dialog", tr("This Grand Prix needs one local player and playable tracks.", "大奖赛需要一名本地玩家，且全部赛道须可比赛。"), "preview");
  } else if (id === "start" && page === "track_info") {
    if (courseFor(m.track)) {
      if (m.players !== 1 || !["normal", "time-trial"].includes(m.raceMode)) popup("confirm_dialog", tr("Choose Singleplayer and select Normal Race or Time Trial.", "请选择单人游戏，再选择正常比赛或竞速模式。"), "preview");
      else if ((!mobile || m.raceMode === "normal") && m.number("ai-spinner", session) > 3) popup("confirm_dialog", tr("Set AI karts to three or fewer to start the race.", "请将 AI 赛车数量设为 3 或更少，再开始比赛。"), "preview");
      else { session.settings.trackId = m.track; start(); }
    }
  } else if (id === "random_track") selectTrack(courses[Math.floor(Math.random() * courses.length)].id);
  else if (id === "rand-gp") {
    m.grandPrix = mobile ? menuData.grandPrix[0].id : randomGrandPrixId;
    if (!mobile) m.randomTracks = drawGrandPrixTracks(m.randomTracks.length || 4);
    go("gp_info");
  }
  else if (id.startsWith("group:") || id.startsWith("filter:")) { m.values[m.key("group")] = id.split(":")[1]; m.listPages = {}; }
  else if (id.startsWith("score-mode:")) { m.scoreMode = id.slice(11); }
  else if (id.startsWith("tab_") && page === "high_score_selection") {
    m.scoreMode = id;
    if (!mobile) { session.refreshScores(); m.status = ""; }
  }
  else if (id.startsWith("tab_") && page === "addons_screen") { m.values["addon-category"] = id; }
  else if (page === "options_display" && id.startsWith("resolution:")) {
    m.values.resolution = id.slice(11);
    if (mobile) m.preview(); else m.status = "";
  } else if (!mobile && page === "options_display" && id === "apply_resolution") {
    const size = windowSizes.find((candidate) => candidate === (m.values.resolution ?? session.settings.windowSize ?? windowSizes[0]));
    const fullscreen = m.checked("fullscreen", session);
    if (size && applyDisplay(size, fullscreen)) {
      session.settings.windowSize = size;
      session.settings.fullscreen = fullscreen;
      m.fullscreenDraft = undefined;
      m.status = fullscreen ? tr("Fullscreen applied.", "已切换到全屏。") : tr("Window size applied.", "已应用窗口尺寸。");
    } else m.status = fullscreen ? tr("The runtime could not switch to fullscreen.", "运行时未能切换全屏。")
      : tr("The runtime could not change the window size.", "运行时未能调整窗口尺寸。");
  }
  else if (id.startsWith("score:")) {
    if (mobile) popup("high_score_info_dialog", sourceText(m.selectedTrack.name));
    else {
      const board = m.scoreBoards.find((board) => board.id === id.slice(6));
      if (board) popup("high_score_info_dialog", tr("High Scores", "最高成绩"), board.id);
    }
  } else if (!mobile && page === "high_score_info_dialog" && m.selectedScoreBoard && id === "start") {
    if (session.prepareScoreRace(m.selectedScoreBoard.rules)) { start(); return; }
  } else if (!mobile && page === "high_score_info_dialog" && m.selectedScoreBoard && id === "remove") {
    popup("confirm_dialog", tr("Remove the scores for this race setup?", "删除该比赛设置下的成绩？"), m.selectedScoreBoard.id);
  } else if (id === "remove-all") popup("confirm_dialog", mobile ? tr("Clear high scores?", "清空最高成绩？")
    : tr("Clear the PC leaderboards?", "清空 PC 排行榜？"), "clear-scores");
  else if (id.startsWith("achievement:")) { m.achievement = Number(id.slice(12)); popup("achievement_progress_dialog", sourceText(menuData.achievements[m.achievement]?.name ?? "Achievements")); }
  else if (id.startsWith("language:")) {
    session.settings.language = id.slice(9) as typeof session.settings.language; setUiLanguage(session.settings.language);
  } else if (id.startsWith("profile:")) {
    const player = Number(id.slice(8));
    if (m.profiles[player] && player !== m.player && !session.updateProfiles(m.profiles, player))
      m.status = tr("Could not save the selected player.", "未能保存当前玩家。");
    else m.status = "";
  }
  else if (id === "new_user" || id === "rename" && ["user_screen", "user_screen_tab"].includes(page)) {
    popup("general_text_field_dialog", sourceText(id === "new_user" ? "Add player" : "Rename"), id === "new_user" ? "new-player" : "rename-player");
    m.setText("textfield", id === "new_user" ? `${tr("Player", "玩家")} ${m.profiles.length + 1}` : m.profile.name);
  } else if (id === "delete" && ["user_screen", "user_screen_tab"].includes(page)) {
    if (m.profiles.length > 1) popup("confirm_dialog", mobile ? tr("Remove this local player from the menu?", "从菜单中移除此本地玩家？")
      : tr("Delete this player and their story trophies?", "删除该玩家及其故事奖杯？"), "delete-player");
    else m.status = tr("Keep at least one local player.", "至少保留一名本地玩家。");
  }
  else if (id === "default_kart_color") { popup("custom_camera_settings", sourceText("Kart color"), "kart-color"); m.preview(); }
  else if (id === "ok" && page === "user_screen") session.back();
  else if (id === "password_reset") popup("recovery_input", sourceText("Account Recovery"));
  else if (id === "user-id") go("user_screen");
  else if (id === "register" || id === "register_button") go("register");
  else if (id === "lan") go("lan");
  else if (id === "wan") go("profile_servers");
  else if (id === "online") go("profile_friends");
  else if (id === "find_lan_server" || id === "find_wan_server") go("server_selection");
  else if (id === "create_lan_server" || id === "create_wan_server") go("create_server");
  else if (id === "quick_wan_play") { go("server_selection"); m.preview(); }
  else if (id === "enter-address") popup("enter_address_dialog", sourceText("Enter server address"));
  else if (id === "create" && page === "create_server") { go("networking_lobby"); m.preview(); }
  else if (id === "join" || id === "ok" && page === "enter_address_dialog") { m.close(); go("networking_lobby"); m.preview(); }
  else if (id === "change_password_button") popup("change_password", sourceText("Password Change"));
  else if (id === "change_email_button") { popup("general_text_field_dialog", sourceText("Email Address"), "email"); }
  else if (id === "search_button") go("user_search");
  else if (id.startsWith("tab_new_") || id === "tab_existing_online" || id === "tab_offline") m.values["account-mode"] = id;
  else if (id === "next" && page === "register") popup("registration_terms", sourceText("Terms and Agreement"));
  else if (id === "custom" && page === "options_video") popup("custom_video_settings", sourceText("Graphics Settings"));
  else if (!mobile && page === "custom_video_settings" && id === "apply" && m.shadowDraft !== undefined) {
    const level = m.shadowDraft;
    if (typeof scene_set_shadow_quality === "function" && scene_set_shadow_quality(level)) {
      session.settings.shadowQuality = level;
      m.close();
    } else m.status = tr("The runtime could not change shadow quality.", "运行时未能调整阴影画质。");
  }
  else if (id === "custom_camera") {
    popup("custom_camera_settings", sourceText("Camera Settings"));
    const camera = session.settings.camera;
    if (!mobile) m.cameraDraft = { ...camera.profiles[camera.preset] };
  } else if (page === "custom_camera_settings" && m.cameraDraft && id === "reset") {
    m.cameraDraft = resetCameraProfile(session.settings.camera);
  } else if (page === "custom_camera_settings" && m.cameraDraft && id === "apply") {
    const camera = session.settings.camera;
    camera.profiles[camera.preset] = m.cameraDraft;
    m.close();
  }
  else if (id === "device:keyboard") m.show("options_device");
  else if (id === "device:touch") go("touch_controls");
  else if (page === "touch_controls" && id === "steering-assist") session.settings.steeringAssist = !session.settings.steeringAssist;
  else if (id === "add_device" || id.startsWith("binding:")) popup("press_a_key_dialog", sourceText("Press fully and release..."), id);
  else if (id === "startTutorial") { go("help1", "help"); m.status = tr("Tutorial interface preview. Driving instructions are shown below.", "教程界面预览，驾驶说明见下方。"); }
  else if (page === "splitscreen_player_dialog" && id === "add") { m.players = Math.min(4, m.players + 1); m.status = tr(`${m.players} local players (preview)`, `${m.players} 名本地玩家（预览）`); }
  else if (page === "splitscreen_player_dialog" && id === "reset") { m.players = 2; m.preview(); }
  else if (page === "splitscreen_player_dialog" && id === "connect") { m.close(); m.preview(); }
  else if (id === "selectkart") go("karts", "kart");
  else if (id === "options") session.open("options");
  else if (id === "help") session.open("help");
  else if (id === "exit") { session.screen = "main"; m.close(); }
  else if (id === "new" && page === "grand_prix_editor" || id === "rename" && page === "grand_prix_editor") {
    popup("general_text_field_dialog", sourceText(id === "new" ? "New Grand Prix" : "Rename"), "gp-name"); m.setText("textfield", m.draftName || sourceText("New Grand Prix"));
  } else if (id === "edit" && page === "grand_prix_editor" || id === "copy" && page === "grand_prix_editor") {
    const gp = menuData.grandPrix.find((gp) => gp.id === m.grandPrix)!;
    m.draftTracks = [...gp.tracks]; m.draftName = sourceText(gp.name); go("edit_gp");
  } else if (page === "edit_gp" && id === "add") go("edit_track");
  else if (page === "edit_gp" && id === "edit") go("edit_track");
  else if (page === "edit_gp" && id === "remove") { m.draftTracks.splice(m.selectedRow, 1); m.selectedRow = Math.max(0, m.selectedRow - 1); }
  else if (page === "edit_gp" && (id === "up" || id === "down")) {
    const next = Math.max(0, Math.min(m.draftTracks.length - 1, m.selectedRow + (id === "up" ? -1 : 1)));
    [m.draftTracks[m.selectedRow], m.draftTracks[next]] = [m.draftTracks[next], m.draftTracks[m.selectedRow]]; m.selectedRow = next;
  } else if (id.startsWith("draft-row:")) m.selectedRow = Number(id.slice(10));
  else if (page === "edit_track" && id === "ok") { m.draftTracks.push(m.track); session.back(); }
  else if (page === "edit_gp" && id === "save") { m.status = tr("Draft updated for this session. Playable series use the preset track lists.", "草稿已在本次会话更新。可参赛的大奖赛使用预设赛道列表。"); }
  else if (m.dialog && id === "ok" && page === "general_text_field_dialog") {
    const name = m.text("textfield").trim().slice(0, 32), purpose = m.dialog.purpose;
    if (!name) m.status = tr("Please enter a name.", "请输入名称。");
    else if (purpose === "new-player" || purpose === "rename-player") {
      const creating = purpose === "new-player", profiles = [...m.profiles];
      const index = creating ? profiles.length : m.player;
      if (creating && index >= maxProfiles) m.status = tr("The player list is full.", "本地玩家列表已满。");
      else {
        profiles[index] = { name, story: creating ? {} : m.profile.story };
        if (session.updateProfiles(profiles, index)) m.close();
        else m.status = tr("Could not save this player.", "未能保存此玩家。");
      }
    } else if (purpose === "gp-name") { m.draftName = name; m.draftTracks = []; m.close(); go("edit_gp"); }
    else m.close();
  } else if (m.dialog && id === "confirm") {
    const purpose = m.dialog.purpose;
    if (purpose === "quit") { app_request_exit(); m.close(); }
    else if (!mobile && m.page === "high_score_selection" && (purpose === "clear-scores" || m.selectedScoreBoard)) {
      const saved = purpose === "clear-scores" ? session.scores.clear() : session.scores.remove(m.selectedScoreBoard!);
      m.close();
      session.refreshScores();
      if (!saved) m.status = tr("Some scores could not be removed. Try again.", "部分成绩删除失败，请重试。");
    }
    else if (purpose === "delete-player" && m.profiles.length > 1) {
      const saved = session.updateProfiles(m.profiles.filter((_, index) => index !== m.player), 0);
      m.close();
      if (!saved) m.status = tr("Could not delete this player.", "未能删除此玩家。");
    }
    else { m.close(); m.preview(); }
  } else if (!mobile && bindingAction(session) && (id === "assignEsc" || id === "assignNone")) assignBinding(session, id === "assignEsc" ? "Escape" : null);
  else if (m.dialog && ["apply", "accept", "assignEsc", "assignNone", "ok"].includes(id)) { m.close(); }
  else m.preview();
  changed();
}

export function pollMenuBinding(session: PcSession, changed: () => void): boolean {
  if (!bindingAction(session)) return false;
  const m = session.menu;
  if (input_key_just_pressed("Escape")) {
    m.close(); changed(); return true;
  }
  m.bindingKey ??= sensedKey();
  if (m.bindingKey && !input_key_pressed(m.bindingKey)) {
    assignBinding(session, m.bindingKey); changed();
  }
  return true;
}

export function pollMenuText(session: PcSession, changed: () => void): boolean {
  const m = session.menu;
  if (!m.editing) return false;
  if (input_key_just_pressed("Enter") || input_key_just_pressed("Escape")) { m.editing = ""; changed(); return true; }
  let value = m.text(m.editing), next = value;
  if (input_key_just_pressed("Backspace")) next = value.slice(0, -1);
  const shift = input_key_pressed("ShiftLeft") || input_key_pressed("ShiftRight");
  for (const letter of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") if (input_key_just_pressed(`Key${letter}`)) next += shift ? letter : letter.toLowerCase();
  for (const digit of "0123456789") if (input_key_just_pressed(`Digit${digit}`)) next += shift ? ")!@#$%^&*("[Number(digit)] : digit;
  for (const [code, character] of [["Space", " "], ["Period", "."], ["Minus", shift ? "_" : "-"], ["Semicolon", shift ? ":" : ";"], ["Slash", "/"]]) {
    if (input_key_just_pressed(code)) next += character;
  }
  if (next !== value) { m.setText(m.editing, next); changed(); }
  return true;
}
