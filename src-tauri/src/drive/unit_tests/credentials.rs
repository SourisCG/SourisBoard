use super::*;

#[test]
fn custom_client_validation_rejects_empty_and_whitespace_values() {
    assert_eq!(
        validate_custom_client("  ", "secret").unwrap_err().code,
        "missing_client_id"
    );
    assert_eq!(
        validate_custom_client("client", "  ").unwrap_err().code,
        DRIVE_ERROR
    );
    assert_eq!(
        validate_custom_client("client", "sec ret")
            .unwrap_err()
            .code,
        DRIVE_ERROR
    );
    assert_eq!(
        validate_custom_client(" client ", " secret ").unwrap(),
        CustomOAuthClient {
            client_id: "client".to_owned(),
            client_secret: "secret".to_owned(),
        }
    );
}

#[test]
fn memory_store_round_trips_and_deletes() {
    let store = MemoryClientCredentialStore::default();
    assert_eq!(store.load().unwrap(), None);
    let credentials = CustomOAuthClient {
        client_id: "client".to_owned(),
        client_secret: "secret".to_owned(),
    };
    store.save(&credentials).unwrap();
    assert!(store.contains());
    assert_eq!(store.load().unwrap(), Some(credentials));
    store.delete().unwrap();
    assert!(!store.contains());
    store.delete().unwrap();
}
