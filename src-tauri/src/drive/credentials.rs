#[cfg(test)]
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use super::error::{DriveFailure, DRIVE_ERROR, IO_ERROR};
use super::settings::validate_client_id;
use super::tokens::KEYCHAIN_SERVICE;

pub(crate) const CUSTOM_CLIENT_ACCOUNT: &str = "oauth-client";
const MAX_CLIENT_SECRET_LEN: usize = 4096;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CustomOAuthClient {
    pub client_id: String,
    pub client_secret: String,
}

pub(crate) trait ClientCredentialStore: Send + Sync {
    fn load(&self) -> Result<Option<CustomOAuthClient>, DriveFailure>;
    fn save(&self, credentials: &CustomOAuthClient) -> Result<(), DriveFailure>;
    fn delete(&self) -> Result<(), DriveFailure>;
}

pub(crate) struct KeyringClientCredentialStore;

impl KeyringClientCredentialStore {
    fn entry() -> Result<keyring::Entry, DriveFailure> {
        keyring::Entry::new(KEYCHAIN_SERVICE, CUSTOM_CLIENT_ACCOUNT).map_err(|error| {
            DriveFailure::new(
                IO_ERROR,
                format!("failed to open the OS keychain entry: {error}"),
            )
        })
    }
}

impl ClientCredentialStore for KeyringClientCredentialStore {
    fn load(&self) -> Result<Option<CustomOAuthClient>, DriveFailure> {
        let entry = Self::entry()?;
        match entry.get_password() {
            Ok(serialized) => serde_json::from_str(&serialized)
                .map(Some)
                .map_err(|error| {
                    DriveFailure::new(
                        IO_ERROR,
                        format!("stored OAuth client credentials are unreadable: {error}"),
                    )
                }),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(DriveFailure::new(
                IO_ERROR,
                format!("failed to read the OS keychain: {error}"),
            )),
        }
    }

    fn save(&self, credentials: &CustomOAuthClient) -> Result<(), DriveFailure> {
        let entry = Self::entry()?;
        let serialized = serde_json::to_string(credentials).map_err(|error| {
            DriveFailure::new(
                IO_ERROR,
                format!("failed to encode OAuth client credentials: {error}"),
            )
        })?;
        entry.set_password(&serialized).map_err(|error| {
            DriveFailure::new(
                IO_ERROR,
                format!("failed to write the OS keychain: {error}"),
            )
        })
    }

    fn delete(&self) -> Result<(), DriveFailure> {
        let entry = Self::entry()?;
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
pub(crate) struct MemoryClientCredentialStore {
    credentials: Mutex<Option<CustomOAuthClient>>,
}

#[cfg(test)]
impl MemoryClientCredentialStore {
    pub(crate) fn contains(&self) -> bool {
        self.credentials
            .lock()
            .map(|credentials| credentials.is_some())
            .unwrap_or(false)
    }
}

#[cfg(test)]
impl ClientCredentialStore for MemoryClientCredentialStore {
    fn load(&self) -> Result<Option<CustomOAuthClient>, DriveFailure> {
        Ok(self
            .credentials
            .lock()
            .map_err(|_| DriveFailure::io("OAuth credential store lock poisoned"))?
            .clone())
    }

    fn save(&self, credentials: &CustomOAuthClient) -> Result<(), DriveFailure> {
        *self
            .credentials
            .lock()
            .map_err(|_| DriveFailure::io("OAuth credential store lock poisoned"))? =
            Some(credentials.clone());
        Ok(())
    }

    fn delete(&self) -> Result<(), DriveFailure> {
        self.credentials
            .lock()
            .map_err(|_| DriveFailure::io("OAuth credential store lock poisoned"))?
            .take();
        Ok(())
    }
}

pub(crate) fn validate_client_secret(value: &str) -> Result<String, DriveFailure> {
    let secret = value.trim();
    if secret.is_empty() {
        return Err(DriveFailure::new(
            DRIVE_ERROR,
            "client secret must not be empty",
        ));
    }
    if secret.len() > MAX_CLIENT_SECRET_LEN
        || secret
            .chars()
            .any(|character| character.is_control() || character.is_whitespace())
    {
        return Err(DriveFailure::new(DRIVE_ERROR, "client secret is invalid"));
    }
    Ok(secret.to_owned())
}

pub(crate) fn validate_custom_client(
    client_id: &str,
    client_secret: &str,
) -> Result<CustomOAuthClient, DriveFailure> {
    Ok(CustomOAuthClient {
        client_id: validate_client_id(client_id)?,
        client_secret: validate_client_secret(client_secret)?,
    })
}

#[cfg(test)]
mod tests {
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
}
