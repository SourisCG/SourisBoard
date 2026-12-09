#[cfg(test)]
use std::collections::BTreeMap;
#[cfg(test)]
use std::sync::Mutex;

use souris_drive::TokenSet;
use time::{Duration, OffsetDateTime};

use super::error::{DriveFailure, IO_ERROR};

pub(crate) const KEYCHAIN_SERVICE: &str = "sourisboard-drive";
pub(crate) const DEFAULT_KEYCHAIN_ACCOUNT: &str = "default";
pub(crate) const REFRESH_SKEW: Duration = Duration::seconds(60);

pub(crate) trait TokenStore: Send + Sync {
    fn load(&self, account: &str) -> Result<Option<TokenSet>, DriveFailure>;
    fn save(&self, account: &str, tokens: &TokenSet) -> Result<(), DriveFailure>;
    fn delete(&self, account: &str) -> Result<(), DriveFailure>;
}

pub(crate) struct KeyringTokenStore;

impl KeyringTokenStore {
    fn entry(account: &str) -> Result<keyring::Entry, DriveFailure> {
        keyring::Entry::new(KEYCHAIN_SERVICE, account).map_err(|error| {
            DriveFailure::new(
                IO_ERROR,
                format!("failed to open the OS keychain entry: {error}"),
            )
        })
    }
}

impl TokenStore for KeyringTokenStore {
    fn load(&self, account: &str) -> Result<Option<TokenSet>, DriveFailure> {
        let entry = Self::entry(account)?;
        match entry.get_password() {
            Ok(serialized) => serde_json::from_str(&serialized)
                .map(Some)
                .map_err(|error| {
                    DriveFailure::new(
                        IO_ERROR,
                        format!("stored Drive token is unreadable: {error}"),
                    )
                }),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(DriveFailure::new(
                IO_ERROR,
                format!("failed to read the OS keychain: {error}"),
            )),
        }
    }

    fn save(&self, account: &str, tokens: &TokenSet) -> Result<(), DriveFailure> {
        let entry = Self::entry(account)?;
        let serialized = serde_json::to_string(tokens).map_err(|error| {
            DriveFailure::new(IO_ERROR, format!("failed to encode Drive token: {error}"))
        })?;
        entry.set_password(&serialized).map_err(|error| {
            DriveFailure::new(
                IO_ERROR,
                format!("failed to write the OS keychain: {error}"),
            )
        })
    }

    fn delete(&self, account: &str) -> Result<(), DriveFailure> {
        let entry = Self::entry(account)?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(DriveFailure::new(
                IO_ERROR,
                format!("failed to delete the OS keychain entry: {error}"),
            )),
        }
    }
}

#[cfg(test)]
#[derive(Default)]
pub(crate) struct MemoryTokenStore {
    entries: Mutex<BTreeMap<String, TokenSet>>,
}

#[cfg(test)]
impl MemoryTokenStore {
    pub(crate) fn contains(&self, account: &str) -> bool {
        self.entries
            .lock()
            .map(|entries| entries.contains_key(account))
            .unwrap_or(false)
    }
}

#[cfg(test)]
impl TokenStore for MemoryTokenStore {
    fn load(&self, account: &str) -> Result<Option<TokenSet>, DriveFailure> {
        Ok(self
            .entries
            .lock()
            .map_err(|_| DriveFailure::io("token store lock poisoned"))?
            .get(account)
            .cloned())
    }

    fn save(&self, account: &str, tokens: &TokenSet) -> Result<(), DriveFailure> {
        self.entries
            .lock()
            .map_err(|_| DriveFailure::io("token store lock poisoned"))?
            .insert(account.to_owned(), tokens.clone());
        Ok(())
    }

    fn delete(&self, account: &str) -> Result<(), DriveFailure> {
        self.entries
            .lock()
            .map_err(|_| DriveFailure::io("token store lock poisoned"))?
            .remove(account);
        Ok(())
    }
}

pub(crate) fn needs_refresh(tokens: &TokenSet, now: OffsetDateTime) -> bool {
    tokens.is_expired_with_skew(now, REFRESH_SKEW)
}

pub(crate) fn merge_refreshed_tokens(previous: &TokenSet, refreshed: TokenSet) -> TokenSet {
    previous.with_refresh(refreshed)
}

#[cfg(test)]
mod tests {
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
}
