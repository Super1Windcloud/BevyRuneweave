import { courseFor, type Course } from "./courses.js";
import { menuData } from "./menu-data.js";
import type { Race } from "./race.js";

const pointsByPlace = [5, 3, 2, 1];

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
}

export class GrandPrix {
  roundIndex = 0;
  completedRounds = 0;
  private standingsById = new Map<string, Standing>();

  constructor(readonly name: string, readonly rounds: readonly Course[], readonly sprint: boolean) {}

  get course(): Course { return this.rounds[this.roundIndex]; }
  get finished(): boolean { return this.completedRounds === this.rounds.length; }
  get standings(): Standing[] {
    return [...this.standingsById.values()].sort((a, b) => b.points - a.points || b.wins - a.wins);
  }

  scoreRound(race: Race): void {
    if (this.completedRounds !== this.roundIndex || race.phase !== "finished") return;
    race.ranking.forEach((racer, rank) => {
      const standing = this.standingsById.get(racer.id) ??
        { id: racer.id, kartId: racer.kartId, points: 0, wins: 0, lastPoints: 0 };
      standing.lastPoints = pointsByPlace[rank];
      standing.points += standing.lastPoints;
      if (rank === 0) standing.wins++;
      this.standingsById.set(racer.id, standing);
    });
    this.completedRounds++;
  }

  nextRound(): void {
    if (this.completedRounds === this.roundIndex + 1 && !this.finished) this.roundIndex++;
  }
}
