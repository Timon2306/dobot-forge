pub mod alarms;
pub mod commands;
pub mod controller;
pub mod error;
pub mod firmware;
pub mod fonts;
pub mod mock_transport;
pub mod protocol;
pub mod queue_worker;
pub mod serial_transport;
pub mod transport;

use tauri::Manager;

use crate::controller::DobotController;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let controller = DobotController::spawn(app.handle().clone());
            app.manage(controller);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_ports,
            commands::connect_serial,
            commands::connect_mock,
            commands::disconnect,
            commands::home,
            commands::clear_alarms,
            commands::estop,
            commands::clear_estop,
            commands::jog_start,
            commands::jog_stop,
            commands::move_step,
            commands::set_motion_params,
            commands::set_laser_digital,
            commands::set_laser_pwm,
            commands::laser_pulse,
            commands::set_suction,
            commands::set_gripper,
            commands::start_job,
            commands::pause_job,
            commands::resume_job,
            commands::stop_job,
            commands::get_firmware_env,
            commands::list_user_fonts,
            commands::save_user_font,
            commands::read_user_font,
            commands::delete_user_font,
            commands::save_autosave,
            commands::load_autosave,
        ])
        .run(tauri::generate_context!())
        .expect("error while running dobot-forge");
}
