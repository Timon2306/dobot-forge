import type { Point2D, Polyline } from '../types/geometry';

/**
 * Greedy nearest-neighbor path ordering with automatic forward/reverse orientation
 * to minimize rapid travel between vector paths.
 */
export function optimizePolylines(polylines: Polyline[], startPos: Point2D): Polyline[] {
  if (polylines.length <= 1) return polylines;

  const remaining = polylines.slice();
  const ordered: Polyline[] = [];
  let cx = startPos.x;
  let cy = startPos.y;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    let bestReverse = false;

    for (let i = 0; i < remaining.length; i++) {
      const pts = remaining[i].points;
      const first = pts[0];
      const last = pts[pts.length - 1];
      const dStart = Math.hypot(first.x - cx, first.y - cy);
      if (dStart < bestDist) {
        bestDist = dStart;
        bestIdx = i;
        bestReverse = false;
      }
      if (!remaining[i].closed) {
        const dEnd = Math.hypot(last.x - cx, last.y - cy);
        if (dEnd < bestDist) {
          bestDist = dEnd;
          bestIdx = i;
          bestReverse = true;
        }
      }
    }

    const [picked] = remaining.splice(bestIdx, 1);
    const pts = bestReverse ? [...picked.points].reverse() : picked.points;
    ordered.push({ ...picked, points: pts });
    const end = pts[pts.length - 1];
    cx = end.x;
    cy = end.y;
  }

  return ordered;
}
