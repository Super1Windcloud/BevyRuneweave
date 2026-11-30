import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { bakePrimitive, parseXml, visitSceneModels, xyz, type XmlNode } from "./scene-source.ts";
import { readSpm, type SpmMesh, type SpmPrimitive } from "./spm.ts";

const kinds = ["small-nitro", "big-nitro", "banana", "item"] as const;
const up = [0, 1, 0];
const minus = (a: readonly number[], b: readonly number[]) => a.map((component, axis) => component - b[axis]);
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: readonly number[], b: readonly number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function unit(vector: number[]): number[] {
  const length = Math.hypot(...vector);
  return length > 1e-9 ? vector.map((component) => component / length) : up;
}

interface Quad { points: number[][]; bottom: number; top: number; normal: number[]; }
export function readRoadQuads(document: XmlNode): Quad[] {
  const quads: Quad[] = [];
  let minHeight = -1, maxHeight = 5;
  for (const { tag, attributes } of document.children) {
    if (tag === "height-testing") {
      minHeight = Number(attributes.min ?? minHeight); maxHeight = Number(attributes.max ?? maxHeight);
    }
    if (tag !== "quad") continue;
    const points = [0, 1, 2, 3].map((index) => {
      const value = attributes[`p${index}`];
      if (!value.includes(":")) { const [x, y, z] = xyz(value); return [x, y, -z]; }
      const [quad, point] = value.split(":").map(Number);
      if (!quads[quad]?.points[point]) throw new Error(`Invalid quad reference: ${value}`);
      return quads[quad].points[point];
    });
    const [a, b, c, d] = points;
    const first = cross(minus(b, a), minus(c, a)), second = cross(minus(c, a), minus(d, a));
    const normal = unit(first.map((value, axis) => value + second[axis]));
    const heights = points.map((point) => point[1]);
    quads.push({ points, bottom: Math.min(...heights) + minHeight, top: Math.max(...heights) + maxHeight, normal });
  }
  return quads;
}

function roadNormal(position: number[], quads: readonly Quad[]): number[] {
  for (const { points, bottom, top, normal } of quads) {
    if (position[1] < bottom || position[1] > top) continue;
    const sides = points.map((a, i) => {
      const b = points[(i + 1) % points.length];
      return (b[0] - a[0]) * (position[2] - a[2]) - (b[2] - a[2]) * (position[0] - a[0]);
    });
    if (sides.every((side) => side >= -1e-6) || sides.every((side) => side <= 1e-6)) return normal;
  }
  return up;
}

interface DropRay { origin: number[]; direction: number[]; distance: number; normal: number[]; }
function rayNearMesh(ray: DropRay, min: number[], max: number[]): boolean {
  let near = 0, far = ray.distance;
  for (let axis = 0; axis < 3; axis++) {
    const direction = ray.direction[axis], start = ray.origin[axis];
    if (Math.abs(direction) < 1e-9) {
      if (start < min[axis] || start > max[axis]) return false;
      continue;
    }
    const first = (min[axis] - start) / direction, last = (max[axis] - start) / direction;
    near = Math.max(near, Math.min(first, last));
    far = Math.min(far, Math.max(first, last));
    if (far < near) return false;
  }
  return true;
}

function dropOnPrimitive(primitive: SpmPrimitive, rays: DropRay[]): void {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  primitive.positions.forEach((value, index) => {
    const axis = index % 3;
    min[axis] = Math.min(min[axis], value); max[axis] = Math.max(max[axis], value);
  });
  const candidates = rays.filter((ray) => rayNearMesh(ray, min, max));
  if (!candidates.length) return;
  const point = (index: number) => primitive.positions.slice(index * 3, index * 3 + 3);
  for (let index = 0; index < primitive.indices.length; index += 3) {
    const [ia, ib, ic] = primitive.indices.slice(index, index + 3);
    const a = point(ia), b = point(ib), c = point(ic), e1 = minus(b, a), e2 = minus(c, a);
    for (const ray of candidates) {
      const p = cross(ray.direction, e2), det = dot(e1, p);
      if (Math.abs(det) < 1e-8) continue;
      const s = minus(ray.origin, a), u = dot(s, p) / det;
      if (u < -1e-6 || u > 1 + 1e-6) continue;
      const q = cross(s, e1), v = dot(ray.direction, q) / det;
      if (v < -1e-6 || u + v > 1 + 1e-6) continue;
      const distance = dot(e2, q) / det;
      if (distance < 0 || distance >= ray.distance) continue;
      const normal = unit(cross(e1, e2));
      ray.distance = distance;
      ray.normal = dot(normal, ray.direction) > 0 ? normal.map((value) => -value) : normal;
    }
  }
}

/** Match Track::itemCommand's default drop, road-normal ray and explicit drop="false" override. */
export function preparePickups(source: string, track: string, scene: XmlNode, quads: readonly Quad[], read: (path: string) => Buffer) {
  const readXml = (path: string) => parseXml(read(path).toString());
  const pickups = kinds.flatMap((kind) => scene.children.filter((node) => node.tag === kind && !/^(y|true|1)$/i.test(node.attributes.ctf ?? ""))
    .map(({ attributes }) => {
      const [x, y, z] = xyz(attributes.xyz ?? `${attributes.x ?? 0} ${attributes.y ?? 1000} ${attributes.z ?? 0}`);
      const position = [x, y, -z];
      const quadNormal = roadNormal(position, quads);
      const ray: DropRay | undefined = /^(n|false|0)$/i.test(attributes.drop ?? "") ? undefined : {
        origin: position.map((component, axis) => component + quadNormal[axis] * 0.1),
        direction: quadNormal.map((component) => -component), distance: 10001, normal: up,
      };
      return { kind, position, ray };
    }));
  const rays = pickups.flatMap(({ ray }) => ray ? [ray] : []);
  if (rays.length) {
    const meshes = new Map<string, SpmMesh>(), materials = new Map<string, Map<string, Record<string, string>>>();
    const specs = (directory: string) => {
      let result = materials.get(directory);
      if (!result) {
        const path = join(directory, "materials.xml");
        result = new Map((existsSync(path) ? readXml(path).children : []).filter((node) => node.tag === "material")
          .map(({ attributes }) => [attributes.name.toLowerCase(), attributes]));
        materials.set(directory, result);
      }
      return result;
    };
    visitSceneModels(source, track, scene, readXml, "collision", (path, matrix) => {
      let mesh = meshes.get(path);
      if (!mesh) { mesh = readSpm(read(path)); meshes.set(path, mesh); }
      const local = specs(dirname(path)), trackMaterials = specs(track), shared = specs(join(source, "textures"));
      for (const primitive of mesh.primitives) {
        const name = mesh.materials[primitive.material].texture.toLowerCase(), material = local.get(name) ?? trackMaterials.get(name) ?? shared.get(name);
        if (/^(y|true|1)$/i.test(material?.ignore ?? "") || /^(y|true|1)$/i.test(material?.surface ?? "")) continue;
        dropOnPrimitive(bakePrimitive(primitive, matrix, primitive.material), rays);
      }
    });
  }
  const missed = pickups.filter(({ ray }) => ray && ray.distance > 10000).length;
  if (missed) console.warn(`${track}: ${missed} pickup rays missed the collision mesh; preserving their source positions`);
  const rounded = (values: number[]) => values.map((value) => Math.round(value * 100000) / 100000);
  return pickups.map(({ kind, position, ray }) => !ray || ray.distance > 10000 ? { kind, position } : {
    kind, position: rounded(ray.origin.map((component, axis) => component + ray.direction[axis] * ray.distance)), normal: rounded(ray.normal),
  });
}
