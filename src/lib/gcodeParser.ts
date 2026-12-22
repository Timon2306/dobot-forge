import type { ImportedVectorSource, Point2D, Polyline } from '../types/geometry';
import { computeBounds } from './workspace';

/**
 * Basic 2D G-code importer supporting G0, G1, G20/G21, G90/G91, M3/M4, M5.
 */
export function parseGcodeToVectors(text: string, fileName: string): ImportedVectorSource {
  const lines = text.split(/\r?\n/);
  let absolute = true;
  let unitScale = 1.0; // mm default (G21)
  let x = 0;
  let y = 0;
  let laserOn = false;

  const polylines: Polyline[] = [];
  let current: Point2D[] = [];

  const flush = () => {
    if (current.length >= 2) {
      polylines.push({ points: current, closed: false, source: 'outline' });
    }
    current = [];
  };

  for (const rawLine of lines) {
    const clean = rawLine
      .replace(/\(.*?\)/g, '')
      .split(';')[0]
      .trim()
      .toUpperCase();
    if (!clean) continue;

    const words = clean.match(/[A-Z][+-]?(?:\d+\.?\d*|\.\d+)/g) ?? [];
    let gCmd: number | null = null;
    let mCmd: number | null = null;
    let nx: number | null = null;
    let ny: number | null = null;
    let sVal: number | null = null;

    for (const w of words) {
      const code = w[0];
      const val = parseFloat(w.slice(1));
      if (code === 'G') gCmd = Math.round(val);
      else if (code === 'M') mCmd = Math.round(val);
      else if (code === 'X') nx = val * unitScale;
      else if (code === 'Y') ny = val * unitScale;
      else if (code === 'S') sVal = val;
    }

    if (gCmd === 20) unitScale = 25.4;
    else if (gCmd === 21) unitScale = 1.0;
    else if (gCmd === 90) absolute = true;
    else if (gCmd === 91) absolute = false;

    if (mCmd === 3 || mCmd === 4) {
      laserOn = sVal === null ? true : sVal > 0;
    } else if (mCmd === 5) {
      flush();
      laserOn = false;
    }

    if (gCmd === 0 || gCmd === 1) {
      const tx = nx !== null ? (absolute ? nx : x + nx) : x;
      const ty = ny !== null ? (absolute ? ny : y + ny) : y;
      const isCut = gCmd === 1 && (laserOn || mCmd === null);

      if (gCmd === 0) {
        flush();
      } else if (isCut) {
        if (current.length === 0) {
          current.push({ x, y });
        }
        if (Math.hypot(tx - x, ty - y) > 1e-4) {
          current.push({ x: tx, y: ty });
        }
      } else {
        flush();
      }
      x = tx;
      y = ty;
    }
  }

  flush();

  if (polylines.length === 0) {
    throw new Error('G-code contains no 2D G1 cutting paths');
  }

  const rawBounds = computeBounds(polylines);
  const centered: Polyline[] = polylines.map((pl) => ({
    ...pl,
    points: pl.points.map((p) => ({
      x: p.x - rawBounds.cx,
      y: p.y - rawBounds.cy,
    })),
  }));

  return {
    fileName,
    kind: 'gcode',
    polylines: centered,
    bounds: computeBounds(centered),
  };
}
