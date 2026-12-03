const options = { dynamiclight: "lighting", mlaa: "fxaa", bloom: "bloom" } as const;
export interface GraphicsSettings { lighting: boolean; fxaa: boolean; bloom: boolean; }
export const defaultGraphics: GraphicsSettings = { lighting: true, fxaa: false, bloom: false };
export const customGraphicsLevel = 8;
export const graphicsPresets = [
  { lighting: false, fxaa: false, bloom: false, shadows: 0, particles: 1 },
  { lighting: false, fxaa: false, bloom: false, shadows: 0, particles: 2 },
  { lighting: true, fxaa: false, bloom: false, shadows: 0, particles: 2 },
  { lighting: true, fxaa: true, bloom: false, shadows: 0, particles: 2 },
  { lighting: true, fxaa: true, bloom: true, shadows: 1, particles: 2 },
  { lighting: true, fxaa: true, bloom: true, shadows: 2, particles: 2 },
  { lighting: true, fxaa: true, bloom: true, shadows: 4, particles: 2 },
] as const;

export function graphicsOption(id: string): keyof GraphicsSettings | undefined {
  return Object.hasOwn(options, id) ? options[id as keyof typeof options] : undefined;
}

export function parseGraphics(value: unknown): GraphicsSettings | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { lighting, fxaa, bloom } = value as Partial<GraphicsSettings>;
  if (typeof lighting !== "boolean" || typeof fxaa !== "boolean" || typeof bloom !== "boolean") return undefined;
  return { lighting, fxaa, bloom };
}

export function applyGraphics({ lighting, fxaa, bloom }: GraphicsSettings): boolean {
  return typeof scene_set_graphics === "function" && scene_set_graphics(lighting, fxaa, bloom);
}

export function applyGraphicsPreset(level: number, previous: GraphicsSettings): GraphicsSettings | undefined {
  const preset = graphicsPresets[level - 1];
  if (!preset || typeof scene_set_shadow_quality !== "function") return undefined;
  const { shadows, lighting, fxaa, bloom } = preset;
  const graphics = { lighting, fxaa, bloom };
  if (!applyGraphics(graphics)) return undefined;
  if (scene_set_shadow_quality(shadows)) return graphics;
  applyGraphics(previous);
  return undefined;
}
