use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AlarmEntry {
    pub code: u8,
    pub hex_code: String,
    pub name: String,
    pub category: String,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlarmsSnapshot {
    pub active: Vec<AlarmEntry>,
    pub raw_hex: String,
}

fn describe_alarm(code: u8) -> (&'static str, &'static str) {
    match code {
        0x00 => ("System Reset", "Common"),
        0x01 => ("Undefined Instruction", "Common"),
        0x02 => ("File System Error", "Common"),
        0x03 => ("MCU-FPGA Comm Failure", "Common"),
        0x04 => ("Angle Sensor Reading Error", "Common"),
        0x10 => ("Inverse Kinematics Singularity", "Plan"),
        0x11 => ("Inverse Kinematics Out of Limit", "Plan"),
        0x12 => ("Inverse Kinematics Input Error", "Plan"),
        0x13 => ("Move Command Out of Limit", "Plan"),
        0x14 => ("Arc Parameter Error", "Plan"),
        0x15 => ("Jump Height Limit Exceeded", "Plan"),
        0x20 => ("Motion Planning Singularity", "Move"),
        0x21 => ("Motion Axis Limit", "Move"),
        0x22 => ("Move Beyond Workspace", "Move"),
        0x30 => ("Joint 1 Limit Exceeded", "Limit"),
        0x31 => ("Joint 2 Limit Exceeded", "Limit"),
        0x32 => ("Joint 3 Limit Exceeded", "Limit"),
        0x33 => ("Joint 4 Limit Exceeded", "Limit"),
        0x40 => ("Joint 1 Negative Limit", "Limit"),
        0x41 => ("Joint 2 Negative Limit", "Limit"),
        0x42 => ("Joint 3 Negative Limit", "Limit"),
        0x43 => ("Joint 4 Negative Limit", "Limit"),
        _ => ("Device Alarm", "Device"),
    }
}

pub fn decode_alarms_state(bytes: &[u8]) -> AlarmsSnapshot {
    let raw_hex = bytes
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect::<Vec<_>>()
        .join(" ");

    let mut active = Vec::new();
    for (byte_idx, &b) in bytes.iter().take(16).enumerate() {
        if b == 0 {
            continue;
        }
        for bit_idx in 0..8u8 {
            if (b & (1 << bit_idx)) != 0 {
                let code = (byte_idx as u8) * 8 + bit_idx;
                let (name, category) = describe_alarm(code);
                active.push(AlarmEntry {
                    code,
                    hex_code: format!("0x{code:02X}"),
                    name: name.to_string(),
                    category: category.to_string(),
                });
            }
        }
    }

    AlarmsSnapshot { active, raw_hex }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_alarm_bitmask() {
        let mut raw = [0u8; 16];
        raw[0] = 0b0000_0010; // 0x01 Undefined Instruction
        raw[2] = 0b0000_0001; // 0x10 IK Singularity
        let snap = decode_alarms_state(&raw);
        assert_eq!(snap.active.len(), 2);
        assert_eq!(snap.active[0].code, 0x01);
        assert_eq!(snap.active[1].code, 0x10);
    }
}
