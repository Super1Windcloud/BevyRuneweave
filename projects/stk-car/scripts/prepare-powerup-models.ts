import { powerupModels } from "../modules/stk-car/game/src/powerups.ts";
import { kartParticles } from "../modules/stk-car/game/src/weather.ts";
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

// Revolve a vertical profile from bottom to top. Each band has its own normal and color.
function lathe(profile: [height: number, radius: number, rgb: number][], shape = 1, depth = 1): Buffer {
  const sides = 24;
  const mesh: SpmPrimitive = { positions: [], normals: [], colors: [], uvs: [], indices: [], material: 0 };
  const curve = (v: number) => Math.sign(v) * Math.abs(v) ** shape;
  for (let i = 1; i < profile.length; i++) {
    const [y, r] = profile[i - 1], [top, radius, rgb] = profile[i];
    for (let side = 0; side < sides; side++) {
      const angle = side * Math.PI * 2 / sides, next = (side + 1) * Math.PI * 2 / sides;
      const x = curve(Math.cos(angle)), z = depth * curve(Math.sin(angle));
      const u = curve(Math.cos(next)), v = depth * curve(Math.sin(next));
      const normal = [(top - y) * (v - z), (r - radius) * (x * v - z * u), (top - y) * (x - u)];
      const length = Math.hypot(...normal), base = mesh.positions.length / 3;
      mesh.positions.push(x * r, y, z * r, x * radius, top, z * radius, u * radius, top, v * radius, u * r, y, v * r);
      for (let vertex = 0; vertex < 4; vertex++) {
        mesh.normals.push(...normal.map(value => value / length));
        mesh.colors.push((rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255, 1);
      }
      if (radius) mesh.indices.push(base, base + 1, base + 2);
      if (r) mesh.indices.push(base, base + 2, base + 3);
    }
  }
  return writeGlb({ materials: [{ texture: "", secondary: "" }], primitives: [mesh] }, name => name, new Map([["", "solid"]]));
}

/** Original racing props share the game's GLB encoding and require no external source assets. */
export function preparePowerupModels(write: (relative: string, data: Buffer) => void): void {
  write(kartParticles.boost, ellipsoid([0.075, 0.075, 0.23], lat => lat < 0.4 ? [0.6, 1, 1, 1] : [0.01, 0.5, 1, 1], "unlit"));
  write(kartParticles.sparks, ellipsoid([0.035, 0.035, 0.1], lat => lat < 0.4 ? [1, 1, 0.4, 1] : [1, 0.22, 0.01, 1], "unlit"));
  const cream = 0xffe6af, berry = 0xdd1846, steel = 0x475477, rim = 0xa9c7ed;
  write(powerupModels.cake, lathe([[-0.22, 0, 0], [-0.22, 0.39, cream], [-0.1, 0.39, 0xaf552b], [-0.04, 0.39, berry],
    [0.09, 0.39, cream], [0.14, 0.41, berry], [0.19, 0.37, 0xff99ae], [0.19, 0.08, cream], [0.29, 0.1, berry], [0.36, 0, berry]]));
  write(powerupModels.plunger, lathe([[-0.56, 0, 0], [-0.56, 0.045, cream], [0.18, 0.045, 0xdc8530],
    [0.21, 0.16, berry], [0.44, 0.32, 0xe72512], [0.51, 0.35, berry], [0.51, 0.28, 0xfb4022], [0.31, 0, 0x6d1014]]));
  write(powerupModels.anvil, lathe([[-0.3, 0, 0], [-0.3, 0.42, steel], [-0.2, 0.42, rim], [-0.12, 0.19, steel],
    [0.04, 0.19, steel], [0.19, 0.6, steel], [0.3, 0.6, rim], [0.3, 0, steel]], 0.23, 0.55));
  write(powerupModels.swatter, lathe([[0, 0, 0], [0, 0.06, steel], [1, 0.06, rim], [1.15, 0.38, 0xf95a10],
    [1.25, 0.38, 0xffbf20], [1.75, 0.38, 0xe62b14], [1.85, 0.38, 0xffbf20], [1.85, 0, steel]], 0.5, 0.2));
  write(powerupModels.rubberBall, ellipsoid([0.5, 0.5, 0.5], (lat, lon) =>
    lat === 0.5 || lon % 0.25 === 0 ? [0.03, 0.07, 0.18, 1] : [1, 0.26, 0.03, 1], "solid"));
  write(powerupModels.bomb, lathe([[-0.36, 0, 0], [-0.26, 0.26, steel], [-0.08, 0.36, steel], [0.08, 0.36, berry],
    [0.26, 0.26, steel], [0.35, 0.09, steel], [0.52, 0.045, cream], [0.59, 0.085, 0xff6712], [0.66, 0, 0xffcf36]]));
  write(powerupModels.bowling, ellipsoid([0.32, 0.32, 0.32], (latitude) => {
    if (latitude >= 0.25 && latitude <= 0.33 || latitude >= 0.67 && latitude <= 0.75) return [0.1, 0.85, 0.72, 1];
    return [0.08, 0.12, 0.24, 1];
  }, "solid"));
  write(powerupModels.bubblegum, ellipsoid([0.58, 0.09, 0.44], (_, longitude) => longitude < 0.5
    ? [0.89, 0.24, 0.55, 1] : [1, 0.42, 0.71, 1], "solid"));
  write(powerupModels.shield, ellipsoid([0.94, 0.84, 1.18], (latitude) => [0.25, 0.76, 1, latitude < 0.25 ? 0.21 : 0.11], "unlit-blend"));
}
