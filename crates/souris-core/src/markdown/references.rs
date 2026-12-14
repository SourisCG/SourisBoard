use super::parser::BOM;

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

pub(super) fn opening_reference_fence(line: &str) -> Option<(char, usize, &str)> {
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

pub(super) fn is_closing_reference_fence(line: &str, marker: char, min_length: usize) -> bool {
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
