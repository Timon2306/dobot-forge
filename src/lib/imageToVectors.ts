import type {
  ImageTraceConfig,
  ImportedVectorSource,
  Point2D,
  Polyline,
} from '../types/geometry';
import { computeBounds } from './workspace';

export interface LoadedImage {
  fileName: string;
  img: HTMLImageElement;
  naturalWidth: number;
  naturalHeight: number;
}

export function loadImageFile(file: File): Promise<LoadedImage> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({
        fileName: file.name,
        img,
        naturalWidth: img.naturalWidth || 100,
        naturalHeight: img.naturalHeight || 100,
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode image'));
    };
    img.src = url;
  });
}

function sampleGrayscale(
  loaded: LoadedImage,
  maxDim: number,
  contrast: number,
  invert: boolean,
): { w: number; h: number; gray: Float32Array } {
  const aspect = loaded.naturalWidth / Math.max(1, loaded.naturalHeight);
  const w = aspect >= 1 ? maxDim : Math.max(16, Math.round(maxDim * aspect));
  const h = aspect >= 1 ? Math.max(16, Math.round(maxDim / aspect)) : maxDim;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { w, h, gray: new Float32Array(w * h).fill(255) };
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(loaded.img, 0, 0, w, h);

  const pixels = ctx.getImageData(0, 0, w, h).data;
  const gray = new Float32Array(w * h);

  for (let i = 0; i < w * h; i++) {
    const r = pixels[i * 4];
    const g = pixels[i * 4 + 1];
    const b = pixels[i * 4 + 2];
    let lum = 0.299 * r + 0.587 * g + 0.114 * b;
    lum = (lum - 128) * contrast + 128;
    if (invert) lum = 255 - lum;
    gray[i] = Math.max(0, Math.min(255, lum));
  }

  return { w, h, gray };
}

function perpDistance(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / Math.sqrt(lenSq);
}

function simplifyRDP(pts: Point2D[], eps: number): Point2D[] {
  if (pts.length <= 2) return pts;
  let maxDist = 0;
  let maxIdx = 0;
  const first = pts[0];
  const last = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpDistance(pts[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }
  if (maxDist > eps) {
    const left = simplifyRDP(pts.slice(0, maxIdx + 1), eps);
    const right = simplifyRDP(pts.slice(maxIdx), eps);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

/**
 * Sub-pixel Marching Squares contour extractor.
 * Interpolates exact edge crossing positions using grayscale values
 * so curved shapes (wings, text, logos) trace smoothly without stair-steps.
 */
function marchingSquaresSmooth(
  w: number,
  h: number,
  field: Float32Array,
  threshold: number,
  invertInside = false,
): Polyline[] {
  type Seg = [Point2D, Point2D];
  const segs: Seg[] = [];

  const isInside = (v: number) => (invertInside ? v > threshold : v < threshold);
  const interp = (v0: number, v1: number): number => {
    const d = v1 - v0;
    if (Math.abs(d) < 1e-5) return 0.5;
    return Math.max(0.05, Math.min(0.95, (threshold - v0) / d));
  };

  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const vTL = field[y * w + x];
      const vTR = field[y * w + x + 1];
      const vBR = field[(y + 1) * w + x + 1];
      const vBL = field[(y + 1) * w + x];

      const tl = isInside(vTL) ? 1 : 0;
      const tr = isInside(vTR) ? 1 : 0;
      const br = isInside(vBR) ? 1 : 0;
      const bl = isInside(vBL) ? 1 : 0;
      const code = (tl << 3) | (tr << 2) | (br << 1) | bl;
      if (code === 0 || code === 15) continue;

      const top: Point2D = { x: x + interp(vTL, vTR), y };
      const right: Point2D = { x: x + 1, y: y + interp(vTR, vBR) };
      const bottom: Point2D = { x: x + interp(vBL, vBR), y: y + 1 };
      const left: Point2D = { x, y: y + interp(vTL, vBL) };

      switch (code) {
        case 1:
        case 14:
          segs.push([left, bottom]);
          break;
        case 2:
        case 13:
          segs.push([bottom, right]);
          break;
        case 3:
        case 12:
          segs.push([left, right]);
          break;
        case 4:
        case 11:
          segs.push([top, right]);
          break;
        case 5:
          segs.push([left, top]);
          segs.push([bottom, right]);
          break;
        case 6:
        case 9:
          segs.push([top, bottom]);
          break;
        case 7:
        case 8:
          segs.push([left, top]);
          break;
        case 10:
          segs.push([left, bottom]);
          segs.push([top, right]);
          break;
      }
    }
  }

  // Chain segments using finer quantization so sub-pixel crossings join seamlessly
  const key = (p: Point2D) => `${Math.round(p.x * 10)},${Math.round(p.y * 10)}`;
  const adj = new Map<string, number[]>();
  const used = new Uint8Array(segs.length);

  segs.forEach(([a, b], idx) => {
    const ka = key(a);
    const kb = key(b);
    if (!adj.has(ka)) adj.set(ka, []);
    if (!adj.has(kb)) adj.set(kb, []);
    adj.get(ka)!.push(idx);
    adj.get(kb)!.push(idx);
  });

  const chaikinSmooth = (pts: Point2D[], closed: boolean): Point2D[] => {
    if (pts.length < 4) return pts;
    const out: Point2D[] = [];
    const n = closed ? pts.length - 1 : pts.length;
    if (!closed) out.push(pts[0]);
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      out.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    if (closed) out.push({ ...out[0] });
    else out.push(pts[pts.length - 1]);
    return out;
  };

  const polylines: Polyline[] = [];

  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const chain: Point2D[] = [segs[i][0], segs[i][1]];

    const extend = (atEnd: boolean) => {
      while (true) {
        const tip = atEnd ? chain[chain.length - 1] : chain[0];
        const neighbors = adj.get(key(tip));
        if (!neighbors) break;
        let nextIdx = -1;
        for (const n of neighbors) {
          if (!used[n]) {
            nextIdx = n;
            break;
          }
        }
        if (nextIdx === -1) break;
        used[nextIdx] = 1;
        const [a, b] = segs[nextIdx];
        const nextPt = key(a) === key(tip) ? b : a;
        if (atEnd) chain.push(nextPt);
        else chain.unshift(nextPt);
      }
    };

    extend(true);
    extend(false);

    if (chain.length >= 4) {
      const closed =
        Math.hypot(chain[0].x - chain[chain.length - 1].x, chain[0].y - chain[chain.length - 1].y) <
        1.2;
      if (closed) chain[chain.length - 1] = chain[0];
      const smoothed = chaikinSmooth(chain, closed);
      const simplified = simplifyRDP(smoothed, 0.35);
      if (
        simplified.length >= 3 ||
        (simplified.length === 2 &&
          Math.hypot(simplified[1].x - simplified[0].x, simplified[1].y - simplified[0].y) > 2)
      ) {
        polylines.push({
          points: simplified,
          closed,
          source: 'outline',
        });
      }
    }
  }

  return polylines;
}

/**
 * Clean sub-pixel contours without an artificial outer border frame.
 */
function traceContours(
  w: number,
  h: number,
  gray: Float32Array,
  threshold: number,
): Polyline[] {
  return marchingSquaresSmooth(w, h, gray, threshold, false);
}

/**
 * Sobel edge + local dark-stroke portrait sketch extractor.
 */
function traceSketchEdges(
  w: number,
  h: number,
  gray: Float32Array,
  threshold: number,
): Polyline[] {
  const mag = new Float32Array(w * h);
  const edgeThreshold = Math.max(24, (threshold / 255) * 165);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const gx =
        -gray[(y - 1) * w + (x - 1)] +
        gray[(y - 1) * w + (x + 1)] -
        2 * gray[y * w + (x - 1)] +
        2 * gray[y * w + (x + 1)] -
        gray[(y + 1) * w + (x - 1)] +
        gray[(y + 1) * w + (x + 1)];
      const gy =
        -gray[(y - 1) * w + (x - 1)] -
        2 * gray[(y - 1) * w + x] -
        gray[(y - 1) * w + (x + 1)] +
        gray[(y + 1) * w + (x - 1)] +
        2 * gray[(y + 1) * w + x] +
        gray[(y + 1) * w + (x + 1)];
      mag[y * w + x] = Math.hypot(gx, gy);
    }
  }
  return marchingSquaresSmooth(w, h, mag, edgeThreshold, true);
}

/**
 * Multi-tone Cross-Hatch + crisp Sobel edges for portrait/photo engraving.
 */
function traceCrossHatchWithEdges(
  w: number,
  h: number,
  gray: Float32Array,
  cfg: ImageTraceConfig,
): Polyline[] {
  const layers: Array<[number, number, number]> = [
    [cfg.hatchAngleDeg, cfg.threshold + 36, 1.0],
    [cfg.hatchAngleDeg + 90, cfg.threshold - 12, 1.25],
    [cfg.hatchAngleDeg + 45, cfg.threshold - 52, 1.25],
  ];

  const cx = w * 0.5;
  const cy = h * 0.5;
  const diag = Math.hypot(w, h);
  const baseStepPx = Math.max(1.8, (cfg.hatchSpacingMm / 80) * Math.max(w, h) * 1.15);

  const polylines: Polyline[] = [];

  for (const [angle, levelThresh, mult] of layers) {
    const rad = (angle * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const step = baseStepPx * mult;
    let row = 0;

    for (let v = -diag * 0.5; v <= diag * 0.5; v += step) {
      let drawing = false;
      let segStart: Point2D | null = null;
      const rowSegs: Polyline[] = [];

      for (let u = -diag * 0.5; u <= diag * 0.5; u += 1.0) {
        const px = Math.round(cx + u * cos - v * sin);
        const py = Math.round(cy + u * sin + v * cos);

        const dark =
          px >= 0 && px < w && py >= 0 && py < h ? gray[py * w + px] < levelThresh : false;

        if (dark && !drawing) {
          drawing = true;
          segStart = { x: px, y: py };
        } else if (!dark && drawing && segStart) {
          const endPt = { x: px, y: py };
          if (Math.hypot(endPt.x - segStart.x, endPt.y - segStart.y) >= 1.5) {
            rowSegs.push({
              points: [segStart, endPt],
              closed: false,
              source: 'hatch',
            });
          }
          drawing = false;
          segStart = null;
        }
      }

      if (drawing && segStart) {
        const px = Math.round(cx + diag * 0.5 * cos - v * sin);
        const py = Math.round(cy + diag * 0.5 * sin + v * cos);
        rowSegs.push({ points: [segStart, { x: px, y: py }], closed: false, source: 'hatch' });
      }

      if (row % 2 === 1) {
        rowSegs.reverse();
        rowSegs.forEach((s) => s.points.reverse());
      }
      polylines.push(...rowSegs);
      row++;
    }
  }

  // Overlay crisp Sobel edges for recognizable facial/object detail
  const edges = traceSketchEdges(w, h, gray, Math.max(90, cfg.threshold));
  polylines.push(...edges);
  return polylines;
}

export function traceImageToVectors(
  loaded: LoadedImage,
  cfg: ImageTraceConfig,
): ImportedVectorSource {
  const maxDim = Math.max(64, Math.min(500, cfg.resolutionPx));
  const { w, h, gray } = sampleGrayscale(loaded, maxDim, cfg.contrast, cfg.invert);

  const raw =
    cfg.mode === 'hatch'
      ? traceCrossHatchWithEdges(w, h, gray, cfg)
      : cfg.mode === 'sketch'
        ? traceSketchEdges(w, h, gray, cfg.threshold)
        : traceContours(w, h, gray, cfg.threshold);

  if (raw.length === 0) {
    throw new Error('No lines detected — try adjusting Threshold or Invert');
  }

  const rawBounds = computeBounds(raw);
  const centered: Polyline[] = raw.map((pl) => ({
    ...pl,
    points: pl.points.map((p) => ({
      x: p.x - rawBounds.cx,
      y: -(p.y - rawBounds.cy),
    })),
  }));

  return {
    fileName: loaded.fileName,
    kind: 'image',
    polylines: centered,
    bounds: computeBounds(centered),
  };
}
