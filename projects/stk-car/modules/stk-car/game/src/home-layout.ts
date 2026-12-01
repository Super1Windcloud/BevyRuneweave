import type { Layout } from "./controls.js";
import type { Rect } from "./gui-layout.js";
import { clamp } from "./race.js";

function row(x: number, y: number, width: number, height: number, count: number, gap: number): Rect[] {
  const tile = (width - (count - 1) * gap) / count;
  return Array.from({ length: count }, (_, index) => ({ x: x + (tile + gap) * index, y, width: tile, height }));
}

export function homeMenuLayout(layout: Layout) {
  const { left, top } = layout;
  const width = layout.width - left - layout.right, height = layout.height - top - layout.bottom;
  const gap = clamp(width * 0.012, 6, 16), toolGap = Math.min(10, gap);
  const header = clamp(height * 0.14, 44, 72);
  const toolColumns = width < 570 && height >= 290 ? 4 : 8;
  const toolRows = 8 / toolColumns, toolHeight = clamp(height * 0.14, 46, 62);
  const footer = top + height - toolRows * toolHeight - (toolRows - 1) * toolGap;
  const bodyTop = top + header + gap, bodyHeight = footer - gap - bodyTop;
  const featureSize = width >= 700 && bodyHeight >= 172 ? Math.min(Math.round(width * 0.40), bodyHeight) : 0;
  const actionWidth = width - (featureSize ? featureSize + gap : 0);
  const previewHeight = clamp(bodyHeight * 0.31, 44, 88);
  const brandWidth = clamp(width * 0.30, 120, 300), profileWidth = clamp(width * 0.21, 90, 190);
  return {
    logo: { x: left, y: top, width: brandWidth, height: header },
    status: { x: left + brandWidth + gap, y: top, width: Math.max(1, width - brandWidth - profileWidth - gap * 2), height: header },
    profile: { x: left + width - profileWidth, y: top, width: profileWidth, height: header },
    primary: row(left, bodyTop, actionWidth, bodyHeight - previewHeight - gap, 2, gap),
    secondary: row(left, footer - gap - previewHeight, actionWidth, previewHeight, 3, gap),
    tools: Array.from({ length: toolRows }, (_, i) => row(left, footer + i * (toolHeight + toolGap), width, toolHeight, toolColumns, toolGap)).flat(),
    feature: featureSize ? { x: left + width - featureSize, y: bodyTop + (bodyHeight - featureSize) / 2, width: featureSize, height: featureSize } : undefined,
  };
}
