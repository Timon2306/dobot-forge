import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  Eye,
  EyeOff,
  Maximize2,
  MousePointerClick,
  Pencil,
  RotateCcw,
  RotateCw,
  Scan,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { ZPlane } from '../lib/bedLeveling';
import type { Translator } from '../lib/i18n';
import type { Pose } from '../types/dobot';
import { transformPolylinesToWorld, type WorldSegmentWithOwner } from '../lib/toolpathGenerator';
import type {
  PaperOverlayConfig,
  Point2D,
  ProbePoint,
  RapidMove,
  SceneItem,
  Transform2D,
  WorkspaceConfig,
} from '../types/geometry';

interface CadCanvasProps {
  t: Translator;
  workspace: WorkspaceConfig;
  paper: PaperOverlayConfig;
  onPaperChange: (next: PaperOverlayConfig) => void;
  zPlane: ZPlane | null;
  showDimensions: boolean;
  items: SceneItem[];
  selectedId: string | null;
  onSelectItem: (id: string | null) => void;
  onToggleSkipDraw: (id: string) => void;
  onDuplicateItem: (id: string) => void;
  onDeleteItem: (id: string) => void;
  onAddFreehandDrawing: (strokes: Point2D[][]) => void;
  segments: WorldSegmentWithOwner[];
  rapids: RapidMove[];
  hasSource: boolean;
  locked: boolean;
  transform: Transform2D;
  onTransformChange: (next: Transform2D) => void;
  onFitToSheet: () => void;
  pose: Pose;
  laserActive: boolean;
  activeSegment: number | null;
  onFileDrop: (file: File) => void;
}

type DragMode =
  | { kind: 'none' }
  | { kind: 'pan'; startX: number; startY: number; origPanX: number; origPanY: number }
  | { kind: 'move'; startWorld: Point2D; origX: number; origY: number }
  | { kind: 'scale'; startDist: number; origW: number; origH: number }
  | { kind: 'rotate'; startAngle: number; origAngle: number };

interface ViewState {
  scale: number; // px per mm
  panX: number;
  panY: number;
}

export function CadCanvas(props: CadCanvasProps) {
  const {
    t,
    workspace,
    paper,
    onPaperChange,
    zPlane,
    showDimensions,
    items,
    selectedId,
    onSelectItem,
    onToggleSkipDraw,
    onDuplicateItem,
    onDeleteItem,
    onAddFreehandDrawing,
    segments,
    rapids,
    hasSource,
    locked,
    transform,
    onTransformChange,
    onFitToSheet,
    pose,
    laserActive,
    activeSegment,
    onFileDrop,
  } = props;

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 800, height: 600 });
  const [view, setView] = useState<ViewState>({ scale: 1.55, panX: 0, panY: 165 });
  const [cursorWorld, setCursorWorld] = useState<Point2D>({ x: 0, y: 0 });
  const [dragOver, setDragOver] = useState(false);
  const [sheetBarOpen, setSheetBarOpen] = useState(false);
  const [pickMode, setPickMode] = useState(false);
  const [drawMode, setDrawMode] = useState(false);
  const [draftStrokes, setDraftStrokes] = useState<Point2D[][]>([]);
  const activeStrokeRef = useRef<Point2D[] | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; itemId: string } | null>(null);
  const dragRef = useRef<DragMode>({ kind: 'none' });
  const rightDownPosRef = useRef<{ x: number; y: number; itemId: string | null } | null>(null);

  const fitView = useCallback(() => {
    const pad = 42;
    const availW = Math.max(200, size.width - pad * 2);
    const availH = Math.max(200, size.height - pad * 2);
    const scale = Math.min(availW / (workspace.outerRadiusMm * 2), availH / workspace.outerRadiusMm);
    setView({
      scale,
      panX: 0,
      panY: workspace.outerRadiusMm * scale * 0.45,
    });
  }, [size.width, size.height, workspace.outerRadiusMm]);

  const hitTestItem = useCallback(
    (w: Point2D): SceneItem | null => {
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i];
        const tr = it.transform;
        const rad = (-tr.angleDeg * Math.PI) / 180;
        const dx = w.x - tr.x;
        const dy = w.y - tr.y;
        const rx = -dy;
        const ry = dx;
        const lx = rx * Math.cos(rad) - ry * Math.sin(rad);
        const ly = rx * Math.sin(rad) + ry * Math.cos(rad);
        if (Math.abs(lx) <= tr.width * 0.55 && Math.abs(ly) <= tr.height * 0.55) {
          return it;
        }
      }
      return null;
    },
    [items],
  );

  useEffect(() => {
    const closeMenu = () => setCtxMenu(null);
    window.addEventListener('pointerdown', closeMenu);
    return () => window.removeEventListener('pointerdown', closeMenu);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        const h = Math.floor(entry.contentRect.height);
        if (w > 0 && h > 0) setSize({ width: w, height: h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const worldToScreen = useCallback(
    (wx: number, wy: number): Point2D => ({
      x: size.width * 0.5 + view.panX - wy * view.scale,
      y: size.height * 0.5 + view.panY - wx * view.scale,
    }),
    [size.width, size.height, view],
  );

  const screenToWorld = useCallback(
    (sx: number, sy: number): Point2D => ({
      x: (size.height * 0.5 + view.panY - sy) / view.scale,
      y: (size.width * 0.5 + view.panX - sx) / view.scale,
    }),
    [size.width, size.height, view],
  );

  const getBoxGeometry = useCallback(() => {
    const hw = transform.width * 0.5;
    const hh = transform.height * 0.5;
    const rad = (transform.angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const toW = (lx: number, ly: number): Point2D => {
      const rx = lx * cos - ly * sin;
      const ry = lx * sin + ly * cos;
      return { x: transform.x + ry, y: transform.y - rx };
    };
    const corners = [toW(-hw, -hh), toW(-hw, hh), toW(hw, hh), toW(hw, -hh)];
    const rotHandle = toW(0, hh + 18 / view.scale);
    const scaleHandle = toW(hw, -hh);
    return { corners, rotHandle, scaleHandle };
  }, [transform, view.scale]);

  const addProbePoint = (pt: ProbePoint) => {
    const entry: ProbePoint = {
      x: Number(pt.x.toFixed(1)),
      y: Number(pt.y.toFixed(1)),
      ...(typeof pt.z === 'number' ? { z: Number(pt.z.toFixed(2)) } : {}),
    };
    const nextPts = [...paper.customPoints, entry];
    onPaperChange({
      ...paper,
      preset: 'polygon',
      customPoints: nextPts,
    });
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(size.width * dpr));
    canvas.height = Math.max(1, Math.floor(size.height * dpr));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0d0e10';
    ctx.fillRect(0, 0, size.width, size.height);

    // Millimeter grid
    const targetPx = 40;
    const rawMm = targetPx / view.scale;
    const gridStep =
      rawMm <= 2 ? 1 : rawMm <= 6 ? 5 : rawMm <= 15 ? 10 : rawMm <= 35 ? 25 : 50;

    const tl = screenToWorld(0, 0);
    const br = screenToWorld(size.width, size.height);
    const minX = Math.floor(Math.min(tl.x, br.x) / gridStep) * gridStep;
    const maxX = Math.ceil(Math.max(tl.x, br.x) / gridStep) * gridStep;
    const minY = Math.floor(Math.min(tl.y, br.y) / gridStep) * gridStep;
    const maxY = Math.ceil(Math.max(tl.y, br.y) / gridStep) * gridStep;

    ctx.lineWidth = 1;
    ctx.strokeStyle = '#17191d';
    ctx.beginPath();
    for (let x = minX; x <= maxX; x += gridStep) {
      const p1 = worldToScreen(x, minY);
      const p2 = worldToScreen(x, maxY);
      ctx.moveTo(Math.round(p1.x) + 0.5, Math.round(p1.y) + 0.5);
      ctx.lineTo(Math.round(p2.x) + 0.5, Math.round(p2.y) + 0.5);
    }
    for (let y = minY; y <= maxY; y += gridStep) {
      const p1 = worldToScreen(minX, y);
      const p2 = worldToScreen(maxX, y);
      ctx.moveTo(Math.round(p1.x) + 0.5, Math.round(p1.y) + 0.5);
      ctx.lineTo(Math.round(p2.x) + 0.5, Math.round(p2.y) + 0.5);
    }
    ctx.stroke();

    // Dobot horseshoe workspace
    const origin = worldToScreen(0, 0);
    const halfRad = (workspace.halfAngleDeg * Math.PI) / 180;
    const startA = -Math.PI * 0.5 - halfRad;
    const endA = -Math.PI * 0.5 + halfRad;

    ctx.save();
    ctx.beginPath();
    ctx.arc(origin.x, origin.y, workspace.outerRadiusMm * view.scale, startA, endA, false);
    ctx.arc(origin.x, origin.y, workspace.innerRadiusMm * view.scale, endA, startA, true);
    ctx.closePath();
    ctx.fillStyle = '#14171c';
    ctx.fill();
    ctx.strokeStyle = '#2d333d';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.restore();

    const drawEdgeTag = (text: string, sx: number, sy: number, color = '#9ca3af') => {
      ctx.font = '10px ui-monospace, monospace';
      const tw = ctx.measureText(text).width + 6;
      ctx.fillStyle = 'rgba(20, 22, 25, 0.9)';
      ctx.fillRect(sx - tw * 0.5, sy - 7, tw, 14);
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, sx, sy + 0.5);
    };

    // Paper sheet / Custom probed polygon overlay
    if (paper.preset === 'polygon' && paper.customPoints.length > 0) {
      const pts = paper.customPoints;
      ctx.save();

      if (pts.length === 2) {
        // Two opposite corners -> show rectangle preview
        const a = pts[0];
        const b = pts[1];
        const poly = [a, { x: a.x, y: b.y }, b, { x: b.x, y: a.y }];
        const sPoly = poly.map((p) => worldToScreen(p.x, p.y));
        ctx.beginPath();
        ctx.moveTo(sPoly[0].x, sPoly[0].y);
        for (let i = 1; i < 4; i++) ctx.lineTo(sPoly[i].x, sPoly[i].y);
        ctx.closePath();
        ctx.fillStyle = 'rgba(229, 231, 235, 0.05)';
        ctx.fill();
        ctx.setLineDash([5, 3]);
        ctx.strokeStyle = '#9ca3af';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.setLineDash([]);

        const dw = Math.abs(b.y - a.y);
        const dh = Math.abs(b.x - a.x);
        drawEdgeTag(`${dw.toFixed(1)} mm`, (sPoly[0].x + sPoly[1].x) * 0.5, (sPoly[0].y + sPoly[1].y) * 0.5 - 10);
        drawEdgeTag(`${dh.toFixed(1)} mm`, (sPoly[1].x + sPoly[2].x) * 0.5 + 26, (sPoly[1].y + sPoly[2].y) * 0.5);
      } else if (pts.length >= 3) {
        const sPts = pts.map((p) => worldToScreen(p.x, p.y));
        ctx.beginPath();
        ctx.moveTo(sPts[0].x, sPts[0].y);
        for (let i = 1; i < sPts.length; i++) ctx.lineTo(sPts[i].x, sPts[i].y);
        ctx.closePath();
        ctx.fillStyle = 'rgba(229, 231, 235, 0.055)';
        ctx.fill();
        ctx.setLineDash([5, 3]);
        ctx.strokeStyle = '#9ca3af';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.setLineDash([]);

        for (let i = 0; i < pts.length; i++) {
          const a = pts[i];
          const b = pts[(i + 1) % pts.length];
          const len = Math.hypot(b.x - a.x, b.y - a.y);
          const sa = sPts[i];
          const sb = sPts[(i + 1) % pts.length];
          drawEdgeTag(`${len.toFixed(1)}`, (sa.x + sb.x) * 0.5, (sa.y + sb.y) * 0.5);
        }
      }

      // Draw vertex markers #1..#N (with probed Z if captured from arm)
      pts.forEach((p, idx) => {
        const sp = worldToScreen(p.x, p.y);
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = typeof p.z === 'number' ? '#16a34a' : '#f59e0b';
        ctx.fill();
        ctx.strokeStyle = '#0d0e10';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.font = 'bold 10px ui-monospace, monospace';
        ctx.fillStyle = '#e5e7eb';
        ctx.textAlign = 'left';
        const zTxt = typeof p.z === 'number' ? ` Z${p.z.toFixed(1)}` : '';
        ctx.fillText(`#${idx + 1}${zTxt}`, sp.x + 6, sp.y - 6);
      });

      ctx.restore();
    } else if (paper.preset !== 'none' && paper.preset !== 'polygon') {
      const hw = paper.widthMm * 0.5;
      const hh = paper.heightMm * 0.5;
      const rad = (paper.angleDeg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const toSheetW = (lx: number, ly: number): Point2D => {
        const rx = lx * cos - ly * sin;
        const ry = lx * sin + ly * cos;
        return { x: paper.centerX + ry, y: paper.centerY - rx };
      };
      const corners = [
        toSheetW(-hw, hh), // TL
        toSheetW(hw, hh), // TR
        toSheetW(hw, -hh), // BR
        toSheetW(-hw, -hh), // BL
      ].map((c) => worldToScreen(c.x, c.y));

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(corners[0].x, corners[0].y);
      for (let i = 1; i < 4; i++) ctx.lineTo(corners[i].x, corners[i].y);
      ctx.closePath();
      ctx.fillStyle = 'rgba(229, 231, 235, 0.045)';
      ctx.fill();
      ctx.setLineDash([5, 3]);
      ctx.strokeStyle = '#4b5563';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.setLineDash([]);

      const presetName = paper.preset === 'sq100' ? '100×100' : paper.preset.toUpperCase();
      const angLabel = paper.angleDeg !== 0 ? ` ${paper.angleDeg}°` : '';
      drawEdgeTag(
        `${presetName} · ${paper.widthMm}×${paper.heightMm} mm${angLabel}`,
        (corners[0].x + corners[1].x) * 0.5,
        (corners[0].y + corners[1].y) * 0.5 - 10,
      );
      ctx.restore();
    }

    // Workspace reference labels
    ctx.fillStyle = '#5c6370';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText(
      `R${workspace.innerRadiusMm}`,
      origin.x + 6,
      origin.y - workspace.innerRadiusMm * view.scale + 12,
    );
    ctx.fillText(
      `R${workspace.outerRadiusMm}`,
      origin.x + 6,
      origin.y - workspace.outerRadiusMm * view.scale + 12,
    );

    // Axes X+ (up), Y+ (left)
    ctx.strokeStyle = '#3b4250';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const xEnd = worldToScreen(workspace.outerRadiusMm + 18, 0);
    const yEnd = worldToScreen(0, workspace.outerRadiusMm + 18);
    ctx.moveTo(origin.x, origin.y);
    ctx.lineTo(xEnd.x, xEnd.y);
    ctx.moveTo(origin.x, origin.y);
    ctx.lineTo(yEnd.x, yEnd.y);
    ctx.stroke();

    ctx.fillStyle = '#8b929e';
    ctx.fillText('+X', xEnd.x + 5, xEnd.y + 4);
    ctx.fillText('+Y', yEnd.x - 16, yEnd.y - 6);

    ctx.beginPath();
    ctx.arc(origin.x, origin.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#363c46';
    ctx.fill();

    // Rapid moves
    if (rapids.length > 0) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      for (const r of rapids) {
        const a = worldToScreen(r.from.x, r.from.y);
        const b = worldToScreen(r.to.x, r.to.y);
        ctx.strokeStyle = r.outOfBounds ? '#dc2626' : '#3a414d';
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Draw skipped-for-drawing reference items as dashed slate blueprints
    for (const item of items) {
      if (!item.skipDraw) continue;
      const worldPolys = transformPolylinesToWorld(
        item.source.polylines,
        item.source.bounds,
        item.transform,
      );
      const isSel = selectedId !== null && item.id === selectedId;
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = isSel ? '#94a3b8' : '#4b5563';
      ctx.lineWidth = isSel ? 1.5 : 1.1;
      for (const pl of worldPolys) {
        if (pl.points.length < 2) continue;
        ctx.beginPath();
        const p0 = worldToScreen(pl.points[0].x, pl.points[0].y);
        ctx.moveTo(p0.x, p0.y);
        for (let i = 1; i < pl.points.length; i++) {
          const pi = worldToScreen(pl.points[i].x, pl.points[i].y);
          ctx.lineTo(pi.x, pi.y);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // Toolpath segments
    for (const seg of segments) {
      const done = activeSegment !== null && seg.index <= activeSegment;
      const isSel = selectedId !== null && seg.itemId === selectedId;
      for (let i = 0; i < seg.points.length - 1; i++) {
        const a = worldToScreen(seg.points[i].x, seg.points[i].y);
        const b = worldToScreen(seg.points[i + 1].x, seg.points[i + 1].y);
        const oob = seg.pointOob[i];
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        if (oob) {
          ctx.strokeStyle = '#dc2626';
          ctx.lineWidth = 1.8;
        } else if (done) {
          ctx.strokeStyle = '#16a34a';
          ctx.lineWidth = seg.source === 'hatch' ? 1.1 : 1.7;
        } else if (seg.source === 'hatch') {
          ctx.strokeStyle = isSel ? '#d98a0b' : '#8a5d0c';
          ctx.lineWidth = 1;
        } else {
          ctx.strokeStyle = isSel ? '#f59e0b' : '#b87a14';
          ctx.lineWidth = isSel ? 1.55 : 1.25;
        }
        ctx.stroke();
      }
    }

    // Bounding box & dimensions
    if (hasSource) {
      const { corners, rotHandle, scaleHandle } = getBoxGeometry();
      const sCorners = corners.map((c) => worldToScreen(c.x, c.y));
      const sRot = worldToScreen(rotHandle.x, rotHandle.y);
      const sScale = worldToScreen(scaleHandle.x, scaleHandle.y);
      const topMid = {
        x: (sCorners[1].x + sCorners[2].x) * 0.5,
        y: (sCorners[1].y + sCorners[2].y) * 0.5,
      };

      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = locked ? '#363c46' : '#6b7280';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sCorners[0].x, sCorners[0].y);
      for (let i = 1; i < 4; i++) ctx.lineTo(sCorners[i].x, sCorners[i].y);
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);

      if (showDimensions) {
        const bottomMid = {
          x: (sCorners[0].x + sCorners[3].x) * 0.5,
          y: (sCorners[0].y + sCorners[3].y) * 0.5,
        };
        const sideMid = {
          x: (sCorners[2].x + sCorners[3].x) * 0.5,
          y: (sCorners[2].y + sCorners[3].y) * 0.5,
        };
        const dimCol = locked ? '#8b929e' : '#f59e0b';
        drawEdgeTag(`${transform.width.toFixed(1)} mm`, bottomMid.x, bottomMid.y + 13, dimCol);
        drawEdgeTag(`${transform.height.toFixed(1)} mm`, sideMid.x + 30, sideMid.y, dimCol);
      }

      if (!locked) {
        ctx.beginPath();
        ctx.moveTo(topMid.x, topMid.y);
        ctx.lineTo(sRot.x, sRot.y);
        ctx.strokeStyle = '#6b7280';
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(sRot.x, sRot.y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = '#141619';
        ctx.fill();
        ctx.strokeStyle = '#f59e0b';
        ctx.stroke();

        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(sScale.x - 4, sScale.y - 4, 8, 8);
      }
      ctx.restore();
    }

    // Freehand draft strokes (before committing)
    if (draftStrokes.length > 0) {
      ctx.save();
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const stroke of draftStrokes) {
        if (stroke.length < 2) continue;
        ctx.beginPath();
        const p0 = worldToScreen(stroke[0].x, stroke[0].y);
        ctx.moveTo(p0.x, p0.y);
        for (let i = 1; i < stroke.length; i++) {
          const pi = worldToScreen(stroke[i].x, stroke[i].y);
          ctx.lineTo(pi.x, pi.y);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // Live robot toolhead reticle
    const head = worldToScreen(pose.x, pose.y);
    ctx.save();
    ctx.strokeStyle = laserActive ? '#dc2626' : '#e5e7eb';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(head.x, head.y, 7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(head.x - 11, head.y);
    ctx.lineTo(head.x + 11, head.y);
    ctx.moveTo(head.x, head.y - 11);
    ctx.lineTo(head.x, head.y + 11);
    ctx.stroke();
    if (laserActive) {
      ctx.beginPath();
      ctx.arc(head.x, head.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#f59e0b';
      ctx.fill();
    }
    ctx.restore();
  }, [
    size,
    view,
    workspace,
    paper,
    showDimensions,
    items,
    selectedId,
    segments,
    rapids,
    hasSource,
    locked,
    transform,
    pose,
    laserActive,
    activeSegment,
    draftStrokes,
    worldToScreen,
    screenToWorld,
    getBoxGeometry,
  ]);

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const before = screenToWorld(sx, sy);

    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextScale = Math.max(0.35, Math.min(20, view.scale * factor));
    const nextPanX = sx - size.width * 0.5 + before.y * nextScale;
    const nextPanY = sy - size.height * 0.5 + before.x * nextScale;
    setView({ scale: nextScale, panX: nextPanX, panY: nextPanY });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (e.button === 1 || e.button === 2) {
      e.currentTarget.setPointerCapture(e.pointerId);
      if (e.button === 2) {
        const hit = hitTestItem(screenToWorld(sx, sy));
        rightDownPosRef.current = { x: e.clientX, y: e.clientY, itemId: hit?.id ?? null };
      }
      dragRef.current = {
        kind: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origPanX: view.panX,
        origPanY: view.panY,
      };
      return;
    }

    if (e.button === 0 && drawMode && !locked) {
      const w = screenToWorld(sx, sy);
      e.currentTarget.setPointerCapture(e.pointerId);
      activeStrokeRef.current = [w];
      setDraftStrokes((prev) => [...prev, [w]]);
      return;
    }

    if (e.button === 0 && pickMode) {
      addProbePoint(screenToWorld(sx, sy));
      return;
    }

    if (e.button === 0 && !locked) {
      const w = screenToWorld(sx, sy);

      // 1. Check handles on currently selected item first
      if (hasSource && selectedId) {
        const { rotHandle, scaleHandle } = getBoxGeometry();
        const sRot = worldToScreen(rotHandle.x, rotHandle.y);
        const sScale = worldToScreen(scaleHandle.x, scaleHandle.y);

        if (Math.hypot(sx - sRot.x, sy - sRot.y) <= 9) {
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = {
            kind: 'rotate',
            startAngle: Math.atan2(w.x - transform.x, -(w.y - transform.y)),
            origAngle: transform.angleDeg,
          };
          return;
        }

        if (Math.hypot(sx - sScale.x, sy - sScale.y) <= 9) {
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = {
            kind: 'scale',
            startDist: Math.max(5, Math.hypot(w.x - transform.x, w.y - transform.y)),
            origW: transform.width,
            origH: transform.height,
          };
          return;
        }
      }

      // 2. Hit-test items (top-most first) to select & drag
      const hit = hitTestItem(w);
      if (hit) {
        onSelectItem(hit.id);
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = {
          kind: 'move',
          startWorld: w,
          origX: hit.transform.x,
          origY: hit.transform.y,
        };
        return;
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const w = screenToWorld(sx, sy);
    setCursorWorld(w);

    if (activeStrokeRef.current) {
      const cur = activeStrokeRef.current;
      const last = cur[cur.length - 1];
      if (Math.hypot(w.x - last.x, w.y - last.y) >= 0.6) {
        cur.push(w);
        setDraftStrokes((prev) => {
          const copy = prev.slice(0, -1);
          copy.push([...cur]);
          return copy;
        });
      }
      return;
    }

    const drag = dragRef.current;
    if (drag.kind === 'none') return;

    if (drag.kind === 'pan') {
      setView((prev) => ({
        ...prev,
        panX: drag.origPanX + (e.clientX - drag.startX),
        panY: drag.origPanY + (e.clientY - drag.startY),
      }));
    } else if (drag.kind === 'move') {
      onTransformChange({
        ...transform,
        x: Number((drag.origX + (w.x - drag.startWorld.x)).toFixed(2)),
        y: Number((drag.origY + (w.y - drag.startWorld.y)).toFixed(2)),
      });
    } else if (drag.kind === 'scale') {
      const dist = Math.max(2, Math.hypot(w.x - transform.x, w.y - transform.y));
      const ratio = Math.max(0.05, Math.min(20, dist / drag.startDist));
      onTransformChange({
        ...transform,
        width: Number((drag.origW * ratio).toFixed(2)),
        height: Number((drag.origH * ratio).toFixed(2)),
      });
    } else if (drag.kind === 'rotate') {
      const ang = Math.atan2(w.x - transform.x, -(w.y - transform.y));
      const deltaDeg = ((ang - drag.startAngle) * 180) / Math.PI;
      onTransformChange({
        ...transform,
        angleDeg: Number((drag.origAngle + deltaDeg).toFixed(1)),
      });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button === 2 && rightDownPosRef.current) {
      const rd = rightDownPosRef.current;
      rightDownPosRef.current = null;
      const moved = Math.hypot(e.clientX - rd.x, e.clientY - rd.y);
      if (moved < 5 && rd.itemId) {
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) {
          onSelectItem(rd.itemId);
          setCtxMenu({
            x: e.clientX - rect.left,
            y: e.clientY - rect.top,
            itemId: rd.itemId,
          });
        }
      }
    }
    if (activeStrokeRef.current) {
      activeStrokeRef.current = null;
      return;
    }
    dragRef.current = { kind: 'none' };
  };

  const rawBarMm = 70 / view.scale;
  const barMm =
    rawBarMm <= 5 ? 5 : rawBarMm <= 12 ? 10 : rawBarMm <= 25 ? 20 : rawBarMm <= 60 ? 50 : 100;
  const barPx = barMm * view.scale;

  return (
    <div
      ref={containerRef}
      className={`relative flex-1 min-h-0 min-w-0 bg-[#0d0e10] overflow-hidden ${
        dragOver ? 'ring-1 ring-inset ring-[#f59e0b]' : ''
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (locked) return;
        const f = e.dataTransfer.files?.[0];
        if (f) onFileDrop(f);
      }}
      onContextMenuCapture={(e) => {
        e.preventDefault();
      }}
    >
      <canvas
        ref={canvasRef}
        className={`w-full h-full block ${pickMode || drawMode ? 'cursor-cell' : 'cursor-crosshair'}`}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      />

      {/* Top-right compact Draw / Sheet / Teach-by-Points toolbar */}
      <div className="absolute top-2 right-2 flex flex-col items-end gap-1">
        <div className="flex items-center gap-1">
          {drawMode ? (
            <>
              <button
                type="button"
                disabled={draftStrokes.length === 0}
                onClick={() => setDraftStrokes((prev) => prev.slice(0, -1))}
                className="h-[24px] px-2 flex items-center gap-1 bg-[#141619] hover:bg-[#1c1f24] border border-[#262a31] rounded-[3px] text-[10px] text-[#e5e7eb] disabled:opacity-40"
              >
                <Undo2 className="w-3 h-3" strokeWidth={1.5} />
                {t.drawUndo}
              </button>
              <button
                type="button"
                onClick={() => {
                  const valid = draftStrokes.filter((s) => s.length >= 2);
                  if (valid.length > 0) onAddFreehandDrawing(valid);
                  setDraftStrokes([]);
                  setDrawMode(false);
                }}
                className="h-[24px] px-2.5 bg-[#f59e0b] hover:bg-[#d97706] text-[#0d0e10] font-semibold rounded-[3px] text-[10px]"
              >
                {t.drawDone}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraftStrokes([]);
                  setDrawMode(false);
                }}
                className="h-[24px] px-2 bg-[#141619] hover:bg-[#1c1f24] border border-[#262a31] rounded-[3px] text-[10px] text-[#8b929e]"
              >
                {t.drawCancel}
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={locked}
              onClick={() => {
                setPickMode(false);
                setSheetBarOpen(false);
                setDraftStrokes([]);
                setDrawMode(true);
              }}
              className="h-[24px] px-2 flex items-center gap-1 bg-[#141619] hover:bg-[#1c1f24] border border-[#262a31] rounded-[3px] text-[10px] text-[#e5e7eb] disabled:opacity-40"
            >
              <Pencil className="w-3 h-3 text-[#f59e0b]" strokeWidth={1.5} />
              {t.drawBtn}
            </button>
          )}
          {hasSource && paper.preset !== 'none' && !drawMode && (
            <button
              type="button"
              onClick={onFitToSheet}
              className="h-[24px] px-2 flex items-center gap-1 bg-[#141619] hover:bg-[#1c1f24] border border-[#262a31] rounded-[3px] text-[10px] text-[#e5e7eb]"
              title={t.fitToSheet}
            >
              <Scan className="w-3 h-3 text-[#f59e0b]" strokeWidth={1.5} />
              {t.fitToSheet}
            </button>
          )}
          <button
            type="button"
            onClick={() => setSheetBarOpen((v) => !v)}
            className={`h-[24px] px-2 flex items-center gap-1 border rounded-[3px] text-[10px] ${
              sheetBarOpen || pickMode
                ? 'bg-[#1c1f24] border-[#f59e0b] text-[#f59e0b]'
                : 'bg-[#141619] hover:bg-[#1c1f24] border-[#262a31] text-[#8b929e] hover:text-[#e5e7eb]'
            }`}
          >
            <Crosshair className="w-3 h-3" strokeWidth={1.5} />
            {t.sheetBtn}
          </button>
        </div>

        {sheetBarOpen && (
          <div className="bg-[#141619]/95 border border-[#363c46] rounded-[3px] p-2 flex flex-col gap-1.5 min-w-[264px] z-20">
            {/* Quick hide/show sheet toggle */}
            <button
              type="button"
              onClick={() =>
                onPaperChange({
                  ...paper,
                  preset: paper.preset === 'none' ? 'a5' : 'none',
                })
              }
              className="h-[23px] px-2 flex items-center justify-center gap-1.5 bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] rounded-[2px] text-[10px] text-[#e5e7eb]"
            >
              {paper.preset === 'none' ? (
                <>
                  <Eye className="w-3 h-3 text-[#f59e0b]" strokeWidth={1.5} />
                  {t.showSheet}
                </>
              ) : (
                <>
                  <EyeOff className="w-3 h-3 text-[#8b929e]" strokeWidth={1.5} />
                  {t.hideSheet}
                </>
              )}
            </button>

            {/* Quick rotate for preset sheets */}
            {paper.preset !== 'none' && paper.preset !== 'polygon' && (
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] text-[#8b929e]">{t.paperAngle}</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      onPaperChange({ ...paper, angleDeg: paper.angleDeg - 15 })
                    }
                    className="h-[22px] w-[24px] flex items-center justify-center bg-[#1c1f24] border border-[#262a31] rounded-[2px] text-[#e5e7eb]"
                  >
                    <RotateCcw className="w-3 h-3" strokeWidth={1.5} />
                  </button>
                  <input
                    type="number"
                    step="5"
                    value={paper.angleDeg}
                    onChange={(e) =>
                      onPaperChange({ ...paper, angleDeg: parseFloat(e.target.value) || 0 })
                    }
                    className="w-[46px] h-[22px] bg-[#0d0e10] border border-[#262a31] rounded-[2px] px-1 font-mono tabular-nums text-[10px] text-[#e5e7eb] text-center"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      onPaperChange({ ...paper, angleDeg: paper.angleDeg + 15 })
                    }
                    className="h-[22px] w-[24px] flex items-center justify-center bg-[#1c1f24] border border-[#262a31] rounded-[2px] text-[#e5e7eb]"
                  >
                    <RotateCw className="w-3 h-3" strokeWidth={1.5} />
                  </button>
                </div>
              </div>
            )}

            {/* Teach / Probe custom polygon points */}
            <div className="flex items-center gap-1 flex-wrap">
              <button
                type="button"
                onClick={() => addProbePoint({ x: pose.x, y: pose.y, z: pose.z })}
                className="h-[22px] px-1.5 flex items-center gap-1 bg-[#f59e0b]/15 hover:bg-[#f59e0b]/25 border border-[#f59e0b] rounded-[2px] text-[10px] text-[#f59e0b]"
              >
                <Crosshair className="w-3 h-3" strokeWidth={1.5} />
                {t.addPosePt}
              </button>
              <button
                type="button"
                onClick={() => setPickMode((v) => !v)}
                className={`h-[22px] px-1.5 flex items-center gap-1 border rounded-[2px] text-[10px] ${
                  pickMode
                    ? 'bg-[#f59e0b] text-[#0d0e10] border-[#f59e0b] font-semibold'
                    : 'bg-[#1c1f24] text-[#e5e7eb] border-[#262a31]'
                }`}
              >
                <MousePointerClick className="w-3 h-3" strokeWidth={1.5} />
                {t.pickMode}
              </button>
              <button
                type="button"
                disabled={paper.customPoints.length === 0}
                onClick={() =>
                  onPaperChange({
                    ...paper,
                    customPoints: paper.customPoints.slice(0, -1),
                  })
                }
                className="h-[22px] w-[22px] flex items-center justify-center bg-[#1c1f24] border border-[#262a31] rounded-[2px] text-[#8b929e] hover:text-[#e5e7eb] disabled:opacity-35"
                title={t.undoPt}
              >
                <Undo2 className="w-3 h-3" strokeWidth={1.5} />
              </button>
              <button
                type="button"
                disabled={paper.customPoints.length === 0}
                onClick={() => {
                  setPickMode(false);
                  onPaperChange({ ...paper, preset: 'a5', customPoints: [] });
                }}
                className="h-[22px] w-[22px] flex items-center justify-center bg-[#1c1f24] border border-[#262a31] rounded-[2px] text-[#8b929e] hover:text-[#dc2626] disabled:opacity-35"
                title={t.clearPts}
              >
                <Trash2 className="w-3 h-3" strokeWidth={1.5} />
              </button>
            </div>

            <div className="text-[9px] text-[#8b929e] leading-snug">
              {t.probeHint.replace('{n}', String(paper.customPoints.length))}
            </div>

            <div className="border-t border-[#262a31] pt-1.5 space-y-1">
              <label className="flex items-center gap-1.5 text-[10px] text-[#e5e7eb]">
                <input
                  type="checkbox"
                  checked={paper.autoLevelZ}
                  disabled={!zPlane}
                  onChange={(e) => onPaperChange({ ...paper, autoLevelZ: e.target.checked })}
                  className="accent-[#16a34a]"
                />
                <span className={!zPlane ? 'text-[#5c6370]' : ''}>{t.autoLevelZ}</span>
              </label>
              <div className="font-mono text-[9px] text-[#8b929e]">
                {zPlane
                  ? `${t.tiltLabel.replace('{v}', zPlane.tiltMm.toFixed(2))} (${zPlane.sampleCount} Z)`
                  : t.need3ArmPts}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Bottom overlays */}
      <div className="pointer-events-none absolute bottom-2 left-2 flex items-center gap-2.5 bg-[#141619]/90 border border-[#262a31] rounded-[3px] px-2 py-0.5 font-mono tabular-nums text-[11px] text-[#8b929e]">
        <span>X {cursorWorld.x.toFixed(1)}</span>
        <span>Y {cursorWorld.y.toFixed(1)} mm</span>
        <span className="border-l border-[#262a31] pl-2 flex items-center gap-1.5">
          <span
            className="inline-block h-[4px] border-x border-b border-[#9ca3af]"
            style={{ width: `${Math.max(16, Math.round(barPx))}px` }}
          />
          <span>{barMm}mm</span>
        </span>
      </div>

      <button
        type="button"
        onClick={fitView}
        className="absolute bottom-2 right-2 h-[24px] px-2 flex items-center gap-1 bg-[#141619] hover:bg-[#1c1f24] border border-[#262a31] rounded-[3px] text-[10px] text-[#8b929e] hover:text-[#e5e7eb]"
        title={t.fitView}
      >
        <Maximize2 className="w-3 h-3" strokeWidth={1.5} />
        {t.fitView}
      </button>

      {!hasSource && !sheetBarOpen && (
        <div className="pointer-events-none absolute top-2 left-2 bg-[#141619]/90 border border-[#262a31] rounded-[3px] px-2 py-1 text-[10px] text-[#8b929e]">
          {t.canvasHint}
        </div>
      )}

      {/* Right-click context menu for canvas objects */}
      {ctxMenu && (() => {
        const targetItem = items.find((i) => i.id === ctxMenu.itemId);
        if (!targetItem) return null;
        return (
          <div
            className="absolute z-40 min-w-[180px] bg-[#141619] border border-[#363c46] rounded-[3px] py-1 shadow-none"
            style={{ left: Math.min(ctxMenu.x, size.width - 190), top: Math.min(ctxMenu.y, size.height - 100) }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                onToggleSkipDraw(targetItem.id);
                setCtxMenu(null);
              }}
              className="w-full px-2.5 py-1.5 text-left text-[11px] text-[#e5e7eb] hover:bg-[#1c1f24] hover:text-[#f59e0b]"
            >
              {targetItem.skipDraw ? t.enableDrawBtn : t.skipDrawBtn}
            </button>
            <button
              type="button"
              disabled={locked}
              onClick={() => {
                onDuplicateItem(targetItem.id);
                setCtxMenu(null);
              }}
              className="w-full px-2.5 py-1.5 text-left text-[11px] text-[#e5e7eb] hover:bg-[#1c1f24] disabled:opacity-40"
            >
              {t.duplicateBtn}
            </button>
            <div className="my-1 border-t border-[#262a31]" />
            <button
              type="button"
              disabled={locked}
              onClick={() => {
                onDeleteItem(targetItem.id);
                setCtxMenu(null);
              }}
              className="w-full px-2.5 py-1.5 text-left text-[11px] text-[#f87171] hover:bg-[#1c1f24] disabled:opacity-40"
            >
              {t.deleteItemBtn}
            </button>
          </div>
        );
      })()}
    </div>
  );
}
