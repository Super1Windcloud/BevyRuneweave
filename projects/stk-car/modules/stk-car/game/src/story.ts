import { courseFor, type Course } from "./courses.js";
import { tr } from "./localization.js";
import type { Race, RaceOptions } from "./race.js";

type Copy = readonly [english: string, chinese: string];
type Goal = { mode: "time-trial"; seconds: number } | { mode: "normal"; position: number; aiCount: number };
interface ChapterDefinition {
  id: string;
  track: string;
  title: Copy;
  briefing: Copy;
  goal: Goal;
  difficulty: RaceOptions["difficulty"];
  reverse?: boolean;
}
export type StoryChapter = Omit<ChapterDefinition, "track"> & { course: Course };
export type StoryProgress = Record<string, number>;
export interface StoryResult { passed: boolean; seconds: number; position: number; }
export const storyStorageKey = "supercar-story-v1";

const chapters: ChapterDefinition[] = [
  { id: "first-lap", track: "hacienda", title: ["The First Lap", "初登赛道"],
    briefing: ["Your crew has rebuilt an old kart. Bring it back to the garage with a full lap on the clock.", "车队刚修好一辆旧卡丁车。跑完庄园的一圈，把第一份成绩带回车库。"],
    goal: { mode: "time-trial", seconds: 120 }, difficulty: 0 },
  { id: "coast-rivals", track: "lighthouse", title: ["Rivals on the Coast", "海岸对手"],
    briefing: ["Two local drivers meet you at the lighthouse. Hold your line in the rain and finish ahead of at least one of them.", "两名当地车手在灯塔等你。雨中守住路线，至少领先其中一人冲线。"],
    goal: { mode: "normal", position: 2, aiCount: 2 }, difficulty: 0 },
  { id: "mountain-clock", track: "olivermath", title: ["Against the Clock", "山路争分"],
    briefing: ["The road gets narrow above the valley. Keep your speed through the bends and reach the finish before the clock runs out.", "山谷上方的道路越来越窄。过弯时保持速度，在限时内抵达终点。"],
    goal: { mode: "time-trial", seconds: 105 }, difficulty: 1 },
  { id: "reverse-route", track: "cornfield_crossing", title: ["The Way Back", "逆向归途"],
    briefing: ["The crew has marked a return route through the fields. Follow the course in reverse and make it back in time.", "车队标出了穿过田野的回程路线。沿反向赛道出发，按时返回。"],
    goal: { mode: "time-trial", seconds: 130 }, difficulty: 1, reverse: true },
  { id: "fort-final", track: "fortmagma", title: ["The Fort Final", "堡垒决赛"],
    briefing: ["The season ends at the fort. Keep clear of the lava and cross the line first to win the final trophy.", "赛季最后一场在堡垒举行。避开熔岩，率先冲线赢下最后一座奖杯。"],
    goal: { mode: "normal", position: 1, aiCount: 2 }, difficulty: 0 },
];

export const storyChapters: readonly StoryChapter[] = chapters.map(({ track, ...chapter }) => {
  const course = courseFor(track);
  if (!course) throw new Error(`Unknown story course ${track}`);
  return { ...chapter, course };
});

export function parseStoryProgress(value: string): StoryProgress {
  const progress: StoryProgress = {};
  try {
    const data: unknown = JSON.parse(value);
    if (!data || typeof data !== "object" || Array.isArray(data)) return progress;
    for (const chapter of storyChapters) {
      const seconds = (data as Record<string, unknown>)[chapter.id];
      if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0 ||
          chapter.goal.mode === "time-trial" && seconds > chapter.goal.seconds) break;
      progress[chapter.id] = seconds;
    }
  } catch { /* A missing or invalid save starts a new story. */ }
  return progress;
}

export function storyUnlocked(chapter: StoryChapter, progress: StoryProgress): boolean {
  const index = storyChapters.indexOf(chapter);
  return index === 0 || index > 0 && progress[storyChapters[index - 1].id] !== undefined;
}

export function storyGoal(chapter: StoryChapter): string {
  const goal = chapter.goal;
  if (goal.mode === "time-trial") return tr(`Finish within ${goal.seconds}s`, `${goal.seconds} 秒内完赛`);
  return goal.position === 1 ? tr("Finish in first place", "第 1 名完赛")
    : tr(`Finish in the top ${goal.position}`, `进入前 ${goal.position} 名`);
}

export function evaluateStoryRace(chapter: StoryChapter, race: Race): StoryResult | undefined {
  const seconds = race.player.finishedAt;
  if (race.phase !== "finished" || seconds === null || !Number.isFinite(seconds) || seconds <= 0) return;
  const position = race.rank, goal = chapter.goal;
  return { passed: goal.mode === "time-trial" ? seconds <= goal.seconds : position <= goal.position, seconds, position };
}
