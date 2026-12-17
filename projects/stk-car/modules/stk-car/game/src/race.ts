import { kartCenterHeight, resolveKartContacts } from "./kart-collision.js";
import type { SceneWalls } from "./scene-walls.js";
import { maxRoadGrade } from "./wall-geometry.js";
import { activateZipper, DesktopPowerups, powerupSpeedFactor, type PowerupStack } from "./powerups.js";
import { aiSteeringRate, DesktopAiDriving } from "./ai-driving.js";
import { LapProgress, type LapCheckData } from "./lap-checks.js";

export interface Vec3 { x: number; y: number; z: number; }
export interface RouteNode { center: readonly number[]; width: number; }
export interface Controls { throttle: number; steer: number; brake: boolean; drift: boolean; nitro: boolean; rescue: boolean; useItem: boolean; lookBack?: boolean; itemRear?: boolean; allowReverse?: boolean; steeringSensitivity?: number; driftDirection?: -1 | 0 | 1; acceleratePressed?: boolean; brakePressed?: boolean; }
export interface RaceOptions { difficulty: number; aiCount: number; mode: "normal" | "time-trial"; kartId: string; desktopStart?: boolean; desktopItems?: boolean; grid?: readonly string[]; }
export const nitroCapacity = 20;
export interface Pose extends Vec3 { heading: number; pitch: number; roll?: number; }
export interface Racer extends Pose {
  previous: Pose;
  id: string;
  kartId: string;
  speed: number;
  sideSpeed: number;
  progress: number;
  routeDistance: number;
  segment: number;
  lane: number;
  nitro: number;
  nitroActive: boolean;
  boost: number;
  driftCharge: number;
  steering: number;
  offRoad: number;
  unsupported: number;
  stun: number;
  wallImpact: number;
  falseStart: boolean;
  startBoostApplied: boolean;
  item: boolean;
  zipperCount: number;
  powerup?: PowerupStack;
  shieldTime: number;
  gumTime: number;
  parachuteTime: number;
  anvilTime: number;
  squashTime: number;
  swatterTime: number;
  bombTime: number;
  previousCarrier?: string;
  blockedTime: number;
  pullTime: number;
  anchor?: Vec3 | Racer;
  zipperTime: number;
  rescueAnimation?: { elapsed: number; from: Pose; to: Pose; rise: number; drop: number };
  finishedAt: number | null;
}
export interface PickupPlacement { kind: string; position: readonly number[]; normal?: readonly number[]; }
export interface Pickup extends PickupPlacement { cooldown: number; }
export const fixedStep = 1 / 120;
const clockTolerance = 1e-9;
const startPenaltySeconds = 1;
const startupBoostSeconds = 5;
const desktopFinishDelay = 1;
const rescueDuration = 1.2;
const rescueTransferAt = rescueDuration * 0.4;
const rescueLiftSpeed = 2 / rescueDuration;
export const lastLapCueSeconds = 3;
export const emptyControls = (): Controls => ({ throttle: 0, steer: 0, brake: false, drift: false, nitro: false, rescue: false, useItem: false });
export const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));
export function engineMaxSpeed(kartId: string, difficulty: number): number {
  return 25 * [0.6, 0.8, 0.92, 1][clamp(Math.floor(difficulty), 0, 3)] * (kartId === "wilber" ? 0.95 : kartId === "pidgin" ? 1.05 : 1);
}
function hitsPickup(racer: Racer, pickup: Pickup, centerHeight: number): boolean {
  const [x, y, z] = pickup.position, dx = racer.x - x, dy = racer.y + centerHeight - y, dz = racer.z - z;
  const normal = pickup.normal;
  const vertical = normal ? -dx * normal[0] + dy * normal[1] - dz * normal[2] : dy;
  // Item::hitKart halves the vertical component in the item's rotated frame.
  return dx * dx + dy * dy + dz * dz - 0.75 * vertical * vertical < 1.2;
}
function burnNitro(racer: Racer, dt: number): void {
  const rate = racer.kartId === "wilber" ? 1 : racer.kartId === "pidgin" ? 1.67 : 1.25;
  racer.nitro = Math.max(0, racer.nitro - dt * rate);
}
export function angleDelta(value: number): number { return Math.atan2(Math.sin(value), Math.cos(value)); }
export function formatTime(seconds: number): string {
  const milliseconds = Math.max(0, Math.floor(seconds * 1000));
  return `${Math.floor(milliseconds / 60000)}:${`${Math.floor(milliseconds / 1000) % 60}`.padStart(2, "0")}.${`${milliseconds % 1000}`.padStart(3, "0")}`;
}
export function interpolate(racer: Racer, alpha: number): Pose {
  return {
    x: racer.previous.x + (racer.x - racer.previous.x) * alpha,
    y: racer.previous.y + (racer.y - racer.previous.y) * alpha,
    z: racer.previous.z + (racer.z - racer.previous.z) * alpha,
    heading: racer.previous.heading + angleDelta(racer.heading - racer.previous.heading) * alpha,
    pitch: racer.previous.pitch + (racer.pitch - racer.previous.pitch) * alpha,
    roll: (racer.previous.roll ?? 0) * (1 - alpha) + (racer.roll ?? 0) * alpha,
  };
}

export class Circuit {
  readonly distances = [0];
  readonly grades: number[] = [];
  readonly length: number;
  constructor(readonly nodes: readonly RouteNode[]) {
    if (nodes.length < 3) throw new Error("A circuit needs at least three route nodes");
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i].center;
      const b = nodes[(i + 1) % nodes.length].center;
      const length = Math.hypot(b[0] - a[0], b[2] - a[2]);
      if (!Number.isFinite(length) || length < 0.001 || !a.every(Number.isFinite) || !Number.isFinite(nodes[i].width) || nodes[i].width < 1) throw new Error("Invalid circuit geometry");
      this.distances.push(this.distances[i] + length);
      this.grades.push((b[1] - a[1]) / length);
    }
    this.length = this.distances.at(-1)!;
  }
  wrap(distance: number): number { return ((distance % this.length) + this.length) % this.length; }
  sample(distance: number, lane = 0): Pose & { segment: number; width: number } {
    const s = this.wrap(distance);
    let segment = 0, end = this.nodes.length;
    while (segment + 1 < end) {
      const middle = (segment + end) >>> 1;
      if (this.distances[middle] <= s) segment = middle;
      else end = middle;
    }
    const a = this.nodes[segment];
    const b = this.nodes[(segment + 1) % this.nodes.length];
    const length = this.distances[segment + 1] - this.distances[segment];
    const t = (s - this.distances[segment]) / length;
    const dx = b.center[0] - a.center[0];
    const dz = b.center[2] - a.center[2];
    const heading = Math.atan2(dx, -dz);
    return {
      x: a.center[0] + dx * t + Math.cos(heading) * lane,
      y: a.center[1] + (b.center[1] - a.center[1]) * t,
      z: a.center[2] + dz * t + Math.sin(heading) * lane,
      heading, pitch: Math.atan2(b.center[1] - a.center[1], length), segment,
      width: a.width + (b.width - a.width) * t,
    };
  }
  project(x: number, z: number, previousSegment: number): { distance: number; lateral: number; width: number; segment: number; y: number } {
    let best = { distance: 0, lateral: Infinity, width: 0, segment: previousSegment, y: 0 };
    let bestSquared = Infinity;
    // Local topology prevents snapping to another stretch of track at crossings.
    for (let offset = -4; offset <= 4; offset++) {
      const segment = (previousSegment + offset + this.nodes.length) % this.nodes.length;
      const a = this.nodes[segment];
      const b = this.nodes[(segment + 1) % this.nodes.length];
      const dx = b.center[0] - a.center[0];
      const dz = b.center[2] - a.center[2];
      const t = clamp(((x - a.center[0]) * dx + (z - a.center[2]) * dz) / (dx * dx + dz * dz), 0, 1);
      const px = a.center[0] + dx * t;
      const pz = a.center[2] + dz * t;
      const squared = (x - px) ** 2 + (z - pz) ** 2;
      if (squared >= bestSquared) continue;
      bestSquared = squared;
      best = {
        segment, distance: this.distances[segment] + t * (this.distances[segment + 1] - this.distances[segment]),
        lateral: Math.sqrt(squared), width: a.width + (b.width - a.width) * t,
        y: a.center[1] + (b.center[1] - a.center[1]) * t,
      };
    }
    return best;
  }
}

export class Race {
  readonly racers: Racer[];
  readonly pickups: Pickup[];
  readonly traps: { x: number; z: number; y: number; lifetime: number; owner: string }[] = [];
  readonly powerups?: DesktopPowerups;
  private readonly effects?: DesktopPowerups;
  phase: "ready" | "countdown" | "racing" | "finishing" | "finished" = "ready";
  countdown: number;
  elapsed = 0;
  endedEarly = false;
  lapTime = 0;
  readonly lapTimes: number[] = [];
  lastLapSoundAt: number | undefined;
  private lastLapNoticeAt: number | undefined;
  private startupBoost = 0;
  private startupInputRecorded = false;
  private readonly finishDistanceOffset: number;
  private readonly desktopAi?: DesktopAiDriving;
  private readonly lapChecks?: ReadonlyMap<Racer, LapProgress>;
  private readonly safeRoad = new WeakMap<Racer, Vec3 & { distance: number; progress: number }>();
  constructor(readonly circuit: Circuit, pickups: readonly PickupPlacement[], readonly laps = 3,
    readonly options: RaceOptions = { difficulty: 1, aiCount: 3, mode: "normal", kartId: "tux" },
    readonly sceneWalls?: SceneWalls, lapCourse?: { data: LapCheckData; reverse: boolean }) {
    this.countdown = options.desktopStart ? 2 : 3;
    if (options.desktopStart && options.aiCount > 0) this.desktopAi = new DesktopAiDriving();
    this.pickups = pickups.filter((pickup) => options.mode !== "time-trial" || pickup.kind !== "item").map((pickup) => ({ ...pickup, cooldown: 0 }));
    const kartIds = [options.kartId, ...["tux", "pidgin", "wilber", "suzanne"].filter((id) => id !== options.kartId)];
    const count = options.mode === "time-trial" && !options.desktopStart ? 1 : clamp(Math.floor(options.aiCount), 0, 3) + 1;
    this.racers = ["tux", "comet", "pepper", "ocean"].slice(0, count).map((id, index) => {
      // Keep the player at racers[0] and move only the starting poses.
      const slot = options.grid?.indexOf(id) ?? -1;
      const position = slot < 0 ? index : slot;
      const progress = -1.5 - Math.floor(position / 2) * 2;
      const lane = position % 2 ? 1.5 : -1.5;
      const pose = this.startingPose(progress, lane);
      return { ...pose, previous: { ...pose }, id, kartId: kartIds[index], progress, routeDistance: circuit.wrap(progress), lane,
        speed: 0, sideSpeed: 0, nitro: 0, nitroActive: false, boost: 0, driftCharge: 0, steering: 0, offRoad: 0, unsupported: 0, stun: 0, wallImpact: 0, falseStart: false, startBoostApplied: false, item: false, zipperCount: options.mode === "time-trial" ? laps : 0,
        shieldTime: 0, gumTime: 0, parachuteTime: 0, anvilTime: 0, squashTime: 0, swatterTime: 0, zipperTime: 0,
        bombTime: 0, blockedTime: 0, pullTime: 0, finishedAt: null };
    });
    if (options.desktopItems)
      this.effects = new DesktopPowerups(circuit, this.racers, this.pickups, sceneWalls);
    if (options.desktopItems && options.mode === "normal") this.powerups = this.effects;
    if (lapCourse) this.lapChecks = new Map(this.racers.map((racer) => [racer, new LapProgress(lapCourse.data, lapCourse.reverse)]));
    this.finishDistanceOffset = 5 - Math.min(...this.racers.map((racer) => racer.progress));
  }
  get player(): Racer { return this.racers[0]; }
  get startSignal(): "ready" | "set" | "go" | undefined {
    if (this.phase === "countdown") return this.countdown > (this.options.desktopStart ? 1 + clockTolerance : 1.5) ? "ready" : "set";
    return this.phase === "racing" && this.elapsed < (this.options.desktopStart ? 1 - clockTolerance : 1) ? "go" : undefined;
  }
  get startPenaltyActive(): boolean {
    return !!this.options.desktopStart && this.player.falseStart && this.phase === "racing" && this.elapsed < startPenaltySeconds - clockTolerance;
  }
  get rank(): number { return this.ranking.indexOf(this.player) + 1; }
  completedLaps(racer: Racer = this.player): number {
    return this.lapChecks?.get(racer)?.laps ?? Math.floor(Math.max(0, racer.progress) / this.circuit.length);
  }
  private raceProgress(racer: Racer): number {
    if (!this.lapChecks || racer.progress < 0) return racer.progress;
    return this.completedLaps(racer) * this.circuit.length + racer.routeDistance;
  }
  get showLastLap(): boolean {
    return this.phase === "racing" && this.lastLapNoticeAt !== undefined && this.elapsed - this.lastLapNoticeAt < lastLapCueSeconds;
  }
  get ranking(): Racer[] {
    return [...this.racers].sort((a, b) => this.endedEarly && (a === this.player || b === this.player) ? Number(a === this.player) - Number(b === this.player)
      : a.finishedAt !== null && b.finishedAt !== null ? a.finishedAt - b.finishedAt
      : a.finishedAt !== null ? -1 : b.finishedAt !== null ? 1 : this.raceProgress(b) - this.raceProgress(a));
  }
  start(): void { if (this.phase === "ready") this.phase = "countdown"; }
  get canEndEarly(): boolean { return this.phase === "racing" && this.elapsed > 0; }
  endEarly(): boolean {
    if (!this.canEndEarly) return false;
    this.endedEarly = true;
    this.phase = "finished";
    return true;
  }
  resultTime(racer: Racer, rank: number): number {
    const base = this.estimateFinishTime(racer, rank);
    if (!this.endedEarly || racer !== this.player) return base;
    const worst = Math.max(...this.ranking.map((entry, index) => this.estimateFinishTime(entry, index)));
    return base + worst - this.elapsed;
  }
  private estimateFinishTime(racer: Racer, rank: number): number {
    if (racer.finishedAt !== null) return racer.finishedAt;
    const progress = this.raceProgress(racer);
    const remaining = Math.max(0, this.circuit.length * this.laps - progress);
    const averageSpeed = (this.finishDistanceOffset + progress) / this.elapsed;
    const estimate = this.elapsed + remaining / averageSpeed;
    return averageSpeed >= 0.01 && Number.isFinite(estimate) && estimate <= 59 * 60
      ? estimate : Math.max(59 * 60, this.elapsed) + rank + 1;
  }
  recordStartInput(controls: Controls): void {
    if (!this.options.desktopStart || this.phase !== "countdown") return;
    const signal = this.startSignal;
    const accelerating = controls.throttle > 0 || controls.acceleratePressed;
    if (signal === "ready" && (accelerating || controls.brake || controls.brakePressed || controls.nitro)) this.player.falseStart = true;
    if (!accelerating || this.startupInputRecorded) return;
    this.startupInputRecorded = true;
    const sinceSet = 1 - this.countdown;
    if (signal !== "set" || sinceSet > 0.5 + clockTolerance || this.player.falseStart) return;
    const { kartId } = this.player;
    const multiplier = kartId === "wilber" ? 1 : kartId === "pidgin" ? 0.6 : 0.8;
    this.startupBoost = (sinceSet <= 0.3 + clockTolerance ? 8 : 4) * multiplier;
  }
  private startingPose(distance: number, lane: number) {
    const pose = this.circuit.sample(distance, lane);
    return { ...pose, roll: 0, ...this.surfacePose(pose, this.sceneWalls?.groundAt(pose.x, pose.z, pose.y, this.circuit.grades[pose.segment])) };
  }
  private surfacePose(pose: Pose, floor: ReturnType<SceneWalls["groundAt"]>): Pick<Pose, "y" | "pitch" | "roll"> | undefined {
    if (!floor || floor.reset) return;
    const sin = Math.sin(pose.heading), cos = Math.cos(pose.heading);
    const forward = floor.slopeX * sin - floor.slopeZ * cos;
    return { y: floor.y, pitch: Math.atan(forward),
      roll: Math.atan((floor.slopeX * cos + floor.slopeZ * sin) / Math.hypot(1, forward)) };
  }
  rescue(racer = this.player): void {
    const pose = this.startingPose(racer.routeDistance, racer.lane);
    this.clearRescueEffects(racer);
    Object.assign(racer, pose, { previous: { ...pose } });
  }
  private clearRescueEffects(racer: Racer): void {
    this.desktopAi?.reset(racer);
    Object.assign(racer, { rescueAnimation: undefined, speed: 0, sideSpeed: 0, offRoad: 0, unsupported: 0, nitroActive: false, boost: 0, driftCharge: 0,
      bombTime: 0, previousCarrier: undefined, blockedTime: 0, pullTime: 0, anchor: undefined,
      zipperTime: 0, shieldTime: 0, gumTime: 0, parachuteTime: 0, anvilTime: 0, squashTime: 0, swatterTime: 0 });
  }
  private requestRescue(racer: Racer, lane = 0): void {
    if (racer.rescueAnimation || racer.finishedAt !== null) return;
    const from = { x: racer.x, y: racer.y, z: racer.z, heading: racer.heading, pitch: racer.pitch, roll: racer.roll };
    const safe = this.safeRoad.get(racer);
    const distance = safe?.distance ?? racer.routeDistance;
    const road = this.circuit.sample(distance);
    this.clearRescueEffects(racer);
    racer.progress = safe?.progress ?? racer.progress;
    racer.routeDistance = distance;
    racer.segment = road.segment;
    const to = this.startingPose(distance, lane);
    if (safe && this.sceneWalls?.hasGround) {
      // The center line can cross an opening while the shoulder still has road.
      const landing = this.sceneWalls.groundAt(to.x, to.z, to.y);
      if (!landing || landing.reset || Math.abs(landing.y - safe.y) > 1.35) {
        lane = (safe.x - road.x) * Math.cos(road.heading) + (safe.z - road.z) * Math.sin(road.heading);
        to.x = safe.x; to.z = safe.z; to.y = safe.y;
        Object.assign(to, this.surfacePose(to, this.sceneWalls.groundAt(to.x, to.z, to.y)));
      }
    }
    racer.lane = lane;
    if (!this.options.desktopStart) {
      Object.assign(racer, to, { previous: { ...to } });
      return;
    }
    const lift = (pose: Pose, duration: number) => {
      const height = rescueLiftSpeed * duration;
      return this.sceneWalls?.rescueClearance(pose, racer.kartId, height) ?? height;
    };
    racer.rescueAnimation = { elapsed: 0, from, to, rise: lift(from, rescueTransferAt), drop: lift(to, rescueDuration - rescueTransferAt) };
  }
  private advanceRescue(racer: Racer, dt: number): void {
    const animation = racer.rescueAnimation!;
    const previous = animation.elapsed;
    animation.elapsed = Math.min(rescueDuration, previous + dt);
    const underTransfer = animation.elapsed <= rescueTransferAt;
    const pose = underTransfer ? animation.from : animation.to;
    const liftTime = underTransfer ? animation.elapsed : rescueDuration - animation.elapsed;
    const speed = underTransfer ? animation.rise / rescueTransferAt : animation.drop / (rescueDuration - rescueTransferAt);
    Object.assign(racer, pose, { y: pose.y + speed * liftTime });
    if (!underTransfer && previous <= rescueTransferAt) racer.previous = { ...pose, y: racer.y };
    if (animation.elapsed >= rescueDuration - clockTolerance) {
      Object.assign(racer, animation.to);
      racer.rescueAnimation = undefined;
    }
  }
  step(dt: number, controls: Controls): void {
    if (!Number.isFinite(dt) || dt <= 0 || dt > 0.05) return;
    for (const racer of this.racers) racer.previous = { x: racer.x, y: racer.y, z: racer.z, heading: racer.heading, pitch: racer.pitch, roll: racer.roll };
    // Bound relative travel even for head-on impacts during boost or a long accepted tick.
    const speed = Math.max(1, ...this.racers.map((racer) => Math.hypot(racer.speed, racer.sideSpeed))) + 20 * dt + (controls.useItem ? 4.5 : 0);
    const steps = Math.ceil(dt / Math.min(fixedStep, 0.2 / speed));
    const held = controls.rescue || controls.useItem ? { ...controls, rescue: false, useItem: false } : controls;
    for (let step = 0; step < steps; step++) this.tick(dt / steps, step ? held : controls);
  }
  private tick(dt: number, controls: Controls): void {
    if (this.phase === "countdown") {
      if (this.options.desktopStart) {
        this.recordStartInput(controls);
        this.steer(this.player, dt, controls);
      } else if (controls.throttle > 0 && this.countdown > 0.2) this.player.falseStart = true;
      this.countdown -= dt;
      if (this.countdown <= (this.options.desktopStart ? clockTolerance : 0)) {
        this.phase = "racing";
        if (this.options.desktopStart) this.countdown = 0;
        else if (this.player.falseStart) this.player.stun = 1;
      }
      return;
    }
    if (this.phase !== "racing" && this.phase !== "finishing") return;
    const player = this.player;
    const playerControls = this.startPenaltyActive ? { ...controls, throttle: 0, brake: false, nitro: false, rescue: false } : controls;
    if (this.options.desktopStart && this.elapsed === 0) {
      if (playerControls.throttle > 0) player.speed += this.startupBoost;
      else this.startupBoost = 0;
    }
    this.elapsed += dt;
    const previousLap = this.completedLaps(player);
    if (playerControls.rescue) this.requestRescue(player);
    const origins: { x: number; z: number }[] | undefined = this.sceneWalls ? [] : undefined;
    for (let i = 0; i < this.racers.length; i++) {
      const racer = this.racers[i];
      const finished = racer.finishedAt !== null;
      racer.nitroActive = false;
      if (racer.rescueAnimation) { this.advanceRescue(racer, dt); continue; }
      if (finished && !this.options.desktopStart) { racer.speed = 0; racer.sideSpeed = 0; continue; }
      racer.stun = Math.max(0, racer.stun - dt);
      racer.wallImpact = Math.max(0, racer.wallImpact - dt);
      racer.boost = Math.max(0, racer.boost - dt);
      racer.zipperTime = Math.max(0, racer.zipperTime - dt);
      this.effects?.tickKart(racer, dt);
      const origin = (this.sceneWalls || this.lapChecks) && { x: racer.x, y: racer.y, z: racer.z };
      if (i === 0 && !finished) this.drive(racer, dt, playerControls);
      else this.driveAi(racer, i, dt, finished);
      if (this.sceneWalls && origin) this.hitSceneWall(racer, origin);
      this.updateRoad(racer, dt, !finished, origin);
      if (i > 0 && !finished && !racer.rescueAnimation && this.desktopAi && this.completedLaps(racer) < this.laps) {
        const lane = this.desktopAi.recoveryLane(racer, dt, this.circuit.nodes[racer.segment].width);
        if (lane !== undefined) this.requestRescue(racer, lane);
      }
      if (origins) origins[i] = { x: racer.x, z: racer.z };
    }
    for (const racer of resolveKartContacts(this.racers, this.powerups ? (a, b) => this.powerups!.contact(a, b) : undefined)) {
      // Rebase route coordinates after separation without awarding collision-correction distance.
      const origin = origins?.[this.racers.indexOf(racer)];
      if (origin) this.hitSceneWall(racer, origin);
      this.updateRoad(racer, dt, false);
    }
    for (const racer of this.racers) {
      if (racer.finishedAt !== null || racer.rescueAnimation) continue;
      if (this.completedLaps(racer) >= this.laps) racer.finishedAt = this.elapsed;
      const centerHeight = kartCenterHeight(racer.kartId);
      for (let i = 0; i < this.pickups.length; i++) {
        const pickup = this.pickups[i];
        if (pickup.cooldown > 0 || !hitsPickup(racer, pickup, centerHeight)) continue;
        if (pickup.kind.includes("nitro")) racer.nitro = Math.min(nitroCapacity, racer.nitro + (pickup.kind === "big-nitro" ? 3 : 1));
        else if (pickup.kind === "banana") {
          if (this.effects) this.effects.hitBanana(racer, this.elapsed, this.options.mode === "time-trial");
          else { racer.stun = 1; racer.speed *= 0.35; }
        }
        else if (pickup.kind === "bubblegum" && this.powerups) this.powerups.hitGum(racer);
        else if (this.powerups) this.powerups.collect(racer, i, this.elapsed, this.ranking.indexOf(racer) + 1);
        else racer.item = true;
        pickup.cooldown = this.effects ? 2 : 7;
      }
    }
    for (const pickup of this.pickups) pickup.cooldown = Math.max(0, pickup.cooldown - dt);
    for (let i = this.traps.length - 1; i >= 0; i--) {
      const trap = this.traps[i];
      trap.lifetime -= dt;
      for (const racer of this.racers) if (racer.id !== trap.owner && Math.abs(racer.y - trap.y) < 3 && Math.hypot(racer.x - trap.x, racer.z - trap.z) < 1.2) {
        racer.stun = 1.2; racer.speed *= 0.4; trap.lifetime = 0;
      }
      if (trap.lifetime <= 0) this.traps.splice(i, 1);
    }
    this.powerups?.step(dt, this.powerups.props.some(prop => prop.kind === "rubberBall") ? this.ranking : undefined);
    const lap = this.completedLaps(player);
    if (lap > Math.max(0, previousLap) && this.lapTimes.length < lap) {
      this.lapTimes.push(this.elapsed - this.lapTime);
      this.lapTime = this.elapsed;
      if (this.options.desktopStart && this.laps > 1 && lap === this.laps - 1) this.lastLapNoticeAt = this.elapsed;
    }
    if (this.options.desktopStart && this.laps > 1 && this.lastLapSoundAt === undefined &&
        this.racers.some((racer) => this.completedLaps(racer) >= this.laps - 1)) this.lastLapSoundAt = this.elapsed;
    if (player.finishedAt !== null) this.phase = this.options.desktopStart && this.elapsed - player.finishedAt < desktopFinishDelay - clockTolerance
      ? "finishing" : "finished";
  }
  private hitSceneWall(racer: Racer, origin: { x: number; z: number }): void {
    if ((this.sceneWalls?.resolve(racer, origin) ?? 0) > 2) {
      racer.boost = 0;
      racer.zipperTime = 0;
      racer.driftCharge = 0;
      racer.wallImpact = 0.16;
    }
  }
  private steer(racer: Racer, dt: number, controls: Controls): void {
    const steering = clamp(controls.steer, -1, 1);
    if (controls.driftDirection !== undefined) {
      // STK's digital steering returns to center faster than it turns toward full lock.
      const centering = racer.steering !== 0 && Math.sign(steering) !== Math.sign(racer.steering);
      const turnTime = centering ? 0.1 : Math.abs(racer.steering) <= 0.5 ? 0.17 : 0.28;
      racer.steering += clamp(steering - racer.steering, -dt / turnTime, dt / turnTime);
    } else {
      const response = 6 + 0.12 * (controls.steeringSensitivity ?? 50);
      racer.steering += (steering - racer.steering) * (1 - Math.exp(-dt * response));
    }
  }
  private drive(racer: Racer, dt: number, controls: Controls): void {
    if (this.powerups && controls.useItem && racer.powerup) {
      this.powerups.use(racer, controls.itemRear ?? controls.lookBack ?? false, this.elapsed, this.ranking);
    } else if (controls.useItem && racer.zipperCount > 0) {
      racer.zipperCount--;
      if (this.options.desktopStart) activateZipper(racer);
      else { racer.boost = 3.5; racer.speed += 4.5; }
    }
    if (!this.powerups && controls.useItem && racer.item) {
      const x = racer.x - Math.sin(racer.heading) * 2.5, z = racer.z + Math.cos(racer.heading) * 2.5;
      this.traps.push({ x, z, y: this.circuit.project(x, z, racer.segment).y, lifetime: 18, owner: racer.id });
      racer.item = false;
    }
    if (!this.options.desktopStart && !racer.startBoostApplied && controls.throttle > 0) {
      racer.startBoostApplied = true;
      if (!racer.falseStart && this.elapsed <= 0.5) { racer.speed += this.elapsed <= 0.3 ? 8 : 4; racer.boost = 0.4; }
    }
    this.steer(racer, dt, controls);
    const keyboard = controls.driftDirection !== undefined;
    const drifting = controls.drift && (keyboard ? controls.driftDirection !== 0 : Math.abs(racer.steering) > 0.25) && racer.speed > 10;
    if (drifting) racer.driftCharge = Math.min(3, racer.driftCharge + dt);
    else {
      if ((!keyboard || !controls.drift) && racer.driftCharge >= 1) racer.boost = racer.driftCharge >= 3 ? 4 : 3;
      racer.driftCharge = 0;
    }
    const nitro = controls.nitro && racer.nitro > 0 && racer.speed > 3 && controls.throttle > 0;
    racer.nitroActive = nitro;
    const light = racer.kartId === "wilber", heavy = racer.kartId === "pidgin";
    if (nitro) burnNitro(racer, dt);
    const boosting = nitro || racer.boost > 0, zipper = Math.min(1, racer.zipperTime);
    // STK keeps the startup speed increase for five seconds and fades it over five more.
    const startupFade = this.startupBoost ? clamp((2 * startupBoostSeconds - this.elapsed) / startupBoostSeconds, 0, 1) : 0;
    const baseSpeed = engineMaxSpeed(racer.kartId, this.options.difficulty);
    const falseStartStun = !this.options.desktopStart && racer.falseStart && this.elapsed < 1;
    const increase = Math.max(boosting ? 5 : 0, 0.9 * this.startupBoost * startupFade, 15 * zipper, racer.pullTime > 0 ? 7 : 0);
    const maxSpeed = racer.stun > 0 ? (falseStartStun ? 0 : 9) : (baseSpeed + increase) * powerupSpeedFactor(racer);
    const acceleration = clamp(controls.throttle, -1, 1) * (11 + 6 * Math.max(boosting ? 1 : startupFade, zipper)) - 0.07 * racer.speed;
    racer.speed = clamp(racer.speed + acceleration * dt, -8, Math.max(maxSpeed, racer.speed - 20 * dt));
    if (controls.brake) racer.speed = Math.max(controls.allowReverse === false ? 0 : -baseSpeed * 0.65 * (light ? 0.8 : heavy ? 0.7 : 0.75), racer.speed - 15 * dt);
    if (controls.throttle === 0) racer.speed *= Math.exp(-dt * 0.5);
    const driftSide = drifting ? controls.driftDirection : undefined;
    const turn = driftSide ? 0.5 * driftSide + 0.3 * racer.steering : racer.steering;
    racer.heading += turn * clamp(racer.speed / 11, -0.6, 1.9) * (drifting ? 1.2 : 0.92) * dt;
    racer.sideSpeed *= Math.exp(-dt * 8);
    const forward = this.horizontalSpeed(racer);
    racer.x += (Math.sin(racer.heading) * forward + Math.cos(racer.heading) * racer.sideSpeed) * dt;
    racer.z += (-Math.cos(racer.heading) * forward + Math.sin(racer.heading) * racer.sideSpeed) * dt;
  }
  private horizontalSpeed(racer: Racer): number {
    const grade = this.circuit.grades[racer.segment];
    return this.sceneWalls?.hasGround && Math.abs(grade) > maxRoadGrade ? racer.speed / Math.hypot(1, grade) : racer.speed;
  }
  private updateRoad(racer: Racer, dt: number, advance = true, origin?: Vec3): void {
    const road = this.circuit.project(racer.x, racer.z, racer.segment);
    // Keep the route's deck at crossings. A continuous ramp can also climb
    // beyond the route query's height window, even in the middle of the lane.
    const grade = Math.abs(this.circuit.grades[road.segment]);
    const reachable = 0.2 + 2 * Math.hypot(racer.speed, racer.sideSpeed) * dt;
    let floor = this.sceneWalls?.groundAt(racer.x, racer.z, road.y, grade);
    const outer = road.lateral > road.width * 0.35;
    if (floor ? outer && Math.abs(floor.y - racer.y) > reachable : outer || racer.y > road.y) {
      const bank = this.sceneWalls?.groundAt(racer.x, racer.z, racer.y);
      if (bank && Math.abs(bank.y - racer.y) <= reachable) floor = bank;
    }
    // A near-vertical chute can overlap a flat plank far below the road.
    const chute = this.sceneWalls?.hasGround && !outer && !floor?.reset && grade > maxRoadGrade;
    if (chute && floor && Math.hypot(floor.slopeX, floor.slopeZ) < 1) floor = undefined;
    const surface = this.surfacePose(racer, floor);
    const supported = surface && (chute || Math.abs(surface.y - racer.y) <= reachable);
    // Some authored jumps have no floor along the route. Keep the central corridor
    // traversable but don't extend its virtual road across a cliff or a reset zone.
    const unsupported = this.sceneWalls?.hasGround && !supported && (floor?.reset || outer);
    if (advance) {
      racer.unsupported = unsupported ? racer.unsupported + dt : 0;
      if (racer.unsupported >= (floor?.reset ? 0.05 : 0.18)) {
        this.requestRescue(racer);
        return;
      }
    }
    const previousDistance = racer.routeDistance;
    let delta = road.distance - previousDistance;
    if (delta > this.circuit.length / 2) delta -= this.circuit.length;
    if (delta < -this.circuit.length / 2) delta += this.circuit.length;
    const canAdvance = Math.abs(delta) <= Math.hypot(racer.speed, racer.sideSpeed) * dt * 3 + 0.5 &&
      (road.lateral < road.width * 0.8 || supported && road.lateral < road.width * 1.5);
    // Rebase the player's steering target on a supported bend without awarding
    // distance or a gate. AI movement uses the last validated distance as its
    // path origin, so changing it here would skip part of the AI's route.
    if (!advance || canAdvance || supported && racer === this.player) {
      if (advance && canAdvance && !unsupported) racer.progress = Math.max(-10, racer.progress + delta);
      racer.routeDistance = this.circuit.wrap(road.distance);
    }
    racer.segment = road.segment;
    // A small hole in the road mesh can reveal terrain beneath a bridge.
    // Keep the current surface when the vertical change exceeds what this tick can traverse.
    if (supported) Object.assign(racer, surface);
    else if (!unsupported) {
      racer.y = chute ? road.y : racer.y + (road.y - racer.y) * (1 - Math.exp(-dt * 25));
      racer.pitch = this.circuit.sample(road.distance).pitch;
      racer.roll = 0;
    }
    if (!advance) return;
    if ((supported || !this.sceneWalls?.hasGround) && canAdvance && road.lateral < road.width * 0.4 &&
        (Math.abs(racer.y - road.y) < 1.35 || !this.safeRoad.has(racer)))
      this.safeRoad.set(racer, { distance: racer.routeDistance, progress: racer.progress, x: racer.x, y: racer.y, z: racer.z });
    if (origin && !unsupported && canAdvance && delta > 0) {
      const wrap = road.distance < previousDistance && previousDistance > this.circuit.length * 0.9 && road.distance < this.circuit.length * 0.1;
      // Imported finish decks can sit below the driveline. Only trust a matching
      // ground sample within the same vertical band used for safe-road recovery.
      const height = origin.y - road.y;
      const onDeck = surface && Math.abs(surface.y - road.y) < 1.35 && Math.abs(origin.y - surface.y) <= reachable;
      const onRoad = road.lateral < road.width * 0.5 && height <= 4 && (height >= -1 || !!onDeck);
      this.lapChecks?.get(racer)?.advance(origin, racer, wrap && onRoad);
    }
    // Navigation quads are narrower than the playable road on several tracks.
    // Slow materials define a speed cap, never a countdown to an automatic rescue.
    if (supported && floor) {
      if (floor.maxSpeed < 1) {
        racer.offRoad += dt;
        const blend = floor.slowdown > 0 ? Math.min(1, racer.offRoad / floor.slowdown) : 1;
        const cap = engineMaxSpeed(racer.kartId, this.options.difficulty) * (1 - blend * (1 - floor.maxSpeed));
        racer.speed = Math.min(racer.speed, cap);
      } else racer.offRoad = 0;
      return;
    }
    // A missing triangle is not a slow material. Only use the old navigation
    // fallback for tracks without a collision floor.
    if (this.sceneWalls?.hasGround) {
      racer.offRoad = 0;
      return;
    }
    if (road.lateral > road.width * 0.5) {
      racer.speed *= Math.exp(-dt * 1.5);
      racer.offRoad += dt;
    } else racer.offRoad = 0;
    if (road.lateral > road.width * 1.5 || racer.offRoad > 3) this.requestRescue(racer);
  }
  private driveAi(racer: Racer, index: number, dt: number, finished: boolean): void {
    const ahead = this.circuit.sample(racer.routeDistance + 12);
    const turn = Math.abs(angleDelta(ahead.heading - racer.heading));
    if (!finished && this.powerups && racer.powerup) this.powerups.useAi(racer, this.elapsed, turn, this.ranking);
    const baseSpeed = 25 * [0.6, 0.8, 0.92, 1][clamp(Math.floor(this.options.difficulty), 0, 3)];
    const cruiseSpeed = baseSpeed * (0.78 + index * 0.025) - Math.min(6, turn * 5);
    const plan = finished ? undefined : this.desktopAi?.guide(this, racer);
    const speedFactor = powerupSpeedFactor(racer);
    const nitro = !finished && this.options.desktopStart && racer.stun === 0 && racer.offRoad === 0 && speedFactor === 1 &&
      racer.zipperTime === 0 && racer.speed >= cruiseSpeed * 0.85 && (plan?.speedLimit ?? Infinity) >= cruiseSpeed + 5 && this.boostAiOnStraight(racer, turn, dt);
    const boost = Math.max(nitro ? 5 : 0, 15 * Math.min(1, racer.zipperTime), plan?.draftBoost ?? 0, racer.pullTime > 0 ? 7 : 0);
    const targetSpeed = finished ? cruiseSpeed * 0.45 : racer.stun > 0 ? 8 : Math.min(cruiseSpeed + boost, plan?.speedLimit ?? Infinity) * speedFactor;
    racer.speed += clamp(targetSpeed - racer.speed, -16 * dt, (nitro ? 15 : 9) * dt);
    const distance = this.horizontalSpeed(racer) * dt;
    const lane = finished ? racer.lane : plan?.lane ?? racer.lane + Math.sin(this.elapsed * 0.7 + index) * 0.3;
    const origin = this.circuit.sample(racer.routeDistance, lane), pose = this.circuit.sample(racer.routeDistance + distance, lane);
    // Follow the same route, but keep collision displacement and return to the lane at a bounded rate.
    const cos = Math.cos(origin.heading), sin = Math.sin(origin.heading);
    const steeringRate = plan ? aiSteeringRate : 1.5;
    const correction = clamp(((origin.x - racer.x) * cos + (origin.z - racer.z) * sin) * 2, -steeringRate, steeringRate);
    racer.sideSpeed *= Math.exp(-dt * 8);
    // Rotating the lane offset at a segment boundary can skip several metres
    // vertically on a chute. Let the bounded lane correction handle the turn.
    const chute = this.sceneWalls?.hasGround && Math.abs(this.circuit.grades[racer.segment]) > maxRoadGrade;
    racer.x += (chute ? sin * distance : pose.x - origin.x) + cos * (racer.sideSpeed + correction) * dt;
    racer.z += (chute ? -cos * distance : pose.z - origin.z) + sin * (racer.sideSpeed + correction) * dt;
    racer.heading += angleDelta(pose.heading - racer.heading) * (1 - Math.exp(-dt * 9));
    racer.pitch = pose.pitch;
  }
  private boostAiOnStraight(racer: Racer, turn: number, dt: number): boolean {
    const ahead = this.circuit.sample(racer.routeDistance + Math.max(26, racer.speed * 1.5));
    if (turn > 0.24 || Math.abs(angleDelta(ahead.heading - racer.heading)) > 0.24) return false;
    if (racer.zipperCount > 0 && this.options.difficulty >= 1) {
      racer.zipperCount--;
      activateZipper(racer);
      return false;
    }
    const reserve = [Infinity, 0, 4, 8][this.options.difficulty] ?? Infinity;
    const remaining = this.circuit.length * this.laps - this.raceProgress(racer);
    if (racer.nitro <= (remaining > racer.speed * 8 ? reserve : 0) || this.options.difficulty === 0) return false;
    burnNitro(racer, dt);
    return true;
  }
}
