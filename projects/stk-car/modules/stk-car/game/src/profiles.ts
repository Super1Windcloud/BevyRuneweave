import { parseStoryProgress, type StoryProgress } from "./story.js";

export const profileStorageKey = "supercar-profiles-v1";
export const maxProfiles = 64;
export interface PlayerProfile { name: string; story: StoryProgress; }

export function parseProfiles(value: string): { profiles: PlayerProfile[]; player: number } | undefined {
  try {
    const save: unknown = JSON.parse(value);
    if (!save || typeof save !== "object" || !("profiles" in save) || !("player" in save)) return undefined;
    const { profiles, player } = save;
    if (!Array.isArray(profiles) || profiles.length < 1 || profiles.length > maxProfiles ||
        typeof player !== "number" || !Number.isInteger(player) || player < 0 || player >= profiles.length) return undefined;
    const parsed: PlayerProfile[] = [];
    for (const profile of profiles) {
      if (typeof profile?.name !== "string" || !profile.name.trim() || profile.name.length > 32) return undefined;
      parsed.push({ name: profile.name, story: parseStoryProgress(JSON.stringify(profile.story ?? {})) });
    }
    return { profiles: parsed, player };
  } catch { return undefined; }
}
