use std::collections::VecDeque;

use serde::{Deserialize, Serialize};

use crate::protocol::{
    cmd_set_end_effector_laser, cmd_set_io_pwm, cmd_set_ptp, cmd_set_ptp_common_params,
    cmd_set_ptp_coordinate_params, Frame, PtpMode,
};

pub const DEFAULT_WINDOW_SIZE: usize = 18;
pub const DEVICE_QUEUE_CAPACITY: usize = 32;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum JobCommand {
    #[serde(rename_all = "camelCase")]
    MovePtp {
        mode: PtpMode,
        x: f32,
        y: f32,
        z: f32,
        r: f32,
        #[serde(default)]
        is_rapid: bool,
        #[serde(default)]
        segment_index: Option<usize>,
    },
    #[serde(rename_all = "camelCase")]
    LaserDigital {
        enable_ctrl: bool,
        on: bool,
    },
    #[serde(rename_all = "camelCase")]
    LaserPwm {
        pin: u8,
        frequency: f32,
        duty_cycle: f32,
    },
    #[serde(rename_all = "camelCase")]
    SetCommonParams {
        velocity_ratio: f32,
        acceleration_ratio: f32,
    },
    #[serde(rename_all = "camelCase")]
    SetCoordinateParams {
        xyz_vel: f32,
        r_vel: f32,
        xyz_acc: f32,
        r_acc: f32,
    },
}

impl JobCommand {
    pub fn to_frame(&self) -> Frame {
        match *self {
            JobCommand::MovePtp {
                mode, x, y, z, r, ..
            } => cmd_set_ptp(mode, x, y, z, r, true),
            JobCommand::LaserDigital { enable_ctrl, on } => {
                cmd_set_end_effector_laser(enable_ctrl, on, true)
            }
            JobCommand::LaserPwm {
                pin,
                frequency,
                duty_cycle,
            } => cmd_set_io_pwm(pin, frequency, duty_cycle, true),
            JobCommand::SetCommonParams {
                velocity_ratio,
                acceleration_ratio,
            } => cmd_set_ptp_common_params(velocity_ratio, acceleration_ratio, true),
            JobCommand::SetCoordinateParams {
                xyz_vel,
                r_vel,
                xyz_acc,
                r_acc,
            } => cmd_set_ptp_coordinate_params(xyz_vel, r_vel, xyz_acc, r_acc, true),
        }
    }

    pub fn segment_index(&self) -> Option<usize> {
        match *self {
            JobCommand::MovePtp { segment_index, .. } => segment_index,
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum JobState {
    Idle,
    Running,
    Paused,
    Completed,
    Stopped,
    Estopped,
    Error,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobProgressEvent {
    pub state: JobState,
    pub total_commands: usize,
    pub sent_commands: usize,
    pub completed_commands: usize,
    pub active_segment: Option<usize>,
    pub message: Option<String>,
}

/// Pure sliding-window state machine keeping in-flight commands safely below
/// the Dobot controller's ~32-slot hardware queue.
#[derive(Debug)]
pub struct QueueWindow {
    commands: Vec<JobCommand>,
    next_idx: usize,
    completed_count: usize,
    in_flight: VecDeque<(usize, u64)>,
    window_size: usize,
    last_completed_segment: Option<usize>,
}

impl QueueWindow {
    pub fn new(commands: Vec<JobCommand>, window_size: usize) -> Self {
        Self {
            commands,
            next_idx: 0,
            completed_count: 0,
            in_flight: VecDeque::with_capacity(window_size + 2),
            window_size: window_size.clamp(1, DEVICE_QUEUE_CAPACITY - 4),
            last_completed_segment: None,
        }
    }

    pub fn total(&self) -> usize {
        self.commands.len()
    }

    pub fn sent(&self) -> usize {
        self.next_idx
    }

    pub fn completed(&self) -> usize {
        self.completed_count
    }

    pub fn in_flight_len(&self) -> usize {
        self.in_flight.len()
    }

    pub fn last_completed_segment(&self) -> Option<usize> {
        self.last_completed_segment
    }

    pub fn can_push(&self) -> bool {
        self.next_idx < self.commands.len() && self.in_flight.len() < self.window_size
    }

    pub fn peek_next(&self) -> Option<(usize, &JobCommand)> {
        self.commands.get(self.next_idx).map(|c| (self.next_idx, c))
    }

    pub fn on_enqueued(&mut self, job_idx: usize, device_queued_idx: u64) {
        debug_assert_eq!(job_idx, self.next_idx);
        self.in_flight.push_back((job_idx, device_queued_idx));
        self.next_idx += 1;
    }

    /// Advances completed entries up to and including `device_current_idx`.
    /// Returns how many job commands transitioned to completed.
    pub fn advance_device_index(&mut self, device_current_idx: u64) -> usize {
        let mut newly_done = 0;
        while let Some(&(job_idx, dev_idx)) = self.in_flight.front() {
            if dev_idx <= device_current_idx {
                self.in_flight.pop_front();
                self.completed_count += 1;
                newly_done += 1;
                if let Some(seg) = self.commands[job_idx].segment_index() {
                    self.last_completed_segment = Some(seg);
                }
            } else {
                break;
            }
        }
        newly_done
    }

    pub fn is_finished(&self) -> bool {
        self.next_idx >= self.commands.len() && self.in_flight.is_empty()
    }

    pub fn progress_event(&self, state: JobState, message: Option<String>) -> JobProgressEvent {
        JobProgressEvent {
            state,
            total_commands: self.commands.len(),
            sent_commands: self.next_idx,
            completed_commands: self.completed_count,
            active_segment: self.last_completed_segment,
            message,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_moves(n: usize) -> Vec<JobCommand> {
        (0..n)
            .map(|i| JobCommand::MovePtp {
                mode: PtpMode::MovlXyz,
                x: 200.0 + i as f32,
                y: 0.0,
                z: 0.0,
                r: 0.0,
                is_rapid: false,
                segment_index: Some(i),
            })
            .collect()
    }

    #[test]
    fn sliding_window_caps_in_flight_and_handles_nonzero_baseline() {
        let mut qw = QueueWindow::new(sample_moves(40), 18);
        let baseline = 500u64;
        let mut next_dev_idx = baseline + 1;

        while qw.can_push() {
            let (idx, _) = qw.peek_next().unwrap();
            qw.on_enqueued(idx, next_dev_idx);
            next_dev_idx += 1;
        }

        assert_eq!(qw.sent(), 18);
        assert_eq!(qw.in_flight_len(), 18);
        assert!(!qw.can_push());

        // Polling baseline index completes nothing
        assert_eq!(qw.advance_device_index(baseline), 0);
        assert!(!qw.can_push());

        // Advance controller by 5 commands
        assert_eq!(qw.advance_device_index(baseline + 5), 5);
        assert_eq!(qw.completed(), 5);
        assert_eq!(qw.last_completed_segment(), Some(4));
        assert_eq!(qw.in_flight_len(), 13);
        assert!(qw.can_push());

        // Refill up to 18 in flight
        while qw.can_push() {
            let (idx, _) = qw.peek_next().unwrap();
            qw.on_enqueued(idx, next_dev_idx);
            next_dev_idx += 1;
        }
        assert_eq!(qw.sent(), 23);
        assert_eq!(qw.in_flight_len(), 18);

        // Push remaining while draining
        while !qw.is_finished() {
            let target = baseline + 40;
            qw.advance_device_index(target);
            while qw.can_push() {
                let (idx, _) = qw.peek_next().unwrap();
                qw.on_enqueued(idx, next_dev_idx);
                next_dev_idx += 1;
            }
        }
        assert_eq!(qw.completed(), 40);
        assert_eq!(qw.last_completed_segment(), Some(39));
    }

    #[test]
    fn deserializes_typescript_camelcase_job_commands() {
        let json = r#"[
            {"kind":"laserDigital","enableCtrl":true,"on":false},
            {"kind":"laserDigital","enableCtrl":true,"on":true},
            {"kind":"laserPwm","pin":4,"frequency":1000.0,"dutyCycle":65.5},
            {"kind":"movePtp","mode":"MovlXyz","x":220.5,"y":-10.0,"z":-59.4,"r":0.0,"isRapid":true,"segmentIndex":7},
            {"kind":"setCommonParams","velocityRatio":50.0,"accelerationRatio":40.0},
            {"kind":"setCoordinateParams","xyzVel":100.0,"rVel":100.0,"xyzAcc":150.0,"rAcc":150.0}
        ]"#;

        let cmds: Vec<JobCommand> =
            serde_json::from_str(json).expect("camelCase JobCommand JSON must deserialize");
        assert_eq!(cmds.len(), 6);

        match cmds[0] {
            JobCommand::LaserDigital { enable_ctrl, on } => {
                assert!(enable_ctrl);
                assert!(!on);
            }
            _ => panic!("expected LaserDigital"),
        }
        match cmds[2] {
            JobCommand::LaserPwm {
                pin,
                frequency,
                duty_cycle,
            } => {
                assert_eq!(pin, 4);
                assert_eq!(frequency, 1000.0);
                assert_eq!(duty_cycle, 65.5);
            }
            _ => panic!("expected LaserPwm"),
        }
        match cmds[3] {
            JobCommand::MovePtp {
                is_rapid,
                segment_index,
                ..
            } => {
                assert!(is_rapid);
                assert_eq!(segment_index, Some(7));
            }
            _ => panic!("expected MovePtp"),
        }
        match cmds[4] {
            JobCommand::SetCommonParams {
                velocity_ratio,
                acceleration_ratio,
            } => {
                assert_eq!(velocity_ratio, 50.0);
                assert_eq!(acceleration_ratio, 40.0);
            }
            _ => panic!("expected SetCommonParams"),
        }
        match cmds[5] {
            JobCommand::SetCoordinateParams {
                xyz_vel,
                r_vel,
                xyz_acc,
                r_acc,
            } => {
                assert_eq!(xyz_vel, 100.0);
                assert_eq!(r_vel, 100.0);
                assert_eq!(xyz_acc, 150.0);
                assert_eq!(r_acc, 150.0);
            }
            _ => panic!("expected SetCoordinateParams"),
        }
    }
}
