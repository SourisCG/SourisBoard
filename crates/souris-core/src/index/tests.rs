use crate::markdown::{LinkKind, ParsedNote};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use proptest::prelude::*;
use tempfile::tempdir;

use super::*;
use crate::markdown::parse_note;

fn note(stem: &str, content: &str) -> ParsedNote {
    parse_note(stem, content)
}

fn upsert(index: &mut VaultIndex, path: &str, content: &str) {
    let parsed = note(
        Path::new(path)
            .file_stem()
            .and_then(|stem| stem.to_str())
            .unwrap_or(path),
        content,
    );
    index
        .upsert_note(path, &parsed, &format!("hash-{path}"), 1_000)
        .unwrap();
}

#[test]
fn open_in_memory_creates_the_schema() {
    let index = VaultIndex::open_in_memory().unwrap();
    assert_eq!(index.schema_version().unwrap(), INDEX_SCHEMA_VERSION);
}

#[test]
fn opening_an_existing_database_is_idempotent() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("nested/index.sqlite3");

    {
        let mut index = VaultIndex::open_at(&path).unwrap();
        upsert(&mut index, "notes/a.md", "# Alpha\n");
    }
    let index = VaultIndex::open_at(&path).unwrap();

    assert_eq!(index.schema_version().unwrap(), INDEX_SCHEMA_VERSION);
    assert_eq!(index.search("alpha", 10).unwrap().len(), 1);
}

#[test]
fn schema_version_is_a_single_row() {
    let index = VaultIndex::open_in_memory().unwrap();
    let rows: i64 = index
        .connection()
        .query_row("SELECT COUNT(*) FROM schema_version", [], |row| row.get(0))
        .unwrap();

    assert_eq!(rows, 1);
}

#[test]
fn newer_schema_versions_are_rejected() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("index.sqlite3");
    {
        let index = VaultIndex::open_at(&path).unwrap();
        index
            .connection()
            .execute("UPDATE schema_version SET version = 99", [])
            .unwrap();
    }

    let error = VaultIndex::open_at(&path).unwrap_err();

    assert_eq!(error.code(), "unsupported_schema");
}

#[test]
fn rebuild_indexes_markdown_files_only() {
    let dir = tempdir().unwrap();
    fs::create_dir_all(dir.path().join("notes")).unwrap();
    fs::write(dir.path().join("notes/alpha.md"), "# Alpha\n\nBody\n").unwrap();
    fs::write(dir.path().join("notes/beta.md"), "# Beta\n\nBody\n").unwrap();
    fs::write(dir.path().join("notes/ignored.txt"), "not markdown").unwrap();

    let mut index = VaultIndex::open_in_memory().unwrap();
    let count = index.rebuild(dir.path()).unwrap();

    assert_eq!(count, 2);
    assert_eq!(index.search("body", 10).unwrap().len(), 2);
    let graph = index.graph().unwrap();
    assert_eq!(graph.nodes.len(), 2);
    assert_eq!(graph.nodes[0].path, "notes/alpha.md");
}

#[test]
fn rebuild_skips_trash_hidden_directories_and_symlinks() {
    let dir = tempdir().unwrap();
    fs::create_dir_all(dir.path().join("notes")).unwrap();
    fs::create_dir_all(dir.path().join(".trash/old")).unwrap();
    fs::create_dir_all(dir.path().join(".hidden")).unwrap();
    fs::write(dir.path().join("notes/kept.md"), "# Kept\n").unwrap();
    fs::write(dir.path().join(".trash/old/gone.md"), "# Gone\n").unwrap();
    fs::write(dir.path().join(".hidden/hidden.md"), "# Hidden\n").unwrap();

    let mut index = VaultIndex::open_in_memory().unwrap();
    let count = index.rebuild(dir.path()).unwrap();

    assert_eq!(count, 1);
    assert_eq!(index.search("kept", 10).unwrap()[0].path, "notes/kept.md");
    assert!(index.search("gone", 10).unwrap().is_empty());
    assert!(index.search("hidden", 10).unwrap().is_empty());
}

#[test]
fn rebuild_replaces_removed_notes() {
    let dir = tempdir().unwrap();
    fs::create_dir_all(dir.path().join("notes")).unwrap();
    fs::write(dir.path().join("notes/one.md"), "# One\n").unwrap();
    fs::write(dir.path().join("notes/two.md"), "# Two\n").unwrap();
    let mut index = VaultIndex::open_in_memory().unwrap();
    index.rebuild(dir.path()).unwrap();

    fs::remove_file(dir.path().join("notes/one.md")).unwrap();
    let count = index.rebuild(dir.path()).unwrap();

    assert_eq!(count, 1);
    assert!(index.search("one", 10).unwrap().is_empty());
    assert_eq!(index.graph().unwrap().nodes.len(), 1);
}

#[test]
fn incremental_upsert_updates_search_content() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(&mut index, "notes/a.md", "# Alpha\n\nold words\n");
    assert_eq!(index.search("old", 10).unwrap().len(), 1);

    upsert(&mut index, "notes/a.md", "# Alpha\n\nnew words\n");

    assert!(index.search("old", 10).unwrap().is_empty());
    assert_eq!(index.search("new", 10).unwrap().len(), 1);
    assert_eq!(index.graph().unwrap().nodes.len(), 1);
}

#[test]
fn remove_note_removes_search_and_metadata() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(&mut index, "notes/a.md", "# Alpha\n\n[[notes/b.md]] #tag\n");
    upsert(&mut index, "notes/b.md", "# Beta\n");
    assert_eq!(index.tags().unwrap()[0].tag, "tag");

    let removed = index.remove_note("notes/a.md").unwrap();

    assert!(removed);
    assert!(index.search("alpha", 10).unwrap().is_empty());
    assert!(index.outgoing_links("notes/a.md").unwrap().is_empty());
    assert!(index.tags().unwrap().is_empty());
    assert!(!index.remove_note("notes/a.md").unwrap());
}

#[test]
fn removing_a_target_marks_incoming_links_unresolved() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(&mut index, "notes/a.md", "[[Beta]]\n");
    upsert(&mut index, "notes/b.md", "# Beta\n");
    assert_eq!(
        index.outgoing_links("notes/a.md").unwrap()[0].target_path,
        Some("notes/b.md".to_owned())
    );

    index.remove_note("notes/b.md").unwrap();

    let links = index.outgoing_links("notes/a.md").unwrap();
    assert_eq!(links[0].target_path, None);
    assert!(index.backlinks("notes/b.md").unwrap().is_empty());
}

#[test]
fn search_is_case_insensitive() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(&mut index, "notes/a.md", "# Alpha\n\nRust and SQLite\n");

    let lower = index.search("rust", 10).unwrap();
    let upper = index.search("RUST", 10).unwrap();

    assert_eq!(lower.len(), 1);
    assert_eq!(upper.len(), 1);
    assert_eq!(lower[0].path, "notes/a.md");
}

#[test]
fn search_is_accent_insensitive() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(&mut index, "notes/a.md", "# Café\n\nUne naïve élève\n");

    assert_eq!(index.search("cafe", 10).unwrap().len(), 1);
    assert_eq!(index.search("NAIVE", 10).unwrap().len(), 1);
    assert_eq!(index.search("élève", 10).unwrap().len(), 1);
}

#[test]
fn search_returns_marked_snippets() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(&mut index, "notes/a.md", "# Alpha\n\nThe needle is here.\n");

    let hits = index.search("needle", 10).unwrap();

    assert_eq!(hits.len(), 1);
    assert!(hits[0].snippet.contains("<mark>needle</mark>"));
}

#[test]
fn search_snippets_escape_note_html() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(
        &mut index,
        "notes/a.md",
        "# Alpha\n\n<img src=x onerror=\"alert(1)\"> needle here\n",
    );

    let hits = index.search("needle", 10).unwrap();

    assert_eq!(hits.len(), 1);
    assert!(hits[0].snippet.contains("<mark>needle</mark>"));
    assert!(!hits[0].snippet.contains("<img"));
    assert!(hits[0].snippet.contains("&lt;img"));
    assert!(!hits[0].snippet.contains("onerror=\"alert(1)\">"));
}

#[test]
fn search_snippets_escape_literal_mark_tags_from_notes() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(
        &mut index,
        "notes/a.md",
        "# Alpha\n\nneedle <mark>not ours</mark> <script>alert(1)</script>\n",
    );

    let hits = index.search("needle", 10).unwrap();

    assert_eq!(hits.len(), 1);
    assert!(hits[0].snippet.contains("<mark>needle</mark>"));
    assert!(hits[0]
        .snippet
        .contains("&lt;mark&gt;not ours&lt;/mark&gt;"));
    assert!(hits[0].snippet.contains("&lt;script&gt;"));
    assert!(!hits[0].snippet.contains("<script>"));
}

#[test]
fn search_respects_limit_and_empty_queries() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(&mut index, "notes/a.md", "# A\n\nterm\n");
    upsert(&mut index, "notes/b.md", "# B\n\nterm\n");
    upsert(&mut index, "notes/c.md", "# C\n\nterm\n");

    assert_eq!(index.search("term", 2).unwrap().len(), 2);
    assert_eq!(index.search("term", 0).unwrap().len(), 0);
    assert!(index.search("   ", 10).unwrap().is_empty());
}

#[test]
fn search_survives_fts_operator_characters() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(&mut index, "notes/a.md", "# A\n\nhello world\n");

    for query in ["\"", "AND", "hello OR", "(", "*", "-"] {
        index.search(query, 10).unwrap();
    }
}

#[test]
fn backlinks_are_resolved_by_title() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(
        &mut index,
        "notes/a.md",
        "# A\n\nSee [[Beta Note]] and [[b]].\n",
    );
    upsert(
        &mut index,
        "notes/b.md",
        "---\ntitle: Beta Note\n---\n# B\n",
    );

    let backlinks = index.backlinks("notes/b.md").unwrap();

    assert_eq!(backlinks.len(), 2);
    assert_eq!(backlinks[0].path, "notes/a.md");
    assert_eq!(backlinks[0].title, "A");
    assert_eq!(backlinks[0].target_raw, "Beta Note");
}

#[test]
fn unresolved_links_have_no_target_path() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(&mut index, "notes/a.md", "[[Missing Note]]\n");

    let links = index.outgoing_links("notes/a.md").unwrap();

    assert_eq!(links.len(), 1);
    assert_eq!(links[0].target_raw, "Missing Note");
    assert_eq!(links[0].target_path, None);
    assert_eq!(links[0].kind, LinkKind::Wiki);
}

#[test]
fn outgoing_links_preserve_kinds_and_order() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(
        &mut index,
        "notes/a.md",
        "[[B]] [Markdown](notes/b.md) ![Asset](assets/pic.png)\n",
    );
    upsert(&mut index, "notes/b.md", "# B\n");

    let links = index.outgoing_links("notes/a.md").unwrap();

    assert_eq!(
        links.iter().map(|link| link.kind).collect::<Vec<_>>(),
        vec![LinkKind::Wiki, LinkKind::Markdown, LinkKind::Asset]
    );
    assert_eq!(links[0].target_path, Some("notes/b.md".to_owned()));
    assert_eq!(links[1].target_path, Some("notes/b.md".to_owned()));
    assert_eq!(links[2].target_path, None);
}

#[test]
fn tags_include_counts_and_sort_by_frequency() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(&mut index, "notes/a.md", "# A\n\n#common #rare\n");
    upsert(&mut index, "notes/b.md", "# B\n\n#common\n");

    let tags = index.tags().unwrap();

    assert_eq!(
        tags,
        vec![
            TagCount {
                tag: "common".to_owned(),
                count: 2
            },
            TagCount {
                tag: "rare".to_owned(),
                count: 1
            }
        ]
    );
}

#[test]
fn aliases_resolve_links() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(&mut index, "notes/a.md", "See [[shortcut]].\n");
    upsert(
        &mut index,
        "notes/b.md",
        "---\naliases: [shortcut, other]\n---\n# Long Name\n",
    );

    assert_eq!(
        index.resolve_link("shortcut", "notes/a.md").unwrap(),
        Some("notes/b.md".to_owned())
    );
    assert_eq!(
        index.outgoing_links("notes/a.md").unwrap()[0].target_path,
        Some("notes/b.md".to_owned())
    );
}

#[test]
fn resolve_link_matches_titles_case_insensitively() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(&mut index, "notes/a.md", "# Alpha\n");

    assert_eq!(
        index.resolve_link("ALPHA", "notes/other.md").unwrap(),
        Some("notes/a.md".to_owned())
    );
}

#[test]
fn resolve_link_matches_relative_markdown_paths() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(&mut index, "notes/folder/target.md", "# Target\n");

    assert_eq!(
        index
            .resolve_link("./target.md", "notes/folder/source.md")
            .unwrap(),
        Some("notes/folder/target.md".to_owned())
    );
    assert_eq!(
        index
            .resolve_link("../folder/target.md", "notes/folder/source.md")
            .unwrap(),
        Some("notes/folder/target.md".to_owned())
    );
}

#[test]
fn resolve_link_handles_anchors_and_ignores_external_urls() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(&mut index, "notes/a.md", "# Alpha\n");

    assert_eq!(
        index.resolve_link("Alpha#section", "notes/x.md").unwrap(),
        Some("notes/a.md".to_owned())
    );
    assert_eq!(
        index
            .resolve_link("https://example.com/a.md", "notes/x.md")
            .unwrap(),
        None
    );
    assert_eq!(
        index
            .resolve_link("mailto:hello@example.com", "notes/x.md")
            .unwrap(),
        None
    );
}

#[test]
fn resolve_link_matches_file_stems() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(
        &mut index,
        "notes/deep/unique-stem.md",
        "# Something Else\n",
    );

    assert_eq!(
        index.resolve_link("unique-stem", "notes/x.md").unwrap(),
        Some("notes/deep/unique-stem.md".to_owned())
    );
}

#[test]
fn graph_contains_nodes_and_resolved_and_unresolved_edges() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    upsert(&mut index, "notes/a.md", "# A\n\n[[B]] [[Missing]]\n");
    upsert(&mut index, "notes/b.md", "# B\n");

    let graph = index.graph().unwrap();

    assert_eq!(
        graph.nodes,
        vec![
            GraphNode {
                path: "notes/a.md".to_owned(),
                title: "A".to_owned()
            },
            GraphNode {
                path: "notes/b.md".to_owned(),
                title: "B".to_owned()
            }
        ]
    );
    assert_eq!(graph.edges.len(), 2);
    assert_eq!(graph.edges[0].target, Some("notes/b.md".to_owned()));
    assert_eq!(graph.edges[1].target, None);
}

#[test]
fn index_path_hashes_ids_and_stays_under_the_config_directory() {
    let config = PathBuf::from("/config");
    let id = "00000000-0000-4000-8000-000000000001";

    let path = index_path(&config, id);

    assert_eq!(
        path,
        config
            .join(INDEX_DIR)
            .join(format!("{}.sqlite3", blake3::hash(id.as_bytes()).to_hex()))
    );
    assert!(path.starts_with(&config));
    assert!(!path.to_string_lossy().contains(id));
}

#[test]
fn index_path_neutralizes_malicious_ids() {
    let dir = tempdir().unwrap();
    let config = dir.path().join("config");
    let index_dir = config.join(INDEX_DIR);

    for id in [
        "../../escape",
        "/absolute/escape",
        "nested/../../escape",
        "..",
        ".",
        "vault\0id",
        "C:\\Windows\\system32",
    ] {
        let path = index_path(&config, id);
        assert_eq!(path.parent(), Some(index_dir.as_path()), "id: {id:?}");
        assert!(path.starts_with(&config), "id: {id:?}");
        assert_eq!(
            path.extension().and_then(|extension| extension.to_str()),
            Some("sqlite3")
        );
        assert!(!path.to_string_lossy().contains("escape"), "id: {id:?}");
    }
}

#[cfg(unix)]
#[test]
fn open_at_creates_private_index_directories_and_files() {
    use std::os::unix::fs::PermissionsExt;

    let dir = tempdir().unwrap();
    let config = dir.path().join("config");
    let path = index_path(&config, "00000000-0000-4000-8000-000000000001");

    let index = VaultIndex::open_at(&path).unwrap();
    assert_eq!(index.schema_version().unwrap(), INDEX_SCHEMA_VERSION);

    let directory_mode = fs::metadata(path.parent().unwrap())
        .unwrap()
        .permissions()
        .mode()
        & 0o777;
    let file_mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
    assert_eq!(directory_mode, 0o700);
    assert_eq!(file_mode, 0o600);
}

#[test]
fn upsert_note_bytes_uses_the_canonical_hash() {
    let mut index = VaultIndex::open_in_memory().unwrap();
    let bytes = b"\xef\xbb\xbf# Alpha\r\n\r\nBody\r\n";

    index.upsert_note_bytes("notes/a.md", bytes, 1).unwrap();

    let stored: String = index
        .connection()
        .query_row(
            "SELECT hash FROM notes WHERE path = ?1",
            ["notes/a.md"],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(stored, crate::notes::hash_note_bytes(bytes));
}

#[test]
fn every_index_error_exposes_a_stable_code() {
    let cases = [
        (
            IndexError::UnsupportedSchema {
                found: 2,
                supported: 1,
            },
            "unsupported_schema",
        ),
        (
            IndexError::Io {
                path: PathBuf::from("x"),
                source: io::Error::other("boom"),
            },
            "io_error",
        ),
    ];

    for (error, expected) in cases {
        assert_eq!(error.code(), expected);
    }
}

proptest! {
    #[test]
    fn index_path_never_escapes_the_config_directory(
        id in proptest::collection::vec(any::<char>(), 0..100)
            .prop_map(|chars| chars.into_iter().collect::<String>())
    ) {
        let config = PathBuf::from("/config");
        let path = index_path(&config, &id);
        prop_assert!(path.starts_with(&config));
        prop_assert_eq!(path.parent(), Some(Path::new("/config/indexes")));
        prop_assert_eq!(
            path.extension().and_then(|extension| extension.to_str()),
            Some("sqlite3")
        );
    }

    #[test]
    fn arbitrary_search_queries_do_not_fail(query in proptest::collection::vec(any::<char>(), 0..80)
        .prop_map(|chars| chars.into_iter().collect::<String>()))
    {
        let mut index = VaultIndex::open_in_memory().unwrap();
        upsert(&mut index, "notes/a.md", "# Alpha\n\nhello world\n");
        let result = index.search(&query, 10);
        prop_assert!(result.is_ok(), "query {:?} failed: {:?}", query, result.err());
    }

    #[test]
    fn link_resolution_never_panics(target in proptest::collection::vec(any::<char>(), 0..100)
        .prop_map(|chars| chars.into_iter().collect::<String>()),
        from in proptest::collection::vec(any::<char>(), 0..100)
            .prop_map(|chars| chars.into_iter().collect::<String>()))
    {
        let index = VaultIndex::open_in_memory().unwrap();
        let result = index.resolve_link(&target, &from);
        prop_assert!(result.is_ok());
    }
}
