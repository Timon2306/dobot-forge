import { useState } from 'react';
import { Check, Copy, ShieldAlert, X } from 'lucide-react';
import type { ApiError } from '../types/dobot';

interface LinuxPermissionBannerProps {
  error: ApiError;
  onDismiss: () => void;
}

function CopyCmd({ cmd }: { cmd: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div className="flex items-center gap-1.5 bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-2 py-0.5">
      <code className="font-mono text-[11px] text-[#e5e7eb] select-all">{cmd}</code>
      <button
        type="button"
        onClick={() => void handleCopy()}
        className="text-[#8b929e] hover:text-[#f59e0b]"
        title="Copy command"
      >
        {copied ? (
          <Check className="w-3 h-3 text-[#16a34a]" strokeWidth={1.5} />
        ) : (
          <Copy className="w-3 h-3" strokeWidth={1.5} />
        )}
      </button>
    </div>
  );
}

export function LinuxPermissionBanner({ error, onDismiss }: LinuxPermissionBannerProps) {
  const port = error.port || '/dev/ttyUSB0';
  const isPerm = error.code === 'PERMISSION_DENIED';

  return (
    <div className="shrink-0 bg-[#1c1f24] border-b border-[#dc2626] px-3 py-1.5 flex items-center justify-between gap-3">
      <div className="flex items-center gap-2 min-w-0 flex-wrap">
        <ShieldAlert className="w-4 h-4 text-[#dc2626] shrink-0" strokeWidth={1.5} />
        {isPerm ? (
          <>
            <span className="text-[11px] font-medium text-[#e5e7eb]">
              Serial permission denied ({port}). Quick fix or permanent group access:
            </span>
            <CopyCmd cmd={`sudo chmod 666 ${port}`} />
            <CopyCmd cmd="sudo usermod -aG uucp,dialout $USER" />
          </>
        ) : (
          <span className="text-[11px] text-[#e5e7eb] truncate">
            <span className="font-mono text-[#f87171] mr-1.5">[{error.code}]</span>
            {error.message}
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="text-[#8b929e] hover:text-[#e5e7eb] shrink-0"
        title="Dismiss"
      >
        <X className="w-3.5 h-3.5" strokeWidth={1.5} />
      </button>
    </div>
  );
}
