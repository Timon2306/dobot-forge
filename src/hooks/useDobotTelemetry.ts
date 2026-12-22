import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import type {
  AlarmsSnapshot,
  JobProgressEvent,
  Pose,
  QueueStatusEvent,
  RawPacketEvent,
} from '../types/dobot';

const INITIAL_POSE: Pose = { x: 200, y: 0, z: 50, r: 0, j1: 0, j2: 0, j3: 0, j4: 0 };

const INITIAL_QUEUE: QueueStatusEvent = {
  connected: false,
  isMock: false,
  port: null,
  estopped: false,
  currentIndex: 0,
  inFlight: 0,
  capacity: 32,
  jobState: 'idle',
  laserActive: false,
};

const INITIAL_PROGRESS: JobProgressEvent = {
  state: 'idle',
  totalCommands: 0,
  sentCommands: 0,
  completedCommands: 0,
  activeSegment: null,
  message: null,
};

export function useDobotTelemetry(logPaused: boolean) {
  const [pose, setPose] = useState<Pose>(INITIAL_POSE);
  const [alarms, setAlarms] = useState<AlarmsSnapshot>({ active: [], rawHex: '' });
  const [queueStatus, setQueueStatus] = useState<QueueStatusEvent>(INITIAL_QUEUE);
  const [jobProgress, setJobProgress] = useState<JobProgressEvent>(INITIAL_PROGRESS);
  const [packets, setPackets] = useState<RawPacketEvent[]>([]);

  useEffect(() => {
    const unlisteners: Array<() => void> = [];
    let cancelled = false;

    const bind = async () => {
      const u1 = await listen<Pose>('pose', (e) => setPose(e.payload));
      const u2 = await listen<AlarmsSnapshot>('alarms', (e) => setAlarms(e.payload));
      const u3 = await listen<QueueStatusEvent>('queue_status', (e) => setQueueStatus(e.payload));
      const u4 = await listen<JobProgressEvent>('job_progress', (e) => setJobProgress(e.payload));
      if (cancelled) {
        u1(); u2(); u3(); u4();
        return;
      }
      unlisteners.push(u1, u2, u3, u4);
    };

    void bind();
    return () => {
      cancelled = true;
      unlisteners.forEach((fn) => fn());
    };
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    listen<RawPacketEvent[]>('raw_packet', (e) => {
      if (logPaused) return;
      const incoming = e.payload;
      if (!incoming || incoming.length === 0) return;
      setPackets((prev) => {
        const next = prev.concat(incoming);
        return next.length > 500 ? next.slice(next.length - 500) : next;
      });
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [logPaused]);

  const clearPackets = () => setPackets([]);

  return {
    pose,
    alarms,
    queueStatus,
    jobProgress,
    packets,
    clearPackets,
  };
}
