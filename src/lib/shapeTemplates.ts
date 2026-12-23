import type { ImportedVectorSource, Point2D, Polyline } from '../types/geometry';
import { computeBounds } from './workspace';

export interface ShapeTemplateDef {
  id: string;
  labelRu: string;
  labelEn: string;
  build: () => Polyline[];
}

function regularPolygon(sides: number, rx: number, ry = rx, startAngle = Math.PI * 0.5): Point2D[] {
  const pts: Point2D[] = [];
  for (let i = 0; i <= sides; i++) {
    const a = startAngle + (i / sides) * Math.PI * 2;
    pts.push({ x: Math.cos(a) * rx, y: Math.sin(a) * ry });
  }
  return pts;
}

function starPoints(points: number, rOuter: number, rInner: number): Point2D[] {
  const pts: Point2D[] = [];
  const total = points * 2;
  for (let i = 0; i <= total; i++) {
    const r = i % 2 === 0 ? rOuter : rInner;
    const a = Math.PI * 0.5 + (i / total) * Math.PI * 2;
    pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
  }
  return pts;
}

function roundedRect(w: number, h: number, r: number): Point2D[] {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const rad = Math.min(r, hw, hh);
  const corners: Array<[number, number, number]> = [
    [hw - rad, hh - rad, 0],
    [-hw + rad, hh - rad, Math.PI * 0.5],
    [-hw + rad, -hh + rad, Math.PI],
    [hw - rad, -hh + rad, Math.PI * 1.5],
  ];
  const pts: Point2D[] = [];
  for (const [cx, cy, a0] of corners) {
    for (let i = 0; i <= 6; i++) {
      const a = a0 + (i / 6) * (Math.PI * 0.5);
      pts.push({ x: cx + Math.cos(a) * rad, y: cy + Math.sin(a) * rad });
    }
  }
  pts.push({ ...pts[0] });
  return pts;
}

function gearPoints(teeth: number, rOuter: number, rRoot: number): Point2D[] {
  const pts: Point2D[] = [];
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.16;
    const a2 = a0 + step * 0.34;
    const a3 = a0 + step * 0.5;
    const a4 = a0 + step * 0.66;
    const a5 = a0 + step * 0.84;
    pts.push({ x: Math.cos(a0) * rRoot, y: Math.sin(a0) * rRoot });
    pts.push({ x: Math.cos(a1) * rRoot, y: Math.sin(a1) * rRoot });
    pts.push({ x: Math.cos(a2) * rOuter, y: Math.sin(a2) * rOuter });
    pts.push({ x: Math.cos(a3) * rOuter, y: Math.sin(a3) * rOuter });
    pts.push({ x: Math.cos(a4) * rRoot, y: Math.sin(a4) * rRoot });
    pts.push({ x: Math.cos(a5) * rRoot, y: Math.sin(a5) * rRoot });
  }
  pts.push({ ...pts[0] });
  return pts;
}

function heartPoints(): Point2D[] {
  const pts: Point2D[] = [];
  const n = 72;
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * Math.PI * 2;
    const x = 16 * Math.sin(t) ** 3;
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    pts.push({ x, y });
  }
  return pts;
}

const toPt = (p: Point2D | [number, number]): Point2D =>
  Array.isArray(p) ? { x: p[0], y: p[1] } : p;
const closed = (points: Array<Point2D | [number, number]>): Polyline => ({
  points: points.map(toPt),
  closed: true,
  source: 'outline',
});
const open = (points: Array<Point2D | [number, number]>): Polyline => ({
  points: points.map(toPt),
  closed: false,
  source: 'outline',
});

export const SHAPE_TEMPLATES: ShapeTemplateDef[] = [
  {
    id: 'square',
    labelRu: 'Квадрат',
    labelEn: 'Square',
    build: () => [closed([[-20, -20], [20, -20], [20, 20], [-20, 20], [-20, -20]])],
  },
  {
    id: 'rect',
    labelRu: 'Прямоуг.',
    labelEn: 'Rect',
    build: () => [closed([[-30, -18], [30, -18], [30, 18], [-30, 18], [-30, -18]])],
  },
  {
    id: 'rounded',
    labelRu: 'Скругл.',
    labelEn: 'Rounded',
    build: () => [closed(roundedRect(60, 36, 9))],
  },
  {
    id: 'circle',
    labelRu: 'Круг',
    labelEn: 'Circle',
    build: () => [closed(regularPolygon(64, 24, 24, 0))],
  },
  {
    id: 'ellipse',
    labelRu: 'Овал',
    labelEn: 'Ellipse',
    build: () => [closed(regularPolygon(64, 30, 18, 0))],
  },
  {
    id: 'ring',
    labelRu: 'Кольцо',
    labelEn: 'Ring',
    build: () => [
      closed(regularPolygon(64, 26, 26, 0)),
      closed(regularPolygon(56, 13, 13, 0)),
    ],
  },
  {
    id: 'triangle',
    labelRu: 'Треуг.',
    labelEn: 'Triangle',
    build: () => [closed(regularPolygon(3, 24))],
  },
  {
    id: 'diamond',
    labelRu: 'Ромб',
    labelEn: 'Diamond',
    build: () => [closed([[0, 26], [18, 0], [0, -26], [-18, 0], [0, 26]])],
  },
  {
    id: 'pentagon',
    labelRu: '5-угол',
    labelEn: 'Pentagon',
    build: () => [closed(regularPolygon(5, 24))],
  },
  {
    id: 'hexagon',
    labelRu: '6-угол',
    labelEn: 'Hexagon',
    build: () => [closed(regularPolygon(6, 24, 24, 0))],
  },
  {
    id: 'octagon',
    labelRu: '8-угол',
    labelEn: 'Octagon',
    build: () => [closed(regularPolygon(8, 24, 24, Math.PI / 8))],
  },
  {
    id: 'star5',
    labelRu: 'Звезда 5',
    labelEn: 'Star 5',
    build: () => [closed(starPoints(5, 26, 11))],
  },
  {
    id: 'star8',
    labelRu: 'Звезда 8',
    labelEn: 'Star 8',
    build: () => [closed(starPoints(8, 26, 14))],
  },
  {
    id: 'heart',
    labelRu: 'Сердце',
    labelEn: 'Heart',
    build: () => [closed(heartPoints())],
  },
  {
    id: 'gear',
    labelRu: 'Шестерня',
    labelEn: 'Gear',
    build: () => [closed(gearPoints(10, 26, 20)), closed(regularPolygon(40, 8, 8, 0))],
  },
  {
    id: 'arrow',
    labelRu: 'Стрелка',
    labelEn: 'Arrow',
    build: () => [
      closed([
        [-24, -7],
        [4, -7],
        [4, -17],
        [24, 0],
        [4, 17],
        [4, 7],
        [-24, 7],
        [-24, -7],
      ]),
    ],
  },
  {
    id: 'cross',
    labelRu: 'Крест',
    labelEn: 'Cross',
    build: () => [
      closed([
        [-7, 22], [7, 22], [7, 7], [22, 7], [22, -7], [7, -7],
        [7, -22], [-7, -22], [-7, -7], [-22, -7], [-22, 7], [-7, 7], [-7, 22],
      ]),
    ],
  },
  {
    id: 'shield',
    labelRu: 'Щит',
    labelEn: 'Shield',
    build: () => [
      closed([
        [0, 24],
        [18, 17],
        [16, -2],
        [10, -14],
        [0, -24],
        [-10, -14],
        [-16, -2],
        [-18, 17],
        [0, 24],
      ]),
    ],
  },
  {
    id: 'bolt',
    labelRu: 'Молния',
    labelEn: 'Bolt',
    build: () => [
      closed([
        [4, 24],
        [-12, 0],
        [-1, 0],
        [-6, -24],
        [13, 3],
        [2, 3],
        [4, 24],
      ]),
    ],
  },
  {
    id: 'grid',
    labelRu: 'Сетка 3×3',
    labelEn: 'Grid 3×3',
    build: () => {
      const s = 24;
      const lines: Polyline[] = [];
      for (let i = 0; i <= 3; i++) {
        const v = -s + (i * 2 * s) / 3;
        lines.push(open([[v, -s], [v, s]]));
        lines.push(open([[-s, v], [s, v]]));
      }
      return lines;
    },
  },
];

export function buildShapeTemplateSource(id: string, lang: 'ru' | 'en'): ImportedVectorSource | null {
  const def = SHAPE_TEMPLATES.find((s) => s.id === id);
  if (!def) return null;
  const raw = def.build();
  const rawBounds = computeBounds(raw);
  const normalized: Polyline[] = raw.map((pl) => ({
    ...pl,
    points: pl.points.map((p) => ({
      x: p.x - rawBounds.cx,
      y: p.y - rawBounds.cy,
    })),
  }));
  return {
    fileName: lang === 'ru' ? def.labelRu : def.labelEn,
    kind: 'svg',
    polylines: normalized,
    bounds: computeBounds(normalized),
  };
}
