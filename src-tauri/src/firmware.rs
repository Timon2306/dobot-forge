use std::process::Command;

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FirmwareEnvironment {
    pub avrdude_found: bool,
    pub avrdude_path: Option<String>,
    pub avrdude_version: Option<String>,
}

pub fn check_avrdude() -> FirmwareEnvironment {
    let finder = if cfg!(target_os = "windows") {
        Command::new("where").arg("avrdude").output()
    } else {
        Command::new("which").arg("avrdude").output()
    };

    let avrdude_path = finder
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .and_then(|s| s.lines().next().map(|l| l.trim().to_string()))
        .filter(|s| !s.is_empty());

    if let Some(ref path) = avrdude_path {
        let ver_out = Command::new(path).arg("-?").output().ok();
        let avrdude_version = ver_out.and_then(|o| {
            let combined = format!(
                "{}\n{}",
                String::from_utf8_lossy(&o.stderr),
                String::from_utf8_lossy(&o.stdout)
            );
            combined
                .lines()
                .find(|l| l.to_lowercase().contains("version"))
                .map(|l| l.trim().to_string())
        });
        return FirmwareEnvironment {
            avrdude_found: true,
            avrdude_path,
            avrdude_version,
        };
    }

    FirmwareEnvironment {
        avrdude_found: false,
        avrdude_path: None,
        avrdude_version: None,
    }
}
