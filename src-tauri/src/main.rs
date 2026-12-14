#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "linux")]
    ensure_gtk_portal_env();
    sourisboard_lib::run();
}

#[cfg(target_os = "linux")]
fn ensure_gtk_portal_env() {
    if std::env::var_os("GTK_USE_PORTAL").is_none() {
        std::env::set_var("GTK_USE_PORTAL", "1");
    }
}

#[cfg(all(test, target_os = "linux"))]
#[path = "unit_tests/main.rs"]
mod gtk_portal_tests;
