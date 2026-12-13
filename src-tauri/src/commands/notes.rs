use std::path::Path;

use souris_core::{
    display_title_from_note, normalize_note_text, parse_note, Backlink, NoteFile, NoteService,
};
use tauri::State;

use crate::dto::{
    BacklinkDto, NoteAnalysisDto, NoteFileDto, NoteSummaryDto, SaveResultDto, SearchHitDto,
    TagCountDto,
};
use crate::state::{index_error, note_error, run_blocking, ActiveVault, AppState};

fn note_stem(path: &str) -> String {
    Path::new(path)
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_owned())
}

fn note_title_from_content(path: &str, content: &str) -> String {
    display_title_from_note(&note_stem(path), content)
}

pub(crate) fn note_file_dto(file: NoteFile) -> NoteFileDto {
    let title = note_title_from_content(&file.path, &file.content);
    NoteFileDto {
        path: file.path,
        title,
        content: file.content,
        hash: file.hash,
        mtime: file.mtime,
    }
}

fn list_notes_from(active: &mut ActiveVault) -> Result<Vec<NoteSummaryDto>, String> {
    let notes = active.notes.list_notes().map_err(note_error)?;
    Ok(notes.into_iter().map(NoteSummaryDto::from).collect())
}

pub(crate) fn create_note_in(
    active: &mut ActiveVault,
    folder: Option<&str>,
    title: &str,
) -> Result<NoteFileDto, String> {
    let file = active
        .notes
        .create_note(folder, title)
        .map_err(note_error)?;
    let parsed = parse_note(&note_stem(&file.path), &file.content);
    active
        .index
        .upsert_note(&file.path, &parsed, &file.hash, file.mtime)
        .map_err(index_error)?;
    active.mark_self_saved(&file.path);
    let display_title = note_title_from_content(&file.path, &file.content);
    Ok(NoteFileDto {
        path: file.path,
        title: display_title,
        content: file.content,
        hash: file.hash,
        mtime: file.mtime,
    })
}

fn read_note_from(active: &mut ActiveVault, path: &str) -> Result<NoteFileDto, String> {
    let file = active.notes.read_note(path).map_err(note_error)?;
    Ok(note_file_dto(file))
}

fn save_note_in(
    active: &mut ActiveVault,
    path: &str,
    content: &str,
    expected_hash: Option<&str>,
) -> Result<SaveResultDto, String> {
    let result = active
        .notes
        .save_note(path, content, expected_hash)
        .map_err(note_error)?;
    let normalized = normalize_note_text(content);
    let parsed = parse_note(&note_stem(&result.path), &normalized);
    active
        .index
        .upsert_note(&result.path, &parsed, &result.hash, result.mtime)
        .map_err(index_error)?;
    active.mark_self_saved(&result.path);
    Ok(SaveResultDto::from(result))
}

fn delete_note_in(active: &mut ActiveVault, path: &str) -> Result<(), String> {
    let deleted = active.notes.delete_note(path).map_err(note_error)?;
    active
        .index
        .remove_note(&deleted.path)
        .map_err(index_error)?;
    Ok(())
}

fn list_note_folders_from(active: &mut ActiveVault) -> Result<Vec<String>, String> {
    active.notes.list_folders().map_err(note_error)
}

fn rename_note_folder_in(
    active: &mut ActiveVault,
    old_folder: &str,
    new_folder: &str,
) -> Result<Vec<(String, String)>, String> {
    let moved = active
        .notes
        .rename_folder(old_folder, new_folder)
        .map_err(note_error)?;
    active
        .index
        .rename_folder_prefix(old_folder, new_folder)
        .map_err(index_error)?;
    Ok(moved)
}

fn delete_note_folder_in(active: &mut ActiveVault, folder: &str) -> Result<(), String> {
    let normalized = folder.trim().replace('\\', "/");
    let normalized = normalized.trim_matches('/');
    let prefix = format!("{normalized}/");
    let affected: Vec<String> = active
        .notes
        .list_notes()
        .map_err(note_error)?
        .into_iter()
        .filter(|note| note.path == normalized || note.path.starts_with(&prefix))
        .map(|note| note.path)
        .collect();

    active.notes.delete_folder(folder).map_err(note_error)?;
    for path in affected {
        active.index.remove_note(&path).map_err(index_error)?;
    }
    Ok(())
}

fn rename_note_in(
    active: &mut ActiveVault,
    old_path: &str,
    new_path: &str,
) -> Result<NoteFileDto, String> {
    let file = active
        .notes
        .rename_note(old_path, new_path)
        .map_err(note_error)?;
    let parsed = parse_note(&note_stem(&file.path), &file.content);
    active
        .index
        .rename_note(old_path, &file.path, &parsed, &file.hash, file.mtime)
        .map_err(index_error)?;
    active.mark_self_saved(old_path);
    active.mark_self_saved(&file.path);
    let display_title = note_title_from_content(&file.path, &file.content);
    Ok(NoteFileDto {
        path: file.path,
        title: display_title,
        content: file.content,
        hash: file.hash,
        mtime: file.mtime,
    })
}

fn create_note_folder_in(active: &mut ActiveVault, folder: Option<&str>) -> Result<String, String> {
    active.notes.create_folder(folder).map_err(note_error)
}

fn list_favorites_from(active: &mut ActiveVault) -> Result<Vec<String>, String> {
    active.index.list_favorites().map_err(index_error)
}

fn toggle_favorite_in(active: &mut ActiveVault, path: &str) -> Result<bool, String> {
    active.index.toggle_favorite(path).map_err(index_error)
}

fn list_notes_by_tag_in(
    active: &mut ActiveVault,
    tag: &str,
) -> Result<Vec<NoteSummaryDto>, String> {
    let notes = active.index.list_notes_by_tag(tag).map_err(index_error)?;
    Ok(notes.into_iter().map(NoteSummaryDto::from).collect())
}

fn search_notes_in(
    active: &mut ActiveVault,
    query: &str,
    limit: usize,
) -> Result<Vec<SearchHitDto>, String> {
    let hits = active.index.search(query, limit).map_err(index_error)?;
    Ok(hits.into_iter().map(SearchHitDto::from).collect())
}

fn get_backlinks_in(active: &mut ActiveVault, path: &str) -> Result<Vec<BacklinkDto>, String> {
    let links = active.index.backlinks(path).map_err(index_error)?;
    Ok(links
        .into_iter()
        .map(|link| {
            let snippet = backlink_snippet(&active.notes, &link).unwrap_or_default();
            BacklinkDto {
                path: link.path,
                title: link.title,
                snippet,
            }
        })
        .collect())
}

fn get_tags_in(active: &mut ActiveVault) -> Result<Vec<TagCountDto>, String> {
    let tags = active.index.tags().map_err(index_error)?;
    Ok(tags.into_iter().map(TagCountDto::from).collect())
}

fn backlink_snippet(notes: &NoteService, link: &Backlink) -> Option<String> {
    let note = notes.read_note(&link.path).ok()?;
    Some(snippet_from_content(&note.content, &link.target_raw))
}

fn snippet_from_content(content: &str, target: &str) -> String {
    const BEFORE: usize = 60;
    const AFTER: usize = 120;

    let direct = if target.is_empty() {
        None
    } else {
        content.find(target)
    };
    let prefixed = if direct.is_none() && !target.is_empty() {
        content.find(&format!("[[{target}"))
    } else {
        None
    };
    let Some(index) = direct.or(prefixed) else {
        return truncate_escaped(content, BEFORE + AFTER);
    };

    let mark_start = if direct.is_some() { index } else { index + 2 };
    let mark_end = mark_start + target.len();
    let before_chars = content[..index].chars().count();

    let before: String = content[..index]
        .chars()
        .rev()
        .take(BEFORE)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    let after_chars = content[mark_end..].chars().count();
    let after: String = content[mark_end..].chars().take(AFTER).collect();

    let mut output = String::new();
    if before_chars > BEFORE {
        output.push('…');
    }
    output.push_str(&collapse_whitespace(&escape_html(&before)));
    output.push_str("<mark>");
    output.push_str(&escape_html(&content[mark_start..mark_end]));
    output.push_str("</mark>");
    output.push_str(&collapse_whitespace(&escape_html(&after)));
    if after_chars > AFTER {
        output.push('…');
    }
    output.trim().to_owned()
}

fn truncate_escaped(content: &str, limit: usize) -> String {
    let truncated: String = content.chars().take(limit).collect();
    let mut output = collapse_whitespace(&escape_html(&truncated));
    if content.chars().count() > limit {
        output.push('…');
    }
    output
}

fn collapse_whitespace(input: &str) -> String {
    input.split_whitespace().collect::<Vec<_>>().join(" ")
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

#[tauri::command]
pub(crate) async fn list_notes(state: State<'_, AppState>) -> Result<Vec<NoteSummaryDto>, String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(list_notes_from)).await
}

#[tauri::command]
pub(crate) async fn create_note(
    folder: Option<String>,
    title: String,
    state: State<'_, AppState>,
) -> Result<NoteFileDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| create_note_in(active, folder.as_deref(), &title))
    })
    .await
}

#[tauri::command]
pub(crate) async fn read_note(
    path: String,
    state: State<'_, AppState>,
) -> Result<NoteFileDto, String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(|active| read_note_from(active, &path))).await
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn save_note(
    path: String,
    content: String,
    expected_hash: Option<String>,
    state: State<'_, AppState>,
) -> Result<SaveResultDto, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| save_note_in(active, &path, &content, expected_hash.as_deref()))
    })
    .await
}

#[tauri::command]
pub(crate) async fn delete_note(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(|active| delete_note_in(active, &path))).await
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn rename_note(
    old_path: String,
    new_path: String,
    state: State<'_, AppState>,
) -> Result<NoteFileDto, String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(|active| rename_note_in(active, &old_path, &new_path)))
        .await
}

#[tauri::command]
pub(crate) async fn create_note_folder(
    folder: Option<String>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| create_note_folder_in(active, folder.as_deref()))
    })
    .await
}

#[tauri::command]
pub(crate) async fn list_note_folders(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(list_note_folders_from)).await
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn rename_note_folder(
    old_folder: String,
    new_folder: String,
    state: State<'_, AppState>,
) -> Result<Vec<(String, String)>, String> {
    let state = state.inner().clone();
    run_blocking(move || {
        state.with_active(|active| rename_note_folder_in(active, &old_folder, &new_folder))
    })
    .await
}

#[tauri::command]
pub(crate) async fn delete_note_folder(
    folder: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(|active| delete_note_folder_in(active, &folder))).await
}

#[tauri::command]
pub(crate) fn analyze_note(markdown: String) -> NoteAnalysisDto {
    NoteAnalysisDto::from(souris_core::markdown::analyze_note(&markdown))
}

#[tauri::command]
pub(crate) async fn list_favorites(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(list_favorites_from)).await
}

#[tauri::command]
pub(crate) async fn toggle_favorite(
    path: String,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(|active| toggle_favorite_in(active, &path))).await
}

#[tauri::command]
pub(crate) async fn list_notes_by_tag(
    tag: String,
    state: State<'_, AppState>,
) -> Result<Vec<NoteSummaryDto>, String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(|active| list_notes_by_tag_in(active, &tag))).await
}

#[tauri::command]
pub(crate) async fn search_notes(
    query: String,
    limit: usize,
    state: State<'_, AppState>,
) -> Result<Vec<SearchHitDto>, String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(|active| search_notes_in(active, &query, limit))).await
}

#[tauri::command]
pub(crate) async fn get_backlinks(
    path: String,
    state: State<'_, AppState>,
) -> Result<Vec<BacklinkDto>, String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(|active| get_backlinks_in(active, &path))).await
}

#[tauri::command]
pub(crate) async fn get_tags(state: State<'_, AppState>) -> Result<Vec<TagCountDto>, String> {
    let state = state.inner().clone();
    run_blocking(move || state.with_active(get_tags_in)).await
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};

    use souris_core::{Vault, VaultRecord};
    use tempfile::{tempdir, TempDir};

    use super::*;
    use crate::dto::VaultSummary;

    fn config_dir(dir: &TempDir) -> PathBuf {
        let path = dir.path().join("config");
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn create_vault(dir: &TempDir, name: &str) -> Vault {
        Vault::create(dir.path().join("vault"), name).unwrap()
    }

    fn active_vault(config: &Path, vault: Vault) -> ActiveVault {
        let record = VaultRecord::new(vault.id(), vault.name(), vault.path());
        ActiveVault::open(config, vault, VaultSummary::from(&record)).unwrap()
    }

    #[test]
    fn note_helpers_update_the_index_and_report_conflicts() {
        let dir = tempdir().unwrap();
        let config = config_dir(&dir);
        let mut active = active_vault(&config, create_vault(&dir, "Notes Test"));

        let created = create_note_in(&mut active, Some("notes/ideas"), "New Idea").unwrap();
        assert_eq!(created.title, "new-idea");
        assert_eq!(list_notes_from(&mut active).unwrap().len(), 1);
        assert_eq!(search_notes_in(&mut active, "idea", 10).unwrap().len(), 1);

        let saved = save_note_in(
            &mut active,
            &created.path,
            "# New Idea\n\nneedle\n",
            Some(&created.hash),
        )
        .unwrap();
        assert_eq!(search_notes_in(&mut active, "needle", 10).unwrap().len(), 1);

        let conflict =
            save_note_in(&mut active, &created.path, "changed", Some("wrong")).unwrap_err();
        assert_eq!(conflict, "content_conflict");
        assert_eq!(
            read_note_from(&mut active, &created.path).unwrap().hash,
            saved.hash
        );

        delete_note_in(&mut active, &created.path).unwrap();
        assert!(list_notes_from(&mut active).unwrap().is_empty());
        assert!(search_notes_in(&mut active, "needle", 10)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn backlink_snippets_escape_note_content() {
        let dir = tempdir().unwrap();
        let config = config_dir(&dir);
        let mut active = active_vault(&config, create_vault(&dir, "Backlinks Test"));
        let target = create_note_in(&mut active, None, "Target Note").unwrap();
        let source = create_note_in(&mut active, None, "Source Note").unwrap();
        save_note_in(
            &mut active,
            &source.path,
            "# Source Note\n\n<script>alert(1)</script> [[Target Note]]\n",
            Some(&source.hash),
        )
        .unwrap();

        let backlinks = get_backlinks_in(&mut active, &target.path).unwrap();

        assert_eq!(backlinks.len(), 1);
        assert_eq!(backlinks[0].path, source.path);
        assert!(backlinks[0].snippet.contains("&lt;script&gt;"));
        assert!(!backlinks[0].snippet.contains("<script>"));
        assert!(backlinks[0].snippet.contains("<mark>Target Note</mark>"));
    }
}
