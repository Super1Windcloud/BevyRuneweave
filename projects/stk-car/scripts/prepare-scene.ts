import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { bakePrimitive, parseXml, skyDomeMesh, skyMesh, visitSceneModels, xyz } from "./scene-source.ts";
import { readSpm, writeGlb, type PointLight, type SpmMesh } from "./spm.ts";
import { batchScene } from "./batch-scene.ts";
import { weatherKinds } from "../modules/stk-car/game/src/weather.js";

const color = (value: string) => xyz(value).map((channel) => Math.min(1, Math.max(0, channel / 255)));

function maskedTexture(path: string, mask: string): Buffer {
  // STK replaces the albedo alpha with the mask's red channel at the albedo size.
  const size = execFileSync("magick", ["identify", "-format", "%wx%h", path], { encoding: "utf8" });
  return execFileSync("magick", [path, "(", mask, "-channel", "R", "-separate", "+channel", "-resize", `${size}!`, ")",
    "-alpha", "off", "-compose", "CopyOpacity", "-composite", "-strip", "PNG32:-"], { maxBuffer: 32 * 1024 ** 2 });
}

export function prepareScene(source: string, track: string, record: (path: string) => Buffer, textureIndex: Map<string, string>, write: (relative: string, data: Buffer) => void) {
  const merged: SpmMesh = { materials: [], primitives: [] };
  const shaders = new Map<string, string>();
  const meshCache = new Map<string, SpmMesh>();
  const materialCache = new Map<string, number>();
  const materialFiles = new Map<string, Record<string, string>[]>();
  const masks = new Map<string, Buffer>();
  const lights: PointLight[] = [];
  const libraries = new Set<string>();
  const instances: { model: string; category: string; matrix: number[] }[] = [];
  const document = (path: string) => parseXml(record(path).toString());
  const scene = document(join(track, "scene.xml"));
  const trackInfo = document(join(track, "track.xml")).attributes;
  const trackId = basename(track), daytime = trackInfo["is-during-day"] === "Y";
  function texture(directory: string, name: string, required = true): string {
    const local = join(directory, basename(name));
    const trackLocal = join(track, basename(name));
    const path = existsSync(local) ? local : existsSync(trackLocal) ? trackLocal : textureIndex.get(basename(name));
    if (!path) {
      if (required) throw new Error(`Missing ${name} in ${directory}`);
      return "";
    }
    record(path);
    return path;
  }
  function materials(directory: string): Record<string, string>[] {
    let specs = materialFiles.get(directory);
    if (specs) return specs;
    const path = join(directory, "materials.xml");
    specs = existsSync(path) ? document(path).children.filter((node) => node.tag === "material").map((node) => node.attributes).reverse() : [];
    materialFiles.set(directory, specs);
    return specs;
  }
  function readTexture(path: string, mask?: string): Buffer {
    if (!mask) return record(path);
    const key = JSON.stringify([path, mask]);
    let bytes = masks.get(key);
    if (!bytes) { bytes = maskedTexture(path, mask); masks.set(key, bytes); }
    return bytes;
  }
  function append(path: string, matrix: number[], category: string) {
    let mesh = meshCache.get(path);
    if (!mesh) { mesh = readSpm(record(path)); meshCache.set(path, mesh); }
    const directory = dirname(path);
    const scopes = [...new Set([directory, track, join(source, "textures")])];
    const indices = mesh.materials.map((material) => {
      const resolved = material.texture ? texture(directory, material.texture) : "";
      const matches = (spec: Record<string, string>) => spec.name?.toLowerCase() === material.texture.toLowerCase()
        && (spec["uv-two-tex"] ?? "").toLowerCase() === material.secondary.toLowerCase();
      const scope = scopes.find((candidate) => materials(candidate).some(matches));
      const spec = scope ? materials(scope).find(matches)! : {};
      const shader = spec.shader ?? ({ blend: "alphablend", coverage: "alphatest", test: "alphatest", additive: "additive" } as Record<string, string>)[spec.compositing]
        ?? (spec.light === "N" ? "unlit" : spec.alpha === "Y" || spec.additive === "Y" ? "alphablend" : spec.transparency === "Y" ? "alphatest" : "solid");
      const normalName = spec["tex-layer-3"] ?? spec["normal-map"];
      const normalMap = normalName ? texture(scope ?? directory, normalName, false) : "";
      const alphaMask = spec.mask ? texture(dirname(resolved), spec.mask) : "";
      const key = JSON.stringify([resolved, shader, normalMap, alphaMask]);
      let index = materialCache.get(key);
      if (index === undefined) {
        index = merged.materials.length;
        materialCache.set(key, index);
        // One texture can have different material settings in different source scopes.
        const name = resolved ? `${index}:${resolved}` : "";
        merged.materials.push({ texture: name, secondary: "", ...(normalMap ? { normalMap } : {}), ...(alphaMask ? { alphaMask } : {}) });
        shaders.set(name, shader);
      }
      return index;
    });
    for (const primitive of mesh.primitives) merged.primitives.push(bakePrimitive(primitive, matrix, indices[primitive.material]));
    instances.push({ model: path.slice(source.length + 1).replaceAll("\\", "/"), category, matrix });
  }
  visitSceneModels(source, track, scene, document, "render", append, (name) => libraries.add(name), (attributes, matrix) => {
    const energy = Number(attributes.energy ?? 1), range = Number(attributes.distance ?? 20 * energy);
    if (!attributes.color || attributes.type && attributes.type !== "point" || !Number.isFinite(energy) || !Number.isFinite(range) || energy <= 0 || range <= 0) return;
    lights.push({ name: attributes.id ?? "Point", translation: [matrix[12], matrix[13], -matrix[14]],
      color: color(attributes.color), range, intensity: energy * 450 });
  });
  const batched = batchScene(merged, shaders);
  if (!batched.primitives.length) throw new Error(`No renderable geometry for ${trackId}`);
  console.log(`${trackId} static primitives: ${merged.primitives.length} -> ${batched.primitives.length}`);
  const trackModels: string[] = [];
  const resolveTexture = (name: string) => name.slice(name.indexOf(":") + 1);
  function writePart(mesh: SpmMesh): void {
    const data = writeGlb(mesh, resolveTexture, shaders, { lights: trackModels.length ? [] : lights, readTexture });
    // GitHub limits individual Git files to 100 MiB. Keep each part self-contained.
    if (data.length > 90 * 1024 ** 2) {
      if (mesh.primitives.length < 2) throw new Error(`Oversized GLB primitive in ${trackId}`);
      const half = Math.ceil(mesh.primitives.length / 2);
      for (const part of [mesh.primitives.slice(0, half), mesh.primitives.slice(half)]) {
        const ids = [...new Set(part.map((primitive) => primitive.material))];
        const local = new Map(ids.map((id, index) => [id, index]));
        writePart({ materials: ids.map((id) => mesh.materials[id]), primitives: part.map((primitive) => ({ ...primitive, material: local.get(primitive.material)! })) });
      }
      return;
    }
    const path = `models/${trackId}-scene${trackModels.length ? `-${trackModels.length + 1}` : ""}.glb`;
    write(path, data);
    trackModels.push(path);
  }
  writePart(batched);
  const skyBox = scene.children.find((child) => child.tag === "sky-box")?.attributes.texture;
  const skyDome = scene.children.find((child) => child.tag === "sky-dome")?.attributes;
  const skyModel = skyBox || skyDome ? `models/${trackId}-sky.glb` : "";
  if (skyBox) {
    const skyTextures = skyBox.trim().split(/\s+/).map((name) => texture(track, name));
    write(skyModel, writeGlb(skyMesh(skyTextures), (name) => name, new Map(skyTextures.map((name) => [name, "unlit"]))));
  }
  if (skyDome && !skyBox) {
    const skyTexture = texture(track, skyDome.texture);
    write(skyModel, writeGlb(skyDomeMesh(skyTexture, skyDome), (name) => name, new Map([[skyTexture, "unlit"]])));
  }
  const sun = scene.children.find((child) => child.tag === "sun")?.attributes ?? {};
  const weatherAttributes = scene.children.find((child) => child.tag === "weather")?.attributes;
  const weatherKind = weatherKinds.find((kind) => weatherAttributes?.particles === `${kind}.xml`);
  const weather = weatherKind ? { kind: weatherKind, lightning: weatherAttributes?.lightning === "true" } : undefined;
  const metadata = { modelInstances: instances.length, libraryInstances: scene.children.filter((child) => child.tag === "library").length,
    lodInstances: instances.filter((instance) => instance.category.endsWith("-lod")).length, libraries: [...libraries].sort(),
    sourceModels: meshCache.size, triangles: merged.primitives.reduce((sum, primitive) => sum + primitive.indices.length / 3, 0) };
  const skyColor = scene.children.find((child) => child.tag === "sky-color")?.attributes.rgb;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const include = (value: number, axis: number) => {
    min[axis] = Math.min(min[axis], value);
    max[axis] = Math.max(max[axis], value);
  };
  const starts = scene.children.filter((node) => node.tag === "start");
  // Use spawn locations where available so distant background terrain cannot frame the preview.
  if (starts.length) {
    for (const { attributes } of starts) {
      xyz(attributes.xyz ?? `${attributes.x} ${attributes.y} ${attributes.z}`).forEach((value, axis) => { include(axis === 2 ? -value : value, axis); });
    }
  } else for (const primitive of batched.primitives) primitive.positions.forEach((value, index) => { include(value, index % 3); });
  const view = { center: min.map((value, axis) => (value + max[axis]) / 2), radius: Math.max(24, ...max.map((value, axis) => (value - min[axis]) / 2)) };
  return { trackModel: trackModels[0], trackModelParts: trackModels.slice(1), skyModel, metadata, instances, view, weather,
    environment: { ambient: color(sun.ambient ?? "128 128 128"), brightness: daytime ? 1500 : 350, sun: color(sun["sun-diffuse"] ?? "255 255 255"), illuminance: daytime ? 50000 : 6000,
      direction: (sun.xyz ?? "1 3 2").trim().split(/\s+/).map((value, axis) => Number(value) * (axis === 2 ? -1 : 1)),
      background: skyColor ? color(skyColor) : daytime ? [0.5, 0.7, 1] : [0.05, 0.08, 0.12],
      fog: sun.fog === "true" ? { color: [...color(sun["fog-color"]), Number(sun["fog-max"])], start: Number(sun["fog-start"]), end: Number(sun["fog-end"]) } : null },
  };
}
