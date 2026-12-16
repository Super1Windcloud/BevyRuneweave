import { kartCenterHeight } from "./kart-collision.js";
import { nitroCapacity, type Circuit, type Pickup, type Racer, type Vec3 } from "./race.js";
import type { SceneWalls } from "./scene-walls.js";
import { noExplosiveItemsSeconds, racePowerupWeights } from "./powerup-weight-data.js";

const supportedItems = ["bubblegum", "cake", "bowling", "zipper", "plunger", "switch", "swatter", "rubberBall", "parachute", "anvil"] as const;
export type PowerupKind = typeof supportedItems[number];
export interface PowerupStack { kind: PowerupKind; count: number; readyAt: number; }
export function activateZipper(racer: Racer): void {
  racer.speed += 4.5;
  racer.zipperTime = 4.5;
}

export const powerupModels = {
  cake: "models/race-cake.glb",
  plunger: "models/race-plunger.glb",
  rubberBall: "models/race-rubber.glb",
  swatter: "models/race-swatter.glb",
  anvil: "models/race-anvil.glb",
  bomb: "models/race-bomb.glb",
  bowling: "models/race-bowling.glb",
  bubblegum: "models/race-gum.glb",
  shield: "models/race-shield.glb",
} as const;

type GroundProp = Vec3 & { id: number; owner: Racer; age: number; segment: number };
type Bowling = GroundProp & { kind: "bowling"; vx: number; vz: number; spin: number; bounces: number };
type Gum = GroundProp & { kind: "bubblegum" };
type Shot = GroundProp & { kind: "cake" | "plunger"; vx: number; vz: number; rear: boolean; range: number; travelled: number; floor: number };
type RubberBall = GroundProp & { kind: "rubberBall"; distance: number; lane: number; lost: number; spin: number; passed: Set<Racer> };
export type RacePowerupProp = Bowling | Gum | Shot | RubberBall;
const ballRadius = 0.32;
const propLife = 20;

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
  const pool = [1, 3].flatMap((count) => supportedItems.map((kind, index) => {
    const offset = count === 3 ? 10 : 0;
    // Cake and rubber ball become bowling balls in the opening seconds.
    const substitute = early && kind === "bowling" ? weight(offset + 1) + weight(offset + 7) : 0;
    const disabled = early && (kind === "cake" || kind === "rubberBall");
    return { kind, count, weight: disabled ? 0 : weight(offset + index) + substitute };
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

  hitBanana(racer: Racer, elapsed: number, timeTrial = false): void {
    if (absorbHit(racer)) return;
    if (racer.bombTime > 0) { this.burst(racer); return; }
    racer.swatterTime = 0;
    const effect = Math.floor(elapsed * 120 / 16) % (timeTrial ? 2 : 3);
    if (racer.anvilTime > 0 || (!racer.parachuteTime && effect === 1)) {
      racer.anvilTime += 2;
      racer.speed *= 0.2;
    } else if (racer.parachuteTime > 0 || effect === 0) racer.parachuteTime += 3;
    else racer.bombTime = 30;
  }

  private burst(racer: Racer): void {
    racer.bombTime = 0;
    racer.previousCarrier = undefined;
    racer.stun = 1.2;
    racer.speed *= 0.35;
    racer.zipperTime = 0;
  }

  contact(a: Racer, b: Racer): void {
    if (a.bombTime > 0 && b.bombTime > 0) { this.burst(a); this.burst(b); return; }
    const [from, to] = a.bombTime > 0 ? [a, b] : [b, a];
    if (!from.bombTime || from.previousCarrier === to.id && this.racers.length > 2 || absorbHit(to)) return;
    to.bombTime = from.bombTime;
    to.previousCarrier = from.id;
    to.anvilTime = to.parachuteTime = to.swatterTime = from.bombTime = 0;
    from.previousCarrier = undefined;
  }

  hitGum(racer: Racer): void {
    if (!absorbHit(racer)) { racer.gumTime = 1; racer.speed *= 0.3; }
  }

  tickKart(racer: Racer, dt: number): void {
    if (racer.bombTime > 0) {
      racer.bombTime -= dt;
      if (racer.bombTime <= 0) this.burst(racer);
    }
    racer.blockedTime = Math.max(0, racer.blockedTime - dt);
    racer.pullTime = Math.max(0, racer.pullTime - dt);
    if (racer.anchor) {
      const anchor = racer.anchor;
      const dx = anchor.x - racer.x, dz = anchor.z - racer.z;
      const distance = Math.hypot(dx, dz);
      const ahead = Math.sin(racer.heading) * dx - Math.cos(racer.heading) * dz;
      if (!racer.pullTime || distance > 50 || ahead < 1 || Math.abs(anchor.y - racer.y) > 3 ||
          "finishedAt" in anchor && (anchor.finishedAt !== null || "rescueAnimation" in anchor && anchor.rescueAnimation)) {
        racer.anchor = undefined;
        racer.pullTime = 0;
      } else {
        racer.speed += 12 * dt * ahead / distance;
        racer.sideSpeed += 8 * dt * (Math.cos(racer.heading) * dx + Math.sin(racer.heading) * dz) / distance;
      }
    }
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
      case "cake":
      case "plunger": {
        const launch = this.launch(racer, rear, 1.55, 0.55);
        if (!launch) return;
        const speed = item.kind === "cake" ? 50 : 35;
        const maxRange = item.kind === "cake" ? 90 : 25;
        const target = this.aim(racer, rear, maxRange);
        const range = target ? Math.hypot(target.x - launch.x, target.z - launch.z) : maxRange;
        const lead = target ? range / speed * target.speed : 0;
        const angle = target ? Math.atan2(target.x + Math.sin(target.heading) * lead - launch.x,
          launch.z - target.z + Math.cos(target.heading) * lead) : racer.heading + (rear ? Math.PI : 0);
        this.props.push({ ...launch, id: ++this.serial, kind: item.kind, owner: racer, age: 0, rear, range: Math.max(1, range),
          vx: speed * Math.sin(angle), vz: -speed * Math.cos(angle), travelled: 0, floor: launch.y - 0.55 });
        break;
      }
      case "rubberBall": {
        this.props.push({ id: ++this.serial, kind: "rubberBall", owner: racer, age: 0, segment: racer.segment,
          x: racer.x, y: racer.y + 0.5, z: racer.z, distance: racer.routeDistance, lane: racer.lane, lost: 0, spin: 0, passed: new Set() });
        break;
      }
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
        const leader = ranking.find(target => target.finishedAt === null);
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
    if (item.kind === "anvil") {
      const leader = ranking.find(target => target.finishedAt === null);
      if (!leader || leader === racer || leader.rescueAnimation) return;
    }
    if (item.kind === "swatter" && (racer.swatterTime > 0 || !this.swatterTarget(racer, 9))) return;
    if (item.kind === "switch" && (this.switched || ranking[0] === racer)) return;
    if (item.kind === "rubberBall" && ranking.find(target => target.finishedAt === null) === racer) return;
    if (item.kind === "cake" || item.kind === "plunger") {
      const range = item.kind === "cake" ? 90 : 25;
      if (this.aim(racer, false, range)) this.use(racer, false, time, ranking);
      else if (this.aim(racer, true, range)) this.use(racer, true, time, ranking);
      return;
    }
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

  step(dt: number, ranking?: readonly Racer[]): void {
    if (this.switched) {
      if (this.switchTime <= dt + 1e-9) this.setSwitch(false);
      else this.switchTime -= dt;
    }
    for (const racer of this.racers) this.swingSwatter(racer);
    for (let i = this.props.length - 1; i >= 0; i--) {
      const prop = this.props[i];
      prop.age += dt;
      const expired = prop.age >= propLife || (prop.kind === "bubblegum" ? this.trap(prop)
        : prop.kind === "rubberBall" ? this.bounce(prop, dt, ranking ?? this.racers)
        : this.roll(prop, dt));
      if (expired) this.props.splice(i, 1);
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
        if (target && !absorbHit(target)) {
          if (target.bombTime > 0) this.burst(target);
          else target.squashTime = 5;
        }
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

  private aim(owner: Racer, rear: boolean, range: number): Racer | undefined {
    let best: Racer | undefined;
    for (const target of this.racers) {
      if (target === owner || target.finishedAt !== null || target.rescueAnimation || Math.abs(target.y - owner.y) > 1.4) continue;
      const x = target.x - owner.x, z = target.z - owner.z, distance = Math.hypot(x, z);
      const along = (x * Math.sin(owner.heading) - z * Math.cos(owner.heading)) * (rear ? -1 : 1);
      if (along < 1.6 || along < distance * 0.8 || distance > range) continue;
      range = distance; best = target;
    }
    return best;
  }

  private bounce(ball: RubberBall, dt: number, ranking: readonly Racer[]): boolean {
    const target = ranking.find(racer => racer.finishedAt === null);
    if (!target) return true;
    ball.lost = target === ball.owner ? ball.lost + dt : 0;
    if (ball.lost >= 5) return true;
    const gap = this.circuit.wrap(target.routeDistance - ball.distance);
    const speed = 34 + Math.min(20, Math.max(0, gap - 50) / 10);
    ball.distance = this.circuit.wrap(ball.distance + speed * dt);
    const lane = gap < 50 ? target.lane : 0;
    ball.lane += Math.max(-12 * dt, Math.min(12 * dt, lane - ball.lane));
    const next = this.circuit.sample(ball.distance, ball.lane);
    const floor = this.walls?.groundAt(next.x, next.z, next.y)?.y ?? next.y;
    const height = gap < 50 ? 0.35 * Math.abs(Math.sin(ball.age * 4 * Math.PI)) : 4 * Math.abs(Math.sin(ball.age * Math.PI));
    ball.x = next.x; ball.z = next.z; ball.y = floor + 0.5 + height;
    ball.segment = next.segment; ball.spin += speed * dt / 0.5;
    for (const racer of ranking) {
      if (racer === ball.owner || racer.finishedAt !== null || racer.rescueAnimation || Math.abs(racer.y - floor) > 0.9 ||
          Math.hypot(racer.x - ball.x, racer.z - ball.z) > 1.15 || height > 1.1) continue;
      if (racer === target) {
        if (!absorbHit(racer)) this.burst(racer);
        return true;
      }
      if (ball.passed.has(racer)) continue;
      ball.passed.add(racer);
      if (!absorbHit(racer)) {
        if (racer.bombTime > 0) this.burst(racer);
        else racer.squashTime = Math.max(2, racer.squashTime);
      }
    }
    return false;
  }

  private steer(ball: Bowling, dt: number): void {
    let nearest = 25, angle = 0;
    const speed = Math.hypot(ball.vx, ball.vz);
    for (const racer of this.racers) {
      if (racer === ball.owner || racer.finishedAt !== null || racer.rescueAnimation || Math.abs(racer.y + ballRadius - ball.y) > 1) continue;
      const x = racer.x - ball.x, z = racer.z - ball.z, distance = Math.hypot(x, z);
      const turn = Math.atan2(ball.vx * z - ball.vz * x, ball.vx * x + ball.vz * z);
      if (distance >= nearest || Math.abs(turn) >= 1.3) continue;
      nearest = distance;
      angle = Math.sign(turn) * Math.min(Math.abs(turn), 40 * dt / speed);
    }
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const vx = ball.vx * cos - ball.vz * sin;
    ball.vz = ball.vx * sin + ball.vz * cos;
    ball.vx = vx;
  }

  private roll(ball: Bowling | Shot, dt: number): boolean {
    if (ball.kind === "bowling") this.steer(ball, dt);
    const dx = ball.vx * dt, dz = ball.vz * dt;
    const next = { x: ball.x + dx, y: ball.y, z: ball.z + dz };
    const ground = this.ground(next.x, next.z, ball.kind === "bowling" ? ball.y - ballRadius : ball.floor, ball.segment);
    if (ball.kind === "bowling") {
      if (ground) next.y = ground.y + ballRadius;
    } else {
      ball.travelled += Math.hypot(dx, dz);
      if (ball.travelled > (ball.kind === "cake" ? 90 : 50)) return true;
      if (ground) ball.floor = ground.y;
      const fraction = Math.min(1, ball.travelled / ball.range);
      const arc = ball.kind === "cake" ? Math.min(3, ball.range * 0.04) * 4 * fraction * (1 - fraction) : 0;
      next.y = ball.floor + 0.55 + arc;
    }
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
      if (absorbHit(hit)) return true;
      if (ball.kind !== "plunger") this.burst(hit);
      else if (ball.rear) hit.blockedTime = 4.5;
      else this.pull(ball.owner, hit);
      return true;
    }
    if (ball.kind !== "bowling") {
      if (wall && ball.kind === "plunger" && !ball.rear) this.pull(ball.owner, ball);
      if (wall || !ground) return true;
      Object.assign(ball, next, { segment: ground.segment });
      return false;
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

  private pull(owner: Racer, anchor: Vec3): void {
    if (owner.rescueAnimation || owner.finishedAt !== null) return;
    owner.pullTime = 1;
    owner.anchor = anchor;
  }

  swatterAngle(owner: Racer): number {
    const swing = this.swatterSwings.get(owner);
    if (!swing || owner.swatterTime <= swing.recoverAt) return 0;
    const remaining = owner.swatterTime - swing.recoverAt;
    return -1.5 * Math.max(0, Math.min(remaining * 2, (2 / 3 - remaining) * 6));
  }
}
