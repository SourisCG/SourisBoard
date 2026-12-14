use super::service::hash_content;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

use tempfile::tempdir;

use super::*;
use crate::vault::Vault;

fn service(kind: DocumentKind) -> (tempfile::TempDir, FileDocumentService) {
    let dir = tempdir().unwrap();
    let service = FileDocumentService::for_kind(dir.path(), kind).unwrap();
    (dir, service)
}

fn set_mtime(path: &Path, millis: u64) {
    let file = fs::File::options().write(true).open(path).unwrap();
    file.set_modified(UNIX_EPOCH + Duration::from_millis(millis))
        .unwrap();
}

#[test]
fn drawing_create_uses_default_content_and_slug_name() {
    let (dir, service) = service(DocumentKind::Drawing);

    let document = service.create_document("Hello World").unwrap();

    assert_eq!(document.path, "drawings/hello-world.excalidraw");
    assert_eq!(document.title, "hello-world");
    assert_eq!(document.content, DRAWING_DEFAULT_CONTENT);
    assert_eq!(document.hash, hash_content(DRAWING_DEFAULT_CONTENT));
    assert!(document.mtime > 0);
    assert!(dir.path().join(&document.path).is_file());
}

#[test]
fn canvas_create_uses_default_content_and_full_suffix() {
    let (dir, service) = service(DocumentKind::Canvas);

    let document = service.create_document("Flow Board").unwrap();

    assert_eq!(document.path, "canvases/flow-board.canvas.json");
    assert_eq!(document.title, "flow-board");
    assert_eq!(document.content, CANVAS_DEFAULT_CONTENT);
    assert_eq!(document.hash, hash_content(CANVAS_DEFAULT_CONTENT));
    assert!(dir.path().join(&document.path).is_file());
}

#[test]
fn create_deduplicates_titles() {
    let (_dir, service) = service(DocumentKind::Drawing);

    let first = service.create_document("Duplicate").unwrap();
    let second = service.create_document("Duplicate").unwrap();
    let third = service.create_document("Duplicate").unwrap();

    assert_eq!(first.path, "drawings/duplicate.excalidraw");
    assert_eq!(second.path, "drawings/duplicate-2.excalidraw");
    assert_eq!(third.path, "drawings/duplicate-3.excalidraw");
}

#[test]
fn create_rejects_empty_titles_and_invalid_content() {
    let (_dir, service) = service(DocumentKind::Drawing);

    assert_eq!(
        service.create_document("   ").unwrap_err().code(),
        "invalid_name"
    );
    assert_eq!(
        service
            .create_document_with_content("Broken", "{ not json")
            .unwrap_err()
            .code(),
        "invalid_content"
    );
}

#[test]
fn read_round_trips_content_hash_and_mtime() {
    let (dir, service) = service(DocumentKind::Drawing);
    let content = "{\n  \"type\": \"excalidraw\",\n  \"elements\": []\n}\n";
    fs::create_dir_all(dir.path().join(DRAWINGS_DIR)).unwrap();
    fs::write(dir.path().join("drawings/read.excalidraw"), content).unwrap();

    let document = service.read_document("drawings/read.excalidraw").unwrap();

    assert_eq!(document.path, "drawings/read.excalidraw");
    assert_eq!(document.title, "read");
    assert_eq!(document.content, content);
    assert_eq!(document.hash, hash_content(content));
}

#[test]
fn read_accepts_bare_file_names() {
    let (_dir, service) = service(DocumentKind::Canvas);
    let created = service.create_document("Bare Name").unwrap();

    let document = service.read_document("bare-name.canvas.json").unwrap();

    assert_eq!(document.path, created.path);
    assert_eq!(document.content, created.content);
}

#[test]
fn save_preserves_content_and_lf_line_endings() {
    let (_dir, service) = service(DocumentKind::Drawing);
    let created = service.create_document("Saved").unwrap();
    let content = "{\n  \"type\": \"excalidraw\",\n  \"nested\": {\n    \"value\": 1\n  }\n}\n";

    let result = service
        .save_document(&created.path, content, Some(created.mtime))
        .unwrap();

    assert_eq!(result.path, created.path);
    assert!(!result.created);
    assert_eq!(result.hash, hash_content(content));
    assert_eq!(
        service.read_document(&created.path).unwrap().content,
        content
    );
}

#[test]
fn save_creates_missing_documents_when_no_mtime_is_expected() {
    let (dir, service) = service(DocumentKind::Canvas);

    let result = service
        .save_document(
            "canvases/new.canvas.json",
            "{\"nodes\":[],\"edges\":[{\"id\":\"a\"}]}",
            None,
        )
        .unwrap();

    assert!(result.created);
    assert!(dir.path().join("canvases/new.canvas.json").is_file());
}

#[test]
fn save_detects_mtime_conflicts_and_does_not_write() {
    let (_dir, service) = service(DocumentKind::Drawing);
    let created = service.create_document("Conflict").unwrap();

    let error = service
        .save_document(&created.path, "{\"changed\":true}", Some(created.mtime + 1))
        .unwrap_err();

    assert_eq!(error.code(), "content_conflict");
    assert_eq!(
        service.read_document(&created.path).unwrap().content,
        created.content
    );
}

#[test]
fn save_with_expected_mtime_requires_an_existing_file() {
    let (_dir, service) = service(DocumentKind::Drawing);

    let error = service
        .save_document("drawings/missing.excalidraw", "{}", Some(1))
        .unwrap_err();

    assert_eq!(error.code(), "path_not_found");
}

#[test]
fn save_rejects_invalid_json() {
    let (_dir, service) = service(DocumentKind::Drawing);
    let created = service.create_document("Invalid").unwrap();

    let error = service
        .save_document(&created.path, "not json", None)
        .unwrap_err();

    assert_eq!(error.code(), "invalid_content");
    assert_eq!(
        service.read_document(&created.path).unwrap().content,
        created.content
    );
}

#[test]
fn oversized_content_is_rejected_before_parsing() {
    let (_dir, service) = service(DocumentKind::Drawing);
    let content = format!("\"{}\"", "a".repeat(MAX_DOCUMENT_BYTES));

    let error = service
        .save_document("drawings/big.excalidraw", &content, None)
        .unwrap_err();

    assert_eq!(error.code(), "invalid_content");
}

#[test]
fn list_returns_the_newest_document_first() {
    let (dir, service) = service(DocumentKind::Drawing);
    service.create_document("Older").unwrap();
    service.create_document("Newer").unwrap();
    fs::write(dir.path().join("drawings/ignored.txt"), "ignored").unwrap();
    fs::create_dir_all(dir.path().join(".trash/old/drawings")).unwrap();
    fs::write(
        dir.path().join(".trash/old/drawings/trashed.excalidraw"),
        "{}",
    )
    .unwrap();

    set_mtime(&dir.path().join("drawings/older.excalidraw"), 1_000);
    set_mtime(&dir.path().join("drawings/newer.excalidraw"), 2_000);

    let documents = service.list_documents().unwrap();

    let paths: Vec<_> = documents
        .iter()
        .map(|document| document.path.as_str())
        .collect();
    assert_eq!(
        paths,
        vec!["drawings/newer.excalidraw", "drawings/older.excalidraw"]
    );
    assert_eq!(documents[0].title, "newer");
    assert_eq!(documents[0].mtime, 2_000);
    assert_eq!(documents[1].mtime, 1_000);
}

#[test]
fn list_missing_directory_is_empty() {
    let (_dir, service) = service(DocumentKind::Canvas);

    assert!(service.list_documents().unwrap().is_empty());
}

#[test]
fn delete_moves_the_document_to_a_timestamped_trash_path() {
    let (dir, service) = service(DocumentKind::Drawing);
    let created = service.create_document("Goodbye").unwrap();

    let deleted = service.delete_document(&created.path).unwrap();

    assert_eq!(deleted.path, created.path);
    assert!(deleted.trash_path.starts_with(".trash/"));
    assert!(deleted.trash_path.ends_with("/drawings/goodbye.excalidraw"));
    assert!(!dir.path().join(&created.path).exists());
    assert_eq!(
        fs::read_to_string(dir.path().join(&deleted.trash_path)).unwrap(),
        created.content
    );
    assert!(service.list_documents().unwrap().is_empty());
}

#[test]
fn delete_missing_document_returns_path_not_found() {
    let (_dir, service) = service(DocumentKind::Drawing);

    let error = service
        .delete_document("drawings/missing.excalidraw")
        .unwrap_err();

    assert_eq!(error.code(), "path_not_found");
}

#[test]
fn unicode_titles_produce_safe_slugs() {
    let (_dir, service) = service(DocumentKind::Drawing);

    let document = service.create_document("Café 日本語").unwrap();

    assert_eq!(document.path, "drawings/café-日本語.excalidraw");
    assert_eq!(document.title, "café-日本語");
}

#[test]
fn paths_outside_the_service_directory_are_rejected() {
    let (_dir, service) = service(DocumentKind::Drawing);

    for path in [
        "notes/escape.excalidraw",
        "canvases/escape.excalidraw",
        "drawings-other/escape.excalidraw",
    ] {
        let error = service.read_document(path).unwrap_err();
        assert_eq!(error.code(), "invalid_name", "case: {path}");
    }
}

#[test]
fn traversal_paths_are_rejected() {
    let (_dir, service) = service(DocumentKind::Drawing);
    let cases = [
        "../secret.excalidraw",
        "drawings/../../secret.excalidraw",
        "drawings/../secret.excalidraw",
        "/etc/passwd.excalidraw",
        "C:\\secret.excalidraw",
        "drawings\\..\\secret.excalidraw",
    ];

    for path in cases {
        let error = service.read_document(path).unwrap_err();
        assert_eq!(error.code(), "invalid_name", "case: {path}");

        let error = service.save_document(path, "{}", None).unwrap_err();
        assert_eq!(error.code(), "invalid_name", "case: {path}");
    }
}

#[test]
fn extension_validation_is_strict() {
    let (_dir, service) = service(DocumentKind::Drawing);

    for path in [
        "drawings/file.json",
        "drawings/file.excalidraw.tmp",
        "drawings/file",
    ] {
        let error = service.read_document(path).unwrap_err();
        assert_eq!(error.code(), "invalid_name", "case: {path}");
    }

    assert_eq!(
        service
            .save_document("drawings/file.canvas.json", "{}", None)
            .unwrap_err()
            .code(),
        "invalid_name"
    );
}

#[test]
fn service_construction_validates_the_root_and_directory() {
    let dir = tempdir().unwrap();
    let missing = dir.path().join("missing");
    assert_eq!(
        FileDocumentService::for_drawings(&missing)
            .unwrap_err()
            .code(),
        "path_not_found"
    );

    fs::write(dir.path().join("drawings"), "not a directory").unwrap();
    assert_eq!(
        FileDocumentService::for_drawings(dir.path())
            .unwrap_err()
            .code(),
        "invalid_name"
    );

    assert_eq!(
        FileDocumentService::new(dir.path(), "../escape", DocumentKind::Drawing)
            .unwrap_err()
            .code(),
        "invalid_name"
    );
}

#[test]
fn services_for_drawings_and_canvases_can_share_a_vault() {
    let dir = tempdir().unwrap();
    let vault = Vault::create(dir.path().join("vault"), "Documents").unwrap();
    let drawings = FileDocumentService::for_drawings(vault.path()).unwrap();
    let canvases = FileDocumentService::for_canvases(vault.path()).unwrap();

    let drawing = drawings.create_document("Board").unwrap();
    let canvas = canvases.create_document("Board").unwrap();

    assert_eq!(drawing.path, "drawings/board.excalidraw");
    assert_eq!(canvas.path, "canvases/board.canvas.json");
    assert_eq!(drawings.list_documents().unwrap().len(), 1);
    assert_eq!(canvases.list_documents().unwrap().len(), 1);
}

#[cfg(unix)]
#[test]
fn symlinks_escaping_the_root_are_rejected() {
    use std::os::unix::fs::symlink;

    let (dir, service) = service(DocumentKind::Drawing);
    let outside = tempdir().unwrap();
    let outside_file = outside.path().join("secret.excalidraw");
    fs::write(&outside_file, "{}").unwrap();
    fs::create_dir_all(dir.path().join(DRAWINGS_DIR)).unwrap();
    symlink(&outside_file, dir.path().join("drawings/escape.excalidraw")).unwrap();

    let error = service
        .read_document("drawings/escape.excalidraw")
        .unwrap_err();
    assert_eq!(error.code(), "invalid_name");

    let error = service
        .save_document("drawings/escape.excalidraw", "{\"changed\":true}", None)
        .unwrap_err();
    assert_eq!(error.code(), "invalid_name");
    assert_eq!(fs::read_to_string(&outside_file).unwrap(), "{}");

    let error = service
        .delete_document("drawings/escape.excalidraw")
        .unwrap_err();
    assert_eq!(error.code(), "invalid_name");
    assert!(outside_file.exists());
}

#[cfg(unix)]
#[test]
fn symlinked_directories_that_escape_the_root_are_rejected() {
    use std::os::unix::fs::symlink;

    let (dir, service) = service(DocumentKind::Drawing);
    let outside = tempdir().unwrap();
    fs::create_dir_all(dir.path().join(DRAWINGS_DIR)).unwrap();
    symlink(outside.path(), dir.path().join("drawings/outside")).unwrap();

    let error = service
        .save_document("drawings/outside/new.excalidraw", "{}", None)
        .unwrap_err();
    assert_eq!(error.code(), "invalid_name");
    assert!(!outside.path().join("new.excalidraw").exists());
    assert!(service.list_documents().unwrap().is_empty());
}

#[cfg(unix)]
#[test]
fn symlinks_inside_the_root_remain_usable() {
    use std::os::unix::fs::symlink;

    let (dir, service) = service(DocumentKind::Drawing);
    fs::create_dir_all(dir.path().join("real")).unwrap();
    fs::write(dir.path().join("real/real.excalidraw"), "{\"real\":true}").unwrap();
    fs::create_dir_all(dir.path().join(DRAWINGS_DIR)).unwrap();
    symlink(
        dir.path().join("real/real.excalidraw"),
        dir.path().join("drawings/link.excalidraw"),
    )
    .unwrap();

    let document = service.read_document("drawings/link.excalidraw").unwrap();

    assert_eq!(document.content, "{\"real\":true}");
}

#[test]
fn every_error_exposes_a_stable_code() {
    let cases = [
        (
            DocumentError::InvalidName {
                reason: "bad".to_owned(),
            },
            "invalid_name",
        ),
        (
            DocumentError::InvalidContent {
                reason: "bad".to_owned(),
            },
            "invalid_content",
        ),
        (
            DocumentError::ContentConflict {
                path: PathBuf::from("x"),
                expected: 1,
                actual: 2,
            },
            "content_conflict",
        ),
        (
            DocumentError::PathNotFound {
                path: PathBuf::from("x"),
            },
            "path_not_found",
        ),
        (
            DocumentError::PermissionDenied {
                path: PathBuf::from("x"),
            },
            "permission_denied",
        ),
        (
            DocumentError::Io {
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

#[test]
fn document_kind_helpers_are_consistent() {
    for kind in DocumentKind::ALL {
        assert_eq!(DocumentKind::from_directory(kind.directory()), Some(kind));
        assert_eq!(DocumentKind::from_extension(kind.extension()), Some(kind));
        assert_eq!(DocumentKind::from_extension(kind.suffix()), Some(kind));
        let file_name = kind.file_name("sample");
        assert!(kind.matches_file_name(&file_name));
        assert_eq!(
            kind.title_from_file_name(&file_name).as_deref(),
            Some("sample")
        );
        serde_json::from_str::<serde_json::Value>(kind.default_content()).unwrap();
    }
    assert_eq!(DocumentKind::from_directory("notes"), None);
    assert_eq!(DocumentKind::from_extension("md"), None);
}

#[test]
fn document_folders_support_nested_create_list_rename_and_delete() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let drawings = FileDocumentService::for_drawings(root).unwrap();

    assert_eq!(
        drawings.create_folder(Some("sprint/ui")).unwrap(),
        "drawings/sprint/ui"
    );
    let doc = drawings
        .create_document_in_folder(Some("drawings/sprint/ui"), "Wireframe")
        .unwrap();
    assert_eq!(doc.path, "drawings/sprint/ui/wireframe.excalidraw");
    assert_eq!(
        drawings.list_folders().unwrap(),
        vec!["drawings/sprint", "drawings/sprint/ui"]
    );

    let moved = drawings
        .rename_folder("drawings/sprint", "drawings/archive")
        .unwrap();
    assert_eq!(
        moved,
        vec![(
            "drawings/sprint/ui/wireframe.excalidraw".to_owned(),
            "drawings/archive/ui/wireframe.excalidraw".to_owned()
        )]
    );
    assert!(drawings
        .read_document("drawings/archive/ui/wireframe.excalidraw")
        .is_ok());

    drawings.delete_folder("drawings/archive").unwrap();
    assert!(drawings.list_folders().unwrap().is_empty());
    assert!(drawings.list_documents().unwrap().is_empty());
}
