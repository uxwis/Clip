use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AppConfig {
    pub vault_path: Option<String>,
    pub theme: Option<String>,
    #[serde(default)]
    pub view_mode: Option<String>,
    #[serde(default)]
    pub default_folder: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteMeta {
    /// Stable UUID stored in frontmatter — survives rename/move/cloud copies.
    pub id: String,
    /// Current vault-relative path, e.g. `工作/周报.md`. Only a locator.
    pub rel_path: String,
    pub title: String,
    pub folder: String,
    pub snippet: String,
    pub tags: Vec<String>,
    pub wikilinks: Vec<String>,
    pub thumbnail: Option<String>,
    pub pinned: bool,
    pub trashed: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub word_count: usize,
    pub is_conflict: bool,
    pub conflict_of: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteDetail {
    pub meta: NoteMeta,
    pub content: String,
    pub raw_markdown: String,
}

/// Returned when a save was rejected because another device changed the file
/// on disk since this client last loaded/saved it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveConflict {
    pub disk_body: String,
    pub disk_updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveNoteResult {
    #[serde(flatten)]
    pub detail: NoteDetail,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub save_conflict: Option<SaveConflict>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TagCount {
    pub name: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BacklinkItem {
    pub source_id: String,
    pub source_title: String,
    pub context: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConflictPair {
    pub conflict_id: String,
    pub original_id: Option<String>,
    pub conflict_title: String,
    pub conflict_content: String,
    pub original_content: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultSnapshot {
    pub vault_path: String,
    pub notes: Vec<NoteMeta>,
    pub folders: Vec<String>,
    pub tags: Vec<TagCount>,
    pub conflicts: Vec<ConflictPair>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExternalChangeEvent {
    pub kind: String,
    pub changed_ids: Vec<String>,
    pub snapshot: VaultSnapshot,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotHistoryItem {
    pub id: i64,
    pub note_id: String,
    pub saved_at: i64,
    pub preview: String,
    pub content: String,
}
