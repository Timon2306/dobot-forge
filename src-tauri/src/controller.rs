use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::sync::{mpsc, oneshot};

use crate::alarms::{decode_alarms_state, AlarmsSnapshot};
use crate::error::DobotError;
use crate::mock_transport::MockTransport;
use crate::protocol::{
    cmd_clear_all_alarms, cmd_get_alarms_state, cmd_get_pose, cmd_get_queued_current_index,
    cmd_queued_clear, cmd_queued_force_stop_exec, cmd_queued_start_exec, cmd_queued_stop_exec,
    cmd_set_end_effector_gripper, cmd_set_end_effector_laser, cmd_set_end_effector_suction_cup,
    cmd_set_home, cmd_set_io_multiplexing, cmd_set_io_pwm, cmd_set_jog,
    cmd_set_ptp, cmd_set_ptp_common_params, cmd_set_ptp_coordinate_params,
    cmd_set_ptp_jump_params, parse_u64_param, IoFunction, JogCmd, Pose, PtpMode,
};
use crate::queue_worker::{
    JobCommand, JobProgressEvent, JobState, QueueWindow, DEFAULT_WINDOW_SIZE,
    DEVICE_QUEUE_CAPACITY,
};
use crate::serial_transport::SerialTransport;
use crate::transport::{DobotTransport, RawPacketEvent};

const CMD_TIMEOUT: Duration = Duration::from_millis(500);
const POLL_TIMEOUT: Duration = Duration::from_millis(160);
const POSE_POLL_INTERVAL: Duration = Duration::from_millis(100); // ~10 Hz
const ALARM_POLL_INTERVAL: Duration = Duration::from_millis(500); // ~2 Hz
const QUEUE_POLL_INTERVAL: Duration = Duration::from_millis(120);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionStatus {
    pub connected: bool,
    pub is_mock: bool,
    pub port: Option<String>,
    pub estopped: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueStatusEvent {
    pub connected: bool,
    pub is_mock: bool,
    pub port: Option<String>,
    pub estopped: bool,
    pub current_index: u64,
    pub in_flight: usize,
    pub capacity: usize,
    pub job_state: JobState,
    pub laser_active: bool,
}

enum PriorityCmd {
    EStop(oneshot::Sender<Result<(), DobotError>>),
    JogStop(oneshot::Sender<Result<(), DobotError>>),
}

enum ActorCmd {
    ConnectSerial {
        port: String,
        reply: oneshot::Sender<Result<ConnectionStatus, DobotError>>,
    },
    ConnectMock {
        reply: oneshot::Sender<Result<ConnectionStatus, DobotError>>,
    },
    Disconnect {
        reply: oneshot::Sender<ConnectionStatus>,
    },
    ClearEStop {
        reply: oneshot::Sender<ConnectionStatus>,
    },
    Home {
        reply: oneshot::Sender<Result<(), DobotError>>,
    },
    ClearAlarms {
        reply: oneshot::Sender<Result<(), DobotError>>,
    },
    JogStart {
        is_joint: bool,
        cmd: JogCmd,
        reply: oneshot::Sender<Result<(), DobotError>>,
    },
    MoveStep {
        dx: f32,
        dy: f32,
        dz: f32,
        dr: f32,
        reply: oneshot::Sender<Result<(), DobotError>>,
    },
    SetMotionParams {
        velocity_ratio: f32,
        acceleration_ratio: f32,
        xyz_vel: f32,
        xyz_acc: f32,
        r_vel: f32,
        r_acc: f32,
        jump_height: f32,
        z_limit: f32,
        reply: oneshot::Sender<Result<(), DobotError>>,
    },
    SetLaserDigital {
        enable_ctrl: bool,
        on: bool,
        reply: oneshot::Sender<Result<(), DobotError>>,
    },
    SetLaserPwm {
        pin: u8,
        frequency: f32,
        duty_cycle: f32,
        reply: oneshot::Sender<Result<(), DobotError>>,
    },
    SetSuction {
        enable_ctrl: bool,
        suck: bool,
        reply: oneshot::Sender<Result<(), DobotError>>,
    },
    SetGripper {
        enable_ctrl: bool,
        grip: bool,
        reply: oneshot::Sender<Result<(), DobotError>>,
    },
    StartJob {
        commands: Vec<JobCommand>,
        pwm_pin: Option<u8>,
        pwm_frequency: Option<f32>,
        reply: oneshot::Sender<Result<(), DobotError>>,
    },
    PauseJob {
        reply: oneshot::Sender<Result<(), DobotError>>,
    },
    ResumeJob {
        reply: oneshot::Sender<Result<(), DobotError>>,
    },
    StopJob {
        reply: oneshot::Sender<Result<(), DobotError>>,
    },
}

#[derive(Clone)]
pub struct DobotController {
    normal_tx: mpsc::Sender<ActorCmd>,
    priority_tx: mpsc::Sender<PriorityCmd>,
    estop_flag: Arc<AtomicBool>,
}

impl DobotController {
    pub fn spawn(app: AppHandle) -> Self {
        let (normal_tx, normal_rx) = mpsc::channel::<ActorCmd>(64);
        let (priority_tx, priority_rx) = mpsc::channel::<PriorityCmd>(16);
        let estop_flag = Arc::new(AtomicBool::new(false));
        let estop_worker = estop_flag.clone();

        thread::Builder::new()
            .name("dobot-io-worker".into())
            .spawn(move || {
                run_actor(app, normal_rx, priority_rx, estop_worker);
            })
            .expect("failed to spawn dobot io worker thread");

        Self {
            normal_tx,
            priority_tx,
            estop_flag,
        }
    }

    pub async fn estop(&self) -> Result<(), DobotError> {
        self.estop_flag.store(true, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        self.priority_tx
            .send(PriorityCmd::EStop(tx))
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)?
    }

    pub async fn jog_stop(&self) -> Result<(), DobotError> {
        let (tx, rx) = oneshot::channel();
        self.priority_tx
            .send(PriorityCmd::JogStop(tx))
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)?
    }

    pub async fn connect_serial(&self, port: String) -> Result<ConnectionStatus, DobotError> {
        let (tx, rx) = oneshot::channel();
        self.normal_tx
            .send(ActorCmd::ConnectSerial { port, reply: tx })
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)?
    }

    pub async fn connect_mock(&self) -> Result<ConnectionStatus, DobotError> {
        let (tx, rx) = oneshot::channel();
        self.normal_tx
            .send(ActorCmd::ConnectMock { reply: tx })
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)?
    }

    pub async fn disconnect(&self) -> Result<ConnectionStatus, DobotError> {
        let (tx, rx) = oneshot::channel();
        self.normal_tx
            .send(ActorCmd::Disconnect { reply: tx })
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)
    }

    pub async fn clear_estop(&self) -> Result<ConnectionStatus, DobotError> {
        let (tx, rx) = oneshot::channel();
        self.normal_tx
            .send(ActorCmd::ClearEStop { reply: tx })
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)
    }

    pub async fn home(&self) -> Result<(), DobotError> {
        let (tx, rx) = oneshot::channel();
        self.normal_tx
            .send(ActorCmd::Home { reply: tx })
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)?
    }

    pub async fn clear_alarms(&self) -> Result<(), DobotError> {
        let (tx, rx) = oneshot::channel();
        self.normal_tx
            .send(ActorCmd::ClearAlarms { reply: tx })
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)?
    }

    pub async fn jog_start(&self, is_joint: bool, cmd: u8) -> Result<(), DobotError> {
        let jog = JogCmd::try_from(cmd)?;
        let (tx, rx) = oneshot::channel();
        self.normal_tx
            .send(ActorCmd::JogStart {
                is_joint,
                cmd: jog,
                reply: tx,
            })
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)?
    }

    pub async fn move_step(&self, dx: f32, dy: f32, dz: f32, dr: f32) -> Result<(), DobotError> {
        let (tx, rx) = oneshot::channel();
        self.normal_tx
            .send(ActorCmd::MoveStep {
                dx,
                dy,
                dz,
                dr,
                reply: tx,
            })
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)?
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn set_motion_params(
        &self,
        velocity_ratio: f32,
        acceleration_ratio: f32,
        xyz_vel: f32,
        xyz_acc: f32,
        r_vel: f32,
        r_acc: f32,
        jump_height: f32,
        z_limit: f32,
    ) -> Result<(), DobotError> {
        let (tx, rx) = oneshot::channel();
        self.normal_tx
            .send(ActorCmd::SetMotionParams {
                velocity_ratio,
                acceleration_ratio,
                xyz_vel,
                xyz_acc,
                r_vel,
                r_acc,
                jump_height,
                z_limit,
                reply: tx,
            })
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)?
    }

    pub async fn set_laser_digital(&self, enable_ctrl: bool, on: bool) -> Result<(), DobotError> {
        let (tx, rx) = oneshot::channel();
        self.normal_tx
            .send(ActorCmd::SetLaserDigital {
                enable_ctrl,
                on,
                reply: tx,
            })
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)?
    }

    pub async fn set_laser_pwm(
        &self,
        pin: u8,
        frequency: f32,
        duty_cycle: f32,
    ) -> Result<(), DobotError> {
        let (tx, rx) = oneshot::channel();
        self.normal_tx
            .send(ActorCmd::SetLaserPwm {
                pin,
                frequency,
                duty_cycle,
                reply: tx,
            })
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)?
    }

    pub async fn set_suction(&self, enable_ctrl: bool, suck: bool) -> Result<(), DobotError> {
        let (tx, rx) = oneshot::channel();
        self.normal_tx
            .send(ActorCmd::SetSuction {
                enable_ctrl,
                suck,
                reply: tx,
            })
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)?
    }

    pub async fn set_gripper(&self, enable_ctrl: bool, grip: bool) -> Result<(), DobotError> {
        let (tx, rx) = oneshot::channel();
        self.normal_tx
            .send(ActorCmd::SetGripper {
                enable_ctrl,
                grip,
                reply: tx,
            })
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)?
    }

    pub async fn start_job(
        &self,
        commands: Vec<JobCommand>,
        pwm_pin: Option<u8>,
        pwm_frequency: Option<f32>,
    ) -> Result<(), DobotError> {
        let (tx, rx) = oneshot::channel();
        self.normal_tx
            .send(ActorCmd::StartJob {
                commands,
                pwm_pin,
                pwm_frequency,
                reply: tx,
            })
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)?
    }

    pub async fn pause_job(&self) -> Result<(), DobotError> {
        let (tx, rx) = oneshot::channel();
        self.normal_tx
            .send(ActorCmd::PauseJob { reply: tx })
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)?
    }

    pub async fn resume_job(&self) -> Result<(), DobotError> {
        let (tx, rx) = oneshot::channel();
        self.normal_tx
            .send(ActorCmd::ResumeJob { reply: tx })
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)?
    }

    pub async fn stop_job(&self) -> Result<(), DobotError> {
        let (tx, rx) = oneshot::channel();
        self.normal_tx
            .send(ActorCmd::StopJob { reply: tx })
            .await
            .map_err(|_| DobotError::ChannelClosed)?;
        rx.await.map_err(|_| DobotError::ChannelClosed)?
    }
}

struct ActorState {
    app: AppHandle,
    transport: Option<Box<dyn DobotTransport>>,
    estop_flag: Arc<AtomicBool>,
    last_pose: Pose,
    current_queue_index: u64,
    active_pwm_pin: u8,
    active_pwm_freq: f32,
    laser_active: bool,
    job_window: Option<QueueWindow>,
    job_state: JobState,
}

impl ActorState {
    fn status(&self) -> ConnectionStatus {
        match &self.transport {
            Some(t) => ConnectionStatus {
                connected: true,
                is_mock: t.is_mock(),
                port: Some(t.port_name().to_string()),
                estopped: self.estop_flag.load(Ordering::SeqCst),
            },
            None => ConnectionStatus {
                connected: false,
                is_mock: false,
                port: None,
                estopped: self.estop_flag.load(Ordering::SeqCst),
            },
        }
    }

    fn flush_packets(&mut self) {
        let Some(t) = self.transport.as_mut() else {
            return;
        };
        let packets: Vec<RawPacketEvent> = t.drain_packets();
        if !packets.is_empty() {
            let _ = self.app.emit("raw_packet", packets);
        }
    }

    fn emit_queue_status(&self) {
        let ev = QueueStatusEvent {
            connected: self.transport.is_some(),
            is_mock: self.transport.as_ref().is_some_and(|t| t.is_mock()),
            port: self.transport.as_ref().map(|t| t.port_name().to_string()),
            estopped: self.estop_flag.load(Ordering::SeqCst),
            current_index: self.current_queue_index,
            in_flight: self.job_window.as_ref().map_or(0, |w| w.in_flight_len()),
            capacity: DEVICE_QUEUE_CAPACITY,
            job_state: self.job_state,
            laser_active: self.laser_active,
        };
        let _ = self.app.emit("queue_status", ev);
    }

    fn emit_job_progress(&self, state: JobState, message: Option<String>) {
        let ev = match &self.job_window {
            Some(w) => w.progress_event(state, message),
            None => JobProgressEvent {
                state,
                total_commands: 0,
                sent_commands: 0,
                completed_commands: 0,
                active_segment: None,
                message,
            },
        };
        let _ = self.app.emit("job_progress", ev);
    }

    fn require_ready(&self) -> Result<(), DobotError> {
        if self.transport.is_none() {
            return Err(DobotError::NotConnected);
        }
        if self.estop_flag.load(Ordering::SeqCst) {
            return Err(DobotError::EStopActive);
        }
        Ok(())
    }

    fn force_laser_off_immediate(&mut self) {
        let pin = self.active_pwm_pin;
        let freq = self.active_pwm_freq;
        if let Some(t) = self.transport.as_mut() {
            let _ = t.send_and_recv(&cmd_set_end_effector_laser(false, false, false), POLL_TIMEOUT);
            let _ = t.send_and_recv(&cmd_set_io_pwm(pin, freq, 0.0, false), POLL_TIMEOUT);
        }
        self.laser_active = false;
    }

    fn execute_estop(&mut self) -> Result<(), DobotError> {
        self.estop_flag.store(true, Ordering::SeqCst);
        self.job_state = JobState::Estopped;
        let pin = self.active_pwm_pin;
        let freq = self.active_pwm_freq;

        if let Some(t) = self.transport.as_mut() {
            let _ = t.send_and_recv(&cmd_queued_force_stop_exec(), POLL_TIMEOUT);
            let _ = t.send_and_recv(&cmd_queued_clear(), POLL_TIMEOUT);
            let _ = t.send_and_recv(&cmd_set_jog(false, JogCmd::Idle), POLL_TIMEOUT);
            let _ = t.send_and_recv(&cmd_set_end_effector_laser(false, false, false), POLL_TIMEOUT);
            let _ = t.send_and_recv(&cmd_set_io_pwm(pin, freq, 0.0, false), POLL_TIMEOUT);
        }
        self.laser_active = false;
        self.flush_packets();
        self.emit_job_progress(JobState::Estopped, Some("E-STOP triggered".to_string()));
        self.job_window = None;
        self.emit_queue_status();
        Ok(())
    }

    fn handle_priority(&mut self, cmd: PriorityCmd) {
        match cmd {
            PriorityCmd::EStop(reply) => {
                let res = self.execute_estop();
                let _ = reply.send(res);
            }
            PriorityCmd::JogStop(reply) => {
                let res = if let Some(t) = self.transport.as_mut() {
                    t.send_and_recv(&cmd_set_jog(false, JogCmd::Idle), POLL_TIMEOUT)
                        .map(|_| ())
                } else {
                    Ok(())
                };
                self.flush_packets();
                let _ = reply.send(res);
            }
        }
    }

    fn pump_job_window(&mut self) {
        if self.job_state != JobState::Running || self.estop_flag.load(Ordering::SeqCst) {
            return;
        }
        let Some(t) = self.transport.as_mut() else {
            self.job_state = JobState::Error;
            return;
        };

        // Poll current device queue index
        if let Ok(rx) = t.send_and_recv(&cmd_get_queued_current_index(), POLL_TIMEOUT) {
            if let Ok(dev_idx) = parse_u64_param(&rx.params) {
                self.current_queue_index = dev_idx;
                if let Some(w) = self.job_window.as_mut() {
                    w.advance_device_index(dev_idx);
                }
            }
        }

        // Fill sliding window up to target capacity
        let mut pushed_any = false;
        let mut error_msg: Option<String> = None;

        while let Some(w) = self.job_window.as_mut() {
            if !w.can_push() {
                break;
            }
            let Some((job_idx, cmd)) = w.peek_next().map(|(i, c)| (i, c.clone())) else {
                break;
            };
            let frame = cmd.to_frame();
            match t.send_and_recv(&frame, CMD_TIMEOUT) {
                Ok(rx) => {
                    let dev_q_idx = parse_u64_param(&rx.params)
                        .unwrap_or(self.current_queue_index + w.in_flight_len() as u64 + 1);
                    w.on_enqueued(job_idx, dev_q_idx);
                    match cmd {
                        JobCommand::LaserDigital { enable_ctrl, on } => {
                            self.laser_active = enable_ctrl && on;
                        }
                        JobCommand::LaserPwm { duty_cycle, .. } => {
                            self.laser_active = duty_cycle > 0.0;
                        }
                        _ => {}
                    }
                    pushed_any = true;
                }
                Err(e) => {
                    error_msg = Some(e.to_string());
                    break;
                }
            }
        }

        self.flush_packets();

        if let Some(msg) = error_msg {
            self.force_laser_off_immediate();
            self.job_state = JobState::Error;
            self.emit_job_progress(JobState::Error, Some(msg));
            self.job_window = None;
            self.emit_queue_status();
            return;
        }

        let finished = self.job_window.as_ref().is_some_and(|w| w.is_finished());
        if finished {
            self.force_laser_off_immediate();
            self.job_state = JobState::Completed;
            self.emit_job_progress(JobState::Completed, Some("Job finished".to_string()));
            self.job_window = None;
            self.emit_queue_status();
        } else if pushed_any || self.job_window.is_some() {
            self.emit_job_progress(JobState::Running, None);
        }
    }

    fn handle_normal(&mut self, cmd: ActorCmd) {
        match cmd {
            ActorCmd::ConnectSerial { port, reply } => {
                if let Some(mut old) = self.transport.take() {
                    old.close();
                }
                self.job_window = None;
                self.job_state = JobState::Idle;
                self.laser_active = false;
                match SerialTransport::open(&port, 115_200) {
                    Ok(t) => {
                        self.transport = Some(Box::new(t));
                        self.estop_flag.store(false, Ordering::SeqCst);
                        self.emit_queue_status();
                        let _ = reply.send(Ok(self.status()));
                    }
                    Err(e) => {
                        self.emit_queue_status();
                        let _ = reply.send(Err(e));
                    }
                }
            }
            ActorCmd::ConnectMock { reply } => {
                if let Some(mut old) = self.transport.take() {
                    old.close();
                }
                self.job_window = None;
                self.job_state = JobState::Idle;
                self.laser_active = false;
                self.transport = Some(Box::new(MockTransport::new()));
                self.estop_flag.store(false, Ordering::SeqCst);
                self.emit_queue_status();
                let _ = reply.send(Ok(self.status()));
            }
            ActorCmd::Disconnect { reply } => {
                self.force_laser_off_immediate();
                if let Some(mut old) = self.transport.take() {
                    old.close();
                }
                self.job_window = None;
                self.job_state = JobState::Idle;
                self.laser_active = false;
                self.emit_queue_status();
                let _ = reply.send(self.status());
            }
            ActorCmd::ClearEStop { reply } => {
                self.estop_flag.store(false, Ordering::SeqCst);
                if self.job_state == JobState::Estopped {
                    self.job_state = JobState::Idle;
                }
                if let Some(t) = self.transport.as_mut() {
                    let _ = t.send_and_recv(&cmd_queued_start_exec(), POLL_TIMEOUT);
                }
                self.flush_packets();
                self.emit_queue_status();
                let _ = reply.send(self.status());
            }
            ActorCmd::Home { reply } => {
                let res = self.require_ready().and_then(|_| {
                    let t = self.transport.as_mut().unwrap();
                    let _ = t.send_and_recv(&cmd_queued_start_exec(), CMD_TIMEOUT)?;
                    t.send_and_recv(&cmd_set_home(true), CMD_TIMEOUT).map(|_| ())
                });
                self.flush_packets();
                let _ = reply.send(res);
            }
            ActorCmd::ClearAlarms { reply } => {
                let res = if let Some(t) = self.transport.as_mut() {
                    t.send_and_recv(&cmd_clear_all_alarms(), CMD_TIMEOUT)
                        .map(|_| ())
                } else {
                    Err(DobotError::NotConnected)
                };
                self.flush_packets();
                let _ = reply.send(res);
            }
            ActorCmd::JogStart {
                is_joint,
                cmd: jog,
                reply,
            } => {
                let res = self.require_ready().and_then(|_| {
                    let t = self.transport.as_mut().unwrap();
                    t.send_and_recv(&cmd_set_jog(is_joint, jog), POLL_TIMEOUT)
                        .map(|_| ())
                });
                self.flush_packets();
                let _ = reply.send(res);
            }
            ActorCmd::MoveStep {
                dx,
                dy,
                dz,
                dr,
                reply,
            } => {
                let res = self.require_ready().and_then(|_| {
                    let target_x = self.last_pose.x + dx;
                    let target_y = self.last_pose.y + dy;
                    let target_z = self.last_pose.z + dz;
                    let target_r = self.last_pose.r + dr;
                    let t = self.transport.as_mut().unwrap();
                    let _ = t.send_and_recv(&cmd_queued_start_exec(), CMD_TIMEOUT)?;
                    t.send_and_recv(
                        &cmd_set_ptp(PtpMode::MovlXyz, target_x, target_y, target_z, target_r, true),
                        CMD_TIMEOUT,
                    )
                    .map(|_| ())
                });
                self.flush_packets();
                let _ = reply.send(res);
            }
            ActorCmd::SetMotionParams {
                velocity_ratio,
                acceleration_ratio,
                xyz_vel,
                xyz_acc,
                r_vel,
                r_acc,
                jump_height,
                z_limit,
                reply,
            } => {
                let res = self.require_ready().and_then(|_| {
                    let t = self.transport.as_mut().unwrap();
                    t.send_and_recv(
                        &cmd_set_ptp_common_params(velocity_ratio, acceleration_ratio, false),
                        CMD_TIMEOUT,
                    )?;
                    t.send_and_recv(
                        &cmd_set_ptp_coordinate_params(xyz_vel, r_vel, xyz_acc, r_acc, false),
                        CMD_TIMEOUT,
                    )?;
                    t.send_and_recv(
                        &cmd_set_ptp_jump_params(jump_height, z_limit, false),
                        CMD_TIMEOUT,
                    )
                    .map(|_| ())
                });
                self.flush_packets();
                let _ = reply.send(res);
            }
            ActorCmd::SetLaserDigital {
                enable_ctrl,
                on,
                reply,
            } => {
                let res = if on {
                    self.require_ready()
                } else if self.transport.is_some() {
                    Ok(())
                } else {
                    Err(DobotError::NotConnected)
                }
                .and_then(|_| {
                    let t = self.transport.as_mut().unwrap();
                    t.send_and_recv(
                        &cmd_set_end_effector_laser(enable_ctrl, on, false),
                        CMD_TIMEOUT,
                    )
                    .map(|_| ())
                });
                if res.is_ok() {
                    self.laser_active = enable_ctrl && on;
                }
                self.flush_packets();
                self.emit_queue_status();
                let _ = reply.send(res);
            }
            ActorCmd::SetLaserPwm {
                pin,
                frequency,
                duty_cycle,
                reply,
            } => {
                let res = if duty_cycle > 0.0 {
                    self.require_ready()
                } else if self.transport.is_some() {
                    Ok(())
                } else {
                    Err(DobotError::NotConnected)
                }
                .and_then(|_| {
                    self.active_pwm_pin = pin;
                    self.active_pwm_freq = frequency;
                    let t = self.transport.as_mut().unwrap();
                    t.send_and_recv(&cmd_set_io_multiplexing(pin, IoFunction::Pwm, false), CMD_TIMEOUT)?;
                    t.send_and_recv(
                        &cmd_set_io_pwm(pin, frequency, duty_cycle.clamp(0.0, 100.0), false),
                        CMD_TIMEOUT,
                    )
                    .map(|_| ())
                });
                if res.is_ok() {
                    self.laser_active = duty_cycle > 0.0;
                }
                self.flush_packets();
                self.emit_queue_status();
                let _ = reply.send(res);
            }
            ActorCmd::SetSuction {
                enable_ctrl,
                suck,
                reply,
            } => {
                let res = self.require_ready().and_then(|_| {
                    let t = self.transport.as_mut().unwrap();
                    t.send_and_recv(
                        &cmd_set_end_effector_suction_cup(enable_ctrl, suck, false),
                        CMD_TIMEOUT,
                    )
                    .map(|_| ())
                });
                self.flush_packets();
                let _ = reply.send(res);
            }
            ActorCmd::SetGripper {
                enable_ctrl,
                grip,
                reply,
            } => {
                let res = self.require_ready().and_then(|_| {
                    let t = self.transport.as_mut().unwrap();
                    t.send_and_recv(
                        &cmd_set_end_effector_gripper(enable_ctrl, grip, false),
                        CMD_TIMEOUT,
                    )
                    .map(|_| ())
                });
                self.flush_packets();
                let _ = reply.send(res);
            }
            ActorCmd::StartJob {
                commands,
                pwm_pin,
                pwm_frequency,
                reply,
            } => {
                if commands.is_empty() {
                    let _ = reply.send(Err(DobotError::InvalidArgument(
                        "job contains no commands".to_string(),
                    )));
                    return;
                }
                let res = self.require_ready().and_then(|_| {
                    if let Some(pin) = pwm_pin {
                        self.active_pwm_pin = pin;
                    }
                    if let Some(freq) = pwm_frequency {
                        self.active_pwm_freq = freq;
                    }
                    let t = self.transport.as_mut().unwrap();
                    let _ = t.send_and_recv(&cmd_queued_stop_exec(), CMD_TIMEOUT)?;
                    let _ = t.send_and_recv(&cmd_queued_clear(), CMD_TIMEOUT)?;

                    if let Some(pin) = pwm_pin {
                        let _ = t.send_and_recv(
                            &cmd_set_io_multiplexing(pin, IoFunction::Pwm, false),
                            CMD_TIMEOUT,
                        )?;
                    }

                    if let Ok(rx) = t.send_and_recv(&cmd_get_queued_current_index(), CMD_TIMEOUT) {
                        if let Ok(idx) = parse_u64_param(&rx.params) {
                            self.current_queue_index = idx;
                        }
                    }

                    self.job_window = Some(QueueWindow::new(commands, DEFAULT_WINDOW_SIZE));
                    self.job_state = JobState::Running;
                    // Push initial window before starting exec
                    let mut pushed_err = None;
                    while let Some(w) = self.job_window.as_mut() {
                        if !w.can_push() {
                            break;
                        }
                        let Some((job_idx, jcmd)) = w.peek_next().map(|(i, c)| (i, c.clone()))
                        else {
                            break;
                        };
                        match t.send_and_recv(&jcmd.to_frame(), CMD_TIMEOUT) {
                            Ok(rx) => {
                                let dev_q_idx = parse_u64_param(&rx.params).unwrap_or(
                                    self.current_queue_index + w.in_flight_len() as u64 + 1,
                                );
                                w.on_enqueued(job_idx, dev_q_idx);
                            }
                            Err(e) => {
                                pushed_err = Some(e);
                                break;
                            }
                        }
                    }
                    if let Some(e) = pushed_err {
                        self.job_window = None;
                        self.job_state = JobState::Error;
                        return Err(e);
                    }
                    t.send_and_recv(&cmd_queued_start_exec(), CMD_TIMEOUT)
                        .map(|_| ())
                });
                self.flush_packets();
                if res.is_ok() {
                    self.emit_job_progress(JobState::Running, None);
                }
                self.emit_queue_status();
                let _ = reply.send(res);
            }
            ActorCmd::PauseJob { reply } => {
                let res = if self.job_state == JobState::Running {
                    if let Some(t) = self.transport.as_mut() {
                        let r = t.send_and_recv(&cmd_queued_stop_exec(), CMD_TIMEOUT);
                        if r.is_ok() {
                            self.job_state = JobState::Paused;
                        }
                        r.map(|_| ())
                    } else {
                        Err(DobotError::NotConnected)
                    }
                } else {
                    Ok(())
                };
                self.flush_packets();
                self.emit_job_progress(self.job_state, None);
                self.emit_queue_status();
                let _ = reply.send(res);
            }
            ActorCmd::ResumeJob { reply } => {
                let res = if self.job_state == JobState::Paused {
                    self.require_ready().and_then(|_| {
                        let t = self.transport.as_mut().unwrap();
                        let r = t.send_and_recv(&cmd_queued_start_exec(), CMD_TIMEOUT);
                        if r.is_ok() {
                            self.job_state = JobState::Running;
                        }
                        r.map(|_| ())
                    })
                } else {
                    Ok(())
                };
                self.flush_packets();
                self.emit_job_progress(self.job_state, None);
                self.emit_queue_status();
                let _ = reply.send(res);
            }
            ActorCmd::StopJob { reply } => {
                if let Some(t) = self.transport.as_mut() {
                    let _ = t.send_and_recv(&cmd_queued_stop_exec(), CMD_TIMEOUT);
                    let _ = t.send_and_recv(&cmd_queued_clear(), CMD_TIMEOUT);
                }
                self.force_laser_off_immediate();
                self.job_state = JobState::Stopped;
                self.emit_job_progress(JobState::Stopped, Some("Job stopped".to_string()));
                self.job_window = None;
                self.flush_packets();
                self.emit_queue_status();
                let _ = reply.send(Ok(()));
            }
        }
    }
}

fn run_actor(
    app: AppHandle,
    mut normal_rx: mpsc::Receiver<ActorCmd>,
    mut priority_rx: mpsc::Receiver<PriorityCmd>,
    estop_flag: Arc<AtomicBool>,
) {
    let mut state = ActorState {
        app,
        transport: None,
        estop_flag,
        last_pose: Pose::default(),
        current_queue_index: 0,
        active_pwm_pin: 4,
        active_pwm_freq: 1000.0,
        laser_active: false,
        job_window: None,
        job_state: JobState::Idle,
    };

    let mut last_pose_poll = Instant::now();
    let mut last_alarm_poll = Instant::now();
    let mut last_queue_poll = Instant::now();

    loop {
        // 1. Always drain high-priority commands first (E-STOP / JogStop)
        while let Ok(pcmd) = priority_rx.try_recv() {
            state.handle_priority(pcmd);
        }

        // 2. Drain pending normal commands (one per cycle so priority stays responsive)
        match normal_rx.try_recv() {
            Ok(cmd) => {
                state.handle_normal(cmd);
                continue;
            }
            Err(mpsc::error::TryRecvError::Disconnected) => break,
            Err(mpsc::error::TryRecvError::Empty) => {}
        }

        // 3. Periodic telemetry polling when connected
        if state.transport.is_some() {
            let now = Instant::now();

            if now.duration_since(last_queue_poll) >= QUEUE_POLL_INTERVAL {
                last_queue_poll = now;
                if state.job_state == JobState::Running {
                    state.pump_job_window();
                } else if let Some(t) = state.transport.as_mut() {
                    if let Ok(rx) = t.send_and_recv(&cmd_get_queued_current_index(), POLL_TIMEOUT) {
                        if let Ok(idx) = parse_u64_param(&rx.params) {
                            state.current_queue_index = idx;
                        }
                    }
                    state.flush_packets();
                    state.emit_queue_status();
                }
            }

            if now.duration_since(last_pose_poll) >= POSE_POLL_INTERVAL {
                last_pose_poll = now;
                if let Some(t) = state.transport.as_mut() {
                    if let Ok(rx) = t.send_and_recv(&cmd_get_pose(), POLL_TIMEOUT) {
                        if let Ok(pose) = Pose::from_params(&rx.params) {
                            state.last_pose = pose;
                            let _ = state.app.emit("pose", pose);
                        }
                    }
                }
                state.flush_packets();
            }

            if now.duration_since(last_alarm_poll) >= ALARM_POLL_INTERVAL {
                last_alarm_poll = now;
                if let Some(t) = state.transport.as_mut() {
                    if let Ok(rx) = t.send_and_recv(&cmd_get_alarms_state(), POLL_TIMEOUT) {
                        let snap: AlarmsSnapshot = decode_alarms_state(&rx.params);
                        let _ = state.app.emit("alarms", snap);
                    }
                }
                state.flush_packets();
            }
        }

        thread::sleep(Duration::from_millis(12));
    }
}
