import type { Bounds2D, Point2D, Polyline, WorkspaceConfig } from '../types/geometry';

export const DEFAULT_WORKSPACE: WorkspaceConfig = {
  innerRadiusMm: 135,
  outerRadiusMm: 320,
  halfAngleDeg: 90,
  zMinMm: -60,
  zMaxMm: 150,
};

export function isPointInWorkspace(x: number, y: number, ws: WorkspaceConfig): boolean {
  const r = Math.hypot(x, y);
  if (r < ws.innerRadiusMm || r > ws.outerRadiusMm) {
    return false;
  }
  const angleDeg = Math.abs((Math.atan2(y, x) * 180) / Math.PI);
  return angleDeg <= ws.halfAngleDeg + 1e-4;
}

/**
 * Samples along a line segment every ~2 mm so chords passing through
 * the inner dead-zone circle (r < innerRadiusMm) are flagged accurately.
 */
export function isSegmentInWorkspace(
  a: Point2D,
  b: Point2D,
  ws: WorkspaceConfig,
): boolean {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(1, Math.ceil(len / 2.0));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    if (!isPointInWorkspace(x, y, ws)) {
      return false;
    }
  }
  return true;
}

export function computeBounds(polylines: Polyline[]): Bounds2D {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const pl of polylines) {
    for (const p of pl.points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }

  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0, cx: 0, cy: 0 };
  }

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(0.001, maxX - minX),
    height: Math.max(0.001, maxY - minY),
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5,
  };
}
