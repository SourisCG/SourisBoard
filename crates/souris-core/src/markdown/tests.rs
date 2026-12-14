use proptest::prelude::*;
use serde_json::{Map, Value};

use super::*;

fn link(target: &str, label: Option<&str>, kind: LinkKind) -> NoteLink {
    NoteLink {
        target: target.to_owned(),
        label: label.map(str::to_owned),
        kind,
    }
}

#[test]
fn parses_frontmatter_title_tags_aliases_and_unknown_keys() {
    let content = "---\n\
title: Front Matter\n\
tags: [rust, sqlite]\n\
aliases:\n  - fm\n  - note\n\
custom:\n  nested: true\n\
---\n\
# Heading\n\nBody with #body.\n";

    let note = parse_note("stem", content);

    assert_eq!(note.title, "Front Matter");
    assert_eq!(note.tags, vec!["body", "rust", "sqlite"]);
    assert_eq!(note.aliases, vec!["fm", "note"]);
    assert_eq!(note.frontmatter["custom"]["nested"], Value::Bool(true));
    assert_eq!(note.body, "# Heading\n\nBody with #body.\n");
}

#[test]
fn title_prefers_frontmatter_over_first_h1() {
    let note = parse_note("stem", "---\ntitle: Chosen\n---\n# Ignored\n");
    assert_eq!(note.title, "Chosen");
}

#[test]
fn title_uses_first_h1_outside_code() {
    let content = "```\n# Not this\n```\n\n# Real Title\n\n## Subheading\n";
    let note = parse_note("stem", content);
    assert_eq!(note.title, "Real Title");
    assert_eq!(
        note.headings,
        vec![
            Heading {
                level: 1,
                text: "Real Title".to_owned()
            },
            Heading {
                level: 2,
                text: "Subheading".to_owned()
            }
        ]
    );
}

#[test]
fn title_falls_back_to_file_stem() {
    let note = parse_note("my-note", "No headings here.\n");
    assert_eq!(note.title, "my-note");
}

#[test]
fn wiki_links_support_aliases() {
    let note = parse_note(
        "stem",
        "See [[Projects/Alpha|the alpha project]] and [[Beta]].\n",
    );
    assert_eq!(
        note.links,
        vec![
            link("Projects/Alpha", Some("the alpha project"), LinkKind::Wiki),
            link("Beta", None, LinkKind::Wiki)
        ]
    );
}

#[test]
fn wiki_links_ignore_backtick_fences() {
    let content = "before [[Outside]]\n```rust\n[[Inside]]\n```\nafter [[After]]\n";
    let note = parse_note("stem", content);
    let targets: Vec<_> = note.links.iter().map(|link| link.target.as_str()).collect();
    assert_eq!(targets, vec!["Outside", "After"]);
}

#[test]
fn wiki_links_ignore_tilde_fences() {
    let content = "~~~\n[[Hidden]]\n~~~\n[[Visible]]\n";
    let note = parse_note("stem", content);
    assert_eq!(note.links, vec![link("Visible", None, LinkKind::Wiki)]);
}

#[test]
fn wiki_links_ignore_inline_code() {
    let content = "`[[Hidden]]` and [[Visible]] and ``[[AlsoHidden]]``.\n";
    let note = parse_note("stem", content);
    assert_eq!(note.links, vec![link("Visible", None, LinkKind::Wiki)]);
}

#[test]
fn wiki_links_support_nested_brackets() {
    let content = "[[Project [draft]|Draft note]] and [[outer [[inner]]]].\n";
    let note = parse_note("stem", content);
    assert_eq!(
        note.links,
        vec![
            link("Project [draft]", Some("Draft note"), LinkKind::Wiki),
            link("outer [[inner]]", None, LinkKind::Wiki)
        ]
    );
}

#[test]
fn markdown_links_classify_notes_and_assets() {
    let content = "[Doc](notes/doc.md) ![Image](assets/pic.png) [Site](https://example.com)\n";
    let note = parse_note("stem", content);
    assert_eq!(
        note.links,
        vec![
            link("notes/doc.md", Some("Doc"), LinkKind::Markdown),
            link("assets/pic.png", Some("Image"), LinkKind::Asset),
            link("https://example.com", Some("Site"), LinkKind::Asset)
        ]
    );
}

#[test]
fn markdown_links_support_nested_labels_and_titles() {
    let content = "[text [nested]](notes/a.md \"A title\") [angle](<notes/b.md>)\n";
    let note = parse_note("stem", content);
    assert_eq!(
        note.links,
        vec![
            link("notes/a.md", Some("text [nested]"), LinkKind::Markdown),
            link("notes/b.md", Some("angle"), LinkKind::Markdown)
        ]
    );
}

#[test]
fn markdown_links_ignore_code() {
    let content = "`[hidden](notes/hidden.md)`\n```\n[also hidden](notes/hidden.md)\n```\n";
    let note = parse_note("stem", content);
    assert!(note.links.is_empty());
}

#[test]
fn tags_merge_frontmatter_and_body_and_are_sorted() {
    let content = "---\ntags: [Zeta, alpha]\n---\n#alpha #beta #Zeta\n";
    let note = parse_note("stem", content);
    assert_eq!(note.tags, vec!["alpha", "beta", "Zeta"]);
}

#[test]
fn tags_ignore_code_and_trim_punctuation() {
    let content = "(see #rust-lang, #café. and `#hidden`) #tag/\n";
    let note = parse_note("stem", content);
    assert_eq!(note.tags, vec!["café", "rust-lang", "tag"]);
}

#[test]
fn tags_support_unicode_and_combining_marks() {
    let content = "#cafe\u{301} #日本語 #naïve\n";
    let note = parse_note("stem", content);
    assert_eq!(note.tags, vec!["cafe\u{301}", "naïve", "日本語"]);
}

#[test]
fn headings_include_setext_and_strip_closing_hashes() {
    let content = "Setext One\n==========\n\n## ATX ##\n";
    let note = parse_note("stem", content);
    assert_eq!(
        note.headings,
        vec![
            Heading {
                level: 1,
                text: "Setext One".to_owned()
            },
            Heading {
                level: 2,
                text: "ATX".to_owned()
            }
        ]
    );
    assert_eq!(note.title, "Setext One");
}

#[test]
fn crlf_and_bom_are_normalized() {
    let content = "\u{feff}---\r\ntitle: Windows\r\n---\r\n# Body\r\nline\r\n";
    let note = parse_note("stem", content);
    assert_eq!(note.title, "Windows");
    assert_eq!(note.body, "# Body\nline\n");
}

#[test]
fn empty_file_uses_the_stem() {
    let note = parse_note("empty", "");
    assert_eq!(note.title, "empty");
    assert!(note.body.is_empty());
    assert_eq!(note.frontmatter, Value::Object(Map::new()));
    assert!(note.links.is_empty());
    assert!(note.tags.is_empty());
    assert!(note.headings.is_empty());
}

#[test]
fn malformed_frontmatter_is_treated_as_body() {
    let content = "---\ntitle: [unterminated\n---\n# Still a heading\n";
    let note = parse_note("stem", content);
    assert_eq!(note.title, "Still a heading");
    assert_eq!(note.body, content);
    assert_eq!(note.frontmatter, Value::Object(Map::new()));
}

#[test]
fn unterminated_frontmatter_is_treated_as_body() {
    let content = "---\ntitle: No close\n# Heading\n";
    let note = parse_note("stem", content);
    assert_eq!(note.title, "Heading");
    assert_eq!(note.body, content);
}

#[test]
fn unknown_frontmatter_round_trips_deterministically() {
    let content = "---\nzeta: 26\nalpha:\n  second: b\n  first: a\n---\nBody\n";
    let note = parse_note("stem", content);
    let serialized = serialize_note(&note);

    insta::assert_snapshot!(serialized, @r#"
---
alpha:
  first: a
  second: b
title: stem
zeta: 26
---
Body
"#);
    assert_eq!(serialize_note(&parse_note("stem", &serialized)), serialized);
}

#[test]
fn serialize_note_is_idempotent() {
    let source = "---\ntags: [b, a]\naliases: [x, x, y]\n---\n# Title\n\n[[Link|alias]] #c #a\n";
    let first = parse_note("stem", source);
    let serialized = serialize_note(&first);
    let second = parse_note("stem", &serialized);

    assert_eq!(serialize_note(&second), serialized);
    assert_eq!(first.title, second.title);
    assert_eq!(first.body, second.body);
    assert_eq!(first.tags, second.tags);
    assert_eq!(first.aliases, second.aliases);
    assert_eq!(first.links, second.links);
    assert_eq!(first.headings, second.headings);
}

#[test]
fn serialize_preserves_empty_string_fields() {
    let note = ParsedNote {
        title: String::new(),
        body: "body".to_owned(),
        frontmatter: serde_json::json!({ "tags": [] }),
        links: Vec::new(),
        tags: Vec::new(),
        aliases: Vec::new(),
        headings: Vec::new(),
    };

    assert_eq!(serialize_note(&note), "---\ntags: []\n---\nbody");
}

#[test]
fn title_falls_back_when_frontmatter_title_is_not_a_string() {
    let note = parse_note("stem", "---\ntitle: 42\n---\n# Heading\n");
    assert_eq!(note.title, "Heading");
}

#[test]
fn empty_wiki_targets_are_ignored() {
    let note = parse_note("stem", "[[|label]] [[]] [[ok]]\n");
    assert_eq!(note.links, vec![link("ok", None, LinkKind::Wiki)]);
}

#[test]
fn escaped_markers_are_not_links_or_tags() {
    let note = parse_note("stem", "\\[[Not a link]] \\#not-a-tag #real\n");
    assert!(note.links.is_empty());
    assert_eq!(note.tags, vec!["real"]);
}

proptest! {
    #[test]
    fn serialization_is_idempotent_for_arbitrary_notes(
        stem in "[A-Za-z0-9 _.-]{0,40}",
        content in proptest::collection::vec(any::<char>(), 0..600)
            .prop_map(|chars| chars.into_iter().collect::<String>())
    ) {
        let first = parse_note(&stem, &content);
        let serialized = serialize_note(&first);
        let second = parse_note(&stem, &serialized);
        prop_assert_eq!(serialize_note(&second), serialized);
    }

    #[test]
    fn parsing_never_panics_on_arbitrary_text(
        content in proptest::collection::vec(any::<char>(), 0..1000)
            .prop_map(|chars| chars.into_iter().collect::<String>())
    ) {
        let note = parse_note("stem", &content);
        prop_assert!(note.title.len() <= content.chars().count().max(4) + 1 || !content.is_empty() || note.title == "stem");
        for link in note.links {
            prop_assert!(!link.target.is_empty());
        }
        for tag in note.tags {
            prop_assert!(!tag.is_empty());
        }
    }
}
