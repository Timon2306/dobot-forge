use serde::{Deserialize, Serialize};

use crate::error::DobotError;

pub const FRAME_HEADER: [u8; 2] = [0xAA, 0xAA];
pub const MAX_PARAMS_LEN: usize = 240;

pub const CMD_GET_POSE: u8 = 10;
pub const CMD_GET_ALARMS_STATE: u8 = 20;
pub const CMD_CLEAR_ALL_ALARMS_STATE: u8 = 21;
pub const CMD_SET_HOME: u8 = 31;
pub const CMD_SET_END_EFFECTOR_LASER: u8 = 61;
pub const CMD_SET_END_EFFECTOR_SUCTION_CUP: u8 = 62;
pub const CMD_SET_END_EFFECTOR_GRIPPER: u8 = 63;
pub const CMD_SET_JOG_CMD: u8 = 73;
pub const CMD_SET_PTP_COORDINATE_PARAMS: u8 = 81;
pub const CMD_SET_PTP_JUMP_PARAMS: u8 = 82;
pub const CMD_SET_PTP_COMMON_PARAMS: u8 = 83;
pub const CMD_SET_PTP_CMD: u8 = 84;
pub const CMD_SET_IO_MULTIPLEXING: u8 = 130;
pub const CMD_SET_IO_PWM: u8 = 132;
pub const CMD_QUEUED_START_EXEC: u8 = 240;
pub const CMD_QUEUED_STOP_EXEC: u8 = 241;
pub const CMD_QUEUED_FORCE_STOP_EXEC: u8 = 242;
pub const CMD_QUEUED_CLEAR: u8 = 245;
pub const CMD_GET_QUEUED_CURRENT_INDEX: u8 = 246;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Frame {
    pub id: u8,
    pub rw: bool,
    pub is_queued: bool,
    pub params: Vec<u8>,
}

impl Frame {
    pub fn new(id: u8, rw: bool, is_queued: bool, params: Vec<u8>) -> Self {
        Self {
            id,
            rw,
            is_queued,
            params,
        }
    }

    #[inline]
    pub fn ctrl_byte(&self) -> u8 {
        let mut ctrl = 0u8;
        if self.rw {
            ctrl |= 0x01;
        }
        if self.is_queued {
            ctrl |= 0x02;
        }
        ctrl
    }

    pub fn encode(&self) -> Vec<u8> {
        let len = 2u8.saturating_add(self.params.len() as u8);
        let ctrl = self.ctrl_byte();
        let checksum = compute_checksum(self.id, ctrl, &self.params);

        let mut out = Vec::with_capacity(6 + self.params.len());
        out.extend_from_slice(&FRAME_HEADER);
        out.push(len);
        out.push(self.id);
        out.push(ctrl);
        out.extend_from_slice(&self.params);
        out.push(checksum);
        out
    }

    pub fn to_hex(&self) -> String {
        format_hex(&self.encode())
    }
}

pub fn format_hex(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect::<Vec<_>>()
        .join(" ")
}

#[inline]
pub fn compute_checksum(id: u8, ctrl: u8, params: &[u8]) -> u8 {
    let mut sum = id.wrapping_add(ctrl);
    for &b in params {
        sum = sum.wrapping_add(b);
    }
    0u8.wrapping_sub(sum)
}

#[inline]
pub fn verify_checksum(id: u8, ctrl: u8, params: &[u8], checksum: u8) -> bool {
    let mut sum = id.wrapping_add(ctrl);
    for &b in params {
        sum = sum.wrapping_add(b);
    }
    sum.wrapping_add(checksum) == 0
}

/// Stateful stream decoder that resynchronizes across arbitrary noise bytes.
#[derive(Debug, Default)]
pub struct FrameDecoder {
    buf: Vec<u8>,
}

impl FrameDecoder {
    pub fn new() -> Self {
        Self {
            buf: Vec::with_capacity(256),
        }
    }

    pub fn push(&mut self, data: &[u8]) {
        self.buf.extend_from_slice(data);
    }

    pub fn clear(&mut self) {
        self.buf.clear();
    }

    pub fn next_frame(&mut self) -> Option<Frame> {
        loop {
            if self.buf.len() < 2 {
                return None;
            }
            // Find 0xAA 0xAA header
            let pos = self.buf.windows(2).position(|w| w == FRAME_HEADER);
            let Some(start) = pos else {
                // Keep trailing 0xAA if present (might be start of next header)
                if self.buf.last() == Some(&0xAA) {
                    self.buf.clear();
                    self.buf.push(0xAA);
                } else {
                    self.buf.clear();
                }
                return None;
            };
            if start > 0 {
                self.buf.drain(..start);
            }
            if self.buf.len() < 3 {
                return None;
            }
            let len = self.buf[2] as usize;
            if len < 2 || len > MAX_PARAMS_LEN + 2 {
                // False sync header; advance past first 0xAA and retry
                self.buf.drain(..1);
                continue;
            }
            let total_len = 2 + 1 + len + 1;
            if self.buf.len() < total_len {
                return None;
            }

            let id = self.buf[3];
            let ctrl = self.buf[4];
            let params_end = 3 + len;
            let params = &self.buf[5..params_end];
            let checksum = self.buf[params_end];

            if !verify_checksum(id, ctrl, params, checksum) {
                // Corrupt frame; drop first header byte and keep searching
                self.buf.drain(..1);
                continue;
            }

            let frame = Frame {
                id,
                rw: (ctrl & 0x01) != 0,
                is_queued: (ctrl & 0x02) != 0,
                params: params.to_vec(),
            };
            self.buf.drain(..total_len);
            return Some(frame);
        }
    }
}

pub fn command_name(id: u8) -> &'static str {
    match id {
        CMD_GET_POSE => "GetPose",
        CMD_GET_ALARMS_STATE => "GetAlarmsState",
        CMD_CLEAR_ALL_ALARMS_STATE => "ClearAllAlarmsState",
        CMD_SET_HOME => "SetHOMECmd",
        CMD_SET_END_EFFECTOR_LASER => "SetEndEffectorLaser",
        CMD_SET_END_EFFECTOR_SUCTION_CUP => "SetEndEffectorSuctionCup",
        CMD_SET_END_EFFECTOR_GRIPPER => "SetEndEffectorGripper",
        CMD_SET_JOG_CMD => "SetJOGCmd",
        CMD_SET_PTP_COORDINATE_PARAMS => "SetPTPCoordinateParams",
        CMD_SET_PTP_JUMP_PARAMS => "SetPTPJumpParams",
        CMD_SET_PTP_COMMON_PARAMS => "SetPTPCommonParams",
        CMD_SET_PTP_CMD => "SetPTPCmd",
        CMD_SET_IO_MULTIPLEXING => "SetIOMultiplexing",
        CMD_SET_IO_PWM => "SetIOPWM",
        CMD_QUEUED_START_EXEC => "QueuedCmdStartExec",
        CMD_QUEUED_STOP_EXEC => "QueuedCmdStopExec",
        CMD_QUEUED_FORCE_STOP_EXEC => "QueuedCmdForceStopExec",
        CMD_QUEUED_CLEAR => "QueuedCmdClear",
        CMD_GET_QUEUED_CURRENT_INDEX => "GetQueuedCmdCurrentIndex",
        _ => "Unknown",
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
pub struct Pose {
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub r: f32,
    pub j1: f32,
    pub j2: f32,
    pub j3: f32,
    pub j4: f32,
}

impl Pose {
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut b = Vec::with_capacity(32);
        for v in [
            self.x, self.y, self.z, self.r, self.j1, self.j2, self.j3, self.j4,
        ] {
            b.extend_from_slice(&v.to_le_bytes());
        }
        b
    }

    pub fn from_params(params: &[u8]) -> Result<Self, DobotError> {
        if params.len() < 32 {
            return Err(DobotError::Protocol(format!(
                "GetPose expected 32 bytes, got {}",
                params.len()
            )));
        }
        let read_f32 = |offset: usize| -> f32 {
            let arr: [u8; 4] = params[offset..offset + 4].try_into().unwrap();
            f32::from_le_bytes(arr)
        };
        Ok(Self {
            x: read_f32(0),
            y: read_f32(4),
            z: read_f32(8),
            r: read_f32(12),
            j1: read_f32(16),
            j2: read_f32(20),
            j3: read_f32(24),
            j4: read_f32(28),
        })
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[repr(u8)]
pub enum PtpMode {
    JumpXyz = 0,
    MovjXyz = 1,
    MovlXyz = 2,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[repr(u8)]
pub enum JogCmd {
    Idle = 0,
    Ap = 1,
    An = 2,
    Bp = 3,
    Bn = 4,
    Cp = 5,
    Cn = 6,
    Dp = 7,
    Dn = 8,
}

impl TryFrom<u8> for JogCmd {
    type Error = DobotError;
    fn try_from(value: u8) -> Result<Self, Self::Error> {
        match value {
            0 => Ok(Self::Idle),
            1 => Ok(Self::Ap),
            2 => Ok(Self::An),
            3 => Ok(Self::Bp),
            4 => Ok(Self::Bn),
            5 => Ok(Self::Cp),
            6 => Ok(Self::Cn),
            7 => Ok(Self::Dp),
            8 => Ok(Self::Dn),
            _ => Err(DobotError::InvalidArgument(format!("invalid JOG cmd {value}"))),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[repr(u8)]
pub enum IoFunction {
    Dummy = 0,
    Do = 1,
    Pwm = 2,
    Di = 3,
    Adc = 4,
    Dipu = 5,
    Dipd = 6,
}

// --- Command Builders ---

pub fn cmd_get_pose() -> Frame {
    Frame::new(CMD_GET_POSE, false, false, Vec::new())
}

pub fn cmd_get_alarms_state() -> Frame {
    Frame::new(CMD_GET_ALARMS_STATE, false, false, Vec::new())
}

pub fn cmd_clear_all_alarms() -> Frame {
    Frame::new(CMD_CLEAR_ALL_ALARMS_STATE, true, false, Vec::new())
}

pub fn cmd_set_home(is_queued: bool) -> Frame {
    Frame::new(CMD_SET_HOME, true, is_queued, 0u32.to_le_bytes().to_vec())
}

pub fn cmd_set_end_effector_laser(enable_ctrl: bool, on: bool, is_queued: bool) -> Frame {
    Frame::new(
        CMD_SET_END_EFFECTOR_LASER,
        true,
        is_queued,
        vec![u8::from(enable_ctrl), u8::from(on)],
    )
}

pub fn cmd_set_end_effector_suction_cup(enable_ctrl: bool, suck: bool, is_queued: bool) -> Frame {
    Frame::new(
        CMD_SET_END_EFFECTOR_SUCTION_CUP,
        true,
        is_queued,
        vec![u8::from(enable_ctrl), u8::from(suck)],
    )
}

pub fn cmd_set_end_effector_gripper(enable_ctrl: bool, grip: bool, is_queued: bool) -> Frame {
    Frame::new(
        CMD_SET_END_EFFECTOR_GRIPPER,
        true,
        is_queued,
        vec![u8::from(enable_ctrl), u8::from(grip)],
    )
}

pub fn cmd_set_jog(is_joint: bool, cmd: JogCmd) -> Frame {
    Frame::new(CMD_SET_JOG_CMD, true, false, vec![u8::from(is_joint), cmd as u8])
}

pub fn cmd_set_ptp_coordinate_params(
    xyz_vel: f32,
    r_vel: f32,
    xyz_acc: f32,
    r_acc: f32,
    is_queued: bool,
) -> Frame {
    let mut params = Vec::with_capacity(16);
    params.extend_from_slice(&xyz_vel.to_le_bytes());
    params.extend_from_slice(&r_vel.to_le_bytes());
    params.extend_from_slice(&xyz_acc.to_le_bytes());
    params.extend_from_slice(&r_acc.to_le_bytes());
    Frame::new(CMD_SET_PTP_COORDINATE_PARAMS, true, is_queued, params)
}

pub fn cmd_set_ptp_jump_params(jump_height: f32, z_limit: f32, is_queued: bool) -> Frame {
    let mut params = Vec::with_capacity(8);
    params.extend_from_slice(&jump_height.to_le_bytes());
    params.extend_from_slice(&z_limit.to_le_bytes());
    Frame::new(CMD_SET_PTP_JUMP_PARAMS, true, is_queued, params)
}

pub fn cmd_set_ptp_common_params(
    velocity_ratio: f32,
    acceleration_ratio: f32,
    is_queued: bool,
) -> Frame {
    let mut params = Vec::with_capacity(8);
    params.extend_from_slice(&velocity_ratio.to_le_bytes());
    params.extend_from_slice(&acceleration_ratio.to_le_bytes());
    Frame::new(CMD_SET_PTP_COMMON_PARAMS, true, is_queued, params)
}

pub fn cmd_set_ptp(mode: PtpMode, x: f32, y: f32, z: f32, r: f32, is_queued: bool) -> Frame {
    let mut params = Vec::with_capacity(17);
    params.push(mode as u8);
    params.extend_from_slice(&x.to_le_bytes());
    params.extend_from_slice(&y.to_le_bytes());
    params.extend_from_slice(&z.to_le_bytes());
    params.extend_from_slice(&r.to_le_bytes());
    Frame::new(CMD_SET_PTP_CMD, true, is_queued, params)
}

pub fn cmd_set_io_multiplexing(address: u8, multiplex: IoFunction, is_queued: bool) -> Frame {
    Frame::new(
        CMD_SET_IO_MULTIPLEXING,
        true,
        is_queued,
        vec![address, multiplex as u8],
    )
}

pub fn cmd_set_io_pwm(address: u8, frequency: f32, duty_cycle: f32, is_queued: bool) -> Frame {
    let mut params = Vec::with_capacity(9);
    params.push(address);
    params.extend_from_slice(&frequency.to_le_bytes());
    params.extend_from_slice(&duty_cycle.to_le_bytes());
    Frame::new(CMD_SET_IO_PWM, true, is_queued, params)
}

pub fn cmd_queued_start_exec() -> Frame {
    Frame::new(CMD_QUEUED_START_EXEC, true, false, Vec::new())
}

pub fn cmd_queued_stop_exec() -> Frame {
    Frame::new(CMD_QUEUED_STOP_EXEC, true, false, Vec::new())
}

pub fn cmd_queued_force_stop_exec() -> Frame {
    Frame::new(CMD_QUEUED_FORCE_STOP_EXEC, true, false, Vec::new())
}

pub fn cmd_queued_clear() -> Frame {
    Frame::new(CMD_QUEUED_CLEAR, true, false, Vec::new())
}

pub fn cmd_get_queued_current_index() -> Frame {
    Frame::new(CMD_GET_QUEUED_CURRENT_INDEX, false, false, Vec::new())
}

pub fn parse_u64_param(params: &[u8]) -> Result<u64, DobotError> {
    if params.len() < 8 {
        return Err(DobotError::Protocol(format!(
            "expected u64 (8 bytes), got {}",
            params.len()
        )));
    }
    let arr: [u8; 8] = params[0..8].try_into().unwrap();
    Ok(u64::from_le_bytes(arr))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checksum_wraps_and_verifies() {
        // ID 10, Ctrl 0, no params -> checksum = 246 (0xF6)
        let cs = compute_checksum(10, 0, &[]);
        assert_eq!(cs, 246);
        assert!(verify_checksum(10, 0, &[], cs));
        assert!(!verify_checksum(10, 0, &[], cs.wrapping_add(1)));

        let params = [0x01, 0x02, 0xFF, 0x80];
        let cs2 = compute_checksum(84, 0x03, &params);
        assert!(verify_checksum(84, 0x03, &params, cs2));
    }

    #[test]
    fn get_pose_encode_and_parse_roundtrip() {
        let req = cmd_get_pose().encode();
        assert_eq!(req, vec![0xAA, 0xAA, 0x02, 10, 0x00, 0xF6]);

        let expected = Pose {
            x: 205.5,
            y: -12.25,
            z: 48.0,
            r: 15.0,
            j1: -3.4,
            j2: 22.5,
            j3: 41.75,
            j4: 18.4,
        };
        let resp = Frame::new(CMD_GET_POSE, false, false, expected.to_bytes());
        let encoded = resp.encode();
        let mut dec = FrameDecoder::new();
        dec.push(&encoded);
        let decoded = dec.next_frame().expect("frame should decode");
        assert_eq!(decoded.id, CMD_GET_POSE);
        let parsed = Pose::from_params(&decoded.params).expect("pose should parse");
        assert_eq!(parsed, expected);
    }

    #[test]
    fn ptp_and_laser_and_pwm_layouts_match_spec() {
        let ptp = cmd_set_ptp(PtpMode::MovlXyz, 200.0, 10.0, -5.0, 0.0, true);
        assert_eq!(ptp.id, 84);
        assert_eq!(ptp.ctrl_byte(), 0x03); // rw=1, isQueued=1
        assert_eq!(ptp.params.len(), 17);
        assert_eq!(ptp.params[0], 2);
        assert_eq!(f32::from_le_bytes(ptp.params[1..5].try_into().unwrap()), 200.0);
        assert_eq!(f32::from_le_bytes(ptp.params[5..9].try_into().unwrap()), 10.0);
        assert_eq!(f32::from_le_bytes(ptp.params[9..13].try_into().unwrap()), -5.0);
        assert_eq!(f32::from_le_bytes(ptp.params[13..17].try_into().unwrap()), 0.0);

        let laser_off = cmd_set_end_effector_laser(false, false, false);
        assert_eq!(laser_off.id, 61);
        assert_eq!(laser_off.ctrl_byte(), 0x01);
        assert_eq!(laser_off.params, vec![0, 0]);

        let mux = cmd_set_io_multiplexing(4, IoFunction::Pwm, false);
        assert_eq!(mux.id, 130);
        assert_eq!(mux.params, vec![4, 2]); // IOFunctionPWM = 2

        let pwm = cmd_set_io_pwm(4, 1000.0, 45.5, true);
        assert_eq!(pwm.id, 132);
        assert_eq!(pwm.ctrl_byte(), 0x03);
        assert_eq!(pwm.params.len(), 9);
        assert_eq!(pwm.params[0], 4);
        assert_eq!(f32::from_le_bytes(pwm.params[1..5].try_into().unwrap()), 1000.0);
        assert_eq!(f32::from_le_bytes(pwm.params[5..9].try_into().unwrap()), 45.5);

        let home = cmd_set_home(true);
        assert_eq!(home.id, 31);
        assert_eq!(home.params, vec![0, 0, 0, 0]);
    }

    #[test]
    fn decoder_resyncs_through_noise_and_split_chunks() {
        let valid1 = cmd_get_queued_current_index().encode();
        let valid2 = Frame::new(
            CMD_GET_QUEUED_CURRENT_INDEX,
            false,
            false,
            42u64.to_le_bytes().to_vec(),
        )
        .encode();

        let mut corrupt = valid1.clone();
        *corrupt.last_mut().unwrap() ^= 0xFF;

        let mut stream = Vec::new();
        stream.extend_from_slice(&[0x00, 0xAA, 0x13, 0xFF]); // noise + lone 0xAA
        stream.extend_from_slice(&corrupt); // bad checksum frame
        stream.extend_from_slice(&[0xAA, 0xAA, 0x01, 0x00]); // invalid len=1
        stream.extend_from_slice(&valid1);
        stream.extend_from_slice(&[0xDE, 0xAD, 0xBE]);
        stream.extend_from_slice(&valid2);

        let mut dec = FrameDecoder::new();
        let mut found = Vec::new();
        for chunk in stream.chunks(3) {
            dec.push(chunk);
            while let Some(f) = dec.next_frame() {
                found.push(f);
            }
        }
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].id, CMD_GET_QUEUED_CURRENT_INDEX);
        assert_eq!(parse_u64_param(&found[1].params).unwrap(), 42);
    }

    #[test]
    fn queue_control_commands_have_expected_ids_and_ctrl() {
        assert_eq!(cmd_queued_start_exec().id, 240);
        assert_eq!(cmd_queued_stop_exec().id, 241);
        assert_eq!(cmd_queued_force_stop_exec().id, 242);
        assert_eq!(cmd_queued_clear().id, 245);
        assert_eq!(cmd_get_queued_current_index().id, 246);
        assert_eq!(cmd_queued_force_stop_exec().ctrl_byte(), 0x01);
        assert_eq!(cmd_get_queued_current_index().ctrl_byte(), 0x00);
    }
}
