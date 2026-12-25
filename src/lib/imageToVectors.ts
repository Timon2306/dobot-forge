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
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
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

/**
 * Integral-image local mean adaptive thresholding for thin or faint gray line-art.
 * Pixels darker than their local (2r+1)x(2r+1) neighborhood by `cBias` stay dark (0),
 * while background lighting variations and JPEG halos become white (255).
 */
function applyAdaptiveThreshold(
  w: number,
  h: number,
  gray: Float32Array,
  threshold: number,
): Float32Array {
  const radius = Math.max(4, Math.min(18, Math.round(Math.max(w, h) / 56)));
  const cBias = Math.max(4, Math.min(48, (260 - threshold) * 0.25));
  const stride = w + 1;
  const sat = new Float32Array(stride * (h + 1));

  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    const rowOff = y * w;
    const satRow = (y + 1) * stride;
    const satPrev = y * stride;
    for (let x = 0; x < w; x++) {
      rowSum += gray[rowOff + x];
      sat[satRow + x + 1] = sat[satPrev + x + 1] + rowSum;
    }
  }

  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const cnt = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        sat[(y1 + 1) * stride + (x1 + 1)] -
        sat[y0 * stride + (x1 + 1)] -
        sat[(y1 + 1) * stride + x0] +
        sat[y0 * stride + x0];
      const mean = sum / cnt;
      out[rowOff + x] = mean - gray[rowOff + x] > cBias ? 0 : 255;
    }
  }
  return out;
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
 * Single-stroke centerline extractor using Zhang-Suen morphological thinning.
 * Reduces thick black pen strokes in B&W line-art PNG/JPG directly to a 1-pixel
 * skeleton so the robot draws each line once instead of tracing both edges.
 */
function traceCenterline(
  w: number,
  h: number,
  gray: Float32Array,
  threshold: number,
): Polyline[] {
  const total = w * h;
  const bin = new Uint8Array(total);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      bin[row + x] = gray[row + x] < threshold ? 1 : 0;
    }
  }

  // Zhang-Suen parallel thinning (up to 64 passes)
  const toRemove: number[] = [];
  for (let iter = 0; iter < 64; iter++) {
    let changed = false;
    for (let sub = 0; sub < 2; sub++) {
      toRemove.length = 0;
      for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
          const idx = row + x;
          if (!bin[idx]) continue;

          const p2 = bin[idx - w];
          const p3 = bin[idx - w + 1];
          const p4 = bin[idx + 1];
          const p5 = bin[idx + w + 1];
          const p6 = bin[idx + w];
          const p7 = bin[idx + w - 1];
          const p8 = bin[idx - 1];
          const p9 = bin[idx - w - 1];

          const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (b < 2 || b > 6) continue;

          let a = 0;
          if (!p2 && p3) a++;
          if (!p3 && p4) a++;
          if (!p4 && p5) a++;
          if (!p5 && p6) a++;
          if (!p6 && p7) a++;
          if (!p7 && p8) a++;
          if (!p8 && p9) a++;
          if (!p9 && p2) a++;
          if (a !== 1) continue;

          if (sub === 0) {
            if (p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0) continue;
          } else {
            if (p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0) continue;
          }
          toRemove.push(idx);
        }
      }
      if (toRemove.length > 0) {
        for (let i = 0; i < toRemove.length; i++) {
          bin[toRemove[i]] = 0;
        }
        changed = true;
      }
    }
    if (!changed) break;
  }

  // Sequential topology-preserving cleanup of redundant 90-degree L-corners
  // so diagonal strokes don't keep staircase triangles or tiny 3-pixel loops.
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      if (!bin[idx]) continue;
      const p2 = bin[idx - w];
      const p3 = bin[idx - w + 1];
      const p4 = bin[idx + 1];
      const p5 = bin[idx + w + 1];
      const p6 = bin[idx + w];
      const p7 = bin[idx + w - 1];
      const p8 = bin[idx - 1];
      const p9 = bin[idx - w - 1];

      if (
        (p2 && p4 && !p6 && !p7 && !p8) ||
        (p4 && p6 && !p8 && !p9 && !p2) ||
        (p6 && p8 && !p2 && !p3 && !p4) ||
        (p8 && p2 && !p4 && !p5 && !p6)
      ) {
        bin[idx] = 0;
      }
    }
  }

  // Build 8-neighbor adjacency for skeleton pixels, skipping redundant
  // diagonal edges across orthogonal L-triples so crossings don't form
  // 3-pixel clique triangles that bloat segment counts.
  const neighborDirs: Array<[number, number]> = [
    [-1, -1], [0, -1], [1, -1],
    [-1, 0],           [1, 0],
    [-1, 1],  [0, 1],  [1, 1],
  ];
  const neighbors = new Map<number, number[]>();
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const u = row + x;
      if (!bin[u]) continue;
      const nb: number[] = [];
      for (let k = 0; k < 8; k++) {
        const [dx, dy] = neighborDirs[k];
        const nx = x + dx;
        const ny = y + dy;
        const v = ny * w + nx;
        if (!bin[v]) continue;
        if (dx !== 0 && dy !== 0 && (bin[row + nx] || bin[ny * w + x])) continue;
        nb.push(v);
      }
      if (nb.length > 0) neighbors.set(u, nb);
    }
  }

  const visitedEdges = new Set<number>();
  const edgeKey = (a: number, b: number) => (a < b ? a * total + b : b * total + a);
  const toPoint = (idx: number): Point2D => ({
    x: idx % w,
    y: Math.floor(idx / w),
  });

  const smoothPinned = (pts: Point2D[], closed: boolean, passes: number): Point2D[] => {
    let cur = pts;
    for (let pass = 0; pass < passes; pass++) {
      if (cur.length < 3) return cur;
      const out: Point2D[] = new Array(cur.length);
      const n = closed ? cur.length - 1 : cur.length;
      if (closed) {
        for (let i = 0; i < n; i++) {
          const prev = cur[(i - 1 + n) % n];
          const curr = cur[i];
          const next = cur[(i + 1) % n];
          out[i] = {
            x: prev.x * 0.25 + curr.x * 0.5 + next.x * 0.25,
            y: prev.y * 0.25 + curr.y * 0.5 + next.y * 0.25,
          };
        }
        out[n] = { ...out[0] };
      } else {
        out[0] = cur[0];
        for (let i = 1; i < n - 1; i++) {
          const prev = cur[i - 1];
          const curr = cur[i];
          const next = cur[i + 1];
          out[i] = {
            x: prev.x * 0.25 + curr.x * 0.5 + next.x * 0.25,
            y: prev.y * 0.25 + curr.y * 0.5 + next.y * 0.25,
          };
        }
        out[n - 1] = cur[n - 1];
      }
      cur = out;
    }
    return cur;
  };

  const maxDim = Math.max(w, h);
  const spurLimit = Math.max(2.5, Math.min(4.5, maxDim / 200));
  const speckLimit = Math.max(2.2, Math.min(4.0, maxDim / 220));
  const rdpEps = Math.max(0.35, Math.min(0.55, maxDim / 1500));
  const polylines: Polyline[] = [];

  const traceFrom = (start: number, firstNext: number, forceCycle: boolean) => {
    visitedEdges.add(edgeKey(start, firstNext));
    const chain: number[] = [start, firstNext];
    let prev = start;
    let curr = firstNext;

    while (true) {
      const nb = neighbors.get(curr);
      if (!nb || nb.length !== 2) break;
      const next = nb[0] === prev ? nb[1] : nb[0];
      const ek = edgeKey(curr, next);
      if (visitedEdges.has(ek)) break;
      visitedEdges.add(ek);
      chain.push(next);
      prev = curr;
      curr = next;
      if (curr === start) break;
    }

    const startDeg = neighbors.get(chain[0])?.length ?? 0;
    const endDeg = neighbors.get(chain[chain.length - 1])?.length ?? 0;
    const closed = forceCycle || (chain.length >= 4 && chain[0] === chain[chain.length - 1]);

    // Calculate raw arc length in pixels
    let arcLen = 0;
    for (let i = 1; i < chain.length; i++) {
      const dx = (chain[i] % w) - (chain[i - 1] % w);
      const dy = Math.floor(chain[i] / w) - Math.floor(chain[i - 1] / w);
      arcLen += Math.hypot(dx, dy);
    }

    // Drop tiny junction spurs and isolated noise specks,
    // but always KEEP junction-to-junction bridge edges so lines never develop gaps.
    const isJunctionSpur = (startDeg >= 3 && endDeg === 1) || (endDeg >= 3 && startDeg === 1);
    const isIsolatedSpeck = startDeg === 1 && endDeg === 1;
    if (isJunctionSpur && arcLen <= spurLimit) return;
    if (!closed && isIsolatedSpeck && arcLen < speckLimit) return;

    const pts = chain.map(toPoint);
    if (closed && chain[0] !== chain[chain.length - 1]) {
      pts.push({ ...pts[0] });
    }
    if (pts.length >= 2) {
      polylines.push({
        points: pts,
        closed,
        source: 'outline',
      });
    }
  };

  // Pass 1: trace all chains starting from endpoints (deg=1) and junctions (deg>=3)
  for (const [u, nb] of neighbors) {
    if (nb.length === 2) continue;
    for (const v of nb) {
      if (!visitedEdges.has(edgeKey(u, v))) {
        traceFrom(u, v, false);
      }
    }
  }

  // Pass 2: trace pure closed loops (all pixels have deg=2)
  for (const [u, nb] of neighbors) {
    for (const v of nb) {
      if (!visitedEdges.has(edgeKey(u, v))) {
        traceFrom(u, v, true);
      }
    }
  }

  // Merge smoothly through crossings BEFORE smoothing & RDP so curves have
  // no angle kinks at T-junctions and use multi-pixel tangents instead of 8-dir pixels.
  const merged = mergeSmoothChains(polylines);
  const gapMax = Math.max(2.0, Math.min(4.0, maxDim / 230));
  const bridged = bridgeCollinearGaps(merged, gapMax);

  const result: Polyline[] = [];
  for (const pl of bridged) {
    const smoothed = smoothPinned(pl.points, pl.closed, 3);
    const simplified = simplifyRDP(smoothed, rdpEps);
    if (simplified.length >= 2) {
      result.push({
        points: simplified,
        closed: pl.closed,
        source: 'outline',
      });
    }
  }
  return result;
}

/**
 * Merges open polyline chains that share an endpoint and continue smoothly
 * (multi-pixel chord tangent turning angle <= ~52 deg) so crossings and
 * T-junctions become long continuous pen strokes.
 */
function mergeSmoothChains(input: Polyline[]): Polyline[] {
  const closed: Polyline[] = [];
  const open: Point2D[][] = [];
  for (const pl of input) {
    if (pl.closed) closed.push(pl);
    else if (pl.points.length >= 2) open.push([...pl.points]);
  }

  const key = (p: Point2D) => `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`;
  const tipDir = (pts: Point2D[], atEnd: boolean, outward: boolean): Point2D => {
    const look = Math.min(6, pts.length - 1);
    const tip = atEnd ? pts[pts.length - 1] : pts[0];
    const back = atEnd ? pts[pts.length - 1 - look] : pts[look];
    const dx = outward ? tip.x - back.x : back.x - tip.x;
    const dy = outward ? tip.y - back.y : back.y - tip.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: dx / len, y: dy / len };
  };

  const alive = new Uint8Array(open.length).fill(1);
  const endpoints = new Map<string, Array<{ idx: number; atEnd: boolean }>>();
  const addEp = (idx: number, atEnd: boolean) => {
    const pts = open[idx];
    const k = key(atEnd ? pts[pts.length - 1] : pts[0]);
    const list = endpoints.get(k);
    if (list) list.push({ idx, atEnd });
    else endpoints.set(k, [{ idx, atEnd }]);
  };
  for (let i = 0; i < open.length; i++) {
    addEp(i, false);
    addEp(i, true);
  }

  const MIN_DOT = 0.61; // <= ~52 deg turn
  for (let i = 0; i < open.length; i++) {
    if (!alive[i]) continue;
    let merged = true;
    while (merged) {
      merged = false;
      const ptsA = open[i];
      for (const endA of [true, false]) {
        const tipA = endA ? ptsA[ptsA.length - 1] : ptsA[0];
        const outDir = tipDir(ptsA, endA, true);
        const list = endpoints.get(key(tipA));
        if (!list) continue;

        let bestIdx = -1;
        let bestAtEnd = false;
        let bestDot = MIN_DOT;

        for (const cand of list) {
          if (cand.idx === i || !alive[cand.idx]) continue;
          const ptsB = open[cand.idx];
          const bTip = cand.atEnd ? ptsB[ptsB.length - 1] : ptsB[0];
          if (key(bTip) !== key(tipA)) continue;
          const inDir = tipDir(ptsB, cand.atEnd, false);
          const dot = outDir.x * inDir.x + outDir.y * inDir.y;
          if (dot > bestDot) {
            bestDot = dot;
            bestIdx = cand.idx;
            bestAtEnd = cand.atEnd;
          }
        }

        if (bestIdx !== -1) {
          const ptsB = bestAtEnd ? open[bestIdx].slice().reverse() : open[bestIdx];
          if (endA) {
            open[i] = ptsA.concat(ptsB.slice(1));
          } else {
            open[i] = ptsB.slice().reverse().concat(ptsA.slice(1));
          }
          alive[bestIdx] = 0;
          const newTipKey = key(endA ? open[i][open[i].length - 1] : open[i][0]);
          const tgt = endpoints.get(newTipKey);
          if (tgt) tgt.push({ idx: i, atEnd: endA });
          else endpoints.set(newTipKey, [{ idx: i, atEnd: endA }]);
          merged = true;
          break;
        }
      }
    }
  }

  const out: Polyline[] = [...closed];
  for (let i = 0; i < open.length; i++) {
    if (!alive[i]) continue;
    const pts = open[i];
    const isLoop = pts.length >= 4 && key(pts[0]) === key(pts[pts.length - 1]);
    out.push({ points: pts, closed: isLoop, source: 'outline' });
  }
  return out;
}

/**
 * Safely bridges tiny collinear micro-gaps (e.g., 1-3 px breaks from faint
 * anti-aliased strokes) without accidentally connecting unrelated parallel lines.
 */
function bridgeCollinearGaps(input: Polyline[], maxDist: number): Polyline[] {
  const closed: Polyline[] = [];
  const open: Point2D[][] = [];
  for (const pl of input) {
    if (pl.closed) closed.push(pl);
    else if (pl.points.length >= 2) open.push(pl.points);
  }

  const tipDir = (pts: Point2D[], atEnd: boolean, outward: boolean): Point2D => {
    const look = Math.min(6, pts.length - 1);
    const tip = atEnd ? pts[pts.length - 1] : pts[0];
    const back = atEnd ? pts[pts.length - 1 - look] : pts[look];
    const dx = outward ? tip.x - back.x : back.x - tip.x;
    const dy = outward ? tip.y - back.y : back.y - tip.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: dx / len, y: dy / len };
  };

  const alive = new Uint8Array(open.length).fill(1);
  const maxDistSq = maxDist * maxDist;

  for (let i = 0; i < open.length; i++) {
    if (!alive[i]) continue;
    for (const endA of [true, false]) {
      const ptsA = open[i];
      const tipA = endA ? ptsA[ptsA.length - 1] : ptsA[0];
      const dirA = tipDir(ptsA, endA, true);

      let bestJ = -1;
      let bestEndB = false;
      let bestScore = maxDistSq;

      for (let j = i + 1; j < open.length; j++) {
        if (!alive[j]) continue;
        const ptsB = open[j];
        for (const endB of [false, true]) {
          const tipB = endB ? ptsB[ptsB.length - 1] : ptsB[0];
          const gx = tipB.x - tipA.x;
          const gy = tipB.y - tipA.y;
          const dSq = gx * gx + gy * gy;
          if (dSq < 0.01 || dSq > bestScore) continue;
          const d = Math.sqrt(dSq);
          const gnx = gx / d;
          const gny = gy / d;
          const dirB = tipDir(ptsB, endB, false);
          // Gap vector must align tightly with outgoing A and incoming B tangents
          if (dirA.x * gnx + dirA.y * gny < 0.8) continue;
          if (dirB.x * gnx + dirB.y * gny < 0.8) continue;
          if (dirA.x * dirB.x + dirA.y * dirB.y < 0.8) continue;
          bestScore = dSq;
          bestJ = j;
          bestEndB = endB;
        }
      }

      if (bestJ !== -1) {
        const ptsB = bestEndB ? open[bestJ].slice().reverse() : open[bestJ];
        if (endA) {
          open[i] = ptsA.concat(ptsB);
        } else {
          open[i] = ptsB.slice().reverse().concat(ptsA);
        }
        alive[bestJ] = 0;
      }
    }
  }

  const out: Polyline[] = [...closed];
  for (let i = 0; i < open.length; i++) {
    if (alive[i]) out.push({ points: open[i], closed: false, source: 'outline' });
  }
  return out;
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
  const maxDim = Math.max(64, Math.min(1000, cfg.resolutionPx));
  const sampled = sampleGrayscale(loaded, maxDim, cfg.contrast, cfg.invert);
  const w = sampled.w;
  const h = sampled.h;
  const useAdaptive = Boolean(cfg.adaptive) && (cfg.mode === 'centerline' || cfg.mode === 'contours');
  // Apply adaptive local thresholding directly to the crisp sampled image so
  // 1-pixel thin lines never wash out into white background before thinning.
  const gray = useAdaptive ? applyAdaptiveThreshold(w, h, sampled.gray, cfg.threshold) : sampled.gray;
  const effThresh = useAdaptive ? 128 : cfg.threshold;

  const raw =
    cfg.mode === 'centerline'
      ? traceCenterline(w, h, gray, effThresh)
      : cfg.mode === 'hatch'
        ? traceCrossHatchWithEdges(w, h, sampled.gray, cfg)
        : cfg.mode === 'sketch'
          ? traceSketchEdges(w, h, sampled.gray, cfg.threshold)
          : traceContours(w, h, gray, effThresh);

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
