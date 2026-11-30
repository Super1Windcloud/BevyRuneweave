import { kartFootprint, kartVelocity, type KartContact } from "./kart-collision.js";
import { sceneWallData } from "./scene-wall-data.js";
import type { Racer } from "./race.js";
import { horizontalWallSection, type WallPoint, type WallTriangle } from "./wall-geometry.js";

type Wall = { vertices: WallTriangle; lower: number; upper: number; minX: number; maxX: number; minZ: number; maxZ: number };
const cellSize = 6;
type Position = WallPoint;

function unpack(origin: readonly number[], encoded: string): WallTriangle[] {
  const bytes = new Uint8Array(Math.floor(encoded.replace(/=+$/, "").length * 0.75));
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let value = 0, bits = 0, cursor = 0;
  for (const character of encoded) {
    if (character === "=") break;
    value = value << 6 | alphabet.indexOf(character);
    bits += 6;
    if (bits >= 8) { bits -= 8; bytes[cursor++] = value >>> bits; }
  }
  cursor = 0;
  function readUnsigned(): number {
    let result = 0, shift = 0;
    while (cursor < bytes.length && shift < 32) {
      const byte = bytes[cursor++];
      result |= (byte & 127) << shift;
      if (byte < 128) return result;
      shift += 7;
    }
    throw new Error("Invalid scene collision data");
  }
  const count = readUnsigned(), previous = [0, 0, 0], points: number[][] = [];
  for (let index = 0; index < count; index++) {
    points.push(origin.map((base, axis) => {
      const packed = readUnsigned();
      previous[axis] += packed % 2 ? -(packed + 1) / 2 : packed / 2;
      return base + previous[axis] * 0.05;
    }));
  }
  const triangles: WallTriangle[] = [];
  let first = 0;
  while (cursor < bytes.length) {
    first += readUnsigned();
    const second = first + readUnsigned(), third = second + readUnsigned();
    triangles.push([points[first], points[second], points[third]]);
  }
  return triangles;
}

function wallContact(center: Position, oldCenter: Position, radius: number, a: Position, b: Position): KartContact | undefined {
  const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
  if (length < 1e-7) return;
  const sx = dx / length, sz = dz / length, nx = -sz, nz = sx;
  const x = center.x - a.x, z = center.z - a.z;
  const projected = x * sx + z * sz;
  const side = x * nx + z * nz;
  const previousSide = (oldCenter.x - a.x) * nx + (oldCenter.z - a.z) * nz;
  if (projected >= 0 && projected <= length) {
    const sign = (Math.abs(previousSide) > 1e-7 ? previousSide : side) < 0 ? -1 : 1;
    if (Math.abs(side) >= radius) return;
    return { x: nx * sign, z: nz * sign, depth: radius - side * sign };
  }
  const endpoint = projected < 0 ? a : b;
  const ex = center.x - endpoint.x, ez = center.z - endpoint.z, distance = Math.hypot(ex, ez);
  if (distance >= radius || distance < 1e-7) return;
  return { x: ex / distance, z: ez / distance, depth: radius - distance };
}

export class SceneWalls {
  private readonly cells = new Map<string, Wall[]>();

  constructor(triangles: readonly WallTriangle[]) {
    for (const vertices of triangles) {
      const [a, b, c] = vertices;
      const wall = {
        vertices, lower: Math.min(a[1], b[1], c[1]), upper: Math.max(a[1], b[1], c[1]),
        minX: Math.min(a[0], b[0], c[0]), maxX: Math.max(a[0], b[0], c[0]),
        minZ: Math.min(a[2], b[2], c[2]), maxZ: Math.max(a[2], b[2], c[2]),
      };
      if (wall.upper <= wall.lower) continue;
      for (let x = Math.floor(wall.minX / cellSize); x <= Math.floor(wall.maxX / cellSize); x++) {
        for (let z = Math.floor(wall.minZ / cellSize); z <= Math.floor(wall.maxZ / cellSize); z++) {
          const key = `${x},${z}`, cell = this.cells.get(key);
          if (cell) cell.push(wall);
          else this.cells.set(key, [wall]);
        }
      }
    }
  }

  private contact(racer: Racer, previous: Position): KartContact | undefined {
    const body = kartFootprint(racer);
    const span = Math.max(0, body.length - body.width), radius = body.width;
    const minX = body.x - Math.abs(body.back.x) * span - radius, maxX = body.x + Math.abs(body.back.x) * span + radius;
    const minZ = body.z - Math.abs(body.back.z) * span - radius, maxZ = body.z + Math.abs(body.back.z) * span + radius;
    const dx = previous.x - racer.x, dz = previous.z - racer.z;
    const centers = [-span, span].map((offset) => ({ x: body.x + body.back.x * offset, z: body.z + body.back.z * offset }));
    let best: KartContact | undefined;
    for (let x = Math.floor(minX / cellSize); x <= Math.floor(maxX / cellSize); x++) {
      for (let z = Math.floor(minZ / cellSize); z <= Math.floor(maxZ / cellSize); z++) {
        const cell = this.cells.get(`${x},${z}`);
        if (!cell) continue;
        for (const wall of cell) {
          const lower = Math.max(wall.lower, body.bottom + 0.12), upper = Math.min(wall.upper, body.top);
          if (lower >= upper || wall.minX > maxX || wall.maxX < minX || wall.minZ > maxZ || wall.maxZ < minZ) continue;
          const [a, b] = horizontalWallSection(wall.vertices, (lower + upper) / 2);
          if (!a || !b) continue;
          for (const center of centers) {
            const hit = wallContact(center, { x: center.x + dx, z: center.z + dz }, radius, a, b);
            if (hit && (!best || hit.depth > best.depth)) best = hit;
          }
        }
      }
    }
    return best;
  }

  resolve(racer: Racer, previous: Position): number {
    let impact = 0;
    for (let contactCount = 0; contactCount < 4; contactCount++) {
      const contact = this.contact(racer, previous);
      if (!contact) break;
      const { x, z, depth } = contact;
      racer.x += x * (depth + 0.001); racer.z += z * (depth + 0.001);
      const velocity = kartVelocity(racer), normalSpeed = velocity.x * x + velocity.z * z;
      if (normalSpeed >= 0) continue;
      impact = Math.max(impact, -normalSpeed);
      const vx = velocity.x - x * normalSpeed * 1.08, vz = velocity.z - z * normalSpeed * 1.08;
      racer.speed = vx * Math.sin(racer.heading) - vz * Math.cos(racer.heading);
      racer.sideSpeed = vx * Math.cos(racer.heading) + vz * Math.sin(racer.heading);
    }
    return impact;
  }
}

let cached: { id: string; walls: SceneWalls } | undefined;
export function wallsForCourse(id: string): SceneWalls | undefined {
  const data = sceneWallData[id];
  if (!data) return;
  if (cached?.id !== id) cached = { id, walls: new SceneWalls(unpack(data.origin, data.triangles)) };
  return cached.walls;
}
