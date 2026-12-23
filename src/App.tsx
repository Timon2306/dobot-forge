import { useCallback, useEffect, useMemo, useState } from 'react';
import { CadCanvas } from './components/CadCanvas';
import { FirmwareView } from './components/FirmwareView';
import { LeftPanel } from './components/LeftPanel';
import { LinuxPermissionBanner } from './components/LinuxPermissionBanner';
import { PacketConsole } from './components/PacketConsole';
import { RightPanel, type SourceMode } from './components/RightPanel';
import { SettingsModal } from './components/SettingsModal';
import { TopBar, type ActiveTab } from './components/TopBar';
import { useDobotTelemetry } from './hooks/useDobotTelemetry';
import { useEStopHotkey } from './hooks/useEStopHotkey';
import { fitZPlane } from './lib/bedLeveling';
import { parseGcodeToVectors } from './lib/gcodeParser';
import { getTranslations, type Language } from './lib/i18n';
import { loadImageFile, traceImageToVectors, type LoadedImage } from './lib/imageToVectors';
import { parseSvgToVectors } from './lib/svgParser';
import { parseApiError, tauriApi } from './lib/tauriApi';
import {
  buildTextVectorSource,
  loadCustomFontFile,
  parseFontBytes,
  type LoadedFont,
} from './lib/textToVectors';
import { buildToolpath } from './lib/toolpathGenerator';
import { DEFAULT_WORKSPACE } from './lib/workspace';
import type {
  ApiError,
  ConnectionStatus,
  LaserConfig,
  MotionParams,
  PortInfo,
  ToolType,
  UserFontInfo,
  ZCalibration,
} from './types/dobot';
import type {
  HatchConfig,
  ImageTraceConfig,
  ImportedVectorSource,
  PaperOverlayConfig,
  TextVectorConfig,
  Transform2D,
  WorkspaceConfig,
} from './types/geometry';

const INITIAL_TRANSFORM: Transform2D = {
  x: 225,
  y: 0,
  width: 80,
  height: 80,
  angleDeg: 0,
  lockAspect: true,
};

const INITIAL_PAPER: PaperOverlayConfig = {
  preset: 'a5',
  orientation: 'landscape',
  widthMm: 210,
  heightMm: 148,
  centerX: 225,
  centerY: 0,
  angleDeg: 0,
  customPoints: [],
  autoLevelZ: false,
};

const INITIAL_IMAGE_CFG: ImageTraceConfig = {
  mode: 'contours',
  threshold: 140,
  contrast: 1.1,
  invert: false,
  resolutionPx: 140,
  hatchSpacingMm: 1.2,
  hatchAngleDeg: 45,
};

const INITIAL_TEXT_CFG: TextVectorConfig = {
  content: 'Привет!\ndobot-forge',
  style: 'mono',
  letterHeightMm: 14,
  letterSpacing: 0.22,
  lineSpacing: 1.45,
  align: 'center',
};

function loadSavedLang(): Language {
  try {
    const v = localStorage.getItem('dobot-forge:lang');
    if (v === 'ru' || v === 'en') return v;
  } catch {
    // ignore
  }
  return 'ru';
}

function loadSavedPaper(): PaperOverlayConfig {
  try {
    const raw = localStorage.getItem('dobot-forge:paper');
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PaperOverlayConfig>;
      if (parsed && typeof parsed.preset === 'string') {
        return {
          ...INITIAL_PAPER,
          ...parsed,
          customPoints: Array.isArray(parsed.customPoints) ? parsed.customPoints : [],
        };
      }
    }
  } catch {
    // ignore
  }
  return INITIAL_PAPER;
}

export function App() {
  const [language, setLanguage] = useState<Language>(loadSavedLang);
  const [showDimensions, setShowDimensions] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [workspace, setWorkspace] = useState<WorkspaceConfig>(DEFAULT_WORKSPACE);
  const [paper, setPaper] = useState<PaperOverlayConfig>(loadSavedPaper);

  useEffect(() => {
    try {
      localStorage.setItem('dobot-forge:paper', JSON.stringify(paper));
    } catch {
      // ignore
    }
  }, [paper]);

  const t = useMemo(() => getTranslations(language), [language]);

  const handleLanguageChange = (lang: Language) => {
    setLanguage(lang);
    try {
      localStorage.setItem('dobot-forge:lang', lang);
    } catch {
      // ignore
    }
  };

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

  const [sourceMode, setSourceMode] = useState<SourceMode>('file');
  const [rawFileText, setRawFileText] = useState<{ text: string; name: string } | null>(null);
  const [loadedImage, setLoadedImage] = useState<LoadedImage | null>(null);
  const [imageConfig, setImageConfig] = useState<ImageTraceConfig>(INITIAL_IMAGE_CFG);
  const [textConfig, setTextConfig] = useState<TextVectorConfig>(INITIAL_TEXT_CFG);
  const [customFont, setCustomFont] = useState<LoadedFont | null>(null);
  const [savedFonts, setSavedFonts] = useState<UserFontInfo[]>([]);
  const [activeFontFile, setActiveFontFile] = useState<string | null>(() => {
    try {
      return localStorage.getItem('dobot-forge:lastFont');
    } catch {
      return null;
    }
  });

  const loadSavedFontByName = useCallback(async (fileName: string) => {
    try {
      const bytes = await tauriApi.readUserFont(fileName);
      const font = parseFontBytes(new Uint8Array(bytes).buffer);
      setCustomFont(font);
      setActiveFontFile(fileName);
      try {
        localStorage.setItem('dobot-forge:lastFont', fileName);
      } catch {
        // ignore
      }
    } catch (e) {
      setActiveError(parseApiError(e));
    }
  }, []);

  useEffect(() => {
    void tauriApi
      .listUserFonts()
      .then((list) => {
        setSavedFonts(list);
        if (list.length === 0) return;
        const preferred =
          activeFontFile && list.some((f) => f.fileName === activeFontFile)
            ? activeFontFile
            : list[0].fileName;
        void loadSavedFontByName(preferred);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [fileSource, setFileSource] = useState<ImportedVectorSource | null>(null);
  const [toleranceMm, setToleranceMm] = useState(0.25);
  const [optimizePath, setOptimizePath] = useState(true);
  const [transform, setTransform] = useState<Transform2D>(INITIAL_TRANSFORM);
  const [hatchConfig, setHatchConfig] = useState<HatchConfig>({
    enabled: false,
    stepMm: 1.0,
    angleDeg: 45,
    keepOutline: true,
  });

  const textSource = useMemo(() => {
    if (sourceMode !== 'text') return null;
    try {
      return buildTextVectorSource(textConfig, customFont, toleranceMm);
    } catch {
      return null;
    }
  }, [sourceMode, textConfig, customFont, toleranceMm]);

  const source = sourceMode === 'text' ? textSource : fileSource;

  // Keep transform matched to physical text size when editing text
  useEffect(() => {
    if (sourceMode === 'text' && textSource) {
      setTransform((prev) => ({
        ...prev,
        width: Number(textSource.bounds.width.toFixed(2)),
        height: Number(textSource.bounds.height.toFixed(2)),
      }));
    }
  }, [sourceMode, textSource]);

  const [jobStartMs, setJobStartMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const { pose, alarms, queueStatus, jobProgress, packets, clearPackets } =
    useDobotTelemetry(logPaused);

  const isJobLocked =
    queueStatus.jobState === 'running' || queueStatus.jobState === 'paused';

  useEffect(() => {
    if (queueStatus.jobState === 'running' && jobStartMs === null) {
      setJobStartMs(Date.now());
    } else if (
      queueStatus.jobState === 'idle' ||
      queueStatus.jobState === 'completed' ||
      queueStatus.jobState === 'stopped' ||
      queueStatus.jobState === 'estopped' ||
      queueStatus.jobState === 'error'
    ) {
      setJobStartMs(null);
    }
  }, [queueStatus.jobState, jobStartMs]);

  useEffect(() => {
    if (!isJobLocked) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isJobLocked]);

  const elapsedSeconds =
    jobStartMs !== null ? Math.max(0, (nowMs - jobStartMs) / 1000) : null;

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
      setFileSource(parsed);
      setActiveError(null);
      return parsed;
    } catch (e) {
      setActiveError(parseApiError(e));
      return null;
    }
  }, []);

  // Re-trace raster image whenever sliders change
  useEffect(() => {
    if (!loadedImage) return;
    try {
      const traced = traceImageToVectors(loadedImage, imageConfig);
      setFileSource(traced);
      setActiveError(null);
    } catch (e) {
      setActiveError(parseApiError(e));
    }
  }, [loadedImage, imageConfig]);

  const handleImportFile = async (file: File) => {
    const lower = file.name.toLowerCase();
    setSourceMode('file');

    if (/\.(png|jpe?g|bmp|webp)$/.test(lower)) {
      try {
        setRawFileText(null);
        const img = await loadImageFile(file);
        setLoadedImage(img);
        const traced = traceImageToVectors(img, imageConfig);
        setFileSource(traced);
        fitSourceTransform(traced);
        setActiveError(null);
      } catch (e) {
        setActiveError(parseApiError(e));
      }
      return;
    }

    setLoadedImage(null);
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setRawFileText({ text, name: file.name });
      const parsed = parseLoadedFile(text, file.name, toleranceMm);
      if (parsed) fitSourceTransform(parsed);
    };
    reader.readAsText(file);
  };

  const handleUploadFont = async (file: File) => {
    try {
      const { font, bytes } = await loadCustomFontFile(file);
      const [saved, all] = await tauriApi.saveUserFont(file.name, Array.from(bytes));
      setSavedFonts(all);
      setCustomFont(font);
      setActiveFontFile(saved.fileName);
      setTextConfig((prev) => ({ ...prev, style: 'custom' }));
      try {
        localStorage.setItem('dobot-forge:lastFont', saved.fileName);
      } catch {
        // ignore
      }
      setActiveError(null);
    } catch (e) {
      setActiveError(parseApiError(e));
    }
  };

  const handleDeleteSavedFont = async (fileName: string) => {
    try {
      const all = await tauriApi.deleteUserFont(fileName);
      setSavedFonts(all);
      if (activeFontFile === fileName) {
        if (all.length > 0) {
          void loadSavedFontByName(all[0].fileName);
        } else {
          setCustomFont(null);
          setActiveFontFile(null);
          setTextConfig((prev) => ({ ...prev, style: 'mono' }));
          try {
            localStorage.removeItem('dobot-forge:lastFont');
          } catch {
            // ignore
          }
        }
      }
    } catch (e) {
      setActiveError(parseApiError(e));
    }
  };

  const handleToleranceChange = (tol: number) => {
    setToleranceMm(tol);
    if (rawFileText && rawFileText.name.toLowerCase().endsWith('.svg')) {
      parseLoadedFile(rawFileText.text, rawFileText.name, tol);
    }
  };

  const zPlane = useMemo(() => fitZPlane(paper.customPoints), [paper.customPoints]);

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
    const effectiveAccel = Math.max(40, (motion.xyzAcc * motion.accelerationRatio) / 100);
    return buildToolpath({
      sourcePolylines: source.polylines,
      sourceBounds: source.bounds,
      transform,
      hatch: hatchConfig,
      optimize: optimizePath,
      workspace,
      tool,
      zCal,
      zPlane: paper.autoLevelZ ? zPlane : null,
      laser: laserConfig,
      cutSpeedMmS: effectiveSpeed,
      accelMmS2: effectiveAccel,
      startPos: { x: pose.x, y: pose.y },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, transform, hatchConfig, optimizePath, workspace, tool, zCal, paper.autoLevelZ, zPlane, laserConfig, motion.xyzVel, motion.velocityRatio, motion.xyzAcc, motion.accelerationRatio]);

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
    setJobStartMs(Date.now());
    setNowMs(Date.now());
    const isPwm = tool === 'laser' && laserConfig.mode === 'pwm';
    void runAction(() =>
      tauriApi.startJob(
        toolpath.commands,
        isPwm ? laserConfig.pwmPin : undefined,
        isPwm ? laserConfig.pwmFrequency : undefined,
      ),
    );
  };

  const handleFitToSheet = () => {
    if (!source || paper.preset === 'none') return;
    let cx = paper.centerX;
    let cy = paper.centerY;
    let sheetW = paper.widthMm;
    let sheetH = paper.heightMm;
    let angle = paper.angleDeg;

    if (paper.preset === 'polygon' && paper.customPoints.length >= 2) {
      const xs = paper.customPoints.map((p) => p.x);
      const ys = paper.customPoints.map((p) => p.y);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      cx = (minX + maxX) * 0.5;
      cy = (minY + maxY) * 0.5;
      sheetH = Math.max(10, maxX - minX);
      sheetW = Math.max(10, maxY - minY);
      angle = 0;
    }

    const pad = 0.85;
    const scale = Math.min(
      (sheetW * pad) / Math.max(0.001, source.bounds.width),
      (sheetH * pad) / Math.max(0.001, source.bounds.height),
    );
    setTransform({
      x: Number(cx.toFixed(1)),
      y: Number(cy.toFixed(1)),
      width: Number((source.bounds.width * scale).toFixed(2)),
      height: Number((source.bounds.height * scale).toFixed(2)),
      angleDeg: angle,
      lockAspect: true,
    });
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#141619] text-[#e5e7eb]">
      <TopBar
        t={t}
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
        onOpenSettings={() => setSettingsOpen(true)}
        onEStop={handleEStop}
        onClearEStop={() =>
          void runAction(async () => {
            const res = await tauriApi.clearEstop();
            setConnStatus(res);
          })
        }
      />

      {activeError && (
        <LinuxPermissionBanner t={t} error={activeError} onDismiss={() => setActiveError(null)} />
      )}

      {activeTab === 'vector' ? (
        <div className="flex-1 min-h-0 flex overflow-hidden">
          <LeftPanel
            t={t}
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
              t={t}
              workspace={workspace}
              paper={paper}
              onPaperChange={setPaper}
              zPlane={zPlane}
              showDimensions={showDimensions}
              segments={toolpath.segments}
              rapids={toolpath.rapids}
              hasSource={source !== null}
              locked={isJobLocked}
              transform={transform}
              onTransformChange={setTransform}
              onFitToSheet={handleFitToSheet}
              pose={pose}
              laserActive={queueStatus.laserActive}
              activeSegment={
                queueStatus.jobState === 'running' || queueStatus.jobState === 'paused'
                  ? jobProgress.activeSegment
                  : null
              }
              onFileDrop={(f) => void handleImportFile(f)}
            />

            {consoleOpen && (
              <PacketConsole
                t={t}
                packets={packets}
                paused={logPaused}
                onTogglePause={() => setLogPaused((v) => !v)}
                onClear={clearPackets}
                onClose={() => setConsoleOpen(false)}
              />
            )}
          </div>

          <RightPanel
            t={t}
            connected={effectiveStatus.connected}
            estopped={effectiveStatus.estopped}
            tool={tool}
            sourceMode={sourceMode}
            onSourceModeChange={setSourceMode}
            source={source}
            onImportFile={(f) => void handleImportFile(f)}
            onClearSource={() => {
              if (sourceMode === 'text') {
                setTextConfig((prev) => ({ ...prev, content: '' }));
              } else {
                setFileSource(null);
                setRawFileText(null);
                setLoadedImage(null);
              }
            }}
            toleranceMm={toleranceMm}
            onToleranceChange={handleToleranceChange}
            optimizePath={optimizePath}
            onOptimizeChange={setOptimizePath}
            imageConfig={imageConfig}
            onImageConfigChange={setImageConfig}
            textConfig={textConfig}
            onTextConfigChange={setTextConfig}
            savedFonts={savedFonts}
            activeFontFile={activeFontFile}
            onSelectSavedFont={(name) => void loadSavedFontByName(name)}
            onDeleteSavedFont={(name) => void handleDeleteSavedFont(name)}
            onUploadFont={(f) => void handleUploadFont(f)}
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
            elapsedSeconds={elapsedSeconds}
            onStartJob={handleStartJob}
            onPauseJob={() => void runAction(() => tauriApi.pauseJob())}
            onResumeJob={() => void runAction(() => tauriApi.resumeJob())}
            onStopJob={() => void runAction(() => tauriApi.stopJob())}
          />
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col">
          <FirmwareView t={t} />
          {consoleOpen && (
            <PacketConsole
              t={t}
              packets={packets}
              paused={logPaused}
              onTogglePause={() => setLogPaused((v) => !v)}
              onClear={clearPackets}
              onClose={() => setConsoleOpen(false)}
            />
          )}
        </div>
      )}

      {settingsOpen && (
        <SettingsModal
          t={t}
          language={language}
          onLanguageChange={handleLanguageChange}
          paper={paper}
          onPaperChange={setPaper}
          showDimensions={showDimensions}
          onShowDimensionsChange={setShowDimensions}
          workspace={workspace}
          onWorkspaceChange={setWorkspace}
          laserConfig={laserConfig}
          onLaserConfigChange={setLaserConfig}
          onResetDefaults={() => {
            setWorkspace(DEFAULT_WORKSPACE);
            setPaper(INITIAL_PAPER);
            setShowDimensions(true);
            handleLanguageChange('ru');
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}

export default App;
