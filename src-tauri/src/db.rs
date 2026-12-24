use crate::models::{BacklinkItem, NoteMeta, SnapshotHistoryItem, TagCount};
use rusqlite::{params, Connection};
use std::collections::BTreeMap;
use std::path::Path;

pub struct IndexDb {
    conn: Connection,
}

impl IndexDb {
    pub fn open(db_path: &Path) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create index dir: {e}"))?;
        }
        let conn = Connection::open(db_path).map_err(|e| format!("Open SQLite failed: {e}"))?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;

            CREATE TABLE IF NOT EXISTS notes (
                id TEXT PRIMARY KEY,
                rel_path TEXT NOT NULL,
                title TEXT NOT NULL,
                folder TEXT NOT NULL,
                snippet TEXT NOT NULL,
                tags_json TEXT NOT NULL,
                wikilinks_json TEXT NOT NULL,
                thumbnail TEXT,
                pinned INTEGER NOT NULL DEFAULT 0,
                trashed INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                word_count INTEGER NOT NULL DEFAULT 0,
                is_conflict INTEGER NOT NULL DEFAULT 0,
                conflict_of TEXT
            );

            CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
                id UNINDEXED,
                title,
                tags,
                body,
                tokenize = 'unicode61'
            );

            CREATE TABLE IF NOT EXISTS note_snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                note_id TEXT NOT NULL,
                saved_at INTEGER NOT NULL,
                preview TEXT NOT NULL,
                content TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_snapshots_note_id ON note_snapshots(note_id, saved_at DESC);
            ",
        )
        .map_err(|e| format!("Init SQLite schema failed: {e}"))?;

        // The index is a rebuildable cache: if an older schema is on disk
        // (notes without rel_path), drop and re-create it. init_vault will
        // rebuild the whole index from the vault files right after.
        let has_rel_path = conn
            .prepare("PRAGMA table_info(notes)")
            .ok()
            .and_then(|mut stmt| {
                let cols: Vec<String> = stmt
                    .query_map([], |r| r.get::<_, String>(1))
                    .ok()?
                    .flatten()
                    .collect();
                Some(cols.iter().any(|c| c == "rel_path"))
            })
            .unwrap_or(true);
        if !has_rel_path {
            conn.execute_batch(
                "DROP TABLE IF EXISTS notes; DROP TABLE IF EXISTS notes_fts;",
            )
            .map_err(|e| format!("Migrate SQLite schema failed: {e}"))?;
            conn.execute_batch(
                "
                CREATE TABLE notes (
                    id TEXT PRIMARY KEY,
                    rel_path TEXT NOT NULL,
                    title TEXT NOT NULL,
                    folder TEXT NOT NULL,
                    snippet TEXT NOT NULL,
                    tags_json TEXT NOT NULL,
                    wikilinks_json TEXT NOT NULL,
                    thumbnail TEXT,
                    pinned INTEGER NOT NULL DEFAULT 0,
                    trashed INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    word_count INTEGER NOT NULL DEFAULT 0,
                    is_conflict INTEGER NOT NULL DEFAULT 0,
                    conflict_of TEXT
                );
                CREATE INDEX IF NOT EXISTS idx_notes_rel_path ON notes(rel_path);
                CREATE VIRTUAL TABLE notes_fts USING fts5(
                    id UNINDEXED,
                    title,
                    tags,
                    body,
                    tokenize = 'unicode61'
                );
                ",
            )
            .map_err(|e| format!("Re-create SQLite schema failed: {e}"))?;
        }
        conn.execute_batch("CREATE INDEX IF NOT EXISTS idx_notes_rel_path ON notes(rel_path);")
            .map_err(|e| format!("Create rel_path index failed: {e}"))?;

        Ok(Self { conn })
    }

    pub fn clear_notes(&mut self) -> Result<(), String> {
        self.conn
            .execute_batch("DELETE FROM notes; DELETE FROM notes_fts;")
            .map_err(|e| format!("Clear index failed: {e}"))
    }

    pub fn upsert_note(&mut self, meta: &NoteMeta, body: &str) -> Result<(), String> {
        let tags_json = serde_json::to_string(&meta.tags).unwrap_or_else(|_| "[]".to_string());
        let links_json =
            serde_json::to_string(&meta.wikilinks).unwrap_or_else(|_| "[]".to_string());
        let tags_text = meta.tags.join(" ");

        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("Begin transaction failed: {e}"))?;

        tx.execute(
            "INSERT INTO notes (
                id, rel_path, title, folder, snippet, tags_json, wikilinks_json, thumbnail,
                pinned, trashed, created_at, updated_at, word_count, is_conflict, conflict_of
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
            ON CONFLICT(id) DO UPDATE SET
                rel_path = excluded.rel_path,
                title = excluded.title,
                folder = excluded.folder,
                snippet = excluded.snippet,
                tags_json = excluded.tags_json,
                wikilinks_json = excluded.wikilinks_json,
                thumbnail = excluded.thumbnail,
                pinned = excluded.pinned,
                trashed = excluded.trashed,
                created_at = excluded.created_at,
                updated_at = excluded.updated_at,
                word_count = excluded.word_count,
                is_conflict = excluded.is_conflict,
                conflict_of = excluded.conflict_of",
            params![
                meta.id,
                meta.rel_path,
                meta.title,
                meta.folder,
                meta.snippet,
                tags_json,
                links_json,
                meta.thumbnail,
                if meta.pinned { 1 } else { 0 },
                if meta.trashed { 1 } else { 0 },
                meta.created_at,
                meta.updated_at,
                meta.word_count as i64,
                if meta.is_conflict { 1 } else { 0 },
                meta.conflict_of,
            ],
        )
        .map_err(|e| format!("Upsert note failed: {e}"))?;

        tx.execute("DELETE FROM notes_fts WHERE id = ?1", params![meta.id])
            .map_err(|e| format!("Delete FTS failed: {e}"))?;

        if !meta.trashed {
            tx.execute(
                "INSERT INTO notes_fts (id, title, tags, body) VALUES (?1, ?2, ?3, ?4)",
                params![meta.id, meta.title, tags_text, body],
            )
            .map_err(|e| format!("Insert FTS failed: {e}"))?;
        }

        tx.commit().map_err(|e| format!("Commit failed: {e}"))
    }

    pub fn remove_note(&mut self, id: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM notes WHERE id = ?1", params![id])
            .map_err(|e| format!("Delete note failed: {e}"))?;
        self.conn
            .execute("DELETE FROM notes_fts WHERE id = ?1", params![id])
            .map_err(|e| format!("Delete FTS failed: {e}"))?;
        Ok(())
    }

    pub fn list_notes(&self) -> Result<Vec<NoteMeta>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, rel_path, title, folder, snippet, tags_json, wikilinks_json, thumbnail,
                        pinned, trashed, created_at, updated_at, word_count, is_conflict, conflict_of
                 FROM notes
                 ORDER BY pinned DESC, updated_at DESC",
            )
            .map_err(|e| format!("Prepare list_notes failed: {e}"))?;

        let rows = stmt
            .query_map([], |row| {
                let tags_str: String = row.get(5)?;
                let links_str: String = row.get(6)?;
                Ok(NoteMeta {
                    id: row.get(0)?,
                    rel_path: row.get(1)?,
                    title: row.get(2)?,
                    folder: row.get(3)?,
                    snippet: row.get(4)?,
                    tags: serde_json::from_str(&tags_str).unwrap_or_default(),
                    wikilinks: serde_json::from_str(&links_str).unwrap_or_default(),
                    thumbnail: row.get(7)?,
                    pinned: row.get::<_, i64>(8)? != 0,
                    trashed: row.get::<_, i64>(9)? != 0,
                    created_at: row.get(10)?,
                    updated_at: row.get(11)?,
                    word_count: row.get::<_, i64>(12)? as usize,
                    is_conflict: row.get::<_, i64>(13)? != 0,
                    conflict_of: row.get(14)?,
                })
            })
            .map_err(|e| format!("Query list_notes failed: {e}"))?;

        let mut out = Vec::new();
        for item in rows {
            out.push(item.map_err(|e| format!("Row decode failed: {e}"))?);
        }
        Ok(out)
    }

    pub fn search_notes(&self, query: &str) -> Result<Vec<String>, String> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }

        // Build safe FTS prefix query tokens, fallback to LIKE for CJK substrings
        let tokens: Vec<String> = trimmed
            .split_whitespace()
            .filter(|t| !t.is_empty())
            .map(|t| format!("\"{}\"*", t.replace('"', "")))
            .collect();

        let mut matched = Vec::new();
        if !tokens.is_empty() {
            let fts_query = tokens.join(" AND ");
            if let Ok(mut stmt) = self.conn.prepare(
                "SELECT id FROM notes_fts WHERE notes_fts MATCH ?1 ORDER BY bm25(notes_fts) LIMIT 200",
            ) {
                if let Ok(rows) = stmt.query_map(params![fts_query], |r| r.get::<_, String>(0)) {
                    for id in rows.flatten() {
                        matched.push(id);
                    }
                }
            }
        }

        // Supplement with LIKE match for CJK partial substrings that unicode61 may tokenize as whole words
        let like_pat = format!("%{}%", trimmed);
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id FROM notes_fts WHERE title LIKE ?1 OR tags LIKE ?1 OR body LIKE ?1 LIMIT 200",
            )
            .map_err(|e| format!("Prepare LIKE search failed: {e}"))?;
        let rows = stmt
            .query_map(params![like_pat], |r| r.get::<_, String>(0))
            .map_err(|e| format!("Query LIKE search failed: {e}"))?;
        for id in rows.flatten() {
            if !matched.contains(&id) {
                matched.push(id);
            }
        }

        Ok(matched)
    }

    pub fn aggregate_tags(&self) -> Result<Vec<TagCount>, String> {
        let notes = self.list_notes()?;
        let mut counts: BTreeMap<String, usize> = BTreeMap::new();
        for note in notes {
            if note.trashed {
                continue;
            }
            for tag in note.tags {
                *counts.entry(tag).or_insert(0) += 1;
            }
        }
        Ok(counts
            .into_iter()
            .map(|(name, count)| TagCount { name, count })
            .collect())
    }

    pub fn record_snapshot(
        &mut self,
        note_id: &str,
        saved_at: i64,
        content: &str,
    ) -> Result<(), String> {
        // Avoid duplicating identical consecutive snapshots
        let last_content: Option<String> = self
            .conn
            .query_row(
                "SELECT content FROM note_snapshots WHERE note_id = ?1 ORDER BY saved_at DESC, id DESC LIMIT 1",
                params![note_id],
                |r| r.get(0),
            )
            .ok();

        if last_content.as_deref() == Some(content) {
            return Ok(());
        }

        let preview: String = content
            .lines()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("")
            .chars()
            .take(80)
            .collect();

        self.conn
            .execute(
                "INSERT INTO note_snapshots (note_id, saved_at, preview, content) VALUES (?1, ?2, ?3, ?4)",
                params![note_id, saved_at, preview, content],
            )
            .map_err(|e| format!("Save snapshot failed: {e}"))?;

        // Keep latest 15 snapshots per note
        self.conn
            .execute(
                "DELETE FROM note_snapshots WHERE note_id = ?1 AND id NOT IN (
                    SELECT id FROM note_snapshots WHERE note_id = ?1 ORDER BY saved_at DESC, id DESC LIMIT 15
                )",
                params![note_id],
            )
            .map_err(|e| format!("Prune snapshots failed: {e}"))?;

        Ok(())
    }

    pub fn list_snapshots(&self, note_id: &str) -> Result<Vec<SnapshotHistoryItem>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, note_id, saved_at, preview, content
                 FROM note_snapshots
                 WHERE note_id = ?1
                 ORDER BY saved_at DESC, id DESC",
            )
            .map_err(|e| format!("Prepare list_snapshots failed: {e}"))?;
        let rows = stmt
            .query_map(params![note_id], |r| {
                Ok(SnapshotHistoryItem {
                    id: r.get(0)?,
                    note_id: r.get(1)?,
                    saved_at: r.get(2)?,
                    preview: r.get(3)?,
                    content: r.get(4)?,
                })
            })
            .map_err(|e| format!("Query snapshots failed: {e}"))?;
        let mut items = Vec::new();
        for row in rows {
            items.push(row.map_err(|e| format!("Decode snapshot failed: {e}"))?);
        }
        Ok(items)
    }

    /// Resolve a note's current locator by its stable UUID.
    /// Returns `(rel_path, trashed)`.
    pub fn find_note_locator(&self, id: &str) -> Result<Option<(String, bool)>, String> {
        let res = self.conn.query_row(
            "SELECT rel_path, trashed FROM notes WHERE id = ?1",
            params![id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)? != 0)),
        );
        match res {
            Ok(v) => Ok(Some(v)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(format!("Lookup note locator failed: {e}")),
        }
    }

    /// Find a note's stable UUID from its current vault-relative path.
    pub fn find_id_by_rel_path(&self, rel_path: &str) -> Result<Option<String>, String> {
        let res = self.conn.query_row(
            "SELECT id FROM notes WHERE rel_path = ?1 LIMIT 1",
            params![rel_path],
            |r| r.get::<_, String>(0),
        );
        match res {
            Ok(v) => Ok(Some(v)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(format!("Lookup note id failed: {e}")),
        }
    }

    /// Older builds keyed screenshot snapshots by relative path. After notes
    /// gain a stable UUID, re-key those snapshot rows so history survives.
    pub fn migrate_snapshot_keys(&self) -> Result<(), String> {
        self.conn
            .execute_batch(
                "UPDATE note_snapshots
                 SET note_id = (SELECT notes.id FROM notes WHERE notes.rel_path = note_snapshots.note_id)
                 WHERE EXISTS (SELECT 1 FROM notes WHERE notes.rel_path = note_snapshots.note_id);",
            )
            .map_err(|e| format!("Migrate snapshot keys failed: {e}"))
    }

    pub fn find_backlinks(&self, target_title: &str, target_id: &str) -> Result<Vec<BacklinkItem>, String> {
        let notes = self.list_notes()?;
        let target_rel_path = self
            .find_note_locator(target_id)?
            .map(|(rel, _)| rel)
            .unwrap_or_default();
        let target_stem = Path::new(&target_rel_path)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("");
        let mut backlinks = Vec::new();
        for note in notes {
            if note.trashed || note.id == target_id {
                continue;
            }
            let matches = note.wikilinks.iter().any(|w| {
                w.eq_ignore_ascii_case(target_title)
                    || (!target_stem.is_empty() && w.eq_ignore_ascii_case(target_stem))
            });
            if matches {
                backlinks.push(BacklinkItem {
                    source_id: note.id,
                    source_title: note.title,
                    context: note.snippet,
                });
            }
        }
        Ok(backlinks)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn fts5_search_finds_english_and_chinese_notes() {
        let dir = std::env::temp_dir().join("clip_test_db");
        let _ = std::fs::remove_dir_all(&dir);
        let db_path: PathBuf = dir.join("index.db");
        let mut db = IndexDb::open(&db_path).unwrap();

        let meta = NoteMeta {
            id: "3f2a9c1e-7b4d-4a6f-9c2e-8d1b5a7f0e33".to_string(),
            rel_path: "工作/周报.md".to_string(),
            title: "周报".to_string(),
            folder: "工作".to_string(),
            snippet: "完成同步引擎".to_string(),
            tags: vec!["工作/总结".to_string()],
            wikilinks: vec![],
            thumbnail: None,
            pinned: false,
            trashed: false,
            created_at: 100,
            updated_at: 200,
            word_count: 12,
            is_conflict: false,
            conflict_of: None,
        };
        db.upsert_note(&meta, "# 周报\n今天完成了网盘同步引擎设计").unwrap();
        let hits = db.search_notes("同步").unwrap();
        assert_eq!(
            hits,
            vec!["3f2a9c1e-7b4d-4a6f-9c2e-8d1b5a7f0e33".to_string()]
        );
        assert_eq!(
            db.find_note_locator(&meta.id).unwrap(),
            Some(("工作/周报.md".to_string(), false))
        );
        assert_eq!(
            db.find_id_by_rel_path("工作/周报.md").unwrap().as_deref(),
            Some(meta.id.as_str())
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
