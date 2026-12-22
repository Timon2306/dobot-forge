import { useCallback, useEffect, useMemo, useState } from 'react';
import { CadCanvas } from './components/CadCanvas';
import { FirmwareView } from './components/FirmwareView';
import { LeftPanel } from './components/LeftPanel';
import { LinuxPermissionBanner } from './components/LinuxPermissionBanner';
import { PacketConsole } from './components/PacketConsole';
import { RightPanel } from './components/RightPanel';
import { TopBar, type ActiveTab } from './components/TopBar';
import { useDobotTelemetry } from './hooks/useDobotTelemetry';
import { useEStopHotkey } from './hooks/useEStopHotkey';
import { parseGcodeToVectors } from './lib/gcodeParser';
import { parseSvgToVectors } from './lib/svgParser';
import { parseApiError, tauriApi } from './lib/tauriApi';
import { buildToolpath } from './lib/toolpathGenerator';
import { DEFAULT_WORKSPACE } from './lib/workspace';
import type {
  ApiError,
  ConnectionStatus,
  LaserConfig,
  MotionParams,
  PortInfo,
  ToolType,
  ZCalibration,
} from './types/dobot';
import type {
  HatchConfig,
  ImportedVectorSource,
  Transform2D,
} from './types/geometry';

const INITIAL_TRANSFORM: Transform2D = {
  x: 225,
  y: 0,
  width: 80,
  height: 80,
  angleDeg: 0,
  lockAspect: true,
};

export function App() {
  const [ports, setPorts] = useState<PortInfo[]>([]);
  const [selectedPort, setSelectedPort] = useState('');
  const [mockMode, setMockMode] = useState(true);
  const [connStatus, setConnStatus] = useState<ConnectionStatus>({
    connected: false,
    isMock: false,
    port: null,
    estopped: false,
  });
  const [activeError, setActiveError] = useState<ApiError | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('vector');
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [logPaused, setLogPaused] = useState(false);

  const [tool, setTool] = useState<ToolType>('laser');
  const [zCal, setZCal] = useState<ZCalibration>({ workZ: 0, penLiftZ: 5 });
  const [laserConfig, setLaserConfig] = useState<LaserConfig>({
    mode: 'digital',
    pwmPin: 4,
    pwmFrequency: 1000,
    pwmDutyPercent: 50,
    safeTravelZEnabled: false,
    safeTravelZ: 20,
    pulseDurationMs: 250,
  });
  const [motion, setMotion] = useState<MotionParams>({
    velocityRatio: 50,
    accelerationRatio: 50,
    xyzVel: 100,
    xyzAcc: 150,
    rVel: 100,
    rAcc: 150,
    jumpHeight: 20,
    zLimit: 120,
  });

  const [rawFileText, setRawFileText] = useState<{ text: string; name: string } | null>(null);
  const [source, setSource] = useState<ImportedVectorSource | null>(null);
  const [toleranceMm, setToleranceMm] = useState(0.25);
  const [optimizePath, setOptimizePath] = useState(true);
  const [transform, setTransform] = useState<Transform2D>(INITIAL_TRANSFORM);
  const [hatchConfig, setHatchConfig] = useState<HatchConfig>({
    enabled: false,
    stepMm: 1.0,
    angleDeg: 45,
    keepOutline: true,
  });

  const { pose, alarms, queueStatus, jobProgress, packets, clearPackets } =
    useDobotTelemetry(logPaused);

  // Keep top-level connection status synced with telemetry stream
  const effectiveStatus: ConnectionStatus = {
    connected: queueStatus.connected || connStatus.connected,
    isMock: queueStatus.connected ? queueStatus.isMock : connStatus.isMock,
    port: queueStatus.connected ? queueStatus.port : connStatus.port,
    estopped: queueStatus.estopped || connStatus.estopped,
  };

  const refreshPorts = useCallback(async () => {
    try {
      const list = await tauriApi.listPorts();
      setPorts(list);
      setSelectedPort((prev) => {
        if (prev && list.some((p) => p.path === prev)) return prev;
        return list[0]?.path ?? '';
      });
    } catch (e) {
      setActiveError(parseApiError(e));
    }
  }, []);

  useEffect(() => {
    void refreshPorts();
  }, [refreshPorts]);

  const handleEStop = useCallback(() => {
    void tauriApi.estop().catch((e) => setActiveError(parseApiError(e)));
    setConnStatus((prev) => ({ ...prev, estopped: true }));
  }, []);

  useEStopHotkey(handleEStop);

  const fitSourceTransform = (src: ImportedVectorSource) => {
    const maxDim = Math.max(src.bounds.width, src.bounds.height, 0.001);
    const targetMax = 90;
    const scale = targetMax / maxDim;
    setTransform({
      x: 225,
      y: 0,
      width: Number((src.bounds.width * scale).toFixed(2)),
      height: Number((src.bounds.height * scale).toFixed(2)),
      angleDeg: 0,
      lockAspect: true,
    });
  };

  const parseLoadedFile = useCallback((text: string, name: string, tol: number) => {
    try {
      const lower = name.toLowerCase();
      const parsed = lower.endsWith('.svg')
        ? parseSvgToVectors(text, name, tol)
        : parseGcodeToVectors(text, name);
      setSource(parsed);
      setActiveError(null);
      return parsed;
    } catch (e) {
      setActiveError(parseApiError(e));
      return null;
    }
  }, []);

  const handleImportFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setRawFileText({ text, name: file.name });
      const parsed = parseLoadedFile(text, file.name, toleranceMm);
      if (parsed) fitSourceTransform(parsed);
    };
    reader.readAsText(file);
  };

  const handleToleranceChange = (tol: number) => {
    setToleranceMm(tol);
    if (rawFileText && rawFileText.name.toLowerCase().endsWith('.svg')) {
      parseLoadedFile(rawFileText.text, rawFileText.name, tol);
    }
  };

  const toolpath = useMemo(() => {
    if (!source) {
      return {
        segments: [],
        rapids: [],
        commands: [],
        stats: {
          segmentCount: 0,
          pointCount: 0,
          cutLengthMm: 0,
          rapidLengthMm: 0,
          estimatedSeconds: 0,
          oobSegmentCount: 0,
        },
      };
    }
    const effectiveSpeed = Math.max(10, (motion.xyzVel * motion.velocityRatio) / 100);
    return buildToolpath({
      sourcePolylines: source.polylines,
      sourceBounds: source.bounds,
      transform,
      hatch: hatchConfig,
      optimize: optimizePath,
      workspace: DEFAULT_WORKSPACE,
      tool,
      zCal,
      laser: laserConfig,
      cutSpeedMmS: effectiveSpeed,
      startPos: { x: pose.x, y: pose.y },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, transform, hatchConfig, optimizePath, tool, zCal, laserConfig, motion.xyzVel, motion.velocityRatio]);

  const handleConnect = async () => {
    setActiveError(null);
    try {
      const res = mockMode
        ? await tauriApi.connectMock()
        : await tauriApi.connectSerial(selectedPort);
      setConnStatus(res);
    } catch (e) {
      setActiveError(parseApiError(e));
    }
  };

  const handleDisconnect = async () => {
    try {
      const res = await tauriApi.disconnect();
      setConnStatus(res);
    } catch (e) {
      setActiveError(parseApiError(e));
    }
  };

  const runAction = async (fn: () => Promise<unknown>) => {
    try {
      setActiveError(null);
      await fn();
    } catch (e) {
      setActiveError(parseApiError(e));
    }
  };

  const handleStartJob = () => {
    if (toolpath.commands.length === 0 || toolpath.stats.oobSegmentCount > 0) return;
    const isPwm = tool === 'laser' && laserConfig.mode === 'pwm';
    void runAction(() =>
      tauriApi.startJob(
        toolpath.commands,
        isPwm ? laserConfig.pwmPin : undefined,
        isPwm ? laserConfig.pwmFrequency : undefined,
      ),
    );
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#141619] text-[#e5e7eb]">
      <TopBar
        ports={ports}
        selectedPort={selectedPort}
        onSelectPort={setSelectedPort}
        onRefreshPorts={() => void refreshPorts()}
        mockMode={mockMode}
        onToggleMock={() => setMockMode((v) => !v)}
        status={effectiveStatus}
        onConnect={() => void handleConnect()}
        onDisconnect={() => void handleDisconnect()}
        onHome={() => void runAction(() => tauriApi.home())}
        alarms={alarms}
        onClearAlarms={() => void runAction(() => tauriApi.clearAlarms())}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        consoleOpen={consoleOpen}
        onToggleConsole={() => setConsoleOpen((v) => !v)}
        onEStop={handleEStop}
        onClearEStop={() =>
          void runAction(async () => {
            const res = await tauriApi.clearEstop();
            setConnStatus(res);
          })
        }
      />

      {activeError && (
        <LinuxPermissionBanner error={activeError} onDismiss={() => setActiveError(null)} />
      )}

      {activeTab === 'vector' ? (
        <div className="flex-1 min-h-0 flex overflow-hidden">
          <LeftPanel
            connected={effectiveStatus.connected}
            estopped={effectiveStatus.estopped}
            pose={pose}
            tool={tool}
            onToolChange={setTool}
            zCal={zCal}
            onZCalChange={setZCal}
            laserConfig={laserConfig}
            onPulseLaser={() =>
              void runAction(() =>
                tauriApi.laserPulse({
                  mode: laserConfig.mode,
                  pin: laserConfig.pwmPin,
                  frequency: laserConfig.pwmFrequency,
                  dutyCycle: laserConfig.pwmDutyPercent,
                  durationMs: laserConfig.pulseDurationMs,
                }),
              )
            }
            motion={motion}
            onMotionChange={setMotion}
            onApplyMotion={(next) => void runAction(() => tauriApi.setMotionParams(next))}
            onStep={(dx, dy, dz, dr) => void runAction(() => tauriApi.moveStep(dx, dy, dz, dr))}
            onJogStart={(isJoint, cmd) =>
              void runAction(() => tauriApi.jogStart(isJoint, cmd))
            }
            onJogStop={() => void tauriApi.jogStop().catch(() => {})}
            onSuctionToggle={(on) => void runAction(() => tauriApi.setSuction(on, on))}
            onGripperToggle={(on) => void runAction(() => tauriApi.setGripper(true, on))}
          />

          <div className="flex-1 min-w-0 min-h-0 flex flex-col">
            <CadCanvas
              workspace={DEFAULT_WORKSPACE}
              segments={toolpath.segments}
              rapids={toolpath.rapids}
              hasSource={source !== null}
              transform={transform}
              onTransformChange={setTransform}
              pose={pose}
              laserActive={queueStatus.laserActive}
              activeSegment={
                queueStatus.jobState === 'running' || queueStatus.jobState === 'paused'
                  ? jobProgress.activeSegment
                  : null
              }
              onFileDrop={handleImportFile}
            />

            {consoleOpen && (
              <PacketConsole
                packets={packets}
                paused={logPaused}
                onTogglePause={() => setLogPaused((v) => !v)}
                onClear={clearPackets}
                onClose={() => setConsoleOpen(false)}
              />
            )}
          </div>

          <RightPanel
            connected={effectiveStatus.connected}
            estopped={effectiveStatus.estopped}
            tool={tool}
            source={source}
            onImportFile={handleImportFile}
            onClearSource={() => {
              setSource(null);
              setRawFileText(null);
            }}
            toleranceMm={toleranceMm}
            onToleranceChange={handleToleranceChange}
            optimizePath={optimizePath}
            onOptimizeChange={setOptimizePath}
            transform={transform}
            onTransformChange={setTransform}
            onCenterTransform={() =>
              setTransform((prev) => ({ ...prev, x: 225, y: 0 }))
            }
            laserConfig={laserConfig}
            onLaserConfigChange={setLaserConfig}
            hatchConfig={hatchConfig}
            onHatchConfigChange={setHatchConfig}
            stats={toolpath.stats}
            queueStatus={queueStatus}
            jobProgress={jobProgress}
            onStartJob={handleStartJob}
            onPauseJob={() => void runAction(() => tauriApi.pauseJob())}
            onResumeJob={() => void runAction(() => tauriApi.resumeJob())}
            onStopJob={() => void runAction(() => tauriApi.stopJob())}
          />
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col">
          <FirmwareView />
          {consoleOpen && (
            <PacketConsole
              packets={packets}
              paused={logPaused}
              onTogglePause={() => setLogPaused((v) => !v)}
              onClear={clearPackets}
              onClose={() => setConsoleOpen(false)}
            />
          )}
        </div>
      )}
    </div>
  );
}

export default App;
