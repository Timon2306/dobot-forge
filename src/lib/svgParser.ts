import type { ImportedVectorSource, Point2D, Polyline } from '../types/geometry';
import { computeBounds } from './workspace';

type Mat2D = [number, number, number, number, number, number]; // [a, b, c, d, e, f]

const IDENTITY: Mat2D = [1, 0, 0, 1, 0, 0];

function mulMat(m1: Mat2D, m2: Mat2D): Mat2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMat(m: Mat2D, p: Point2D): Point2D {
  return {
    x: m[0] * p.x + m[2] * p.y + m[4],
    y: m[1] * p.x + m[3] * p.y + m[5],
  };
}

function parseTransformAttr(attr: string | null): Mat2D {
  if (!attr) return IDENTITY;
  let result: Mat2D = IDENTITY;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(attr)) !== null) {
    const fn = match[1];
    const nums = match[2]
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    let m: Mat2D = IDENTITY;
    switch (fn) {
      case 'matrix':
        if (nums.length >= 6) m = [nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]];
        break;
      case 'translate':
        m = [1, 0, 0, 1, nums[0] || 0, nums[1] || 0];
        break;
      case 'scale': {
        const sx = nums[0] ?? 1;
        const sy = nums[1] ?? sx;
        m = [sx, 0, 0, sy, 0, 0];
        break;
      }
      case 'rotate': {
        const rad = ((nums[0] || 0) * Math.PI) / 180;
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        if (nums.length >= 3) {
          const cx = nums[1];
          const cy = nums[2];
          m = mulMat(mulMat([1, 0, 0, 1, cx, cy], [c, s, -s, c, 0, 0]), [1, 0, 0, 1, -cx, -cy]);
        } else {
          m = [c, s, -s, c, 0, 0];
        }
        break;
      }
      case 'skewX':
        m = [1, 0, Math.tan(((nums[0] || 0) * Math.PI) / 180), 1, 0, 0];
        break;
      case 'skewY':
        m = [1, Math.tan(((nums[0] || 0) * Math.PI) / 180), 0, 1, 0, 0];
        break;
    }
    result = mulMat(result, m);
  }
  return result;
}

function tokenizePath(d: string): string[] {
  const tokens: string[] = [];
  const re = /([a-zA-Z])|([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(d)) !== null) {
    tokens.push(m[0]);
  }
  return tokens;
}

function sampleCubic(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  tol: number,
  out: Point2D[],
  depth = 0,
): void {
  // Flatness check via max control-point distance to chord p0-p3
  const dx = p3.x - p0.x;
  const dy = p3.y - p0.y;
  const d1 = Math.abs((p1.x - p3.x) * dy - (p1.y - p3.y) * dx);
  const d2 = Math.abs((p2.x - p3.x) * dy - (p2.y - p3.y) * dx);
  const chordSq = dx * dx + dy * dy;
  if (depth >= 8 || (d1 + d2) * (d1 + d2) <= tol * tol * Math.max(1e-6, chordSq)) {
    out.push(p3);
    return;
  }
  const p01 = { x: (p0.x + p1.x) * 0.5, y: (p0.y + p1.y) * 0.5 };
  const p12 = { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };
  const p23 = { x: (p2.x + p3.x) * 0.5, y: (p2.y + p3.y) * 0.5 };
  const p012 = { x: (p01.x + p12.x) * 0.5, y: (p01.y + p12.y) * 0.5 };
  const p123 = { x: (p12.x + p23.x) * 0.5, y: (p12.y + p23.y) * 0.5 };
  const p0123 = { x: (p012.x + p123.x) * 0.5, y: (p012.y + p123.y) * 0.5 };
  sampleCubic(p0, p01, p012, p0123, tol, out, depth + 1);
  sampleCubic(p0123, p123, p23, p3, tol, out, depth + 1);
}

function sampleQuad(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  tol: number,
  out: Point2D[],
): void {
  const c1 = { x: p0.x + (2 / 3) * (p1.x - p0.x), y: p0.y + (2 / 3) * (p1.y - p0.y) };
  const c2 = { x: p2.x + (2 / 3) * (p1.x - p2.x), y: p2.y + (2 / 3) * (p1.y - p2.y) };
  sampleCubic(p0, c1, c2, p2, tol, out);
}

function sampleArc(
  x1: number,
  y1: number,
  rxRaw: number,
  ryRaw: number,
  phiDeg: number,
  largeArc: boolean,
  sweep: boolean,
  x2: number,
  y2: number,
  tol: number,
  out: Point2D[],
): void {
  let rx = Math.abs(rxRaw);
  let ry = Math.abs(ryRaw);
  if (rx < 1e-6 || ry < 1e-6 || (Math.hypot(x2 - x1, y2 - y1) < 1e-6)) {
    out.push({ x: x2, y: y2 });
    return;
  }

  const phi = (phiDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (x1 - x2) * 0.5;
  const dy2 = (y1 - y2) * 0.5;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) {
    const s = Math.sqrt(lam);
    rx *= s;
    ry *= s;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2);
  const den = Math.max(1e-9, rx2 * y1p2 + ry2 * x1p2);
  const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(num / den);

  const cxp = (coef * rx * y1p) / ry;
  const cyp = (coef * -ry * x1p) / rx;

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) * 0.5;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) * 0.5;

  const vecAngle = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const cross = ux * vy - uy * vx;
    return Math.atan2(cross, dot);
  };

  const theta1 = vecAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dTheta = vecAngle(
    (x1p - cxp) / rx,
    (y1p - cyp) / ry,
    (-x1p - cxp) / rx,
    (-y1p - cyp) / ry,
  );
  if (!sweep && dTheta > 0) dTheta -= Math.PI * 2;
  if (sweep && dTheta < 0) dTheta += Math.PI * 2;

  const maxR = Math.max(rx, ry);
  const maxStep = 2 * Math.acos(Math.max(-1, 1 - Math.min(maxR, Math.max(0.05, tol)) / maxR));
  const steps = Math.max(4, Math.min(256, Math.ceil(Math.abs(dTheta) / Math.max(0.05, maxStep))));

  for (let i = 1; i <= steps; i++) {
    const t = theta1 + (dTheta * i) / steps;
    const px = rx * Math.cos(t);
    const py = ry * Math.sin(t);
    out.push({
      x: cosPhi * px - sinPhi * py + cx,
      y: sinPhi * px + cosPhi * py + cy,
    });
  }
}

function parsePathData(d: string, tol: number): Polyline[] {
  const tokens = tokenizePath(d);
  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastCtrl: Point2D | null = null;
  let lastCmd = '';

  const paths: Polyline[] = [];
  let current: Point2D[] = [];

  const flush = (closed: boolean) => {
    if (current.length >= 2) {
      paths.push({ points: current, closed, source: 'outline' });
    }
    current = [];
  };

  const hasNum = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);
  const nextNum = () => Number(tokens[i++]);

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i++];
    } else if (!cmd) {
      break;
    }

    const isRel = cmd === cmd.toLowerCase();
    const u = cmd.toUpperCase();

    if (u === 'M') {
      flush(false);
      const x = nextNum() + (isRel ? cx : 0);
      const y = nextNum() + (isRel ? cy : 0);
      cx = x; cy = y; sx = x; sy = y;
      current = [{ x, y }];
      lastCtrl = null;
      lastCmd = u;
      // Implicit subsequent pairs are treated as L/l
      cmd = isRel ? 'l' : 'L';
      while (hasNum()) {
        const lx = nextNum() + (isRel ? cx : 0);
        const ly = nextNum() + (isRel ? cy : 0);
        cx = lx; cy = ly;
        current.push({ x: cx, y: cy });
      }
    } else if (u === 'L') {
      while (hasNum()) {
        cx = nextNum() + (isRel ? cx : 0);
        cy = nextNum() + (isRel ? cy : 0);
        current.push({ x: cx, y: cy });
      }
      lastCtrl = null; lastCmd = u;
    } else if (u === 'H') {
      while (hasNum()) {
        cx = nextNum() + (isRel ? cx : 0);
        current.push({ x: cx, y: cy });
      }
      lastCtrl = null; lastCmd = u;
    } else if (u === 'V') {
      while (hasNum()) {
        cy = nextNum() + (isRel ? cy : 0);
        current.push({ x: cx, y: cy });
      }
      lastCtrl = null; lastCmd = u;
    } else if (u === 'C') {
      while (hasNum()) {
        const x1 = nextNum() + (isRel ? cx : 0);
        const y1 = nextNum() + (isRel ? cy : 0);
        const x2 = nextNum() + (isRel ? cx : 0);
        const y2 = nextNum() + (isRel ? cy : 0);
        const x = nextNum() + (isRel ? cx : 0);
        const y = nextNum() + (isRel ? cy : 0);
        sampleCubic({ x: cx, y: cy }, { x: x1, y: y1 }, { x: x2, y: y2 }, { x, y }, tol, current);
        lastCtrl = { x: x2, y: y2 };
        cx = x; cy = y; lastCmd = u;
      }
    } else if (u === 'S') {
      while (hasNum()) {
        const x1 = lastCtrl && (lastCmd === 'C' || lastCmd === 'S') ? 2 * cx - lastCtrl.x : cx;
        const y1 = lastCtrl && (lastCmd === 'C' || lastCmd === 'S') ? 2 * cy - lastCtrl.y : cy;
        const x2 = nextNum() + (isRel ? cx : 0);
        const y2 = nextNum() + (isRel ? cy : 0);
        const x = nextNum() + (isRel ? cx : 0);
        const y = nextNum() + (isRel ? cy : 0);
        sampleCubic({ x: cx, y: cy }, { x: x1, y: y1 }, { x: x2, y: y2 }, { x, y }, tol, current);
        lastCtrl = { x: x2, y: y2 };
        cx = x; cy = y; lastCmd = u;
      }
    } else if (u === 'Q') {
      while (hasNum()) {
        const x1 = nextNum() + (isRel ? cx : 0);
        const y1 = nextNum() + (isRel ? cy : 0);
        const x = nextNum() + (isRel ? cx : 0);
        const y = nextNum() + (isRel ? cy : 0);
        sampleQuad({ x: cx, y: cy }, { x: x1, y: y1 }, { x, y }, tol, current);
        lastCtrl = { x: x1, y: y1 };
        cx = x; cy = y; lastCmd = u;
      }
    } else if (u === 'T') {
      while (hasNum()) {
        const x1: number = lastCtrl && (lastCmd === 'Q' || lastCmd === 'T') ? 2 * cx - lastCtrl.x : cx;
        const y1: number = lastCtrl && (lastCmd === 'Q' || lastCmd === 'T') ? 2 * cy - lastCtrl.y : cy;
        const x = nextNum() + (isRel ? cx : 0);
        const y = nextNum() + (isRel ? cy : 0);
        sampleQuad({ x: cx, y: cy }, { x: x1, y: y1 }, { x, y }, tol, current);
        lastCtrl = { x: x1, y: y1 };
        cx = x; cy = y; lastCmd = u;
      }
    } else if (u === 'A') {
      while (hasNum()) {
        const rx = nextNum();
        const ry = nextNum();
        const rot = nextNum();
        const largeArc = nextNum() !== 0;
        const sweep = nextNum() !== 0;
        const x = nextNum() + (isRel ? cx : 0);
        const y = nextNum() + (isRel ? cy : 0);
        sampleArc(cx, cy, rx, ry, rot, largeArc, sweep, x, y, tol, current);
        cx = x; cy = y; lastCtrl = null; lastCmd = u;
      }
    } else if (u === 'Z') {
      if (current.length > 0) {
        if (Math.hypot(cx - sx, cy - sy) > 1e-4) {
          current.push({ x: sx, y: sy });
        }
        cx = sx; cy = sy;
        flush(true);
      }
      lastCtrl = null; lastCmd = u;
    } else {
      break;
    }
  }

  flush(false);
  return paths;
}

function parsePointsAttr(raw: string | null): Point2D[] {
  if (!raw) return [];
  const nums = raw
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  const pts: Point2D[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    pts.push({ x: nums[i], y: nums[i + 1] });
  }
  return pts;
}

function dedupePolyline(points: Point2D[], minDist: number): Point2D[] {
  if (points.length <= 2) return points;
  const out: Point2D[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = out[out.length - 1];
    if (Math.hypot(points[i].x - prev.x, points[i].y - prev.y) >= minDist || i === points.length - 1) {
      out.push(points[i]);
    }
  }
  return out;
}

function sampleEllipse(cx: number, cy: number, rx: number, ry: number, tol: number): Point2D[] {
  const r = Math.max(rx, ry, 0.1);
  const step = Math.max(0.05, 2 * Math.acos(Math.max(-1, 1 - Math.min(r, Math.max(0.05, tol)) / r)));
  const count = Math.max(12, Math.min(256, Math.ceil((Math.PI * 2) / step)));
  const pts: Point2D[] = [];
  for (let i = 0; i <= count; i++) {
    const a = (i / count) * Math.PI * 2;
    pts.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
  }
  return pts;
}

export function parseSvgToVectors(
  svgText: string,
  fileName: string,
  toleranceMm = 0.25,
  mergeDistMm = 0.08,
): ImportedVectorSource {
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  const parserErr = doc.querySelector('parsererror');
  if (parserErr) {
    throw new Error('Invalid SVG file');
  }

  const rootEl = doc.documentElement;
  let refSpan = 100;
  const vbAttr = rootEl.getAttribute('viewBox');
  if (vbAttr) {
    const parts = vbAttr.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && Number.isFinite(parts[2]) && Number.isFinite(parts[3])) {
      refSpan = Math.max(Math.abs(parts[2]), Math.abs(parts[3]), 10);
    }
  } else {
    const wAttr = parseFloat(rootEl.getAttribute('width') || '');
    const hAttr = parseFloat(rootEl.getAttribute('height') || '');
    if (Number.isFinite(wAttr) && Number.isFinite(hAttr)) {
      refSpan = Math.max(wAttr, hAttr, 10);
    }
  }
  // Interpret toleranceMm / mergeDistMm relative to a ~100 mm drawing regardless of SVG viewBox units
  const worldScale = Math.max(1, refSpan / 100);
  const effTol = toleranceMm * worldScale;
  const effMerge = mergeDistMm * worldScale;

  const collected: Polyline[] = [];

  const visit = (el: Element, parentMat: Mat2D) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'defs' || tag === 'clippath' || tag === 'mask' || tag === 'style' || tag === 'title') {
      return;
    }
    const localMat = parseTransformAttr(el.getAttribute('transform'));
    const mat = mulMat(parentMat, localMat);
    const matScale = Math.max(1e-4, Math.hypot(mat[0], mat[1]));
    const localTol = effTol / matScale;

    const num = (name: string, fallback = 0) => {
      const v = el.getAttribute(name);
      return v ? parseFloat(v) || fallback : fallback;
    };

    const pushPts = (pts: Point2D[], closed: boolean) => {
      if (pts.length < 2) return;
      const transformed = pts.map((p) => applyMat(mat, p));
      const deduped = dedupePolyline(transformed, effMerge);
      if (deduped.length >= 2) {
        collected.push({ points: deduped, closed, source: 'outline' });
      }
    };

    switch (tag) {
      case 'path': {
        const d = el.getAttribute('d');
        if (d) {
          for (const pl of parsePathData(d, localTol)) {
            pushPts(pl.points, pl.closed);
          }
        }
        break;
      }
      case 'line':
        pushPts(
          [
            { x: num('x1'), y: num('y1') },
            { x: num('x2'), y: num('y2') },
          ],
          false,
        );
        break;
      case 'rect': {
        const x = num('x');
        const y = num('y');
        const w = num('width');
        const h = num('height');
        if (w > 0 && h > 0) {
          let rx = Math.min(num('rx'), w * 0.5);
          let ry = Math.min(num('ry'), h * 0.5);
          if (rx > 0 && ry === 0) ry = rx;
          if (ry > 0 && rx === 0) rx = ry;
          if (rx > 0 && ry > 0) {
            const d = `M ${x + rx} ${y} H ${x + w - rx} A ${rx} ${ry} 0 0 1 ${x + w} ${y + ry} V ${y + h - ry} A ${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h} H ${x + rx} A ${rx} ${ry} 0 0 1 ${x} ${y + h - ry} V ${y + ry} A ${rx} ${ry} 0 0 1 ${x + rx} ${y} Z`;
            for (const pl of parsePathData(d, localTol)) {
              pushPts(pl.points, true);
            }
          } else {
            pushPts(
              [
                { x, y },
                { x: x + w, y },
                { x: x + w, y: y + h },
                { x, y: y + h },
                { x, y },
              ],
              true,
            );
          }
        }
        break;
      }
      case 'circle': {
        const r = num('r');
        if (r > 0) pushPts(sampleEllipse(num('cx'), num('cy'), r, r, localTol), true);
        break;
      }
      case 'ellipse': {
        const rx = num('rx');
        const ry = num('ry');
        if (rx > 0 && ry > 0) pushPts(sampleEllipse(num('cx'), num('cy'), rx, ry, localTol), true);
        break;
      }
      case 'polyline': {
        const pts = parsePointsAttr(el.getAttribute('points'));
        pushPts(pts, false);
        break;
      }
      case 'polygon': {
        const pts = parsePointsAttr(el.getAttribute('points'));
        if (pts.length >= 2) {
          const closedPts = [...pts, pts[0]];
          pushPts(closedPts, true);
        }
        break;
      }
      default:
        break;
    }

    for (const child of Array.from(el.children)) {
      visit(child, mat);
    }
  };

  visit(doc.documentElement, IDENTITY);

  if (collected.length === 0) {
    throw new Error('SVG contains no supported vector geometry');
  }

  // Flip SVG Y-down into right-handed XY centered around (0, 0)
  const rawBounds = computeBounds(collected);
  const normalized: Polyline[] = collected.map((pl) => ({
    ...pl,
    points: pl.points.map((p) => ({
      x: p.x - rawBounds.cx,
      y: -(p.y - rawBounds.cy),
    })),
  }));

  return {
    fileName,
    kind: 'svg',
    polylines: normalized,
    bounds: computeBounds(normalized),
  };
}
