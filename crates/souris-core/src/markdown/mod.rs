//! Markdown note parsing.
//!
//! SourisBoard notes are ordinary Markdown files with optional YAML
//! frontmatter. This module intentionally implements a small, dependency-light
//! scanner instead of a full CommonMark renderer: it only extracts the data the
//! rest of the application needs (titles, links, tags, aliases, and headings)
//! while ignoring fenced and inline code.

mod analysis;
mod parser;
mod references;

#[cfg(test)]
mod tests;

pub use analysis::analyze_note;
pub use parser::{
    display_title_from_note, parse_note, serialize_note, Heading, LinkKind, NoteAnalysis, NoteLink,
    NoteOutlineItem, ParsedNote,
};
pub use references::{
    append_drawing_reference, normalize_drawing_reference_path, parse_drawing_references,
};
