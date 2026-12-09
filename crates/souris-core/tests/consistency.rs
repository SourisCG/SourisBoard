use std::fs;

use souris_core::{hash_note_bytes, NoteService, VaultIndex};
use tempfile::tempdir;

fn indexed_hash(index: &VaultIndex, path: &str) -> String {
    index
        .connection()
        .query_row("SELECT hash FROM notes WHERE path = ?1", [path], |row| {
            row.get(0)
        })
        .unwrap()
}

#[test]
fn note_and_index_hashes_match_for_bom_and_crlf_content() {
    let dir = tempdir().unwrap();
    fs::create_dir(dir.path().join("notes")).unwrap();
    let bytes = b"\xef\xbb\xbf# Alpha\r\n\r\nBody\r\n";
    fs::write(dir.path().join("notes/crlf.md"), bytes).unwrap();
    let service = NoteService::new(dir.path()).unwrap();

    let summary = service.list_notes().unwrap().remove(0);
    let note = service.read_note("notes/crlf.md").unwrap();
    let mut index = VaultIndex::open_in_memory().unwrap();
    index.rebuild(dir.path()).unwrap();

    let expected = hash_note_bytes(bytes);
    assert_eq!(summary.hash, expected);
    assert_eq!(note.hash, expected);
    assert_eq!(indexed_hash(&index, "notes/crlf.md"), expected);
    assert_eq!(note.content, "# Alpha\n\nBody\n");
}

#[test]
fn note_and_index_hashes_match_for_non_utf8_content() {
    let dir = tempdir().unwrap();
    fs::create_dir(dir.path().join("notes")).unwrap();
    let bytes = b"# Alpha\r\n\r\nnot \xff utf8\r\n";
    fs::write(dir.path().join("notes/non-utf8.md"), bytes).unwrap();
    let service = NoteService::new(dir.path()).unwrap();

    let summary = service.list_notes().unwrap().remove(0);
    let note = service.read_note("notes/non-utf8.md").unwrap();
    let mut index = VaultIndex::open_in_memory().unwrap();
    index.rebuild(dir.path()).unwrap();

    let expected = hash_note_bytes(bytes);
    assert_eq!(summary.hash, expected);
    assert_eq!(note.hash, expected);
    assert_eq!(indexed_hash(&index, "notes/non-utf8.md"), expected);
    assert!(note.content.contains('\u{fffd}'));
}

#[test]
fn canonical_hash_ignores_bom_and_line_ending_differences() {
    let lf = "# Title\n\nBody\n";
    let crlf = "\u{feff}# Title\r\n\r\nBody\r\n";

    assert_eq!(
        hash_note_bytes(lf.as_bytes()),
        hash_note_bytes(crlf.as_bytes())
    );
}
