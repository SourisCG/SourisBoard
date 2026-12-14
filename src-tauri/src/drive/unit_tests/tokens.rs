use super::*;

#[test]
fn refresh_merge_preserves_omitted_refresh_token_and_scope() {
    let previous = TokenSet::bearer(
        "old-access",
        Some("refresh-secret".to_owned()),
        None,
        Some("drive.file".to_owned()),
    );
    let refreshed = TokenSet::bearer("new-access", None, None, None);
    let merged = merge_refreshed_tokens(&previous, refreshed);
    assert_eq!(merged.access_token, "new-access");
    assert_eq!(merged.refresh_token.as_deref(), Some("refresh-secret"));
    assert_eq!(merged.scope.as_deref(), Some("drive.file"));

    let explicit = merge_refreshed_tokens(
        &previous,
        TokenSet::bearer("newer", Some("refresh-2".to_owned()), None, None),
    );
    assert_eq!(explicit.refresh_token.as_deref(), Some("refresh-2"));
}

#[test]
fn refresh_is_needed_only_near_expiry() {
    let now = OffsetDateTime::from_unix_timestamp(1_700_000_000).unwrap();
    let fresh = TokenSet::bearer("a", None, Some(now + Duration::minutes(10)), None);
    let stale = TokenSet::bearer("a", None, Some(now + Duration::seconds(30)), None);
    let expired = TokenSet::bearer("a", None, Some(now), None);
    let unknown = TokenSet::bearer("a", None, None, None);
    assert!(!needs_refresh(&fresh, now));
    assert!(needs_refresh(&stale, now));
    assert!(needs_refresh(&expired, now));
    assert!(!needs_refresh(&unknown, now));
}

#[test]
fn memory_store_round_trips_and_deletes() {
    let store = MemoryTokenStore::default();
    assert_eq!(store.load("default").unwrap(), None);
    let tokens = TokenSet::bearer("access", Some("refresh".to_owned()), None, None);
    store.save("default", &tokens).unwrap();
    assert!(store.contains("default"));
    assert_eq!(store.load("default").unwrap(), Some(tokens));
    store.delete("default").unwrap();
    assert!(!store.contains("default"));
    store.delete("default").unwrap();
}
