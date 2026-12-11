//! TDD Red tests for the Rust port of `src/lib/drawingReferences.ts`.
//!
//! Expected public API:
//!
//! ```ignore
//! pub fn normalize_drawing_reference_path(value: &str) -> Option<String>;
//! pub fn parse_drawing_references(markdown: &str) -> Vec<String>;
//! pub fn append_drawing_reference(markdown: &str, path: &str) -> String;
//! ```

use proptest::prelude::*;
use souris_core::markdown::{
    append_drawing_reference, normalize_drawing_reference_path, parse_drawing_references,
};

#[test]
fn normalizes_backslashes_and_leading_relative_markers() {
    let cases = [
        ("drawings/board.excalidraw", "drawings/board.excalidraw"),
        (r"drawings\board.excalidraw", "drawings/board.excalidraw"),
        (r".\drawings\board.excalidraw", "drawings/board.excalidraw"),
        ("./drawings/board.excalidraw", "drawings/board.excalidraw"),
        ("././drawings/board.excalidraw", "drawings/board.excalidraw"),
        ("/drawings/board.excalidraw", "drawings/board.excalidraw"),
        ("//drawings/board.excalidraw", "drawings/board.excalidraw"),
    ];

    for (input, expected) in cases {
        assert_eq!(
            normalize_drawing_reference_path(input).as_deref(),
            Some(expected),
            "input: {input:?}"
        );
    }
}

#[test]
fn normalizes_bom_quotes_and_file_prefixes() {
    let cases = [
        (
            "\u{feff}drawings/board.excalidraw",
            "drawings/board.excalidraw",
        ),
        ("  drawings/board.excalidraw  ", "drawings/board.excalidraw"),
        ("\"drawings/board.excalidraw\"", "drawings/board.excalidraw"),
        ("'drawings/board.excalidraw'", "drawings/board.excalidraw"),
        ("`drawings/board.excalidraw`", "drawings/board.excalidraw"),
        (
            "file: drawings/board.excalidraw",
            "drawings/board.excalidraw",
        ),
        (
            "FILE:./drawings/board.excalidraw",
            "drawings/board.excalidraw",
        ),
    ];

    for (input, expected) in cases {
        assert_eq!(
            normalize_drawing_reference_path(input).as_deref(),
            Some(expected),
            "input: {input:?}"
        );
    }
}

#[test]
fn rejects_empty_parent_traversal_and_windows_drive_paths() {
    let cases = [
        "",
        "   ",
        "\u{feff}",
        "file:",
        "file:   ",
        "..",
        "../secret.excalidraw",
        "drawings/../secret.excalidraw",
        "drawings/..",
        "drawings//board.excalidraw",
        "drawings/board/",
        r"C:\drawings\board.excalidraw",
        r"c:\drawings\board.excalidraw",
        "C:/drawings/board.excalidraw",
        "c:/drawings/board.excalidraw",
        r"file:C:\drawings\board.excalidraw",
    ];

    for input in cases {
        assert_eq!(
            normalize_drawing_reference_path(input),
            None,
            "expected rejection for: {input:?}"
        );
    }
}

#[test]
fn preserves_the_original_path_when_it_is_already_clean() {
    let path = "assets/drawings/nested/board.excalidraw";

    assert_eq!(
        normalize_drawing_reference_path(path).as_deref(),
        Some(path)
    );
}

#[test]
fn parses_backtick_and_tilde_excalidraw_fences() {
    let markdown = r#"# Board

```excalidraw
drawings/one.excalidraw
```

Some prose.

~~~excalidraw
drawings/two.excalidraw
~~~
"#;

    assert_eq!(
        parse_drawing_references(markdown),
        vec![
            "drawings/one.excalidraw".to_owned(),
            "drawings/two.excalidraw".to_owned()
        ]
    );
}

#[test]
fn ignores_other_code_fences() {
    let markdown = r#"```rust
drawings/hidden.excalidraw
```

~~~text
~~~excalidraw
drawings/also-hidden.excalidraw
~~~

```excalidraw
drawings/visible.excalidraw
```
"#;

    assert_eq!(
        parse_drawing_references(markdown),
        vec!["drawings/visible.excalidraw".to_owned()]
    );
}

#[test]
fn matches_the_excalidraw_language_case_insensitively_and_ignores_extra_info() {
    let markdown = r#"```EXCALIDRAW
drawings/upper.excalidraw
```

~~~Excalidraw title="Board"
drawings/mixed.excalidraw
~~~
"#;

    assert_eq!(
        parse_drawing_references(markdown),
        vec![
            "drawings/upper.excalidraw".to_owned(),
            "drawings/mixed.excalidraw".to_owned()
        ]
    );
}

#[test]
fn only_uses_the_first_non_empty_line_of_a_block() {
    let markdown = r#"```excalidraw

drawings/first.excalidraw
drawings/second.excalidraw
```
"#;

    assert_eq!(
        parse_drawing_references(markdown),
        vec!["drawings/first.excalidraw".to_owned()]
    );
}

#[test]
fn deduplicates_after_normalization() {
    let markdown = r#"```excalidraw
./drawings/board.excalidraw
```

~~~excalidraw
drawings\board.excalidraw
~~~

```excalidraw
/drawings/board.excalidraw
```
"#;

    assert_eq!(
        parse_drawing_references(markdown),
        vec!["drawings/board.excalidraw".to_owned()]
    );
}

#[test]
fn skips_invalid_references_but_keeps_later_valid_ones() {
    let markdown = r#"```excalidraw
../escape.excalidraw
```

```excalidraw
C:\drawings\escape.excalidraw
```

```excalidraw
drawings/valid.excalidraw
```
"#;

    assert_eq!(
        parse_drawing_references(markdown),
        vec!["drawings/valid.excalidraw".to_owned()]
    );
}

#[test]
fn an_unterminated_excalidraw_fence_still_yields_its_first_reference() {
    let markdown = "```excalidraw\ndrawings/unclosed.excalidraw\n";

    assert_eq!(
        parse_drawing_references(markdown),
        vec!["drawings/unclosed.excalidraw".to_owned()]
    );
}

#[test]
fn markdown_without_fences_yields_no_references() {
    assert!(parse_drawing_references("").is_empty());
    assert!(parse_drawing_references("# Just a note\n\nNo fences here.\n").is_empty());
}

#[test]
fn appends_a_block_to_empty_markdown() {
    assert_eq!(
        append_drawing_reference("", "drawings/board.excalidraw"),
        "```excalidraw\ndrawings/board.excalidraw\n```\n"
    );

    assert_eq!(
        append_drawing_reference("   \n\n", "drawings/board.excalidraw"),
        "```excalidraw\ndrawings/board.excalidraw\n```\n"
    );
}

#[test]
fn appends_a_block_after_existing_body_without_extra_blank_lines() {
    assert_eq!(
        append_drawing_reference("Body\n\n", "drawings/board.excalidraw"),
        "Body\n\n```excalidraw\ndrawings/board.excalidraw\n```\n"
    );

    assert_eq!(
        append_drawing_reference("# Title\n\nBody", "drawings/board.excalidraw"),
        "# Title\n\nBody\n\n```excalidraw\ndrawings/board.excalidraw\n```\n"
    );
}

#[test]
fn appended_references_are_normalized() {
    assert_eq!(
        append_drawing_reference("Body", r".\drawings\board.excalidraw"),
        "Body\n\n```excalidraw\ndrawings/board.excalidraw\n```\n"
    );
}

#[test]
fn appended_blocks_are_discoverable_again() {
    let markdown = append_drawing_reference("# Board", "./drawings/board.excalidraw");

    assert_eq!(
        parse_drawing_references(&markdown),
        vec!["drawings/board.excalidraw".to_owned()]
    );
}

proptest! {
    #[test]
    fn normalize_never_returns_an_unsafe_path(raw in "[A-Za-z0-9_./ -]{0,60}") {
        if let Some(path) = normalize_drawing_reference_path(&raw) {
            prop_assert!(!path.contains('\\'));
            prop_assert!(!path.starts_with('/'));
            prop_assert!(!path.is_empty());
            prop_assert!(!path.split('/').any(|segment| segment.is_empty() || segment == ".."));
            let bytes = path.as_bytes();
            prop_assert!(!(bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'));
        }
    }

    #[test]
    fn append_then_parse_round_trips_generated_paths(
        folder in "[a-z0-9_-]{1,16}",
        stem in "[a-z0-9_-]{1,16}",
    ) {
        let path = format!("drawings/{folder}/{stem}.excalidraw");
        let markdown = append_drawing_reference("", &path);

        prop_assert_eq!(parse_drawing_references(&markdown), vec![path]);
    }
}
