export const appTitle = "SuperCar";

export function isSourceWordmark(path: string): boolean {
  return path === "gui/icons/logo.png" || path === "gui/icons/logo_slim.png";
}

export function isSourceStoryIcon(path: string): boolean {
  return /^gui\/icons\/(menu_story(_focus)?|story_mode_book)\.png$/.test(path);
}
