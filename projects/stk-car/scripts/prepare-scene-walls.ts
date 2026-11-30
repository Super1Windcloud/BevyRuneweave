import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { courses, type Course } from "../modules/stk-car/game/src/courses.ts";
import { horizontalWallSection, type WallTriangle } from "../modules/stk-car/game/src/wall-geometry.ts";
import { parseXml, transformPoint, visitSceneModels } from "./scene-source.ts";
import { readSpm, type SpmMesh } from "./spm.ts";

const source = resolve(process.argv.find((arg) => arg.startsWith("--source="))?.slice(9) ?? process.env.STK_ASSETS ?? "../stk-assets");
const gridSize = 12;
const precision = 0.05;
const drivelineClearance = 1.45;
const documents = new Map<string, ReturnType<typeof parseXml>>();
const meshes = new Map<string, SpmMesh>();
const materials = new Map<string, Map<string, Record<string, string>>>();
function readXml(path: string) {
  let document = documents.get(path);
  if (!document) { document = parseXml(readFileSync(path, "utf8")); documents.set(path, document); }
  return document;
}
function materialSpecs(file: string) {
  let specs = materials.get(file);
  if (!specs) {
    specs = new Map((existsSync(file) ? readXml(file).children : []).filter((node) => node.tag === "material").map((node) => [node.attributes.name, node.attributes]));
    materials.set(file, specs);
  }
  return specs;
}
function cellRange(min: number, max: number): number[] {
  const first = Math.floor(min / gridSize), last = Math.floor(max / gridSize);
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}
function blocksDriveline(triangle: WallTriangle, sample: number[]): boolean {
  for (const offset of [0.2, 0.42, 0.65]) {
    const [a, b] = horizontalWallSection(triangle, sample[1] + offset);
    if (!a || !b) continue;
    const dx = b.x - a.x, dz = b.z - a.z, lengthSquared = dx * dx + dz * dz;
    if (lengthSquared < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((sample[0] - a.x) * dx + (sample[2] - a.z) * dz) / lengthSquared));
    if ((sample[0] - a.x - dx * t) ** 2 + (sample[2] - a.z - dz * t) ** 2 < drivelineClearance ** 2) return true;
  }
  return false;
}

function prepare(course: Course) {
  const track = join(source, "tracks", course.id);
  const grid = new Map<string, [number, number][]>();
  const center = new Map<string, number[][]>();
  for (const [index, start] of course.route.entries()) {
    const end = course.route[(index + 1) % course.route.length];
    const a = start.center, b = end.center, margin = Math.max(start.width, end.width) * 0.5 + 9;
    const samples = Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.6);
    for (let step = 0; step < samples; step++) {
      const sample = a.map((v, axis) => v + (b[axis] - v) * step / samples);
      const key = `${Math.floor(sample[0] / gridSize)},${Math.floor(sample[2] / gridSize)}`, cell = center.get(key);
      if (cell) cell.push(sample);
      else center.set(key, [sample]);
    }
    for (const x of cellRange(Math.min(a[0], b[0]) - margin, Math.max(a[0], b[0]) + margin)) {
      for (const z of cellRange(Math.min(a[2], b[2]) - margin, Math.max(a[2], b[2]) + margin)) {
        const key = `${x},${z}`, height: [number, number] = [Math.min(a[1], b[1]) - 3, Math.max(a[1], b[1]) + 3];
        const levels = grid.get(key);
        if (levels) levels.push(height);
        else grid.set(key, [height]);
      }
    }
  }
  const origin = course.route[0].center.map(Math.round);
  const globalSpecs = materialSpecs(join(source, "textures", "materials.xml"));
  const trackSpecs = materialSpecs(join(track, "materials.xml"));
  const unique = new Set<string>();
  const verticesByKey = new Map<string, number[]>();
  const faces: number[][][] = [];
  visitSceneModels(source, track, readXml(join(track, "scene.xml")), readXml, "collision", (path, matrix) => {
    let mesh = meshes.get(path);
    if (!mesh) { mesh = readSpm(readFileSync(path)); meshes.set(path, mesh); }
    const localSpecs = materialSpecs(join(dirname(path), "materials.xml"));
    for (const primitive of mesh.primitives) {
      const name = mesh.materials[primitive.material].texture;
      const material = localSpecs.get(name) ?? trackSpecs.get(name) ?? globalSpecs.get(name);
      if (material?.ignore === "Y" || material?.surface === "Y") continue;
      const vertices: number[][] = [];
      for (let index = 0; index < primitive.positions.length; index += 3) {
        const [x, y, z] = transformPoint(matrix, [primitive.positions[index], primitive.positions[index + 1], -primitive.positions[index + 2]]);
        vertices.push([x, y, -z]);
      }
      for (let index = 0; index < primitive.indices.length; index += 3) {
        const a = vertices[primitive.indices[index]], b = vertices[primitive.indices[index + 1]], c = vertices[primitive.indices[index + 2]];
        const u = b.map((value, axis) => value - a[axis]), v = c.map((value, axis) => value - a[axis]);
        const nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0];
        const height = [Math.min(a[1], b[1], c[1]), Math.max(a[1], b[1], c[1])];
        // Preserve steep faces such as walls and rails. Drivable slopes keep their existing driveline behavior.
        if (height[1] - height[0] < 0.12 || Math.abs(ny) > Math.hypot(nx, nz) * 0.42 || Math.hypot(nx, nz) < 0.015) continue;
        const minX = Math.min(a[0], b[0], c[0]), maxX = Math.max(a[0], b[0], c[0]);
        const minZ = Math.min(a[2], b[2], c[2]), maxZ = Math.max(a[2], b[2], c[2]);
        const near = cellRange(minX, maxX).some((x) =>
          cellRange(minZ, maxZ).some((z) =>
            grid.get(`${x},${z}`)?.some(([bottom, top]) => bottom < height[1] && top > height[0])));
        if (!near) continue;
        // The arcade floor follows the driveline. Steps and ramp seams along it must remain traversable.
        const seam = cellRange(minX - drivelineClearance, maxX + drivelineClearance).some((x) =>
          cellRange(minZ - drivelineClearance, maxZ + drivelineClearance).some((z) =>
            center.get(`${x},${z}`)?.some((sample) =>
              sample[0] >= minX - drivelineClearance && sample[0] <= maxX + drivelineClearance &&
              sample[2] >= minZ - drivelineClearance && sample[2] <= maxZ + drivelineClearance &&
              sample[1] + 0.65 > height[0] && sample[1] + 0.2 < height[1] && blocksDriveline([a, b, c], sample))));
        if (seam) continue;
        const points = [a, b, c].map((vertex) => vertex.map((value, axis) => Math.round((value - origin[axis]) / precision)));
        const keys = points.map((point) => point.join(","));
        if (new Set(keys).size !== 3) continue;
        const key = [...keys].sort().join("|");
        if (unique.has(key)) continue;
        unique.add(key);
        faces.push(points.map((point, index) => {
          const shared = verticesByKey.get(keys[index]);
          if (shared) return shared;
          verticesByKey.set(keys[index], point);
          return point;
        }));
      }
    }
  });
  const vertices = [...verticesByKey.values()].sort((a, b) => a[0] - b[0] || a[2] - b[2] || a[1] - b[1]);
  const indexByPoint = new Map(vertices.map((point, index) => [point, index]));
  const triangles = faces.map((face) => face.map((point) => indexByPoint.get(point)!).sort((a, b) => a - b))
    .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const bytes: number[] = [];
  function writeUnsigned(value: number) {
    while (value >= 128) { bytes.push((value & 127) | 128); value >>>= 7; }
    bytes.push(value);
  }
  writeUnsigned(vertices.length);
  let previous = [0, 0, 0];
  for (const vertex of vertices) {
    vertex.forEach((value, axis) => {
      const delta = value - previous[axis];
      writeUnsigned(delta >= 0 ? delta * 2 : -delta * 2 - 1);
    });
    previous = vertex;
  }
  let first = 0;
  for (const [a, b, c] of triangles) {
    writeUnsigned(a - first); writeUnsigned(b - a); writeUnsigned(c - b);
    first = a;
  }
  console.log(`${course.id}: ${triangles.length} wall triangles, ${(bytes.length / 1024).toFixed(1)} KiB`);
  return { origin, triangles: Buffer.from(bytes).toString("base64") };
}

const data = Object.fromEntries(courses.map((course) => [course.id, prepare(course)]));
const output = resolve(import.meta.dirname, "../modules/stk-car/game/src/scene-wall-data.ts");
writeFileSync(output, `// Generated by npm run prepare:scene-walls. Vertex positions use delta-coded 5 cm units relative to each course origin.\nexport const sceneWallData: Record<string, { origin: readonly number[]; triangles: string }> = ${JSON.stringify(data, null, 2)};\n`);
