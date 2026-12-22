use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum DobotError {
    #[error("not connected to any device")]
    NotConnected,

    #[error("permission denied opening serial port {port}: {message}")]
    PermissionDenied { port: String, message: String },

    #[error("serial port error on {port}: {message}")]
    SerialIo { port: String, message: String },

    #[error("communication timeout waiting for response to command ID {command_id}")]
    Timeout { command_id: u8 },

    #[error("protocol error: {0}")]
    Protocol(String),

    #[error("invalid checksum in received frame")]
    BadChecksum,

    #[error("emergency stop is active; clear E-STOP before issuing motion commands")]
    EStopActive,

    #[error("invalid argument: {0}")]
    InvalidArgument(String),

    #[error("internal channel closed")]
    ChannelClosed,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiError {
    pub code: String,
    pub message: String,
    pub port: Option<String>,
    pub linux_hint: Option<String>,
}

impl From<DobotError> for ApiError {
    fn from(err: DobotError) -> Self {
        match &err {
            DobotError::PermissionDenied { port, message } => Self {
                code: "PERMISSION_DENIED".to_string(),
                message: message.clone(),
                port: Some(port.clone()),
                linux_hint: Some(format!(
                    "sudo chmod 666 {port}  # temporary | sudo usermod -aG uucp,dialout $USER  # persistent (re-login)"
                )),
            },
            DobotError::NotConnected => Self {
                code: "NOT_CONNECTED".to_string(),
                message: err.to_string(),
                port: None,
                linux_hint: None,
            },
            DobotError::EStopActive => Self {
                code: "ESTOP_ACTIVE".to_string(),
                message: err.to_string(),
                port: None,
                linux_hint: None,
            },
            DobotError::Timeout { .. } => Self {
                code: "TIMEOUT".to_string(),
                message: err.to_string(),
                port: None,
                linux_hint: None,
            },
            _ => Self {
                code: "INTERNAL".to_string(),
                message: err.to_string(),
                port: None,
                linux_hint: None,
            },
        }
    }
}

impl From<DobotError> for String {
    fn from(err: DobotError) -> Self {
        let fallback = err.to_string();
        serde_json::to_string(&ApiError::from(err)).unwrap_or(fallback)
    }
}
