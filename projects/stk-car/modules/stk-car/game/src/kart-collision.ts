import { kartBodies } from "./kart-bodies.js";
import type { Racer } from "./race.js";

export interface KartContact { x: number; z: number; depth: number; }

export function kartModelBounds(kartId: string) {
  return kartBodies[kartId as keyof typeof kartBodies] ?? kartBodies.tux;
}

/** STK's default center of gravity, limited by the kart's length. */
export function kartCenterHeight(kartId: string): number {
  const { min, max } = kartModelBounds(kartId);
  return Math.min(max[1] - min[1], (max[2] - min[2]) * 0.6) / 2;
}

export function kartFootprint(racer: Racer) {
  const { min, max } = kartModelBounds(racer.kartId);
  const cos = Math.cos(racer.heading), sin = Math.sin(racer.heading), x = (min[0] + max[0]) / 2, z = (min[2] + max[2]) / 2;
  return { x: racer.x + cos * x - sin * z, z: racer.z + sin * x + cos * z,
    right: { x: cos, z: sin }, back: { x: -sin, z: cos },
    width: (max[0] - min[0]) / 2, length: (max[2] - min[2]) / 2,
    bottom: racer.y, top: racer.y + max[1] - min[1] };
}

/** Oriented chassis footprints, using the packaged body/wheel bounds rather than center distance. */
export function kartContact(a: Racer, b: Racer): KartContact | null {
  if (a.finishedAt !== null || b.finishedAt !== null || a.rescueAnimation || b.rescueAnimation) return null;
  const first = kartFootprint(a), second = kartFootprint(b);
  if (first.top <= second.bottom || second.top <= first.bottom) return null;
  const dx = second.x - first.x, dz = second.z - first.z;
  if (Math.hypot(dx, dz) > Math.hypot(first.width, first.length) + Math.hypot(second.width, second.length)) return null;
  let contact = { x: 0, z: 0, depth: Infinity };
  for (const axis of [first.right, first.back, second.right, second.back]) {
    const extent = (box: typeof first) => box.width * Math.abs(box.right.x * axis.x + box.right.z * axis.z) + box.length * Math.abs(box.back.x * axis.x + box.back.z * axis.z);
    const distance = dx * axis.x + dz * axis.z, depth = extent(first) + extent(second) - Math.abs(distance);
    if (depth <= 0) return null;
    if (depth < contact.depth) {
      const sign = distance < 0 ? -1 : 1;
      contact = { x: axis.x * sign, z: axis.z * sign, depth };
    }
  }
  return contact;
}

export function kartVelocity(racer: Racer): { x: number; z: number } {
  return { x: Math.sin(racer.heading) * racer.speed + Math.cos(racer.heading) * racer.sideSpeed,
    z: -Math.cos(racer.heading) * racer.speed + Math.sin(racer.heading) * racer.sideSpeed };
}

/** Resolve every pair symmetrically; lateral impulses remain on each existing racer until grip damps them. */
export function resolveKartContacts(racers: Racer[], onContact?: (a: Racer, b: Racer) => void): Set<Racer> {
  const moved = new Set<Racer>();
  // Revisit earlier pairs when a third kart pushes them back together.
  for (let iteration = 0; iteration < 16; iteration++) {
    let overlap = false;
    for (let i = 0; i < racers.length; i++) for (let j = i + 1; j < racers.length; j++) {
      const a = racers[i], b = racers[j], contact = kartContact(a, b);
      if (!contact) continue;
      if (iteration === 0) onContact?.(a, b);
      overlap = true; moved.add(a); moved.add(b);
      const { x, z, depth } = contact, separation = (depth + 0.0001) / 2;
      a.x -= x * separation; a.z -= z * separation; b.x += x * separation; b.z += z * separation;
      const av = kartVelocity(a), bv = kartVelocity(b), closing = (bv.x - av.x) * x + (bv.z - av.z) * z;
      if (closing >= 0) continue;
      // Equal-mass arcade response with low restitution; separating contacts receive no extra kick.
      const impulse = -closing * 1.1 / 2;
      for (const [racer, v, sign] of [[a, av, -1], [b, bv, 1]] as const) {
        const vx = v.x + sign * impulse * x, vz = v.z + sign * impulse * z;
        racer.speed = vx * Math.sin(racer.heading) - vz * Math.cos(racer.heading);
        racer.sideSpeed = vx * Math.cos(racer.heading) + vz * Math.sin(racer.heading);
      }
    }
    if (!overlap) break;
  }
  return moved;
}
