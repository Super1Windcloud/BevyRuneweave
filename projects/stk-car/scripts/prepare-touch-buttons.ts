import { execFileSync } from "node:child_process";
import { touchButtonImages } from "../modules/stk-car/game/src/controls.js";

const chevron = "polygon 15,64 69,13 94,13 98,20 52,64 98,108 94,115 69,115";

export function prepareTouchButtons(write: (path: string, bytes: Buffer) => void): void {
  const raster = (drawing: string, ...options: string[]) => execFileSync("magick", [
    "-size", "128x128", "xc:none", "-draw", drawing, ...options, "-strip", "PNG32:-",
  ]);
  const arrow = `fill 'rgba(5,16,27,0.72)' stroke 'rgba(5,16,27,0.72)' stroke-width 9 ${chevron}
    fill 'rgba(232,251,253,0.92)' stroke '#b4e9f4' stroke-width 1.5 ${chevron}
    fill '#85b8c9' stroke none polygon 27,64 74,19 86,19 40,64 86,109 74,109`;
  write(touchButtonImages.left, raster(arrow));
  write(touchButtonImages.right, raster(arrow, "-flop"));
  write(touchButtonImages.boost, raster(`
    fill 'rgba(6,22,33,0.80)' stroke 'rgba(8,29,43,0.88)' stroke-width 7 circle 64,64 64,9
    fill none stroke '#79f0e1' stroke-width 3.5 circle 64,64 64,10
    stroke '#325867' stroke-width 1.5 circle 64,64 64,19
    fill '#ffe6a0' stroke '#ffe6a0' stroke-width 1.5 polygon 76,24 42,68 59,68 52,105 88,58 69,58
    fill '#e7ad5e' stroke none polygon 76,24 69,58 63,63 69,44
  `));
}
