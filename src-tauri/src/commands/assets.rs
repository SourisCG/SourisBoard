use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::Serialize;
use tauri::State;

use crate::state::{asset_error, run_blocking, AppState};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SavedAssetDto {
    path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReadAssetDto {
    path: String,
    mime_type: String,
    data_base64: String,
}

const MAX_BASE64_LEN: usize = souris_core::MAX_ASSET_BYTES.div_ceil(3) * 4 + 16;

fn decode_asset_base64(data_base64: &str) -> Result<Vec<u8>, String> {
    let trimmed = data_base64.trim();
    if trimmed.len() > MAX_BASE64_LEN {
        return Err("invalid_content".to_owned());
    }
    STANDARD
        .decode(trimmed)
        .map_err(|_| "invalid_content".to_owned())
}

#[tauri::command]
pub(crate) async fn save_asset(
    state: State<'_, AppState>,
    file_name: String,
    mime_type: String,
    data_base64: String,
) -> Result<SavedAssetDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        let bytes = decode_asset_base64(&data_base64)?;
        state.with_active(|active| {
            let path = active
                .assets
                .save_asset(&file_name, &mime_type, &bytes)
                .map_err(asset_error)?;
            Ok(SavedAssetDto { path })
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn read_asset(
    state: State<'_, AppState>,
    path: String,
) -> Result<ReadAssetDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| {
            let data = active.assets.read_asset(&path).map_err(asset_error)?;
            Ok(ReadAssetDto {
                path: data.path,
                mime_type: data.mime_type,
                data_base64: STANDARD.encode(&data.bytes),
            })
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::{decode_asset_base64, MAX_BASE64_LEN};

    #[test]
    fn rejects_oversized_base64_before_decoding() {
        let oversized = "A".repeat(MAX_BASE64_LEN + 1);
        assert_eq!(
            decode_asset_base64(&oversized),
            Err("invalid_content".to_owned())
        );
    }
}
