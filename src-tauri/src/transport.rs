use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serialport::SerialPortType;

use crate::error::DobotError;
use crate::protocol::{command_name, Frame};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RawPacketEvent {
    pub direction: &'static str,
    pub timestamp_ms: u64,
    pub id: u8,
    pub name: String,
    pub rw: bool,
    pub is_queued: bool,
    pub hex: String,
}

impl RawPacketEvent {
    pub fn from_frame(direction: &'static str, frame: &Frame) -> Self {
        let timestamp_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        Self {
            direction,
            timestamp_ms,
            id: frame.id,
            name: command_name(frame.id).to_string(),
            rw: frame.rw,
            is_queued: frame.is_queued,
            hex: frame.to_hex(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortInfo {
    pub path: String,
    pub vid: Option<u16>,
    pub pid: Option<u16>,
    pub chip_label: Option<String>,
    pub product: Option<String>,
    pub is_preferred: bool,
}

fn identify_chip(vid: u16, pid: u16) -> Option<&'static str> {
    match (vid, pid) {
        (0x10C4, 0xEA60) => Some("CP210x"),
        (0x1A86, 0x7523) => Some("CH340"),
        (0x1A86, 0x55D4) => Some("CH9102"),
        (0x0403, 0x6001) => Some("FTDI"),
        _ => None,
    }
}

pub fn list_serial_ports() -> Vec<PortInfo> {
    let Ok(ports) = serialport::available_ports() else {
        return Vec::new();
    };

    let mut out: Vec<PortInfo> = ports
        .into_iter()
        .map(|p| {
            let (vid, pid, product) = match p.port_type {
                SerialPortType::UsbPort(usb) => (Some(usb.vid), Some(usb.pid), usb.product),
                _ => (None, None, None),
            };
            let chip_label = match (vid, pid) {
                (Some(v), Some(pd)) => identify_chip(v, pd).map(str::to_string),
                _ => None,
            };
            let is_usb_tty =
                p.port_name.contains("ttyUSB") || p.port_name.contains("ttyACM") || chip_label.is_some();
            PortInfo {
                path: p.port_name,
                vid,
                pid,
                chip_label,
                product,
                is_preferred: is_usb_tty,
            }
        })
        .collect();

    out.sort_by(|a, b| {
        b.is_preferred
            .cmp(&a.is_preferred)
            .then_with(|| a.path.cmp(&b.path))
    });
    out
}

pub trait DobotTransport: Send {
    fn send_and_recv(&mut self, frame: &Frame, timeout: Duration) -> Result<Frame, DobotError>;
    fn drain_packets(&mut self) -> Vec<RawPacketEvent>;
    fn close(&mut self);
    fn port_name(&self) -> &str;
    fn is_mock(&self) -> bool;
}
