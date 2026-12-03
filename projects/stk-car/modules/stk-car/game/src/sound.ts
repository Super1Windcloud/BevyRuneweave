import { clamp, lastLapCueSeconds, type Racer } from "./race.js";
import type { PcSession } from "./session.js";
import { trackData } from "./track-data.js";
import { resources } from "./resources.js";

let effectVolume = 0.7, effectIndex = 0;
export function menuSound(name: string): void {
  if (effectVolume > 0) audio_play(`effect-${effectIndex++ % 12}`, `audio/sfx/${name}.ogg`, false, effectVolume);
}

/** Gameplay events select sounds; the native BMS API owns decoding, sinks and device focus. */
export class GameAudio {
  private music = "";
  private musicVolume = -1;
  private paused = false;
  private engine = false;
  private nitro = false;
  private skid = false;
  private phase = "";
  private countdown = 0;
  private race?: PcSession["race"];
  private lastLapPlayed = false;
  private lastLapVoice = false;
  private falseStart = false;
  private nitroReserve = 0;
  private item: boolean | NonNullable<Racer["powerup"]> = false;
  private stunned = false;
  private clock = 0;
  private stateClock = 0;
  private reported = "";
  reset(): void { audio_clear(); this.music = ""; this.engine = false; this.nitro = false; this.skid = false; this.phase = ""; this.clock = 0; this.race = undefined; this.lastLapVoice = false; }
  update(session: PcSession, dt: number): void {
    const { settings, race, screen } = session, player = race.player;
    effectVolume = settings.sfxVolume;
    const inRace = screen === "race" || screen === "paused" || ["options", "help"].includes(screen) && session.returnScreen === "paused";
    const paused = inRace && screen !== "race";
    const pauseChanged = this.paused !== paused;
    if (inRace && this.race !== race) {
      if (this.lastLapVoice) audio_stop("last-lap");
      this.lastLapVoice = false; this.lastLapPlayed = false;
      this.race = race; this.phase = ""; this.falseStart = false; this.item = false;
    }
    const withinCue = inRace && race.lastLapSoundAt !== undefined && race.elapsed - race.lastLapSoundAt < lastLapCueSeconds;
    if (withinCue && !this.lastLapPlayed && !paused) {
      this.lastLapPlayed = true;
      this.lastLapVoice = settings.sfxVolume > 0 && audio_play("last-lap", "audio/sfx/appear.ogg", false, settings.sfxVolume);
    }
    if (this.lastLapVoice) {
      if (!withinCue || race.phase === "finished") { audio_stop("last-lap"); this.lastLapVoice = false; }
      else if (pauseChanged) audio_update("last-lap", settings.sfxVolume, 1, paused);
    }
    let source: string = inRace ? session.course.music : trackData.audio.menu;
    if (screen === "finished") {
      const won = session.storyResult?.passed ?? (!race.endedEarly && race.rank === 1);
      source = won ? trackData.audio.result : trackData.audio.lose;
    }
    resources.ensure([source], -10);
    const music = resources.path(source);
    if (music !== this.music) {
      this.music = music; this.musicVolume = settings.musicVolume; this.paused = paused;
      if (music) { audio_play("music", music, true, settings.musicVolume); audio_update("music", settings.musicVolume, 1, paused); }
      else audio_stop("music");
    } else if (this.musicVolume !== settings.musicVolume || this.paused !== paused) {
      this.musicVolume = settings.musicVolume; this.paused = paused;
      audio_update("music", settings.musicVolume, 1, paused);
    }
    if (screen === "race") {
      const count = race.options.desktopStart ? (race.startSignal === "ready" ? 2 : 1) : Math.ceil(race.countdown);
      if (race.phase === "countdown" && (this.phase !== "countdown" || count !== this.countdown)) menuSound("pre_start_race");
      if (race.phase === "racing" && this.phase === "countdown") menuSound("start_race");
      if (race.options.desktopStart && player.falseStart && !this.falseStart) { menuSound("locked"); this.falseStart = true; }
      if (race.phase === "racing" && player.nitro > this.nitroReserve + 0.5) menuSound("energy_bar_full");
      const item = player.powerup ?? player.item;
      if (item && item !== this.item) menuSound("grab_collectable");
      const impact = player.stun > 0 || player.wallImpact > 0;
      if (impact && !this.stunned) menuSound("crash");
      this.countdown = count; this.phase = race.phase; this.nitroReserve = player.nitro; this.item = item; this.stunned = impact;
    } else if (screen === "finished" && this.phase !== "finished") { menuSound("race_finish"); this.phase = "finished"; }
    const loop = (id: "engine" | "nitro" | "skid", active: boolean, source: string, gain: number, speed: number) => {
      if (active && !this[id]) audio_play(id, `audio/sfx/${source}.ogg`, true, settings.sfxVolume * gain);
      if (!active && this[id]) audio_stop(id);
      this[id] = active;
      if (active) audio_update(id, settings.sfxVolume * gain, speed, paused);
    };
    this.clock += dt;
    if (this.clock >= 0.1 || inRace !== this.engine || pauseChanged) {
      this.clock = 0;
      loop("engine", inRace, "engine_small", 0.3, clamp(0.65 + Math.abs(player.speed) / 30, 0.65, 2));
      loop("nitro", inRace && (player.boost > 0 || player.zipperTime > 0 || !race.options.desktopStart && player.nitroActive), "nitro", 0.45, 1);
      loop("skid", inRace && player.driftCharge > 0.2, "skid", 0.3, 1);
    }
    this.stateClock += dt;
    if (this.stateClock >= 2 && typeof audio_state === "function") {
      this.stateClock = 0;
      const state = audio_state("music"), failure = `${music}:${state}`;
      if (["playing", "error", "unavailable"].includes(state) && this.reported !== failure) { console.log(`[stk-audio] ${failure}`); this.reported = failure; }
    }
  }
}
