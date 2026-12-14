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
