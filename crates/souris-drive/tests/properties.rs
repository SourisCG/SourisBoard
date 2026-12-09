use proptest::prelude::*;
use souris_drive::{
    conflict_copy_name_unique, decide, normalize_relative_path, BaseState, ConflictKind, Decision,
    LocalState, RemoteState, SyncSelection,
};
use time::macros::datetime;

fn known_hash() -> impl Strategy<Value = Option<String>> {
    prop::option::of(prop::sample::select(vec!["h1", "h2", "h3"]).prop_map(str::to_owned))
}

fn modified_ms() -> impl Strategy<Value = Option<i64>> {
    prop::option::of(0_i64..1_000_000)
}

fn local_state() -> impl Strategy<Value = LocalState> {
    (any::<bool>(), known_hash(), modified_ms()).prop_map(|(exists, content_hash, modified_ms)| {
        LocalState {
            exists,
            content_hash,
            modified_ms,
        }
    })
}

fn remote_state() -> impl Strategy<Value = RemoteState> {
    (any::<bool>(), any::<bool>(), known_hash(), modified_ms()).prop_map(
        |(exists, trashed, content_hash, modified_ms)| RemoteState {
            exists,
            trashed,
            content_hash,
            modified_ms,
        },
    )
}

fn base_state() -> impl Strategy<Value = Option<BaseState>> {
    prop::option::of((known_hash(), modified_ms(), modified_ms()).prop_map(
        |(content_hash, local_modified_ms, remote_modified_ms)| BaseState {
            content_hash,
            local_modified_ms,
            remote_modified_ms,
        },
    ))
}

fn relative_path() -> impl Strategy<Value = String> {
    prop::collection::vec("[A-Za-z0-9_-]{1,12}", 1..=5).prop_map(|segments| segments.join("/"))
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(128))]

    #[test]
    fn decision_is_deterministic(
        local in local_state(),
        remote in remote_state(),
        base in base_state(),
    ) {
        let first = decide(local.clone(), remote.clone(), base.clone());
        let second = decide(local, remote, base);
        prop_assert_eq!(first, second);
    }

    #[test]
    fn independently_changed_different_content_always_conflicts(
        local in local_state(),
        remote in remote_state(),
        base in base_state(),
    ) {
        let local_hash = local.content_hash.clone();
        let remote_hash = remote.content_hash.clone();
        let decision = decide(local.clone(), remote.clone(), base.clone());

        if local.is_present()
            && remote.is_available()
            && local_hash.is_some()
            && remote_hash.is_some()
            && local_hash != remote_hash
        {
            let both_changed = base.as_ref().is_none_or(|base| {
                base.content_hash.as_deref().is_some_and(|base_hash| {
                    Some(base_hash) != local_hash.as_deref()
                        && Some(base_hash) != remote_hash.as_deref()
                })
            });
            if both_changed {
                prop_assert!(
                    matches!(
                        decision,
                        Decision::ConflictKeepBoth(
                            ConflictKind::BothCreatedDifferent | ConflictKind::BothModified
                        )
                    ),
                    "decision must preserve both contents: {:?}",
                    decision
                );
            }
        }
    }

    #[test]
    fn changed_survivor_is_never_deleted(
        local in local_state(),
        remote in remote_state(),
        base in base_state(),
    ) {
        let decision = decide(local.clone(), remote.clone(), base.clone());
        let Some(base) = base else {
            return Ok(());
        };
        let Some(base_hash) = base.content_hash.as_deref() else {
            return Ok(());
        };

        if !local.is_present() && remote.is_available() {
            if let Some(remote_hash) = remote.content_hash.as_deref() {
                if remote_hash != base_hash {
                    prop_assert_eq!(decision, Decision::RestoreLocal);
                }
            }
        } else if local.is_present() && !remote.is_available() {
            if let Some(local_hash) = local.content_hash.as_deref() {
                if local_hash != base_hash {
                    prop_assert_eq!(
                        decision,
                        Decision::ConflictKeepBoth(ConflictKind::RemoteDeletedLocalModified)
                    );
                }
            }
        }
    }

    #[test]
    fn conflict_names_stay_unique_and_deterministic(
        original in "[A-Za-z0-9 ._-]{0,60}",
        existing in prop::collection::vec("[A-Za-z0-9 ._()-]{0,60}", 0..=20),
    ) {
        let at = datetime!(2026-12-09 12:34:56 UTC);
        let first = conflict_copy_name_unique(&original, at, existing.clone());
        let second = conflict_copy_name_unique(&original, at, existing.clone());
        prop_assert_eq!(&first, &second);
        prop_assert!(
            !existing
                .iter()
                .any(|name| name.to_lowercase() == first.to_lowercase()),
            "generated conflict name collides with existing names"
        );
    }

    #[test]
    fn selected_root_paths_are_included_by_default(path in relative_path()) {
        let selection = SyncSelection::new(["Notes"]);
        let full = format!("Notes/{path}");
        prop_assert!(selection.is_selected(&full));
    }

    #[test]
    fn excludes_take_precedence_over_includes(path in relative_path()) {
        let selection = SyncSelection::all()
            .with_include(["**/*.md"])
            .with_exclude(["**/*.tmp"]);
        let md = format!("{path}.md");
        let tmp = format!("{path}.tmp");
        prop_assert!(selection.is_selected(&md));
        prop_assert!(!selection.is_selected(&tmp));
    }

    #[test]
    fn normalized_paths_are_idempotent(path in relative_path()) {
        let decorated = format!("./{path}//.");
        let normalized = normalize_relative_path(&decorated).expect("valid path");
        prop_assert_eq!(normalize_relative_path(&normalized), Some(normalized));
    }

    #[test]
    fn traversal_paths_are_rejected(suffix in relative_path()) {
        prop_assert_eq!(normalize_relative_path(&format!("Notes/../{suffix}")), None);
    }
}
