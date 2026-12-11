#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "linux")]
    ensure_webkit_dmabuf_env();
    sourisboard_lib::run();
}

#[cfg(target_os = "linux")]
fn ensure_webkit_dmabuf_env() {
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::ensure_webkit_dmabuf_env;
    use std::env;

    const DMABUF_ENV: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";

    #[test]
    fn webkit_dmabuf_env_defaults_to_one_and_preserves_existing_values() {
        let previous = env::var_os(DMABUF_ENV);

        env::remove_var(DMABUF_ENV);
        ensure_webkit_dmabuf_env();
        assert_eq!(env::var(DMABUF_ENV).as_deref(), Ok("1"));

        env::set_var(DMABUF_ENV, "custom-value");
        ensure_webkit_dmabuf_env();
        assert_eq!(env::var(DMABUF_ENV).as_deref(), Ok("custom-value"));

        match previous {
            Some(value) => env::set_var(DMABUF_ENV, value),
            None => env::remove_var(DMABUF_ENV),
        }
    }
}
