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
