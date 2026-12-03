import { courseFor, courses, type Course } from "./courses.js";
import { menuData } from "./menu-data.js";
import type { Race, RaceOptions } from "./race.js";

const desktopPoints = [[0], [1, 0], [2, 1, 0], [4, 2, 1, 0]];
const mobilePoints = [5, 3, 2, 1];
export const randomGrandPrixId = "random";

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

export class GrandPrix {
  roundIndex = 0;
  completedRounds = 0;
  skippedRounds = 0;
  private standingsById = new Map<string, Standing>();

  constructor(readonly name: string, readonly rounds: readonly Course[], readonly sprint: boolean, readonly desktopRules = true, readonly id = "",
    readonly mode: RaceOptions["mode"] = "normal") {}

  get course(): Course { return this.rounds[this.roundIndex]; }
  get finished(): boolean { return this.completedRounds === this.rounds.length; }
  get standings(): Standing[] {
    return [...this.standingsById.values()].sort((a, b) => b.points - a.points || (this.desktopRules ? a.totalTime - b.totalTime : b.wins - a.wins));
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
