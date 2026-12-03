import type { Vec3 } from "./race.js";

export interface LapGate { a: readonly [number, number, number]; b: readonly [number, number, number]; }
export interface LapCheckData { groups: readonly (readonly LapGate[])[]; finish: readonly LapGate[]; }

/** Intersect the swept kart position with the authored check line's vertical strip. */
function crosses(from: Vec3, to: Vec3, { a, b }: LapGate): boolean {
  const dx = to.x - from.x, dz = to.z - from.z;
  const gx = b[0] - a[0], gz = b[2] - a[2];
  const determinant = dx * gz - dz * gx;
  if (Math.abs(determinant) < 1e-8) return false;
  const qx = a[0] - from.x, qz = a[2] - from.z;
  const travel = (qx * gz - qz * gx) / determinant;
  const gate = (qx * dz - qz * dx) / determinant;
  if (travel <= 0 || travel > 1 || gate < 0 || gate > 1) return false;
  const height = from.y + (to.y - from.y) * travel - (a[1] + (b[1] - a[1]) * gate);
  // Allow for the difference between imported road geometry and the original collision mesh.
  return height >= -1.15 && height <= 4;
}

export class LapProgress {
  laps = 0;
  private next = 0;
  private readonly groups: LapCheckData["groups"];

  constructor(private readonly checks: LapCheckData, reverse: boolean) {
    this.groups = reverse ? [...checks.groups].reverse() : checks.groups;
  }

  advance(from: Vec3, to: Vec3, mainFinish: boolean): void {
    const gates = this.groups[this.next];
    if (gates) {
      if (gates.some((gate) => crosses(from, to, gate))) this.next++;
      return;
    }
    if (mainFinish || this.checks.finish.some((gate) => crosses(from, to, gate))) {
      this.laps++;
      this.next = 0;
    }
  }
}
