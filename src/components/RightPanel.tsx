import { useRef, useState } from 'react';
import {
  Copy,
  EyeOff,
  FileUp,
  FolderOpen,
  Grid2x2,
  Lock,
  Pause,
  PenTool,
  Play,
  Save,
  Shapes,
  Square,
  Target,
  Trash2,
  Type,
  Unlock,
} from 'lucide-react';
import { SHAPE_TEMPLATES } from '../lib/shapeTemplates';
import type { Language, Translator } from '../lib/i18n';
import type {
  JobProgressEvent,
  LaserConfig,
  QueueStatusEvent,
  ToolType,
  UserFontInfo,
} from '../types/dobot';
import type {
  HatchConfig,
  ImageTraceConfig,
  ImportedVectorSource,
  SceneItem,
  TextFontStyle,
  TextVectorConfig,
  ToolpathStats,
  Transform2D,
} from '../types/geometry';

export type SourceMode = 'file' | 'text' | 'shapes';

interface RightPanelProps {
  t: Translator;
  language: Language;
  connected: boolean;
  estopped: boolean;
  tool: ToolType;
  sourceMode: SourceMode;
  onSourceModeChange: (mode: SourceMode) => void;
  source: ImportedVectorSource | null;
  items: SceneItem[];
  selectedId: string | null;
  onSelectItem: (id: string) => void;
  onToggleSkipDraw: (id: string) => void;
  onDuplicateItem: (id: string) => void;
  onDeleteItem: (id: string) => void;
  onGridFill: (id: string, cols: number, rows: number, gapMm: number) => void;
  onSaveProject: () => void;
  onOpenProject: (file: File) => void;
  onCommitTextItem: () => void;
  onAddShapeTemplate: (shapeId: string) => void;
  onImportFile: (file: File) => void;
  onClearSource: () => void;
  toleranceMm: number;
  onToleranceChange: (v: number) => void;
  optimizePath: boolean;
  onOptimizeChange: (v: boolean) => void;
  imageConfig: ImageTraceConfig;
  onImageConfigChange: (next: ImageTraceConfig) => void;
  textConfig: TextVectorConfig;
  onTextConfigChange: (next: TextVectorConfig) => void;
  savedFonts: UserFontInfo[];
  activeFontFile: string | null;
  onSelectSavedFont: (fileName: string) => void;
  onDeleteSavedFont: (fileName: string) => void;
  onUploadFont: (file: File) => void;
  transform: Transform2D;
  onTransformChange: (next: Transform2D) => void;
  onCenterTransform: () => void;
  laserConfig: LaserConfig;
  onLaserConfigChange: (next: LaserConfig) => void;
  hatchConfig: HatchConfig;
  onHatchConfigChange: (next: HatchConfig) => void;
  stats: ToolpathStats;
  queueStatus: QueueStatusEvent;
  jobProgress: JobProgressEvent;
  elapsedSeconds: number | null;
  onStartJob: () => void;
  onPauseJob: () => void;
  onResumeJob: () => void;
  onStopJob: () => void;
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0s';
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}m ${rem}s` : `${rem}s`;
}

export function RightPanel(props: RightPanelProps) {
  const {
    t,
    language,
    connected,
    estopped,
    tool,
    sourceMode,
    onSourceModeChange,
    source,
    items,
    selectedId,
    onSelectItem,
    onToggleSkipDraw,
    onDuplicateItem,
    onDeleteItem,
    onGridFill,
    onSaveProject,
    onOpenProject,
    onCommitTextItem,
    onAddShapeTemplate,
    onImportFile,
    onClearSource,
    toleranceMm,
    onToleranceChange,
    optimizePath,
    onOptimizeChange,
    imageConfig,
    onImageConfigChange,
    textConfig,
    onTextConfigChange,
    savedFonts,
    activeFontFile,
    onSelectSavedFont,
    onDeleteSavedFont,
    onUploadFont,
    transform,
    onTransformChange,
    onCenterTransform,
    laserConfig,
    onLaserConfigChange,
    hatchConfig,
    onHatchConfigChange,
    stats,
    queueStatus,
    jobProgress,
    elapsedSeconds,
    onStartJob,
    onPauseJob,
    onResumeJob,
    onStopJob,
  } = props;

  const fileInputRef = useRef<HTMLInputElement>(null);
  const fontInputRef = useRef<HTMLInputElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const [gridOpen, setGridOpen] = useState(false);
  const [gridCols, setGridCols] = useState(2);
  const [gridRows, setGridRows] = useState(2);
  const [gridGap, setGridGap] = useState(6);

  const isRunning = queueStatus.jobState === 'running';
  const isPaused = queueStatus.jobState === 'paused';
  const isLocked = isRunning || isPaused;
  const hasOob = stats.oobSegmentCount > 0;

  // Dynamic ETA once enough commands have finished during a live run
  const dynamicEtaSeconds =
    elapsedSeconds !== null &&
    jobProgress.completedCommands >= 4 &&
    jobProgress.totalCommands > jobProgress.completedCommands
      ? (elapsedSeconds / jobProgress.completedCommands) *
        (jobProgress.totalCommands - jobProgress.completedCommands)
      : null;
  const canStart =
    connected &&
    !estopped &&
    !isRunning &&
    !isPaused &&
    source !== null &&
    stats.segmentCount > 0 &&
    !hasOob;

  const progressPct =
    jobProgress.totalCommands > 0
      ? Math.min(100, (jobProgress.completedCommands / jobProgress.totalCommands) * 100)
      : 0;

  const updateWidth = (w: number) => {
    const val = Math.max(1, w);
    if (transform.lockAspect && source) {
      const ratio = source.bounds.height / Math.max(0.001, source.bounds.width);
      onTransformChange({ ...transform, width: val, height: Number((val * ratio).toFixed(2)) });
    } else {
      onTransformChange({ ...transform, width: val });
    }
  };

  const updateHeight = (h: number) => {
    const val = Math.max(1, h);
    if (transform.lockAspect && source) {
      const ratio = source.bounds.width / Math.max(0.001, source.bounds.height);
      onTransformChange({ ...transform, height: val, width: Number((val * ratio).toFixed(2)) });
    } else {
      onTransformChange({ ...transform, height: val });
    }
  };

  return (
    <aside className="w-[310px] shrink-0 bg-[#141619] border-l border-[#262a31] flex flex-col overflow-y-auto select-none">
      {/* Lock editable controls while a job is running or paused */}
      <fieldset disabled={isLocked} className="contents disabled:opacity-60">
      {/* Source Mode Switcher: File | Text */}
      <section className="p-2.5 border-b border-[#262a31] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex-1 grid grid-cols-3 border border-[#262a31] rounded-[3px] overflow-hidden">
            <button
              type="button"
              onClick={() => onSourceModeChange('file')}
              className={`h-[26px] flex items-center justify-center gap-1 text-[10px] font-medium ${
                sourceMode === 'file'
                  ? 'bg-[#f59e0b]/20 text-[#f59e0b]'
                  : 'bg-[#1c1f24] text-[#8b929e] hover:text-[#e5e7eb]'
              }`}
            >
              <FileUp className="w-3 h-3" strokeWidth={1.5} />
              {t.sourceFileTab}
            </button>
            <button
              type="button"
              onClick={() => onSourceModeChange('text')}
              className={`h-[26px] flex items-center justify-center gap-1 text-[10px] font-medium border-l border-[#262a31] ${
                sourceMode === 'text'
                  ? 'bg-[#f59e0b]/20 text-[#f59e0b]'
                  : 'bg-[#1c1f24] text-[#8b929e] hover:text-[#e5e7eb]'
              }`}
            >
              <Type className="w-3 h-3" strokeWidth={1.5} />
              {t.sourceTextTab}
            </button>
            <button
              type="button"
              onClick={() => onSourceModeChange('shapes')}
              className={`h-[26px] flex items-center justify-center gap-1 text-[10px] font-medium border-l border-[#262a31] ${
                sourceMode === 'shapes'
                  ? 'bg-[#f59e0b]/20 text-[#f59e0b]'
                  : 'bg-[#1c1f24] text-[#8b929e] hover:text-[#e5e7eb]'
              }`}
            >
              <Shapes className="w-3 h-3" strokeWidth={1.5} />
              {t.sourceShapesTab}
            </button>
          </div>
          {source && (
            <button
              type="button"
              onClick={onClearSource}
              className="p-1 text-[#8b929e] hover:text-[#dc2626]"
              title={t.clearFile}
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          )}
        </div>

        {sourceMode === 'shapes' ? (
          <div className="grid grid-cols-4 gap-1 max-h-[190px] overflow-y-auto pr-0.5">
            {SHAPE_TEMPLATES.map((shape) => {
              const pts = shape.build();
              const all = pts.flatMap((pl) => pl.points);
              let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
              for (const p of all) {
                if (p.x < minX) minX = p.x;
                if (p.x > maxX) maxX = p.x;
                if (p.y < minY) minY = p.y;
                if (p.y > maxY) maxY = p.y;
              }
              const pad = Math.max(maxX - minX, maxY - minY) * 0.14 || 4;
              const vb = `${minX - pad} ${-(maxY + pad)} ${maxX - minX + pad * 2} ${maxY - minY + pad * 2}`;
              return (
                <button
                  key={shape.id}
                  type="button"
                  onClick={() => onAddShapeTemplate(shape.id)}
                  className="bg-[#0d0e10] hover:bg-[#1c1f24] border border-[#262a31] hover:border-[#f59e0b] rounded-[3px] p-1 flex flex-col items-center gap-0.5"
                  title={language === 'ru' ? shape.labelRu : shape.labelEn}
                >
                  <svg viewBox={vb} className="w-7 h-7 stroke-[#f59e0b] fill-none" strokeWidth="2.5">
                    {pts.map((pl, idx) => (
                      <polyline
                        key={idx}
                        points={pl.points.map((p) => `${p.x},${-p.y}`).join(' ')}
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}
                  </svg>
                  <span className="text-[9px] text-[#8b929e] leading-none truncate w-full text-center">
                    {language === 'ru' ? shape.labelRu : shape.labelEn}
                  </span>
                </button>
              );
            })}
          </div>
        ) : sourceMode === 'file' ? (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept=".svg,.gcode,.nc,.gc,.ngc,.png,.jpg,.jpeg,.bmp,.webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onImportFile(f);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full h-[28px] flex items-center justify-center gap-1.5 bg-[#1c1f24] hover:bg-[#252930] border border-[#363c46] rounded-[3px] text-[11px] font-medium text-[#e5e7eb]"
            >
              <FileUp className="w-3.5 h-3.5" strokeWidth={1.5} />
              {t.importBtn}
            </button>

            {source && source.kind !== 'text' && (
              <div className="bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-2 py-1 flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-[#e5e7eb] truncate">
                  {source.fileName}
                </span>
                <span className="font-mono text-[10px] text-[#f59e0b] uppercase shrink-0">
                  {source.kind}
                </span>
              </div>
            )}

            {/* Raster image tracing options (PNG / JPG / BMP / WebP) */}
            {source?.kind === 'image' && (
              <div className="space-y-1.5 border-t border-[#262a31] pt-2">
                <div className="grid grid-cols-2 border border-[#262a31] rounded-[3px] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => onImageConfigChange({ ...imageConfig, mode: 'centerline' })}
                    className={`h-[24px] text-[10px] font-medium ${
                      imageConfig.mode === 'centerline'
                        ? 'bg-[#f59e0b]/20 text-[#f59e0b]'
                        : 'bg-[#1c1f24] text-[#8b929e]'
                    }`}
                  >
                    {t.imgCenterline}
                  </button>
                  <button
                    type="button"
                    onClick={() => onImageConfigChange({ ...imageConfig, mode: 'contours' })}
                    className={`h-[24px] text-[10px] font-medium border-l border-[#262a31] ${
                      imageConfig.mode === 'contours'
                        ? 'bg-[#f59e0b]/20 text-[#f59e0b]'
                        : 'bg-[#1c1f24] text-[#8b929e]'
                    }`}
                  >
                    {t.imgContours}
                  </button>
                  <button
                    type="button"
                    onClick={() => onImageConfigChange({ ...imageConfig, mode: 'sketch' })}
                    className={`h-[24px] text-[10px] font-medium border-t border-[#262a31] ${
                      imageConfig.mode === 'sketch'
                        ? 'bg-[#f59e0b]/20 text-[#f59e0b]'
                        : 'bg-[#1c1f24] text-[#8b929e]'
                    }`}
                  >
                    {t.imgSketch}
                  </button>
                  <button
                    type="button"
                    onClick={() => onImageConfigChange({ ...imageConfig, mode: 'hatch' })}
                    className={`h-[24px] text-[10px] font-medium border-t border-l border-[#262a31] ${
                      imageConfig.mode === 'hatch'
                        ? 'bg-[#f59e0b]/20 text-[#f59e0b]'
                        : 'bg-[#1c1f24] text-[#8b929e]'
                    }`}
                  >
                    {t.imgHatch}
                  </button>
                </div>

                <label className="block">
                  <div className="flex justify-between text-[10px]">
                    <span className="text-[#8b929e]">{t.imgThreshold}</span>
                    <span className="font-mono tabular-nums text-[#e5e7eb]">
                      {imageConfig.threshold}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="20"
                    max="250"
                    value={imageConfig.threshold}
                    onChange={(e) =>
                      onImageConfigChange({ ...imageConfig, threshold: Number(e.target.value) })
                    }
                    className="w-full"
                  />
                </label>

                <label className="block">
                  <div className="flex justify-between text-[10px]">
                    <span className="text-[#8b929e]">{t.imgContrast}</span>
                    <span className="font-mono tabular-nums text-[#e5e7eb]">
                      {imageConfig.contrast.toFixed(1)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.5"
                    max="2.5"
                    step="0.1"
                    value={imageConfig.contrast}
                    onChange={(e) =>
                      onImageConfigChange({ ...imageConfig, contrast: Number(e.target.value) })
                    }
                    className="w-full"
                  />
                </label>

                <div className="grid grid-cols-2 gap-1.5">
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-[#8b929e]">{t.imgDetail} (px)</span>
                    <input
                      type="number"
                      min="64"
                      max="1000"
                      step="50"
                      value={imageConfig.resolutionPx}
                      onChange={(e) =>
                        onImageConfigChange({
                          ...imageConfig,
                          resolutionPx: Math.max(64, Math.min(1000, Number(e.target.value) || 700)),
                        })
                      }
                      className="h-[22px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                    />
                  </label>
                  <div className="flex flex-col justify-end gap-1">
                    <label className="flex items-center gap-1.5 text-[10px] text-[#8b929e]">
                      <input
                        type="checkbox"
                        checked={Boolean(imageConfig.adaptive)}
                        onChange={(e) =>
                          onImageConfigChange({ ...imageConfig, adaptive: e.target.checked })
                        }
                        className="accent-[#f59e0b]"
                      />
                      {t.imgAdaptive}
                    </label>
                    <label className="flex items-center gap-1.5 text-[10px] text-[#8b929e]">
                      <input
                        type="checkbox"
                        checked={imageConfig.invert}
                        onChange={(e) =>
                          onImageConfigChange({ ...imageConfig, invert: e.target.checked })
                        }
                        className="accent-[#f59e0b]"
                      />
                      {t.imgInvert}
                    </label>
                  </div>
                </div>

                {imageConfig.mode === 'hatch' && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <label className="flex flex-col gap-0.5">
                      <span className="text-[10px] text-[#8b929e]">{t.imgSpacing}</span>
                      <input
                        type="number"
                        step="0.2"
                        min="0.4"
                        max="5"
                        value={imageConfig.hatchSpacingMm}
                        onChange={(e) =>
                          onImageConfigChange({
                            ...imageConfig,
                            hatchSpacingMm: Math.max(0.4, parseFloat(e.target.value) || 1.2),
                          })
                        }
                        className="h-[22px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                      />
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span className="text-[10px] text-[#8b929e]">{t.imgAngle}</span>
                      <input
                        type="number"
                        step="15"
                        value={imageConfig.hatchAngleDeg}
                        onChange={(e) =>
                          onImageConfigChange({
                            ...imageConfig,
                            hatchAngleDeg: parseFloat(e.target.value) || 0,
                          })
                        }
                        className="h-[22px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                      />
                    </label>
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          /* Vector Text tab (Russian + English + custom TTF/OTF) */
          <div className="space-y-1.5">
            <textarea
              rows={3}
              value={textConfig.content}
              placeholder={t.textPlaceholder}
              onChange={(e) => onTextConfigChange({ ...textConfig, content: e.target.value })}
              className="w-full bg-[#0d0e10] border border-[#262a31] rounded-[3px] p-1.5 font-mono text-[12px] text-[#e5e7eb] resize-y focus:outline-none focus:border-[#f59e0b]"
            />

            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] text-[#8b929e]">{t.fontStyle}</span>
                <select
                  value={textConfig.style}
                  onChange={(e) =>
                    onTextConfigChange({
                      ...textConfig,
                      style: e.target.value as TextFontStyle,
                    })
                  }
                  className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 text-[11px] text-[#e5e7eb] focus:outline-none focus:border-[#f59e0b]"
                >
                  <option value="mono">{t.fontMono}</option>
                  <option value="italic">{t.fontItalic}</option>
                  <option value="bold">{t.fontBold}</option>
                  <option value="custom">{t.fontCustom}</option>
                </select>
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] text-[#8b929e]">{t.letterHeight}</span>
                <input
                  type="number"
                  min="2"
                  max="120"
                  step="1"
                  value={textConfig.letterHeightMm}
                  onChange={(e) =>
                    onTextConfigChange({
                      ...textConfig,
                      letterHeightMm: Math.max(2, Number(e.target.value) || 12),
                    })
                  }
                  className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                />
              </label>
            </div>

            {textConfig.style === 'custom' && (
              <div className="space-y-1">
                <input
                  ref={fontInputRef}
                  type="file"
                  accept=".ttf,.otf"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onUploadFont(f);
                    e.target.value = '';
                  }}
                />
                {savedFonts.length > 0 && (
                  <div className="flex items-center gap-1">
                    <select
                      value={activeFontFile ?? ''}
                      onChange={(e) => e.target.value && onSelectSavedFont(e.target.value)}
                      className="flex-1 min-w-0 h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono text-[10px] text-[#e5e7eb] focus:outline-none focus:border-[#f59e0b]"
                    >
                      {savedFonts.map((f) => (
                        <option key={f.fileName} value={f.fileName}>
                          {f.displayName}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!activeFontFile}
                      onClick={() => activeFontFile && onDeleteSavedFont(activeFontFile)}
                      className="h-[24px] w-[24px] shrink-0 flex items-center justify-center bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] rounded-[3px] text-[#8b929e] hover:text-[#dc2626] disabled:opacity-35"
                      title={t.deleteFont}
                    >
                      <Trash2 className="w-3 h-3" strokeWidth={1.5} />
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => fontInputRef.current?.click()}
                  className="w-full h-[24px] bg-[#1c1f24] hover:bg-[#252930] border border-[#363c46] rounded-[3px] text-[10px] text-[#f59e0b]"
                >
                  {t.uploadFont}
                </button>
              </div>
            )}

            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  ['left', t.alignLeft],
                  ['center', t.alignCenter],
                  ['right', t.alignRight],
                ] as const
              ).map(([align, label]) => (
                <button
                  key={align}
                  type="button"
                  onClick={() => onTextConfigChange({ ...textConfig, align })}
                  className={`h-[22px] text-[10px] border rounded-[2px] ${
                    textConfig.align === align
                      ? 'bg-[#f59e0b]/15 border-[#f59e0b] text-[#f59e0b]'
                      : 'bg-[#1c1f24] border-[#262a31] text-[#8b929e]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onCommitTextItem}
              className="w-full h-[25px] bg-[#1c1f24] hover:bg-[#252930] border border-[#f59e0b]/70 rounded-[3px] text-[10px] font-medium text-[#f59e0b]"
            >
              {t.addTextItem}
            </button>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <label className="flex items-center gap-1.5 text-[11px] text-[#8b929e]">
            <input
              type="checkbox"
              checked={optimizePath}
              onChange={(e) => onOptimizeChange(e.target.checked)}
              className="accent-[#f59e0b]"
            />
            {t.optimizeOrder}
          </label>
          <label className="flex items-center gap-1 text-[10px] text-[#8b929e]">
            {t.tolLabel}
            <input
              type="number"
              step="0.05"
              min="0.05"
              max="2"
              value={toleranceMm}
              onChange={(e) =>
                onToleranceChange(Math.max(0.05, Math.min(2, parseFloat(e.target.value) || 0.25)))
              }
              className="w-[54px] h-[22px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
            />
          </label>
        </div>
      </section>

      {/* Multi-object scene list + Project Save/Open + Grid Fill */}
      <section className="p-2 border-b border-[#262a31] space-y-1.5">
        <input
          ref={projectInputRef}
          type="file"
          accept=".dfg,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onOpenProject(f);
            e.target.value = '';
          }}
        />
        <div className="flex items-center justify-between gap-1">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e]">
            {t.objectsTitle.replace('{n}', String(items.length))}
          </div>
          <div className="flex items-center gap-1">
            {selectedId && (
              <button
                type="button"
                onClick={() => setGridOpen((v) => !v)}
                className={`h-[20px] px-1.5 flex items-center gap-1 border rounded-[2px] text-[10px] ${
                  gridOpen
                    ? 'bg-[#f59e0b]/20 border-[#f59e0b] text-[#f59e0b]'
                    : 'bg-[#1c1f24] border-[#262a31] text-[#8b929e] hover:text-[#e5e7eb]'
                }`}
                title={t.gridFillBtn}
              >
                <Grid2x2 className="w-3 h-3" strokeWidth={1.5} />
                {t.gridFillBtn}
              </button>
            )}
            <button
              type="button"
              onClick={() => projectInputRef.current?.click()}
              className="h-[20px] w-[20px] flex items-center justify-center bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] rounded-[2px] text-[#8b929e] hover:text-[#e5e7eb]"
              title={t.openProject}
            >
              <FolderOpen className="w-3 h-3" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              disabled={items.length === 0}
              onClick={onSaveProject}
              className="h-[20px] w-[20px] flex items-center justify-center bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] rounded-[2px] text-[#8b929e] hover:text-[#f59e0b] disabled:opacity-35"
              title={t.saveProject}
            >
              <Save className="w-3 h-3" strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {gridOpen && selectedId && (
          <div className="bg-[#0d0e10] border border-[#363c46] rounded-[3px] p-1.5 grid grid-cols-4 gap-1 items-end">
            <label className="flex flex-col gap-0.5">
              <span className="text-[9px] text-[#8b929e]">{t.gridCols}</span>
              <input
                type="number"
                min="1"
                max="10"
                value={gridCols}
                onChange={(e) => setGridCols(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
                className="h-[22px] bg-[#141619] border border-[#262a31] rounded-[2px] px-1 font-mono tabular-nums text-[10px] text-[#e5e7eb]"
              />
            </label>
            <label className="flex flex-col gap-0.5">
              <span className="text-[9px] text-[#8b929e]">{t.gridRows}</span>
              <input
                type="number"
                min="1"
                max="10"
                value={gridRows}
                onChange={(e) => setGridRows(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
                className="h-[22px] bg-[#141619] border border-[#262a31] rounded-[2px] px-1 font-mono tabular-nums text-[10px] text-[#e5e7eb]"
              />
            </label>
            <label className="flex flex-col gap-0.5">
              <span className="text-[9px] text-[#8b929e]">{t.gridGap}</span>
              <input
                type="number"
                min="0"
                max="100"
                step="1"
                value={gridGap}
                onChange={(e) => setGridGap(Math.max(0, Number(e.target.value) || 0))}
                className="h-[22px] bg-[#141619] border border-[#262a31] rounded-[2px] px-1 font-mono tabular-nums text-[10px] text-[#e5e7eb]"
              />
            </label>
            <button
              type="button"
              onClick={() => {
                onGridFill(selectedId, gridCols, gridRows, gridGap);
                setGridOpen(false);
              }}
              className="h-[22px] bg-[#f59e0b] hover:bg-[#d97706] text-[#0d0e10] font-semibold rounded-[2px] text-[10px]"
            >
              OK
            </button>
          </div>
        )}

        {items.length > 0 && (
          <div className="space-y-0.5 max-h-[110px] overflow-y-auto">
            {items.map((it) => {
              const active = it.id === selectedId;
              return (
                <div
                  key={it.id}
                  onClick={() => onSelectItem(it.id)}
                  className={`h-[23px] px-1.5 rounded-[2px] border flex items-center justify-between gap-1 cursor-pointer ${
                    active
                      ? 'bg-[#f59e0b]/15 border-[#f59e0b] text-[#f59e0b]'
                      : 'bg-[#0d0e10] border-[#262a31] text-[#e5e7eb] hover:border-[#363c46]'
                  }`}
                >
                  <span
                    className={`font-mono text-[10px] truncate flex-1 ${
                      it.skipDraw ? 'line-through opacity-55' : ''
                    }`}
                  >
                    {it.source.fileName}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSkipDraw(it.id);
                    }}
                    className={`p-0.5 ${
                      it.skipDraw ? 'text-[#8b929e]' : 'text-[#f59e0b]'
                    } hover:text-[#e5e7eb]`}
                    title={it.skipDraw ? t.enableDrawBtn : t.skipDrawBtn}
                  >
                    {it.skipDraw ? (
                      <EyeOff className="w-3 h-3" strokeWidth={1.5} />
                    ) : (
                      <PenTool className="w-3 h-3" strokeWidth={1.5} />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDuplicateItem(it.id);
                    }}
                    className="p-0.5 text-[#8b929e] hover:text-[#f59e0b]"
                    title={t.duplicateBtn}
                  >
                    <Copy className="w-3 h-3" strokeWidth={1.5} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteItem(it.id);
                    }}
                    className="p-0.5 text-[#8b929e] hover:text-[#dc2626]"
                    title={t.clearFile}
                  >
                    <Trash2 className="w-3 h-3" strokeWidth={1.5} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Transform */}
      <section className="p-2.5 border-b border-[#262a31]">
        <div className="flex items-center justify-between mb-1.5">
          <h2 className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e]">
            {t.transformTitle}
          </h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                onTransformChange({ ...transform, lockAspect: !transform.lockAspect })
              }
              className="p-1 bg-[#1c1f24] border border-[#262a31] rounded-[2px] text-[#8b929e] hover:text-[#e5e7eb]"
              title={t.lockAspect}
            >
              {transform.lockAspect ? (
                <Lock className="w-3 h-3 text-[#f59e0b]" strokeWidth={1.5} />
              ) : (
                <Unlock className="w-3 h-3" strokeWidth={1.5} />
              )}
            </button>
            <button
              type="button"
              onClick={onCenterTransform}
              className="px-1.5 h-[22px] flex items-center gap-1 bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] rounded-[2px] text-[10px] text-[#e5e7eb]"
            >
              <Target className="w-3 h-3" strokeWidth={1.5} />
              {t.centerBtn}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {[
            ['X', transform.x, (v: number) => onTransformChange({ ...transform, x: v })],
            ['Y', transform.y, (v: number) => onTransformChange({ ...transform, y: v })],
            [
              t.angleLabel,
              transform.angleDeg,
              (v: number) => onTransformChange({ ...transform, angleDeg: v }),
            ],
            [t.widthLabel, transform.width, updateWidth],
            [t.heightLabel, transform.height, updateHeight],
          ].map(([label, val, setter]) => (
            <label key={label as string} className="flex flex-col gap-0.5">
              <span className="text-[10px] text-[#8b929e]">{label as string}</span>
              <input
                type="number"
                step="0.5"
                value={val as number}
                onChange={(e) => (setter as (n: number) => void)(parseFloat(e.target.value) || 0)}
                className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono tabular-nums text-[11px] text-[#e5e7eb] focus:outline-none focus:border-[#f59e0b]"
              />
            </label>
          ))}
        </div>
      </section>

      {/* Process Settings */}
      <section className="p-2.5 border-b border-[#262a31] space-y-2">
        <h2 className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e]">
          {tool === 'laser' ? t.laserModeTitle : t.processOptionsTitle}
        </h2>

        {tool === 'laser' && (
          <div className="space-y-1.5">
            <div className="grid grid-cols-2 border border-[#262a31] rounded-[3px] overflow-hidden">
              <button
                type="button"
                onClick={() => onLaserConfigChange({ ...laserConfig, mode: 'digital' })}
                className={`h-[24px] text-[10px] font-medium ${
                  laserConfig.mode === 'digital'
                    ? 'bg-[#f59e0b]/20 text-[#f59e0b]'
                    : 'bg-[#1c1f24] text-[#8b929e]'
                }`}
              >
                {t.digitalMode}
              </button>
              <button
                type="button"
                onClick={() => onLaserConfigChange({ ...laserConfig, mode: 'pwm' })}
                className={`h-[24px] text-[10px] font-medium border-l border-[#262a31] ${
                  laserConfig.mode === 'pwm'
                    ? 'bg-[#f59e0b]/20 text-[#f59e0b]'
                    : 'bg-[#1c1f24] text-[#8b929e]'
                }`}
              >
                {t.pwmMode}
              </button>
            </div>

            {laserConfig.mode === 'pwm' && (
              <div className="grid grid-cols-3 gap-1.5">
                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-[#8b929e]">{t.eioPin}</span>
                  <input
                    type="number"
                    min="1"
                    max="20"
                    value={laserConfig.pwmPin}
                    onChange={(e) =>
                      onLaserConfigChange({
                        ...laserConfig,
                        pwmPin: Math.max(1, Math.min(20, Number(e.target.value) || 4)),
                      })
                    }
                    className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-[#8b929e]">{t.freqHz}</span>
                  <input
                    type="number"
                    min="10"
                    max="100000"
                    value={laserConfig.pwmFrequency}
                    onChange={(e) =>
                      onLaserConfigChange({
                        ...laserConfig,
                        pwmFrequency: Math.max(10, Number(e.target.value) || 1000),
                      })
                    }
                    className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-[#8b929e]">{t.powerPct}</span>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={laserConfig.pwmDutyPercent}
                    onChange={(e) =>
                      onLaserConfigChange({
                        ...laserConfig,
                        pwmDutyPercent: Math.max(1, Math.min(100, Number(e.target.value) || 50)),
                      })
                    }
                    className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                  />
                </label>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-[11px] text-[#8b929e]">
                <input
                  type="checkbox"
                  checked={laserConfig.safeTravelZEnabled}
                  onChange={(e) =>
                    onLaserConfigChange({ ...laserConfig, safeTravelZEnabled: e.target.checked })
                  }
                  className="accent-[#f59e0b]"
                />
                {t.safeTravelZ}
              </label>
              {laserConfig.safeTravelZEnabled && (
                <input
                  type="number"
                  step="1"
                  value={laserConfig.safeTravelZ}
                  onChange={(e) =>
                    onLaserConfigChange({
                      ...laserConfig,
                      safeTravelZ: parseFloat(e.target.value) || 20,
                    })
                  }
                  className="w-[56px] h-[22px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                />
              )}
            </div>
          </div>
        )}

        <div className="border-t border-[#262a31] pt-2 space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-1.5 text-[11px] font-medium text-[#e5e7eb]">
              <input
                type="checkbox"
                checked={hatchConfig.enabled}
                onChange={(e) =>
                  onHatchConfigChange({ ...hatchConfig, enabled: e.target.checked })
                }
                className="accent-[#f59e0b]"
              />
              {t.hatchLabel}
            </label>
            {hatchConfig.enabled && (
              <label className="flex items-center gap-1 text-[10px] text-[#8b929e]">
                <input
                  type="checkbox"
                  checked={hatchConfig.keepOutline}
                  onChange={(e) =>
                    onHatchConfigChange({ ...hatchConfig, keepOutline: e.target.checked })
                  }
                  className="accent-[#f59e0b]"
                />
                {t.hatchOutline}
              </label>
            )}
          </div>

          {hatchConfig.enabled && (
            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] text-[#8b929e]">{t.hatchStep}</span>
                <input
                  type="number"
                  step="0.2"
                  min="0.2"
                  max="20"
                  value={hatchConfig.stepMm}
                  onChange={(e) =>
                    onHatchConfigChange({
                      ...hatchConfig,
                      stepMm: Math.max(0.2, parseFloat(e.target.value) || 1),
                    })
                  }
                  className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] text-[#8b929e]">{t.hatchAngle}</span>
                <input
                  type="number"
                  step="5"
                  value={hatchConfig.angleDeg}
                  onChange={(e) =>
                    onHatchConfigChange({
                      ...hatchConfig,
                      angleDeg: parseFloat(e.target.value) || 0,
                    })
                  }
                  className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                />
              </label>
            </div>
          )}
        </div>
      </section>
      </fieldset>

      {isLocked && (
        <div className="mx-2.5 mt-2 px-2 py-1 bg-[#f59e0b]/10 border border-[#f59e0b]/50 rounded-[3px] text-[10px] text-[#f59e0b] flex items-center gap-1.5">
          <Lock className="w-3 h-3 shrink-0" strokeWidth={1.5} />
          <span>{t.lockedRunning}</span>
        </div>
      )}

      {/* Stats */}
      <section className="p-2.5 border-b border-[#262a31]">
        <h2 className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e] mb-1.5">
          {t.statsTitle}
        </h2>
        <div className="grid grid-cols-2 gap-1 font-mono tabular-nums text-[11px]">
          <div className="bg-[#0d0e10] border border-[#262a31] rounded-[2px] px-2 py-1 flex justify-between">
            <span className="text-[#8b929e]">{t.segs}</span>
            <span className="text-[#e5e7eb]">{stats.segmentCount}</span>
          </div>
          <div className="bg-[#0d0e10] border border-[#262a31] rounded-[2px] px-2 py-1 flex justify-between">
            <span className="text-[#8b929e]">{t.pts}</span>
            <span className="text-[#e5e7eb]">{stats.pointCount}</span>
          </div>
          <div className="bg-[#0d0e10] border border-[#262a31] rounded-[2px] px-2 py-1 flex justify-between">
            <span className="text-[#8b929e]">{t.cut}</span>
            <span className="text-[#e5e7eb]">{stats.cutLengthMm.toFixed(1)}mm</span>
          </div>
          <div className="bg-[#0d0e10] border border-[#262a31] rounded-[2px] px-2 py-1 flex justify-between">
            <span className="text-[#8b929e]">{t.rapid}</span>
            <span className="text-[#e5e7eb]">{stats.rapidLengthMm.toFixed(1)}mm</span>
          </div>
          <div className="bg-[#0d0e10] border border-[#262a31] rounded-[2px] px-2 py-1 flex justify-between">
            <span className="text-[#8b929e]">{t.est}</span>
            <span className="text-[#e5e7eb]">{formatDuration(stats.estimatedSeconds)}</span>
          </div>
          <div
            className={`border rounded-[2px] px-2 py-1 flex justify-between ${
              hasOob
                ? 'bg-[#dc2626]/15 border-[#dc2626] text-[#f87171]'
                : 'bg-[#0d0e10] border-[#262a31] text-[#e5e7eb]'
            }`}
          >
            <span className={hasOob ? 'text-[#f87171]' : 'text-[#8b929e]'}>{t.oob}</span>
            <span>{stats.oobSegmentCount}</span>
          </div>
        </div>
      </section>

      {/* Job Execution */}
      <section className="p-2.5 mt-auto space-y-2">
        <div className="flex items-center justify-between text-[10px]">
          <span className="uppercase tracking-wider font-semibold text-[#8b929e]">
            {t.jobTitle}
          </span>
          <span className="font-mono tabular-nums text-[#8b929e]">
            Q {queueStatus.inFlight}/{queueStatus.capacity} · #{queueStatus.currentIndex}
          </span>
        </div>

        <div className="h-[6px] w-full bg-[#0d0e10] border border-[#262a31] rounded-[2px] overflow-hidden">
          <div className="h-full bg-[#f59e0b]" style={{ width: `${progressPct}%` }} />
        </div>

        <div className="flex items-center justify-between font-mono tabular-nums text-[10px] text-[#8b929e]">
          <span className="uppercase">{queueStatus.jobState}</span>
          <span>
            {jobProgress.completedCommands}/{jobProgress.totalCommands} ({progressPct.toFixed(0)}%)
          </span>
        </div>

        {elapsedSeconds !== null && (isRunning || isPaused) && (
          <div className="flex items-center justify-between font-mono tabular-nums text-[10px] text-[#8b929e]">
            <span>
              {t.elapsedLabel}: {formatDuration(elapsedSeconds)}
            </span>
            {dynamicEtaSeconds !== null && (
              <span className="text-[#f59e0b]">
                {t.etaLabel}: {formatDuration(dynamicEtaSeconds)}
              </span>
            )}
          </div>
        )}

        {hasOob && (
          <div className="px-2 py-1 bg-[#dc2626]/15 border border-[#dc2626] rounded-[3px] text-[10px] text-[#f87171]">
            {t.oobBlocked.replace('{n}', String(stats.oobSegmentCount))}
          </div>
        )}

        <div className="grid grid-cols-3 gap-1">
          <button
            type="button"
            disabled={!canStart}
            onClick={onStartJob}
            className="h-[30px] flex items-center justify-center gap-1 bg-[#f59e0b] hover:bg-[#d97706] text-[#0d0e10] font-semibold text-[11px] rounded-[3px] disabled:opacity-35 disabled:bg-[#1c1f24] disabled:text-[#8b929e] disabled:border disabled:border-[#262a31]"
          >
            <Play className="w-3.5 h-3.5" strokeWidth={2} />
            {t.start}
          </button>

          {isPaused ? (
            <button
              type="button"
              disabled={!connected || estopped}
              onClick={onResumeJob}
              className="h-[30px] flex items-center justify-center gap-1 bg-[#1c1f24] hover:bg-[#252930] border border-[#f59e0b] text-[#f59e0b] text-[11px] rounded-[3px] disabled:opacity-40"
            >
              <Play className="w-3.5 h-3.5" strokeWidth={1.5} />
              {t.resume}
            </button>
          ) : (
            <button
              type="button"
              disabled={!isRunning}
              onClick={onPauseJob}
              className="h-[30px] flex items-center justify-center gap-1 bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] text-[#e5e7eb] text-[11px] rounded-[3px] disabled:opacity-40"
            >
              <Pause className="w-3.5 h-3.5" strokeWidth={1.5} />
              {t.pause}
            </button>
          )}

          <button
            type="button"
            disabled={!isRunning && !isPaused}
            onClick={onStopJob}
            className="h-[30px] flex items-center justify-center gap-1 bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] text-[#e5e7eb] text-[11px] rounded-[3px] disabled:opacity-40"
          >
            <Square className="w-3 h-3" strokeWidth={1.5} />
            {t.stop}
          </button>
        </div>
      </section>
    </aside>
  );
}
