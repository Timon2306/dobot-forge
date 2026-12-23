import type { HatchConfig, Point2D, Polyline } from '../types/geometry';

function rotatePt(p: Point2D, cos: number, sin: number): Point2D {
  return {
    x: p.x * cos - p.y * sin,
    y: p.x * sin + p.y * cos,
  };
}

/**
 * Generates scanline vector hatch lines inside closed contours using the even-odd rule.
 * Alternates scan direction (boustrophedon) to minimize rapid travel.
 */
export function generateHatchFill(polylines: Polyline[], cfg: HatchConfig): Polyline[] {
  if (!cfg.enabled) return [];
  const rawStep = Number.isFinite(cfg.stepMm) ? cfg.stepMm : 1.0;
  const step = Math.max(0.2, Math.min(20, rawStep));
  const closedLoops = polylines.filter((pl) => pl.closed && pl.points.length >= 3);
  if (closedLoops.length === 0) return [];
  const MAX_HATCH_LINES = 6000;

  const rad = (cfg.angleDeg * Math.PI) / 180;
  const cosNeg = Math.cos(-rad);
  const sinNeg = Math.sin(-rad);
  const cosPos = Math.cos(rad);
  const sinPos = Math.sin(rad);

  const rotatedLoops = closedLoops.map((pl) =>
    pl.points.map((p) => rotatePt(p, cosNeg, sinNeg)),
  );

  let minY = Infinity;
  let maxY = -Infinity;
  for (const loop of rotatedLoops) {
    for (const p of loop) {
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }

  const hatchLines: Polyline[] = [];
  let rowIndex = 0;

  for (let y = minY + step * 0.5; y < maxY; y += step) {
    if (hatchLines.length >= MAX_HATCH_LINES) break;
    const xs: number[] = [];
    for (const loop of rotatedLoops) {
      for (let i = 0; i < loop.length - 1; i++) {
        const a = loop[i];
        const b = loop[i + 1];
        if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
          const t = (y - a.y) / (b.y - a.y);
          xs.push(a.x + t * (b.x - a.x));
        }
      }
    }

    xs.sort((a, b) => a - b);
    const spans: Array<[number, number]> = [];
    for (let i = 0; i + 1 < xs.length; i += 2) {
      if (xs[i + 1] - xs[i] > 0.05) {
        spans.push([xs[i], xs[i + 1]]);
      }
    }

    if (rowIndex % 2 === 1) {
      spans.reverse();
    }

    for (const [x1, x2] of spans) {
      const a = rotatePt({ x: x1, y }, cosPos, sinPos);
      const b = rotatePt({ x: x2, y }, cosPos, sinPos);
      hatchLines.push({
        points: rowIndex % 2 === 1 ? [b, a] : [a, b],
        closed: false,
        source: 'hatch',
      });
    }
    rowIndex++;
  }

  return hatchLines;
}
