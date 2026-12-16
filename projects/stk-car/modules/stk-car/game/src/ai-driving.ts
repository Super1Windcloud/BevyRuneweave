import { kartModelBounds } from "./kart-collision.js";
import { angleDelta, clamp, nitroCapacity, type Race, type Racer, type Vec3 } from "./race.js";

interface Ahead { gap: number; lane: number; }
interface Obstacle extends Ahead { clearance: number; speed: number; }
interface Plan { lane: number; limit: number; thinkAt: number; wakeCharge: number; wakeUntil: number; }
export const aiSteeringRate = 4;

export class DesktopAiDriving {
  private readonly plans = new Map<Racer, Plan>();
  private readonly progress = new WeakMap<Racer, { distance: number; idle: number; retryAt: number; attempts: number }>();

  /** A spinning kart can report full speed while oscillating around one route node. */
  recoveryLane(racer: Racer, dt: number, width: number): number | undefined {
    let state = this.progress.get(racer);
    if (!state) {
      state = { distance: racer.progress, idle: 0, retryAt: racer.progress, attempts: 0 };
      this.progress.set(racer, state);
    }
    if (racer.progress >= state.distance + 1 || racer.stun > 0) {
      state.distance = racer.progress;
      state.idle = 0;
      if (racer.progress > state.retryAt + 12) state.attempts = 0;
      return;
    }
    state.idle += dt;
    if (state.idle < 2.5) return;
    state.idle = 0;
    state.distance = state.retryAt = racer.progress;
    // Try the center first, then alternate sides if the center itself is blocked.
    const offset = Math.min(2, this.edge(racer, width));
    return [0, -offset, offset][state.attempts++ % 3];
  }

  reset(racer: Racer): void { this.plans.delete(racer); }

  guide(race: Race, racer: Racer): { lane: number; speedLimit: number; draftBoost: number } {
    let plan = this.plans.get(racer);
    if (!plan) {
      plan = { lane: racer.lane, limit: Infinity, thinkAt: 0, wakeCharge: 0, wakeUntil: 0 };
      this.plans.set(racer, plan);
    }
    if (race.elapsed >= plan.thinkAt) this.chooseLine(race, racer, plan);
    const width = race.circuit.sample(racer.routeDistance).width;
    const edge = this.edge(racer, width);
    return { lane: clamp(plan.lane, -edge, edge), speedLimit: plan.limit, draftBoost: plan.wakeUntil > race.elapsed ? 3.5 : 0 };
  }

  private edge(racer: Racer, width: number): number {
    const { min, max } = kartModelBounds(racer.kartId);
    return Math.max(0, width * 0.47 - (max[0] - min[0]) / 2 - 0.15);
  }

  private chooseLine(race: Race, racer: Racer, plan: Plan): void {
    const { circuit, elapsed } = race, look = clamp(racer.speed * 1.1, 9, 24), interval = 0.1;
    plan.thinkAt = elapsed + interval;
    const origin = circuit.sample(racer.routeDistance), laneNow = this.lateral(racer, origin);
    const samples = [origin, ...[4, 8, 12].map((meters) => circuit.sample(racer.routeDistance + meters))];
    const edge = Math.min(...samples.map(({ width, heading }) => Math.min(this.edge(racer, width),
      Math.abs(angleDelta(heading - origin.heading)) > 0.6 ? 1.5 : Infinity)));
    const obstacles: Obstacle[] = [], pickups: Ahead[] = [];
    let wake = false;
    const locate = (position: Vec3): Ahead | undefined => {
      if (Math.hypot(position.x - racer.x, position.z - racer.z) > look + 4) return undefined;
      const projected = circuit.project(position.x, position.z, racer.segment);
      const gap = circuit.wrap(projected.distance - racer.routeDistance);
      if (gap < 0.1 || gap > look || Math.abs(position.y - projected.y) > 1.35 || projected.lateral > projected.width * 0.5) return undefined;
      return { gap, lane: this.lateral(position, circuit.sample(projected.distance)) };
    };
    for (const other of race.racers) {
      if (other === racer || other.finishedAt !== null || other.rescueAnimation) continue;
      const ahead = locate(other);
      if (!ahead || Math.abs(other.y - circuit.sample(other.routeDistance).y) > 1.35) continue;
      const sameHeading = Math.abs(angleDelta(racer.heading - other.heading)) < 0.28;
      const following = sameHeading && ahead.gap > 5 && ahead.gap < 14 && Math.abs(ahead.lane - laneNow) < 0.85 && other.speed > 8 && racer.speed > 8;
      if (following) wake = true;
      if (!following || other.speed < racer.speed - 4) obstacles.push({ ...ahead, clearance: 1.9, speed: sameHeading ? other.speed : 0 });
    }
    for (const item of race.pickups) {
      if (item.cooldown > 0 || Math.hypot(item.position[0] - racer.x, item.position[2] - racer.z) > look + 4) continue;
      const [x, y, z] = item.position, ahead = locate({ x, y, z });
      if (!ahead) continue;
      if (item.kind === "banana" || item.kind === "bubblegum") obstacles.push({ ...ahead, clearance: 1.6, speed: 0 });
      else if (item.kind === "item" ? !racer.powerup && !racer.item : item.kind.endsWith("-nitro") && racer.nitro < nitroCapacity - 2) pickups.push(ahead);
    }
    for (const prop of race.powerups?.props ?? []) {
      if (prop.owner === racer) continue;
      const ahead = locate(prop);
      if (!ahead) continue;
      if (prop.kind === "bubblegum" && race.powerups?.switched) {
        if (racer.nitro < nitroCapacity - 2) pickups.push(ahead);
      } else obstacles.push({ ...ahead, clearance: 1.6, speed: 0 });
    }
    for (const trap of race.traps) {
      if (trap.owner === racer.id) continue;
      const ahead = locate(trap);
      if (ahead) obstacles.push({ ...ahead, clearance: 1.7, speed: 0 });
    }

    const intersects = (target: Ahead, lane: number, radius: number) => {
      const reach = aiSteeringRate * target.gap / Math.max(6, racer.speed);
      return Math.abs(laneNow + clamp(lane - laneNow, -reach, reach) - target.lane) < radius;
    };
    let best = Infinity;
    const targetLanes = [racer.lane, 0, -edge, edge, laneNow, ...pickups.map(({ lane }) => lane)];
    for (const candidate of targetLanes) {
      const lane = clamp(candidate, -edge, edge);
      let cost = 0.48 * Math.abs(lane - laneNow) + 0.12 * Math.abs(lane - racer.lane);
      let limit = Infinity;
      for (const obstacle of obstacles) {
        if (!intersects(obstacle, lane, obstacle.clearance)) continue;
        cost += 8 + 8 * (1 - obstacle.gap / look);
        limit = Math.min(limit, obstacle.speed + Math.max(2, (obstacle.gap - 2) * 0.95));
      }
      if (pickups.some((pickup) => Math.abs(lane - pickup.lane) < 0.85 && intersects(pickup, lane, 0.95))) cost -= 3.5;
      if (cost < best) { best = cost; plan.lane = lane; plan.limit = limit; }
    }

    const straight = Math.abs(angleDelta(circuit.sample(racer.routeDistance + look).heading - origin.heading)) < 0.25;
    if (wake && straight && racer.stun === 0 && racer.offRoad === 0 && race.options.difficulty >= 1 && plan.wakeUntil <= elapsed) {
      plan.wakeCharge += interval;
      if (plan.wakeCharge >= 0.8) { plan.wakeUntil = elapsed + 0.9; plan.wakeCharge = 0; }
    } else plan.wakeCharge = 0;
    if (!straight || racer.stun > 0 || racer.offRoad > 0) plan.wakeUntil = 0;
  }

  private lateral(point: Vec3, pose: Vec3 & { heading: number }): number {
    return (point.x - pose.x) * Math.cos(pose.heading) + (point.z - pose.z) * Math.sin(pose.heading);
  }
}
