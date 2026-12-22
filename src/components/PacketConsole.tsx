import { useEffect, useRef, useState } from 'react';
import { Pause, Play, Trash2, X } from 'lucide-react';
import type { Translator } from '../lib/i18n';
import type { RawPacketEvent } from '../types/dobot';

interface PacketConsoleProps {
  t: Translator;
  packets: RawPacketEvent[];
  paused: boolean;
  onTogglePause: () => void;
  onClear: () => void;
  onClose: () => void;
}

export function PacketConsole(props: PacketConsoleProps) {
  const { t, packets, paused, onTogglePause, onClear, onClose } = props;
  const [filterTx, setFilterTx] = useState(true);
  const [filterRx, setFilterRx] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);

  const visible = packets.filter(
    (p) => (p.direction === 'TX' && filterTx) || (p.direction === 'RX' && filterRx),
  );

  useEffect(() => {
    if (!paused && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [visible.length, paused]);

  const fmtTime = (ms: number) => {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}.${String(d.getMilliseconds()).padStart(3, '0')}`;
  };

  return (
    <div className="h-[190px] shrink-0 bg-[#0d0e10] border-t border-[#262a31] flex flex-col select-none">
      <div className="h-[28px] shrink-0 bg-[#141619] border-b border-[#262a31] px-2 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e]">
            {t.consoleTitle}
          </span>
          <span className="font-mono tabular-nums text-[10px] text-[#8b929e]">
            ({visible.length})
          </span>
          <button
            type="button"
            onClick={() => setFilterTx((v) => !v)}
            className={`px-1.5 py-0.5 font-mono text-[10px] border rounded-[2px] ${
              filterTx
                ? 'border-[#f59e0b]/60 text-[#f59e0b] bg-[#f59e0b]/10'
                : 'border-[#262a31] text-[#8b929e]'
            }`}
          >
            TX
          </button>
          <button
            type="button"
            onClick={() => setFilterRx((v) => !v)}
            className={`px-1.5 py-0.5 font-mono text-[10px] border rounded-[2px] ${
              filterRx
                ? 'border-[#16a34a]/60 text-[#16a34a] bg-[#16a34a]/10'
                : 'border-[#262a31] text-[#8b929e]'
            }`}
          >
            RX
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onTogglePause}
            className="h-[20px] px-1.5 flex items-center gap-1 bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] rounded-[2px] text-[10px] text-[#e5e7eb]"
          >
            {paused ? (
              <>
                <Play className="w-2.5 h-2.5" strokeWidth={1.5} /> {t.resume}
              </>
            ) : (
              <>
                <Pause className="w-2.5 h-2.5" strokeWidth={1.5} /> {t.pause}
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onClear}
            className="h-[20px] px-1.5 flex items-center gap-1 bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] rounded-[2px] text-[10px] text-[#e5e7eb]"
          >
            <Trash2 className="w-2.5 h-2.5" strokeWidth={1.5} /> {t.clear}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-[20px] w-[20px] flex items-center justify-center text-[#8b929e] hover:text-[#e5e7eb]"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto font-mono tabular-nums text-[11px] px-2 py-1 space-y-0.5 select-text"
      >
        {visible.length === 0 ? (
          <div className="text-[#5c6370] py-2">{t.noPackets}</div>
        ) : (
          visible.map((p, i) => (
            <div key={`${p.timestampMs}-${i}`} className="flex items-baseline gap-2 leading-tight">
              <span className="text-[#5c6370] shrink-0">{fmtTime(p.timestampMs)}</span>
              <span
                className={`w-[20px] shrink-0 font-semibold ${
                  p.direction === 'TX' ? 'text-[#f59e0b]' : 'text-[#16a34a]'
                }`}
              >
                {p.direction}
              </span>
              <span className="w-[34px] shrink-0 text-[#8b929e]">#{p.id}</span>
              <span className="w-[165px] shrink-0 text-[#e5e7eb] truncate">{p.name}</span>
              <span className="w-[24px] shrink-0 text-[#8b929e]">
                {p.rw ? 'W' : 'R'}
                {p.isQueued ? 'Q' : ''}
              </span>
              <span className="text-[#9ca3af] break-all">{p.hex}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
