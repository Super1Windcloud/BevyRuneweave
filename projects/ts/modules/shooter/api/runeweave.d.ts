interface BmsReflectReference {
  get(key: string | number): unknown;
  set(key: string | number, value: unknown): void;
  call(name: string, ...args: unknown[]): unknown;
}

/** Queue validated Ogg audio; true means accepted, not yet audible. IDs are script-scoped. */
declare function audio_play(id: string, path: string, looping: boolean, volume: number): boolean;
/** Linear volume 0..1, playback speed 0.25..4; focus suspension takes precedence. */
declare function audio_update(id: string, volume: number, speed: number, paused: boolean): boolean;
declare function audio_stop(id: string): boolean;
/** unavailable means decoded audio could not acquire a device sink within five seconds. */
declare function audio_state(id: string): "missing" | "queued" | "playing" | "paused" | "error" | "unavailable";
declare function audio_clear(): void;

declare function scene_spawn(id: string, x: number, y: number, z: number): boolean;
declare function scene_set_sprite(
  id: string,
  path: string,
  width: number,
  height: number,
): boolean;
/** Sprite-local drawing offset from its center; leaves the actor Transform unchanged. */
declare function scene_set_sprite_offset(id: string, x: number, y: number): boolean;
declare function scene_set_model(id: string, path: string): boolean;
declare function scene_set_transform_3d(
  id: string,
  x: number,
  y: number,
  z: number,
  rotationX: number,
  rotationY: number,
  rotationZ: number,
  scale: number,
): boolean;
declare function scene_play_animation(id: string, path: string, repeat: boolean): boolean;
declare function scene_set_3d_enabled(enabled: boolean): boolean;
/** Validated portable ambient, sunlight, background and optional linear fog settings. */
declare function scene_set_environment(configJson: string): boolean;
/** Perspective look-at camera; finite coordinates, distinct target, FOV 10-140 degrees. */
declare function scene_set_camera_3d(x: number, y: number, z: number, targetX: number, targetY: number, targetZ: number, fovDegrees: number): boolean;
/** Moves the real 2D orthographic camera; viewportHeight is in world units. */
declare function scene_set_camera_2d(x: number, y: number, viewportHeight: number): boolean;
declare function scene_set_transform(id: string, x: number, y: number, z: number): boolean;
declare function scene_set_text(
  id: string,
  value: string,
  fontSize: number,
  red: number,
  green: number,
  blue: number,
  alpha: number,
  anchor: string,
): boolean;
declare function scene_despawn(id: string): boolean;
declare function scene_clear(): void;
declare function scene_transform(id: string): BmsReflectReference | null | undefined;
declare function ui_spawn(id: string, parentId: string, kind: "node" | "text" | "image" | "button"): boolean;
declare function ui_set_style(id: string, styleJson: string): boolean;
declare function ui_set_text(id: string, value: string, fontSize: number, red: number, green: number, blue: number, alpha: number): boolean;
declare function ui_set_image(id: string, path: string): boolean;
/** Sets a project-relative TTF/OTF font with crisp pixel rasterization. */
declare function ui_set_font(id: string, path: string): boolean;
declare function ui_button_just_pressed(id: string): boolean;
/** True while the owned button is hovered or pressed. */
declare function ui_button_hovered(id: string): boolean;
declare function ui_despawn(id: string): boolean;
declare function ui_clear(): void;
declare function game_state_set(score: number, lives: number, message: string): void;
declare function app_request_exit(): boolean;
/** Native preferred language tag, or en-US when unavailable. */
declare function app_locale(): string;
/** Native operating system; independent of language or input hardware. */
declare function app_platform(): string;
declare function window_set_size(width: number, height: number): boolean;
/** Desktop window mode and logical windowed size. */
declare function window_set_display(width: number, height: number, fullscreen: boolean): boolean;
/** Desktop 3D render resolution as an integer percentage of the window (30–200). */
declare function scene_set_render_scale(percent: number): boolean;
/** Desktop directional shadows (0 off, 1–4 set the map resolution). */
declare function scene_set_shadow_quality(level: number): boolean;
/** Set desktop directional lighting, FXAA and bloom. */
declare function scene_set_graphics(lighting: boolean, fxaa: boolean, bloom: boolean): boolean;
declare function window_safe_area(): RuneweaveWindowSafeArea;
declare function input_key_pressed(key: string): boolean;
declare function input_key_just_pressed(key: string): boolean;
declare function input_key_just_released(key: string): boolean;
declare function input_primary_touch(): RuneweaveTouchState;
/** Active contacts; stable string IDs, normalized top-left coordinates. Empty without touch input. */
declare function input_touches(): RuneweaveTouchContact[];
interface RuneweaveTouchContact {
  id: string;
  justPressed: boolean;
  x: number;
  y: number;
}
declare function input_primary_pointer(): RuneweavePointerState;

interface RuneweaveTouchState {
  pressed: boolean;
  justPressed: boolean;
  x: number;
  y: number;
  deltaX: number;
  deltaY: number;
}

interface RuneweavePointerState {
  pressed: boolean;
  justPressed: boolean;
  x: number;
  y: number;
  viewportWidth: number;
  viewportHeight: number;
}
interface RuneweaveWindowSafeArea {
  left: number;
  right: number;
  bottom: number;
  top: number;
  width: number;
  height: number;
  leftInset: number;
  rightInset: number;
  bottomInset: number;
  topInset: number;
}
declare function http_get(url: string): number;
declare function http_post(url: string, body: string, contentType: string): number;
declare function http_poll(id: number): HttpPollResult;

type HttpPollResult =
  | { state: "pending" }
  | { state: "complete"; status: number; body: string }
  | { state: "error"; error: string }
  | { state: "unknown" };

interface RuneweaveCallbacks {
  on_script_loaded: () => void;
  on_script_reloaded: () => void;
  on_update: (dt: number) => void;
  /** Optional; called before update when the primary window loses focus or the app suspends. */
  on_suspend?: () => void;
}

/** ScriptActor is a real reflected Bevy component owned by this attachment. */
declare function scene_actor_set(id: string, kind: string, health: number, speed: number, radius: number): boolean;
declare function scene_actor(id: string): BmsReflectReference | null | undefined;
declare function scene_actor_ids(): string[];

/** Values are UTF-8 strings, scoped by engineConfig.name; maximum 64 KiB per key. */
type StorageError = "invalid_key" | "unavailable" | "too_large" | "invalid_data" | "io";
type StorageReadResult = { state: "ok"; value: string } | { state: "missing" } | { state: "error"; error: StorageError };
type StorageWriteResult = { state: "ok" } | { state: "error"; error: StorageError };
declare function storage_read(key: string): StorageReadResult;
declare function storage_write(key: string, value: string): StorageWriteResult;
declare function storage_remove(key: string): StorageWriteResult | { state: "missing" };

/** Logical pixel dimensions for native Bevy UI, distinct from virtual pointer units. */
declare function window_metrics(): { width: number; height: number };

/** Download and verify a JSON resource pack descriptor asynchronously. Zero means busy. */
declare function asset_pack_request(descriptorJson: string): number;
/** Terminal results are consumed; returned cache:// roots are portable Bevy asset paths. */
declare function asset_pack_poll(id: number):
  | { state: "pending"; received: number; total: number }
  | { state: "ready"; root: string }
  | { state: "error"; error: string }
  | { state: "unknown" };
