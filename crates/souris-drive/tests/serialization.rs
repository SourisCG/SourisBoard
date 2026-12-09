use souris_drive::{
    ConflictKind, Decision, DriveFile, LocalState, RemoteState, SyncSelection, TokenSet, Tombstone,
    Tombstones,
};
use time::macros::datetime;

#[test]
fn token_set_json_is_stable_and_omits_absent_optional_fields() {
    let tokens = TokenSet {
        access_token: "access-token".to_owned(),
        refresh_token: Some("refresh-token".to_owned()),
        expires_at: Some(datetime!(2026-12-09 12:34:56 UTC)),
        scope: Some("https://www.googleapis.com/auth/drive.file".to_owned()),
        token_type: "Bearer".to_owned(),
    };
    insta::assert_json_snapshot!("token_set", tokens);

    let minimal = TokenSet::bearer("access-only", None, None, None);
    insta::assert_json_snapshot!("token_set_minimal", minimal);
}

#[test]
fn sync_decisions_have_a_stable_tagged_encoding() {
    let decisions = vec![
        Decision::Noop,
        Decision::Identical,
        Decision::Upload,
        Decision::Download,
        Decision::DeleteLocal,
        Decision::DeleteRemote,
        Decision::DropBase,
        Decision::RestoreLocal,
        Decision::ConflictKeepBoth(ConflictKind::BothCreatedDifferent),
        Decision::ConflictKeepBoth(ConflictKind::BothModified),
        Decision::ConflictKeepBoth(ConflictKind::RemoteDeletedLocalModified),
    ];
    insta::assert_json_snapshot!("decisions", decisions);

    let encoded =
        serde_json::to_string(&Decision::ConflictKeepBoth(ConflictKind::BothModified)).unwrap();
    let decoded: Decision = serde_json::from_str(&encoded).unwrap();
    assert_eq!(
        decoded,
        Decision::ConflictKeepBoth(ConflictKind::BothModified)
    );
}

#[test]
fn sync_selection_json_is_stable() {
    let selection = SyncSelection::new(["Notes", "Archive"])
        .with_include(["**/*.md", "**/*.txt"])
        .with_exclude(["**/.git/**", "**/*.tmp"]);
    insta::assert_json_snapshot!("sync_selection", selection);
}

#[test]
fn drive_file_json_uses_camel_case_google_fields() {
    let file = DriveFile {
        id: "file-1".to_owned(),
        name: Some("note.md".to_owned()),
        mime_type: Some("text/markdown".to_owned()),
        md5_checksum: Some("d41d8cd98f00b204e9800998ecf8427e".to_owned()),
        modified_time: Some("2026-01-02T03:04:05.678Z".to_owned()),
        parents: Some(vec!["root".to_owned()]),
        trashed: Some(false),
        size: Some("42".to_owned()),
        created_time: None,
        web_view_link: None,
        explicitly_trashed: Some(false),
    };
    insta::assert_json_snapshot!("drive_file", file);
}

#[test]
fn tombstone_json_is_stable() {
    let mut tombstones = Tombstones::new();
    tombstones.insert(Tombstone::new(
        "Notes/deleted.md",
        Some("remote-1".to_owned()),
        1_700_000_000_000,
    ));
    insta::assert_json_snapshot!("tombstones", tombstones);
}

#[test]
fn local_and_remote_states_round_trip_as_json() {
    let cases = [
        (LocalState::present("hash", 123), RemoteState::trashed(456)),
        (
            LocalState::present_unknown(1),
            RemoteState::present_unknown(2),
        ),
        (LocalState::missing(), RemoteState::missing()),
    ];
    for (local, remote) in cases {
        let local_json = serde_json::to_string(&local).unwrap();
        let remote_json = serde_json::to_string(&remote).unwrap();
        let decoded_local: LocalState = serde_json::from_str(&local_json).unwrap();
        let decoded_remote: RemoteState = serde_json::from_str(&remote_json).unwrap();
        assert_eq!(decoded_local, local);
        assert_eq!(decoded_remote, remote);
    }
}
