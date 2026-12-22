import type { ProbePoint } from '../types/geometry';

export interface ZPlane {
  a: number;
  b: number;
  c: number;
  sampleCount: number;
  minZ: number;
  maxZ: number;
  tiltMm: number;
}

/**
 * Fits a plane z(x, y) = a*x + b*y + c via ordinary least squares
 * across 3 or more probed robot-head points that have a real Z value.
 * Returns null if fewer than 3 Z-points exist or points are collinear.
 */
export function fitZPlane(points: ProbePoint[]): ZPlane | null {
  const valid = points.filter((p): p is { x: number; y: number; z: number } => typeof p.z === 'number');
  if (valid.length < 3) return null;

  let sxx = 0, sxy = 0, sx = 0;
  let syy = 0, sy = 0;
  let szx = 0, szy = 0, sz = 0;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const p of valid) {
    sxx += p.x * p.x;
    sxy += p.x * p.y;
    sx += p.x;
    syy += p.y * p.y;
    sy += p.y;
    szx += p.x * p.z;
    szy += p.y * p.z;
    sz += p.z;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }

  const n = valid.length;
  // Normal matrix M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]]
  const det = (m: number[][]): number =>
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);

  const d = det([
    [sxx, sxy, sx],
    [sxy, syy, sy],
    [sx, sy, n],
  ]);

  if (Math.abs(d) < 1e-4) {
    return null; // collinear or degenerate points
  }

  const da = det([
    [szx, sxy, sx],
    [szy, syy, sy],
    [sz, sy, n],
  ]);
  const db = det([
    [sxx, szx, sx],
    [sxy, szy, sy],
    [sx, sz, n],
  ]);
  const dc = det([
    [sxx, sxy, szx],
    [sxy, syy, szy],
    [sx, sy, sz],
  ]);

  return {
    a: da / d,
    b: db / d,
    c: dc / d,
    sampleCount: n,
    minZ,
    maxZ,
    tiltMm: Math.max(0, maxZ - minZ),
  };
}

export function evalZPlane(plane: ZPlane, x: number, y: number): number {
  return plane.a * x + plane.b * y + plane.c;
}
