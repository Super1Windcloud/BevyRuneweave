import { courseFor } from "./courses.js";
import { menuData } from "./menu-data.js";

export const customCupStorageKey = "supercar-custom-cups-v1";
export const maxCustomCups = 24;
export const maxCupRounds = 20;

export interface CupRound { track: string; laps: number; reverse: boolean; }
export interface CustomCup { id: string; name: string; revision: number; rounds: CupRound[]; }
export interface CustomCups { nextId: number; cups: CustomCup[]; }

const reversible = new Set(menuData.tracks.filter(({ reverse }) => reverse).map(({ id }) => id));
export function cupTrackCanReverse(id: string): boolean { return reversible.has(id); }

export function validCupRounds(rounds: readonly CupRound[]): boolean {
  return rounds.length >= 2 && rounds.length <= maxCupRounds && rounds.every((round) => round &&
    typeof round.track === "string" && !!courseFor(round.track) && Number.isInteger(round.laps) && round.laps >= 1 && round.laps <= 20 &&
    typeof round.reverse === "boolean" && (!round.reverse || cupTrackCanReverse(round.track)));
}

export function parseCustomCups(value: string): CustomCups | undefined {
  let saved: Partial<CustomCups>;
  try { saved = JSON.parse(value); } catch { return undefined; }
  if (!saved || typeof saved.nextId !== "number" || !Number.isSafeInteger(saved.nextId) || saved.nextId < 1 ||
    !Array.isArray(saved.cups) || saved.cups.length > maxCustomCups) return undefined;
  const ids = new Set<string>();
  const cups = [];
  for (const cup of saved.cups) {
    if (!cup || typeof cup.id !== "string" || !/^local-[1-9]\d*$/.test(cup.id) || ids.has(cup.id) ||
      Number(cup.id.slice(6)) >= saved.nextId || typeof cup.name !== "string" || !cup.name.trim() || cup.name.length > 32 ||
      !Number.isSafeInteger(cup.revision) || cup.revision < 1 || !Array.isArray(cup.rounds) || !validCupRounds(cup.rounds)) return undefined;
    ids.add(cup.id);
    const rounds = cup.rounds.map(({ track, laps, reverse }) => ({ track, laps, reverse }));
    cups.push({ id: cup.id, name: cup.name, revision: cup.revision, rounds });
  }
  return { nextId: saved.nextId, cups };
}
