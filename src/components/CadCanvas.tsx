import { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize2 } from 'lucide-react';
import type { Translator } from '../lib/i18n';
import type { Pose } from '../types/dobot';
import type {
  PaperOverlayConfig,
  Point2D,
  RapidMove,
  Transform2D,
  WorkspaceConfig,
  WorldSegment,
} from '../types/geometry';

interface CadCanvasProps {
  t: Translator;
  workspace: WorkspaceConfig;
  paper: PaperOverlayConfig;
  showDimensions: boolean;
  segments: WorldSegment[];
  rapids: RapidMove[];
  hasSource: boolean;
  transform: Transform2D;
  onTransformChange: (next: Transform2D) => void;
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
    showDimensions,
    segments,
    rapids,
    hasSource,
    transform,
    onTransformChange,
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
  const dragRef = useRef<DragMode>({ kind: 'none' });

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

  // World (+X up, +Y left) <-> Screen (px)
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
    // lx = left->right (maps to -Y), ly = bottom->top (maps to +X)
    const toW = (lx: number, ly: number): Point2D => {
      const rx = lx * cos - ly * sin;
      const ry = lx * sin + ly * cos;
      return {
        x: transform.x + ry,
        y: transform.y - rx,
      };
    };
    // bottom-left, top-left, top-right, bottom-right in screen orientation
    const corners = [toW(-hw, -hh), toW(-hw, hh), toW(hw, hh), toW(hw, -hh)];
    const rotHandle = toW(0, hh + 18 / view.scale);
    const scaleHandle = toW(hw, -hh);
    return { corners, rotHandle, scaleHandle };
  }, [transform, view.scale]);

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

    // Dobot horseshoe workspace envelope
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

    // Physical paper sheet overlay (widthMm = left->right along Y, heightMm = bottom->top along X)
    if (paper.preset !== 'none') {
      const pTL = worldToScreen(
        paper.centerX + paper.heightMm * 0.5,
        paper.centerY + paper.widthMm * 0.5,
      );
      const pBR = worldToScreen(
        paper.centerX - paper.heightMm * 0.5,
        paper.centerY - paper.widthMm * 0.5,
      );
      const pw = pBR.x - pTL.x;
      const ph = pBR.y - pTL.y;

      ctx.save();
      ctx.fillStyle = 'rgba(229, 231, 235, 0.045)';
      ctx.fillRect(pTL.x, pTL.y, pw, ph);
      ctx.setLineDash([5, 3]);
      ctx.strokeStyle = '#4b5563';
      ctx.lineWidth = 1;
      ctx.strokeRect(pTL.x, pTL.y, pw, ph);
      ctx.setLineDash([]);

      // Corner ticks
      const tick = 6;
      ctx.strokeStyle = '#9ca3af';
      ctx.beginPath();
      ctx.moveTo(pTL.x, pTL.y + tick); ctx.lineTo(pTL.x, pTL.y); ctx.lineTo(pTL.x + tick, pTL.y);
      ctx.moveTo(pBR.x - tick, pTL.y); ctx.lineTo(pBR.x, pTL.y); ctx.lineTo(pBR.x, pTL.y + tick);
      ctx.moveTo(pTL.x, pBR.y - tick); ctx.lineTo(pTL.x, pBR.y); ctx.lineTo(pTL.x + tick, pBR.y);
      ctx.moveTo(pBR.x - tick, pBR.y); ctx.lineTo(pBR.x, pBR.y); ctx.lineTo(pBR.x, pBR.y - tick);
      ctx.stroke();

      const presetName = paper.preset === 'sq100' ? '100×100' : paper.preset.toUpperCase();
      ctx.fillStyle = '#9ca3af';
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillText(
        `${presetName} · ${paper.widthMm}×${paper.heightMm} mm`,
        pTL.x + 5,
        pTL.y - 5,
      );
      ctx.restore();
    }

    // Workspace reference labels
    ctx.fillStyle = '#5c6370';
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

    // Base pivot dot
    ctx.beginPath();
    ctx.arc(origin.x, origin.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#363c46';
    ctx.fill();

    // Rapid travel moves (dashed)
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

    // Toolpath segments
    for (const seg of segments) {
      const done = activeSegment !== null && seg.index <= activeSegment;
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
          ctx.strokeStyle = '#b47408';
          ctx.lineWidth = 1;
        } else {
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 1.5;
        }
        ctx.stroke();
      }
    }

    // Transform bounding box, handles & live mm dimension callouts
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
      ctx.strokeStyle = '#6b7280';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sCorners[0].x, sCorners[0].y);
      for (let i = 1; i < 4; i++) ctx.lineTo(sCorners[i].x, sCorners[i].y);
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);

      // Dimension callouts (W × H mm)
      if (showDimensions) {
        const wText = `${transform.width.toFixed(1)} mm`;
        const hText = `${transform.height.toFixed(1)} mm`;
        ctx.font = '10px ui-monospace, monospace';
        const bottomMid = {
          x: (sCorners[0].x + sCorners[3].x) * 0.5,
          y: (sCorners[0].y + sCorners[3].y) * 0.5,
        };
        const sideMid = {
          x: (sCorners[2].x + sCorners[3].x) * 0.5,
          y: (sCorners[2].y + sCorners[3].y) * 0.5,
        };

        const drawLabel = (text: string, x: number, y: number) => {
          const tw = ctx.measureText(text).width + 8;
          ctx.fillStyle = '#141619';
          ctx.fillRect(x - tw * 0.5, y - 7, tw, 14);
          ctx.strokeStyle = '#363c46';
          ctx.strokeRect(x - tw * 0.5, y - 7, tw, 14);
          ctx.fillStyle = '#f59e0b';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, x, y + 0.5);
        };

        drawLabel(wText, bottomMid.x, bottomMid.y + 13);
        drawLabel(hText, sideMid.x + 30, sideMid.y);
      }

      // Rotation stem & handle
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

      // Scale corner handle
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(sScale.x - 4, sScale.y - 4, 8, 8);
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
    segments,
    rapids,
    hasSource,
    transform,
    pose,
    laserActive,
    activeSegment,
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
      dragRef.current = {
        kind: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origPanX: view.panX,
        origPanY: view.panY,
      };
      return;
    }

    if (e.button === 0 && hasSource) {
      const w = screenToWorld(sx, sy);
      const { rotHandle, scaleHandle } = getBoxGeometry();
      const sRot = worldToScreen(rotHandle.x, rotHandle.y);
      const sScale = worldToScreen(scaleHandle.x, scaleHandle.y);

      if (Math.hypot(sx - sRot.x, sy - sRot.y) <= 9) {
        e.currentTarget.setPointerCapture(e.pointerId);
        // Angle in screen-right/up coordinates: (dx = -(w.y - y), dy = w.x - x)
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

      const halfMax = Math.max(transform.width, transform.height) * 0.55;
      if (Math.hypot(w.x - transform.x, w.y - transform.y) <= halfMax) {
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = {
          kind: 'move',
          startWorld: w,
          origX: transform.x,
          origY: transform.y,
        };
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const w = screenToWorld(sx, sy);
    setCursorWorld(w);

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

  const handlePointerUp = () => {
    dragRef.current = { kind: 'none' };
  };

  // Scale bar calculation (~70px wide nice round mm number)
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
        const f = e.dataTransfer.files?.[0];
        if (f) onFileDrop(f);
      }}
    >
      <canvas
        ref={canvasRef}
        className="w-full h-full block cursor-crosshair"
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onContextMenu={(e) => e.preventDefault()}
      />

      {/* Minimal overlay readouts + physical scale bar */}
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

      {!hasSource && (
        <div className="pointer-events-none absolute top-2 left-2 bg-[#141619]/90 border border-[#262a31] rounded-[3px] px-2 py-1 text-[10px] text-[#8b929e]">
          {t.canvasHint}
        </div>
      )}
    </div>
  );
}
