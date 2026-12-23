use std::time::Duration;

use tauri::{AppHandle, State};

use crate::controller::{ConnectionStatus, DobotController};
use crate::firmware::{check_avrdude, FirmwareEnvironment};
use crate::fonts::{self, UserFontInfo};
use crate::queue_worker::JobCommand;
use crate::transport::{list_serial_ports, PortInfo};

#[tauri::command]
pub fn list_ports() -> Vec<PortInfo> {
    list_serial_ports()
}

#[tauri::command]
pub async fn connect_serial(
    controller: State<'_, DobotController>,
    port: String,
) -> Result<ConnectionStatus, String> {
    controller.connect_serial(port).await.map_err(Into::into)
}

#[tauri::command]
pub async fn connect_mock(
    controller: State<'_, DobotController>,
) -> Result<ConnectionStatus, String> {
    controller.connect_mock().await.map_err(Into::into)
}

#[tauri::command]
pub async fn disconnect(
    controller: State<'_, DobotController>,
) -> Result<ConnectionStatus, String> {
    controller.disconnect().await.map_err(Into::into)
}

#[tauri::command]
pub async fn home(controller: State<'_, DobotController>) -> Result<(), String> {
    controller.home().await.map_err(Into::into)
}

#[tauri::command]
pub async fn clear_alarms(controller: State<'_, DobotController>) -> Result<(), String> {
    controller.clear_alarms().await.map_err(Into::into)
}

#[tauri::command]
pub async fn estop(controller: State<'_, DobotController>) -> Result<(), String> {
    controller.estop().await.map_err(Into::into)
}

#[tauri::command]
pub async fn clear_estop(
    controller: State<'_, DobotController>,
) -> Result<ConnectionStatus, String> {
    controller.clear_estop().await.map_err(Into::into)
}

#[tauri::command]
pub async fn jog_start(
    controller: State<'_, DobotController>,
    is_joint: bool,
    cmd: u8,
) -> Result<(), String> {
    controller.jog_start(is_joint, cmd).await.map_err(Into::into)
}

#[tauri::command]
pub async fn jog_stop(controller: State<'_, DobotController>) -> Result<(), String> {
    controller.jog_stop().await.map_err(Into::into)
}

#[tauri::command]
pub async fn move_step(
    controller: State<'_, DobotController>,
    dx: f32,
    dy: f32,
    dz: f32,
    dr: f32,
) -> Result<(), String> {
    controller.move_step(dx, dy, dz, dr).await.map_err(Into::into)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn set_motion_params(
    controller: State<'_, DobotController>,
    velocity_ratio: f32,
    acceleration_ratio: f32,
    xyz_vel: f32,
    xyz_acc: f32,
    r_vel: f32,
    r_acc: f32,
    jump_height: f32,
    z_limit: f32,
) -> Result<(), String> {
    controller
        .set_motion_params(
            velocity_ratio,
            acceleration_ratio,
            xyz_vel,
            xyz_acc,
            r_vel,
            r_acc,
            jump_height,
            z_limit,
        )
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub async fn set_laser_digital(
    controller: State<'_, DobotController>,
    enable_ctrl: bool,
    on: bool,
) -> Result<(), String> {
    controller
        .set_laser_digital(enable_ctrl, on)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub async fn set_laser_pwm(
    controller: State<'_, DobotController>,
    pin: u8,
    frequency: f32,
    duty_cycle: f32,
) -> Result<(), String> {
    controller
        .set_laser_pwm(pin, frequency, duty_cycle)
        .await
        .map_err(Into::into)
}

/// Emits a short, backend-timed laser pulse guaranteed to turn OFF automatically.
#[tauri::command]
pub async fn laser_pulse(
    controller: State<'_, DobotController>,
    mode: String,
    pin: u8,
    frequency: f32,
    duty_cycle: f32,
    duration_ms: u64,
) -> Result<(), String> {
    let clamped_ms = duration_ms.clamp(20, 1000);
    if mode == "pwm" {
        controller
            .set_laser_pwm(pin, frequency, duty_cycle.clamp(1.0, 100.0))
            .await
            .map_err(String::from)?;
        tokio::time::sleep(Duration::from_millis(clamped_ms)).await;
        controller
            .set_laser_pwm(pin, frequency, 0.0)
            .await
            .map_err(String::from)?;
    } else {
        controller
            .set_laser_digital(true, true)
            .await
            .map_err(String::from)?;
        tokio::time::sleep(Duration::from_millis(clamped_ms)).await;
        controller
            .set_laser_digital(false, false)
            .await
            .map_err(String::from)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn set_suction(
    controller: State<'_, DobotController>,
    enable_ctrl: bool,
    suck: bool,
) -> Result<(), String> {
    controller
        .set_suction(enable_ctrl, suck)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub async fn set_gripper(
    controller: State<'_, DobotController>,
    enable_ctrl: bool,
    grip: bool,
) -> Result<(), String> {
    controller
        .set_gripper(enable_ctrl, grip)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub async fn start_job(
    controller: State<'_, DobotController>,
    commands: Vec<JobCommand>,
    pwm_pin: Option<u8>,
    pwm_frequency: Option<f32>,
) -> Result<(), String> {
    controller
        .start_job(commands, pwm_pin, pwm_frequency)
        .await
        .map_err(Into::into)
}

#[tauri::command]
pub async fn pause_job(controller: State<'_, DobotController>) -> Result<(), String> {
    controller.pause_job().await.map_err(Into::into)
}

#[tauri::command]
pub async fn resume_job(controller: State<'_, DobotController>) -> Result<(), String> {
    controller.resume_job().await.map_err(Into::into)
}

#[tauri::command]
pub async fn stop_job(controller: State<'_, DobotController>) -> Result<(), String> {
    controller.stop_job().await.map_err(Into::into)
}

#[tauri::command]
pub fn get_firmware_env() -> FirmwareEnvironment {
    check_avrdude()
}

#[tauri::command]
pub fn list_user_fonts(app: AppHandle) -> Result<Vec<UserFontInfo>, String> {
    fonts::list_user_fonts(&app)
}

#[tauri::command]
pub fn save_user_font(
    app: AppHandle,
    file_name: String,
    bytes: Vec<u8>,
) -> Result<(UserFontInfo, Vec<UserFontInfo>), String> {
    fonts::save_user_font(&app, file_name, bytes)
}

#[tauri::command]
pub fn read_user_font(app: AppHandle, file_name: String) -> Result<Vec<u8>, String> {
    fonts::read_user_font(&app, file_name)
}

#[tauri::command]
pub fn delete_user_font(app: AppHandle, file_name: String) -> Result<Vec<UserFontInfo>, String> {
    fonts::delete_user_font(&app, file_name)
}

#[tauri::command]
pub fn save_autosave(app: AppHandle, json: String) -> Result<(), String> {
    use tauri::Manager;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("failed to resolve app data dir: {e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("failed to create app data dir: {e}"))?;
    std::fs::write(dir.join("autosave.dfg"), json)
        .map_err(|e| format!("failed to write autosave: {e}"))
}

#[tauri::command]
pub fn load_autosave(app: AppHandle) -> Result<Option<String>, String> {
    use tauri::Manager;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("failed to resolve app data dir: {e}"))?;
    let path = dir.join("autosave.dfg");
    if !path.exists() {
        return Ok(None);
    }
    let data = std::fs::read_to_string(&path)
        .map_err(|e| format!("failed to read autosave: {e}"))?;
    Ok(Some(data))
}
