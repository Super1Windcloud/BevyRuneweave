export type WallPoint = { x: number; z: number };
export type WallTriangle = readonly [readonly number[], readonly number[], readonly number[]];

export function horizontalWallSection(vertices: WallTriangle, height: number): WallPoint[] {
  const segment: WallPoint[] = [];
  for (let index = 0; index < vertices.length; index++) {
    const a = vertices[index], b = vertices[(index + 1) % vertices.length];
    if ((a[1] <= height) === (b[1] <= height)) continue;
    const t = (height - a[1]) / (b[1] - a[1]);
    segment.push({ x: a[0] + (b[0] - a[0]) * t, z: a[2] + (b[2] - a[2]) * t });
  }
  return segment;
}
