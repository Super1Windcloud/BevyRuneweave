import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { courses, type Course } from "../modules/stk-car/game/src/courses.ts";
import { horizontalWallSection, maxRoadGrade, type WallTriangle } from "../modules/stk-car/game/src/wall-geometry.ts";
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
    specs = new Map((existsSync(file) ? readXml(file).children : []).filter((node) => node.tag === "material").map((node) => [node.attributes.name.toLowerCase(), node.attributes]));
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

function encode(faces: number[][][], verticesByKey: Map<string, number[]>): string {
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
  const previous = [0, 0, 0];
  for (const vertex of vertices) {
    vertex.forEach((value, axis) => {
      const delta = value - previous[axis];
      writeUnsigned(delta >= 0 ? delta * 2 : -delta * 2 - 1);
      previous[axis] = value;
    });
  }
  let first = 0;
  for (const [a, b, c] of triangles) {
    writeUnsigned(a - first); writeUnsigned(b - a); writeUnsigned(c - b);
    first = a;
  }
  return Buffer.from(bytes).toString("base64");
}

// Continue the exposed lip into the jump at a 1:2 grade. The static GLB
// includes the opposite direction's landing ramp, up to 3.2 m above the route.
// This taper only affects rendering and costs no look-ahead rays per frame.
function extendRampEdges(mesh: { vertices: Map<string, number[]>; faces: number[][][] }, course: Course, origin: number[]): void {
  const edges = new Map<string, number[][] | null>();
  for (const face of mesh.faces) for (const [i, a] of face.entries()) {
    const b = face[(i + 1) % 3], key = [a.join(","), b.join(",")].sort().join("|");
    edges.set(key, edges.has(key) ? null : [a, b]);
  }
  for (const edge of edges.values()) {
    if (!edge) continue;
    const [a, b] = edge, dx = b[0] - a[0], dz = b[2] - a[2], length = Math.hypot(dx, dz);
    if (!length) continue;
    // Keep shortcut lips from extending over a neighbouring lower road.
    const [x, y, z] = origin.map((base, axis) => base + (a[axis] + b[axis]) * precision / 2);
    if (!course.route.some(({ center: [cx, cy, cz], width }) =>
      Math.abs(cy - y) <= 4 && Math.hypot(cx - x, cz - z) <= width)) continue;
    const extend = ([x, y, z]: number[]) => {
      const point = [x - Math.round(8 / precision * dz / length), y - 4 / precision, z + Math.round(8 / precision * dx / length)];
      const key = point.join(",");
      if (!mesh.vertices.has(key)) mesh.vertices.set(key, point);
      return mesh.vertices.get(key)!;
    };
    const c = extend(a), d = extend(b);
    mesh.faces.push([a, b, c], [b, d, c]);
  }
}

function prepare(course: Course) {
  const track = join(source, "tracks", course.id);
  const grid = new Map<string, [number, number][]>();
  const center = new Map<string, number[][]>();
  const chutes: { point: readonly number[]; normal: number[]; width: number }[] = [];
  for (const [index, start] of course.route.entries()) {
    const end = course.route[(index + 1) % course.route.length];
    const a = start.center, b = end.center, margin = Math.max(start.width, end.width) * 0.5 + 9;
    const dx = b[0] - a[0], dz = b[2] - a[2], length = Math.hypot(dx, dz);
    const grade = (b[1] - a[1]) / length;
    if (Math.abs(grade) > maxRoadGrade) {
      const scale = Math.hypot(1, grade);
      chutes.push({ point: a, normal: [-grade * dx / length / scale, 1 / scale, -grade * dz / length / scale], width: start.width });
    }
    const samples = Math.ceil(length / 0.6);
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
  const meshPart = () => ({ vertices: new Map<string, number[]>(), faces: [] as number[][][] });
  const geometrySet = () => ({ wall: meshPart(), ground: meshPart(), reset: meshPart(),
    slow: new Map<string, ReturnType<typeof meshPart> & { maxSpeed: number; slowdown: number }>() });
  const shared = geometrySet(), forward = geometrySet(), reverse = geometrySet(), ramps = geometrySet();
  for (const mode of ["collision", "ramps"] as const) visitSceneModels(source, track, readXml(join(track, "scene.xml")), readXml, mode, (path, matrix, _category, reverseOnly) => {
    const output = mode === "ramps" ? ramps : reverseOnly === undefined ? shared : reverseOnly ? reverse : forward;
    let mesh = meshes.get(path);
    if (!mesh) { mesh = readSpm(readFileSync(path)); meshes.set(path, mesh); }
    const localSpecs = materialSpecs(join(dirname(path), "materials.xml"));
    for (const primitive of mesh.primitives) {
      const name = mesh.materials[primitive.material].texture.toLowerCase();
      const material = localSpecs.get(name) ?? trackSpecs.get(name) ?? globalSpecs.get(name);
      if (mode === "collision" && (/^(y|true|1)$/i.test(material?.ignore ?? "") || /^(y|true|1)$/i.test(material?.surface ?? ""))) continue;
      const reset = [material?.reset, material?.["falling-effect"]].some(value => /^(y|true|1)$/i.test(value ?? ""));
      const maxSpeed = Number(material?.["max-speed"] ?? 1), slowdown = Number(material?.["slowdown-time"] ?? 1);
      const speedKey = `${maxSpeed}:${slowdown}`;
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
        const horizontal = Math.hypot(nx, nz);
        // A near-vertical track section can look like a wall. Require both
        // proximity and alignment with the authored grade before accepting it.
        const ground = ny > Math.max(0.0025, horizontal / maxRoadGrade) || ny > 0.0025 && chutes.some(({ point, normal, width }) => {
          const dx = point[0] - a[0], dy = point[1] - a[1], dz = point[2] - a[2];
          const magnitude = Math.hypot(ny, horizontal);
          return Math.hypot(dx, dy, dz) <= width && nx * normal[0] + ny * normal[1] + nz * normal[2] > magnitude * 0.98 &&
            Math.abs(nx * dx + ny * dy + nz * dz) < magnitude * 0.5;
        });
        if (mode === "ramps" && (!ground || reset)) continue;
        if (!ground && (height[1] - height[0] < 0.08 || Math.abs(ny) > horizontal * 0.42 || horizontal < 0.01)) continue;
        const minX = Math.min(a[0], b[0], c[0]), maxX = Math.max(a[0], b[0], c[0]);
        const minZ = Math.min(a[2], b[2], c[2]), maxZ = Math.max(a[2], b[2], c[2]);
        const near = cellRange(minX, maxX).some((x) =>
          cellRange(minZ, maxZ).some((z) =>
            grid.get(`${x},${z}`)?.some(([bottom, top]) => bottom < height[1] && top > height[0])));
        if (!near) continue;
        // The arcade floor follows the driveline. Steps and ramp seams along it must remain traversable.
        const seam = !ground && cellRange(minX - drivelineClearance, maxX + drivelineClearance).some((x) =>
          cellRange(minZ - drivelineClearance, maxZ + drivelineClearance).some((z) =>
            center.get(`${x},${z}`)?.some((sample) =>
              sample[0] >= minX - drivelineClearance && sample[0] <= maxX + drivelineClearance &&
              sample[2] >= minZ - drivelineClearance && sample[2] <= maxZ + drivelineClearance &&
              sample[1] + 0.65 > height[0] && sample[1] + 0.2 < height[1] && blocksDriveline([a, b, c], sample))));
        if (seam) continue;
        const points = [a, b, c].map((vertex) => vertex.map((value, axis) => Math.round((value - origin[axis]) / precision)));
        const keys = points.map((point) => point.join(","));
        if (new Set(keys).size !== 3) continue;
        const kind = mode === "ramps" ? "ground" : !ground ? "wall" : reset ? "reset" : maxSpeed >= 0 && maxSpeed < 1 ? "slow" : "ground";
        const key = `${mode}:${reverseOnly}:${kind}:${[...keys].sort().join("|")}`;
        if (unique.has(key)) continue;
        unique.add(key);
        if (kind === "slow" && !output.slow.has(speedKey)) output.slow.set(speedKey, { ...meshPart(), maxSpeed, slowdown });
        const geometry = kind === "slow" ? output.slow.get(speedKey)! : output[kind];
        geometry.faces.push(points.map((point, index) => {
          const shared = geometry.vertices.get(keys[index]);
          if (shared) return shared;
          geometry.vertices.set(keys[index], point);
          return point;
        }));
      }
    }
  });
  extendRampEdges(ramps.ground, course, origin);
  const pack = (geometry: ReturnType<typeof geometrySet>) => ({
    triangles: encode(geometry.wall.faces, geometry.wall.vertices),
    ground: encode(geometry.ground.faces, geometry.ground.vertices),
    ...(geometry.reset.faces.length ? { reset: encode(geometry.reset.faces, geometry.reset.vertices) } : {}),
    ...(geometry.slow.size ? { slow: [...geometry.slow.values()].map(({ faces, vertices, maxSpeed, slowdown }) =>
      ({ maxSpeed, slowdown, ground: encode(faces, vertices) })) } : {}),
  });
  console.log(`${course.id}: ${[shared, forward, reverse].map((part) => `${part.wall.faces.length} walls/${part.ground.faces.length} ground`).join(", ")}`);
  const populated = (part: ReturnType<typeof geometrySet>) => part.wall.faces.length || part.ground.faces.length || part.reset.faces.length || part.slow.size;
  return { origin, ...pack(shared), ...ramps.ground.faces.length ? { ramps: encode(ramps.ground.faces, ramps.ground.vertices) } : {},
    ...populated(forward) ? { forward: pack(forward) } : {},
    ...populated(reverse) ? { reverse: pack(reverse) } : {} };
}

const data = Object.fromEntries(courses.map((course) => [course.id, prepare(course)]));
const output = resolve(import.meta.dirname, "../modules/stk-car/game/src/scene-wall-data.ts");
writeFileSync(output, `// Generated by npm run prepare:scene-walls. Vertex positions use delta-coded 5 cm units relative to each course origin.\ninterface Mesh { triangles: string; ground: string; reset?: string; slow?: { maxSpeed: number; slowdown: number; ground: string }[]; }\nexport const sceneWallData: Record<string, Mesh & { origin: readonly number[]; ramps?: string; forward?: Mesh; reverse?: Mesh }> = ${JSON.stringify(data, null, 2)};\n`);
