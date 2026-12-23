import { invoke } from '@tauri-apps/api/core';
import type {
  ApiError,
  ConnectionStatus,
  FirmwareEnvironment,
  JobCommand,
  PortInfo,
  UserFontInfo,
} from '../types/dobot';

export function parseApiError(err: unknown): ApiError {
  if (typeof err === 'string') {
    try {
      const parsed = JSON.parse(err) as Partial<ApiError>;
      if (parsed && typeof parsed.code === 'string' && typeof parsed.message === 'string') {
        return {
          code: parsed.code,
          message: parsed.message,
          port: parsed.port ?? null,
          linuxHint: parsed.linuxHint ?? null,
        };
      }
    } catch {
      // plain string error
    }
    return { code: 'ERROR', message: err, port: null, linuxHint: null };
  }
  return {
    code: 'ERROR',
    message: err instanceof Error ? err.message : String(err),
    port: null,
    linuxHint: null,
  };
}

export const tauriApi = {
  listPorts: () => invoke<PortInfo[]>('list_ports'),
  connectSerial: (port: string) => invoke<ConnectionStatus>('connect_serial', { port }),
  connectMock: () => invoke<ConnectionStatus>('connect_mock'),
  disconnect: () => invoke<ConnectionStatus>('disconnect'),
  home: () => invoke<void>('home'),
  clearAlarms: () => invoke<void>('clear_alarms'),
  estop: () => invoke<void>('estop'),
  clearEstop: () => invoke<ConnectionStatus>('clear_estop'),
  jogStart: (isJoint: boolean, cmd: number) => invoke<void>('jog_start', { isJoint, cmd }),
  jogStop: () => invoke<void>('jog_stop'),
  moveStep: (dx: number, dy: number, dz: number, dr: number) =>
    invoke<void>('move_step', { dx, dy, dz, dr }),
  setMotionParams: (params: {
    velocityRatio: number;
    accelerationRatio: number;
    xyzVel: number;
    xyzAcc: number;
    rVel: number;
    rAcc: number;
    jumpHeight: number;
    zLimit: number;
  }) => invoke<void>('set_motion_params', params),
  setLaserDigital: (enableCtrl: boolean, on: boolean) =>
    invoke<void>('set_laser_digital', { enableCtrl, on }),
  setLaserPwm: (pin: number, frequency: number, dutyCycle: number) =>
    invoke<void>('set_laser_pwm', { pin, frequency, dutyCycle }),
  laserPulse: (params: {
    mode: 'digital' | 'pwm';
    pin: number;
    frequency: number;
    dutyCycle: number;
    durationMs: number;
  }) => invoke<void>('laser_pulse', params),
  setSuction: (enableCtrl: boolean, suck: boolean) =>
    invoke<void>('set_suction', { enableCtrl, suck }),
  setGripper: (enableCtrl: boolean, grip: boolean) =>
    invoke<void>('set_gripper', { enableCtrl, grip }),
  startJob: (commands: JobCommand[], pwmPin?: number, pwmFrequency?: number) =>
    invoke<void>('start_job', { commands, pwmPin: pwmPin ?? null, pwmFrequency: pwmFrequency ?? null }),
  pauseJob: () => invoke<void>('pause_job'),
  resumeJob: () => invoke<void>('resume_job'),
  stopJob: () => invoke<void>('stop_job'),
  getFirmwareEnv: () => invoke<FirmwareEnvironment>('get_firmware_env'),
  listUserFonts: () => invoke<UserFontInfo[]>('list_user_fonts'),
  saveUserFont: (fileName: string, bytes: number[]) =>
    invoke<[UserFontInfo, UserFontInfo[]]>('save_user_font', { fileName, bytes }),
  readUserFont: (fileName: string) => invoke<number[]>('read_user_font', { fileName }),
  deleteUserFont: (fileName: string) => invoke<UserFontInfo[]>('delete_user_font', { fileName }),
  saveAutosave: (json: string) => invoke<void>('save_autosave', { json }),
  loadAutosave: () => invoke<string | null>('load_autosave'),
};
