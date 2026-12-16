import type { Layout } from "./controls.js";
import type { Rect } from "./gui-layout.js";
import { clamp } from "./race.js";

function row(x: number, y: number, width: number, height: number, count: number, gap: number): Rect[] {
  const tile = (width - (count - 1) * gap) / count;
  return Array.from({ length: count }, (_, index) => ({ x: x + (tile + gap) * index, y, width: tile, height }));
}

export function homeMenuLayout(layout: Layout) {
  const { width, height } = layout;
  const inset = Math.max(layout.left, Math.round(width * 0.047));
  const right = Math.max(layout.right, Math.round(width * 0.047));
  const w = width - inset - right, h = height - layout.top - layout.bottom;
  const gap = clamp(Math.floor(h * 0.021), 4, 18);
  const columns = w < 520 && h >= 322 ? 4 : 8;
  const toolHeight = clamp(Math.floor(h * 0.092), 44, 72);
  const toolTop = height - layout.bottom - (8 / columns) * toolHeight;
  const short = h < 252;
  const rail = Math.min(w, short ? w : clamp(width * 0.345, 296, 580));
  const header = clamp(h * 0.16, 44, 145);
  const profileWidth = clamp(w * 0.158, 90, 198), profileHeight = clamp(h * 0.08, 44, 66);
  const logoWidth = Math.min(rail, w * 0.43, header * 4.3);
  const actionTop = layout.top + header + gap;
  const available = toolTop - gap - actionTop;
  const previewHeight = clamp(available * 0.19, 44, 101);
  const rows = short ? 1 : 2;
  const primaryHeight = Math.min(135, Math.floor((available - previewHeight) / rows) - gap);
  const slack = available - previewHeight - (primaryHeight + gap) * rows;
  const y = actionTop + Math.floor(slack * 0.45);
  const primary = short ? row(inset, y, rail, primaryHeight, 2, gap) :
    [0, 1].map(i => ({ x: inset, y: y + i * (primaryHeight + gap), width: rail, height: primaryHeight }));
  const profileY = layout.top + Math.floor((header - profileHeight) * 0.22);
  // Crop excess sky on wide screens, keeping the driver's face and the circuit visible.
  const artWidth = Math.max(width, height * 1672 / 941);
  const artHeight = artWidth * 941 / 1672;
  return {
    backdrop: { x: (width - artWidth) * 0.58, y: (height - artHeight) * 0.46, width: artWidth, height: artHeight },
    logo: { x: inset, y: layout.top + Math.floor(slack * 0.22), width: logoWidth, height: header },
    status: { x: inset + logoWidth + gap, y: profileY, width: Math.max(1, w - logoWidth - profileWidth - gap * 2), height: profileHeight },
    profile: { x: inset + w - profileWidth, y: profileY, width: profileWidth, height: profileHeight },
    primary,
    secondary: row(inset, primary[1].y + primaryHeight + gap, rail, previewHeight, 3, gap),
    dock: { x: 0, y: toolTop - gap, width, height: height - toolTop + gap },
    tools: Array.from({ length: 8 / columns }, (_, i) => row(inset, toolTop + i * toolHeight, w, toolHeight, columns, 2)).flat(),
  };
}
