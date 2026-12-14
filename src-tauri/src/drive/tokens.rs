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
#[path = "unit_tests/tokens.rs"]
mod tests;
