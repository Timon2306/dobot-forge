import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  FileCode2,
  FolderSearch,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import type { Translator } from '../lib/i18n';
import { tauriApi } from '../lib/tauriApi';
import type { FirmwareEnvironment } from '../types/dobot';

interface FirmwareViewProps {
  t: Translator;
}

export function FirmwareView({ t }: FirmwareViewProps) {
  const [env, setEnv] = useState<FirmwareEnvironment | null>(null);
  const [checking, setChecking] = useState(false);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [showSearched, setShowSearched] = useState(false);

  const probe = async () => {
    setChecking(true);
    try {
      const res = await tauriApi.getFirmwareEnv();
      setEnv(res);
    } catch {
      setEnv({
        avrdudeFound: false,
        avrdudePath: null,
        avrdudeVersion: null,
        discoveredHex: [],
        searchedLocations: [],
      });
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void probe();
  }, []);

  const copyPath = async (p: string) => {
    try {
      await navigator.clipboard.writeText(p);
      setCopiedPath(p);
      setTimeout(() => setCopiedPath(null), 1500);
    } catch {
      // ignore
    }
  };

  return (
    <main className="flex-1 bg-[#0d0e10] p-6 overflow-y-auto">
      <div className="max-w-[820px] mx-auto space-y-4">
        <div className="border-b border-[#262a31] pb-3 flex items-center justify-between gap-4">
          <div>
            <h1 className="text-[14px] font-semibold text-[#e5e7eb] flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#f59e0b]" strokeWidth={1.5} />
              {t.fwTitle}
            </h1>
            <p className="text-[11px] text-[#8b929e] mt-0.5">{t.fwSubtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => void probe()}
            disabled={checking}
            className="h-[26px] px-2.5 flex items-center gap-1.5 bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] rounded-[3px] text-[11px] text-[#e5e7eb] shrink-0"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`}
              strokeWidth={1.5}
            />
            {t.recheck}
          </button>
        </div>

        {/* avrdude check */}
        <section className="bg-[#141619] border border-[#262a31] rounded-[3px] p-4 space-y-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e]">
            {t.toolchainStatus}
          </div>

          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-2">
              {env?.avrdudeFound ? (
                <CheckCircle2 className="w-4 h-4 text-[#16a34a]" strokeWidth={1.5} />
              ) : (
                <XCircle className="w-4 h-4 text-[#dc2626]" strokeWidth={1.5} />
              )}
              <div>
                <div className="text-[12px] font-mono text-[#e5e7eb]">
                  avrdude:{' '}
                  {env === null ? t.checking : env.avrdudeFound ? t.detected : t.notFound}
                </div>
                {env?.avrdudePath && (
                  <div className="text-[11px] font-mono text-[#8b929e]">{env.avrdudePath}</div>
                )}
                {env?.avrdudeVersion && (
                  <div className="text-[10px] font-mono text-[#8b929e] mt-0.5">
                    {env.avrdudeVersion}
                  </div>
                )}
              </div>
            </div>
            <span className="font-mono text-[10px] text-[#8b929e] border border-[#262a31] rounded-[2px] px-2 py-0.5 shrink-0">
              {t.targetChip}
            </span>
          </div>

          {env && !env.avrdudeFound && (
            <div className="bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-2.5 py-1.5 font-mono text-[11px] text-[#8b929e]">
              {t.altInstall} <code className="text-[#e5e7eb]">sudo apt-get install avrdude</code>
            </div>
          )}
        </section>

        {/* Auto-discovered .hex files */}
        <section className="bg-[#141619] border border-[#262a31] rounded-[3px] p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e] flex items-center gap-1.5">
              <FolderSearch className="w-3.5 h-3.5 text-[#f59e0b]" strokeWidth={1.5} />
              {t.hexSearchTitle}
            </div>
            {env && env.searchedLocations.length > 0 && (
              <button
                type="button"
                onClick={() => setShowSearched((v) => !v)}
                className="text-[10px] text-[#8b929e] hover:text-[#e5e7eb] underline"
              >
                {t.searchedDirs} ({env.searchedLocations.length})
              </button>
            )}
          </div>

          {env && env.discoveredHex.length > 0 ? (
            <div className="space-y-1 max-h-[200px] overflow-y-auto">
              {env.discoveredHex.map((h) => (
                <div
                  key={h.path}
                  className="bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-2.5 py-1.5 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <FileCode2 className="w-3.5 h-3.5 text-[#f59e0b] shrink-0" strokeWidth={1.5} />
                    <div className="min-w-0">
                      <div className="font-mono text-[11px] text-[#e5e7eb] flex items-center gap-2">
                        <span>{h.fileName}</span>
                        <span className="text-[10px] text-[#8b929e]">
                          {(h.sizeBytes / 1024).toFixed(1)} KB · {h.source}
                        </span>
                      </div>
                      <div className="font-mono text-[10px] text-[#5c6370] truncate">{h.path}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyPath(h.path)}
                    className="p-1 text-[#8b929e] hover:text-[#f59e0b] shrink-0"
                    title={t.copyCommand}
                  >
                    {copiedPath === h.path ? (
                      <Check className="w-3.5 h-3.5 text-[#16a34a]" strokeWidth={1.5} />
                    ) : (
                      <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                    )}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-[11px] text-[#e5e7eb]">{t.hexNoneFound}</p>
              <div className="bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-2.5 py-2 text-[11px] text-[#8b929e]">
                {t.hexWhereTip}
              </div>
            </div>
          )}

          {showSearched && env && (
            <div className="bg-[#0d0e10] border border-[#262a31] rounded-[3px] p-2 font-mono text-[10px] text-[#5c6370] max-h-[120px] overflow-y-auto space-y-0.5">
              {env.searchedLocations.map((loc) => (
                <div key={loc}>{loc}</div>
              ))}
            </div>
          )}
        </section>

        {/* Future architectural slots */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="bg-[#141619] border border-[#262a31] rounded-[3px] p-4 space-y-1.5">
            <div className="text-[11px] font-semibold text-[#e5e7eb]">{t.hexSlotTitle}</div>
            <p className="text-[11px] text-[#8b929e]">{t.hexSlotDesc}</p>
            <div className="mt-2 border border-dashed border-[#363c46] rounded-[3px] px-3 py-3 text-center font-mono text-[10px] text-[#5c6370]">
              {t.notEnabledMvp}
            </div>
          </div>

          <div className="bg-[#141619] border border-[#262a31] rounded-[3px] p-4 space-y-1.5">
            <div className="text-[11px] font-semibold text-[#e5e7eb]">{t.marlinSlotTitle}</div>
            <p className="text-[11px] text-[#8b929e]">{t.marlinSlotDesc}</p>
            <div className="mt-2 border border-dashed border-[#363c46] rounded-[3px] px-3 py-3 text-center font-mono text-[10px] text-[#5c6370]">
              {t.notEnabledMvp}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
