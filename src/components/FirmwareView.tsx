import { useEffect, useState } from 'react';
import { CheckCircle2, Cpu, RefreshCw, XCircle } from 'lucide-react';
import { tauriApi } from '../lib/tauriApi';
import type { FirmwareEnvironment } from '../types/dobot';

export function FirmwareView() {
  const [env, setEnv] = useState<FirmwareEnvironment | null>(null);
  const [checking, setChecking] = useState(false);

  const probe = async () => {
    setChecking(true);
    try {
      const res = await tauriApi.getFirmwareEnv();
      setEnv(res);
    } catch {
      setEnv({ avrdudeFound: false, avrdudePath: null, avrdudeVersion: null });
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void probe();
  }, []);

  return (
    <main className="flex-1 bg-[#0d0e10] p-6 overflow-y-auto">
      <div className="max-w-[780px] mx-auto space-y-4">
        <div className="border-b border-[#262a31] pb-3 flex items-center justify-between">
          <div>
            <h1 className="text-[14px] font-semibold text-[#e5e7eb] flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#f59e0b]" strokeWidth={1.5} />
              Firmware / 3D Printing (Marlin)
            </h1>
            <p className="text-[11px] text-[#8b929e] mt-0.5">
              Architectural staging screen for future native ATmega2560 flashing via avrdude and 3D G-code streaming.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void probe()}
            disabled={checking}
            className="h-[26px] px-2.5 flex items-center gap-1.5 bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] rounded-[3px] text-[11px] text-[#e5e7eb]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} strokeWidth={1.5} />
            Re-check
          </button>
        </div>

        {/* System toolchain check */}
        <section className="bg-[#141619] border border-[#262a31] rounded-[3px] p-4 space-y-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e]">
            Host Toolchain Status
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
                  avrdude: {env === null ? 'checking...' : env.avrdudeFound ? 'detected' : 'not found in PATH'}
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
            <span className="font-mono text-[10px] text-[#8b929e] border border-[#262a31] rounded-[2px] px-2 py-0.5">
              Target: atmega2560 @ 115200
            </span>
          </div>

          {env && !env.avrdudeFound && (
            <div className="bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-2.5 py-1.5 font-mono text-[11px] text-[#8b929e]">
              ALT Linux install: <code className="text-[#e5e7eb]">sudo apt-get install avrdude</code>
            </div>
          )}
        </section>

        {/* Planned modules (read-only specs, no fake buttons) */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="bg-[#141619] border border-[#262a31] rounded-[3px] p-4 space-y-1.5">
            <div className="text-[11px] font-semibold text-[#e5e7eb]">
              .hex Image Flashing Slot
            </div>
            <p className="text-[11px] text-[#8b929e]">
              Reserved for Intel HEX checksum verification, bootloader handshake, and avrdude flash progress streaming (stock Dobot vs Marlin 3D firmware).
            </p>
            <div className="mt-2 border border-dashed border-[#363c46] rounded-[3px] px-3 py-4 text-center font-mono text-[10px] text-[#5c6370]">
              Not enabled in MVP v0.1.0
            </div>
          </div>

          <div className="bg-[#141619] border border-[#262a31] rounded-[3px] p-4 space-y-1.5">
            <div className="text-[11px] font-semibold text-[#e5e7eb]">
              Marlin G-code Streamer
            </div>
            <p className="text-[11px] text-[#8b929e]">
              Reserved for line-numbered G-code streaming (`ok` flow control), hotend temperature readout (`M105`), and emergency heater shutdown (`M112`).
            </p>
            <div className="mt-2 border border-dashed border-[#363c46] rounded-[3px] px-3 py-4 text-center font-mono text-[10px] text-[#5c6370]">
              Not enabled in MVP v0.1.0
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
