import { kartFootprint, kartModelBounds, kartVelocity, type KartContact } from "./kart-collision.js";
import { sceneWallData } from "./scene-wall-data.js";
import type { Racer, Vec3 } from "./race.js";
import { clipWall, maxRoadGrade, type WallPoint, type WallTriangle } from "./wall-geometry.js";

type Bounds = { minX: number; maxX: number; minZ: number; maxZ: number };
type Wall = Bounds & { vertices: WallTriangle; lower: number; upper: number };
type Surface = { maxSpeed: number; slowdown: number };
type Ground = Bounds & Surface & { vertices: WallTriangle; inverseArea: number; slopeX: number; slopeZ: number; reset: boolean };
type Footprint = ReturnType<typeof kartFootprint>;
type WallHit = KartContact & { time: number };
const cellSize = 6;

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

function bounds([a, b, c]: WallTriangle): Bounds {
  return { minX: Math.min(a[0], b[0], c[0]), maxX: Math.max(a[0], b[0], c[0]),
    minZ: Math.min(a[2], b[2], c[2]), maxZ: Math.max(a[2], b[2], c[2]) };
}

function insert<T extends Bounds>(cells: Map<string, T[]>, item: T): void {
  for (let x = Math.floor(item.minX / cellSize); x <= Math.floor(item.maxX / cellSize); x++) {
    for (let z = Math.floor(item.minZ / cellSize); z <= Math.floor(item.maxZ / cellSize); z++) {
      const key = `${x},${z}`, cell = cells.get(key);
      if (cell) cell.push(item);
      else cells.set(key, [item]);
    }
  }
}

function sweptContact(body: Footprint, dx: number, dz: number, polygon: readonly (readonly number[])[]): WallHit | undefined {
  const axes = [body.right, body.back];
  for (const [index, a] of polygon.entries()) {
    const b = polygon[(index + 1) % polygon.length], x = a[2] - b[2], z = b[0] - a[0];
    const length = Math.hypot(x, z);
    if (length > 1e-7) axes.push({ x: x / length, z: z / length });
  }
  let entry = -Infinity, exit = Infinity, crossing: KartContact | undefined, overlap: KartContact | undefined;
  let endsInside = true;
  for (const { x, z } of axes) {
    let low = Infinity, high = -Infinity;
    for (const vertex of polygon) {
      const projection = vertex[0] * x + vertex[2] * z;
      low = Math.min(low, projection);
      high = Math.max(high, projection);
    }
    const extent = Math.abs(body.right.x * x + body.right.z * z) * body.width +
      Math.abs(body.back.x * x + body.back.z * z) * body.length;
    const end = body.x * x + body.z * z, motion = dx * x + dz * z, start = end - motion;
    low -= extent; high += extent;
    const fromLow = end - low, fromHigh = high - end;
    const depth = Math.min(fromLow, fromHigh);
    if (depth <= 0) endsInside = false;
    else if (!overlap || depth < overlap.depth) {
      const sign = fromLow < fromHigh ? -1 : 1;
      overlap = { x: x * sign, z: z * sign, depth };
    }
    if (Math.abs(motion) < 1e-7) {
      if (start <= low || start >= high) return;
      continue;
    }
    const tLow = (low - start) / motion, tHigh = (high - start) / motion;
    const enter = Math.min(tLow, tHigh);
    if (enter > entry) {
      const sign = motion > 0 ? -1 : 1;
      entry = enter;
      crossing = { x: x * sign, z: z * sign, depth: motion > 0 ? fromLow : fromHigh };
    }
    exit = Math.min(exit, Math.max(tLow, tHigh));
    if (entry > exit) return;
  }
  if (crossing && entry >= -1e-7 && entry < 1 && crossing.depth > 0) return { ...crossing, time: Math.max(0, entry) };
  if (endsInside && overlap) return { ...overlap, time: 1 };
}

export class SceneWalls {
  private readonly cells = new Map<string, Wall[]>();
  private readonly floor = new Map<string, Ground[]>();
  private readonly ramps = new Map<string, Ground[]>();

  constructor(triangles: readonly WallTriangle[], ground: readonly WallTriangle[] = [], reset: readonly WallTriangle[] = [],
    slow: readonly (Surface & { ground: readonly WallTriangle[] })[] = [], ramps: readonly WallTriangle[] = []) {
    for (const vertices of triangles) {
      const [a, b, c] = vertices;
      const wall = {
        vertices, lower: Math.min(a[1], b[1], c[1]), upper: Math.max(a[1], b[1], c[1]),
        ...bounds(vertices),
      };
      if (wall.upper <= wall.lower) continue;
      insert(this.cells, wall);
    }
    this.insertGround(ground, false);
    this.insertGround(reset, true);
    for (const part of slow) this.insertGround(part.ground, false, part.maxSpeed, part.slowdown);
    this.insertGround(ramps, false, 1, 1, this.ramps);
  }

  get hasGround(): boolean { return this.floor.size > 0; }

  private insertGround(triangles: readonly WallTriangle[], reset: boolean, maxSpeed = 1, slowdown = 1, grid = this.floor): void {
    for (const vertices of triangles) {
      const [a, b, c] = vertices;
      const ux = b[0] - a[0], uz = b[2] - a[2], vx = c[0] - a[0], vz = c[2] - a[2];
      const area = ux * vz - uz * vx;
      if (Math.abs(area) < 1e-7) continue;
      const uy = b[1] - a[1], vy = c[1] - a[1];
      insert(grid, { vertices, reset, maxSpeed, slowdown, ...bounds(vertices), inverseArea: 1 / area,
        slopeX: (uy * vz - vy * uz) / area, slopeZ: (ux * vy - vx * uy) / area });
    }
  }

  groundAt(x: number, z: number, height: number, grade = 0) {
    // On a near-vertical chute even a small lateral offset can move the road
    // several metres vertically. Only widen the search for matching steep faces.
    if (Math.abs(grade) > maxRoadGrade) {
      const chute = this.surfaceAt(x, z, height, -6, 6, true, this.floor, true);
      if (chute) return chute;
    }
    return this.surfaceAt(x, z, height, -2.25, 1, true);
  }

  // Only explicitly authored ramp covers may span a jump. A wheel crossing
  // an ordinary seam must not pull the chassis onto another deck.
  visualHeight(x: number, z: number, y: number, centerY = y): number {
    const ceiling = Math.max(centerY, y + 0.3);
    const floor = this.surfaceAt(x, z, ceiling, y - ceiling, 0, false);
    const ramp = this.ramps.size ? this.surfaceAt(x, z, y + 4, -4, 0, false, this.ramps) : undefined;
    return Math.max(y, floor?.y ?? y, ramp?.y ?? y);
  }

  rescueClearance(pose: Vec3 & { heading: number }, kartId: string, lift: number): number {
    const { min, max } = kartModelBounds(kartId);
    const cos = Math.cos(pose.heading), sin = Math.sin(pose.heading);
    const bodyHeight = max[1] - min[1];
    for (const x of [min[0], 0, max[0]]) for (const z of [min[2], 0, max[2]]) {
      const upper = this.surfaceAt(pose.x + cos * x - sin * z, pose.z + sin * x + cos * z, pose.y, bodyHeight, bodyHeight + lift + 0.1, false);
      if (upper) lift = Math.min(lift, Math.max(0, upper.y - pose.y - bodyHeight - 0.1));
    }
    return lift;
  }

  private surfaceAt(x: number, z: number, height: number, minHeight: number, maxHeight: number, includeReset: boolean, grid = this.floor, steep = false) {
    const cell = grid.get(`${Math.floor(x / cellSize)},${Math.floor(z / cellSize)}`);
    if (!cell) return;
    let best: Ground | undefined, level = height, distance = Infinity;
    let upper: Ground | undefined, upperY = -Infinity;
    for (const candidate of cell) {
      if (candidate.reset && !includeReset) continue;
      if (x < candidate.minX || x > candidate.maxX || z < candidate.minZ || z > candidate.maxZ) continue;
      if (steep && Math.hypot(candidate.slopeX, candidate.slopeZ) < 1) continue;
      const [a, b, c] = candidate.vertices, dx = x - a[0], dz = z - a[2];
      const u = (dx * (c[2] - a[2]) - dz * (c[0] - a[0])) * candidate.inverseArea;
      const v = ((b[0] - a[0]) * dz - (b[2] - a[2]) * dx) * candidate.inverseArea;
      if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
      const y = a[1] + candidate.slopeX * dx + candidate.slopeZ * dz;
      // Keep bridge decks and roads below them separate using the active driveline height.
      const difference = y - height, gap = Math.abs(difference);
      if (difference > maxHeight || difference < minHeight) continue;
      if (!candidate.reset && y > upperY) { upper = candidate; upperY = y; }
      if (gap >= distance) continue;
      best = candidate; level = y; distance = gap;
    }
    // A ramp can be laid over an uncut road (Hacienda). Only merge layers
    // closer than the shortest chassis, never a bridge, reset or rescue ceiling.
    if (includeReset && best && !best.reset && upper && upperY - level <= 0.6) {
      best = upper; level = upperY;
    }
    if (best) return { y: level, slopeX: best.slopeX, slopeZ: best.slopeZ, reset: best.reset, maxSpeed: best.maxSpeed, slowdown: best.slowdown };
  }

  private sweep(body: Footprint, dx: number, dz: number, low: number, slopeX: number, slopeZ: number, originHeight: number): WallHit | undefined {
    const width = Math.abs(body.right.x) * body.width + Math.abs(body.back.x) * body.length;
    const length = Math.abs(body.right.z) * body.width + Math.abs(body.back.z) * body.length;
    const minX = Math.min(body.x, body.x - dx) - width, maxX = Math.max(body.x, body.x - dx) + width;
    const minZ = Math.min(body.z, body.z - dz) - length, maxZ = Math.max(body.z, body.z - dz) + length;
    const verticalSpan = Math.abs(slopeX) * (width + Math.abs(dx)) + Math.abs(slopeZ) * (length + Math.abs(dz));
    let best: WallHit | undefined;
    const seen = new Set<Wall>();
    for (let x = Math.floor(minX / cellSize); x <= Math.floor(maxX / cellSize); x++) {
      for (let z = Math.floor(minZ / cellSize); z <= Math.floor(maxZ / cellSize); z++) {
        const cell = this.cells.get(`${x},${z}`);
        if (!cell) continue;
        for (const wall of cell) {
          if (wall.upper <= low - verticalSpan || wall.lower >= body.top + verticalSpan ||
              wall.minX > maxX || wall.maxX < minX || wall.minZ > maxZ || wall.maxZ < minZ) continue;
          if (seen.has(wall)) continue;
          seen.add(wall);
          const polygon = clipWall(wall.vertices, low - originHeight, body.top - originHeight, slopeX, slopeZ);
          if (polygon.length < 2) continue;
          const hit = sweptContact(body, dx, dz, polygon);
          if (hit && (!best || hit.time < best.time || hit.time === best.time && hit.depth > best.depth)) best = hit;
        }
      }
    }
    return best;
  }

  rollingContact(from: Vec3, to: Vec3, radius: number): WallHit | undefined {
    const bottom = Math.min(from.y, to.y) - radius;
    const top = Math.max(from.y, to.y) + radius;
    const body = { x: to.x, z: to.z, right: { x: 1, z: 0 }, back: { x: 0, z: 1 }, length: radius, width: radius, bottom, top };
    return this.sweep(body, to.x - from.x, to.z - from.z, bottom, 0, 0, 0);
  }

  resolve(racer: Racer, previous: WallPoint): number {
    let impact = 0;
    for (let contactCount = 0; contactCount < 4; contactCount++) {
      const body = kartFootprint(racer);
      const forward = Math.tan(racer.pitch), cross = Math.tan(racer.roll ?? 0) * Math.hypot(1, forward);
      const slopeX = -body.back.x * forward + body.right.x * cross, slopeZ = -body.back.z * forward + body.right.z * cross;
      const originHeight = racer.x * slopeX + racer.z * slopeZ;
      const contact = this.sweep(body, racer.x - previous.x, racer.z - previous.z, body.bottom + 0.15, slopeX, slopeZ, originHeight);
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

let cached: { id: string; reverse: boolean; walls: SceneWalls } | undefined;
export function wallsForCourse(id: string, reverse = false): SceneWalls | undefined {
  const data = sceneWallData[id];
  if (!data) return;
  if (cached?.id !== id || cached.reverse !== reverse) {
    const directional = reverse ? data.reverse : data.forward;
    const walls = unpack(data.origin, data.triangles), ground = unpack(data.origin, data.ground);
    const reset = data.reset ? unpack(data.origin, data.reset) : [];
    if (directional) {
      walls.push(...unpack(data.origin, directional.triangles));
      ground.push(...unpack(data.origin, directional.ground));
      if (directional.reset) reset.push(...unpack(data.origin, directional.reset));
    }
    const slow = [...data.slow ?? [], ...directional?.slow ?? []].map(part => ({ ...part, ground: unpack(data.origin, part.ground) }));
    const ramps = data.ramps ? unpack(data.origin, data.ramps) : [];
    cached = { id, reverse, walls: new SceneWalls(walls, ground, reset, slow, ramps) };
  }
  return cached.walls;
}
