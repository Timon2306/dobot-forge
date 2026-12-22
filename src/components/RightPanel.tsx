import { useRef } from 'react';
import {
  FileUp,
  Lock,
  Pause,
  Play,
  Square,
  Target,
  Trash2,
  Unlock,
} from 'lucide-react';
import type {
  JobProgressEvent,
  LaserConfig,
  QueueStatusEvent,
  ToolType,
} from '../types/dobot';
import type {
  HatchConfig,
  ImportedVectorSource,
  ToolpathStats,
  Transform2D,
} from '../types/geometry';

interface RightPanelProps {
  connected: boolean;
  estopped: boolean;
  tool: ToolType;
  source: ImportedVectorSource | null;
  onImportFile: (file: File) => void;
  onClearSource: () => void;
  toleranceMm: number;
  onToleranceChange: (v: number) => void;
  optimizePath: boolean;
  onOptimizeChange: (v: boolean) => void;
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
    connected,
    estopped,
    tool,
    source,
    onImportFile,
    onClearSource,
    toleranceMm,
    onToleranceChange,
    optimizePath,
    onOptimizeChange,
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
    onStartJob,
    onPauseJob,
    onResumeJob,
    onStopJob,
  } = props;

  const fileInputRef = useRef<HTMLInputElement>(null);

  const isRunning = queueStatus.jobState === 'running';
  const isPaused = queueStatus.jobState === 'paused';
  const hasOob = stats.oobSegmentCount > 0;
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
    <aside className="w-[300px] shrink-0 bg-[#141619] border-l border-[#262a31] flex flex-col overflow-y-auto select-none">
      {/* Vector Source */}
      <section className="p-2.5 border-b border-[#262a31]">
        <div className="flex items-center justify-between mb-1.5">
          <h2 className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e]">
            Vector Source
          </h2>
          {source && (
            <button
              type="button"
              onClick={onClearSource}
              className="text-[#8b929e] hover:text-[#dc2626]"
              title="Clear loaded file"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".svg,.gcode,.nc,.gc,.ngc"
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
          className="w-full h-[28px] flex items-center justify-center gap-1.5 bg-[#1c1f24] hover:bg-[#252930] border border-[#363c46] rounded-[3px] text-[11px] font-medium text-[#e5e7eb] mb-1.5"
        >
          <FileUp className="w-3.5 h-3.5" strokeWidth={1.5} />
          Import SVG / G-code
        </button>

        {source && (
          <div className="bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-2 py-1 mb-1.5 flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-[#e5e7eb] truncate">
              {source.fileName}
            </span>
            <span className="font-mono text-[10px] text-[#f59e0b] uppercase shrink-0">
              {source.kind}
            </span>
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <label className="flex items-center gap-1.5 text-[11px] text-[#8b929e]">
            <input
              type="checkbox"
              checked={optimizePath}
              onChange={(e) => onOptimizeChange(e.target.checked)}
              className="accent-[#f59e0b]"
            />
            Optimize order
          </label>
          <label className="flex items-center gap-1 text-[10px] text-[#8b929e]">
            Tol
            <input
              type="number"
              step="0.05"
              min="0.05"
              max="2"
              value={toleranceMm}
              onChange={(e) =>
                onToleranceChange(Math.max(0.05, Math.min(2, parseFloat(e.target.value) || 0.25)))
              }
              className="w-[52px] h-[22px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
            />
            mm
          </label>
        </div>
      </section>

      {/* Transform */}
      <section className="p-2.5 border-b border-[#262a31]">
        <div className="flex items-center justify-between mb-1.5">
          <h2 className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e]">
            Transform (mm / deg)
          </h2>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                onTransformChange({ ...transform, lockAspect: !transform.lockAspect })
              }
              className="p-1 bg-[#1c1f24] border border-[#262a31] rounded-[2px] text-[#8b929e] hover:text-[#e5e7eb]"
              title="Toggle aspect lock"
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
              title="Center inside workspace"
            >
              <Target className="w-3 h-3" strokeWidth={1.5} />
              Center
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {[
            ['X', transform.x, (v: number) => onTransformChange({ ...transform, x: v })],
            ['Y', transform.y, (v: number) => onTransformChange({ ...transform, y: v })],
            [
              'Angle',
              transform.angleDeg,
              (v: number) => onTransformChange({ ...transform, angleDeg: v }),
            ],
            ['W', transform.width, updateWidth],
            ['H', transform.height, updateHeight],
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

      {/* Process Settings: Laser / Hatch */}
      <section className="p-2.5 border-b border-[#262a31] space-y-2">
        <h2 className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e]">
          {tool === 'laser' ? 'Laser Vector Mode' : 'Process Options'}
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
                Digital (ID 61)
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
                PWM (ID 132)
              </button>
            </div>

            {laserConfig.mode === 'pwm' && (
              <div className="grid grid-cols-3 gap-1.5">
                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-[#8b929e]">EIO Pin</span>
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
                  <span className="text-[10px] text-[#8b929e]">Freq (Hz)</span>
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
                  <span className="text-[10px] text-[#8b929e]">Power %</span>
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
                Safe start/end Z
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

        {/* Hatch Fill */}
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
              Hatch Fill (Closed paths)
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
                Outline
              </label>
            )}
          </div>

          {hatchConfig.enabled && (
            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] text-[#8b929e]">Step (mm)</span>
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
                <span className="text-[10px] text-[#8b929e]">Angle (deg)</span>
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

      {/* Toolpath Stats */}
      <section className="p-2.5 border-b border-[#262a31]">
        <h2 className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e] mb-1.5">
          Toolpath Stats
        </h2>
        <div className="grid grid-cols-2 gap-1 font-mono tabular-nums text-[11px]">
          <div className="bg-[#0d0e10] border border-[#262a31] rounded-[2px] px-2 py-1 flex justify-between">
            <span className="text-[#8b929e]">Segs</span>
            <span className="text-[#e5e7eb]">{stats.segmentCount}</span>
          </div>
          <div className="bg-[#0d0e10] border border-[#262a31] rounded-[2px] px-2 py-1 flex justify-between">
            <span className="text-[#8b929e]">Pts</span>
            <span className="text-[#e5e7eb]">{stats.pointCount}</span>
          </div>
          <div className="bg-[#0d0e10] border border-[#262a31] rounded-[2px] px-2 py-1 flex justify-between">
            <span className="text-[#8b929e]">Cut</span>
            <span className="text-[#e5e7eb]">{stats.cutLengthMm.toFixed(1)}mm</span>
          </div>
          <div className="bg-[#0d0e10] border border-[#262a31] rounded-[2px] px-2 py-1 flex justify-between">
            <span className="text-[#8b929e]">Rapid</span>
            <span className="text-[#e5e7eb]">{stats.rapidLengthMm.toFixed(1)}mm</span>
          </div>
          <div className="bg-[#0d0e10] border border-[#262a31] rounded-[2px] px-2 py-1 flex justify-between">
            <span className="text-[#8b929e]">Est</span>
            <span className="text-[#e5e7eb]">{formatDuration(stats.estimatedSeconds)}</span>
          </div>
          <div
            className={`border rounded-[2px] px-2 py-1 flex justify-between ${
              hasOob
                ? 'bg-[#dc2626]/15 border-[#dc2626] text-[#f87171]'
                : 'bg-[#0d0e10] border-[#262a31] text-[#e5e7eb]'
            }`}
          >
            <span className={hasOob ? 'text-[#f87171]' : 'text-[#8b929e]'}>OOB</span>
            <span>{stats.oobSegmentCount}</span>
          </div>
        </div>
      </section>

      {/* Job Execution */}
      <section className="p-2.5 mt-auto space-y-2">
        <div className="flex items-center justify-between text-[10px]">
          <span className="uppercase tracking-wider font-semibold text-[#8b929e]">
            Job Control
          </span>
          <span className="font-mono tabular-nums text-[#8b929e]">
            Q {queueStatus.inFlight}/{queueStatus.capacity} · #{queueStatus.currentIndex}
          </span>
        </div>

        <div className="h-[6px] w-full bg-[#0d0e10] border border-[#262a31] rounded-[2px] overflow-hidden">
          <div
            className="h-full bg-[#f59e0b]"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="flex items-center justify-between font-mono tabular-nums text-[10px] text-[#8b929e]">
          <span className="uppercase">{queueStatus.jobState}</span>
          <span>
            {jobProgress.completedCommands}/{jobProgress.totalCommands} cmds ({progressPct.toFixed(0)}
            %)
          </span>
        </div>

        {hasOob && (
          <div className="px-2 py-1 bg-[#dc2626]/15 border border-[#dc2626] rounded-[3px] text-[10px] text-[#f87171]">
            Start blocked: {stats.oobSegmentCount} segment(s) outside workspace.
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
            Start
          </button>

          {isPaused ? (
            <button
              type="button"
              disabled={!connected || estopped}
              onClick={onResumeJob}
              className="h-[30px] flex items-center justify-center gap-1 bg-[#1c1f24] hover:bg-[#252930] border border-[#f59e0b] text-[#f59e0b] text-[11px] rounded-[3px] disabled:opacity-40"
            >
              <Play className="w-3.5 h-3.5" strokeWidth={1.5} />
              Resume
            </button>
          ) : (
            <button
              type="button"
              disabled={!isRunning}
              onClick={onPauseJob}
              className="h-[30px] flex items-center justify-center gap-1 bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] text-[#e5e7eb] text-[11px] rounded-[3px] disabled:opacity-40"
            >
              <Pause className="w-3.5 h-3.5" strokeWidth={1.5} />
              Pause
            </button>
          )}

          <button
            type="button"
            disabled={!isRunning && !isPaused}
            onClick={onStopJob}
            className="h-[30px] flex items-center justify-center gap-1 bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] text-[#e5e7eb] text-[11px] rounded-[3px] disabled:opacity-40"
          >
            <Square className="w-3 h-3" strokeWidth={1.5} />
            Stop
          </button>
        </div>
      </section>
    </aside>
  );
}
