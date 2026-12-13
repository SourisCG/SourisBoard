use souris_drive::{DriveError, OAuthError};

pub(crate) const NOT_CONNECTED: &str = "not_connected";
pub(crate) const MISSING_CLIENT_ID: &str = "missing_client_id";
pub(crate) const MISSING_CLIENT_SECRET: &str = "missing_client_secret";
pub(crate) const OAUTH_CANCELLED: &str = "oauth_cancelled";
pub(crate) const TOKEN_EXPIRED: &str = "token_expired";
pub(crate) const RATE_LIMITED: &str = "rate_limited";
pub(crate) const FORBIDDEN: &str = "forbidden";
pub(crate) const DRIVE_ERROR: &str = "drive_error";
pub(crate) const SYNC_IN_PROGRESS: &str = "sync_in_progress";
pub(crate) const CONTENT_CONFLICT: &str = "content_conflict";
pub(crate) const IO_ERROR: &str = "io_error";
pub(crate) const SYNC_INCOMPLETE: &str = "sync_incomplete";
pub(crate) const MASS_DELETION_BLOCKED: &str = "mass_deletion_blocked";
pub(crate) const DOWNLOAD_TOO_LARGE: &str = "download_too_large";
pub(crate) const VAULT_SYNC_NOT_ENABLED: &str = "vault_sync_not_enabled";

#[derive(Debug, Clone, thiserror::Error)]
#[error("{code}: {message}")]
pub(crate) struct DriveFailure {
    pub code: &'static str,
    pub message: String,
}

impl DriveFailure {
    pub(crate) fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    pub(crate) fn io(message: impl Into<String>) -> Self {
        Self::new(IO_ERROR, message)
    }

    pub(crate) fn from_drive(error: DriveError) -> Self {
        let code = match error {
            DriveError::Unauthorized { .. } => TOKEN_EXPIRED,
            DriveError::Forbidden { .. } => FORBIDDEN,
            DriveError::RateLimited { .. } => RATE_LIMITED,
            DriveError::ContentTooLarge { .. } => DOWNLOAD_TOO_LARGE,
            _ => DRIVE_ERROR,
        };
        Self::new(code, error.to_string())
    }

    pub(crate) fn from_oauth_exchange(error: OAuthError) -> Self {
        match &error {
            OAuthError::TokenEndpoint { description, .. }
                if client_secret_is_missing(description) =>
            {
                Self::new(MISSING_CLIENT_SECRET, error.to_string())
            }
            OAuthError::TokenEndpoint { status: 429, .. } => {
                Self::new(RATE_LIMITED, error.to_string())
            }
            OAuthError::TokenEndpoint { error, .. } if error == "invalid_grant" => {
                Self::new(OAUTH_CANCELLED, error.to_string())
            }
            OAuthError::TokenEndpoint { status: 403, .. } => {
                Self::new(FORBIDDEN, error.to_string())
            }
            _ => Self::new(DRIVE_ERROR, error.to_string()),
        }
    }

    pub(crate) fn from_oauth_refresh(error: OAuthError) -> Self {
        match &error {
            OAuthError::TokenEndpoint { description, .. }
                if client_secret_is_missing(description) =>
            {
                Self::new(MISSING_CLIENT_SECRET, error.to_string())
            }
            OAuthError::TokenEndpoint { status: 429, .. } => {
                Self::new(RATE_LIMITED, error.to_string())
            }
            OAuthError::TokenEndpoint { error, .. } if error == "invalid_grant" => {
                Self::new(TOKEN_EXPIRED, error.to_string())
            }
            OAuthError::TokenEndpoint { status: 403, .. } => {
                Self::new(FORBIDDEN, error.to_string())
            }
            _ => Self::new(DRIVE_ERROR, error.to_string()),
        }
    }
}

fn client_secret_is_missing(description: &str) -> bool {
    description
        .to_ascii_lowercase()
        .contains("client_secret is missing")
}

impl From<DriveError> for DriveFailure {
    fn from(error: DriveError) -> Self {
        Self::from_drive(error)
    }
}

impl From<std::io::Error> for DriveFailure {
    fn from(error: std::io::Error) -> Self {
        Self::io(error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn missing_secret_error() -> OAuthError {
        OAuthError::TokenEndpoint {
            status: 400,
            error: "invalid_request".to_owned(),
            description: " (client_secret is missing)".to_owned(),
        }
    }

    #[test]
    fn missing_client_secret_maps_to_a_stable_code_for_exchange_and_refresh() {
        assert_eq!(
            DriveFailure::from_oauth_exchange(missing_secret_error()).code,
            MISSING_CLIENT_SECRET
        );
        assert_eq!(
            DriveFailure::from_oauth_refresh(missing_secret_error()).code,
            MISSING_CLIENT_SECRET
        );
    }
}
