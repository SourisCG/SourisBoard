//! SQLite FTS5 index for Markdown notes.
//!
//! The index is rebuildable state and lives outside the vault. Note bodies are
//! stored in a regular `notes` table and exposed to FTS5 through an
//! external-content table, so `snippet()` can still return readable context.

mod helpers;
mod store;
mod types;

#[cfg(test)]
mod tests;

pub use store::{index_path, VaultIndex};
pub use types::{
    Backlink, Graph, GraphEdge, GraphNode, IndexError, LinkRecord, OutgoingLink, SearchHit,
    TagCount, INDEX_DIR, INDEX_SCHEMA_VERSION,
};
