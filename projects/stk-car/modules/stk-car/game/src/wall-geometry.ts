export type WallPoint = { x: number; z: number };
export type WallTriangle = readonly [readonly number[], readonly number[], readonly number[]];
// Steeper faces need explicit driveline support to distinguish them from walls.
export const maxRoadGrade = 1 / 0.6;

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

export function clipWall(vertices: WallTriangle, bottom: number, top: number, slopeX: number, slopeZ: number): readonly (readonly number[])[] {
  const elevation = (point: readonly number[]) => point[1] - point[0] * slopeX - point[2] * slopeZ;
  let polygon: readonly (readonly number[])[] = vertices;
  for (const [height, direction] of [[bottom, 1], [top, -1]]) {
    const clipped: (readonly number[])[] = [];
    for (let index = 0; index < polygon.length; index++) {
      const a = polygon[index], b = polygon[(index + 1) % polygon.length];
      const yA = elevation(a), yB = elevation(b);
      const inside = (yA - height) * direction >= 0;
      if (inside) clipped.push(a);
      if (inside === ((yB - height) * direction >= 0)) continue;
      const t = (height - yA) / (yB - yA);
      clipped.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
    polygon = clipped;
  }
  return polygon;
}
