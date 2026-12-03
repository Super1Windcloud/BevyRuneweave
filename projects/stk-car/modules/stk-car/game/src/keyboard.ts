import { tr } from "./localization.js";
import type { Controls } from "./race.js";

export const drivingKeys = {
  steerLeft: "ArrowLeft", steerRight: "ArrowRight", accelerate: "ArrowUp", brake: "ArrowDown",
  nitro: "KeyN", drift: "KeyV", rescue: "Backspace", fire: "Space", lookBack: "KeyB", pause: "Escape",
};
export const menuKeys = {
  menuUp: "ArrowUp", menuDown: "ArrowDown", menuLeft: "ArrowLeft", menuRight: "ArrowRight",
  menuSelect: "Enter", menuCancel: "Escape",
};
const defaultKeys = { ...drivingKeys, ...menuKeys };
export type KeyAction = keyof typeof defaultKeys;
export type KeyBindings = Record<KeyAction, string | null>;
export const defaultBindings = (): KeyBindings => ({ ...defaultKeys });
const actions = Object.keys(defaultKeys) as KeyAction[];
const assignableKeys = [
  ...Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ", (letter) => `Key${letter}`),
  ...Array.from("0123456789", (digit) => `Digit${digit}`),
  ...Array.from("0123456789", (digit) => `Numpad${digit}`),
  ...Array.from({ length: 12 }, (_, index) => `F${index + 1}`),
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Backspace", "Space", "Enter", "Escape",
  "Tab", "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight",
  "Home", "End", "PageUp", "PageDown", "Insert", "Delete", "NumpadEnter", "NumpadAdd", "NumpadSubtract",
  "NumpadMultiply", "NumpadDivide", "NumpadDecimal", "Comma", "Period", "Slash", "Backslash",
  "Semicolon", "Quote", "BracketLeft", "BracketRight", "Backquote", "Minus", "Equal",
];

export function isKeyAction(action: string): action is KeyAction {
  return Object.hasOwn(defaultKeys, action);
}

export function keyboardKeyLabel(key: string | null): string {
  const arrows: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→" };
  return key ? arrows[key] ?? (key === "Space" ? tr("Space", "空格") : key.replace(/^(Key|Digit)/, "")) : tr("Unassigned", "未绑定");
}

export function parseBindings(value: unknown): KeyBindings {
  const result = defaultBindings();
  if (!value || typeof value !== "object" || Array.isArray(value)) return result;
  const data = value as Record<string, unknown>;
  for (const action of actions) {
    const key = data[action];
    if (key === null || typeof key === "string" && assignableKeys.includes(key)) result[action] = key;
  }
  return result;
}

export function bindingRows(bindings: KeyBindings, mobile: boolean) {
  const labels: Record<KeyAction, string> = {
    accelerate: tr("Accelerate", "加速"), brake: tr("Brake", "刹车／倒车"),
    steerLeft: tr("Steer Left", "左转"), steerRight: tr("Steer Right", "右转"),
    fire: tr("Fire", "使用道具"), nitro: tr("Nitro", "氮气"), drift: tr("Drift", "漂移"),
    rescue: tr("Rescue", "救援"), lookBack: tr("Look Back", "向后看"), pause: tr("Pause", "暂停"),
    menuUp: tr("Menu Up", "菜单向上"), menuDown: tr("Menu Down", "菜单向下"),
    menuLeft: tr("Menu Left", "菜单向左"), menuRight: tr("Menu Right", "菜单向右"),
    menuSelect: tr("Menu Select", "菜单确认"), menuCancel: tr("Menu Cancel", "菜单返回"),
  };
  return (Object.keys(labels) as KeyAction[]).filter((action) => !mobile || action !== "pause" && Object.hasOwn(drivingKeys, action)).map((action) => {
    const key = mobile ? defaultKeys[action] : bindings[action];
    return { id: `binding:${action}`, text: `${labels[action]}             ${keyboardKeyLabel(key)}` };
  });
}

export function bindingConflict(bindings: KeyBindings, action: KeyAction, key: string): boolean {
  const group = Object.hasOwn(menuKeys, action) ? menuKeys : drivingKeys;
  return (Object.keys(group) as KeyAction[]).some((other) => other !== action && bindings[other] === key);
}

export function pressedBinding(key: string | null): boolean {
  return key !== null && input_key_just_pressed(key);
}

type MenuKeyAction = keyof typeof menuKeys;
const menuActions = Object.keys(menuKeys) as MenuKeyAction[];

export function pressedMenuAction(bindings: KeyBindings): MenuKeyAction | undefined {
  const assigned = menuActions.find((action) => pressedBinding(bindings[action]));
  if (assigned) return assigned;
  if (pressedBinding(bindings.rescue) || input_key_just_pressed("Backspace") || input_key_just_pressed("Escape")) return "menuCancel";
  if (pressedBinding(bindings.fire) || input_key_just_pressed("Space") || input_key_just_pressed("NumpadEnter")) return "menuSelect";
  return menuActions.find((action) => input_key_just_pressed(menuKeys[action]));
}

export function sensedKey(): string | undefined {
  return assignableKeys.find(input_key_just_pressed);
}

type Direction = -1 | 0 | 1;
type KeyState = (key: string) => boolean;

class OpposedKeys {
  private direction: Direction = 0;
  read(negative: boolean, positive: boolean, negativePressed: boolean, positivePressed: boolean): Direction {
    if (!negative || !positive) this.direction = negative ? -1 : positive ? 1 : 0;
    else if (negativePressed !== positivePressed) this.direction = negativePressed ? -1 : 1;
    else if (this.direction === 0) this.direction = 1;
    return this.direction;
  }
}

export class DesktopKeyboard {
  private steering = new OpposedKeys();
  private pedals = new OpposedKeys();
  private driftDirection: Direction = 0;

  read(bindings: KeyBindings, wasd: boolean, held: KeyState, pressed: KeyState): Controls {
    const active = (check: KeyState, action: KeyAction, alias?: string) => {
      const key = bindings[action];
      return key !== null && (check(key) || !!(alias && wasd && key === defaultKeys[action] && !bindingConflict(bindings, action, alias) && check(alias)));
    };
    const steer = this.steering.read(active(held, "steerLeft", "KeyA"), active(held, "steerRight", "KeyD"),
      active(pressed, "steerLeft", "KeyA"), active(pressed, "steerRight", "KeyD"));
    const brakePressed = active(pressed, "brake", "KeyS"), acceleratePressed = active(pressed, "accelerate", "KeyW");
    const pedal = this.pedals.read(active(held, "brake", "KeyS"), active(held, "accelerate", "KeyW"), brakePressed, acceleratePressed);
    const drift = active(held, "drift");
    if (!drift) this.driftDirection = 0;
    else if (!this.driftDirection) this.driftDirection = steer;
    return {
      steer, throttle: pedal > 0 ? 1 : 0, brake: pedal < 0, brakePressed, acceleratePressed,
      drift, driftDirection: this.driftDirection, nitro: pedal > 0 && active(held, "nitro"),
      lookBack: active(held, "lookBack"), useItem: active(pressed, "fire"), rescue: active(pressed, "rescue"),
    };
  }
}
