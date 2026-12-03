import { powerupModels } from "../modules/stk-car/game/src/powerups.ts";
import { writeGlb, type SpmPrimitive } from "./spm.ts";

function ellipsoid(radii: readonly [number, number, number], color: (latitude: number, longitude: number) => number[], shader: string): Buffer {
  const sides = 20, rings = 12;
  const primitive: SpmPrimitive = { positions: [], normals: [], colors: [], uvs: [], indices: [], material: 0 };
  for (let ring = 0; ring <= rings; ring++) {
    const theta = Math.PI * ring / rings;
    for (let side = 0; side < sides; side++) {
      const phi = Math.PI * 2 * side / sides;
      const unit = [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)];
      primitive.positions.push(...unit.map((value, axis) => value * radii[axis]));
      const normal = unit.map((value, axis) => value / radii[axis]), length = Math.hypot(...normal);
      primitive.normals.push(...normal.map((value) => value / length));
      primitive.colors.push(...color(ring / rings, side / sides));
      if (ring >= rings) continue;
      const a = ring * sides + side, b = ring * sides + (side + 1) % sides, c = a + sides, d = b + sides;
      if (ring > 0) primitive.indices.push(a, b, c);
      if (ring < rings - 1) primitive.indices.push(b, d, c);
    }
  }
  return writeGlb({ materials: [{ texture: "", secondary: "" }], primitives: [primitive] }, (name) => name, new Map([["", shader]]));
}

/** Original racing props share the game's GLB encoding and require no external source assets. */
export function preparePowerupModels(write: (relative: string, data: Buffer) => void): void {
  write(powerupModels.bowling, ellipsoid([0.32, 0.32, 0.32], (latitude) => {
    if (latitude >= 0.25 && latitude <= 0.33 || latitude >= 0.67 && latitude <= 0.75) return [0.1, 0.85, 0.72, 1];
    return [0.08, 0.12, 0.24, 1];
  }, "solid"));
  write(powerupModels.bubblegum, ellipsoid([0.58, 0.09, 0.44], (_, longitude) => longitude < 0.5
    ? [0.89, 0.24, 0.55, 1] : [1, 0.42, 0.71, 1], "solid"));
  write(powerupModels.shield, ellipsoid([0.94, 0.84, 1.18], (latitude) => [0.25, 0.76, 1, latitude < 0.25 ? 0.21 : 0.11], "unlit-blend"));
}
