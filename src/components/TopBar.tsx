import { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Cpu,
  Home,
  Layers,
  OctagonX,
  Plug,
  RefreshCw,
  RotateCcw,
  Settings,
  Terminal,
  Unplug,
} from 'lucide-react';
import type { Translator } from '../lib/i18n';
import type { UpdateInfo } from '../lib/updateChecker';
import type { AlarmsSnapshot, ConnectionStatus, PortInfo } from '../types/dobot';

export type ActiveTab = 'vector' | 'firmware';

interface TopBarProps {
  t: Translator;
  ports: PortInfo[];
  selectedPort: string;
  onSelectPort: (port: string) => void;
  onRefreshPorts: () => void;
  mockMode: boolean;
  onToggleMock: () => void;
  status: ConnectionStatus;
  onConnect: () => void;
  onDisconnect: () => void;
  onHome: () => void;
  alarms: AlarmsSnapshot;
  onClearAlarms: () => void;
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  consoleOpen: boolean;
  onToggleConsole: () => void;
  onOpenSettings: () => void;
  updateInfo: UpdateInfo | null;
  onEStop: () => void;
  onClearEStop: () => void;
}

export function TopBar(props: TopBarProps) {
  const {
    t,
    ports,
    selectedPort,
    onSelectPort,
    onRefreshPorts,
    mockMode,
    onToggleMock,
    status,
    onConnect,
    onDisconnect,
    onHome,
    alarms,
    onClearAlarms,
    activeTab,
    onTabChange,
    consoleOpen,
    onToggleConsole,
    onOpenSettings,
    updateInfo,
    onEStop,
    onClearEStop,
  } = props;

  const [alarmPopover, setAlarmPopover] = useState(false);

  return (
    <header className="h-[40px] shrink-0 bg-[#141619] border-b border-[#262a31] px-2 flex items-center justify-between gap-2 select-none">
      {/* Left: Connection controls */}
      <div className="flex items-center gap-1.5 min-w-0">
        <div className="flex items-center gap-1.5 pr-2 mr-1 border-r border-[#262a31]">
          <span
            className={`w-2 h-2 rounded-full ${
              status.connected ? 'bg-[#16a34a]' : 'bg-[#4b5563]'
            }`}
          />
          <span className="font-mono text-[11px] font-semibold tracking-wider text-[#e5e7eb]">
            dobot-forge
          </span>
        </div>

        <select
          value={selectedPort}
          onChange={(e) => onSelectPort(e.target.value)}
          disabled={status.connected || mockMode}
          aria-label="Serial port"
          className="h-[26px] max-w-[180px] bg-[#1c1f24] border border-[#262a31] rounded-[3px] px-2 text-[11px] font-mono text-[#e5e7eb] disabled:opacity-45 focus:outline-none focus:border-[#f59e0b]"
        >
          {ports.length === 0 ? (
            <option value="">{t.noPorts}</option>
          ) : (
            ports.map((p) => (
              <option key={p.path} value={p.path}>
                {p.path}
                {p.chipLabel ? ` [${p.chipLabel}]` : ''}
              </option>
            ))
          )}
        </select>

        <button
          type="button"
          onClick={onRefreshPorts}
          disabled={status.connected}
          title={t.refreshPorts}
          className="h-[26px] w-[26px] flex items-center justify-center bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] rounded-[3px] text-[#e5e7eb] disabled:opacity-40"
        >
          <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
        </button>

        <button
          type="button"
          onClick={onToggleMock}
          disabled={status.connected}
          className={`h-[26px] px-2 text-[11px] font-mono font-medium border rounded-[3px] disabled:opacity-45 ${
            mockMode
              ? 'bg-[#f59e0b]/15 border-[#f59e0b] text-[#f59e0b]'
              : 'bg-[#1c1f24] border-[#262a31] text-[#8b929e] hover:text-[#e5e7eb]'
          }`}
        >
          MOCK
        </button>

        {!status.connected ? (
          <button
            type="button"
            onClick={onConnect}
            disabled={!mockMode && !selectedPort}
            className="h-[26px] px-2.5 flex items-center gap-1.5 bg-[#1c1f24] hover:bg-[#252930] border border-[#363c46] rounded-[3px] text-[11px] font-medium text-[#e5e7eb] disabled:opacity-40"
          >
            <Plug className="w-3.5 h-3.5" strokeWidth={1.5} />
            {t.connect}
          </button>
        ) : (
          <button
            type="button"
            onClick={onDisconnect}
            className="h-[26px] px-2.5 flex items-center gap-1.5 bg-[#1c1f24] hover:bg-[#252930] border border-[#16a34a]/70 rounded-[3px] text-[11px] font-medium text-[#16a34a]"
          >
            <Unplug className="w-3.5 h-3.5" strokeWidth={1.5} />
            {status.isMock ? t.mockOn : t.disconnect}
          </button>
        )}

        <div className="h-4 w-px bg-[#262a31] mx-0.5" />

        <button
          type="button"
          onClick={onHome}
          disabled={!status.connected || status.estopped}
          className="h-[26px] px-2 flex items-center gap-1 bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] rounded-[3px] text-[11px] text-[#e5e7eb] disabled:opacity-40"
          title="SetHOMECmd (ID 31)"
        >
          <Home className="w-3.5 h-3.5" strokeWidth={1.5} />
          {t.home}
        </button>

        <div className="relative">
          <button
            type="button"
            onClick={() => {
              if (alarms.active.length > 0) setAlarmPopover((v) => !v);
              else onClearAlarms();
            }}
            disabled={!status.connected}
            className={`h-[26px] px-2 flex items-center gap-1 border rounded-[3px] text-[11px] disabled:opacity-40 ${
              alarms.active.length > 0
                ? 'bg-[#dc2626]/15 border-[#dc2626] text-[#f87171]'
                : 'bg-[#1c1f24] hover:bg-[#252930] border-[#262a31] text-[#8b929e] hover:text-[#e5e7eb]'
            }`}
            title="Get/Clear Alarms (ID 20/21)"
          >
            <AlertTriangle className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>{t.alarms}</span>
            {alarms.active.length > 0 && (
              <span className="font-mono tabular-nums px-1 bg-[#dc2626] text-white rounded-[2px] text-[10px]">
                {alarms.active.length}
              </span>
            )}
          </button>

          {alarmPopover && alarms.active.length > 0 && (
            <div className="absolute left-0 top-[30px] z-50 w-[280px] bg-[#141619] border border-[#363c46] rounded-[3px] p-2">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-medium text-[#e5e7eb]">{t.activeAlarms}</span>
                <button
                  type="button"
                  onClick={() => {
                    onClearAlarms();
                    setAlarmPopover(false);
                  }}
                  className="px-2 py-0.5 bg-[#dc2626] text-white text-[10px] rounded-[2px]"
                >
                  {t.clearAll}
                </button>
              </div>
              <ul className="space-y-1 max-h-[140px] overflow-y-auto mb-1.5">
                {alarms.active.map((a) => (
                  <li key={a.code} className="text-[11px] flex gap-1.5">
                    <span className="font-mono text-[#f87171]">{a.hexCode}</span>
                    <span className="text-[#e5e7eb] truncate">{a.name}</span>
                  </li>
                ))}
              </ul>
              <div className="text-[10px] font-mono text-[#8b929e] break-all border-t border-[#262a31] pt-1">
                RAW: {alarms.rawHex}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Center: Navigation Tabs */}
      <nav className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => onTabChange('vector')}
          className={`h-[26px] px-2.5 flex items-center gap-1.5 border rounded-[3px] text-[11px] font-medium ${
            activeTab === 'vector'
              ? 'bg-[#1c1f24] border-[#f59e0b] text-[#f59e0b]'
              : 'bg-transparent border-transparent text-[#8b929e] hover:text-[#e5e7eb] hover:bg-[#1c1f24]'
          }`}
        >
          <Layers className="w-3.5 h-3.5" strokeWidth={1.5} />
          {t.tabVector}
        </button>
        <button
          type="button"
          onClick={() => onTabChange('firmware')}
          className={`h-[26px] px-2.5 flex items-center gap-1.5 border rounded-[3px] text-[11px] font-medium ${
            activeTab === 'firmware'
              ? 'bg-[#1c1f24] border-[#f59e0b] text-[#f59e0b]'
              : 'bg-transparent border-transparent text-[#8b929e] hover:text-[#e5e7eb] hover:bg-[#1c1f24]'
          }`}
        >
          <Cpu className="w-3.5 h-3.5" strokeWidth={1.5} />
          {t.tabFirmware}
        </button>
      </nav>

      {/* Right: Update badge, Console, Settings & E-STOP */}
      <div className="flex items-center gap-1.5 shrink-0">
        {updateInfo?.hasUpdate && (
          <a
            href={updateInfo.releaseUrl}
            target="_blank"
            rel="noreferrer"
            className="h-[26px] px-2 flex items-center gap-1 bg-[#f59e0b]/15 hover:bg-[#f59e0b]/25 border border-[#f59e0b] rounded-[3px] text-[10px] font-mono text-[#f59e0b]"
          >
            {t.updateAvailable.replace('{v}', updateInfo.latestVersion)}
            <ArrowUpRight className="w-3 h-3" strokeWidth={1.5} />
          </a>
        )}
        <button
          type="button"
          onClick={onToggleConsole}
          className={`h-[26px] px-2 flex items-center gap-1.5 border rounded-[3px] text-[11px] ${
            consoleOpen
              ? 'bg-[#1c1f24] border-[#f59e0b] text-[#f59e0b]'
              : 'bg-[#1c1f24] border-[#262a31] text-[#8b929e] hover:text-[#e5e7eb]'
          }`}
        >
          <Terminal className="w-3.5 h-3.5" strokeWidth={1.5} />
          {t.console}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title={t.settings}
          className="h-[26px] w-[26px] flex items-center justify-center bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] rounded-[3px] text-[#8b929e] hover:text-[#e5e7eb]"
        >
          <Settings className="w-3.5 h-3.5" strokeWidth={1.5} />
        </button>

        {status.estopped && (
          <button
            type="button"
            onClick={onClearEStop}
            className="h-[26px] px-2 flex items-center gap-1 bg-[#1c1f24] hover:bg-[#252930] border border-[#f59e0b] rounded-[3px] text-[11px] font-medium text-[#f59e0b]"
          >
            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.5} />
            {t.resetEstop}
          </button>
        )}

        <button
          type="button"
          onClick={onEStop}
          className="h-[28px] px-3 flex items-center gap-1.5 bg-[#dc2626] hover:bg-[#b91c1c] border border-[#991b1b] rounded-[3px] text-[11px] font-bold tracking-wide text-white"
        >
          <OctagonX className="w-3.5 h-3.5" strokeWidth={2} />
          <span>E-STOP</span>
          <span className="font-mono text-[10px] font-normal px-1 bg-black/25 rounded-[2px]">
            Space
          </span>
        </button>
      </div>
    </header>
  );
}
