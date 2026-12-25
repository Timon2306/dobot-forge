import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { buildShapeTemplateSource } from './lib/shapeTemplates';
import { parseSvgToVectors } from './lib/svgParser';
import { parseApiError, tauriApi } from './lib/tauriApi';
import {
  buildTextVectorSource,
  loadCustomFontFile,
  parseFontBytes,
  type LoadedFont,
} from './lib/textToVectors';
import { buildSceneToolpath } from './lib/toolpathGenerator';
import { checkForUpdates, type UpdateInfo } from './lib/updateChecker';
import { computeBounds, DEFAULT_WORKSPACE } from './lib/workspace';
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
  Point2D,
  Polyline,
  SceneItem,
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

const INITIAL_HATCH: HatchConfig = {
  enabled: false,
  stepMm: 1.0,
  angleDeg: 45,
  keepOutline: true,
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
  mode: 'centerline',
  threshold: 185,
  contrast: 1.1,
  invert: false,
  adaptive: true,
  resolutionPx: 700,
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
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceConfig>(DEFAULT_WORKSPACE);

  // Silently check GitHub Releases once on startup (fails gracefully when offline)
  useEffect(() => {
    void checkForUpdates()
      .then((info) => setUpdateInfo(info))
      .catch(() => {});
  }, []);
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

  // Multi-object scene state
  const nextIdRef = useRef(1);
  const makeId = () => `obj-${nextIdRef.current++}`;
  const [items, setItems] = useState<SceneItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const clipboardRef = useRef<SceneItem | null>(null);
  const autosaveLoadedRef = useRef(false);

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

  const [toleranceMm, setToleranceMm] = useState(0.25);
  const [optimizePath, setOptimizePath] = useState(true);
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

  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedId) ?? null,
    [items, selectedId],
  );

  const source = selectedItem?.source ?? null;
  const transform = selectedItem?.transform ?? INITIAL_TRANSFORM;
  const hatchConfig = selectedItem?.hatch ?? INITIAL_HATCH;

  const updateSelectedTransform = useCallback(
    (next: Transform2D) => {
      if (!selectedId || isJobLocked) return;
      setItems((prev) =>
        prev.map((it) => (it.id === selectedId ? { ...it, transform: next } : it)),
      );
    },
    [selectedId, isJobLocked],
  );

  const updateSelectedHatch = useCallback(
    (next: HatchConfig) => {
      if (!selectedId || isJobLocked) return;
      setItems((prev) =>
        prev.map((it) => (it.id === selectedId ? { ...it, hatch: next } : it)),
      );
    },
    [selectedId, isJobLocked],
  );

  const computeFitTransform = (src: ImportedVectorSource, offsetIdx = 0): Transform2D => {
    const maxDim = Math.max(src.bounds.width, src.bounds.height, 0.001);
    const targetMax = 75;
    const scale = targetMax / maxDim;
    const shift = offsetIdx * 14;
    return {
      x: 225 - Math.min(40, shift * 0.4),
      y: Math.max(-70, Math.min(70, -shift * 0.6)),
      width: Number((src.bounds.width * scale).toFixed(2)),
      height: Number((src.bounds.height * scale).toFixed(2)),
      angleDeg: 0,
      lockAspect: true,
    };
  };

  const addItemFromSource = useCallback(
    (src: ImportedVectorSource, explicitTransform?: Transform2D, explicitHatch?: HatchConfig) => {
      const id = makeId();
      const newItem: SceneItem = {
        id,
        source: src,
        transform: explicitTransform ?? computeFitTransform(src, items.length),
        hatch: explicitHatch ?? { ...INITIAL_HATCH },
      };
      setItems((prev) => [...prev, newItem]);
      setSelectedId(id);
      return id;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items.length],
  );

  const duplicateItem = useCallback(
    (id: string) => {
      if (isJobLocked) return;
      setItems((prev) => {
        const orig = prev.find((it) => it.id === id);
        if (!orig) return prev;
        const newId = makeId();
        const copy: SceneItem = {
          ...orig,
          id: newId,
          transform: {
            ...orig.transform,
            x: Number((orig.transform.x - 10).toFixed(1)),
            y: Number((orig.transform.y - 16).toFixed(1)),
          },
          hatch: { ...orig.hatch },
        };
        setSelectedId(newId);
        return [...prev, copy];
      });
    },
    [isJobLocked],
  );

  const toggleSkipDraw = useCallback((id: string) => {
    setItems((prev) =>
      prev.map((it) => (it.id === id ? { ...it, skipDraw: !it.skipDraw } : it)),
    );
  }, []);

  const handleGridFill = useCallback(
    (id: string, cols: number, rows: number, gapMm: number) => {
      if (isJobLocked) return;
      setItems((prev) => {
        const orig = prev.find((it) => it.id === id);
        if (!orig) return prev;
        const stepY = orig.transform.width + gapMm;
        const stepX = orig.transform.height + gapMm;
        const created: SceneItem[] = [];
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            if (r === 0 && c === 0) continue; // keep original in place
            created.push({
              ...orig,
              id: makeId(),
              transform: {
                ...orig.transform,
                x: Number((orig.transform.x - r * stepX).toFixed(2)),
                y: Number((orig.transform.y - c * stepY).toFixed(2)),
              },
              hatch: { ...orig.hatch },
            });
          }
        }
        return [...prev, ...created];
      });
    },
    [isJobLocked],
  );

  const handleSaveProject = () => {
    const project = {
      format: 'dobot-forge-project',
      version: 1,
      items,
      paper,
      workspace,
      tool,
      zCal,
      laserConfig,
      motion,
      optimizePath,
    };
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dobot-project-${new Date().toISOString().slice(0, 10)}.dfg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleOpenProject = (file: File) => {
    if (isJobLocked) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result ?? '')) as {
          format?: string;
          items?: SceneItem[];
          paper?: PaperOverlayConfig;
          workspace?: WorkspaceConfig;
          tool?: ToolType;
          zCal?: ZCalibration;
          laserConfig?: LaserConfig;
          motion?: MotionParams;
          optimizePath?: boolean;
        };
        if (data.format !== 'dobot-forge-project' || !Array.isArray(data.items)) {
          throw new Error('Invalid .dfg project file');
        }
        setItems(data.items);
        setSelectedId(data.items[0]?.id ?? null);
        if (data.paper) setPaper({ ...INITIAL_PAPER, ...data.paper });
        if (data.workspace) setWorkspace(data.workspace);
        if (data.tool) setTool(data.tool);
        if (data.zCal) setZCal(data.zCal);
        if (data.laserConfig) setLaserConfig(data.laserConfig);
        if (data.motion) setMotion(data.motion);
        if (typeof data.optimizePath === 'boolean') setOptimizePath(data.optimizePath);
        setActiveError(null);
      } catch (e) {
        setActiveError(parseApiError(e));
      }
    };
    reader.readAsText(file);
  };

  const deleteItem = useCallback(
    (id: string) => {
      if (isJobLocked) return;
      setItems((prev) => {
        const next = prev.filter((it) => it.id !== id);
        setSelectedId((curr) => (curr === id ? next[next.length - 1]?.id ?? null : curr));
        return next;
      });
    },
    [isJobLocked],
  );

  // Copy / Paste / Duplicate / Delete keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isJobLocked) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'c' && selectedItem) {
        clipboardRef.current = {
          ...selectedItem,
          transform: { ...selectedItem.transform },
          hatch: { ...selectedItem.hatch },
        };
      } else if (mod && e.key.toLowerCase() === 'v' && clipboardRef.current) {
        e.preventDefault();
        const base = clipboardRef.current;
        const newId = makeId();
        const nextTransform: Transform2D = {
          ...base.transform,
          x: Number((base.transform.x - 10).toFixed(1)),
          y: Number((base.transform.y - 18).toFixed(1)),
        };
        // Advance clipboard offset so pressing Ctrl+V 5 times lays them out in a row
        clipboardRef.current = { ...base, transform: nextTransform };
        setItems((prev) => [
          ...prev,
          { ...base, id: newId, transform: nextTransform, hatch: { ...base.hatch } },
        ]);
        setSelectedId(newId);
      } else if (mod && e.key.toLowerCase() === 'd' && selectedId) {
        e.preventDefault();
        duplicateItem(selectedId);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        e.preventDefault();
        deleteItem(selectedId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isJobLocked, selectedItem, selectedId, duplicateItem, deleteItem]);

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

  // Restore last session automatically on startup
  useEffect(() => {
    void tauriApi
      .loadAutosave()
      .then((raw) => {
        if (!raw) return;
        const data = JSON.parse(raw) as {
          format?: string;
          items?: SceneItem[];
          paper?: PaperOverlayConfig;
          workspace?: WorkspaceConfig;
          tool?: ToolType;
          zCal?: ZCalibration;
          laserConfig?: LaserConfig;
          motion?: MotionParams;
          optimizePath?: boolean;
        };
        if (data.format !== 'dobot-forge-project') return;
        if (Array.isArray(data.items) && data.items.length > 0) {
          setItems(data.items);
          setSelectedId(data.items[0].id);
        }
        if (data.paper) setPaper({ ...INITIAL_PAPER, ...data.paper });
        if (data.workspace) setWorkspace(data.workspace);
        if (data.tool) setTool(data.tool);
        if (data.zCal) setZCal(data.zCal);
        if (data.laserConfig) setLaserConfig(data.laserConfig);
        if (data.motion) setMotion(data.motion);
        if (typeof data.optimizePath === 'boolean') setOptimizePath(data.optimizePath);
      })
      .catch(() => {})
      .finally(() => {
        autosaveLoadedRef.current = true;
      });
  }, []);

  // Debounced autosave of current session to <app_data_dir>/autosave.dfg
  useEffect(() => {
    if (!autosaveLoadedRef.current) return;
    const timer = window.setTimeout(() => {
      const payload = {
        format: 'dobot-forge-project',
        version: 1,
        items,
        paper,
        workspace,
        tool,
        zCal,
        laserConfig,
        motion,
        optimizePath,
      };
      void tauriApi.saveAutosave(JSON.stringify(payload)).catch(() => {});
    }, 600);
    return () => window.clearTimeout(timer);
  }, [items, paper, workspace, tool, zCal, laserConfig, motion, optimizePath]);

  // Suppress native browser/WebView2 right-click menu outside text inputs
  useEffect(() => {
    const onCtx = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
    };
    window.addEventListener('contextmenu', onCtx, { capture: true });
    return () => window.removeEventListener('contextmenu', onCtx, { capture: true });
  }, []);

  const handleEStop = useCallback(() => {
    void tauriApi.estop().catch((e) => setActiveError(parseApiError(e)));
    setConnStatus((prev) => ({ ...prev, estopped: true }));
  }, []);

  useEStopHotkey(handleEStop);

  // Live-update selected text item when editing text controls
  useEffect(() => {
    if (isJobLocked || sourceMode !== 'text' || !selectedId || selectedItem?.source.kind !== 'text') {
      return;
    }
    try {
      const updated = buildTextVectorSource(textConfig, customFont, toleranceMm);
      if (!updated) return;
      setItems((prev) =>
        prev.map((it) =>
          it.id === selectedId
            ? {
                ...it,
                source: updated,
                transform: {
                  ...it.transform,
                  width: Number(updated.bounds.width.toFixed(2)),
                  height: Number(updated.bounds.height.toFixed(2)),
                },
              }
            : it,
        ),
      );
    } catch {
      // ignore incomplete font state
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textConfig, customFont, toleranceMm]);

  // Update active raster image item when sliders change
  useEffect(() => {
    if (!loadedImage || !selectedId || selectedItem?.source.kind !== 'image') return;
    try {
      const traced = traceImageToVectors(loadedImage, imageConfig);
      setItems((prev) =>
        prev.map((it) => (it.id === selectedId ? { ...it, source: traced } : it)),
      );
      setActiveError(null);
    } catch (e) {
      setActiveError(parseApiError(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageConfig]);

  const handleImportFile = async (file: File) => {
    if (isJobLocked) return;
    const lower = file.name.toLowerCase();
    setSourceMode('file');

    if (/\.(png|jpe?g|bmp|webp)$/.test(lower)) {
      try {
        setRawFileText(null);
        const img = await loadImageFile(file);
        setLoadedImage(img);
        const traced = traceImageToVectors(img, imageConfig);
        addItemFromSource(traced);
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
      try {
        const parsed = lower.endsWith('.svg')
          ? parseSvgToVectors(text, file.name, toleranceMm)
          : parseGcodeToVectors(text, file.name);
        addItemFromSource(parsed);
        setActiveError(null);
      } catch (e) {
        setActiveError(parseApiError(e));
      }
    };
    reader.readAsText(file);
  };

  const handleCommitTextItem = () => {
    if (isJobLocked) return;
    try {
      const src = buildTextVectorSource(textConfig, customFont, toleranceMm);
      if (!src) return;
      const tr: Transform2D = {
        x: 225,
        y: 0,
        width: Number(src.bounds.width.toFixed(2)),
        height: Number(src.bounds.height.toFixed(2)),
        angleDeg: 0,
        lockAspect: true,
      };
      addItemFromSource(src, tr);
      setActiveError(null);
    } catch (e) {
      setActiveError(parseApiError(e));
    }
  };

  const handleAddFreehandDrawing = (strokes: Point2D[][]) => {
    if (isJobLocked || strokes.length === 0) return;
    // Convert world points (worldX up, worldY left) into local upright coords (lx = -worldY, ly = worldX)
    const raw: Polyline[] = strokes
      .filter((s) => s.length >= 2)
      .map((s) => ({
        points: s.map((p) => ({ x: -p.y, y: p.x })),
        closed: false,
        source: 'outline',
      }));
    if (raw.length === 0) return;
    const rawBounds = computeBounds(raw);
    const normalized: Polyline[] = raw.map((pl) => ({
      ...pl,
      points: pl.points.map((p) => ({ x: p.x - rawBounds.cx, y: p.y - rawBounds.cy })),
    }));
    const src: ImportedVectorSource = {
      fileName: t.drawDefaultName,
      kind: 'svg',
      polylines: normalized,
      bounds: computeBounds(normalized),
    };
    const tr: Transform2D = {
      x: Number(rawBounds.cy.toFixed(2)),
      y: Number((-rawBounds.cx).toFixed(2)),
      width: Number(Math.max(1, rawBounds.width).toFixed(2)),
      height: Number(Math.max(1, rawBounds.height).toFixed(2)),
      angleDeg: 0,
      lockAspect: true,
    };
    addItemFromSource(src, tr);
  };

  const handleAddShapeTemplate = (shapeId: string) => {
    if (isJobLocked) return;
    const src = buildShapeTemplateSource(shapeId, language);
    if (!src) return;
    const tr: Transform2D = {
      x: 225,
      y: 0,
      width: Number(src.bounds.width.toFixed(2)),
      height: Number(src.bounds.height.toFixed(2)),
      angleDeg: 0,
      lockAspect: true,
    };
    addItemFromSource(src, tr);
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
    if (
      rawFileText &&
      rawFileText.name.toLowerCase().endsWith('.svg') &&
      selectedId &&
      selectedItem?.source.kind === 'svg'
    ) {
      try {
        const parsed = parseSvgToVectors(rawFileText.text, rawFileText.name, tol);
        setItems((prev) =>
          prev.map((it) => (it.id === selectedId ? { ...it, source: parsed } : it)),
        );
      } catch {
        // ignore invalid tolerance
      }
    }
  };

  const zPlane = useMemo(() => fitZPlane(paper.customPoints), [paper.customPoints]);

  const toolpath = useMemo(() => {
    if (items.length === 0) {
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
    return buildSceneToolpath({
      items,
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
  }, [items, optimizePath, workspace, tool, zCal, paper.autoLevelZ, zPlane, laserConfig, motion.xyzVel, motion.velocityRatio, motion.xyzAcc, motion.accelerationRatio]);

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
    if (!selectedItem || paper.preset === 'none' || isJobLocked) return;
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
      (sheetW * pad) / Math.max(0.001, selectedItem.source.bounds.width),
      (sheetH * pad) / Math.max(0.001, selectedItem.source.bounds.height),
    );
    updateSelectedTransform({
      x: Number(cx.toFixed(1)),
      y: Number(cy.toFixed(1)),
      width: Number((selectedItem.source.bounds.width * scale).toFixed(2)),
      height: Number((selectedItem.source.bounds.height * scale).toFixed(2)),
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
        updateInfo={updateInfo}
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
              items={items}
              selectedId={selectedId}
              onSelectItem={setSelectedId}
              onToggleSkipDraw={toggleSkipDraw}
              onDuplicateItem={duplicateItem}
              onDeleteItem={deleteItem}
              onAddFreehandDrawing={handleAddFreehandDrawing}
              segments={toolpath.segments}
              rapids={toolpath.rapids}
              hasSource={selectedItem !== null}
              locked={isJobLocked}
              transform={transform}
              onTransformChange={updateSelectedTransform}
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
            language={language}
            connected={effectiveStatus.connected}
            estopped={effectiveStatus.estopped}
            tool={tool}
            sourceMode={sourceMode}
            onSourceModeChange={setSourceMode}
            source={source}
            items={items}
            selectedId={selectedId}
            onSelectItem={setSelectedId}
            onToggleSkipDraw={toggleSkipDraw}
            onDuplicateItem={duplicateItem}
            onDeleteItem={deleteItem}
            onGridFill={handleGridFill}
            onSaveProject={handleSaveProject}
            onOpenProject={handleOpenProject}
            onCommitTextItem={handleCommitTextItem}
            onAddShapeTemplate={handleAddShapeTemplate}
            onImportFile={(f) => void handleImportFile(f)}
            onClearSource={() => {
              if (selectedId) deleteItem(selectedId);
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
            onTransformChange={updateSelectedTransform}
            onCenterTransform={() =>
              updateSelectedTransform({ ...transform, x: 225, y: 0 })
            }
            laserConfig={laserConfig}
            onLaserConfigChange={setLaserConfig}
            hatchConfig={hatchConfig}
            onHatchConfigChange={updateSelectedHatch}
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
          updateInfo={updateInfo}
          onUpdateInfo={setUpdateInfo}
        />
      )}
    </div>
  );
}

export default App;
