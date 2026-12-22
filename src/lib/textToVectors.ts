import * as opentype from 'opentype.js';
import type { ImportedVectorSource, Point2D, Polyline, TextVectorConfig } from '../types/geometry';
import { PLOTTER_GLYPHS } from './textFont';
import { computeBounds } from './workspace';

export type LoadedFont = opentype.Font;

export function parseFontBytes(buf: ArrayBuffer): LoadedFont {
  return opentype.parse(buf);
}

export async function loadCustomFontFile(file: File): Promise<{ font: LoadedFont; bytes: Uint8Array }> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const font = opentype.parse(buf);
  return { font, bytes };
}

function generatePlotterText(cfg: TextVectorConfig): Polyline[] {
  const text = cfg.content.replace(/\r\n/g, '\n');
  if (!text.trim()) return [];

  const h = Math.max(2, cfg.letterHeightMm);
  const gap = h * Math.max(0.05, cfg.letterSpacing);
  const lineStep = h * Math.max(1.05, cfg.lineSpacing);
  const italicSlant = cfg.style === 'italic' ? 0.24 : 0;
  const boldPasses = cfg.style === 'bold' ? [0, h * 0.045] : [0];

  const lines = text.split('\n');
  const lineWidths = lines.map((line) => {
    let w = 0;
    for (let i = 0; i < line.length; i++) {
      const glyph = PLOTTER_GLYPHS[line[i]] ?? PLOTTER_GLYPHS[line[i].toUpperCase()] ?? PLOTTER_GLYPHS[' '];
      w += glyph.w * h;
      if (i < line.length - 1) w += gap;
    }
    return w;
  });
  const maxW = Math.max(...lineWidths, 0.001);

  const polylines: Polyline[] = [];

  lines.forEach((line, lineIdx) => {
    let cursorX = 0;
    if (cfg.align === 'center') cursorX = (maxW - lineWidths[lineIdx]) * 0.5;
    else if (cfg.align === 'right') cursorX = maxW - lineWidths[lineIdx];

    const baseY = -lineIdx * lineStep;

    for (const ch of line) {
      const glyph = PLOTTER_GLYPHS[ch] ?? PLOTTER_GLYPHS[ch.toUpperCase()] ?? PLOTTER_GLYPHS[' '];
      for (const offset of boldPasses) {
        for (const stroke of glyph.strokes) {
          if (stroke.length < 2) continue;
          const pts: Point2D[] = stroke.map(([gx, gy]) => ({
            x: cursorX + gx * h + gy * h * italicSlant + offset,
            y: baseY + gy * h,
          }));
          polylines.push({
            points: pts,
            closed: false,
            source: 'outline',
          });
        }
      }
      cursorX += glyph.w * h + gap;
    }
  });

  return polylines;
}

function sampleCubic(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  out: Point2D[],
  tol: number,
  depth = 0,
): void {
  const dx = p3.x - p0.x;
  const dy = p3.y - p0.y;
  const d1 = Math.abs((p1.x - p3.x) * dy - (p1.y - p3.y) * dx);
  const d2 = Math.abs((p2.x - p3.x) * dy - (p2.y - p3.y) * dx);
  const chordSq = dx * dx + dy * dy;
  if (depth >= 7 || (d1 + d2) * (d1 + d2) <= tol * tol * Math.max(1e-6, chordSq)) {
    out.push(p3);
    return;
  }
  const p01 = { x: (p0.x + p1.x) * 0.5, y: (p0.y + p1.y) * 0.5 };
  const p12 = { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };
  const p23 = { x: (p2.x + p3.x) * 0.5, y: (p2.y + p3.y) * 0.5 };
  const p012 = { x: (p01.x + p12.x) * 0.5, y: (p01.y + p12.y) * 0.5 };
  const p123 = { x: (p12.x + p23.x) * 0.5, y: (p12.y + p23.y) * 0.5 };
  const p0123 = { x: (p012.x + p123.x) * 0.5, y: (p012.y + p123.y) * 0.5 };
  sampleCubic(p0, p01, p012, p0123, out, tol, depth + 1);
  sampleCubic(p0123, p123, p23, p3, out, tol, depth + 1);
}

function generateCustomFontText(
  cfg: TextVectorConfig,
  font: LoadedFont,
  tolMm: number,
): Polyline[] {
  const text = cfg.content.replace(/\r\n/g, '\n');
  if (!text.trim()) return [];

  const fontSize = Math.max(2, cfg.letterHeightMm) * 1.35;
  const lineStep = cfg.letterHeightMm * Math.max(1.05, cfg.lineSpacing);
  const lines = text.split('\n');
  const widths = lines.map((line) => font.getAdvanceWidth(line, fontSize));
  const maxW = Math.max(...widths, 0.001);

  const polylines: Polyline[] = [];

  lines.forEach((line, lineIdx) => {
    let startX = 0;
    if (cfg.align === 'center') startX = (maxW - widths[lineIdx]) * 0.5;
    else if (cfg.align === 'right') startX = maxW - widths[lineIdx];
    const baseY = lineIdx * lineStep;

    const path = font.getPath(line, startX, baseY, fontSize, {
      letterSpacing: (cfg.letterSpacing - 0.22) * 0.12,
    });

    let current: Point2D[] = [];
    let sx = 0;
    let sy = 0;
    let cx = 0;
    let cy = 0;

    const flush = (closed: boolean) => {
      if (current.length >= 2) {
        // Flip Y from font screen coords into robot right-handed XY
        polylines.push({
          points: current.map((p) => ({ x: p.x, y: -p.y })),
          closed,
          source: 'outline',
        });
      }
      current = [];
    };

    for (const cmd of path.commands) {
      if (cmd.type === 'M') {
        flush(false);
        cx = cmd.x; cy = cmd.y; sx = cx; sy = cy;
        current = [{ x: cx, y: cy }];
      } else if (cmd.type === 'L') {
        cx = cmd.x; cy = cmd.y;
        current.push({ x: cx, y: cy });
      } else if (cmd.type === 'Q') {
        const c1 = { x: cx + (2 / 3) * (cmd.x1 - cx), y: cy + (2 / 3) * (cmd.y1 - cy) };
        const c2 = { x: cmd.x + (2 / 3) * (cmd.x1 - cmd.x), y: cmd.y + (2 / 3) * (cmd.y1 - cmd.y) };
        sampleCubic({ x: cx, y: cy }, c1, c2, { x: cmd.x, y: cmd.y }, current, tolMm);
        cx = cmd.x; cy = cmd.y;
      } else if (cmd.type === 'C') {
        sampleCubic(
          { x: cx, y: cy },
          { x: cmd.x1, y: cmd.y1 },
          { x: cmd.x2, y: cmd.y2 },
          { x: cmd.x, y: cmd.y },
          current,
          tolMm,
        );
        cx = cmd.x; cy = cmd.y;
      } else if (cmd.type === 'Z') {
        if (current.length > 0 && Math.hypot(cx - sx, cy - sy) > 1e-3) {
          current.push({ x: sx, y: sy });
        }
        flush(true);
      }
    }
    flush(false);
  });

  return polylines;
}

export function buildTextVectorSource(
  cfg: TextVectorConfig,
  customFont: LoadedFont | null,
  tolMm = 0.25,
): ImportedVectorSource | null {
  const raw =
    cfg.style === 'custom' && customFont
      ? generateCustomFontText(cfg, customFont, tolMm)
      : generatePlotterText(cfg);

  if (raw.length === 0) return null;

  const rawBounds = computeBounds(raw);
  const centered: Polyline[] = raw.map((pl) => ({
    ...pl,
    points: pl.points.map((p) => ({
      x: p.x - rawBounds.cx,
      y: p.y - rawBounds.cy,
    })),
  }));

  const label = cfg.content.trim().split('\n')[0].slice(0, 18) || 'text';
  return {
    fileName: `text: ${label}`,
    kind: 'text',
    polylines: centered,
    bounds: computeBounds(centered),
  };
}
