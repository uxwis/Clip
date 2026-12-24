use crate::db::IndexDb;
use crate::models::ExternalChangeEvent;
use crate::vault::{
    build_snapshot, parse_note_file, path_to_rel_id, SelfWriteTracker,
};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

pub struct VaultWatcherHandle {
    _watcher: RecommendedWatcher,
    _stop_tx: std::sync::mpsc::Sender<()>,
}

pub fn start_vault_watcher(
    app: AppHandle,
    vault_root: PathBuf,
    db: Arc<Mutex<IndexDb>>,
    tracker: Arc<Mutex<SelfWriteTracker>>,
) -> Result<VaultWatcherHandle, String> {
    let (fs_tx, fs_rx) = std::sync::mpsc::channel::<notify::Result<Event>>();
    let (stop_tx, stop_rx) = std::sync::mpsc::channel::<()>();

    let mut watcher = notify::recommended_watcher(move |res| {
        let _ = fs_tx.send(res);
    })
    .map_err(|e| format!("Init file watcher failed: {e}"))?;

    watcher
        .watch(&vault_root, RecursiveMode::Recursive)
        .map_err(|e| format!("Watch vault failed: {e}"))?;

    std::thread::spawn(move || {
        let mut pending_paths: BTreeSet<PathBuf> = BTreeSet::new();
        let mut last_event_time: Option<Instant> = None;

        loop {
            if stop_rx.try_recv().is_ok() {
                break;
            }

            match fs_rx.recv_timeout(Duration::from_millis(120)) {
                Ok(Ok(event)) => {
                    match event.kind {
                        EventKind::Access(_) => continue,
                        _ => {}
                    }
                    for path in event.paths {
                        if should_ignore_path(&vault_root, &path) {
                            continue;
                        }
                        if let Ok(mut guard) = tracker.lock() {
                            if guard.is_recent(&path) {
                                continue;
                            }
                        }
                        pending_paths.insert(path);
                        last_event_time = Some(Instant::now());
                    }
                }
                Ok(Err(_)) => {}
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            }

            if let Some(t) = last_event_time {
                if t.elapsed() >= Duration::from_millis(350) && !pending_paths.is_empty() {
                    let batch: Vec<PathBuf> = pending_paths.iter().cloned().collect();
                    pending_paths.clear();
                    last_event_time = None;

                    let mut changed_ids = Vec::new();
                    if let Ok(mut db_guard) = db.lock() {
                        for p in &batch {
                            if p.extension().and_then(|s| s.to_str()) == Some("md") {
                                if let Some(rel) = path_to_rel_id(&vault_root, p) {
                                    if p.exists() {
                                        if let Ok((meta, body, _)) = parse_note_file(&vault_root, p)
                                        {
                                            let _ = db_guard.upsert_note(&meta, &body);
                                            // Report stable UUIDs so the UI can match the open note.
                                            changed_ids.push(meta.id);
                                        }
                                    } else {
                                        // File deleted / moved away by another device: resolve the
                                        // UUID from the index before dropping the row.
                                        if let Ok(Some(old_id)) =
                                            db_guard.find_id_by_rel_path(&rel)
                                        {
                                            let _ = db_guard.remove_note(&old_id);
                                            changed_ids.push(old_id);
                                        }
                                    }
                                }
                            }
                        }

                        if !changed_ids.is_empty() {
                            if let Ok(snapshot) =
                                build_snapshot(&vault_root, &db_guard, BTreeSet::new())
                            {
                                let payload = ExternalChangeEvent {
                                    kind: "external_sync".to_string(),
                                    changed_ids,
                                    snapshot,
                                };
                                let _ = app.emit("vault:updated", payload);
                            }
                        }
                    }
                }
            }
        }
    });

    Ok(VaultWatcherHandle {
        _watcher: watcher,
        _stop_tx: stop_tx,
    })
}

fn should_ignore_path(vault_root: &Path, path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return true;
    };
    if name.starts_with(".clip-tmp-") || name.starts_with(".DS_Store") || name.ends_with(".tmp") {
        return true;
    }
    if let Some(rel) = path_to_rel_id(vault_root, path) {
        if rel.starts_with("assets/") || rel.starts_with(".trash/") {
            return true;
        }
    }
    // Our own staging/temp dirs (should never live inside the vault, but be safe).
    if path
        .components()
        .any(|c| matches!(c, std::path::Component::Normal(s) if s.to_string_lossy().starts_with(".clip-staging-")))
    {
        return true;
    }
    false
}
