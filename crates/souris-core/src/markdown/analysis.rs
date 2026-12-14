use super::parser::{
    cleanup_heading_text, parse_atx_heading, setext_level, NoteAnalysis, NoteOutlineItem,
};
use super::references::{
    is_closing_reference_fence, normalize_drawing_reference_path, opening_reference_fence,
};
/// HTML tags and Markdown punctuation are ignored. Excalidraw fenced blocks
/// contribute their first normalized reference path, deduplicated in document
/// order.
pub fn analyze_note(markdown: &str) -> NoteAnalysis {
    let lines: Vec<&str> = markdown.split('\n').collect();
    let mut outline = Vec::new();
    let mut word_count = 0usize;
    let mut drawing_references = Vec::new();
    let mut seen_references = std::collections::HashSet::new();
    let mut previous_text: Option<String> = None;
    let mut index = 0usize;

    while index < lines.len() {
        let line = lines[index].trim_end_matches('\r');

        if let Some((marker, marker_len, info)) = opening_reference_fence(line) {
            let language = info
                .split_whitespace()
                .next()
                .unwrap_or("")
                .to_ascii_lowercase();
            let wants_reference = language == "excalidraw";
            let mut first_content: Option<&str> = None;

            index += 1;
            while index < lines.len() {
                let candidate = lines[index].trim_end_matches('\r');
                if is_closing_reference_fence(candidate, marker, marker_len) {
                    index += 1;
                    break;
                }
                if wants_reference && first_content.is_none() && !candidate.trim().is_empty() {
                    first_content = Some(candidate);
                }
                index += 1;
            }

            if let Some(value) = first_content {
                if let Some(path) = normalize_drawing_reference_path(value) {
                    if seen_references.insert(path.clone()) {
                        drawing_references.push(path);
                    }
                }
            }
            previous_text = None;
            continue;
        }

        if let Some(heading) = parse_atx_heading(line) {
            word_count += count_words(line);
            outline.push(NoteOutlineItem {
                level: heading.level,
                text: heading.text,
            });
            previous_text = None;
        } else if let Some(level) = setext_level(line) {
            if let Some(text) = previous_text.take() {
                outline.push(NoteOutlineItem {
                    level,
                    text: cleanup_heading_text(&text),
                });
            }
        } else if line.trim().is_empty() {
            previous_text = None;
        } else {
            word_count += count_words(line);
            previous_text = Some(line.to_owned());
        }

        index += 1;
    }

    NoteAnalysis {
        outline,
        word_count,
        drawing_references,
    }
}

fn count_words(line: &str) -> usize {
    let without_tags = strip_html_tags(line);
    let cleaned: String = without_tags
        .chars()
        .map(|ch| if is_markdown_punctuation(ch) { ' ' } else { ch })
        .collect();
    cleaned
        .split_whitespace()
        .filter(|token| token.chars().any(char::is_alphanumeric))
        .count()
}

fn strip_html_tags(line: &str) -> String {
    let mut output = String::with_capacity(line.len());
    let mut in_tag = false;
    for ch in line.chars() {
        match ch {
            '<' => {
                in_tag = true;
                output.push(' ');
            }
            '>' if in_tag => {
                in_tag = false;
                output.push(' ');
            }
            _ if in_tag => {}
            _ => output.push(ch),
        }
    }
    output
}

fn is_markdown_punctuation(ch: char) -> bool {
    matches!(
        ch,
        '#' | '*'
            | '_'
            | '`'
            | '~'
            | '['
            | ']'
            | '('
            | ')'
            | '{'
            | '}'
            | '<'
            | '>'
            | '!'
            | '|'
            | '\\'
            | '/'
            | '='
            | '+'
            | '-'
            | ':'
            | ';'
            | '"'
            | '\''
            | ','
            | '.'
            | '?'
            | '@'
            | '&'
            | '^'
            | '%'
            | '$'
    )
}
