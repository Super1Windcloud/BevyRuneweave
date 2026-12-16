import { courseFor, courses, type Course } from "./courses.js";
import { menuData } from "./menu-data.js";
import type { Race, RaceOptions } from "./race.js";
import { trackData } from "./track-data.js";
import { cupTrackCanReverse, type CustomCup } from "./custom-cup.js";

const desktopPoints = [[0], [1, 0], [2, 1, 0], [4, 2, 1, 0]];
const mobilePoints = [5, 3, 2, 1];
export const randomGrandPrixId = "random";
export const grandPrixDirections = ["default", "forward", "reverse", "random"] as const;
export type GrandPrixDirection = typeof grandPrixDirections[number];

export function drawGrandPrixTracks(count: number, keep: readonly Course[] = []): Course[] {
  const rounds = keep.slice(0, count), available = courses.filter((course) => !rounds.includes(course));
  while (rounds.length < count && available.length) rounds.push(available.splice(Math.floor(Math.random() * available.length), 1)[0]);
  return rounds;
}

export function grandPrixCourses(id: string): Course[] {
  const tracks = menuData.grandPrix.find((event) => event.id === id)?.tracks ?? [];
  const courses = tracks.map(courseFor).filter((course) => course !== undefined);
  return courses.length === tracks.length ? courses : [];
}

interface Standing {
  id: string;
  kartId: string;
  points: number;
  wins: number;
  lastPoints: number;
  totalTime: number;
}

export const legacyCupSaveKey = (id: string): string => `supercar-cup-v1-${id}`;
export const cupSaveKey = (id: string, playerId: number, mode: RaceOptions["mode"]): string =>
  `supercar-cup-v2-${playerId}-${mode === "normal" ? "n" : "t"}-${id}`;

interface CupCheckpoint {
  tracks: string[]; reversePlan: boolean[]; completed: number; skipped: number; standings: Standing[];
  mode: RaceOptions["mode"]; direction: GrandPrixDirection; sprint: boolean;
  kartId: string; difficulty: number; aiCount: number;
  revision?: number;
}

const kartIds = new Set<string>(trackData.karts.map(({ id }) => id));
const racerIds = ["tux", "comet", "pepper", "ocean"];
const validInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

export function restoreGrandPrix(id: string, name: string, value: string, custom?: CustomCup): { cup: GrandPrix; kartId: string; difficulty: number; aiCount: number } | undefined {
  let saved: Partial<CupCheckpoint>;
  try { saved = JSON.parse(value); } catch { return undefined; }
  if (!saved || !Array.isArray(saved.tracks) || saved.tracks.length < 2 || saved.tracks.length > courses.length ||
      !validInt(saved.completed, 1, saved.tracks.length - 1) || !validInt(saved.skipped, 0, saved.completed) ||
      typeof saved.kartId !== "string" || !kartIds.has(saved.kartId) || !validInt(saved.difficulty, 0, 3) ||
      (saved.mode !== "normal" && saved.mode !== "time-trial") || !validInt(saved.aiCount, 0, 3) ||
      typeof saved.sprint !== "boolean" || !saved.direction || !grandPrixDirections.includes(saved.direction) ||
      !Array.isArray(saved.reversePlan) || saved.reversePlan.length !== saved.tracks.length || saved.reversePlan.some((reverse) => typeof reverse !== "boolean") ||
      !Array.isArray(saved.standings) || saved.standings.length !== saved.aiCount + 1) return undefined;
  const rounds = saved.tracks.map(courseFor);
  if (!rounds.every((course) => course !== undefined)) return undefined;
  const expected = custom?.rounds.map((round) => round.track) ?? grandPrixCourses(id).map((round) => round.id);
  if (id !== randomGrandPrixId && (saved.tracks.join("/") !== expected.join("/") || saved.revision !== custom?.revision)) return undefined;
  if (id === randomGrandPrixId && new Set(saved.tracks).size !== rounds.length) return undefined;
  const standings = new Map<string, Standing>();
  for (const row of saved.standings) {
    if (!row || !racerIds.slice(0, saved.aiCount + 1).includes(row.id) || standings.has(row.id) || !kartIds.has(row.kartId) ||
        !validInt(row.points, 0, saved.completed * 4) || !validInt(row.wins, 0, saved.completed) || !validInt(row.lastPoints, 0, 4) ||
        !Number.isFinite(row.totalTime) || row.totalTime < 0) return undefined;
    standings.set(row.id, row);
  }
  if (standings.get("tux")?.kartId !== saved.kartId) return undefined;
  const cup = new GrandPrix(name, rounds, saved.sprint, true, id, saved.mode, saved.direction, saved.reversePlan, custom);
  cup.restoreStandings(saved.completed, saved.skipped, standings);
  return { cup, kartId: saved.kartId, difficulty: saved.difficulty, aiCount: saved.aiCount };
}

export class GrandPrix {
  roundIndex = 0;
  completedRounds = 0;
  skippedRounds = 0;
  private standingsById = new Map<string, Standing>();
  private readonly reversed: readonly boolean[];

  constructor(readonly name: string, readonly rounds: readonly Course[], readonly sprint: boolean, readonly desktopRules = true, readonly id = "",
    readonly mode: RaceOptions["mode"] = "normal", readonly direction: GrandPrixDirection = "default", reversePlan?: readonly boolean[], readonly custom?: CustomCup) {
    const preset = menuData.grandPrix.find((event) => event.id === id);
    this.reversed = rounds.map((course, index) => cupTrackCanReverse(course.id) && (reversePlan?.[index] ??
      (direction === "reverse" || direction === "random" && Math.random() >= 0.5 || direction === "default" && (custom?.rounds[index]?.reverse ?? !!preset?.reversed?.[index]))));
  }

  get course(): Course { return this.rounds[this.roundIndex]; }
  get laps(): number { return this.sprint ? 1 : this.custom?.rounds[this.roundIndex]?.laps ?? this.course.defaultLaps; }
  get reverse(): boolean { return this.reversed[this.roundIndex] ?? false; }
  get finished(): boolean { return this.completedRounds === this.rounds.length; }
  get standings(): Standing[] {
    return [...this.standingsById.values()].sort((a, b) => b.points - a.points || (this.desktopRules ? a.totalTime - b.totalTime : b.wins - a.wins));
  }

  checkpoint(race: Race): CupCheckpoint {
    const { kartId, difficulty } = race.options;
    return { tracks: this.rounds.map(({ id }) => id), reversePlan: [...this.reversed], completed: this.completedRounds,
      skipped: this.skippedRounds, standings: [...this.standingsById.values()], mode: this.mode, direction: this.direction,
      sprint: this.sprint, kartId, difficulty, aiCount: race.racers.length - 1, revision: this.custom?.revision };
  }

  restoreStandings(completed: number, skipped: number, standings: Map<string, Standing>): void {
    this.roundIndex = this.completedRounds = completed;
    this.skippedRounds = skipped;
    this.standingsById = standings;
  }

  scoreRound(race: Race): void {
    if (this.completedRounds !== this.roundIndex || race.phase !== "finished") return;
    if (race.endedEarly) this.skippedRounds++;
    const points = this.desktopRules ? desktopPoints[race.racers.length - 1] : mobilePoints;
    race.ranking.forEach((racer, rank) => {
      const standing = this.standingsById.get(racer.id) ??
        { id: racer.id, kartId: racer.kartId, points: 0, wins: 0, lastPoints: 0, totalTime: 0 };
      standing.lastPoints = points[rank];
      standing.points += standing.lastPoints;
      standing.totalTime += race.resultTime(racer, rank);
      if (rank === 0) standing.wins++;
      this.standingsById.set(racer.id, standing);
    });
    this.completedRounds++;
  }

  nextRound(): void {
    if (this.completedRounds === this.roundIndex + 1 && !this.finished) this.roundIndex++;
  }
}
