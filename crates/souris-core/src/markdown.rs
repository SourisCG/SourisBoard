//! Markdown note parsing.
//!
//! SourisBoard notes are ordinary Markdown files with optional YAML
//! frontmatter. This module intentionally implements a small, dependency-light
//! scanner instead of a full CommonMark renderer: it only extracts the data the
//! rest of the application needs (titles, links, tags, aliases, and headings)
//! while ignoring fenced and inline code.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

const BOM: char = '\u{feff}';
const FRONTMATTER_DELIMITER: &str = "---";

/// The syntax a note link was written with.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LinkKind {
    /// `[[note]]` wiki link.
    Wiki,
    /// `[label](note.md)` Markdown link to another note.
    Markdown,
    /// Markdown link to a non-note asset such as an image.
    Asset,
}

impl LinkKind {
    /// Stable lowercase representation used by the SQLite index.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Wiki => "wiki",
            Self::Markdown => "markdown",
            Self::Asset => "asset",
        }
    }
}

impl std::str::FromStr for LinkKind {
    type Err = ();

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "wiki" => Ok(Self::Wiki),
            "markdown" => Ok(Self::Markdown),
            "asset" => Ok(Self::Asset),
            _ => Err(()),
        }
    }
}

/// A link discovered in a note body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteLink {
    /// The raw link target, without wiki brackets or Markdown parentheses.
    pub target: String,
    /// Wiki alias or Markdown link text, when present.
    pub label: Option<String>,
    /// Syntax used to write the link.
    pub kind: LinkKind,
}

/// An ATX or setext heading.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Heading {
    /// Heading level from 1 (H1) to 6 (H6).
    pub level: u8,
    /// Heading text without the leading markers.
    pub text: String,
}

/// One heading in the outline of a note.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteOutlineItem {
    /// Heading level from 1 (H1) to 6 (H6).
    pub level: u8,
    /// Heading text without the leading markers.
    pub text: String,
}

/// The result of a single-pass analysis of a Markdown note.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteAnalysis {
    /// Headings found outside fenced code blocks, in document order.
    pub outline: Vec<NoteOutlineItem>,
    /// Number of words outside fenced code blocks and HTML tags.
    pub word_count: usize,
    /// Normalized, unique Excalidraw references in document order.
    pub drawing_references: Vec<String>,
}

/// Everything SourisBoard needs to know about one Markdown note.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedNote {
    /// Resolved title: frontmatter `title`, first H1, then the file stem.
    pub title: String,
    /// Markdown body without frontmatter, normalized to LF line endings.
    pub body: String,
    /// Parsed YAML frontmatter. Always a JSON object.
    pub frontmatter: Value,
    /// Links in document order.
    pub links: Vec<NoteLink>,
    /// Frontmatter and body tags, deduplicated and sorted.
    pub tags: Vec<String>,
    /// Frontmatter aliases.
    pub aliases: Vec<String>,
    /// Headings in document order.
    pub headings: Vec<Heading>,
}

/// Resolves a note's display title from YAML frontmatter `title` or the file stem.
///
/// Body `# H1` headings intentionally do not override the file name so writing
/// headings inside a note never hijacks its title in the explorer.
pub fn display_title_from_note(stem: &str, content: &str) -> String {
    let content = content.strip_prefix(BOM).unwrap_or(content);
    let normalized = normalize_newlines(content);
    let (frontmatter, _) = split_frontmatter(&normalized);

    frontmatter
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|title| !title.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| stem.trim().to_owned())
}

/// Parses a note from its file stem and UTF-8 content.
///
/// A byte-order mark and CRLF/CR line endings are normalized. Malformed or
/// unterminated frontmatter is treated as regular body text so that no user
/// content is ever silently discarded.
pub fn parse_note(stem: &str, content: &str) -> ParsedNote {
    let content = content.strip_prefix(BOM).unwrap_or(content);
    let normalized = normalize_newlines(content);
    let (frontmatter, body) = split_frontmatter(&normalized);
    let (links, body_tags, headings) = scan_body(&body);

    let mut tags = tags_from_frontmatter(frontmatter.get("tags"));
    tags.extend(body_tags);
    normalize_tags(&mut tags);

    let aliases = dedupe(string_list(frontmatter.get("aliases")));

    let title = frontmatter
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|title| !title.is_empty())
        .map(str::to_owned)
        .or_else(|| {
            headings
                .iter()
                .find(|heading| heading.level == 1 && !heading.text.trim().is_empty())
                .map(|heading| heading.text.trim().to_owned())
        })
        .unwrap_or_else(|| stem.trim().to_owned());

    ParsedNote {
        title,
        body,
        frontmatter,
        links,
        tags,
        aliases,
        headings,
    }
}

/// Serializes a note back to Markdown with deterministic frontmatter.
///
/// The output is stable: feeding it through [`parse_note`] and serializing
/// again produces the same bytes. Frontmatter keys are emitted in sorted order
/// because `serde_json::Map` is backed by a sorted map by default.
pub fn serialize_note(note: &ParsedNote) -> String {
    // Use an explicit BTreeMap so key order stays deterministic even if a
    // dependency enables serde_json's `preserve_order` feature elsewhere in
    // the workspace.
    let mut frontmatter: std::collections::BTreeMap<String, Value> = match &note.frontmatter {
        Value::Object(map) => map
            .iter()
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect(),
        _ => std::collections::BTreeMap::new(),
    };

    if !note.title.is_empty() {
        frontmatter.insert("title".to_owned(), Value::String(note.title.clone()));
    }

    let mut tags = note.tags.clone();
    normalize_tags(&mut tags);
    if !tags.is_empty() {
        frontmatter.insert(
            "tags".to_owned(),
            Value::Array(tags.into_iter().map(Value::String).collect()),
        );
    }

    let aliases = dedupe(note.aliases.clone());
    if !aliases.is_empty() {
        frontmatter.insert(
            "aliases".to_owned(),
            Value::Array(aliases.into_iter().map(Value::String).collect()),
        );
    }

    let mut output = String::new();
    if !frontmatter.is_empty() {
        output.push_str(FRONTMATTER_DELIMITER);
        output.push('\n');
        let value = Value::Object(frontmatter.into_iter().collect());
        let yaml = serde_yaml_ng::to_string(&value).unwrap_or_else(|_| String::new());
        let yaml = yaml
            .strip_prefix("---\n")
            .or_else(|| yaml.strip_prefix("---\r\n"))
            .unwrap_or(&yaml);
        output.push_str(yaml);
        if !output.ends_with('\n') {
            output.push('\n');
        }
        output.push_str(FRONTMATTER_DELIMITER);
        output.push('\n');
    }
    output.push_str(&note.body);
    output
}

fn normalize_newlines(input: &str) -> String {
    if !input.contains('\r') {
        return input.to_owned();
    }
    let mut output = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\r' {
            if chars.peek() == Some(&'\n') {
                chars.next();
            }
            output.push('\n');
        } else {
            output.push(ch);
        }
    }
    output
}

fn empty_frontmatter() -> Value {
    Value::Object(Map::new())
}

fn split_frontmatter(content: &str) -> (Value, String) {
    let first_line_end = match content.find('\n') {
        Some(index) => index,
        None => content.len(),
    };
    let first_line = &content[..first_line_end];
    if !is_delimiter_line(first_line) || first_line_end == content.len() {
        return (empty_frontmatter(), content.to_owned());
    }

    let yaml_start = first_line_end + 1;
    let mut line_start = yaml_start;
    while line_start <= content.len() {
        let line_end = content[line_start..]
            .find('\n')
            .map(|offset| line_start + offset)
            .unwrap_or(content.len());
        let line = &content[line_start..line_end];
        if is_delimiter_line(line) {
            let yaml = &content[yaml_start..line_start];
            let body_start = if line_end < content.len() {
                line_end + 1
            } else {
                line_end
            };
            return match parse_frontmatter_yaml(yaml) {
                Some(frontmatter) => (frontmatter, content[body_start..].to_owned()),
                // A malformed block is not frontmatter; keep the original
                // document, delimiters included, as the note body.
                None => (empty_frontmatter(), content.to_owned()),
            };
        }
        if line_end == content.len() {
            break;
        }
        line_start = line_end + 1;
    }

    (empty_frontmatter(), content.to_owned())
}

fn is_delimiter_line(line: &str) -> bool {
    line.trim_end_matches([' ', '\t']) == FRONTMATTER_DELIMITER
}

fn parse_frontmatter_yaml(yaml: &str) -> Option<Value> {
    if yaml.trim().is_empty() {
        return Some(empty_frontmatter());
    }
    match serde_yaml_ng::from_str::<Value>(yaml) {
        Ok(Value::Object(map)) => Some(Value::Object(map)),
        Ok(Value::Null) => Some(empty_frontmatter()),
        _ => None,
    }
}

fn string_list(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(Value::as_str)
            .map(str::trim)
            .filter(|item| !item.is_empty())
            .map(str::to_owned)
            .collect(),
        Some(Value::String(item)) => {
            let item = item.trim();
            if item.is_empty() {
                Vec::new()
            } else {
                vec![item.to_owned()]
            }
        }
        _ => Vec::new(),
    }
}

fn tags_from_frontmatter(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::String(raw)) => raw
            .split([',', ' '])
            .map(str::trim)
            .filter(|tag| !tag.is_empty())
            .map(|tag| tag.trim_start_matches('#'))
            .filter(|tag| !tag.is_empty())
            .map(str::to_owned)
            .collect(),
        _ => string_list(value)
            .into_iter()
            .flat_map(|tag| {
                tag.split(',')
                    .map(str::trim)
                    .filter(|part| !part.is_empty())
                    .map(str::to_owned)
                    .collect::<Vec<_>>()
            })
            .map(|tag| tag.trim_start_matches('#').to_owned())
            .filter(|tag| !tag.is_empty())
            .collect(),
    }
}

fn normalize_tags(tags: &mut Vec<String>) {
    tags.retain(|tag| !tag.trim().is_empty());
    tags.sort_by(|left, right| {
        left.to_lowercase()
            .cmp(&right.to_lowercase())
            .then_with(|| left.cmp(right))
    });
    tags.dedup();
}

fn dedupe(items: Vec<String>) -> Vec<String> {
    let mut result = Vec::with_capacity(items.len());
    for item in items {
        if !result.contains(&item) {
            result.push(item);
        }
    }
    result
}

#[derive(Debug, Clone, Copy)]
struct Fence {
    marker: char,
    length: usize,
}

fn opening_fence(line: &str) -> Option<Fence> {
    let (indent, trimmed) = split_indent(line);
    if indent > 3 {
        return None;
    }
    let marker = trimmed.chars().next()?;
    if marker != '`' && marker != '~' {
        return None;
    }
    let length = trimmed.chars().take_while(|&ch| ch == marker).count();
    if length < 3 {
        return None;
    }
    if marker == '`' && trimmed[length..].contains('`') {
        return None;
    }
    Some(Fence { marker, length })
}

fn closing_fence(line: &str, fence: Fence) -> bool {
    let (indent, trimmed) = split_indent(line);
    if indent > 3 {
        return false;
    }
    let length = trimmed.chars().take_while(|&ch| ch == fence.marker).count();
    if length < fence.length {
        return false;
    }
    trimmed[length..].trim().is_empty()
}

fn split_indent(line: &str) -> (usize, &str) {
    let indent = line.chars().take_while(|&ch| ch == ' ').count();
    (indent, &line[indent..])
}

fn parse_atx_heading(line: &str) -> Option<Heading> {
    let (indent, trimmed) = split_indent(line);
    if indent > 3 {
        return None;
    }
    let level = trimmed.chars().take_while(|&ch| ch == '#').count();
    if level == 0 || level > 6 {
        return None;
    }
    let rest = &trimmed[level..];
    if !rest.is_empty() && !rest.starts_with([' ', '\t']) {
        return None;
    }
    let mut text = rest.trim();
    let without_closing = text.trim_end_matches('#');
    if without_closing.len() != text.len()
        && (without_closing.is_empty()
            || without_closing.ends_with(' ')
            || without_closing.ends_with('\t'))
    {
        text = without_closing.trim_end();
    }
    Some(Heading {
        level: level as u8,
        text: cleanup_heading_text(text),
    })
}

fn setext_level(line: &str) -> Option<u8> {
    let (indent, trimmed) = split_indent(line);
    if indent > 3 {
        return None;
    }
    let trimmed = trimmed.trim_end();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.chars().all(|ch| ch == '=') {
        Some(1)
    } else if trimmed.chars().all(|ch| ch == '-') {
        Some(2)
    } else {
        None
    }
}

fn cleanup_heading_text(text: &str) -> String {
    text.trim().to_owned()
}

fn scan_body(body: &str) -> (Vec<NoteLink>, Vec<String>, Vec<Heading>) {
    let chars: Vec<char> = body.chars().collect();
    let mut masked = vec![false; chars.len()];
    let mut headings = Vec::new();
    let mut in_fence: Option<Fence> = None;
    let mut previous_text: Option<String> = None;
    let mut line_start = 0usize;

    loop {
        let mut line_end = line_start;
        while line_end < chars.len() && chars[line_end] != '\n' {
            line_end += 1;
        }
        let line: String = chars[line_start..line_end].iter().collect();

        if let Some(fence) = in_fence {
            mark(&mut masked, line_start, line_end);
            if closing_fence(&line, fence) {
                in_fence = None;
            }
            previous_text = None;
        } else if let Some(fence) = opening_fence(&line) {
            mark(&mut masked, line_start, line_end);
            in_fence = Some(fence);
            previous_text = None;
        } else if let Some(heading) = parse_atx_heading(&line) {
            headings.push(heading);
            previous_text = None;
        } else if let Some(level) = setext_level(&line) {
            if let Some(text) = previous_text.take() {
                headings.push(Heading {
                    level,
                    text: cleanup_heading_text(&text),
                });
            }
        } else if line.trim().is_empty() {
            previous_text = None;
        } else {
            previous_text = Some(line);
        }

        if line_end == chars.len() {
            break;
        }
        line_start = line_end + 1;
    }

    mask_inline_code(&chars, &mut masked);
    let (links, tags) = scan_inline_tokens(&chars, &masked);
    (links, tags, headings)
}

fn mark(masked: &mut [bool], start: usize, end: usize) {
    let end = end.min(masked.len());
    for value in &mut masked[start..end] {
        *value = true;
    }
}

fn mask_inline_code(chars: &[char], masked: &mut [bool]) {
    let mut index = 0usize;
    while index < chars.len() {
        if masked[index] || chars[index] != '`' {
            index += 1;
            continue;
        }

        let start = index;
        let run = count_run(chars, masked, index, '`');
        let mut cursor = index + run;
        let mut closing = None;
        while cursor < chars.len() {
            if masked[cursor] {
                cursor += 1;
                continue;
            }
            if chars[cursor] == '`' {
                let candidate = count_run(chars, masked, cursor, '`');
                if candidate == run {
                    closing = Some(cursor);
                    break;
                }
                cursor += candidate;
            } else {
                cursor += 1;
            }
        }

        if let Some(closing) = closing {
            mark(masked, start, closing + run);
            index = closing + run;
        } else {
            index = start + run;
        }
    }
}

fn count_run(chars: &[char], masked: &[bool], start: usize, needle: char) -> usize {
    let mut length = 0usize;
    while start + length < chars.len() && !masked[start + length] && chars[start + length] == needle
    {
        length += 1;
    }
    length
}

fn scan_inline_tokens(chars: &[char], masked: &[bool]) -> (Vec<NoteLink>, Vec<String>) {
    let mut links = Vec::new();
    let mut tags = Vec::new();
    let mut index = 0usize;

    while index < chars.len() {
        if masked[index] {
            index += 1;
            continue;
        }
        if is_escaped(chars, masked, index) {
            index += 1;
            continue;
        }

        match chars[index] {
            '[' => {
                if let Some((target, label, next)) = wiki_link_at(chars, masked, index) {
                    if !target.is_empty() {
                        links.push(NoteLink {
                            target,
                            label,
                            kind: LinkKind::Wiki,
                        });
                    }
                    index = next;
                    continue;
                }
                if let Some((link, next)) = markdown_link_at(chars, masked, index) {
                    links.push(link);
                    index = next;
                    continue;
                }
            }
            '!' => {
                if let Some((link, next)) = markdown_link_at(chars, masked, index) {
                    links.push(link);
                    index = next;
                    continue;
                }
            }
            '#' => {
                if let Some((tag, next)) = tag_at(chars, masked, index) {
                    tags.push(tag);
                    index = next;
                    continue;
                }
            }
            _ => {}
        }

        index += 1;
    }

    (links, tags)
}

fn is_escaped(chars: &[char], masked: &[bool], index: usize) -> bool {
    let mut cursor = index;
    let mut backslashes = 0usize;
    while cursor > 0 {
        cursor -= 1;
        if masked[cursor] || chars[cursor] != '\\' {
            break;
        }
        backslashes += 1;
    }
    backslashes % 2 == 1
}

fn wiki_link_at(
    chars: &[char],
    masked: &[bool],
    index: usize,
) -> Option<(String, Option<String>, usize)> {
    if index + 1 >= chars.len()
        || masked[index]
        || masked[index + 1]
        || chars[index] != '['
        || chars[index + 1] != '['
    {
        return None;
    }

    let mut depth = 0usize;
    let mut cursor = index + 2;
    while cursor < chars.len() {
        if masked[cursor] {
            cursor += 1;
            continue;
        }
        match chars[cursor] {
            '[' => {
                depth += 1;
                cursor += 1;
            }
            ']' => {
                if depth == 0 {
                    if cursor + 1 < chars.len() && !masked[cursor + 1] && chars[cursor + 1] == ']' {
                        let inner: String = chars[index + 2..cursor].iter().collect();
                        let (target, label) = split_wiki_inner(&inner);
                        return Some((target, label, cursor + 2));
                    }
                    cursor += 1;
                } else {
                    depth -= 1;
                    cursor += 1;
                }
            }
            _ => cursor += 1,
        }
    }
    None
}

fn split_wiki_inner(inner: &str) -> (String, Option<String>) {
    let mut depth = 0usize;
    let mut split = None;
    for (index, ch) in inner.char_indices() {
        match ch {
            '[' => depth += 1,
            ']' => depth = depth.saturating_sub(1),
            '|' if depth == 0 => {
                split = Some(index);
                break;
            }
            _ => {}
        }
    }

    let (target, label) = match split {
        Some(index) => (&inner[..index], Some(&inner[index + 1..])),
        None => (inner, None),
    };
    let label = label
        .map(str::trim)
        .filter(|label| !label.is_empty())
        .map(str::to_owned);
    (target.trim().to_owned(), label)
}

fn markdown_link_at(chars: &[char], masked: &[bool], index: usize) -> Option<(NoteLink, usize)> {
    let image = chars.get(index) == Some(&'!');
    let open = if image { index + 1 } else { index };
    if open >= chars.len() || masked[open] || chars[open] != '[' {
        return None;
    }
    if open + 1 < chars.len() && chars[open + 1] == '[' {
        // This is a wiki link; handled by the wiki parser.
        return None;
    }

    let close = matching_bracket(chars, masked, open)?;
    if close + 1 >= chars.len() || masked[close + 1] || chars[close + 1] != '(' {
        return None;
    }
    let end = matching_paren(chars, masked, close + 1)?;
    let raw_destination: String = chars[close + 2..end].iter().collect();
    let target = link_destination(&raw_destination)?;
    let raw_label: String = chars[open + 1..close].iter().collect();
    let label = raw_label.trim();
    let label = if label.is_empty() {
        None
    } else {
        Some(label.to_owned())
    };

    let lower = target.to_lowercase();
    let kind = if lower.ends_with(".md") || lower.ends_with(".markdown") {
        LinkKind::Markdown
    } else {
        LinkKind::Asset
    };

    Some((
        NoteLink {
            target,
            label,
            kind,
        },
        end + 1,
    ))
}

fn matching_bracket(chars: &[char], masked: &[bool], open: usize) -> Option<usize> {
    let mut depth = 0usize;
    let mut cursor = open + 1;
    while cursor < chars.len() {
        if masked[cursor] {
            cursor += 1;
            continue;
        }
        match chars[cursor] {
            '[' => depth += 1,
            ']' => {
                if depth == 0 {
                    return Some(cursor);
                }
                depth -= 1;
            }
            _ => {}
        }
        cursor += 1;
    }
    None
}

fn matching_paren(chars: &[char], masked: &[bool], open: usize) -> Option<usize> {
    let mut depth = 1usize;
    let mut angle = false;
    let mut cursor = open + 1;
    while cursor < chars.len() {
        if masked[cursor] {
            cursor += 1;
            continue;
        }
        match chars[cursor] {
            '<' if !angle => angle = true,
            '>' if angle => angle = false,
            '(' if !angle => depth += 1,
            ')' if !angle => {
                depth -= 1;
                if depth == 0 {
                    return Some(cursor);
                }
            }
            _ => {}
        }
        cursor += 1;
    }
    None
}

fn link_destination(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let destination = if let Some(rest) = trimmed.strip_prefix('<') {
        let end = rest.find('>')?;
        &rest[..end]
    } else {
        let end = trimmed
            .char_indices()
            .find(|(_, ch)| ch.is_whitespace())
            .map(|(index, _)| index)
            .unwrap_or(trimmed.len());
        &trimmed[..end]
    };
    let destination = destination.trim();
    if destination.is_empty() {
        None
    } else {
        Some(destination.to_owned())
    }
}

fn tag_at(chars: &[char], masked: &[bool], index: usize) -> Option<(String, usize)> {
    if masked[index] || chars[index] != '#' {
        return None;
    }
    if index > 0 && !masked[index - 1] {
        let previous = chars[index - 1];
        if previous.is_alphanumeric()
            || previous == '_'
            || previous == '#'
            || previous == '/'
            || previous == '\\'
        {
            return None;
        }
    }

    let mut cursor = index + 1;
    let mut tag = String::new();
    while cursor < chars.len() && !masked[cursor] && is_tag_char(chars[cursor]) {
        tag.push(chars[cursor]);
        cursor += 1;
    }
    while tag.starts_with(['-', '_', '/']) {
        tag.remove(0);
    }
    while tag.ends_with(['-', '_', '/']) {
        tag.pop();
    }
    if tag.is_empty() || !tag.chars().any(char::is_alphanumeric) {
        return None;
    }
    Some((tag, cursor))
}

fn is_tag_char(ch: char) -> bool {
    ch.is_alphanumeric()
        || ch == '_'
        || ch == '-'
        || ch == '/'
        || unicode_normalization::char::is_combining_mark(ch)
}

/// Normalizes an Excalidraw drawing reference path.
///
/// The returned path is always safe to resolve below a vault root: it never
/// contains backslashes, is never absolute or drive-qualified, and never
/// contains empty or `..` segments. Invalid input returns `None`.
pub fn normalize_drawing_reference_path(value: &str) -> Option<String> {
    let mut path = value.strip_prefix(BOM).unwrap_or(value).trim();

    if path.is_empty() {
        return None;
    }

    if let Some(rest) = strip_file_prefix(path) {
        path = rest.trim();
    }

    if let (Some(first), Some(last)) = (path.chars().next(), path.chars().last()) {
        if first == last && matches!(first, '"' | '\'' | '`') {
            path = if path.len() > first.len_utf8() {
                path[first.len_utf8()..path.len() - last.len_utf8()].trim()
            } else {
                ""
            };
        }
    }

    let path = path.replace('\\', "/");
    let path = path.trim_start_matches("./").trim_start_matches('/');

    if path.is_empty() || is_windows_drive_path(path) {
        return None;
    }

    if path
        .split('/')
        .any(|segment| segment.is_empty() || segment == "..")
    {
        return None;
    }

    Some(path.to_owned())
}

fn strip_file_prefix(value: &str) -> Option<&str> {
    let prefix = value.get(..5)?;
    if !prefix.eq_ignore_ascii_case("file:") {
        return None;
    }
    Some(&value[5..])
}

fn is_windows_drive_path(path: &str) -> bool {
    let bytes = path.as_bytes();
    bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
}

/// Extracts the first, normalized Excalidraw reference from every
/// `excalidraw` fenced code block, in document order and without duplicates.
pub fn parse_drawing_references(markdown: &str) -> Vec<String> {
    let lines: Vec<&str> = markdown.split('\n').collect();
    let mut references = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut index = 0usize;

    while index < lines.len() {
        let line = lines[index].trim_end_matches('\r');
        let Some((marker, marker_len, info)) = opening_reference_fence(line) else {
            index += 1;
            continue;
        };

        let language = info
            .split_whitespace()
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();
        if language != "excalidraw" {
            index += 1;
            while index < lines.len() {
                let candidate = lines[index].trim_end_matches('\r');
                index += 1;
                if is_closing_reference_fence(candidate, marker, marker_len) {
                    break;
                }
            }
            continue;
        }

        let mut first_content: Option<&str> = None;
        let mut closed = false;
        index += 1;
        while index < lines.len() {
            let candidate = lines[index].trim_end_matches('\r');
            if is_closing_reference_fence(candidate, marker, marker_len) {
                closed = true;
                index += 1;
                break;
            }
            if first_content.is_none() && !candidate.trim().is_empty() {
                first_content = Some(candidate);
            }
            index += 1;
        }

        if let Some(value) = first_content {
            if let Some(path) = normalize_drawing_reference_path(value) {
                if seen.insert(path.clone()) {
                    references.push(path);
                }
            }
        }

        if !closed {
            break;
        }
    }

    references
}

/// Analyzes a Markdown note in one pass.
///
/// Fenced code blocks are skipped for headings and word counting. Words inside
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

fn opening_reference_fence(line: &str) -> Option<(char, usize, &str)> {
    let indent = line.chars().take_while(|&ch| ch == ' ').count();
    if indent > 3 {
        return None;
    }
    let trimmed = &line[indent..];
    let marker = trimmed.chars().next()?;
    if marker != '`' && marker != '~' {
        return None;
    }
    let length = trimmed.chars().take_while(|&ch| ch == marker).count();
    if length < 3 {
        return None;
    }
    Some((marker, length, &trimmed[length..]))
}

fn is_closing_reference_fence(line: &str, marker: char, min_length: usize) -> bool {
    let indent = line.chars().take_while(|&ch| ch == ' ').count();
    if indent > 3 {
        return false;
    }
    let trimmed = &line[indent..];
    let length = trimmed.chars().take_while(|&ch| ch == marker).count();
    length >= min_length && trimmed[length..].trim().is_empty()
}

fn format_drawing_reference(path: &str) -> String {
    let normalized =
        normalize_drawing_reference_path(path).unwrap_or_else(|| path.trim().to_owned());
    format!("```excalidraw\n{normalized}\n```")
}

/// Appends an `excalidraw` fenced reference to `markdown`.
///
/// Existing trailing whitespace is normalized so the block is always separated
/// from the body by exactly one blank line.
pub fn append_drawing_reference(markdown: &str, path: &str) -> String {
    let block = format_drawing_reference(path);
    let trimmed = markdown.trim_end();
    if trimmed.is_empty() {
        format!("{block}\n")
    } else {
        format!("{trimmed}\n\n{block}\n")
    }
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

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
        let source =
            "---\ntags: [b, a]\naliases: [x, x, y]\n---\n# Title\n\n[[Link|alias]] #c #a\n";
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
}
