use std::path::PathBuf;

use proptest::prelude::*;
use souris_core::{
    marker_path, validate_name, VaultMarker, CONTENT_DIRS, MARKER_DIR, MARKER_FILE, MAX_NAME_LEN,
};

fn arbitrary_text(max_chars: usize) -> impl Strategy<Value = String> {
    proptest::collection::vec(any::<char>(), 0..=max_chars)
        .prop_map(|chars| chars.into_iter().collect())
}

proptest! {
    #[test]
    fn name_validation_matches_its_documented_rules(raw in arbitrary_text(160)) {
        let trimmed = raw.trim();
        let expected = !trimmed.is_empty()
            && trimmed.chars().count() <= MAX_NAME_LEN
            && !trimmed.contains(['/', '\\', '\0']);

        prop_assert_eq!(validate_name(&raw).is_ok(), expected);
    }

    #[test]
    fn names_with_path_separators_are_always_rejected(
        prefix in arbitrary_text(20),
        suffix in arbitrary_text(20),
        separator in prop_oneof![Just('/'), Just('\\')],
    ) {
        let name = format!("{prefix}{separator}{suffix}");
        let error = validate_name(&name).unwrap_err();
        prop_assert_eq!(error.code(), "invalid_name");
    }

    #[test]
    fn marker_json_round_trips(
        id in "[A-Za-z0-9-]{0,50}",
        name in arbitrary_text(160),
        format_version in any::<u32>(),
    ) {
        let marker = VaultMarker { id, name, format_version };
        let encoded = serde_json::to_string(&marker).unwrap();
        let decoded: VaultMarker = serde_json::from_str(&encoded).unwrap();
        prop_assert_eq!(decoded, marker);
    }

    #[test]
    fn marker_path_and_content_dirs_are_relative_to_the_root(
        segment in "[A-Za-z0-9_.-]{1,40}",
    ) {
        let root = PathBuf::from(segment);
        prop_assert_eq!(
            marker_path(&root),
            root.join(MARKER_DIR).join(MARKER_FILE)
        );

        let vault = VaultMarker::new("Vault");
        prop_assert!(vault.is_ok());
        for content_dir in CONTENT_DIRS {
            let path = root.join(content_dir);
            prop_assert!(path.starts_with(&root));
            prop_assert_eq!(path.file_name().unwrap(), content_dir);
        }
    }
}
