import { parseStoryProgress, type StoryProgress } from "./story.js";

export const profileStorageKey = "supercar-profiles-v1";
export const maxProfiles = 64;
export interface PlayerProfile { id: number; name: string; story: StoryProgress; }

export function parseProfiles(value: string): { profiles: PlayerProfile[]; player: number; nextId: number } | undefined {
  try {
    const save: unknown = JSON.parse(value);
    if (!save || typeof save !== "object" || !("profiles" in save) || !("player" in save)) return undefined;
    const { profiles, player } = save;
    if (!Array.isArray(profiles) || profiles.length < 1 || profiles.length > maxProfiles ||
        typeof player !== "number" || !Number.isInteger(player) || player < 0 || player >= profiles.length) return undefined;
    const parsed: PlayerProfile[] = [];
    // The old shared cup belongs to the selected player at migration time.
    const legacy = !("nextId" in save) && profiles.every(profile => profile?.id === undefined);
    const nextId = legacy ? profiles.length + 1 : "nextId" in save ? save.nextId : undefined;
    if (typeof nextId !== "number" || !Number.isSafeInteger(nextId)) return undefined;
    const ids = new Set<number>();
    let otherId = 2;
    for (const [index, profile] of profiles.entries()) {
      if (typeof profile?.name !== "string" || !profile.name.trim() || profile.name.length > 32) return undefined;
      const id = legacy ? index === player ? 1 : otherId++ : profile.id;
      if (!Number.isSafeInteger(id) || id < 1 || id >= nextId || ids.has(id)) return undefined;
      ids.add(id);
      parsed.push({ id, name: profile.name, story: parseStoryProgress(JSON.stringify(profile.story ?? {})) });
    }
    return { profiles: parsed, player, nextId };
  } catch { return undefined; }
}
