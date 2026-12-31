use crate::db::IndexDb;
use crate::models::{
    AppConfig, ConflictPair, NoteDetail, NoteMeta, SaveConflict, SaveNoteResult, VaultSnapshot,
};
use crate::parser::{
    build_snippet_and_word_count, detect_conflict_filename, extract_first_image, extract_tags,
    extract_title, extract_wikilinks, is_valid_note_id, parse_frontmatter, rewrite_wikilinks,
    serialize_frontmatter,
};
use base64::Engine;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use walkdir::WalkDir;

pub struct SelfWriteTracker {
    recent: HashMap<String, Instant>,
}

impl SelfWriteTracker {
    pub fn new() -> Self {
        Self {
            recent: HashMap::new(),
        }
    }

    pub fn mark(&mut self, path: &Path) {
        let now = Instant::now();
        self.recent
            .retain(|_, t| now.duration_since(*t).as_secs_f32() < 5.0);
        self.recent.insert(normalize_cmp_key(path), now);
    }

    pub fn is_recent(&mut self, path: &Path) -> bool {
        let now = Instant::now();
        self.recent
            .retain(|_, t| now.duration_since(*t).as_secs_f32() < 5.0);
        self.recent.contains_key(&normalize_cmp_key(path))
    }
}

/// Build a comparable key for a path. On Windows, `canonicalize` adds a `\\?\`
/// prefix that a not-yet-created path does not have, and the filesystem is
/// case-insensitive — normalizing both keeps self-write detection reliable for
/// newly created / renamed files.
fn normalize_cmp_key(p: &Path) -> String {
    let canon = fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let raw = canon.to_string_lossy().replace('\\', "/");
    let stripped = raw.strip_prefix("//?/").unwrap_or(&raw).to_string();
    #[cfg(windows)]
    {
        stripped.to_lowercase()
    }
    #[cfg(not(windows))]
    {
        stripped
    }
}

fn normalize_cmp_path(p: &Path) -> PathBuf {
    PathBuf::from(normalize_cmp_key(p))
}

pub fn app_data_dir() -> PathBuf {
    dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Clip")
}

pub fn config_path() -> PathBuf {
    app_data_dir().join("config.json")
}

pub fn index_db_path() -> PathBuf {
    app_data_dir().join("index.db")
}

/// Short stable tag derived from the vault root path, used to namespace
/// per-vault local-only data (trash) and staging dirs.
fn vault_tag(vault_root: &Path) -> String {
    let key = normalize_cmp_key(vault_root);
    let mut hasher = Sha256::new();
    hasher.update(key.as_bytes());
    format!("{:x}", hasher.finalize())[..12].to_string()
}

/// Local-only recycle bin for a vault. Lives under app data (never inside the
/// synced vault folder) so deletions don't turn into cloud sync conflicts.
pub fn trash_root_for(vault_root: &Path) -> PathBuf {
    app_data_dir().join("trash").join(vault_tag(vault_root))
}

/// Generate a UUID-v4-shaped stable id without extra dependencies.
pub fn generate_note_uuid() -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let counter = COUNTER.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id() as u64;
    let mut hasher = Sha256::new();
    hasher.update(nanos.to_le_bytes());
    hasher.update(pid.to_le_bytes());
    hasher.update(counter.to_le_bytes());
    if let Ok(exe) = std::env::current_exe() {
        hasher.update(exe.to_string_lossy().as_bytes());
    }
    let digest = format!("{:x}", hasher.finalize());
    format!(
        "{}-{}-4{}-8{}-{}",
        &digest[0..8],
        &digest[8..12],
        &digest[13..16],
        &digest[17..20],
        &digest[20..32]
    )
}

pub fn load_config() -> AppConfig {
    let path = config_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(cfg) = serde_json::from_str::<AppConfig>(&raw) {
            return cfg;
        }
    }
    AppConfig::default()
}

pub fn save_config(cfg: &AppConfig) -> Result<(), String> {
    let path = config_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Create config dir failed: {e}"))?;
    }
    let json = serde_json::to_string_pretty(cfg).map_err(|e| format!("Serialize config failed: {e}"))?;
    write_file_atomic(&path, json.as_bytes())
}

pub fn default_vault_dir() -> PathBuf {
    dirs::document_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("ClipVault")
}

pub fn ensure_vault_initialized(vault_root: &Path) -> Result<(), String> {
    let is_fresh = !vault_root.exists();
    fs::create_dir_all(vault_root).map_err(|e| format!("Create vault dir failed: {e}"))?;
    fs::create_dir_all(vault_root.join("assets"))
        .map_err(|e| format!("Create assets dir failed: {e}"))?;
    fs::create_dir_all(trash_root_for(vault_root))
        .map_err(|e| format!("Create local trash dir failed: {e}"))?;

    if is_fresh || is_vault_empty(vault_root) {
        seed_welcome_notes(vault_root)?;
    }
    Ok(())
}

fn is_vault_empty(vault_root: &Path) -> bool {
    WalkDir::new(vault_root)
        .max_depth(3)
        .into_iter()
        .filter_map(|e| e.ok())
        .all(|e| {
            let p = e.path();
            p.is_dir() || p.extension().and_then(|s| s.to_str()) != Some("md")
        })
}

fn seed_welcome_notes(vault_root: &Path) -> Result<(), String> {
    let now = now_ts();
    let welcome = serialize_frontmatter(
        &generate_note_uuid(),
        true,
        now,
        now,
        "# 欢迎使用 Clip\n\n这是一个灵感源自 **Bear 熊掌记** 与 **Craft** 的本地优先极简笔记软件。\n\n## 核心设计特点\n\n- **文件即数据库**：所有笔记以纯 `.md` 文件保存在本地库中，直接放入 OneDrive / 坚果云 / iCloud 即可实现多端自动同步与备份。\n- **索引分离安全**：全文检索索引和历史版本快照只存在本机系统目录，绝不进入网盘，避免数据库锁死或损坏。\n- **本地回收站**：删除的笔记先进入本机回收站，不写入同步目录，多端删除不会产生冲突副本。\n- **稳定身份**：每篇笔记在 frontmatter 中带有独立 `id`，重命名、移动、冲突副本都不会丢失历史与反链。\n- **Bear 式标签树**：在正文中随手输入 `#入门/指南` 或 `#灵感` 即可自动归纳到左侧多级标签树。\n- **Craft 式块交互**：在编辑器任意位置输入 `/` 可快速插入提示框（Callout）、折叠块（Toggle）与子页面卡片。\n\n> [!tip] 试试点击下方的双向链接卡片，或直接在右侧输入 `/` 体验块菜单！\n\n[[网盘同步与冲突处理指南]]\n",
    );
    write_file_in_vault(vault_root, &vault_root.join("欢迎使用 Clip.md"), welcome.as_bytes())?;

    let guide_dir = vault_root.join("使用指南");
    fs::create_dir_all(&guide_dir).map_err(|e| format!("Create guide dir failed: {e}"))?;
    let sync_guide = serialize_frontmatter(
        &generate_note_uuid(),
        false,
        now,
        now,
        "# 网盘同步与冲突处理指南\n\n#入门/同步\n\n## 如何开启网盘同步？\n\n1. 点击左下角的库路径设置，将库切换为你本地的 **OneDrive / 坚果云 / iCloud / Dropbox** 同步目录。\n2. 粘贴的图片会自动按内容哈希命名存入根目录的 `assets/` 文件夹，多端同时贴图也不会互相覆盖。\n3. 在手机端，可以直接通过网盘 App 或支持 Markdown 的阅读器随时翻阅库里的 `.md` 文件。\n\n## 遇到同步冲突怎么办？\n\n- 非当前编辑中的文件若被云端更新，软件会**静默热重载**。\n- 若当前正在编辑的笔记被云端修改，或网盘产生了「冲突副本」，顶部会弹出**对比合并/保存冲突提示**，不会覆盖你的心血。\n- 保存前若发现磁盘上的文件已被另一台设备改动，会先询问你加载磁盘版本还是覆盖，而不是静默覆盖。\n\n<details>\n<summary>查看技术细节（点击展开）</summary>\n\n每次保存都采用同步目录外的暂存文件 + 原子替换（Atomic Write），避免网盘客户端上传到写了一半的残缺文件；同时本机还保留最近 15 次自动快照供随时回滚。\n\n</details>\n",
    );
    write_file_in_vault(
        vault_root,
        &guide_dir.join("网盘同步与冲突处理指南.md"),
        sync_guide.as_bytes(),
    )?;
    Ok(())
}

pub fn now_ts() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn unique_temp_name(prefix: &str) -> String {
    format!(
        "{}{}-{}",
        prefix,
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    )
}

/// Stage `bytes` in a temp file inside `dir`, fsync it, then rename it onto
/// `target`. Returns Err (leaving no temp file behind) if creating or renaming fails.
fn staged_write(dir: &Path, prefix: &str, target: &Path, bytes: &[u8]) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("Create staging dir failed: {e}"))?;
    let tmp_path = dir.join(unique_temp_name(prefix));
    {
        let mut f =
            fs::File::create(&tmp_path).map_err(|e| format!("Create temp file failed: {e}"))?;
        f.write_all(bytes)
            .map_err(|e| format!("Write temp file failed: {e}"))?;
        f.sync_all()
            .map_err(|e| format!("Sync temp file failed: {e}"))?;
    }
    if let Err(err) = fs::rename(&tmp_path, target) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Atomic rename failed: {err}"));
    }
    Ok(())
}

/// Generic atomic write for files outside the synced vault (config, exports).
/// Attempts to stage in the app-data tmp dir first; falls back to the same
/// directory only when the rename crosses filesystems.
pub fn write_file_atomic(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target.parent().unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent).map_err(|e| format!("Create parent dir failed: {e}"))?;

    let app_tmp = app_data_dir().join("tmp");
    if staged_write(&app_tmp, "clip-tmp-", target, bytes).is_ok() {
        return Ok(());
    }
    staged_write(parent, ".clip-tmp-", target, bytes)
}

/// Atomic write for a file inside the synced vault. Temp files are staged
/// OUTSIDE the vault folder so cloud-drive clients never upload half-written
/// files or temporary `.clip-tmp-*` entries.
pub fn write_file_in_vault(vault_root: &Path, target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target.parent().unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent).map_err(|e| format!("Create parent dir failed: {e}"))?;

    // 1) App data tmp (never synced). Works when vault shares the same drive.
    let app_tmp = app_data_dir().join("tmp");
    if staged_write(&app_tmp, "clip-tmp-", target, bytes).is_ok() {
        return Ok(());
    }

    // 2) Hidden sibling staging dir of the vault (same volume, outside vault).
    if let (Some(vault_parent), Some(vault_name)) =
        (vault_root.parent(), vault_root.file_name().and_then(|n| n.to_str()))
    {
        let sibling = vault_parent.join(format!(".clip-staging-{}", vault_tag(vault_root)));
        let _ = vault_name;
        if staged_write(&sibling, "clip-tmp-", target, bytes).is_ok() {
            let _ = fs::remove_dir(&sibling);
            return Ok(());
        }
        let _ = fs::remove_dir(&sibling);
    }

    // 3) Last resort: same-directory temp (watcher ignores `.clip-tmp-*`).
    staged_write(parent, ".clip-tmp-", target, bytes)
}

fn write_note_target(
    vault_root: &Path,
    full_path: &Path,
    trashed: bool,
    bytes: &[u8],
) -> Result<(), String> {
    if trashed {
        write_file_atomic(full_path, bytes)
    } else {
        write_file_in_vault(vault_root, full_path, bytes)
    }
}

pub fn sanitize_rel_id(id: &str) -> Result<PathBuf, String> {
    let clean = id.replace('\\', "/");
    let p = Path::new(&clean);
    for comp in p.components() {
        match comp {
            Component::Normal(_) => {}
            _ => return Err("Invalid relative note path".to_string()),
        }
    }
    Ok(p.to_path_buf())
}

pub fn path_to_rel_id(vault_root: &Path, full_path: &Path) -> Option<String> {
    let rel = full_path.strip_prefix(vault_root).ok()?;
    let s = rel.to_string_lossy().replace('\\', "/");
    Some(s)
}

/// Core parser for any note file (vault or local trash). Backfills a stable
/// `id` into frontmatter the first time a legacy file is seen.
fn parse_note_at(
    vault_root: &Path,
    full_path: &Path,
    rel_id: &str,
    trashed: bool,
) -> Result<(NoteMeta, String, String), String> {
    let raw = fs::read_to_string(full_path)
        .map_err(|e| format!("Read note {} failed: {e}", rel_id))?;
    let metadata = fs::metadata(full_path)
        .map_err(|e| format!("Stat note {} failed: {e}", rel_id))?;

    let fs_mtime = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or_else(now_ts);
    let fs_ctime = metadata
        .created()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(fs_mtime);

    let fm = parse_frontmatter(&raw);
    let stable_id = match fm.id.clone() {
        Some(id) if is_valid_note_id(&id) => id,
        _ => {
            let new_id = generate_note_uuid();
            let patched = serialize_frontmatter(
                &new_id,
                fm.pinned,
                fm.created_at.unwrap_or(fs_ctime),
                fm.updated_at.unwrap_or(fs_mtime),
                &fm.body,
            );
            let _ = write_note_target(vault_root, full_path, trashed, patched.as_bytes());
            new_id
        }
    };

    let file_stem = full_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Untitled");

    let title = extract_title(&fm.body, file_stem);
    let tags = extract_tags(&fm.body);
    let wikilinks = extract_wikilinks(&fm.body);
    let thumbnail = extract_first_image(&fm.body);
    let (snippet, word_count) = build_snippet_and_word_count(&fm.body);

    let conflict_of = if trashed {
        None
    } else {
        detect_conflict_filename(file_stem)
    };
    let is_conflict = conflict_of.is_some();

    let folder = Path::new(rel_id)
        .parent()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();

    let meta = NoteMeta {
        id: stable_id,
        rel_path: rel_id.to_string(),
        title,
        folder,
        snippet,
        tags,
        wikilinks,
        thumbnail,
        pinned: fm.pinned,
        trashed,
        created_at: fm.created_at.unwrap_or(fs_ctime),
        updated_at: fm.updated_at.unwrap_or(fs_mtime),
        word_count,
        is_conflict,
        conflict_of,
    };

    Ok((meta, fm.body, raw))
}

/// Public helper for vault files. Legacy `.trash/...` paths are mapped to the
/// trashed form so older callers / tests keep working.
pub fn parse_note_file(
    vault_root: &Path,
    full_path: &Path,
) -> Result<(NoteMeta, String, String), String> {
    let rel_id = path_to_rel_id(vault_root, full_path)
        .ok_or_else(|| "File is outside vault".to_string())?;
    if let Some(stripped) = rel_id.strip_prefix(".trash/") {
        return parse_note_at(vault_root, full_path, stripped, true);
    }
    parse_note_at(vault_root, full_path, &rel_id, false)
}

/// Resolve a note reference to `(rel_path, trashed)`:
/// first by stable UUID in the index, then by legacy relative path.
pub fn resolve_note_locator(
    vault_root: &Path,
    db: &IndexDb,
    id: &str,
) -> Result<(String, bool), String> {
    if let Some(loc) = db.find_note_locator(id)? {
        return Ok(loc);
    }
    if let Ok(rel) = sanitize_rel_id(id) {
        let clean = rel.to_string_lossy().replace('\\', "/");
        if let Ok(Some(found_id)) = db.find_id_by_rel_path(&clean) {
            if let Some(loc) = db.find_note_locator(&found_id)? {
                return Ok(loc);
            }
        }
        if !clean.is_empty() && vault_root.join(&rel).is_file() {
            return Ok((clean, false));
        }
    }
    Err(format!("Note not found: {id}"))
}

fn note_full_path(vault_root: &Path, rel_path: &str, trashed: bool) -> Result<PathBuf, String> {
    let rel = sanitize_rel_id(rel_path)?;
    if trashed {
        Ok(trash_root_for(vault_root).join(rel))
    } else {
        Ok(vault_root.join(rel))
    }
}

/// Move any legacy in-vault `.trash/` contents into the local-only trash dir
/// so the synced vault no longer carries deletions.
fn migrate_legacy_trash(vault_root: &Path) {
    let legacy = vault_root.join(".trash");
    if !legacy.is_dir() {
        return;
    }
    let trash_root = trash_root_for(vault_root);
    for entry in WalkDir::new(&legacy).into_iter().filter_map(|e| e.ok()) {
        if !entry.file_type().is_file() {
            continue;
        }
        let p = entry.path();
        let Ok(rel) = p.strip_prefix(&legacy) else {
            continue;
        };
        let dest = trash_root.join(rel);
        if let Some(parent) = dest.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if fs::rename(p, &dest).is_err() && fs::copy(p, &dest).is_ok() {
            let _ = fs::remove_file(p);
        }
    }
    for entry in WalkDir::new(&legacy)
        .contents_first(true)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if entry.file_type().is_dir() {
            let _ = fs::remove_dir(entry.path());
        }
    }
}

pub fn rebuild_vault_index(vault_root: &Path, db: &mut IndexDb) -> Result<VaultSnapshot, String> {
    migrate_legacy_trash(vault_root);
    db.clear_notes()?;
    let mut folders = BTreeSet::new();

    for entry in WalkDir::new(vault_root).into_iter().filter_map(|e| e.ok()) {
        let p = entry.path();
        if let Some(rel) = path_to_rel_id(vault_root, p) {
            if rel.is_empty()
                || rel.starts_with(".trash")
                || rel.starts_with("assets")
                || rel.starts_with('.')
            {
                continue;
            }
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                if name.starts_with('.') {
                    continue;
                }
            }
            if p.is_dir() {
                folders.insert(rel);
                continue;
            }
        }
        if p.is_file() && p.extension().and_then(|s| s.to_str()) == Some("md") {
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                if name.starts_with(".clip-tmp-") {
                    continue;
                }
            }
            if let Some(rel_id) = path_to_rel_id(vault_root, p) {
                if let Ok((meta, body, _)) = parse_note_at(vault_root, p, &rel_id, false) {
                    let _ = db.upsert_note(&meta, &body);
                }
            }
        }
    }

    // Local-only trash notes are indexed from the app-data trash dir.
    let trash_root = trash_root_for(vault_root);
    if trash_root.exists() {
        for entry in WalkDir::new(&trash_root).into_iter().filter_map(|e| e.ok()) {
            let p = entry.path();
            if !p.is_file() || p.extension().and_then(|s| s.to_str()) != Some("md") {
                continue;
            }
            if let Ok(rel) = p.strip_prefix(&trash_root) {
                let rel_id = rel.to_string_lossy().replace('\\', "/");
                if let Ok((meta, body, _)) = parse_note_at(vault_root, p, &rel_id, true) {
                    let _ = db.upsert_note(&meta, &body);
                }
            }
        }
    }

    // Re-key snapshots saved by older builds (where id was the relative path).
    let _ = db.migrate_snapshot_keys();

    build_snapshot(vault_root, db, folders)
}

pub fn build_snapshot(
    vault_root: &Path,
    db: &IndexDb,
    extra_folders: BTreeSet<String>,
) -> Result<VaultSnapshot, String> {
    let notes = db.list_notes()?;
    let tags = db.aggregate_tags()?;

    let mut folder_set = extra_folders;
    for entry in WalkDir::new(vault_root).into_iter().filter_map(|e| e.ok()) {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        if let Some(rel) = path_to_rel_id(vault_root, p) {
            if rel.is_empty()
                || rel.starts_with(".trash")
                || rel.starts_with("assets")
                || rel.starts_with('.')
            {
                continue;
            }
            folder_set.insert(rel);
        }
    }

    let mut conflicts = Vec::new();
    for note in &notes {
        if note.is_conflict && !note.trashed {
            let conflict_path =
                vault_root.join(sanitize_rel_id(&note.rel_path).unwrap_or_default());
            let conflict_content = fs::read_to_string(&conflict_path)
                .map(|raw| parse_frontmatter(&raw).body)
                .unwrap_or_default();

            let original_match = note.conflict_of.as_ref().and_then(|base_stem| {
                notes.iter().find(|cand| {
                    !cand.is_conflict
                        && !cand.trashed
                        && cand.folder == note.folder
                        && Path::new(&cand.rel_path)
                            .file_stem()
                            .and_then(|s| s.to_str())
                            .map(|s| s.eq_ignore_ascii_case(base_stem))
                            .unwrap_or(false)
                })
            });

            let (original_id, original_content) = if let Some(orig) = original_match {
                let orig_path = vault_root.join(sanitize_rel_id(&orig.rel_path).unwrap_or_default());
                let body = fs::read_to_string(&orig_path)
                    .map(|raw| parse_frontmatter(&raw).body)
                    .ok();
                (Some(orig.id.clone()), body)
            } else {
                (None, None)
            };

            conflicts.push(ConflictPair {
                conflict_id: note.id.clone(),
                original_id,
                conflict_title: note.title.clone(),
                conflict_content,
                original_content,
            });
        }
    }

    Ok(VaultSnapshot {
        vault_path: vault_root.to_string_lossy().to_string(),
        notes,
        folders: folder_set.into_iter().collect(),
        tags,
        conflicts,
    })
}

pub fn read_note_detail(
    vault_root: &Path,
    db: &IndexDb,
    id: &str,
) -> Result<NoteDetail, String> {
    let (rel, trashed) = resolve_note_locator(vault_root, db, id)?;
    let full_path = note_full_path(vault_root, &rel, trashed)?;
    let (meta, content, raw_markdown) = parse_note_at(vault_root, &full_path, &rel, trashed)?;
    Ok(NoteDetail {
        meta,
        content,
        raw_markdown,
    })
}

pub fn sanitize_filename(name: &str) -> String {
    let invalid = ['<', '>', ':', '"', '/', '\\', '|', '?', '*'];
    let mut cleaned: String = name
        .trim()
        .chars()
        .map(|c| if invalid.contains(&c) || c.is_control() { '-' } else { c })
        .collect();
    cleaned = cleaned.trim_matches('.').trim().to_string();
    if cleaned.is_empty() {
        "无标题笔记".to_string()
    } else {
        cleaned
    }
}

pub fn unique_note_path(vault_root: &Path, folder: &str, base_title: &str) -> PathBuf {
    let safe_title = sanitize_filename(base_title);
    let dir = if folder.trim().is_empty() {
        vault_root.to_path_buf()
    } else {
        vault_root.join(sanitize_rel_id(folder).unwrap_or_default())
    };
    let mut candidate = dir.join(format!("{}.md", safe_title));
    let mut idx = 2;
    while candidate.exists() {
        candidate = dir.join(format!("{} {}.md", safe_title, idx));
        idx += 1;
    }
    candidate
}

pub fn create_note(
    vault_root: &Path,
    folder: &str,
    title: &str,
    initial_body: Option<&str>,
    db: &mut IndexDb,
    tracker: &mut SelfWriteTracker,
) -> Result<NoteDetail, String> {
    let safe_title = if title.trim().is_empty() {
        "无标题笔记"
    } else {
        title.trim()
    };
    let target_path = unique_note_path(vault_root, folder, safe_title);
    let now = now_ts();
    let body = initial_body
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("# {}\n\n", safe_title));
    let note_uuid = generate_note_uuid();
    let raw = serialize_frontmatter(&note_uuid, false, now, now, &body);

    tracker.mark(&target_path);
    write_file_in_vault(vault_root, &target_path, raw.as_bytes())?;
    tracker.mark(&target_path);
    let rel_id = path_to_rel_id(vault_root, &target_path)
        .ok_or_else(|| "Failed to resolve created note path".to_string())?;
    let (meta, parsed_body, raw_md) = parse_note_at(vault_root, &target_path, &rel_id, false)?;
    db.upsert_note(&meta, &parsed_body)?;
    db.record_snapshot(&meta.id, now, &parsed_body)?;

    Ok(NoteDetail {
        meta,
        content: parsed_body,
        raw_markdown: raw_md,
    })
}

/// Save a note's body. When `base_body` (the disk body this client last synced)
/// or `base_updated_at` is given and the file on disk was changed by someone
/// else (another device via cloud sync) since then, the save is rejected with
/// `save_conflict` instead of silently overwriting their edits.
/// Pass `force = true` to overwrite explicitly.
#[allow(clippy::too_many_arguments)]
pub fn save_note(
    vault_root: &Path,
    id: &str,
    body: &str,
    pinned: Option<bool>,
    base_updated_at: Option<i64>,
    base_body: Option<&str>,
    force: bool,
    db: &mut IndexDb,
    tracker: &mut SelfWriteTracker,
) -> Result<SaveNoteResult, String> {
    let (rel, trashed) = resolve_note_locator(vault_root, db, id)?;
    let full_path = note_full_path(vault_root, &rel, trashed)?;
    if !full_path.exists() {
        return Err(format!("Note does not exist: {id}"));
    }

    // parse_note_at backfills a stable id for legacy files if needed.
    let (_existing_meta, _existing_body, raw_after_backfill) =
        parse_note_at(vault_root, &full_path, &rel, trashed)?;
    let existing_fm = parse_frontmatter(&raw_after_backfill);
    let disk_updated = existing_fm.updated_at.unwrap_or(0);

    if !force && existing_fm.body != body {
        let external_changed = match base_body {
            // Body-based check is immune to same-second timestamp collisions.
            Some(base) => existing_fm.body != base,
            // Fallback for callers that only tracked the timestamp.
            None => base_updated_at
                .map(|base| disk_updated != base)
                .unwrap_or(false),
        };
        if external_changed {
            let (meta, content, raw_md) = parse_note_at(vault_root, &full_path, &rel, trashed)?;
            return Ok(SaveNoteResult {
                detail: NoteDetail {
                    meta,
                    content: content.clone(),
                    raw_markdown: raw_md,
                },
                save_conflict: Some(SaveConflict {
                    disk_body: content,
                    disk_updated_at: disk_updated,
                }),
            });
        }
    }

    let now = now_ts();
    let created = existing_fm.created_at.unwrap_or(now);
    let is_pinned = pinned.unwrap_or(existing_fm.pinned);
    let note_id = existing_fm
        .id
        .clone()
        .filter(|i| is_valid_note_id(i))
        .unwrap_or_else(generate_note_uuid);
    let raw = serialize_frontmatter(&note_id, is_pinned, created, now, body);

    tracker.mark(&full_path);
    write_note_target(vault_root, &full_path, trashed, raw.as_bytes())?;
    tracker.mark(&full_path);
    let (meta, parsed_body, raw_md) = parse_note_at(vault_root, &full_path, &rel, trashed)?;
    db.upsert_note(&meta, &parsed_body)?;
    db.record_snapshot(&meta.id, now, &parsed_body)?;

    Ok(SaveNoteResult {
        detail: NoteDetail {
            meta,
            content: parsed_body,
            raw_markdown: raw_md,
        },
        save_conflict: None,
    })
}

pub fn rename_or_move_note(
    vault_root: &Path,
    id: &str,
    new_title: Option<&str>,
    new_folder: Option<&str>,
    db: &mut IndexDb,
    tracker: &mut SelfWriteTracker,
) -> Result<NoteDetail, String> {
    let (old_rel, trashed) = resolve_note_locator(vault_root, db, id)?;
    if trashed {
        return Err("回收站中的笔记需先恢复再重命名".to_string());
    }
    let old_rel_path = sanitize_rel_id(&old_rel)?;
    let old_path = vault_root.join(&old_rel_path);
    if !old_path.exists() {
        return Err(format!("Note not found: {id}"));
    }

    let (old_meta, old_body, _) = parse_note_at(vault_root, &old_path, &old_rel, false)?;
    let old_stem = old_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&old_meta.title)
        .to_string();

    let target_folder = new_folder.unwrap_or(&old_meta.folder);
    let target_title = new_title.unwrap_or(&old_stem);
    let new_path = unique_note_path(vault_root, target_folder, target_title);

    if normalize_cmp_path(&old_path) == normalize_cmp_path(&new_path) {
        return read_note_detail(vault_root, db, id);
    }

    if let Some(parent) = new_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Create dest folder failed: {e}"))?;
    }

    // Update H1 heading if title changed and note starts with `# old_stem`
    let mut updated_body = old_body.clone();
    let final_stem = new_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(target_title)
        .to_string();

    if new_title.is_some() {
        let mut lines: Vec<String> = updated_body.lines().map(|l| l.to_string()).collect();
        if let Some(first) = lines.first_mut() {
            if first.starts_with("# ") {
                *first = format!("# {}", target_title.trim());
                updated_body = lines.join("\n");
                if old_body.ends_with('\n') {
                    updated_body.push('\n');
                }
            }
        }
    }

    let existing_raw = fs::read_to_string(&old_path).unwrap_or_default();
    let fm = parse_frontmatter(&existing_raw);
    let now = now_ts();
    // Stable identity is preserved across rename / move.
    let note_id = fm
        .id
        .clone()
        .filter(|i| is_valid_note_id(i))
        .unwrap_or_else(|| old_meta.id.clone());
    let raw = serialize_frontmatter(
        &note_id,
        fm.pinned,
        fm.created_at.unwrap_or(now),
        now,
        &updated_body,
    );

    tracker.mark(&old_path);
    tracker.mark(&new_path);
    write_file_in_vault(vault_root, &new_path, raw.as_bytes())?;
    tracker.mark(&new_path);
    tracker.mark(&old_path);
    let _ = fs::remove_file(&old_path);

    // Rewrite [[old_stem]] -> [[final_stem]] across vault notes
    if old_stem != final_stem {
        let all_notes = db.list_notes()?;
        for n in all_notes {
            if n.trashed || n.rel_path == old_rel {
                // Skip trashed notes and the stale row of the note being renamed.
                continue;
            }
            if let Ok(rel) = sanitize_rel_id(&n.rel_path) {
                let p = vault_root.join(rel);
                if !p.exists() {
                    continue;
                }
                if let Ok(raw_other) = fs::read_to_string(&p) {
                    let other_fm = parse_frontmatter(&raw_other);
                    let (rewritten, changed) =
                        rewrite_wikilinks(&other_fm.body, &old_stem, &final_stem);
                    if changed {
                        let new_raw = serialize_frontmatter(
                            &n.id,
                            other_fm.pinned,
                            other_fm.created_at.unwrap_or(now),
                            other_fm.updated_at.unwrap_or(now),
                            &rewritten,
                        );
                        tracker.mark(&p);
                        if write_file_in_vault(vault_root, &p, new_raw.as_bytes()).is_ok() {
                            if let Some(rel_id) = path_to_rel_id(vault_root, &p) {
                                if let Ok((m, b, _)) =
                                    parse_note_at(vault_root, &p, &rel_id, false)
                                {
                                    let _ = db.upsert_note(&m, &b);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let new_rel = path_to_rel_id(vault_root, &new_path)
        .ok_or_else(|| "Failed to resolve renamed note path".to_string())?;
    let (new_meta, parsed_body, raw_md) = parse_note_at(vault_root, &new_path, &new_rel, false)?;
    db.upsert_note(&new_meta, &parsed_body)?;

    Ok(NoteDetail {
        meta: new_meta,
        content: parsed_body,
        raw_markdown: raw_md,
    })
}

/// Move a file between directories. `fs::rename` fails on Windows when source
/// and destination are on different drives (vault on D:, local trash in
/// AppData on C:), so fall back to copy + delete for cross-volume moves.
fn move_file_cross_volume(src: &Path, dst: &Path) -> Result<(), String> {
    match fs::rename(src, dst) {
        Ok(()) => return Ok(()),
        Err(rename_err) => {
            if let Err(copy_err) = fs::copy(src, dst) {
                let _ = fs::remove_file(dst);
                return Err(format!("{rename_err}; copy fallback failed: {copy_err}"));
            }
            if let Err(remove_err) = fs::remove_file(src) {
                let _ = fs::remove_file(dst);
                return Err(format!("removed source failed after copy: {remove_err}"));
            }
            Ok(())
        }
    }
}

/// Move a note to the local-only recycle bin (never enters the synced vault).
/// If the note is already in the trash, this deletes it permanently.
pub fn trash_note(
    vault_root: &Path,
    id: &str,
    db: &mut IndexDb,
    tracker: &mut SelfWriteTracker,
) -> Result<(), String> {
    let (rel, trashed) = resolve_note_locator(vault_root, db, id)?;
    let rel_path = sanitize_rel_id(&rel)?;

    if trashed {
        let full_path = trash_root_for(vault_root).join(&rel_path);
        if full_path.exists() {
            tracker.mark(&full_path);
            fs::remove_file(&full_path).map_err(|e| format!("Delete note failed: {e}"))?;
        }
        db.remove_note(id)?;
        return Ok(());
    }

    let full_path = vault_root.join(&rel_path);
    if !full_path.exists() {
        db.remove_note(id)?;
        return Ok(());
    }

    let trash_root = trash_root_for(vault_root);
    let trash_target = trash_root.join(&rel_path);
    if let Some(parent) = trash_target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Create trash subdir failed: {e}"))?;
    }
    let final_target = if trash_target.exists() {
        let stem = trash_target
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("note");
        trash_target.with_file_name(format!("{}_{}.md", stem, now_ts()))
    } else {
        trash_target.clone()
    };

    tracker.mark(&full_path);
    tracker.mark(&trash_target);
    move_file_cross_volume(&full_path, &final_target)
        .map_err(|e| format!("Move to trash failed: {e}"))?;
    tracker.mark(&final_target);

    let trash_rel = final_target
        .strip_prefix(&trash_root)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or(rel);
    if let Ok((meta, body, _)) = parse_note_at(vault_root, &final_target, &trash_rel, true) {
        db.upsert_note(&meta, &body)?;
    }
    Ok(())
}

pub fn restore_note(
    vault_root: &Path,
    id: &str,
    db: &mut IndexDb,
    tracker: &mut SelfWriteTracker,
) -> Result<String, String> {
    let (rel, trashed) = resolve_note_locator(vault_root, db, id)?;
    if !trashed {
        return Ok(id.to_string());
    }
    let rel_path = sanitize_rel_id(&rel)?;
    let trash_root = trash_root_for(vault_root);
    let full_path = trash_root.join(&rel_path);
    if !full_path.exists() {
        return Err("Trashed file not found".to_string());
    }

    let mut dest_path = vault_root.join(&rel_path);
    if dest_path.exists() {
        let stem = dest_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("恢复笔记");
        let parent = dest_path.parent().unwrap_or(vault_root);
        let rel_folder = path_to_rel_id(vault_root, parent).unwrap_or_default();
        dest_path = unique_note_path(vault_root, &rel_folder, stem);
    }
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Create restore dir failed: {e}"))?;
    }

    tracker.mark(&full_path);
    tracker.mark(&dest_path);
    move_file_cross_volume(&full_path, &dest_path)
        .map_err(|e| format!("Restore note failed: {e}"))?;
    let new_rel = path_to_rel_id(vault_root, &dest_path)
        .ok_or_else(|| "Failed to resolve restored note path".to_string())?;
    let (meta, body, _) = parse_note_at(vault_root, &dest_path, &new_rel, false)?;
    db.upsert_note(&meta, &body)?;
    Ok(meta.id)
}

pub fn empty_trash(
    vault_root: &Path,
    db: &mut IndexDb,
    tracker: &mut SelfWriteTracker,
) -> Result<usize, String> {
    let trash_root = trash_root_for(vault_root);
    let mut removed = 0usize;
    if trash_root.exists() {
        for entry in WalkDir::new(&trash_root)
            .contents_first(true)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            let path = entry.path();
            if entry.file_type().is_file() {
                tracker.mark(path);
                fs::remove_file(path).map_err(|e| format!("Delete trashed file failed: {e}"))?;
                removed += 1;
            } else if entry.file_type().is_dir() {
                let _ = fs::remove_dir(path);
            }
        }
    }

    let trashed_ids: Vec<String> = db
        .list_notes()?
        .into_iter()
        .filter(|n| n.trashed)
        .map(|n| n.id)
        .collect();
    for id in trashed_ids {
        db.remove_note(&id)?;
    }

    Ok(removed)
}

pub fn create_folder(vault_root: &Path, folder_path: &str) -> Result<(), String> {
    let rel = sanitize_rel_id(folder_path)?;
    let target = vault_root.join(rel);
    fs::create_dir_all(&target).map_err(|e| format!("Create folder failed: {e}"))
}

/// Remove empty directories from `start` upwards, stopping at `vault_root`.
fn prune_empty_dirs(vault_root: &Path, start: &Path) {
    let mut cur = Some(start);
    while let Some(p) = cur {
        if p == vault_root || !p.starts_with(vault_root) {
            break;
        }
        if fs::remove_dir(p).is_err() {
            break;
        }
        cur = p.parent();
    }
}

/// Rename / move a folder (including nested folders and all notes inside).
/// Returns the refreshed snapshot after rebuilding the index.
pub fn rename_folder(
    vault_root: &Path,
    old_folder: &str,
    new_folder: &str,
    db: &mut IndexDb,
    tracker: &mut SelfWriteTracker,
) -> Result<VaultSnapshot, String> {
    let old_rel = sanitize_rel_id(old_folder)?;
    let new_rel = sanitize_rel_id(new_folder)?;
    let old_clean = old_rel.to_string_lossy().replace('\\', "/");
    let new_clean = new_rel.to_string_lossy().replace('\\', "/");
    if old_clean.is_empty() || new_clean.is_empty() {
        return Err("文件夹名称无效".to_string());
    }
    if old_clean == new_clean {
        return rebuild_vault_index(vault_root, db);
    }
    if new_clean.starts_with(&format!("{}/", old_clean)) {
        return Err("不能把文件夹移动到它自己内部".to_string());
    }
    let old_path = vault_root.join(&old_rel);
    let new_path = vault_root.join(&new_rel);
    if !old_path.is_dir() {
        return Err("要重命名的文件夹不存在".to_string());
    }
    if new_path.exists() {
        return Err("目标文件夹已存在".to_string());
    }

    // Track all markdown files under the folder so the watcher ignores our own move.
    let moved: Vec<(PathBuf, PathBuf)> = WalkDir::new(&old_path)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| {
            e.file_type().is_file()
                && e.path().extension().and_then(|s| s.to_str()) == Some("md")
        })
        .filter_map(|e| {
            let rel = e.path().strip_prefix(&old_path).ok()?;
            Some((e.path().to_path_buf(), new_path.join(rel)))
        })
        .collect();

    for (from, to) in &moved {
        tracker.mark(from);
        tracker.mark(to);
    }
    if let Some(parent) = new_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目标文件夹失败：{e}"))?;
    }
    fs::rename(&old_path, &new_path).map_err(|e| format!("重命名文件夹失败：{e}"))?;
    for (from, to) in &moved {
        tracker.mark(from);
        tracker.mark(to);
    }
    if let Some(parent) = old_path.parent() {
        prune_empty_dirs(vault_root, parent);
    }
    rebuild_vault_index(vault_root, db)
}

/// Delete a folder: all Markdown notes inside are moved to the local trash
/// (recoverable), then the now-empty directory tree is removed.
pub fn delete_folder(
    vault_root: &Path,
    folder: &str,
    db: &mut IndexDb,
    tracker: &mut SelfWriteTracker,
) -> Result<VaultSnapshot, String> {
    let rel = sanitize_rel_id(folder)?;
    let clean = rel.to_string_lossy().replace('\\', "/");
    if clean.is_empty() {
        return Err("无法删除根目录".to_string());
    }
    let dir_path = vault_root.join(&rel);
    if !dir_path.is_dir() {
        return Err("要删除的文件夹不存在".to_string());
    }

    let note_files: Vec<PathBuf> = WalkDir::new(&dir_path)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| {
            e.file_type().is_file()
                && e.path()
                    .extension()
                    .and_then(|s| s.to_str())
                    .map(|ext| ext.eq_ignore_ascii_case("md"))
                    .unwrap_or(false)
        })
        .map(|e| e.path().to_path_buf())
        .collect();
    for file in &note_files {
        let rel_note =
            path_to_rel_id(vault_root, file).ok_or_else(|| "无法解析笔记路径".to_string())?;
        trash_note(vault_root, &rel_note, db, tracker)?;
    }

    // 笔记移入回收站后直接删除整个文件夹（包含可能残留的隐藏文件/非 md 资源）。
    // Windows 下 OneDrive/安全软件可能短暂占用，失败时短暂重试并明确报错，避免“提示已删除但文件夹还在”。
    if dir_path.exists() {
        let mut last_err: Option<String> = None;
        for attempt in 0..3 {
            match fs::remove_dir_all(&dir_path) {
                Ok(()) => break,
                Err(e) => {
                    if !dir_path.exists() {
                        break;
                    }
                    last_err = Some(e.to_string());
                    if attempt < 2 {
                        std::thread::sleep(std::time::Duration::from_millis(120));
                    }
                }
            }
        }
        if dir_path.exists() {
            return Err(format!(
                "删除文件夹失败：{}",
                last_err.unwrap_or_else(|| "文件夹仍被占用".to_string())
            ));
        }
    }
    if let Some(parent) = dir_path.parent() {
        prune_empty_dirs(vault_root, parent);
    }
    rebuild_vault_index(vault_root, db)
}

/// Save a pasted image under `assets/<content-hash>.<ext>`. Content-addressed
/// names mean two devices pasting the same picture (or racing uploads) resolve
/// to the same immutable file instead of overwriting each other.
pub fn save_image_asset(
    vault_root: &Path,
    data_base64: &str,
    ext: &str,
    tracker: &mut SelfWriteTracker,
) -> Result<(String, String), String> {
    let clean_b64 = data_base64
        .split_once(',')
        .map(|(_, b)| b)
        .unwrap_or(data_base64);
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(clean_b64.trim())
        .map_err(|e| format!("Invalid base64 image: {e}"))?;

    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    let digest = format!("{:x}", hasher.finalize());
    let path_hash = &digest[..24];
    let safe_ext = ext
        .trim_start_matches('.')
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .to_lowercase();
    let final_ext = if safe_ext.is_empty() { "png" } else { &safe_ext };

    let rel_asset = format!("assets/{}.{}", path_hash, final_ext);
    let full_path = vault_root.join(&rel_asset);
    if !full_path.exists() {
        tracker.mark(&full_path);
        write_file_in_vault(vault_root, &full_path, &bytes)?;
        tracker.mark(&full_path);
    }

    Ok((rel_asset, full_path.to_string_lossy().to_string()))
}

pub fn resolve_conflict(
    vault_root: &Path,
    conflict_id: &str,
    original_id: Option<&str>,
    resolution: &str,
    merged_body: Option<&str>,
    db: &mut IndexDb,
    tracker: &mut SelfWriteTracker,
) -> Result<(), String> {
    let (conflict_rel, conflict_trashed) = resolve_note_locator(vault_root, db, conflict_id)?;
    let conflict_path = note_full_path(vault_root, &conflict_rel, conflict_trashed)?;

    match resolution {
        "keep_original" => {
            if conflict_path.exists() || db.find_note_locator(conflict_id)?.is_some() {
                trash_note(vault_root, conflict_id, db, tracker)?;
            }
        }
        "keep_conflict" => {
            if let Some(orig_id) = original_id {
                let conflict_raw = fs::read_to_string(&conflict_path)
                    .map_err(|e| format!("Read conflict note failed: {e}"))?;
                let fm = parse_frontmatter(&conflict_raw);
                save_note(vault_root, orig_id, &fm.body, None, None, None, true, db, tracker)?;
                trash_note(vault_root, conflict_id, db, tracker)?;
            } else {
                // No matching original: rename conflict file by stripping conflict suffix
                let stem = Path::new(&conflict_rel)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("note");
                let clean_title = detect_conflict_filename(stem).unwrap_or_else(|| stem.to_string());
                rename_or_move_note(vault_root, conflict_id, Some(&clean_title), None, db, tracker)?;
            }
        }
        "save_merged" => {
            let body = merged_body.ok_or_else(|| "Missing merged content".to_string())?;
            if let Some(orig_id) = original_id {
                save_note(vault_root, orig_id, body, None, None, None, true, db, tracker)?;
                if conflict_path.exists() {
                    trash_note(vault_root, conflict_id, db, tracker)?;
                }
            } else {
                save_note(vault_root, conflict_id, body, None, None, None, true, db, tracker)?;
                let stem = Path::new(&conflict_rel)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("note");
                if let Some(clean_title) = detect_conflict_filename(stem) {
                    rename_or_move_note(vault_root, conflict_id, Some(&clean_title), None, db, tracker)?;
                }
            }
        }
        _ => return Err("Unknown conflict resolution action".to_string()),
    }

    Ok(())
}

/// Reveal a note's file in the system file manager (Explorer / Finder).
pub fn reveal_note_in_folder(
    vault_root: &Path,
    db: &IndexDb,
    id: &str,
) -> Result<(), String> {
    let (rel, trashed) = resolve_note_locator(vault_root, db, id)?;
    let full_path = note_full_path(vault_root, &rel, trashed)?;
    if !full_path.exists() {
        return Err("笔记文件不存在".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        // `note_full_path` joins the vault root with a `/`-separated relative id,
        // which can leave mixed separators (`D:\vault\sub/note.md`). Explorer's
        // `/select,` only resolves native `\` paths, so rebuild it from components.
        let native_path: PathBuf = full_path.components().collect();
        // Explorer parses `/select,<path>` as one token and needs the path quoted
        // when it contains spaces (e.g. `AI Coding\...`). Going through `.arg()`
        // would make Rust quote the ENTIRE `/select,...` string instead, which
        // Explorer ignores — so build the raw command line ourselves.
        let arg = format!("/select,\"{}\"", native_path.to_string_lossy());
        std::process::Command::new("explorer")
            .raw_arg(arg)
            .spawn()
            .map_err(|e| format!("打开资源管理器失败：{e}"))?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(&full_path)
            .spawn()
            .map_err(|e| format!("打开访达失败：{e}"))?;
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let dir = full_path.parent().unwrap_or(vault_root);
        std::process::Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("打开文件夹失败：{e}"))?;
        Ok(())
    }
}

pub fn export_markdown_bundle(
    vault_root: &Path,
    db: &IndexDb,
    note_id: &str,
    dest_dir: &Path,
) -> Result<String, String> {
    let (rel, trashed) = resolve_note_locator(vault_root, db, note_id)?;
    let full_path = note_full_path(vault_root, &rel, trashed)?;
    let (meta, body, _) = parse_note_at(vault_root, &full_path, &rel, trashed)?;

    let bundle_dir = dest_dir.join(sanitize_filename(&meta.title));
    fs::create_dir_all(&bundle_dir).map_err(|e| format!("Create export dir failed: {e}"))?;

    let asset_re = regex::Regex::new(r"!\[([^\]]*)\]\(([^)\s]+)\)").unwrap();
    let mut exported_body = body.clone();
    let assets_out = bundle_dir.join("assets");

    for cap in asset_re.captures_iter(&body) {
        if let Some(path_match) = cap.get(2) {
            let rel_img = path_match.as_str();
            if rel_img.starts_with("http://") || rel_img.starts_with("https://") {
                continue;
            }
            let normalized = rel_img.trim_start_matches("../").trim_start_matches("./");
            let src_img = vault_root.join(normalized);
            if src_img.exists() {
                fs::create_dir_all(&assets_out)
                    .map_err(|e| format!("Create export assets dir failed: {e}"))?;
                if let Some(fname) = src_img.file_name() {
                    let dst_img = assets_out.join(fname);
                    let _ = fs::copy(&src_img, &dst_img);
                    let new_rel = format!("assets/{}", fname.to_string_lossy());
                    exported_body = exported_body.replace(rel_img, &new_rel);
                }
            }
        }
    }

    let out_md = bundle_dir.join(format!("{}.md", sanitize_filename(&meta.title)));
    write_file_atomic(&out_md, exported_body.as_bytes())?;
    Ok(bundle_dir.to_string_lossy().to_string())
}

/// 直接导出单个 Markdown 文件（适用于不含本地图片附件的笔记）。
pub fn export_note_markdown_file(
    vault_root: &Path,
    db: &IndexDb,
    note_id: &str,
    output_path: &Path,
) -> Result<(), String> {
    let (rel, trashed) = resolve_note_locator(vault_root, db, note_id)?;
    let full_path = note_full_path(vault_root, &rel, trashed)?;
    let (_meta, body, _) = parse_note_at(vault_root, &full_path, &rel, trashed)?;
    write_file_atomic(output_path, body.as_bytes())
}

/// 导出 Word (.docx) 文档，本地图片会嵌入文档内部。
pub fn export_note_docx(
    vault_root: &Path,
    db: &IndexDb,
    note_id: &str,
    output_path: &Path,
) -> Result<(), String> {
    let (rel, trashed) = resolve_note_locator(vault_root, db, note_id)?;
    let full_path = note_full_path(vault_root, &rel, trashed)?;
    let (meta, body, _) = parse_note_at(vault_root, &full_path, &rel, trashed)?;
    let bytes = crate::docx::build_docx(vault_root, &meta.title, &body)?;
    write_file_atomic(output_path, &bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fresh_test_vault(name: &str) -> (PathBuf, PathBuf, PathBuf) {
        let root = std::env::temp_dir().join(name);
        let _ = fs::remove_dir_all(&root);
        let db_path = root.join(".local_idx.db");
        let vault_dir = root.join("vault");
        fs::create_dir_all(&vault_dir).unwrap();
        fs::create_dir_all(vault_dir.join("assets")).unwrap();
        (root, db_path, vault_dir)
    }

    #[test]
    fn rename_updates_wikilinks_and_conflict_resolves_cleanly() {
        let (root, db_path, vault_dir) = fresh_test_vault("clip_vault_e2e_test");

        let mut db = IndexDb::open(&db_path).unwrap();
        let mut tracker = SelfWriteTracker::new();

        let target = create_note(&vault_dir, "", "旧计划", None, &mut db, &mut tracker).unwrap();
        let source = create_note(
            &vault_dir,
            "",
            "索引页",
            Some("# 索引页\n\n关联：[[旧计划]]\n"),
            &mut db,
            &mut tracker,
        )
        .unwrap();
        let target_uuid = target.meta.id.clone();
        assert!(is_valid_note_id(&target_uuid));
        assert!(target_uuid != target.meta.rel_path);

        let renamed = rename_or_move_note(
            &vault_dir,
            &target_uuid,
            Some("新计划"),
            None,
            &mut db,
            &mut tracker,
        )
        .unwrap();
        assert_eq!(renamed.meta.title, "新计划");
        assert_eq!(renamed.meta.id, target_uuid, "id must survive rename");
        assert_eq!(renamed.meta.rel_path, "新计划.md");

        let source_after = read_note_detail(&vault_dir, &db, &source.meta.id).unwrap();
        assert!(source_after.content.contains("[[新计划]]"));

        // Simulate cloud conflict copy: gets its own uuid, conflicts with original
        let conflict_path = vault_dir.join("新计划 (冲突副本 2026-12-18).md");
        write_file_in_vault(
            &vault_dir,
            &conflict_path,
            "# 新计划\n\n云端内容\n".as_bytes(),
        )
        .unwrap();
        let snap = rebuild_vault_index(&vault_dir, &mut db).unwrap();
        assert_eq!(snap.conflicts.len(), 1);
        assert_eq!(snap.conflicts[0].original_id.as_deref(), Some(target_uuid.as_str()));

        resolve_conflict(
            &vault_dir,
            &snap.conflicts[0].conflict_id,
            snap.conflicts[0].original_id.as_deref(),
            "keep_conflict",
            None,
            &mut db,
            &mut tracker,
        )
        .unwrap();

        let merged_detail = read_note_detail(&vault_dir, &db, &target_uuid).unwrap();
        assert!(merged_detail.content.contains("云端内容"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn folder_rename_and_delete_moves_notes_to_trash() {
        let (root, db_path, vault_dir) = fresh_test_vault("clip_folder_ops_test");

        let mut db = IndexDb::open(&db_path).unwrap();
        let mut tracker = SelfWriteTracker::new();

        create_folder(&vault_dir, "工作/周报").unwrap();
        let note =
            create_note(&vault_dir, "工作/周报", "周报一", None, &mut db, &mut tracker).unwrap();
        assert_eq!(note.meta.folder, "工作/周报");
        let note_uuid = note.meta.id.clone();

        let snap = rebuild_vault_index(&vault_dir, &mut db).unwrap();
        assert!(snap.folders.contains(&"工作/周报".to_string()));

        let snap =
            rename_folder(&vault_dir, "工作/周报", "工作/月报", &mut db, &mut tracker).unwrap();
        assert!(snap.folders.contains(&"工作/月报".to_string()));
        assert!(!snap.folders.iter().any(|f| f == "工作/周报"));
        assert!(snap
            .notes
            .iter()
            .any(|n| n.id == note_uuid && n.rel_path == "工作/月报/周报一.md" && n.folder == "工作/月报"));

        // Existing target folder is rejected
        create_folder(&vault_dir, "归档").unwrap();
        assert!(rename_folder(&vault_dir, "工作/月报", "归档", &mut db, &mut tracker).is_err());

        let snap = delete_folder(&vault_dir, "工作/月报", &mut db, &mut tracker).unwrap();
        assert!(!snap.folders.iter().any(|f| f.starts_with("工作")));
        assert!(snap
            .notes
            .iter()
            .any(|n| n.trashed && n.title == "周报一" && n.id == note_uuid));
        // Deleted notes live in the local trash, not inside the synced vault.
        assert!(!vault_dir.join("工作/月报/周报一.md").exists());
        assert!(!vault_dir.join(".trash").join("工作/月报/周报一.md").exists());
        assert!(trash_root_for(&vault_dir).join("工作/月报/周报一.md").exists());

        // Restore keeps the same stable id
        let restored_id =
            restore_note(&vault_dir, &note_uuid, &mut db, &mut tracker).unwrap();
        assert_eq!(restored_id, note_uuid);
        assert!(vault_dir.join("工作/月报/周报一.md").exists());

        let _ = fs::remove_dir_all(trash_root_for(&vault_dir));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn save_detects_external_device_change() {
        let (root, db_path, vault_dir) = fresh_test_vault("clip_save_conflict_test");
        let mut db = IndexDb::open(&db_path).unwrap();
        let mut tracker = SelfWriteTracker::new();

        let created = create_note(&vault_dir, "", "同步笔记", None, &mut db, &mut tracker).unwrap();
        let id = created.meta.id.clone();
        let base = created.meta.updated_at;

        // Another device writes directly to disk with a newer timestamp.
        let disk_path = vault_dir.join("同步笔记.md");
        let remote = serialize_frontmatter(
            &id,
            false,
            base,
            base + 5,
            "# 同步笔记\n\n另一台设备的修改\n",
        );
        fs::write(&disk_path, remote).unwrap();

        // Local save without force must be rejected with the disk body.
        let res = save_note(
            &vault_dir,
            &id,
            "# 同步笔记\n\n本机改动\n",
            None,
            Some(base),
            None,
            false,
            &mut db,
            &mut tracker,
        )
        .unwrap();
        assert!(res.save_conflict.is_some());
        assert!(res.save_conflict.as_ref().unwrap().disk_body.contains("另一台设备"));
        // Disk unchanged
        assert!(fs::read_to_string(&disk_path).unwrap().contains("另一台设备"));

        // Forced save overwrites.
        let forced = save_note(
            &vault_dir,
            &id,
            "# 同步笔记\n\n本机改动\n",
            None,
            Some(base),
            None,
            true,
            &mut db,
            &mut tracker,
        )
        .unwrap();
        assert!(forced.save_conflict.is_none());
        assert!(fs::read_to_string(&disk_path).unwrap().contains("本机改动"));

        // Content-based detection also catches edits made within the same second.
        let base_body = format!("# 同步笔记\n\n本机改动\n");
        let same_second_remote = serialize_frontmatter(
            &id,
            false,
            base,
            base,
            "# 同步笔记\n\n同一秒内另一台设备的改动\n",
        );
        fs::write(&disk_path, same_second_remote).unwrap();
        let res2 = save_note(
            &vault_dir,
            &id,
            "# 同步笔记\n\n第二次本机改动\n",
            None,
            Some(base),
            Some(&base_body),
            false,
            &mut db,
            &mut tracker,
        )
        .unwrap();
        assert!(res2.save_conflict.is_some());
        assert!(res2.save_conflict.as_ref().unwrap().disk_body.contains("同一秒"));

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(trash_root_for(&vault_dir));
    }
}
