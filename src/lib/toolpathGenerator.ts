import type { JobCommand, LaserConfig, ToolType, ZCalibration } from '../types/dobot';
import type {
  Bounds2D,
  HatchConfig,
  Point2D,
  Polyline,
  RapidMove,
  SceneItem,
  ToolpathStats,
  Transform2D,
  WorkspaceConfig,
  WorldSegment,
} from '../types/geometry';
import { evalZPlane, type ZPlane } from './bedLeveling';
import { generateHatchFill } from './hatchFill';
import { optimizePolylines } from './pathOptimizer';
import { isSegmentInWorkspace } from './workspace';

export function transformPolylinesToWorld(
  polylines: Polyline[],
  sourceBounds: Bounds2D,
  transform: Transform2D,
): Polyline[] {
  const sx = transform.width / Math.max(0.001, sourceBounds.width);
  const sy = transform.height / Math.max(0.001, sourceBounds.height);
  const rad = (transform.angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  // Local shape coords: lx = left->right (width), ly = bottom->top (height).
  // Dobot world coords when viewed top-down: +X = UP (away from base), -Y = RIGHT.
  return polylines.map((pl) => ({
    ...pl,
    points: pl.points.map((p) => {
      const lx = (p.x - sourceBounds.cx) * sx;
      const ly = (p.y - sourceBounds.cy) * sy;
      const rx = lx * cos - ly * sin;
      const ry = lx * sin + ly * cos;
      return {
        x: transform.x + ry,
        y: transform.y - rx,
      };
    }),
  }));
}

export interface WorldSegmentWithOwner extends WorldSegment {
  itemId?: string;
}

export interface BuiltToolpath {
  segments: WorldSegmentWithOwner[];
  rapids: RapidMove[];
  stats: ToolpathStats;
  commands: JobCommand[];
}

export function buildSceneToolpath(opts: {
  items: SceneItem[];
  optimize: boolean;
  workspace: WorkspaceConfig;
  tool: ToolType;
  zCal: ZCalibration;
  zPlane?: ZPlane | null;
  laser: LaserConfig;
  cutSpeedMmS: number;
  accelMmS2?: number;
  startPos: Point2D;
}): BuiltToolpath {
  const combined: Array<Polyline & { itemId: string }> = [];

  for (const item of opts.items) {
    if (item.skipDraw) continue;
    const baseWorld = transformPolylinesToWorld(
      item.source.polylines,
      item.source.bounds,
      item.transform,
    );
    const hatchWorld = item.hatch.enabled ? generateHatchFill(baseWorld, item.hatch) : [];
    const outlines = item.hatch.enabled && !item.hatch.keepOutline ? [] : baseWorld;
    for (const pl of outlines) combined.push({ ...pl, itemId: item.id });
    for (const pl of hatchWorld) combined.push({ ...pl, itemId: item.id });
  }

  const ordered = opts.optimize
    ? (optimizePolylines(combined, opts.startPos) as Array<Polyline & { itemId: string }>)
    : combined;

  const segments: WorldSegmentWithOwner[] = [];
  const rapids: RapidMove[] = [];
  let cutLengthMm = 0;
  let rapidLengthMm = 0;
  let pointCount = 0;
  let oobSegmentCount = 0;
  let prevEnd: Point2D = opts.startPos;

  ordered.forEach((pl, idx) => {
    const pointOob: boolean[] = [];
    let segOob = false;
    for (let i = 0; i < pl.points.length - 1; i++) {
      const a = pl.points[i];
      const b = pl.points[i + 1];
      cutLengthMm += Math.hypot(b.x - a.x, b.y - a.y);
      const ok = isSegmentInWorkspace(a, b, opts.workspace);
      pointOob.push(!ok);
      if (!ok) segOob = true;
    }
    if (segOob) oobSegmentCount++;
    pointCount += pl.points.length;

    const startPt = pl.points[0];
    if (Math.hypot(startPt.x - prevEnd.x, startPt.y - prevEnd.y) > 0.1) {
      rapidLengthMm += Math.hypot(startPt.x - prevEnd.x, startPt.y - prevEnd.y);
      rapids.push({
        from: prevEnd,
        to: startPt,
        outOfBounds: !isSegmentInWorkspace(prevEnd, startPt, opts.workspace),
      });
    }
    prevEnd = pl.points[pl.points.length - 1];

    segments.push({
      index: idx,
      points: pl.points,
      closed: pl.closed,
      source: pl.source,
      outOfBounds: segOob,
      pointOob,
      itemId: pl.itemId,
    });
  });

  const cutSpeed = Math.max(10, opts.cutSpeedMmS);
  const rapidSpeed = Math.max(25, cutSpeed * 1.35);
  const effAccel = Math.max(40, opts.accelMmS2 ?? cutSpeed * 1.5);
  const penLift = Math.max(1, opts.zCal.penLiftZ);

  const moveTime = (dist: number, vMax: number, a: number): number => {
    if (dist <= 0.001) return 0;
    const rampDist = (vMax * vMax) / a;
    if (dist < rampDist) return 2 * Math.sqrt(dist / a);
    return dist / vMax + vMax / a;
  };

  let estimatedSeconds = 0;
  let estPos: Point2D = opts.startPos;
  for (const seg of segments) {
    const startPt = seg.points[0];
    const rapidDist = Math.hypot(startPt.x - estPos.x, startPt.y - estPos.y);
    if (rapidDist > 0.1) {
      estimatedSeconds += moveTime(rapidDist, rapidSpeed, effAccel) + 0.08;
    }
    if (opts.tool === 'pen') {
      estimatedSeconds += 2 * moveTime(penLift, Math.min(45, rapidSpeed), effAccel) + 0.38;
    } else {
      estimatedSeconds += 0.12;
    }
    for (let i = 0; i < seg.points.length - 1; i++) {
      const a = seg.points[i];
      const b = seg.points[i + 1];
      estimatedSeconds += moveTime(Math.hypot(b.x - a.x, b.y - a.y), cutSpeed, effAccel) + 0.055;
    }
    estPos = seg.points[seg.points.length - 1];
  }

  const commands: JobCommand[] = [];
  const zAt = (x: number, y: number) =>
    opts.zPlane ? Number(evalZPlane(opts.zPlane, x, y).toFixed(3)) : opts.zCal.workZ;
  const travelZ = (x: number, y: number) =>
    opts.tool === 'laser' && opts.laser.safeTravelZEnabled ? opts.laser.safeTravelZ : zAt(x, y);

  const pushLaserOff = () => {
    if (opts.laser.mode === 'pwm') {
      commands.push({
        kind: 'laserPwm',
        pin: opts.laser.pwmPin,
        frequency: opts.laser.pwmFrequency,
        dutyCycle: 0,
      });
    } else {
      commands.push({ kind: 'laserDigital', enableCtrl: true, on: false });
    }
  };
  const pushLaserOn = () => {
    if (opts.laser.mode === 'pwm') {
      commands.push({
        kind: 'laserPwm',
        pin: opts.laser.pwmPin,
        frequency: opts.laser.pwmFrequency,
        dutyCycle: opts.laser.pwmDutyPercent,
      });
    } else {
      commands.push({ kind: 'laserDigital', enableCtrl: true, on: true });
    }
  };

  if (opts.tool === 'laser') {
    pushLaserOff();
    if (opts.laser.safeTravelZEnabled && segments.length > 0) {
      const first = segments[0].points[0];
      commands.push({
        kind: 'movePtp',
        mode: 'MovjXyz',
        x: first.x,
        y: first.y,
        z: travelZ(first.x, first.y),
        r: 0,
        isRapid: true,
        segmentIndex: 0,
      });
    }
  }

  for (const seg of segments) {
    const first = seg.points[0];
    if (opts.tool === 'pen') {
      const zStart = zAt(first.x, first.y);
      commands.push({ kind: 'movePtp', mode: 'MovlXyz', x: first.x, y: first.y, z: zStart + penLift, r: 0, isRapid: true, segmentIndex: seg.index });
      commands.push({ kind: 'movePtp', mode: 'MovlXyz', x: first.x, y: first.y, z: zStart, r: 0, isRapid: false, segmentIndex: seg.index });
      for (let i = 1; i < seg.points.length; i++) {
        const pt = seg.points[i];
        commands.push({ kind: 'movePtp', mode: 'MovlXyz', x: pt.x, y: pt.y, z: zAt(pt.x, pt.y), r: 0, isRapid: false, segmentIndex: seg.index });
      }
      const last = seg.points[seg.points.length - 1];
      commands.push({ kind: 'movePtp', mode: 'MovlXyz', x: last.x, y: last.y, z: zAt(last.x, last.y) + penLift, r: 0, isRapid: true, segmentIndex: seg.index });
    } else {
      pushLaserOff();
      commands.push({ kind: 'movePtp', mode: 'MovlXyz', x: first.x, y: first.y, z: zAt(first.x, first.y), r: 0, isRapid: true, segmentIndex: seg.index });
      pushLaserOn();
      for (let i = 1; i < seg.points.length; i++) {
        const pt = seg.points[i];
        commands.push({ kind: 'movePtp', mode: 'MovlXyz', x: pt.x, y: pt.y, z: zAt(pt.x, pt.y), r: 0, isRapid: false, segmentIndex: seg.index });
      }
      pushLaserOff();
    }
  }

  if (opts.tool === 'laser') {
    pushLaserOff();
    if (opts.laser.safeTravelZEnabled && segments.length > 0) {
      const lastSeg = segments[segments.length - 1];
      const lastPt = lastSeg.points[lastSeg.points.length - 1];
      commands.push({ kind: 'movePtp', mode: 'MovlXyz', x: lastPt.x, y: lastPt.y, z: travelZ(lastPt.x, lastPt.y), r: 0, isRapid: true, segmentIndex: lastSeg.index });
    }
  }

  return {
    segments,
    rapids,
    stats: {
      segmentCount: segments.length,
      pointCount,
      cutLengthMm,
      rapidLengthMm,
      estimatedSeconds,
      oobSegmentCount,
    },
    commands,
  };
}

export function buildToolpath(opts: {
  sourcePolylines: Polyline[];
  sourceBounds: Bounds2D;
  transform: Transform2D;
  hatch: HatchConfig;
  optimize: boolean;
  workspace: WorkspaceConfig;
  tool: ToolType;
  zCal: ZCalibration;
  zPlane?: ZPlane | null;
  laser: LaserConfig;
  cutSpeedMmS: number;
  accelMmS2?: number;
  startPos: Point2D;
}): BuiltToolpath {
  const baseWorld = transformPolylinesToWorld(
    opts.sourcePolylines,
    opts.sourceBounds,
    opts.transform,
  );
  const hatchWorld = opts.hatch.enabled ? generateHatchFill(baseWorld, opts.hatch) : [];
  const combined: Polyline[] = [
    ...(opts.hatch.enabled && !opts.hatch.keepOutline ? [] : baseWorld),
    ...hatchWorld,
  ];
  const ordered = opts.optimize ? optimizePolylines(combined, opts.startPos) : combined;

  const segments: WorldSegment[] = [];
  const rapids: RapidMove[] = [];
  let cutLengthMm = 0;
  let rapidLengthMm = 0;
  let pointCount = 0;
  let oobSegmentCount = 0;

  let prevEnd: Point2D = opts.startPos;

  ordered.forEach((pl, idx) => {
    const pointOob: boolean[] = [];
    let segOob = false;
    for (let i = 0; i < pl.points.length - 1; i++) {
      const a = pl.points[i];
      const b = pl.points[i + 1];
      cutLengthMm += Math.hypot(b.x - a.x, b.y - a.y);
      const ok = isSegmentInWorkspace(a, b, opts.workspace);
      pointOob.push(!ok);
      if (!ok) segOob = true;
    }
    if (segOob) oobSegmentCount++;
    pointCount += pl.points.length;

    const startPt = pl.points[0];
    if (Math.hypot(startPt.x - prevEnd.x, startPt.y - prevEnd.y) > 0.1) {
      rapidLengthMm += Math.hypot(startPt.x - prevEnd.x, startPt.y - prevEnd.y);
      rapids.push({
        from: prevEnd,
        to: startPt,
        outOfBounds: !isSegmentInWorkspace(prevEnd, startPt, opts.workspace),
      });
    }
    prevEnd = pl.points[pl.points.length - 1];

    segments.push({
      index: idx,
      points: pl.points,
      closed: pl.closed,
      source: pl.source,
      outOfBounds: segOob,
      pointOob,
    });
  });

  // Realistic Dobot Magician execution time estimator.
  // Models trapezoidal/triangular accel-decel per MOVL_XYZ segment plus firmware corner/command overhead.
  const cutSpeed = Math.max(10, opts.cutSpeedMmS);
  const rapidSpeed = Math.max(25, cutSpeed * 1.35);
  const effAccel = Math.max(40, opts.accelMmS2 ?? cutSpeed * 1.5);
  const penLift = Math.max(1, opts.zCal.penLiftZ);

  const moveTime = (dist: number, vMax: number, a: number): number => {
    if (dist <= 0.001) return 0;
    const rampDist = (vMax * vMax) / a;
    if (dist < rampDist) {
      // Triangular profile (never reaches cruise velocity on short segments)
      return 2 * Math.sqrt(dist / a);
    }
    return dist / vMax + vMax / a;
  };

  let estimatedSeconds = 0;
  let estPos: Point2D = opts.startPos;

  for (const seg of segments) {
    const startPt = seg.points[0];
    const rapidDist = Math.hypot(startPt.x - estPos.x, startPt.y - estPos.y);
    if (rapidDist > 0.1) {
      estimatedSeconds += moveTime(rapidDist, rapidSpeed, effAccel) + 0.08;
    }

    if (opts.tool === 'pen') {
      // Plunge + lift Z moves with stop/dwell overhead inside Dobot firmware
      estimatedSeconds += 2 * moveTime(penLift, Math.min(45, rapidSpeed), effAccel) + 0.38;
    } else {
      // Laser ON/OFF queued toggle overhead
      estimatedSeconds += 0.12;
    }

    for (let i = 0; i < seg.points.length - 1; i++) {
      const a = seg.points[i];
      const b = seg.points[i + 1];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      // Firmware stop-and-go / corner blending overhead per queued MOVL_XYZ point
      estimatedSeconds += moveTime(d, cutSpeed, effAccel) + 0.055;
    }
    estPos = seg.points[seg.points.length - 1];
  }

  // Generate Dobot queue commands
  const commands: JobCommand[] = [];
  const zAt = (x: number, y: number) =>
    opts.zPlane ? Number(evalZPlane(opts.zPlane, x, y).toFixed(3)) : opts.zCal.workZ;
  const travelZ = (x: number, y: number) =>
    opts.tool === 'laser' && opts.laser.safeTravelZEnabled
      ? opts.laser.safeTravelZ
      : zAt(x, y);

  const pushLaserOff = () => {
    if (opts.laser.mode === 'pwm') {
      commands.push({
        kind: 'laserPwm',
        pin: opts.laser.pwmPin,
        frequency: opts.laser.pwmFrequency,
        dutyCycle: 0,
      });
    } else {
      commands.push({ kind: 'laserDigital', enableCtrl: true, on: false });
    }
  };

  const pushLaserOn = () => {
    if (opts.laser.mode === 'pwm') {
      commands.push({
        kind: 'laserPwm',
        pin: opts.laser.pwmPin,
        frequency: opts.laser.pwmFrequency,
        dutyCycle: opts.laser.pwmDutyPercent,
      });
    } else {
      commands.push({ kind: 'laserDigital', enableCtrl: true, on: true });
    }
  };

  if (opts.tool === 'laser') {
    pushLaserOff();
    if (opts.laser.safeTravelZEnabled && segments.length > 0) {
      const first = segments[0].points[0];
      commands.push({
        kind: 'movePtp',
        mode: 'MovjXyz',
        x: first.x,
        y: first.y,
        z: travelZ(first.x, first.y),
        r: 0,
        isRapid: true,
        segmentIndex: 0,
      });
    }
  }

  for (const seg of segments) {
    const first = seg.points[0];
    if (opts.tool === 'pen') {
      const zStart = zAt(first.x, first.y);
      commands.push({
        kind: 'movePtp',
        mode: 'MovlXyz',
        x: first.x,
        y: first.y,
        z: zStart + penLift,
        r: 0,
        isRapid: true,
        segmentIndex: seg.index,
      });
      commands.push({
        kind: 'movePtp',
        mode: 'MovlXyz',
        x: first.x,
        y: first.y,
        z: zStart,
        r: 0,
        isRapid: false,
        segmentIndex: seg.index,
      });
      for (let i = 1; i < seg.points.length; i++) {
        const pt = seg.points[i];
        commands.push({
          kind: 'movePtp',
          mode: 'MovlXyz',
          x: pt.x,
          y: pt.y,
          z: zAt(pt.x, pt.y),
          r: 0,
          isRapid: false,
          segmentIndex: seg.index,
        });
      }
      const last = seg.points[seg.points.length - 1];
      commands.push({
        kind: 'movePtp',
        mode: 'MovlXyz',
        x: last.x,
        y: last.y,
        z: zAt(last.x, last.y) + penLift,
        r: 0,
        isRapid: true,
        segmentIndex: seg.index,
      });
    } else {
      // Laser (Vector) mode: strictly OFF during all rapid moves
      pushLaserOff();
      commands.push({
        kind: 'movePtp',
        mode: 'MovlXyz',
        x: first.x,
        y: first.y,
        z: zAt(first.x, first.y),
        r: 0,
        isRapid: true,
        segmentIndex: seg.index,
      });
      pushLaserOn();
      for (let i = 1; i < seg.points.length; i++) {
        const pt = seg.points[i];
        commands.push({
          kind: 'movePtp',
          mode: 'MovlXyz',
          x: pt.x,
          y: pt.y,
          z: zAt(pt.x, pt.y),
          r: 0,
          isRapid: false,
          segmentIndex: seg.index,
        });
      }
      pushLaserOff();
    }
  }

  if (opts.tool === 'laser') {
    pushLaserOff();
    if (opts.laser.safeTravelZEnabled && segments.length > 0) {
      const lastSeg = segments[segments.length - 1];
      const lastPt = lastSeg.points[lastSeg.points.length - 1];
      commands.push({
        kind: 'movePtp',
        mode: 'MovlXyz',
        x: lastPt.x,
        y: lastPt.y,
        z: travelZ(lastPt.x, lastPt.y),
        r: 0,
        isRapid: true,
        segmentIndex: lastSeg.index,
      });
    }
  }

  return {
    segments,
    rapids,
    stats: {
      segmentCount: segments.length,
      pointCount,
      cutLengthMm,
      rapidLengthMm,
      estimatedSeconds,
      oobSegmentCount,
    },
    commands,
  };
}
