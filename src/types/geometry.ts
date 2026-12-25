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
  kind: 'svg' | 'gcode' | 'image' | 'text';
  polylines: Polyline[];
  bounds: Bounds2D;
}

export interface ProbePoint extends Point2D {
  z?: number;
}

export type PaperPresetId = 'none' | 'a4' | 'a5' | 'a6' | 'sq100' | 'custom' | 'polygon';

export interface PaperOverlayConfig {
  preset: PaperPresetId;
  orientation: 'landscape' | 'portrait';
  widthMm: number;
  heightMm: number;
  centerX: number;
  centerY: number;
  angleDeg: number;
  customPoints: ProbePoint[];
  autoLevelZ: boolean;
}

export interface ImageTraceConfig {
  mode: 'centerline' | 'contours' | 'sketch' | 'hatch';
  threshold: number; // 0..255
  contrast: number; // 0.5..2.5
  invert: boolean;
  adaptive?: boolean; // local mean threshold for thin/light-gray line-art
  resolutionPx: number; // max dimension for sampling grid
  hatchSpacingMm: number;
  hatchAngleDeg: number;
}

export type TextFontStyle = 'mono' | 'italic' | 'bold' | 'custom';

export interface TextVectorConfig {
  content: string;
  style: TextFontStyle;
  letterHeightMm: number;
  letterSpacing: number; // multiplier around 0.25
  lineSpacing: number; // multiplier around 1.45
  align: 'left' | 'center' | 'right';
}

export interface SceneItem {
  id: string;
  source: ImportedVectorSource;
  transform: Transform2D;
  hatch: HatchConfig;
  skipDraw?: boolean; // Keep visible on canvas as dashed reference, exclude from robot toolpath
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
