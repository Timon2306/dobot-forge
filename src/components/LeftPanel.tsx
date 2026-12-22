import { useEffect, useState } from 'react';
import {
  Crosshair,
  Flame,
  Hand,
  Magnet,
  PenTool,
  RotateCcw,
  RotateCw,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
} from 'lucide-react';
import type { LaserConfig, MotionParams, Pose, ToolType, ZCalibration } from '../types/dobot';

interface LeftPanelProps {
  connected: boolean;
  estopped: boolean;
  pose: Pose;
  tool: ToolType;
  onToolChange: (tool: ToolType) => void;
  zCal: ZCalibration;
  onZCalChange: (next: ZCalibration) => void;
  laserConfig: LaserConfig;
  onPulseLaser: () => void;
  motion: MotionParams;
  onMotionChange: (next: MotionParams) => void;
  onApplyMotion: (next: MotionParams) => void;
  onStep: (dx: number, dy: number, dz: number, dr: number) => void;
  onJogStart: (isJoint: boolean, cmd: number) => void;
  onJogStop: () => void;
  onSuctionToggle: (on: boolean) => void;
  onGripperToggle: (on: boolean) => void;
}

const STEP_OPTIONS = [0.5, 1, 5, 10];

export function LeftPanel(props: LeftPanelProps) {
  const {
    connected,
    estopped,
    pose,
    tool,
    onToolChange,
    zCal,
    onZCalChange,
    laserConfig,
    onPulseLaser,
    motion,
    onMotionChange,
    onApplyMotion,
    onStep,
    onJogStart,
    onJogStop,
    onSuctionToggle,
    onGripperToggle,
  } = props;

  const [jogMode, setJogMode] = useState<'step' | 'hold'>('step');
  const [stepMm, setStepMm] = useState<number>(1);
  const [suctionOn, setSuctionOn] = useState(false);
  const [gripperOn, setGripperOn] = useState(false);
  const [activeJogCmd, setActiveJogCmd] = useState<number>(0);

  const disabled = !connected || estopped;

  // Guarantee continuous JOG stops on window blur / visibility change
  useEffect(() => {
    const stopIfActive = () => {
      if (activeJogCmd !== 0) {
        setActiveJogCmd(0);
        onJogStop();
      }
    };
    window.addEventListener('blur', stopIfActive);
    window.addEventListener('pointerup', stopIfActive);
    window.addEventListener('pointercancel', stopIfActive);
    document.addEventListener('visibilitychange', stopIfActive);
    return () => {
      window.removeEventListener('blur', stopIfActive);
      window.removeEventListener('pointerup', stopIfActive);
      window.removeEventListener('pointercancel', stopIfActive);
      document.removeEventListener('visibilitychange', stopIfActive);
    };
  }, [activeJogCmd, onJogStop]);

  const bindJogButton = (
    cmd: number,
    dx: number,
    dy: number,
    dz: number,
    dr: number,
  ) => {
    if (jogMode === 'step') {
      return {
        onClick: () => onStep(dx * stepMm, dy * stepMm, dz * stepMm, dr * stepMm),
      };
    }
    return {
      onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setActiveJogCmd(cmd);
        onJogStart(false, cmd);
      },
      onPointerUp: () => {
        if (activeJogCmd !== 0) {
          setActiveJogCmd(0);
          onJogStop();
        }
      },
      onPointerCancel: () => {
        setActiveJogCmd(0);
        onJogStop();
      },
    };
  };

  return (
    <aside className="w-[280px] shrink-0 bg-[#141619] border-r border-[#262a31] flex flex-col overflow-y-auto select-none">
      {/* DRO */}
      <section className="p-2.5 border-b border-[#262a31]">
        <div className="flex items-center justify-between mb-1.5">
          <h2 className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e]">
            DRO Coordinates
          </h2>
          <span className="font-mono text-[10px] text-[#8b929e]">mm / deg</span>
        </div>

        <div className="grid grid-cols-2 gap-1 mb-1.5">
          {[
            ['X', pose.x],
            ['Y', pose.y],
            ['Z', pose.z],
            ['R', pose.r],
          ].map(([label, val]) => (
            <div
              key={label as string}
              className="bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-2 py-1 flex items-baseline justify-between"
            >
              <span className="text-[10px] font-mono text-[#8b929e]">{label}</span>
              <span className="font-mono tabular-nums text-[15px] font-semibold text-[#e5e7eb]">
                {(val as number).toFixed(2)}
              </span>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-4 gap-1">
          {[
            ['J1', pose.j1],
            ['J2', pose.j2],
            ['J3', pose.j3],
            ['J4', pose.j4],
          ].map(([label, val]) => (
            <div
              key={label as string}
              className="bg-[#0d0e10] border border-[#262a31] rounded-[2px] px-1.5 py-0.5 flex flex-col"
            >
              <span className="text-[9px] font-mono text-[#8b929e]">{label}</span>
              <span className="font-mono tabular-nums text-[11px] text-[#e5e7eb]">
                {(val as number).toFixed(1)}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Jog Controller */}
      <section className="p-2.5 border-b border-[#262a31]">
        <div className="flex items-center justify-between mb-1.5">
          <h2 className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e]">
            Jog Control
          </h2>
          <div className="flex border border-[#262a31] rounded-[3px] overflow-hidden">
            <button
              type="button"
              onClick={() => setJogMode('step')}
              className={`px-2 py-0.5 text-[10px] font-medium ${
                jogMode === 'step'
                  ? 'bg-[#f59e0b]/20 text-[#f59e0b]'
                  : 'bg-[#1c1f24] text-[#8b929e]'
              }`}
            >
              Step
            </button>
            <button
              type="button"
              onClick={() => setJogMode('hold')}
              className={`px-2 py-0.5 text-[10px] font-medium border-l border-[#262a31] ${
                jogMode === 'hold'
                  ? 'bg-[#f59e0b]/20 text-[#f59e0b]'
                  : 'bg-[#1c1f24] text-[#8b929e]'
              }`}
            >
              Hold
            </button>
          </div>
        </div>

        {jogMode === 'step' && (
          <div className="grid grid-cols-4 gap-1 mb-2">
            {STEP_OPTIONS.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setStepMm(v)}
                className={`h-[22px] font-mono tabular-nums text-[11px] border rounded-[3px] ${
                  stepMm === v
                    ? 'bg-[#f59e0b]/15 border-[#f59e0b] text-[#f59e0b]'
                    : 'bg-[#1c1f24] border-[#262a31] text-[#8b929e] hover:text-[#e5e7eb]'
                }`}
              >
                {v}
              </button>
            ))}
          </div>
        )}

        {/* XY Pad + Z column */}
        <div className="grid grid-cols-4 gap-1 mb-1">
          <div />
          <button
            type="button"
            disabled={disabled}
            {...bindJogButton(1, 1, 0, 0, 0)}
            className={`h-[30px] flex items-center justify-center gap-0.5 border rounded-[3px] font-mono text-[11px] disabled:opacity-35 ${
              activeJogCmd === 1
                ? 'bg-[#f59e0b]/25 border-[#f59e0b] text-[#f59e0b]'
                : 'bg-[#1c1f24] hover:bg-[#252930] border-[#262a31] text-[#e5e7eb]'
            }`}
            title="X+ (Forward)"
          >
            <ArrowUp className="w-3 h-3" strokeWidth={1.5} />
            X+
          </button>
          <div />
          <button
            type="button"
            disabled={disabled}
            {...bindJogButton(5, 0, 0, 1, 0)}
            className={`h-[30px] flex items-center justify-center gap-0.5 border rounded-[3px] font-mono text-[11px] disabled:opacity-35 ${
              activeJogCmd === 5
                ? 'bg-[#f59e0b]/25 border-[#f59e0b] text-[#f59e0b]'
                : 'bg-[#1c1f24] hover:bg-[#252930] border-[#262a31] text-[#e5e7eb]'
            }`}
            title="Z+ (Up)"
          >
            <ArrowUp className="w-3 h-3" strokeWidth={1.5} />
            Z+
          </button>

          <button
            type="button"
            disabled={disabled}
            {...bindJogButton(3, 0, 1, 0, 0)}
            className={`h-[30px] flex items-center justify-center gap-0.5 border rounded-[3px] font-mono text-[11px] disabled:opacity-35 ${
              activeJogCmd === 3
                ? 'bg-[#f59e0b]/25 border-[#f59e0b] text-[#f59e0b]'
                : 'bg-[#1c1f24] hover:bg-[#252930] border-[#262a31] text-[#e5e7eb]'
            }`}
            title="Y+ (Left)"
          >
            <ArrowLeft className="w-3 h-3" strokeWidth={1.5} />
            Y+
          </button>
          <div className="h-[30px] flex items-center justify-center text-[10px] font-mono text-[#8b929e] bg-[#0d0e10] border border-[#262a31] rounded-[3px]">
            XY
          </div>
          <button
            type="button"
            disabled={disabled}
            {...bindJogButton(4, 0, -1, 0, 0)}
            className={`h-[30px] flex items-center justify-center gap-0.5 border rounded-[3px] font-mono text-[11px] disabled:opacity-35 ${
              activeJogCmd === 4
                ? 'bg-[#f59e0b]/25 border-[#f59e0b] text-[#f59e0b]'
                : 'bg-[#1c1f24] hover:bg-[#252930] border-[#262a31] text-[#e5e7eb]'
            }`}
            title="Y- (Right)"
          >
            Y-
            <ArrowRight className="w-3 h-3" strokeWidth={1.5} />
          </button>
          <button
            type="button"
            disabled={disabled}
            {...bindJogButton(6, 0, 0, -1, 0)}
            className={`h-[30px] flex items-center justify-center gap-0.5 border rounded-[3px] font-mono text-[11px] disabled:opacity-35 ${
              activeJogCmd === 6
                ? 'bg-[#f59e0b]/25 border-[#f59e0b] text-[#f59e0b]'
                : 'bg-[#1c1f24] hover:bg-[#252930] border-[#262a31] text-[#e5e7eb]'
            }`}
            title="Z- (Down)"
          >
            <ArrowDown className="w-3 h-3" strokeWidth={1.5} />
            Z-
          </button>

          <button
            type="button"
            disabled={disabled}
            {...bindJogButton(7, 0, 0, 0, 1)}
            className={`h-[30px] flex items-center justify-center gap-0.5 border rounded-[3px] font-mono text-[11px] disabled:opacity-35 ${
              activeJogCmd === 7
                ? 'bg-[#f59e0b]/25 border-[#f59e0b] text-[#f59e0b]'
                : 'bg-[#1c1f24] hover:bg-[#252930] border-[#262a31] text-[#e5e7eb]'
            }`}
            title="R+ (CCW)"
          >
            <RotateCcw className="w-3 h-3" strokeWidth={1.5} />
            R+
          </button>
          <button
            type="button"
            disabled={disabled}
            {...bindJogButton(2, -1, 0, 0, 0)}
            className={`h-[30px] flex items-center justify-center gap-0.5 border rounded-[3px] font-mono text-[11px] disabled:opacity-35 ${
              activeJogCmd === 2
                ? 'bg-[#f59e0b]/25 border-[#f59e0b] text-[#f59e0b]'
                : 'bg-[#1c1f24] hover:bg-[#252930] border-[#262a31] text-[#e5e7eb]'
            }`}
            title="X- (Back)"
          >
            <ArrowDown className="w-3 h-3" strokeWidth={1.5} />
            X-
          </button>
          <button
            type="button"
            disabled={disabled}
            {...bindJogButton(8, 0, 0, 0, -1)}
            className={`h-[30px] flex items-center justify-center gap-0.5 border rounded-[3px] font-mono text-[11px] disabled:opacity-35 ${
              activeJogCmd === 8
                ? 'bg-[#f59e0b]/25 border-[#f59e0b] text-[#f59e0b]'
                : 'bg-[#1c1f24] hover:bg-[#252930] border-[#262a31] text-[#e5e7eb]'
            }`}
            title="R- (CW)"
          >
            R-
            <RotateCw className="w-3 h-3" strokeWidth={1.5} />
          </button>
          <div />
        </div>
      </section>

      {/* End-Effector Tool */}
      <section className="p-2.5 border-b border-[#262a31]">
        <h2 className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e] mb-1.5">
          End-Effector Tool
        </h2>
        <div className="grid grid-cols-2 gap-1">
          {[
            { id: 'pen' as ToolType, label: 'Pen', icon: PenTool },
            { id: 'laser' as ToolType, label: 'Laser (Vec)', icon: Flame },
            { id: 'suction' as ToolType, label: 'Suction', icon: Magnet },
            { id: 'gripper' as ToolType, label: 'Gripper', icon: Hand },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => onToolChange(id)}
              className={`h-[26px] px-2 flex items-center gap-1.5 border rounded-[3px] text-[11px] font-medium ${
                tool === id
                  ? 'bg-[#f59e0b]/15 border-[#f59e0b] text-[#f59e0b]'
                  : 'bg-[#1c1f24] hover:bg-[#252930] border-[#262a31] text-[#8b929e] hover:text-[#e5e7eb]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" strokeWidth={1.5} />
              {label}
            </button>
          ))}
        </div>

        {tool === 'suction' && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              const next = !suctionOn;
              setSuctionOn(next);
              onSuctionToggle(next);
            }}
            className={`mt-1.5 w-full h-[26px] border rounded-[3px] text-[11px] font-medium disabled:opacity-40 ${
              suctionOn
                ? 'bg-[#f59e0b] text-[#0d0e10] border-[#f59e0b]'
                : 'bg-[#1c1f24] text-[#e5e7eb] border-[#262a31]'
            }`}
          >
            Suction Cup: {suctionOn ? 'ON' : 'OFF'}
          </button>
        )}

        {tool === 'gripper' && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              const next = !gripperOn;
              setGripperOn(next);
              onGripperToggle(next);
            }}
            className={`mt-1.5 w-full h-[26px] border rounded-[3px] text-[11px] font-medium disabled:opacity-40 ${
              gripperOn
                ? 'bg-[#f59e0b] text-[#0d0e10] border-[#f59e0b]'
                : 'bg-[#1c1f24] text-[#e5e7eb] border-[#262a31]'
            }`}
          >
            Gripper: {gripperOn ? 'CLOSED' : 'OPEN'}
          </button>
        )}
      </section>

      {/* Z Calibration */}
      <section className="p-2.5 border-b border-[#262a31]">
        <h2 className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e] mb-1.5">
          Z Calibration
        </h2>
        <div className="grid grid-cols-2 gap-1.5 mb-1.5">
          <label className="flex flex-col gap-0.5">
            <span className="text-[10px] text-[#8b929e]">Work Z (mm)</span>
            <input
              type="number"
              step="0.5"
              value={zCal.workZ}
              onChange={(e) => onZCalChange({ ...zCal, workZ: parseFloat(e.target.value) || 0 })}
              className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono tabular-nums text-[11px] text-[#e5e7eb] focus:outline-none focus:border-[#f59e0b]"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[10px] text-[#8b929e]">Pen Lift (mm)</span>
            <input
              type="number"
              step="0.5"
              min="0.5"
              value={zCal.penLiftZ}
              onChange={(e) =>
                onZCalChange({ ...zCal, penLiftZ: Math.max(0.5, parseFloat(e.target.value) || 1) })
              }
              className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono tabular-nums text-[11px] text-[#e5e7eb] focus:outline-none focus:border-[#f59e0b]"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            disabled={!connected}
            onClick={() => onZCalChange({ ...zCal, workZ: Number(pose.z.toFixed(2)) })}
            className="h-[26px] px-2 flex items-center justify-center gap-1 bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] rounded-[3px] text-[11px] text-[#e5e7eb] disabled:opacity-40"
          >
            <Crosshair className="w-3 h-3" strokeWidth={1.5} />
            Set Work Z
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={onPulseLaser}
            className="h-[26px] px-2 flex items-center justify-center gap-1 bg-[#1c1f24] hover:bg-[#252930] border border-[#f59e0b]/60 rounded-[3px] text-[11px] text-[#f59e0b] disabled:opacity-40"
            title={`Emit ${laserConfig.pulseDurationMs}ms focus pulse`}
          >
            <Flame className="w-3 h-3" strokeWidth={1.5} />
            Pulse ({laserConfig.pulseDurationMs}ms)
          </button>
        </div>
      </section>

      {/* Motion Parameters */}
      <section className="p-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-[10px] font-semibold uppercase tracking-wider text-[#8b929e]">
            Speed & Accel
          </h2>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onApplyMotion(motion)}
            className="px-2 py-0.5 bg-[#1c1f24] hover:bg-[#252930] border border-[#262a31] rounded-[2px] text-[10px] text-[#f59e0b] disabled:opacity-40"
          >
            Apply
          </button>
        </div>

        <label className="block">
          <div className="flex justify-between text-[10px] mb-1">
            <span className="text-[#8b929e]">Velocity Ratio</span>
            <span className="font-mono tabular-nums text-[#e5e7eb]">{motion.velocityRatio}%</span>
          </div>
          <input
            type="range"
            min="1"
            max="100"
            value={motion.velocityRatio}
            onChange={(e) => {
              const next = { ...motion, velocityRatio: Number(e.target.value) };
              onMotionChange(next);
            }}
            onPointerUp={() => connected && !estopped && onApplyMotion(motion)}
            className="w-full"
          />
        </label>

        <label className="block">
          <div className="flex justify-between text-[10px] mb-1">
            <span className="text-[#8b929e]">Acceleration Ratio</span>
            <span className="font-mono tabular-nums text-[#e5e7eb]">
              {motion.accelerationRatio}%
            </span>
          </div>
          <input
            type="range"
            min="1"
            max="100"
            value={motion.accelerationRatio}
            onChange={(e) => {
              const next = { ...motion, accelerationRatio: Number(e.target.value) };
              onMotionChange(next);
            }}
            onPointerUp={() => connected && !estopped && onApplyMotion(motion)}
            className="w-full"
          />
        </label>

        <div className="grid grid-cols-2 gap-1.5">
          <label className="flex flex-col gap-0.5">
            <span className="text-[10px] text-[#8b929e]">XYZ Vel (mm/s)</span>
            <input
              type="number"
              min="5"
              max="300"
              value={motion.xyzVel}
              onChange={(e) =>
                onMotionChange({ ...motion, xyzVel: Math.max(5, Number(e.target.value) || 50) })
              }
              className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono tabular-nums text-[11px] text-[#e5e7eb] focus:outline-none focus:border-[#f59e0b]"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[10px] text-[#8b929e]">XYZ Acc (mm/s²)</span>
            <input
              type="number"
              min="10"
              max="500"
              value={motion.xyzAcc}
              onChange={(e) =>
                onMotionChange({ ...motion, xyzAcc: Math.max(10, Number(e.target.value) || 100) })
              }
              className="h-[24px] bg-[#0d0e10] border border-[#262a31] rounded-[3px] px-1.5 font-mono tabular-nums text-[11px] text-[#e5e7eb] focus:outline-none focus:border-[#f59e0b]"
            />
          </label>
        </div>
      </section>
    </aside>
  );
}
