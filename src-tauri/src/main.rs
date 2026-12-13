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
mod gtk_portal_tests {
    #[test]
    fn gtk_portal_env_defaults_to_one_and_preserves_existing_values() {
        let prev = std::env::var_os("GTK_USE_PORTAL");
        std::env::remove_var("GTK_USE_PORTAL");
        super::ensure_gtk_portal_env();
        assert_eq!(std::env::var("GTK_USE_PORTAL").as_deref(), Ok("1"));

        std::env::set_var("GTK_USE_PORTAL", "0");
        super::ensure_gtk_portal_env();
        assert_eq!(std::env::var("GTK_USE_PORTAL").as_deref(), Ok("0"));

        match prev {
            Some(val) => std::env::set_var("GTK_USE_PORTAL", val),
            None => std::env::remove_var("GTK_USE_PORTAL"),
        }
    }
}
