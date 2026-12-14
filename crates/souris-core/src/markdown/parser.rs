use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

pub(super) const BOM: char = '\u{feff}';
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

pub(super) fn split_frontmatter(content: &str) -> (Value, String) {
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
pub(super) struct Fence {
    marker: char,
    length: usize,
}

pub(super) fn opening_fence(line: &str) -> Option<Fence> {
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

pub(super) fn closing_fence(line: &str, fence: Fence) -> bool {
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

pub(super) fn parse_atx_heading(line: &str) -> Option<Heading> {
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

pub(super) fn setext_level(line: &str) -> Option<u8> {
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

pub(super) fn cleanup_heading_text(text: &str) -> String {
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
