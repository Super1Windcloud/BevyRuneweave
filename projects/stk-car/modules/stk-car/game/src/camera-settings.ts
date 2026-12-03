export const cameraPresets = ["custom", "standard", "drone"] as const;
export type CameraPreset = typeof cameraPresets[number];

export const cameraRanges = {
  fov: { min: 75, max: 115, step: 1 },
  camera_distance: { min: 0.05, max: 20, step: 0.05 },
  camera_angle: { min: 0, max: 80, step: 1 },
  smooth_position: { min: 0, max: 0.5, step: 0.005 },
  smooth_rotation: { min: 0, max: 0.5, step: 0.005 },
  backward_camera_distance: { min: 0.05, max: 20, step: 0.05 },
  backward_camera_angle: { min: 0, max: 80, step: 1 },
};
export type CameraOption = keyof typeof cameraRanges;
export type CameraProfile = Record<CameraOption, number>;
export interface CameraSettings {
  preset: CameraPreset;
  profiles: Record<CameraPreset, CameraProfile>;
}

const standard: CameraProfile = {
  fov: 80, camera_distance: 1, camera_angle: 0, smooth_position: 0.2, smooth_rotation: 0.125,
  backward_camera_distance: 2, backward_camera_angle: 5,
};
const drone: CameraProfile = {
  fov: 100, camera_distance: 2.6, camera_angle: 33, smooth_position: 0, smooth_rotation: 0,
  backward_camera_distance: 2, backward_camera_angle: 10,
};
const custom: CameraProfile = { ...standard, fov: 85, camera_distance: 1.8, camera_angle: 20, smooth_position: 0.1 };
const defaults = { standard, drone, custom };

export function isCameraOption(id: string): id is CameraOption {
  return Object.hasOwn(cameraRanges, id);
}

export function defaultCameraSettings(): CameraSettings {
  return { preset: "standard", profiles: { standard: { ...standard }, drone: { ...drone }, custom: { ...custom } } };
}

export function resetCameraProfile({ preset, profiles }: CameraSettings): CameraProfile {
  if (preset === "custom") return { ...profiles.custom };
  return { ...defaults[preset], backward_camera_angle: 10 };
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function parseCameraSettings(value: unknown): CameraSettings {
  const settings = defaultCameraSettings(), data = object(value), profiles = object(data.profiles);
  settings.preset = cameraPresets.find((preset) => preset === data.preset) ?? settings.preset;
  for (const preset of cameraPresets) {
    const saved = object(profiles[preset]), profile = settings.profiles[preset];
    for (const id of Object.keys(cameraRanges) as CameraOption[]) {
      const value = saved[id], { min, max, step } = cameraRanges[id];
      if (typeof value === "number" && Number.isFinite(value)) {
        profile[id] = Number((min + Math.round((Math.max(min, Math.min(max, value)) - min) / step) * step).toFixed(3));
      }
    }
  }
  return settings;
}
