export interface Pose {
  x: number;
  y: number;
  z: number;
  r: number;
  j1: number;
  j2: number;
  j3: number;
  j4: number;
}

export interface AlarmEntry {
  code: number;
  hexCode: string;
  name: string;
  category: string;
}

export interface AlarmsSnapshot {
  active: AlarmEntry[];
  rawHex: string;
}

export interface PortInfo {
  path: string;
  vid: number | null;
  pid: number | null;
  chipLabel: string | null;
  product: string | null;
  isPreferred: boolean;
}

export interface ConnectionStatus {
  connected: boolean;
  isMock: boolean;
  port: string | null;
  estopped: boolean;
}

export type JobState =
  | 'idle'
  | 'running'
  | 'paused'
  | 'completed'
  | 'stopped'
  | 'estopped'
  | 'error';

export interface QueueStatusEvent {
  connected: boolean;
  isMock: boolean;
  port: string | null;
  estopped: boolean;
  currentIndex: number;
  inFlight: number;
  capacity: number;
  jobState: JobState;
  laserActive: boolean;
}

export interface JobProgressEvent {
  state: JobState;
  totalCommands: number;
  sentCommands: number;
  completedCommands: number;
  activeSegment: number | null;
  message: string | null;
}

export interface RawPacketEvent {
  direction: 'TX' | 'RX';
  timestampMs: number;
  id: number;
  name: string;
  rw: boolean;
  isQueued: boolean;
  hex: string;
}

export interface ApiError {
  code: string;
  message: string;
  port: string | null;
  linuxHint: string | null;
}

export interface DiscoveredHex {
  path: string;
  fileName: string;
  sizeBytes: number;
  source: string;
}

export interface UserFontInfo {
  fileName: string;
  displayName: string;
  sizeBytes: number;
}

export interface FirmwareEnvironment {
  avrdudeFound: boolean;
  avrdudePath: string | null;
  avrdudeVersion: string | null;
  discoveredHex: DiscoveredHex[];
  searchedLocations: string[];
}

export type PtpMode = 'JumpXyz' | 'MovjXyz' | 'MovlXyz';

export type JobCommand =
  | {
      kind: 'movePtp';
      mode: PtpMode;
      x: number;
      y: number;
      z: number;
      r: number;
      isRapid?: boolean;
      segmentIndex?: number | null;
    }
  | {
      kind: 'laserDigital';
      enableCtrl: boolean;
      on: boolean;
    }
  | {
      kind: 'laserPwm';
      pin: number;
      frequency: number;
      dutyCycle: number;
    }
  | {
      kind: 'setCommonParams';
      velocityRatio: number;
      accelerationRatio: number;
    }
  | {
      kind: 'setCoordinateParams';
      xyzVel: number;
      rVel: number;
      xyzAcc: number;
      rAcc: number;
    };

export type ToolType = 'pen' | 'laser' | 'suction' | 'gripper';
export type LaserControlMode = 'digital' | 'pwm';

export interface LaserConfig {
  mode: LaserControlMode;
  pwmPin: number;
  pwmFrequency: number;
  pwmDutyPercent: number;
  safeTravelZEnabled: boolean;
  safeTravelZ: number;
  pulseDurationMs: number;
}

export interface MotionParams {
  velocityRatio: number;
  accelerationRatio: number;
  xyzVel: number;
  xyzAcc: number;
  rVel: number;
  rAcc: number;
  jumpHeight: number;
  zLimit: number;
}

export interface ZCalibration {
  workZ: number;
  penLiftZ: number;
}
