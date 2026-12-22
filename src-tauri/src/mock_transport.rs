use std::collections::VecDeque;
use std::time::{Duration, Instant};

use crate::error::DobotError;
use crate::protocol::{
    parse_u64_param, Frame, JogCmd, Pose, CMD_CLEAR_ALL_ALARMS_STATE, CMD_GET_ALARMS_STATE,
    CMD_GET_POSE, CMD_GET_QUEUED_CURRENT_INDEX, CMD_QUEUED_CLEAR, CMD_QUEUED_FORCE_STOP_EXEC,
    CMD_QUEUED_START_EXEC, CMD_QUEUED_STOP_EXEC, CMD_SET_END_EFFECTOR_GRIPPER,
    CMD_SET_END_EFFECTOR_LASER, CMD_SET_END_EFFECTOR_SUCTION_CUP, CMD_SET_HOME,
    CMD_SET_IO_MULTIPLEXING, CMD_SET_IO_PWM, CMD_SET_JOG_CMD, CMD_SET_PTP_CMD,
    CMD_SET_PTP_COMMON_PARAMS, CMD_SET_PTP_COORDINATE_PARAMS, CMD_SET_PTP_JUMP_PARAMS,
};
use crate::transport::{DobotTransport, RawPacketEvent};

#[derive(Debug, Clone)]
enum QueuedOp {
    Move {
        target: [f32; 4],
    },
    Home,
    Laser {
        enable_ctrl: bool,
        on: bool,
    },
    Suction {
        enable_ctrl: bool,
        suck: bool,
    },
    Gripper {
        enable_ctrl: bool,
        grip: bool,
    },
    IoMux {
        pin: u8,
        #[allow(dead_code)]
        multiplex: u8,
    },
    IoPwm {
        pin: u8,
        freq: f32,
        duty: f32,
    },
    Noop,
}

#[derive(Debug, Clone)]
struct QueuedItem {
    index: u64,
    op: QueuedOp,
}

pub struct MockTransport {
    port_name: String,
    pose: [f32; 4], // x, y, z, r
    vel_ratio: f32,
    xyz_vel: f32,
    laser_enabled: bool,
    laser_on: bool,
    pwm_pin: u8,
    pwm_freq: f32,
    pwm_duty: f32,
    suction_on: bool,
    gripper_on: bool,
    alarms: [u8; 16],
    jog_is_joint: bool,
    jog_cmd: JogCmd,
    queue_running: bool,
    next_queue_index: u64,
    current_queue_index: u64,
    queue: VecDeque<QueuedItem>,
    last_tick: Instant,
    packet_log: Vec<RawPacketEvent>,
}

impl Default for MockTransport {
    fn default() -> Self {
        Self::new()
    }
}

impl MockTransport {
    pub fn new() -> Self {
        Self {
            port_name: "MOCK".to_string(),
            pose: [200.0, 0.0, 50.0, 0.0],
            vel_ratio: 50.0,
            xyz_vel: 100.0,
            laser_enabled: false,
            laser_on: false,
            pwm_pin: 4,
            pwm_freq: 1000.0,
            pwm_duty: 0.0,
            suction_on: false,
            gripper_on: false,
            alarms: [0u8; 16],
            jog_is_joint: false,
            jog_cmd: JogCmd::Idle,
            queue_running: true,
            next_queue_index: 1,
            current_queue_index: 0,
            queue: VecDeque::new(),
            last_tick: Instant::now(),
            packet_log: Vec::with_capacity(64),
        }
    }

    pub fn laser_is_on(&self) -> bool {
        self.laser_enabled && self.laser_on
    }

    pub fn pwm_duty(&self) -> f32 {
        self.pwm_duty
    }

    pub fn queue_len(&self) -> usize {
        self.queue.len()
    }

    fn record(&mut self, dir: &'static str, frame: &Frame) {
        if self.packet_log.len() >= 256 {
            self.packet_log.drain(..128);
        }
        self.packet_log.push(RawPacketEvent::from_frame(dir, frame));
    }

    fn effective_speed(&self) -> f32 {
        (self.xyz_vel * (self.vel_ratio / 100.0)).max(25.0)
    }

    fn advance_physics(&mut self) {
        let now = Instant::now();
        let mut dt = now.duration_since(self.last_tick).as_secs_f32().clamp(0.0, 0.25);
        self.last_tick = now;

        // Handle continuous JOG when active
        if self.jog_cmd != JogCmd::Idle {
            let speed = self.effective_speed() * 0.6;
            let step = speed * dt;
            if !self.jog_is_joint {
                match self.jog_cmd {
                    JogCmd::Ap => self.pose[0] = (self.pose[0] + step).min(320.0),
                    JogCmd::An => self.pose[0] = (self.pose[0] - step).max(135.0),
                    JogCmd::Bp => self.pose[1] = (self.pose[1] + step).min(320.0),
                    JogCmd::Bn => self.pose[1] = (self.pose[1] - step).max(-320.0),
                    JogCmd::Cp => self.pose[2] = (self.pose[2] + step).min(150.0),
                    JogCmd::Cn => self.pose[2] = (self.pose[2] - step).max(-60.0),
                    JogCmd::Dp => self.pose[3] = (self.pose[3] + step).min(135.0),
                    JogCmd::Dn => self.pose[3] = (self.pose[3] - step).max(-135.0),
                    JogCmd::Idle => {}
                }
            }
            return;
        }

        if !self.queue_running {
            return;
        }

        let speed = self.effective_speed();
        while let Some(front) = self.queue.front() {
            match front.op {
                QueuedOp::Move { target } => {
                    let dx = target[0] - self.pose[0];
                    let dy = target[1] - self.pose[1];
                    let dz = target[2] - self.pose[2];
                    let dr = target[3] - self.pose[3];
                    let dist = (dx * dx + dy * dy + dz * dz).sqrt().max(dr.abs());
                    let max_move = speed * dt;
                    if dist <= max_move || dist < 0.05 {
                        self.pose = target;
                        if dist > 0.0 {
                            dt = (dt - dist / speed).max(0.0);
                        }
                        self.current_queue_index = front.index;
                        self.queue.pop_front();
                    } else {
                        let t = max_move / dist;
                        self.pose[0] += dx * t;
                        self.pose[1] += dy * t;
                        self.pose[2] += dz * t;
                        self.pose[3] += dr * t;
                        break;
                    }
                }
                QueuedOp::Home => {
                    let target = [200.0, 0.0, 50.0, 0.0];
                    let dx = target[0] - self.pose[0];
                    let dy = target[1] - self.pose[1];
                    let dz = target[2] - self.pose[2];
                    let dr = target[3] - self.pose[3];
                    let dist = (dx * dx + dy * dy + dz * dz).sqrt().max(dr.abs());
                    let max_move = speed * dt;
                    if dist <= max_move || dist < 0.1 {
                        self.pose = target;
                        self.current_queue_index = front.index;
                        self.queue.pop_front();
                    } else {
                        let t = max_move / dist;
                        self.pose[0] += dx * t;
                        self.pose[1] += dy * t;
                        self.pose[2] += dz * t;
                        self.pose[3] += dr * t;
                        break;
                    }
                }
                QueuedOp::Laser { enable_ctrl, on } => {
                    self.laser_enabled = enable_ctrl;
                    self.laser_on = on;
                    self.current_queue_index = front.index;
                    self.queue.pop_front();
                }
                QueuedOp::Suction { enable_ctrl, suck } => {
                    self.suction_on = enable_ctrl && suck;
                    self.current_queue_index = front.index;
                    self.queue.pop_front();
                }
                QueuedOp::Gripper { enable_ctrl, grip } => {
                    self.gripper_on = enable_ctrl && grip;
                    self.current_queue_index = front.index;
                    self.queue.pop_front();
                }
                QueuedOp::IoMux { pin, .. } => {
                    self.pwm_pin = pin;
                    self.current_queue_index = front.index;
                    self.queue.pop_front();
                }
                QueuedOp::IoPwm { pin, freq, duty } => {
                    self.pwm_pin = pin;
                    self.pwm_freq = freq;
                    self.pwm_duty = duty;
                    self.current_queue_index = front.index;
                    self.queue.pop_front();
                }
                QueuedOp::Noop => {
                    self.current_queue_index = front.index;
                    self.queue.pop_front();
                }
            }
        }
    }

    fn enqueue(&mut self, op: QueuedOp) -> Vec<u8> {
        let idx = self.next_queue_index;
        self.next_queue_index += 1;
        self.queue.push_back(QueuedItem { index: idx, op });
        idx.to_le_bytes().to_vec()
    }

    fn compute_pose(&self) -> Pose {
        let [x, y, z, r] = self.pose;
        let j1 = y.atan2(x).to_degrees();
        let rad = (x * x + y * y).sqrt();
        // Approximate 2-link planar arm angles for realistic DRO readout
        let l1 = 135.0_f32;
        let l2 = 147.0_f32;
        let d = (rad * rad + z * z).sqrt().clamp(10.0, l1 + l2 - 0.1);
        let cos_j3 = ((d * d - l1 * l1 - l2 * l2) / (2.0 * l1 * l2)).clamp(-1.0, 1.0);
        let j3 = cos_j3.acos().to_degrees();
        let alpha = z.atan2(rad).to_degrees();
        let cos_beta = ((d * d + l1 * l1 - l2 * l2) / (2.0 * l1 * d)).clamp(-1.0, 1.0);
        let j2 = 90.0 - (alpha + cos_beta.acos().to_degrees());
        Pose {
            x,
            y,
            z,
            r,
            j1,
            j2,
            j3,
            j4: r,
        }
    }
}

impl DobotTransport for MockTransport {
    fn send_and_recv(&mut self, frame: &Frame, _timeout: Duration) -> Result<Frame, DobotError> {
        self.advance_physics();
        self.record("TX", frame);

        let params = match frame.id {
            CMD_GET_POSE => self.compute_pose().to_bytes(),
            CMD_GET_ALARMS_STATE => self.alarms.to_vec(),
            CMD_CLEAR_ALL_ALARMS_STATE => {
                self.alarms = [0u8; 16];
                Vec::new()
            }
            CMD_SET_HOME => {
                if frame.is_queued {
                    self.enqueue(QueuedOp::Home)
                } else {
                    self.pose = [200.0, 0.0, 50.0, 0.0];
                    Vec::new()
                }
            }
            CMD_SET_END_EFFECTOR_LASER => {
                let en = frame.params.first().copied().unwrap_or(0) != 0;
                let on = frame.params.get(1).copied().unwrap_or(0) != 0;
                if frame.is_queued {
                    self.enqueue(QueuedOp::Laser {
                        enable_ctrl: en,
                        on,
                    })
                } else {
                    self.laser_enabled = en;
                    self.laser_on = on;
                    Vec::new()
                }
            }
            CMD_SET_END_EFFECTOR_SUCTION_CUP => {
                let en = frame.params.first().copied().unwrap_or(0) != 0;
                let suck = frame.params.get(1).copied().unwrap_or(0) != 0;
                if frame.is_queued {
                    self.enqueue(QueuedOp::Suction {
                        enable_ctrl: en,
                        suck,
                    })
                } else {
                    self.suction_on = en && suck;
                    Vec::new()
                }
            }
            CMD_SET_END_EFFECTOR_GRIPPER => {
                let en = frame.params.first().copied().unwrap_or(0) != 0;
                let grip = frame.params.get(1).copied().unwrap_or(0) != 0;
                if frame.is_queued {
                    self.enqueue(QueuedOp::Gripper {
                        enable_ctrl: en,
                        grip,
                    })
                } else {
                    self.gripper_on = en && grip;
                    Vec::new()
                }
            }
            CMD_SET_JOG_CMD => {
                self.jog_is_joint = frame.params.first().copied().unwrap_or(0) != 0;
                let raw = frame.params.get(1).copied().unwrap_or(0);
                self.jog_cmd = JogCmd::try_from(raw).unwrap_or(JogCmd::Idle);
                Vec::new()
            }
            CMD_SET_PTP_COORDINATE_PARAMS => {
                if frame.params.len() >= 4 {
                    self.xyz_vel = f32::from_le_bytes(frame.params[0..4].try_into().unwrap());
                }
                if frame.is_queued {
                    self.enqueue(QueuedOp::Noop)
                } else {
                    Vec::new()
                }
            }
            CMD_SET_PTP_JUMP_PARAMS => {
                if frame.is_queued {
                    self.enqueue(QueuedOp::Noop)
                } else {
                    Vec::new()
                }
            }
            CMD_SET_PTP_COMMON_PARAMS => {
                if frame.params.len() >= 4 {
                    self.vel_ratio = f32::from_le_bytes(frame.params[0..4].try_into().unwrap())
                        .clamp(1.0, 100.0);
                }
                if frame.is_queued {
                    self.enqueue(QueuedOp::Noop)
                } else {
                    Vec::new()
                }
            }
            CMD_SET_PTP_CMD => {
                if frame.params.len() >= 17 {
                    let x = f32::from_le_bytes(frame.params[1..5].try_into().unwrap());
                    let y = f32::from_le_bytes(frame.params[5..9].try_into().unwrap());
                    let z = f32::from_le_bytes(frame.params[9..13].try_into().unwrap());
                    let r = f32::from_le_bytes(frame.params[13..17].try_into().unwrap());
                    if frame.is_queued {
                        self.enqueue(QueuedOp::Move {
                            target: [x, y, z, r],
                        })
                    } else {
                        self.pose = [x, y, z, r];
                        Vec::new()
                    }
                } else {
                    Vec::new()
                }
            }
            CMD_SET_IO_MULTIPLEXING => {
                let pin = frame.params.first().copied().unwrap_or(4);
                let mux = frame.params.get(1).copied().unwrap_or(0);
                if frame.is_queued {
                    self.enqueue(QueuedOp::IoMux {
                        pin,
                        multiplex: mux,
                    })
                } else {
                    self.pwm_pin = pin;
                    Vec::new()
                }
            }
            CMD_SET_IO_PWM => {
                if frame.params.len() >= 9 {
                    let pin = frame.params[0];
                    let freq = f32::from_le_bytes(frame.params[1..5].try_into().unwrap());
                    let duty = f32::from_le_bytes(frame.params[5..9].try_into().unwrap());
                    if frame.is_queued {
                        self.enqueue(QueuedOp::IoPwm { pin, freq, duty })
                    } else {
                        self.pwm_pin = pin;
                        self.pwm_freq = freq;
                        self.pwm_duty = duty;
                        Vec::new()
                    }
                } else {
                    Vec::new()
                }
            }
            CMD_QUEUED_START_EXEC => {
                self.queue_running = true;
                self.last_tick = Instant::now();
                Vec::new()
            }
            CMD_QUEUED_STOP_EXEC => {
                self.queue_running = false;
                Vec::new()
            }
            CMD_QUEUED_FORCE_STOP_EXEC => {
                self.queue_running = false;
                self.jog_cmd = JogCmd::Idle;
                Vec::new()
            }
            CMD_QUEUED_CLEAR => {
                self.queue.clear();
                Vec::new()
            }
            CMD_GET_QUEUED_CURRENT_INDEX => {
                // Keep unused warning away while verifying u64 encoding matches parser
                let _ = parse_u64_param(&self.current_queue_index.to_le_bytes());
                self.current_queue_index.to_le_bytes().to_vec()
            }
            _ => Vec::new(),
        };

        let rx = Frame::new(frame.id, frame.rw, frame.is_queued, params);
        self.record("RX", &rx);
        Ok(rx)
    }

    fn drain_packets(&mut self) -> Vec<RawPacketEvent> {
        std::mem::take(&mut self.packet_log)
    }

    fn close(&mut self) {
        self.queue.clear();
        self.jog_cmd = JogCmd::Idle;
        self.laser_enabled = false;
        self.laser_on = false;
        self.pwm_duty = 0.0;
    }

    fn port_name(&self) -> &str {
        &self.port_name
    }

    fn is_mock(&self) -> bool {
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::{
        cmd_get_pose, cmd_get_queued_current_index, cmd_queued_clear, cmd_queued_force_stop_exec,
        cmd_set_end_effector_laser, cmd_set_io_pwm, cmd_set_ptp, PtpMode,
    };

    #[test]
    fn mock_queues_and_estop_disables_laser_and_pwm() {
        let mut mock = MockTransport::new();
        let t = Duration::from_millis(100);

        let pose_rx = mock.send_and_recv(&cmd_get_pose(), t).unwrap();
        let p0 = Pose::from_params(&pose_rx.params).unwrap();
        assert_eq!(p0.x, 200.0);

        mock.send_and_recv(&cmd_set_end_effector_laser(true, true, false), t)
            .unwrap();
        mock.send_and_recv(&cmd_set_io_pwm(4, 1000.0, 50.0, false), t)
            .unwrap();
        assert!(mock.laser_is_on());
        assert_eq!(mock.pwm_duty(), 50.0);

        let q1 = mock
            .send_and_recv(&cmd_set_ptp(PtpMode::MovlXyz, 240.0, 0.0, 50.0, 0.0, true), t)
            .unwrap();
        let idx1 = parse_u64_param(&q1.params).unwrap();
        assert!(idx1 >= 1);
        assert_eq!(mock.queue_len(), 1);

        // Simulate E-STOP sequence
        mock.send_and_recv(&cmd_queued_force_stop_exec(), t).unwrap();
        mock.send_and_recv(&cmd_queued_clear(), t).unwrap();
        mock.send_and_recv(&cmd_set_end_effector_laser(false, false, false), t)
            .unwrap();
        mock.send_and_recv(&cmd_set_io_pwm(4, 1000.0, 0.0, false), t)
            .unwrap();

        assert_eq!(mock.queue_len(), 0);
        assert!(!mock.laser_is_on());
        assert_eq!(mock.pwm_duty(), 0.0);

        let cur = mock
            .send_and_recv(&cmd_get_queued_current_index(), t)
            .unwrap();
        assert_eq!(parse_u64_param(&cur.params).unwrap(), 0);
    }
}
