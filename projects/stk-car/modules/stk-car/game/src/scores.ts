import { courses } from "./courses.js";
import { grandPrixCourses, grandPrixDirections, type GrandPrixDirection } from "./grand-prix.js";
import { menuData } from "./menu-data.js";
import { trackData } from "./track-data.js";

export type ScoreMode = "normal" | "time-trial" | "grand-prix";
type ScoreGroup = { id: string; difficulty: number } & (
  { mode: "normal" | "time-trial"; reverse: boolean } | { mode: "grand-prix"; direction?: GrandPrixDirection }
);
export type ScoreRules = { id: string; difficulty: number; aiCount: number } & (
  { mode: "normal" | "time-trial"; laps: number; reverse: boolean } | { mode: "grand-prix"; sprint: boolean; raceMode?: "normal" | "time-trial"; direction?: GrandPrixDirection }
);
export interface ScoreEntry { seconds: number; kartId: string; player: string; }
export interface ScoreBoard { id: string; rules: ScoreRules; entries: ScoreEntry[]; }

type Storage = { read: typeof storage_read; write: typeof storage_write; remove: typeof storage_remove };
const nativeStorage: Storage = {
  read: (key) => storage_read(key),
  write: (key, value) => storage_write(key, value),
  remove: (key) => typeof storage_remove === "function" ? storage_remove(key)
    : storage_read(key).state === "missing" ? { state: "missing" } : storage_write(key, "[]"),
};
const modes = ["normal", "time-trial", "grand-prix"] as const;
const difficulties = [0, 1, 2, 3];
const scoreLimit = 5;
const kartIds = new Set<string>(trackData.karts.map((kart) => kart.id));
const groupKey = (group: ScoreGroup) => {
  const suffix = group.mode === "grand-prix" ? group.direction && group.direction !== "default" ? `-${group.direction}` : "" : group.reverse ? "-r" : "-f";
  return `scores-v1-${group.mode}-${group.id}-${group.difficulty}${suffix}`;
};
function variantFor(rules: ScoreRules): number {
  if (rules.mode !== "grand-prix") return (rules.laps - 1) * 4 + rules.aiCount;
  // Keep existing normal (0–5) and time trial (6–13) boards intact.
  const base = rules.raceMode === "time-trial" ? 6 + rules.aiCount * 2 : rules.aiCount === 0 ? 14 : (rules.aiCount - 1) * 2;
  return base + Number(rules.sprint);
}
const boardId = (group: ScoreGroup, variant: number) => `${groupKey(group)}-${variant}`;
const validInt = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

function groups(mode: ScoreMode): ScoreGroup[] {
  if (mode === "grand-prix") return menuData.grandPrix.filter((event) => grandPrixCourses(event.id).length >= 2)
    .flatMap(({ id }) => difficulties.flatMap((difficulty) => grandPrixDirections.map((direction) => ({ mode, id, difficulty, direction }))));
  return courses.flatMap(({ id }) => difficulties.flatMap((difficulty) => [false, true].map((reverse) => ({ mode, id, difficulty, reverse }))));
}

function rulesFor(group: ScoreGroup, variant: unknown): ScoreRules | undefined {
  if (group.mode === "grand-prix") {
    if (validInt(variant, 0, 5)) return { ...group, raceMode: "normal", aiCount: Math.floor(variant / 2) + 1, sprint: variant % 2 === 1 };
    if (validInt(variant, 6, 13)) return { ...group, raceMode: "time-trial", aiCount: Math.floor((variant - 6) / 2), sprint: variant % 2 === 1 };
    if (validInt(variant, 14, 15)) return { ...group, raceMode: "normal", aiCount: 0, sprint: variant === 15 };
  } else if (validInt(variant, 0, 79)) {
    return { ...group, laps: Math.floor(variant / 4) + 1, aiCount: variant % 4 };
  }
  return undefined;
}

function validField(rules: ScoreRules): boolean {
  return validInt(rules.aiCount, 0, 3) && (rules.mode === "grand-prix" || validInt(rules.laps, 1, 20));
}

function displayName(value: string): string {
  return value.replace(/[\p{Cc}\p{Cs}]/gu, "").trim().slice(0, 32).replace(/\p{Cs}$/u, "");
}

function entryFor(row: unknown): ScoreEntry | undefined {
  if (!Array.isArray(row)) return undefined;
  const [seconds, kartId, player] = row as unknown[];
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0
    || typeof kartId !== "string" || !kartIds.has(kartId) || typeof player !== "string") return undefined;
  return { seconds, kartId, player: displayName(player) };
}

/** Store a bounded group per track, mode, direction and difficulty. Listings need no separate index. */
export class ScoreStore {
  constructor(private readonly storage: Storage = nativeStorage) {}

  private readGroup(group: ScoreGroup): ScoreBoard[] | undefined {
    const stored = this.storage.read(groupKey(group));
    if (stored.state === "missing") return [];
    if (stored.state !== "ok") return undefined;
    let rows: unknown;
    try { rows = JSON.parse(stored.value); } catch { return undefined; }
    if (!Array.isArray(rows)) return undefined;
    const boards = new Map<number, ScoreBoard>();
    for (const row of rows) {
      if (!Array.isArray(row) || !Array.isArray(row[1])) continue;
      const rules = rulesFor(group, row[0]);
      if (!rules) continue;
      const variant = variantFor(rules);
      const entries = [...(boards.get(variant)?.entries ?? []),
        ...row[1].flatMap((entry: unknown) => entryFor(entry) ?? [])]
        .sort((a, b) => a.seconds - b.seconds).slice(0, scoreLimit);
      if (entries.length) boards.set(variant, { id: boardId(group, variant), rules, entries });
    }
    return [...boards.values()].sort((a, b) => variantFor(a.rules) - variantFor(b.rules));
  }

  private writeGroup(group: ScoreGroup, boards: ScoreBoard[]): boolean {
    const rows = boards.map(({ rules, entries }) => [variantFor(rules), entries.map(({ seconds, kartId, player }) => [seconds, kartId, player])]);
    return this.storage.write(groupKey(group), JSON.stringify(rows)).state === "ok";
  }

  entries(rules: ScoreRules): ScoreEntry[] {
    if (!validField(rules)) return [];
    return this.readGroup(rules)?.find((board) => board.id === boardId(rules, variantFor(rules)))?.entries ?? [];
  }

  list(mode: ScoreMode): ScoreBoard[] {
    return groups(mode).flatMap((group) => this.readGroup(group) ?? []);
  }

  record(rules: ScoreRules, entry: ScoreEntry): { best: number; rank: number; saved: boolean } {
    if (!validField(rules)) return { best: 0, rank: 0, saved: false };
    const group = this.readGroup(rules);
    if (!group) return { best: 0, rank: 0, saved: false };
    const id = boardId(rules, variantFor(rules)), board = group.find((board) => board.id === id);
    const score = entryFor([entry.seconds, entry.kartId, entry.player]);
    if (!score) return { best: board?.entries[0]?.seconds ?? 0, rank: 0, saved: false };
    const entries = [...(board?.entries ?? []), score].sort((a, b) => a.seconds - b.seconds).slice(0, scoreLimit);
    const rank = entries.indexOf(score) + 1;
    if (!rank) return { best: entries[0].seconds, rank, saved: true };
    const saved = this.writeGroup(rules, [...group.filter((board) => board.id !== id), { id, rules, entries }]);
    return { best: saved ? entries[0].seconds : board?.entries[0]?.seconds ?? 0, rank: saved ? rank : 0, saved };
  }

  remove(board: ScoreBoard): boolean {
    const group = this.readGroup(board.rules);
    if (!group) return false;
    const remaining = group.filter((entry) => entry.id !== board.id);
    if (remaining.length === group.length) return true;
    return remaining.length ? this.writeGroup(board.rules, remaining) : this.storage.remove(groupKey(board.rules)).state !== "error";
  }

  clear(): boolean {
    let saved = true;
    for (const mode of modes) for (const group of groups(mode)) {
      if (this.storage.remove(groupKey(group)).state === "error") saved = false;
    }
    return saved;
  }
}
