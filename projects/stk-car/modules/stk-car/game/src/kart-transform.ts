import { angleDelta, type Pose, type Vec3 } from "./race.js";
import { kartCenterHeight } from "./kart-collision.js";
import type { CameraProfile } from "./camera-settings.js";
import type { SceneWalls } from "./scene-walls.js";

type Matrix3 = readonly [number, number, number, number, number, number, number, number, number];
type Euler = readonly [number, number, number];
export interface KartFrame { position: Vec3; rotation: Euler; basis: Matrix3; mountBasis: Matrix3; }

/** The runtime consumes intrinsic XYZ angles (Rx * Ry * Rz). */
function eulerXyz(m: Matrix3): Euler {
  const y = Math.asin(Math.max(-1, Math.min(1, m[2])));
  return Math.abs(m[2]) < 1 - 1e-12
    ? [Math.atan2(-m[5], m[8]), y, Math.atan2(-m[1], m[0])]
    : [Math.atan2(m[7], m[4]), y, 0];
}

/** Heading is about world Y; slope and lean are about the kart's local axes. */
export function kartFrame(pose: Pose, lean = 0, lift = 0): KartFrame {
  const cy = Math.cos(-pose.heading), sy = Math.sin(-pose.heading);
  const cx = Math.cos(pose.pitch), sx = Math.sin(pose.pitch);
  const rotated = (roll: number): Matrix3 => {
    const cz = Math.cos(roll), sz = Math.sin(roll);
    return [cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx, cx * sz, cx * cz, -sx,
      -sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx];
  };
  const roll = pose.roll ?? 0, mountBasis = rotated(roll), basis = lean ? rotated(roll + lean) : mountBasis;
  // STK compensates wheel positions for visual body lean, keeping their mounting plane on the road.
  return { position: { x: pose.x, y: pose.y + lift, z: pose.z }, basis, mountBasis, rotation: eulerXyz(basis) };
}

/** Sample after interpolation so the wheels can straddle two road triangles.
 * Lift the whole assembly and keep the same pose for camera and attachments. */
export function supportedPose(pose: Pose, wheels: readonly { position: readonly number[] }[], walls?: SceneWalls): Pose {
  if (!walls?.hasGround) return pose;
  const center = walls.visualHeight(pose.x, pose.z, pose.y) - pose.y;
  // Fit pitch to the two axles, then recheck their rotated contact points.
  for (let pass = 0; pass < 2; pass++) {
    const m = kartFrame(pose).mountBasis;
    let front = 0, rear = 0, frontZ = 0, rearZ = 0;
    for (const wheel of wheels) {
      const [side, , back] = wheel.position;
      const x = pose.x + m[0] * side + m[2] * back;
      const y = pose.y + m[3] * side + m[5] * back;
      const z = pose.z + m[6] * side + m[8] * back;
      const lift = walls.visualHeight(x, z, y, pose.y) - y;
      if (back < 0) { front = Math.max(front, lift); frontZ = back; }
      else { rear = Math.max(rear, lift); rearZ = back; }
    }
    const span = rearZ - frontZ;
    if (pass === 0 && span > 0 && Math.abs(front - rear) > 0.02) {
      pose = { ...pose, pitch: Math.atan2(Math.sin(pose.pitch) * span + front - rear, Math.cos(pose.pitch) * span) };
      continue;
    }
    const lift = Math.max(center, front, rear);
    return lift > 0 ? { ...pose, y: pose.y + lift } : pose;
  }
  return pose;
}

/** Single-player Standard camera, with STK's FOV and speed-dependent distance. */
export function raceCamera(pose: Pose, kartId: string, speed: number, topSpeed: number, rear: boolean) {
  const ratio = Math.max(-0.12, speed / topSpeed);
  const distance = rear ? -2 : Math.max(2, (2.8 + 5.6 * ratio) * Math.sqrt(0.2));
  const height = rear ? 0.75 + 2 * Math.tan(5 * Math.PI / 180) : 0.85 + ratio / 2.5;
  const targetHeight = rear ? 0.75 : 0.5;
  return cameraView(pose, kartId, distance, height, targetHeight, 80);
}

function cameraView(pose: Pose, kartId: string, distance: number, height: number, targetHeight: number, fov: number) {
  const { mountBasis: m } = kartFrame(pose);
  const center = kartCenterHeight(kartId);
  return [pose.x + m[1] * height + m[2] * distance, pose.y + center + m[4] * height + m[5] * distance,
    pose.z + m[7] * height + m[8] * distance, pose.x + m[1] * targetHeight, pose.y + center + m[4] * targetHeight,
    pose.z + m[7] * targetHeight, fov] as const;
}

export class DesktopRaceCamera {
  private chase?: { profile: CameraProfile; distance: number; height: number; heading: number; pitch: number; roll: number };

  view(pose: Pose, kartId: string, speed: number, topSpeed: number, rear: boolean, profile: CameraProfile, dt: number) {
    const { fov, camera_distance: distance, camera_angle: angle, smooth_position: positionTime, smooth_rotation: rotationTime } = profile;
    const radians = Math.PI / 180;
    const smooth = positionTime > 0 || rotationTime > 0;
    const ratio = Math.max(-0.12, speed / topSpeed);
    const wantedDistance = smooth ? Math.max(distance * 2, (2.8 + 5.6 * ratio) * Math.sqrt(positionTime)) : distance;
    const wantedHeight = (smooth ? 0.85 + ratio / 2.5 : 0.75) + distance * Math.tan(angle * radians);
    const roll = pose.roll ?? 0;

    // Smooth the forward offset and orientation independently while keeping the kart position current.
    // Keep tracking it during rear view so releasing the button returns to the live chase camera.
    if (!this.chase || this.chase.profile !== profile) {
      this.chase = { profile, distance: wantedDistance, height: wantedHeight, heading: pose.heading, pitch: pose.pitch, roll };
    } else {
      const positionWeight = positionTime > 0 ? Math.min(1, dt / positionTime) : 1;
      const rotationWeight = rotationTime > 0 ? Math.min(1, dt / rotationTime) : 1;
      this.chase.distance += (wantedDistance - this.chase.distance) * positionWeight;
      this.chase.height += (wantedHeight - this.chase.height) * positionWeight;
      this.chase.heading += angleDelta(pose.heading - this.chase.heading) * rotationWeight;
      this.chase.pitch += angleDelta(pose.pitch - this.chase.pitch) * rotationWeight;
      this.chase.roll += angleDelta(roll - this.chase.roll) * rotationWeight;
    }
    if (rear) {
      const rearDistance = profile.backward_camera_distance;
      return cameraView(pose, kartId, -rearDistance, 0.75 + rearDistance * Math.tan(profile.backward_camera_angle * radians), 0.75, fov);
    }
    const chase = this.chase;
    return cameraView({ ...pose, heading: chase.heading, pitch: chase.pitch, roll: chase.roll }, kartId, chase.distance, chase.height, smooth ? 0.5 : 0.75, fov);
  }
}

/** Keep the XML axle pivot; compose parent * steering(Y) * rolling(X). */
export function wheelTransform(frame: KartFrame, mount: readonly number[], spin: number, steering: number): { position: Vec3; rotation: Euler } {
  const m = frame.basis, p = frame.mountBasis, [x, y, z] = mount, cy = Math.cos(steering), sy = Math.sin(steering), cx = Math.cos(spin), sx = Math.sin(spin);
  const local: Matrix3 = [cy, sy * sx, sy * cx, 0, cx, -sx, -sy, cy * sx, cy * cx];
  const rotation: [...Matrix3] = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let row = 0; row < 3; row++) for (let column = 0; column < 3; column++) {
    rotation[row * 3 + column] = m[row * 3] * local[column] + m[row * 3 + 1] * local[3 + column] + m[row * 3 + 2] * local[6 + column];
  }
  return { position: { x: frame.position.x + p[0] * x + p[1] * y + p[2] * z,
    y: frame.position.y + p[3] * x + p[4] * y + p[5] * z, z: frame.position.z + p[6] * x + p[7] * y + p[8] * z },
  rotation: eulerXyz(rotation) };
}

export function advanceWheelSpin(previous: number, speed: number, dt: number, radius: number): number {
  // Forward in the converted GLB is -Z, so forward wheel rotation is about -X.
  return (previous - speed * dt / radius) % (Math.PI * 2);
}
