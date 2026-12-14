use std::fs;
use std::io;
use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension};

use crate::markdown::ParsedNote;

use super::types::{IndexError, INDEX_SCHEMA_VERSION, SNIPPET_MARK_CLOSE, SNIPPET_MARK_OPEN};

pub(super) fn ensure_private_index_dir(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;

        let mut builder = fs::DirBuilder::new();
        builder.recursive(true).mode(0o700).create(path)
    }
    #[cfg(not(unix))]
    {
        fs::create_dir_all(path)
    }
}

pub(super) fn prepare_index_file(path: &Path) -> io::Result<()> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.file_type().is_symlink() => Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "index path is a symlink",
        )),
        Ok(_) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;

                fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .mode(0o600)
                    .open(path)?;
            }
            Ok(())
        }
        Err(error) => Err(error),
    }
}

pub(super) fn restrict_index_file(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;

        fs::set_permissions(path, fs::Permissions::from_mode(0o600))
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        Ok(())
    }
}

pub(super) fn initialize_schema(connection: &Connection) -> Result<(), IndexError> {
    let version: Option<i64> = connection
        .query_row("SELECT version FROM schema_version LIMIT 1", [], |row| {
            row.get(0)
        })
        .optional()?;

    match version {
        None => {
            connection.execute(
                "INSERT INTO schema_version(version) VALUES (?1)",
                [INDEX_SCHEMA_VERSION],
            )?;
        }
        Some(found) if found == INDEX_SCHEMA_VERSION => {}
        Some(found) if found < INDEX_SCHEMA_VERSION => {
            migrate(connection, found)?;
        }
        Some(found) => {
            return Err(IndexError::UnsupportedSchema {
                found,
                supported: INDEX_SCHEMA_VERSION,
            });
        }
    }
    Ok(())
}

fn migrate(connection: &Connection, from: i64) -> Result<(), IndexError> {
    // Version 0 represents a database created before the version row existed.
    // The base schema above is already idempotent, so only the marker needs to
    // advance. Future versions should add their incremental statements here.
    if from < 1 {
        connection.execute(
            "UPDATE schema_version SET version = ?1",
            [INDEX_SCHEMA_VERSION],
        )?;
    }
    Ok(())
}

pub(super) fn upsert_note_connection(
    connection: &Connection,
    relative_path: &str,
    parsed: &ParsedNote,
    hash: &str,
    mtime: i64,
) -> Result<(), IndexError> {
    let path = normalize_index_path(relative_path);

    connection.execute("DELETE FROM links WHERE src_path = ?1", [&path])?;
    connection.execute("DELETE FROM tags WHERE note_path = ?1", [&path])?;
    connection.execute("DELETE FROM aliases WHERE note_path = ?1", [&path])?;
    connection.execute("DELETE FROM headings WHERE note_path = ?1", [&path])?;

    let existing: Option<i64> = connection
        .query_row("SELECT id FROM notes WHERE path = ?1", [&path], |row| {
            row.get(0)
        })
        .optional()?;

    if existing.is_some() {
        connection.execute(
            "UPDATE notes SET title = ?2, body = ?3, hash = ?4, mtime = ?5 \
             WHERE path = ?1",
            params![path, parsed.title, parsed.body, hash, mtime],
        )?;
    } else {
        connection.execute(
            "INSERT INTO notes(path, title, body, hash, mtime) \
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![path, parsed.title, parsed.body, hash, mtime],
        )?;
    }

    for link in &parsed.links {
        let resolved = resolve_link_connection(connection, &link.target, &path)?;
        connection.execute(
            "INSERT INTO links(src_path, target_raw, target_path, kind) \
             VALUES (?1, ?2, ?3, ?4)",
            params![path, link.target, resolved, link.kind.as_str()],
        )?;
    }

    for tag in &parsed.tags {
        connection.execute(
            "INSERT OR IGNORE INTO tags(note_path, tag) VALUES (?1, ?2)",
            params![path, tag],
        )?;
    }

    for alias in &parsed.aliases {
        connection.execute(
            "INSERT OR IGNORE INTO aliases(note_path, alias) VALUES (?1, ?2)",
            params![path, alias],
        )?;
    }

    for (position, heading) in parsed.headings.iter().enumerate() {
        connection.execute(
            "INSERT INTO headings(note_path, position, level, text) \
             VALUES (?1, ?2, ?3, ?4)",
            params![path, position as i64, heading.level, heading.text],
        )?;
    }

    refresh_resolved_links(connection)?;

    Ok(())
}

/// Re-resolves every link after a note changes.
///
/// Links are commonly written before their target exists. Re-resolving the
/// whole set keeps title and alias resolution correct when notes are added,
/// renamed, or rebuilt in an arbitrary order.
pub(super) fn refresh_resolved_links(connection: &Connection) -> Result<(), IndexError> {
    let mut links = Vec::new();
    {
        let mut statement =
            connection.prepare("SELECT id, src_path, target_raw FROM links ORDER BY id")?;
        let rows = statement.query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?;
        for row in rows {
            links.push(row?);
        }
    }

    for (id, source, target) in links {
        let resolved = resolve_link_connection(connection, &target, &source)?;
        connection.execute(
            "UPDATE links SET target_path = ?1 WHERE id = ?2",
            params![resolved, id],
        )?;
    }
    Ok(())
}

pub(super) fn resolve_link_connection(
    connection: &Connection,
    target: &str,
    from_path: &str,
) -> rusqlite::Result<Option<String>> {
    let Some(cleaned) = clean_link_target(target) else {
        return Ok(None);
    };

    let mut notes = Vec::new();
    {
        let mut statement = connection.prepare("SELECT path, title FROM notes ORDER BY path")?;
        let rows = statement.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for row in rows {
            notes.push(row?);
        }
    }
    if notes.is_empty() {
        return Ok(None);
    }

    let target_lower = cleaned.to_lowercase();
    let target_stem_lower = strip_markdown_extension(&cleaned).to_lowercase();
    let mut candidates = Vec::new();
    let target_path = cleaned
        .trim_start_matches('/')
        .trim_start_matches("./")
        .replace('\\', "/");
    let filename = if target_path.to_lowercase().ends_with(".md") {
        target_path.clone()
    } else {
        format!("{target_path}.md")
    };

    if let Some(joined) = join_relative_path(&parent_directory(from_path), &filename) {
        candidates.push(joined);
    }
    candidates.push(filename);
    candidates.push(target_path);

    let lower_candidates: Vec<String> = candidates
        .iter()
        .map(|candidate| candidate.to_lowercase())
        .collect();
    for (path, _title) in &notes {
        let path_lower = path.to_lowercase();
        if lower_candidates
            .iter()
            .any(|candidate| candidate == &path_lower)
        {
            return Ok(Some(path.clone()));
        }
    }

    for (path, title) in &notes {
        let title_lower = title.to_lowercase();
        if title_lower == target_lower || title_lower == target_stem_lower {
            return Ok(Some(path.clone()));
        }
    }

    {
        let mut statement =
            connection.prepare("SELECT note_path, alias FROM aliases ORDER BY note_path, alias")?;
        let rows = statement.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for row in rows {
            let (path, alias) = row?;
            let alias_lower = alias.to_lowercase();
            if alias_lower == target_lower || alias_lower == target_stem_lower {
                return Ok(Some(path));
            }
        }
    }

    let target_stem = strip_markdown_extension(&cleaned).to_lowercase();
    for (path, _title) in &notes {
        if file_stem(path).to_lowercase() == target_stem {
            return Ok(Some(path.clone()));
        }
    }

    Ok(None)
}

pub(super) fn clean_link_target(target: &str) -> Option<String> {
    let mut target = target.trim();
    if target.is_empty() {
        return None;
    }
    if target.starts_with('<') && target.ends_with('>') {
        target = &target[1..target.len() - 1];
    }
    let lower = target.to_ascii_lowercase();
    if lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("mailto:")
        || lower.starts_with("data:")
    {
        return None;
    }
    let target = target.split('#').next().unwrap_or(target).trim();
    if target.is_empty() {
        None
    } else {
        Some(target.to_owned())
    }
}

fn parent_directory(path: &str) -> String {
    let normalized = path.replace('\\', "/");
    match normalized.rfind('/') {
        Some(index) => normalized[..index].to_owned(),
        None => String::new(),
    }
}

fn join_relative_path(base: &str, target: &str) -> Option<String> {
    let mut parts: Vec<&str> = base.split('/').filter(|part| !part.is_empty()).collect();
    for component in target.split('/') {
        match component {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            component => parts.push(component),
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

fn strip_markdown_extension(path: &str) -> &str {
    if path.to_ascii_lowercase().ends_with(".md") {
        &path[..path.len() - 3]
    } else {
        path
    }
}

fn file_stem(path: &str) -> String {
    Path::new(path)
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_owned())
}

pub(super) fn sanitize_snippet(raw: &str) -> String {
    let mut output = String::with_capacity(raw.len());
    for (index, segment) in raw
        .split([SNIPPET_MARK_OPEN, SNIPPET_MARK_CLOSE])
        .enumerate()
    {
        let escaped = escape_html(segment);
        if index % 2 == 1 {
            output.push_str("<mark>");
            output.push_str(&escaped);
            output.push_str("</mark>");
        } else {
            output.push_str(&escaped);
        }
    }
    output
}

fn escape_html(input: &str) -> String {
    let mut output = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => output.push_str("&amp;"),
            '<' => output.push_str("&lt;"),
            '>' => output.push_str("&gt;"),
            '"' => output.push_str("&quot;"),
            '\'' => output.push_str("&#39;"),
            _ => output.push(ch),
        }
    }
    output
}

pub(super) fn fts_query(input: &str) -> Option<String> {
    let mut terms = Vec::new();
    for token in input.split_whitespace() {
        let token: String = token
            .chars()
            .filter(|ch| !ch.is_control())
            .collect::<String>()
            .trim_matches(|ch: char| ch.is_ascii_punctuation() && ch != '*')
            .to_owned();
        if token.is_empty() {
            continue;
        }
        let escaped = token.replace('"', "\"\"");
        terms.push(format!("\"{escaped}\""));
    }
    if terms.is_empty() {
        None
    } else {
        Some(terms.join(" "))
    }
}

pub(super) fn escape_like(value: &str) -> String {
    let mut output = String::with_capacity(value.len());
    for ch in value.chars() {
        if matches!(ch, '\\' | '%' | '_') {
            output.push('\\');
        }
        output.push(ch);
    }
    output
}

pub(super) fn rebase_index_path(path: &str, old: &str, new: &str) -> String {
    let suffix = path.strip_prefix(old).unwrap_or(path);
    let suffix = suffix.strip_prefix('/').unwrap_or(suffix);
    if suffix.is_empty() {
        new.to_owned()
    } else {
        format!("{new}/{suffix}")
    }
}

pub(super) fn rebase_link_target_raw(raw: &str, old: &str, new: &str) -> Option<String> {
    let (path_part, anchor) = match raw.split_once('#') {
        Some((path, anchor)) => (path, Some(anchor)),
        None => (raw, None),
    };

    let mut normalized = path_part.trim().replace('\\', "/");
    while let Some(rest) = normalized.strip_prefix("./") {
        normalized = rest.to_owned();
    }
    let normalized = normalized.trim_start_matches('/');

    let prefix = format!("{old}/");
    let suffix = if normalized == old {
        ""
    } else {
        normalized.strip_prefix(&prefix)?
    };

    let mut updated = if suffix.is_empty() {
        new.to_owned()
    } else {
        format!("{new}/{suffix}")
    };
    if let Some(anchor) = anchor {
        updated.push('#');
        updated.push_str(anchor);
    }
    Some(updated)
}

pub(super) fn normalize_index_path(path: &str) -> String {
    let mut normalized = path.trim().replace('\\', "/");
    while let Some(rest) = normalized.strip_prefix("./") {
        normalized = rest.to_owned();
    }
    normalized.trim_start_matches('/').to_owned()
}

pub(super) fn has_markdown_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| extension.eq_ignore_ascii_case("md"))
        .unwrap_or(false)
}

pub(super) fn relative_from_root(root: &Path, path: &Path) -> Result<String, IndexError> {
    let relative = path.strip_prefix(root).map_err(|_| IndexError::Io {
        path: path.to_path_buf(),
        source: io::Error::new(
            io::ErrorKind::InvalidInput,
            "path is outside the vault root",
        ),
    })?;
    Ok(relative
        .components()
        .map(|component| component.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/"))
}

pub(super) fn modified_millis(metadata: &fs::Metadata) -> i64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}
