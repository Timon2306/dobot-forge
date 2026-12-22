export interface Point2D {
  x: number;
  y: number;
}

export interface Polyline {
  points: Point2D[];
  closed: boolean;
  source: 'outline' | 'hatch';
}

export interface Bounds2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
}

export interface WorkspaceConfig {
  innerRadiusMm: number;
  outerRadiusMm: number;
  halfAngleDeg: number;
  zMinMm: number;
  zMaxMm: number;
}

export interface Transform2D {
  x: number; // Center X in robot world mm
  y: number; // Center Y in robot world mm
  width: number; // Target width in mm (unrotated)
  height: number; // Target height in mm (unrotated)
  angleDeg: number; // Rotation in degrees CCW
  lockAspect: boolean;
}

export interface HatchConfig {
  enabled: boolean;
  stepMm: number;
  angleDeg: number;
  keepOutline: boolean;
}

export interface ImportedVectorSource {
  fileName: string;
  kind: 'svg' | 'gcode';
  polylines: Polyline[];
  bounds: Bounds2D;
}

export interface WorldSegment {
  index: number;
  points: Point2D[];
  closed: boolean;
  source: 'outline' | 'hatch';
  outOfBounds: boolean;
  pointOob: boolean[]; // per-subsegment [i -> i+1] out-of-bounds
}

export interface RapidMove {
  from: Point2D;
  to: Point2D;
  outOfBounds: boolean;
}

export interface ToolpathStats {
  segmentCount: number;
  pointCount: number;
  cutLengthMm: number;
  rapidLengthMm: number;
  estimatedSeconds: number;
  oobSegmentCount: number;
}
