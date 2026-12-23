import { useState } from 'react';
import { ArrowUpRight, RefreshCw, RotateCcw, X } from 'lucide-react';
import type { Language, Translator } from '../lib/i18n';
import { APP_VERSION, checkForUpdates, type UpdateInfo } from '../lib/updateChecker';
import type { LaserConfig } from '../types/dobot';
import type {
  PaperOverlayConfig,
  PaperPresetId,
  WorkspaceConfig,
} from '../types/geometry';

interface SettingsModalProps {
  t: Translator;
  language: Language;
  onLanguageChange: (lang: Language) => void;
  paper: PaperOverlayConfig;
  onPaperChange: (next: PaperOverlayConfig) => void;
  showDimensions: boolean;
  onShowDimensionsChange: (v: boolean) => void;
  workspace: WorkspaceConfig;
  onWorkspaceChange: (next: WorkspaceConfig) => void;
  laserConfig: LaserConfig;
  onLaserConfigChange: (next: LaserConfig) => void;
  onResetDefaults: () => void;
  onClose: () => void;
  updateInfo: UpdateInfo | null;
  onUpdateInfo: (info: UpdateInfo) => void;
}

const PAPER_SIZES: Record<Exclude<PaperPresetId, 'none' | 'custom' | 'polygon'>, [number, number]> = {
  a4: [297, 210],
  a5: [210, 148],
  a6: [148, 105],
  sq100: [100, 100],
};

export function SettingsModal(props: SettingsModalProps) {
  const {
    t,
    language,
    onLanguageChange,
    paper,
    onPaperChange,
    showDimensions,
    onShowDimensionsChange,
    workspace,
    onWorkspaceChange,
    laserConfig,
    onLaserConfigChange,
    onResetDefaults,
    onClose,
    updateInfo,
    onUpdateInfo,
  } = props;

  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateErr, setUpdateErr] = useState(false);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateErr(false);
    try {
      const info = await checkForUpdates();
      onUpdateInfo(info);
    } catch {
      setUpdateErr(true);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const selectPreset = (preset: PaperPresetId) => {
    if (preset === 'none' || preset === 'custom' || preset === 'polygon') {
      onPaperChange({ ...paper, preset });
      return;
    }
    const [longSide, shortSide] = PAPER_SIZES[preset];
    // widthMm = screen left->right (along Y), heightMm = screen bottom->top (along X)
    const widthMm = paper.orientation === 'landscape' ? longSide : shortSide;
    const heightMm = paper.orientation === 'landscape' ? shortSide : longSide;
    onPaperChange({ ...paper, preset, widthMm, heightMm });
  };

  const selectOrientation = (orientation: 'landscape' | 'portrait') => {
    if (orientation === paper.orientation) return;
    onPaperChange({
      ...paper,
      orientation,
      widthMm: paper.heightMm,
      heightMm: paper.widthMm,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[460px] bg-[#141619] border border-[#363c46] rounded-[4px] flex flex-col max-h-[88vh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-[38px] shrink-0 px-3 border-b border-[#262a31] flex items-center justify-between">
          <h2 className="text-[12px] font-semibold text-[#e5e7eb]">{t.settingsTitle}</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-[#8b929e] hover:text-[#e5e7eb]"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        <div className="p-3.5 overflow-y-auto space-y-4">
          {/* Language */}
          <section className="space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e]">
              {t.langLabel}
            </div>
            <div className="grid grid-cols-2 border border-[#262a31] rounded-[3px] overflow-hidden">
              <button
                type="button"
                onClick={() => onLanguageChange('ru')}
                className={`h-[28px] text-[11px] font-medium ${
                  language === 'ru'
                    ? 'bg-[#f59e0b]/20 text-[#f59e0b]'
                    : 'bg-[#1c1f24] text-[#8b929e] hover:text-[#e5e7eb]'
                }`}
              >
                Русский
              </button>
              <button
                type="button"
                onClick={() => onLanguageChange('en')}
                className={`h-[28px] text-[11px] font-medium border-l border-[#262a31] ${
                  language === 'en'
                    ? 'bg-[#f59e0b]/20 text-[#f59e0b]'
                    : 'bg-[#1c1f24] text-[#8b929e] hover:text-[#e5e7eb]'
                }`}
              >
                English
              </button>
            </div>
          </section>

          {/* Paper sheet overlay */}
          <section className="space-y-2 border-t border-[#262a31] pt-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e]">
              {t.paperTitle}
            </div>

            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  ['none', t.paperNone],
                  ['sq100', '100×100'],
                  ['a6', 'A6 (148×105)'],
                  ['a5', 'A5 (210×148)'],
                  ['a4', 'A4 (297×210)'],
                  ['custom', t.paperCustom],
                  ['polygon', t.paperPolygon],
                ] as Array<[PaperPresetId, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => selectPreset(id)}
                  className={`h-[26px] text-[11px] border rounded-[3px] font-mono ${
                    paper.preset === id
                      ? 'bg-[#f59e0b]/15 border-[#f59e0b] text-[#f59e0b]'
                      : 'bg-[#1c1f24] border-[#262a31] text-[#8b929e] hover:text-[#e5e7eb]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {paper.preset !== 'none' && paper.preset !== 'polygon' && (
              <>
                <div className="grid grid-cols-2 border border-[#262a31] rounded-[3px] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => selectOrientation('landscape')}
                    className={`h-[25px] text-[11px] ${
                      paper.orientation === 'landscape'
                        ? 'bg-[#f59e0b]/20 text-[#f59e0b]'
                        : 'bg-[#1c1f24] text-[#8b929e]'
                    }`}
                  >
                    {t.landscape}
                  </button>
                  <button
                    type="button"
                    onClick={() => selectOrientation('portrait')}
                    className={`h-[25px] text-[11px] border-l border-[#262a31] ${
                      paper.orientation === 'portrait'
                        ? 'bg-[#f59e0b]/20 text-[#f59e0b]'
                        : 'bg-[#1c1f24] text-[#8b929e]'
                    }`}
                  >
                    {t.portrait}
                  </button>
                </div>

                <div className="grid grid-cols-5 gap-1.5">
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-[#8b929e]">X (mm)</span>
                    <input
                      type="number"
                      value={paper.centerX}
                      onChange={(e) =>
                        onPaperChange({ ...paper, centerX: parseFloat(e.target.value) || 0 })
                      }
                      className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-[#8b929e]">Y (mm)</span>
                    <input
                      type="number"
                      value={paper.centerY}
                      onChange={(e) =>
                        onPaperChange({ ...paper, centerY: parseFloat(e.target.value) || 0 })
                      }
                      className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-[#8b929e]">W (mm)</span>
                    <input
                      type="number"
                      min="10"
                      max="400"
                      value={paper.widthMm}
                      onChange={(e) =>
                        onPaperChange({
                          ...paper,
                          preset: 'custom',
                          widthMm: Math.max(10, parseFloat(e.target.value) || 100),
                        })
                      }
                      className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-[#8b929e]">H (mm)</span>
                    <input
                      type="number"
                      min="10"
                      max="400"
                      value={paper.heightMm}
                      onChange={(e) =>
                        onPaperChange({
                          ...paper,
                          preset: 'custom',
                          heightMm: Math.max(10, parseFloat(e.target.value) || 100),
                        })
                      }
                      className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="text-[10px] text-[#8b929e]">{t.angleLabel}</span>
                    <input
                      type="number"
                      step="5"
                      value={paper.angleDeg}
                      onChange={(e) =>
                        onPaperChange({ ...paper, angleDeg: parseFloat(e.target.value) || 0 })
                      }
                      className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                    />
                  </label>
                </div>
              </>
            )}

            <label className="flex items-center gap-2 text-[11px] text-[#e5e7eb] pt-0.5">
              <input
                type="checkbox"
                checked={showDimensions}
                onChange={(e) => onShowDimensionsChange(e.target.checked)}
                className="accent-[#f59e0b]"
              />
              {t.showDims}
            </label>
          </section>

          {/* Workspace limits */}
          <section className="space-y-2 border-t border-[#262a31] pt-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e]">
              {t.workspaceTitle}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] text-[#8b929e]">{t.innerR}</span>
                <input
                  type="number"
                  min="50"
                  max="250"
                  value={workspace.innerRadiusMm}
                  onChange={(e) =>
                    onWorkspaceChange({
                      ...workspace,
                      innerRadiusMm: Math.max(50, Number(e.target.value) || 135),
                    })
                  }
                  className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] text-[#8b929e]">{t.outerR}</span>
                <input
                  type="number"
                  min="150"
                  max="400"
                  value={workspace.outerRadiusMm}
                  onChange={(e) =>
                    onWorkspaceChange({
                      ...workspace,
                      outerRadiusMm: Math.max(150, Number(e.target.value) || 320),
                    })
                  }
                  className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                />
              </label>
              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] text-[#8b929e]">{t.halfAngle}</span>
                <input
                  type="number"
                  min="30"
                  max="135"
                  value={workspace.halfAngleDeg}
                  onChange={(e) =>
                    onWorkspaceChange({
                      ...workspace,
                      halfAngleDeg: Math.max(30, Math.min(135, Number(e.target.value) || 90)),
                    })
                  }
                  className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono tabular-nums text-[11px] text-[#e5e7eb]"
                />
              </label>
            </div>
          </section>

          {/* Laser pulse */}
          <section className="space-y-1.5 border-t border-[#262a31] pt-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e]">
              {t.pulseDuration}
            </div>
            <div className="grid grid-cols-3 gap-1">
              {[100, 250, 500].map((ms) => (
                <button
                  key={ms}
                  type="button"
                  onClick={() => onLaserConfigChange({ ...laserConfig, pulseDurationMs: ms })}
                  className={`h-[26px] font-mono tabular-nums text-[11px] border rounded-[3px] ${
                    laserConfig.pulseDurationMs === ms
                      ? 'bg-[#f59e0b]/15 border-[#f59e0b] text-[#f59e0b]'
                      : 'bg-[#1c1f24] border-[#262a31] text-[#8b929e] hover:text-[#e5e7eb]'
                  }`}
                >
                  {ms} ms
                </button>
              ))}
            </div>
          </section>
        </div>

        <div className="h-[42px] shrink-0 px-3 border-t border-[#262a31] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onResetDefaults}
              className="h-[26px] px-2.5 flex items-center gap-1 bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] rounded-[3px] text-[11px] text-[#8b929e] hover:text-[#e5e7eb]"
            >
              <RotateCcw className="w-3 h-3" strokeWidth={1.5} />
              {t.resetDefaults}
            </button>
            <button
              type="button"
              onClick={() => void handleCheckUpdate()}
              disabled={checkingUpdate}
              className="h-[26px] px-2 flex items-center gap-1 bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] rounded-[3px] text-[10px] font-mono text-[#e5e7eb] disabled:opacity-45"
            >
              <RefreshCw className={`w-3 h-3 ${checkingUpdate ? 'animate-spin' : ''}`} strokeWidth={1.5} />
              v{APP_VERSION}
            </button>
            {updateInfo?.hasUpdate ? (
              <a
                href={updateInfo.releaseUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[10px] font-mono text-[#f59e0b] flex items-center gap-0.5 hover:underline"
              >
                {t.updateAvailable.replace('{v}', updateInfo.latestVersion)}
                <ArrowUpRight className="w-3 h-3" strokeWidth={1.5} />
              </a>
            ) : updateInfo ? (
              <span className="text-[10px] text-[#16a34a]">
                {t.upToDate.replace('{v}', APP_VERSION)}
              </span>
            ) : updateErr ? (
              <span className="text-[10px] text-[#f87171]">{t.updateError}</span>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-[26px] px-3 bg-[#f59e0b] hover:bg-[#d97706] text-[#0d0e10] font-semibold rounded-[3px] text-[11px]"
          >
            {t.done}
          </button>
        </div>
      </div>
    </div>
  );
}
