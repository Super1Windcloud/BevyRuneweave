const options = { dynamiclight: "lighting", mlaa: "fxaa", bloom: "bloom" } as const;
export interface GraphicsSettings { lighting: boolean; fxaa: boolean; bloom: boolean; }
export const defaultGraphics: GraphicsSettings = { lighting: true, fxaa: false, bloom: false };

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
