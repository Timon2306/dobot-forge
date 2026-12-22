use std::io::{ErrorKind, Read, Write};
use std::time::{Duration, Instant};

use serialport::{DataBits, FlowControl, Parity, SerialPort, StopBits};

use crate::error::DobotError;
use crate::protocol::{Frame, FrameDecoder};
use crate::transport::{DobotTransport, RawPacketEvent};

pub struct SerialTransport {
    port_name: String,
    port: Box<dyn SerialPort>,
    decoder: FrameDecoder,
    packet_log: Vec<RawPacketEvent>,
}

impl SerialTransport {
    pub fn open(port_name: &str, baud_rate: u32) -> Result<Self, DobotError> {
        let port = serialport::new(port_name, baud_rate)
            .data_bits(DataBits::Eight)
            .parity(Parity::None)
            .stop_bits(StopBits::One)
            .flow_control(FlowControl::None)
            .timeout(Duration::from_millis(60))
            .open()
            .map_err(|e| {
                let msg = e.to_string();
                let is_perm = e.kind == serialport::ErrorKind::Io(ErrorKind::PermissionDenied)
                    || msg.to_lowercase().contains("permission denied");
                if is_perm {
                    DobotError::PermissionDenied {
                        port: port_name.to_string(),
                        message: msg,
                    }
                } else {
                    DobotError::SerialIo {
                        port: port_name.to_string(),
                        message: msg,
                    }
                }
            })?;

        Ok(Self {
            port_name: port_name.to_string(),
            port,
            decoder: FrameDecoder::new(),
            packet_log: Vec::with_capacity(64),
        })
    }

    fn record(&mut self, dir: &'static str, frame: &Frame) {
        if self.packet_log.len() >= 256 {
            self.packet_log.drain(..128);
        }
        self.packet_log.push(RawPacketEvent::from_frame(dir, frame));
    }
}

impl DobotTransport for SerialTransport {
    fn send_and_recv(&mut self, frame: &Frame, timeout: Duration) -> Result<Frame, DobotError> {
        let encoded = frame.encode();
        self.record("TX", frame);

        self.port
            .write_all(&encoded)
            .map_err(|e| DobotError::SerialIo {
                port: self.port_name.clone(),
                message: e.to_string(),
            })?;
        let _ = self.port.flush();

        let deadline = Instant::now() + timeout;
        let mut scratch = [0u8; 256];

        loop {
            while let Some(rx) = self.decoder.next_frame() {
                self.record("RX", &rx);
                if rx.id == frame.id {
                    return Ok(rx);
                }
            }

            if Instant::now() >= deadline {
                return Err(DobotError::Timeout {
                    command_id: frame.id,
                });
            }

            match self.port.read(&mut scratch) {
                Ok(n) if n > 0 => {
                    self.decoder.push(&scratch[..n]);
                }
                Ok(_) => {}
                Err(e) if e.kind() == ErrorKind::TimedOut => {}
                Err(e) if e.kind() == ErrorKind::Interrupted => {}
                Err(e) => {
                    return Err(DobotError::SerialIo {
                        port: self.port_name.clone(),
                        message: e.to_string(),
                    });
                }
            }
        }
    }

    fn drain_packets(&mut self) -> Vec<RawPacketEvent> {
        std::mem::take(&mut self.packet_log)
    }

    fn close(&mut self) {
        self.decoder.clear();
        self.packet_log.clear();
    }

    fn port_name(&self) -> &str {
        &self.port_name
    }

    fn is_mock(&self) -> bool {
        false
    }
}
