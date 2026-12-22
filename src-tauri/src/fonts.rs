use std::fs;
use std::path::PathBuf;

use serde::Serialize;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserFontInfo {
    pub file_name: String,
    pub display_name: String,
    pub size_bytes: u64,
}

fn fonts_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("failed to resolve app data dir: {e}"))?;
    let dir = base.join("fonts");
    fs::create_dir_all(&dir).map_err(|e| format!("failed to create fonts dir: {e}"))?;
    Ok(dir)
}

fn sanitize_font_name(raw: &str) -> Result<String, String> {
    let name = PathBuf::from(raw)
        .file_name()
        .and_then(|s| s.to_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "invalid font filename".to_string())?;

    let lower = name.to_lowercase();
    if !lower.ends_with(".ttf") && !lower.ends_with(".otf") {
        return Err("only .ttf and .otf font files are supported".to_string());
    }

    // Keep safe ASCII/Unicode characters, strip path separators
    let safe: String = name
        .chars()
        .map(|c| {
            if c == '/' || c == '\\' || c == ':' || c == '*' || c == '?' || c == '"' || c == '<' || c == '>' || c == '|' {
                '_'
            } else {
                c
            }
        })
        .collect();
    Ok(safe)
}

fn list_fonts_in_dir(dir: &PathBuf) -> Vec<UserFontInfo> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
            continue;
        };
        if !ext.eq_ignore_ascii_case("ttf") && !ext.eq_ignore_ascii_case("otf") {
            continue;
        }
        let file_name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();
        let display_name = path
            .file_stem()
            .and_then(|n| n.to_str())
            .unwrap_or(&file_name)
            .to_string();
        let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
        out.push(UserFontInfo {
            file_name,
            display_name,
            size_bytes,
        });
    }
    out.sort_by(|a, b| a.display_name.to_lowercase().cmp(&b.display_name.to_lowercase()));
    out
}

pub fn list_user_fonts(app: &AppHandle) -> Result<Vec<UserFontInfo>, String> {
    let dir = fonts_dir(app)?;
    Ok(list_fonts_in_dir(&dir))
}

pub fn save_user_font(
    app: &AppHandle,
    file_name: String,
    bytes: Vec<u8>,
) -> Result<(UserFontInfo, Vec<UserFontInfo>), String> {
    if bytes.is_empty() {
        return Err("font file is empty".to_string());
    }
    if bytes.len() > 25 * 1024 * 1024 {
        return Err("font file exceeds 25 MB limit".to_string());
    }
    let dir = fonts_dir(app)?;
    let safe_name = sanitize_font_name(&file_name)?;
    let dst = dir.join(&safe_name);
    fs::write(&dst, &bytes).map_err(|e| format!("failed to save font: {e}"))?;

    let display_name = dst
        .file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or(&safe_name)
        .to_string();
    let saved = UserFontInfo {
        file_name: safe_name,
        display_name,
        size_bytes: bytes.len() as u64,
    };
    let all = list_fonts_in_dir(&dir);
    Ok((saved, all))
}

pub fn read_user_font(app: &AppHandle, file_name: String) -> Result<Vec<u8>, String> {
    let dir = fonts_dir(app)?;
    let safe_name = sanitize_font_name(&file_name)?;
    let src = dir.join(safe_name);
    fs::read(&src).map_err(|e| format!("failed to read font: {e}"))
}

pub fn delete_user_font(app: &AppHandle, file_name: String) -> Result<Vec<UserFontInfo>, String> {
    let dir = fonts_dir(app)?;
    let safe_name = sanitize_font_name(&file_name)?;
    let src = dir.join(safe_name);
    if src.exists() {
        fs::remove_file(&src).map_err(|e| format!("failed to delete font: {e}"))?;
    }
    Ok(list_fonts_in_dir(&dir))
}
