import { join } from "node:path";
import { weatherKinds, weatherPeriodHeight, weatherModel } from "../modules/stk-car/game/src/weather.js";
import { parseXml } from "./scene-source.ts";
import { type SpmPrimitive, writeGlb } from "./spm.ts";

export function prepareWeather(source: string, code: string, record: (path: string) => Buffer, write: (path: string, data: Buffer) => void): void {
  for (const kind of weatherKinds) {
    const spec = parseXml(record(join(code, "data/gfx", `${kind}.xml`)).toString());
    const texture = join(source, "textures", spec.children.find((node) => node.tag === "material")!.attributes.file);
    record(texture);
    const size = spec.children.find((node) => node.tag === "size")!.attributes;
    let seed = 123457;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const primitive: SpmPrimitive = { positions: [], normals: [], colors: [], uvs: [], indices: [], material: 0 };
    for (let i = 0; i < (kind === "rain" ? 48 : 160); i++) {
      const x = (random() - 0.5) * 48, y = random() * weatherPeriodHeight, z = -3 - random() * 23;
      const radius = (Number(size.min) + random() * (Number(size.max) - Number(size.min))) / 2;
      for (const layer of [-2, -1, 0, 1, 2, 3]) {
        const index = primitive.positions.length / 3;
        const height = y + layer * weatherPeriodHeight;
        primitive.positions.push(x - radius, height - radius, z, x + radius, height - radius, z,
          x + radius, height + radius, z, x - radius, height + radius, z);
        for (let vertex = 0; vertex < 4; vertex++) {
          primitive.normals.push(0, 0, 1);
          primitive.colors.push(1, 1, 1, kind === "rain" ? 0.65 : 0.85);
        }
        primitive.uvs.push(0, 1, 1, 1, 1, 0, 0, 0);
        primitive.indices.push(index, index + 1, index + 2, index, index + 2, index + 3);
      }
    }
    write(weatherModel(kind), writeGlb({ materials: [{ texture, secondary: "" }], primitives: [primitive] },
      () => texture, new Map([[texture, "unlit-blend"]])));
  }
}
