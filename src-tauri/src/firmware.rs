use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredHex {
    pub path: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub source: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FirmwareEnvironment {
    pub avrdude_found: bool,
    pub avrdude_path: Option<String>,
    pub avrdude_version: Option<String>,
    pub discovered_hex: Vec<DiscoveredHex>,
    pub searched_locations: Vec<String>,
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

    let avrdude_version = avrdude_path.as_ref().and_then(|path| {
        let ver_out = Command::new(path).arg("-?").output().ok()?;
        let combined = format!(
            "{}\n{}",
            String::from_utf8_lossy(&ver_out.stderr),
            String::from_utf8_lossy(&ver_out.stdout)
        );
        combined
            .lines()
            .find(|l| l.to_lowercase().contains("version"))
            .map(|l| l.trim().to_string())
    });

    let (discovered_hex, searched_locations) = discover_firmware_hex();

    FirmwareEnvironment {
        avrdude_found: avrdude_path.is_some(),
        avrdude_path,
        avrdude_version,
        discovered_hex,
        searched_locations,
    }
}

fn candidate_roots() -> Vec<(PathBuf, &'static str)> {
    let mut roots: Vec<(PathBuf, &'static str)> = Vec::new();

    if cfg!(target_os = "windows") {
        for var in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA", "APPDATA"] {
            if let Ok(base) = std::env::var(var) {
                let p = PathBuf::from(base);
                for sub in [
                    "DobotStudio",
                    "DobotStudioPro",
                    "DobotLink",
                    "DobotLab",
                    "Dobot",
                    "DobotTools",
                    "Programs/DobotStudio",
                    "Programs/DobotLink",
                ] {
                    roots.push((p.join(sub), "Dobot"));
                }
            }
        }
        if let Ok(profile) = std::env::var("USERPROFILE") {
            let p = PathBuf::from(profile);
            roots.push((p.join("Downloads"), "Downloads"));
            roots.push((p.join("Desktop"), "Desktop"));
        }
    } else {
        if let Ok(home) = std::env::var("HOME") {
            let h = PathBuf::from(home);
            for sub in [
                ".wine/drive_c/Program Files/DobotStudio",
                ".wine/drive_c/Program Files (x86)/DobotStudio",
                ".wine/drive_c/Program Files/DobotLink",
                ".wine/drive_c/Program Files (x86)/DobotLink",
                ".wine/drive_c/Program Files/Dobot",
                ".wine/drive_c/Program Files (x86)/Dobot",
                ".local/share/DobotStudio",
                ".local/share/DobotLink",
                "Downloads",
                "Desktop",
            ] {
                let label = if sub.starts_with(".wine") {
                    "Wine"
                } else if sub == "Downloads" || sub == "Desktop" {
                    "User"
                } else {
                    "Dobot"
                };
                roots.push((h.join(sub), label));
            }
        }
        for sys in ["/opt/DobotStudio", "/opt/DobotLink", "/opt/dobot", "/usr/share/dobot"] {
            roots.push((PathBuf::from(sys), "System"));
        }
    }

    roots
}

fn scan_dir_for_hex(dir: &Path, source: &str, depth: usize, max_depth: usize, out: &mut Vec<DiscoveredHex>) {
    if depth > max_depth || out.len() >= 40 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if out.len() >= 40 {
            break;
        }
        let path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.is_dir() {
            // Avoid traversing huge unrelated directories inside Downloads/Desktop
            let max_sub = if source == "Downloads" || source == "Desktop" || source == "User" {
                1
            } else {
                max_depth
            };
            if depth < max_sub {
                scan_dir_for_hex(&path, source, depth + 1, max_depth, out);
            }
        } else if meta.is_file() {
            let is_hex = path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("hex"));
            if !is_hex {
                continue;
            }
            let file_name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("firmware.hex")
                .to_string();
            let lower_path = path.to_string_lossy().to_lowercase();
            // For Downloads/Desktop only list hex files that look Dobot/Marlin related or all small firmware hexes
            if (source == "Downloads" || source == "Desktop" || source == "User")
                && !lower_path.contains("dobot")
                && !lower_path.contains("marlin")
                && !lower_path.contains("magician")
                && !lower_path.contains("hex")
            {
                continue;
            }
            out.push(DiscoveredHex {
                path: path.to_string_lossy().to_string(),
                file_name,
                size_bytes: meta.len(),
                source: source.to_string(),
            });
        }
    }
}

pub fn discover_firmware_hex() -> (Vec<DiscoveredHex>, Vec<String>) {
    let mut found: Vec<DiscoveredHex> = Vec::new();
    let mut searched: Vec<String> = Vec::new();

    for (root, label) in candidate_roots() {
        searched.push(root.to_string_lossy().to_string());
        if root.exists() && root.is_dir() {
            scan_dir_for_hex(&root, label, 0, 4, &mut found);
        }
    }

    found.sort_by(|a, b| a.file_name.to_lowercase().cmp(&b.file_name.to_lowercase()));
    found.dedup_by(|a, b| a.path == b.path);
    (found, searched)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn firmware_scan_does_not_panic() {
        let env = check_avrdude();
        assert!(!env.searched_locations.is_empty());
    }
}
