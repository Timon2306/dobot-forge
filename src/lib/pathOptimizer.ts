import type { Point2D, Polyline } from '../types/geometry';

/**
 * Greedy nearest-neighbor path ordering with automatic forward/reverse orientation
 * to minimize rapid travel between vector paths.
 */
export function optimizePolylines(polylines: Polyline[], startPos: Point2D): Polyline[] {
  const n = polylines.length;
  if (n <= 1) return polylines;
  // Hatch fill lines are already boustrophedon-ordered; skip O(N^2) pass on huge batches to keep UI instant.
  if (n > 3500) return polylines;

  const used = new Uint8Array(n);
  const ordered: Polyline[] = new Array(n);
  let cx = startPos.x;
  let cy = startPos.y;

  for (let step = 0; step < n; step++) {
    let bestIdx = -1;
    let bestDistSq = Infinity;
    let bestReverse = false;

    for (let i = 0; i < n; i++) {
      if (used[i]) continue;
      const pl = polylines[i];
      const pts = pl.points;
      const first = pts[0];
      const dx1 = first.x - cx;
      const dy1 = first.y - cy;
      const dStartSq = dx1 * dx1 + dy1 * dy1;
      if (dStartSq < bestDistSq) {
        bestDistSq = dStartSq;
        bestIdx = i;
        bestReverse = false;
      }
      if (!pl.closed) {
        const last = pts[pts.length - 1];
        const dx2 = last.x - cx;
        const dy2 = last.y - cy;
        const dEndSq = dx2 * dx2 + dy2 * dy2;
        if (dEndSq < bestDistSq) {
          bestDistSq = dEndSq;
          bestIdx = i;
          bestReverse = true;
        }
      }
    }

    if (bestIdx === -1) break;
    used[bestIdx] = 1;
    const picked = polylines[bestIdx];
    const pts = bestReverse ? [...picked.points].reverse() : picked.points;
    ordered[step] = { ...picked, points: pts };
    const end = pts[pts.length - 1];
    cx = end.x;
    cy = end.y;
  }

  return ordered;
}
