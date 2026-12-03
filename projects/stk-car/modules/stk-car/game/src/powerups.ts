import { kartCenterHeight } from "./kart-collision.js";
import { nitroCapacity, type Circuit, type Pickup, type Racer, type Vec3 } from "./race.js";
import type { SceneWalls } from "./scene-walls.js";
import { noExplosiveItemsSeconds, racePowerupWeights } from "./powerup-weight-data.js";

export type PowerupKind = "zipper" | "bubblegum" | "bowling" | "switch" | "swatter" | "parachute" | "anvil";
export interface PowerupStack { kind: PowerupKind; count: number; readyAt: number; }
export function activateZipper(racer: Racer): void {
  racer.speed += 4.5;
  racer.zipperTime = 4.5;
}

export const powerupModels = {
  bowling: "models/race-bowling.glb",
  bubblegum: "models/race-gum.glb",
  shield: "models/race-shield.glb",
} as const;

type GroundProp = Vec3 & { id: number; owner: Racer; age: number; segment: number };
type Bowling = GroundProp & { kind: "bowling"; vx: number; vz: number; spin: number; bounces: number };
type Gum = GroundProp & { kind: "bubblegum" };
export type RacePowerupProp = Bowling | Gum;
const ballRadius = 0.32;
const propLife = 20;

const supportedItems = [[0, "bubblegum"], [2, "bowling"], [3, "zipper"], [5, "switch"], [6, "swatter"], [8, "parachute"], [9, "anvil"]] as const;
const switchDuration = 5;
const swatterDuration = 10;
const switchKinds: Readonly<Record<string, string | undefined>> = {
  item: "banana", banana: "item", "small-nitro": "bubblegum", "big-nitro": "bubblegum",
};

/** Interpolate once for field size and again for rank, rounding after each interpolation. */
export function bonusPowerup(roll: number, rank: number, field: number, elapsed = Infinity): Pick<PowerupStack, "kind" | "count"> {
  const smaller = racePowerupWeights.findLast((entry) => entry.field <= field) ?? racePowerupWeights[0];
  const larger = racePowerupWeights.find((entry) => entry.field >= field) ?? smaller;
  const fieldRatio = smaller === larger ? 0 : (field - smaller.field) / (larger.field - smaller.field);
  const section = field <= 1 ? 0 : Math.max(0, Math.min(1, (rank - 1) / (field - 1))) * (smaller.sections.length - 1);
  const before = Math.floor(section), after = Math.ceil(section), rankRatio = section - before;
  const interpolate = (a: number, b: number, fraction: number) => Math.round(a + (b - a) * fraction);
  const weight = (index: number) => interpolate(
    interpolate(smaller.sections[before][index], larger.sections[before][index], fieldRatio),
    interpolate(smaller.sections[after][index], larger.sections[after][index], fieldRatio), rankRatio);
  const early = elapsed < noExplosiveItemsSeconds;
  const pool = [1, 3].flatMap((count) => supportedItems.map(([index, kind]) => {
    const offset = count === 3 ? 10 : 0;
    // Cake and rubber ball become bowling balls in the opening seconds.
    const substitute = early && kind === "bowling" ? weight(offset + 1) + weight(offset + 7) : 0;
    return { kind, count, weight: weight(offset + index) + substitute };
  }));
  let ticket = roll * pool.reduce((sum, option) => sum + option.weight, 0);
  for (const { kind, count, weight } of pool) {
    ticket -= weight;
    if (ticket < 0) return { kind, count };
  }
  return { kind: "zipper", count: 1 };
}

export function powerupSpeedFactor(racer: Racer): number {
  if (racer.anvilTime > 0) return 0.2;
  if (racer.gumTime > 0) return 0.3;
  if (racer.squashTime > 0) return 0.5;
  if (racer.parachuteTime > 0) return 0.55;
  return 1;
}

function absorbHit(racer: Racer): boolean {
  if (racer.shieldTime <= 0) return false;
  racer.shieldTime = 0;
  return true;
}

export class DesktopPowerups {
  readonly props: RacePowerupProp[] = [];
  private serial = 0;
  private switchTime = 0;
  private readonly originalPickups: readonly string[];
  private readonly swatterSwings = new WeakMap<Racer, { strikeAt: number; recoverAt: number }>();

  constructor(private readonly circuit: Circuit, private readonly racers: readonly Racer[],
    private readonly pickups: readonly Pickup[], private readonly walls?: SceneWalls) {
    this.originalPickups = pickups.map(({ kind }) => kind);
  }

  get switched(): boolean { return this.switchTime > 0; }

  collect(racer: Racer, index: number, time: number, rank: number): void {
    const tick = Math.floor(time * 12);
    let value = Math.imul((index + 1) * 31 + tick + rank * 23, 0x85ebca6b);
    value = Math.imul(value ^ (value >>> 16), 0xc2b2ae35);
    const roll = ((value ^ (value >>> 13)) >>> 0) / 0x100000000;
    racer.powerup = { ...bonusPowerup(roll, rank, this.racers.length, time), readyAt: time + 0.8 };
  }

  hitBanana(racer: Racer): void {
    if (absorbHit(racer)) return;
    racer.stun = 1;
    racer.speed *= 0.35;
  }

  hitGum(racer: Racer): void {
    if (!absorbHit(racer)) { racer.gumTime = 1; racer.speed *= 0.3; }
  }

  tickKart(racer: Racer, dt: number): void {
    racer.shieldTime = Math.max(0, racer.shieldTime - dt);
    racer.gumTime = Math.max(0, racer.gumTime - dt);
    racer.parachuteTime = Math.max(0, racer.parachuteTime - dt);
    racer.anvilTime = Math.max(0, racer.anvilTime - dt);
    racer.squashTime = Math.max(0, racer.squashTime - dt);
    racer.swatterTime = Math.max(0, racer.swatterTime - dt);
  }

  use(racer: Racer, rear: boolean, time: number, ranking: readonly Racer[]): void {
    const item = racer.powerup;
    if (!item || racer.finishedAt !== null) return;
    switch (item.kind) {
      case "zipper":
        activateZipper(racer);
        break;
      case "bubblegum":
        if (rear) {
          const launch = this.launch(racer, true, 2, 0.09);
          if (!launch) return;
          this.props.push({ ...launch, id: ++this.serial, kind: "bubblegum", owner: racer, age: 0 });
        } else racer.shieldTime += 10;
        break;
      case "bowling": {
        const launch = this.launch(racer, rear, 1.55, ballRadius);
        if (!launch) return;
        const speed = rear ? 16 : 2 * Math.max(16, racer.speed + 4);
        const side = rear ? -1 : 1;
        this.props.push({ ...launch, id: ++this.serial, kind: "bowling", owner: racer, age: 0,
          vx: Math.sin(racer.heading) * speed * side, vz: -Math.cos(racer.heading) * speed * side, spin: 0, bounces: 0 });
        break;
      }
      case "parachute":
        for (const target of ranking.slice(0, ranking.indexOf(racer))) {
          if (target.finishedAt === null && !target.rescueAnimation && !absorbHit(target)) target.parachuteTime = Math.max(target.parachuteTime, 2.5);
        }
        break;
      case "switch":
        this.setSwitch(!this.switched);
        break;
      case "swatter":
        racer.swatterTime = swatterDuration;
        this.swatterSwings.delete(racer);
        break;
      case "anvil": {
        const leader = ranking[0];
        if (leader && leader !== racer && leader.finishedAt === null && !leader.rescueAnimation) {
          leader.shieldTime = 0;
          leader.parachuteTime = 0;
          leader.swatterTime = 0;
          leader.anvilTime = 2;
          leader.speed *= 0.1;
        }
        break;
      }
    }
    item.readyAt = time + 1.8;
    if (--item.count <= 0) racer.powerup = undefined;
  }

  useAi(racer: Racer, time: number, turn: number, ranking: readonly Racer[]): void {
    const item = racer.powerup;
    if (!item || item.readyAt > time || racer.stun > 0) return;
    if (item.kind === "zipper" && (racer.speed < 8 || turn > 0.3)) return;
    if (item.kind === "bubblegum" && racer.shieldTime > 0) return;
    if (item.kind === "parachute" && !ranking.slice(0, ranking.indexOf(racer)).some((target) => target.finishedAt === null && !target.rescueAnimation)) return;
    if (item.kind === "anvil" && (ranking[0] === racer || ranking[0]?.finishedAt !== null || ranking[0].rescueAnimation)) return;
    if (item.kind === "swatter" && (racer.swatterTime > 0 || !this.swatterTarget(racer, 9))) return;
    if (item.kind === "switch" && (this.switched || ranking[0] === racer)) return;
    if (item.kind === "bowling") {
      const forwardX = Math.sin(racer.heading), forwardZ = -Math.cos(racer.heading);
      for (const target of ranking) {
        if (target === racer || target.finishedAt !== null || target.rescueAnimation || Math.abs(target.y - racer.y) > 0.85) continue;
        const dx = target.x - racer.x, dz = target.z - racer.z, ahead = dx * forwardX + dz * forwardZ;
        const lateral = dx * forwardZ - dz * forwardX;
        if (Math.abs(ahead) >= 3 && Math.abs(ahead) <= 25 && Math.abs(lateral) <= 1.1) {
          this.use(racer, ahead < 0, time, ranking);
          return;
        }
      }
      return;
    }
    this.use(racer, false, time, ranking);
  }

  step(dt: number): void {
    if (this.switched) {
      if (this.switchTime <= dt + 1e-9) this.setSwitch(false);
      else this.switchTime -= dt;
    }
    for (const racer of this.racers) this.swingSwatter(racer);
    for (let i = this.props.length - 1; i >= 0; i--) {
      const prop = this.props[i];
      prop.age += dt;
      if (prop.age >= propLife || (prop.kind === "bowling" ? this.roll(prop, dt) : this.trap(prop))) this.props.splice(i, 1);
    }
  }

  private setSwitch(switched: boolean): void {
    this.switchTime = switched ? switchDuration : 0;
    for (const [index, pickup] of this.pickups.entries()) {
      const original = this.originalPickups[index];
      pickup.kind = switched ? switchKinds[original] ?? original : original;
    }
  }

  private swatterTarget(owner: Racer, radius: number): Racer | undefined {
    let best: Racer | undefined, distance = radius;
    const x = owner.x - 0.4 * Math.sin(owner.heading), z = owner.z + 0.4 * Math.cos(owner.heading);
    for (const target of this.racers) {
      if (target === owner || target.finishedAt !== null || target.rescueAnimation || target.stun > 0 || target.squashTime > 0
        || Math.abs(target.y - owner.y) > 0.85) continue;
      const gap = Math.hypot(target.x - x, target.y - owner.y, target.z - z);
      if (gap < distance) { best = target; distance = gap; }
    }
    return best;
  }

  private swingSwatter(owner: Racer): void {
    const time = owner.swatterTime;
    if (owner.finishedAt !== null || time > swatterDuration - 0.5 || time <= 0.75) return;
    const swing = this.swatterSwings.get(owner);
    if (swing && time > swing.recoverAt) {
      if (time <= swing.strikeAt) {
        const target = this.swatterTarget(owner, 3);
        if (target && !absorbHit(target)) target.squashTime = 5;
        swing.strikeAt = 0;
      }
      return;
    }
    if (this.swatterTarget(owner, 3)) this.swatterSwings.set(owner, { strikeAt: time - 1 / 6, recoverAt: time - 2 / 3 });
  }

  private ground(x: number, z: number, height: number, segment: number): { y: number; segment: number } | undefined {
    const road = this.circuit.project(x, z, segment);
    if (road.lateral > road.width * 0.75) return;
    const y = this.walls?.groundAt(x, z, height)?.y ?? road.y;
    if (Math.abs(y - height) <= 1.4) return { y, segment: road.segment };
  }

  private launch(racer: Racer, rear: boolean, distance: number, radius: number) {
    const offset = rear ? -distance : distance;
    const x = racer.x + Math.sin(racer.heading) * offset, z = racer.z - Math.cos(racer.heading) * offset;
    const ground = this.ground(x, z, racer.y, racer.segment);
    if (!ground) return;
    const y = ground.y + radius;
    if (this.walls?.rollingContact({ x: racer.x, y: racer.y + radius, z: racer.z }, { x, y, z }, radius)) return;
    return { x, y, z, segment: ground.segment };
  }

  private trap(prop: Gum): boolean {
    for (const racer of this.racers) {
      if (racer.finishedAt !== null || racer.rescueAnimation || prop.owner === racer && prop.age < 2
        || Math.abs(racer.y - prop.y) > 0.8 || Math.hypot(racer.x - prop.x, racer.z - prop.z) > 0.9) continue;
      if (this.switched) racer.nitro = Math.min(nitroCapacity, racer.nitro + 3);
      else this.hitGum(racer);
      return true;
    }
    return false;
  }

  private roll(ball: Bowling, dt: number): boolean {
    const dx = ball.vx * dt, dz = ball.vz * dt;
    const next = { x: ball.x + dx, y: ball.y, z: ball.z + dz };
    const ground = this.ground(next.x, next.z, ball.y - ballRadius, ball.segment);
    if (ground) next.y = ground.y + ballRadius;
    const wall = this.walls?.rollingContact(ball, next, ballRadius);
    const limit = wall?.time ?? 1;
    const distanceSquared = dx * dx + dz * dz;
    let hit: Racer | undefined, nearest = Infinity;
    for (const racer of this.racers) {
      if (racer.finishedAt !== null || racer.rescueAnimation || racer === ball.owner && ball.age < 2) continue;
      const x = racer.x - ball.x, z = racer.z - ball.z;
      const t = Math.max(0, Math.min(limit, (x * dx + z * dz) / distanceSquared));
      const y = ball.y + (next.y - ball.y) * t;
      if (t >= nearest || wall && t >= limit || Math.abs(racer.y + kartCenterHeight(racer.kartId) - y) > 0.7
        || Math.hypot(x - t * dx, z - t * dz) > 0.8) continue;
      hit = racer; nearest = t;
    }
    if (hit) {
      if (!absorbHit(hit)) { hit.stun = 1.2; hit.speed *= 0.35; hit.zipperTime = 0; }
      return true;
    }
    if (wall) {
      const normalSpeed = ball.vx * wall.x + ball.vz * wall.z;
      if (normalSpeed >= 0 || ++ball.bounces > 3) return true;
      ball.x += dx * limit + wall.x * 0.02; ball.z += dz * limit + wall.z * 0.02;
      ball.vx = (ball.vx - 2 * normalSpeed * wall.x) * 0.82;
      ball.vz = (ball.vz - 2 * normalSpeed * wall.z) * 0.82;
      return false;
    }
    if (!ground) return true;
    Object.assign(ball, next, { segment: ground.segment, spin: ball.spin + Math.hypot(dx, dz) / ballRadius });
    return false;
  }
}
