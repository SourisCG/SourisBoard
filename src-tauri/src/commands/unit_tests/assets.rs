use super::{decode_asset_base64, MAX_BASE64_LEN};

#[test]
fn rejects_oversized_base64_before_decoding() {
    let oversized = "A".repeat(MAX_BASE64_LEN + 1);
    assert_eq!(
        decode_asset_base64(&oversized),
        Err("invalid_content".to_owned())
    );
}
