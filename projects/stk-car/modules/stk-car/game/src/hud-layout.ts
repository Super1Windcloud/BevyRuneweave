import type { Layout } from "./controls.js";

export type MinimapPlacement = "bottom-left" | "right" | "hidden" | "center";

/** Keep instruments above the two thumb zones on landscape phones. */
export function raceHudLayout(layout: Layout, minimap: MinimapPlacement = "bottom-left") {
  const mobile = !!layout.mobile, unit = Math.max(0.6, Math.min(1.5, layout.height / 720));
  const mapSize = Math.round((mobile ? 100 : 180) * (mobile ? Math.max(0.85, unit) : unit));
  const mapLeft = !mobile && minimap === "right" ? layout.width - layout.right - mapSize
    : !mobile && minimap === "center" ? layout.width / 2 : layout.left;
  const mapBottom = mobile ? layout.bottom + layout.controlSize + 22
    : minimap === "right" ? layout.height / 4 : layout.bottom;
  const speedUnit = mobile ? 0.65 : unit;
  const speedBottom = mobile ? layout.bottom + layout.controlSize + Math.max(44, Math.min(60, layout.controlSize * 0.68)) + 32 : layout.bottom;
  return { mapSize, mapLeft, mapBottom, mapVisible: mobile || minimap !== "hidden", speedUnit, speedBottom };
}
