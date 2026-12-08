import { lstatSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const dist = resolve(import.meta.dirname, "../dist");
const distEntry = lstatSync(dist, { throwIfNoEntry: false });

if (distEntry && !distEntry.isDirectory()) {
  throw new Error(`Expected a regular directory at ${dist}`);
}

for (const directory of ["runtimes", "installers", "releases"]) {
  rmSync(resolve(dist, directory), { recursive: true, force: true });
}
