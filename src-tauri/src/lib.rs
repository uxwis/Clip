pub mod db;
pub mod docx;
pub mod import;
pub mod models;
pub mod parser;
pub mod vault;
pub mod viewer;
pub mod watcher;

use db::IndexDb;
use models::{AppConfig, BacklinkItem, NoteDetail, SaveNoteResult, SnapshotHistoryItem, VaultSnapshot};
use base64::Engine;
use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State};
use vault::{
    app_data_dir, build_snapshot, create_folder, create_note, default_vault_dir,
    empty_trash, ensure_vault_initialized, export_markdown_bundle, export_note_docx as export_note_docx_file,
    export_note_markdown_file as export_note_markdown_to_file, index_db_path, load_config,
    read_note_detail, rebuild_vault_index, rename_or_move_note, resolve_conflict, restore_note,
    save_config, save_image_asset, save_note, trash_note, write_file_atomic, SelfWriteTracker,
};
use watcher::{start_vault_watcher, VaultWatcherHandle};

pub struct AppState {
    pub vault_root: Mutex<PathBuf>,
    pub db: Arc<Mutex<IndexDb>>,
    pub tracker: Arc<Mutex<SelfWriteTracker>>,
    pub watcher: Mutex<Option<VaultWatcherHandle>>,
}

#[tauri::command]
fn init_vault(app: AppHandle, state: State<'_, AppState>) -> Result<VaultSnapshot, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    ensure_vault_initialized(&root)?;

    let snapshot = {
        let mut db = state.db.lock().map_err(|e| e.to_string())?;
        rebuild_vault_index(&root, &mut db)?
    };

    let mut watcher_guard = state.watcher.lock().map_err(|e| e.to_string())?;
    if watcher_guard.is_none() {
        if let Ok(handle) =
            start_vault_watcher(app, root, state.db.clone(), state.tracker.clone())
        {
            *watcher_guard = Some(handle);
        }
    }

    Ok(snapshot)
}

#[tauri::command]
fn switch_vault(
    app: AppHandle,
    new_path: String,
    state: State<'_, AppState>,
) -> Result<VaultSnapshot, String> {
    let root = PathBuf::from(new_path.trim());
    ensure_vault_initialized(&root)?;

    {
        let mut current = state.vault_root.lock().map_err(|e| e.to_string())?;
        *current = root.clone();
    }

    let mut cfg = load_config();
    cfg.vault_path = Some(root.to_string_lossy().to_string());
    save_config(&cfg)?;

    let snapshot = {
        let mut db = state.db.lock().map_err(|e| e.to_string())?;
        rebuild_vault_index(&root, &mut db)?
    };

    let mut watcher_guard = state.watcher.lock().map_err(|e| e.to_string())?;
    *watcher_guard = None;
    if let Ok(handle) = start_vault_watcher(app, root, state.db.clone(), state.tracker.clone()) {
        *watcher_guard = Some(handle);
    }

    Ok(snapshot)
}

#[tauri::command]
fn rescan_vault(state: State<'_, AppState>) -> Result<VaultSnapshot, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    rebuild_vault_index(&root, &mut db)
}

#[tauri::command]
fn get_snapshot(state: State<'_, AppState>) -> Result<VaultSnapshot, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let db = state.db.lock().map_err(|e| e.to_string())?;
    build_snapshot(&root, &db, BTreeSet::new())
}

#[tauri::command]
fn get_note(id: String, state: State<'_, AppState>) -> Result<NoteDetail, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let db = state.db.lock().map_err(|e| e.to_string())?;
    read_note_detail(&root, &db, &id)
}

#[tauri::command]
fn create_new_note(
    folder: String,
    title: String,
    initial_body: Option<String>,
    state: State<'_, AppState>,
) -> Result<NoteDetail, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    let mut tracker = state.tracker.lock().map_err(|e| e.to_string())?;
    create_note(
        &root,
        &folder,
        &title,
        initial_body.as_deref(),
        &mut db,
        &mut tracker,
    )
}

#[tauri::command]
fn save_note_content(
    id: String,
    body: String,
    pinned: Option<bool>,
    base_updated_at: Option<i64>,
    base_body: Option<String>,
    force: Option<bool>,
    state: State<'_, AppState>,
) -> Result<SaveNoteResult, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    let mut tracker = state.tracker.lock().map_err(|e| e.to_string())?;
    save_note(
        &root,
        &id,
        &body,
        pinned,
        base_updated_at,
        base_body.as_deref(),
        force.unwrap_or(false),
        &mut db,
        &mut tracker,
    )
}

#[tauri::command]
fn rename_note(
    id: String,
    new_title: Option<String>,
    new_folder: Option<String>,
    state: State<'_, AppState>,
) -> Result<NoteDetail, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    let mut tracker = state.tracker.lock().map_err(|e| e.to_string())?;
    rename_or_move_note(
        &root,
        &id,
        new_title.as_deref(),
        new_folder.as_deref(),
        &mut db,
        &mut tracker,
    )
}

#[tauri::command]
fn move_note_to_trash(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    let mut tracker = state.tracker.lock().map_err(|e| e.to_string())?;
    trash_note(&root, &id, &mut db, &mut tracker)
}

#[tauri::command]
fn restore_trashed_note(id: String, state: State<'_, AppState>) -> Result<String, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    let mut tracker = state.tracker.lock().map_err(|e| e.to_string())?;
    restore_note(&root, &id, &mut db, &mut tracker)
}

#[tauri::command]
fn clear_trash(state: State<'_, AppState>) -> Result<usize, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    let mut tracker = state.tracker.lock().map_err(|e| e.to_string())?;
    empty_trash(&root, &mut db, &mut tracker)
}

#[tauri::command]
fn import_files(
    paths: Vec<String>,
    folder: String,
    state: State<'_, AppState>,
) -> Result<import::ImportResult, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    let mut tracker = state.tracker.lock().map_err(|e| e.to_string())?;
    Ok(import::import_external_files(
        &root, &paths, &folder, &mut db, &mut tracker,
    ))
}

#[tauri::command]
fn reveal_note_in_folder(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let db = state.db.lock().map_err(|e| e.to_string())?;
    vault::reveal_note_in_folder(&root, &db, &id)
}

#[tauri::command]
fn get_startup_markdown() -> Result<Option<viewer::ExternalMarkdownDoc>, String> {
    let args: Vec<String> = std::env::args().collect();
    match viewer::extract_markdown_arg(&args) {
        Some(path) => viewer::read_external_markdown(&path).map(Some),
        None => Ok(None),
    }
}

#[tauri::command]
fn read_external_markdown_file(path: String) -> Result<viewer::ExternalMarkdownDoc, String> {
    viewer::read_external_markdown(&path)
}

#[tauri::command]
fn save_external_markdown(path: String, content: String) -> Result<(), String> {
    if !viewer::is_markdown_path(&path) {
        return Err("仅支持保存 Markdown 文档（.md / .markdown）".to_string());
    }
    let p = PathBuf::from(&path);
    if !p.is_file() {
        return Err(format!("文件不存在：{path}"));
    }
    let existing = std::fs::read_to_string(&p).unwrap_or_default();
    let (frontmatter, body) = crate::import::split_yaml_frontmatter(&existing);
    let current_body = body.trim_start_matches(['\n', '\r']);
    // Reader 内容未改动时直接返回，避免无谓改写磁盘文件及其元数据/同步状态
    if current_body == content {
        return Ok(());
    }
    let mut next = String::with_capacity(frontmatter.len() + content.len());
    next.push_str(&frontmatter);
    next.push_str(&content);
    write_file_atomic(&p, next.as_bytes())
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let target = url.trim().to_string();
    let lower = target.to_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:")) {
        return Err("仅支持打开 http / https / mailto 链接".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &target])
            .spawn()
            .map_err(|e| format!("打开浏览器失败：{e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("打开浏览器失败：{e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("打开浏览器失败：{e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn add_folder(folder_path: String, state: State<'_, AppState>) -> Result<(), String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    create_folder(&root, &folder_path)
}

#[tauri::command]
fn rename_folder(
    old_folder: String,
    new_folder: String,
    state: State<'_, AppState>,
) -> Result<VaultSnapshot, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    let mut tracker = state.tracker.lock().map_err(|e| e.to_string())?;
    let snap = vault::rename_folder(&root, &old_folder, &new_folder, &mut db, &mut tracker)?;
    drop(tracker);
    drop(db);
    let mut cfg = load_config();
    if let Some(cur) = cfg.default_folder.clone() {
        if cur == old_folder {
            cfg.default_folder = Some(new_folder.clone());
            let _ = save_config(&cfg);
        } else if let Some(rest) = cur.strip_prefix(&format!("{old_folder}/")) {
            cfg.default_folder = Some(format!("{new_folder}/{rest}"));
            let _ = save_config(&cfg);
        }
    }
    Ok(snap)
}

#[tauri::command]
fn delete_folder(folder: String, state: State<'_, AppState>) -> Result<VaultSnapshot, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    let mut tracker = state.tracker.lock().map_err(|e| e.to_string())?;
    let snap = vault::delete_folder(&root, &folder, &mut db, &mut tracker)?;
    drop(tracker);
    drop(db);
    let mut cfg = load_config();
    if let Some(cur) = cfg.default_folder.clone() {
        if cur == folder || cur.starts_with(&format!("{folder}/")) {
            cfg.default_folder = None;
            let _ = save_config(&cfg);
        }
    }
    Ok(snap)
}

#[tauri::command]
fn search_vault(query: String, state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.search_notes(&query)
}

#[tauri::command]
fn get_backlinks(
    title: String,
    id: String,
    state: State<'_, AppState>,
) -> Result<Vec<BacklinkItem>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.find_backlinks(&title, &id)
}

#[tauri::command]
fn save_pasted_image(
    data_base64: String,
    ext: String,
    state: State<'_, AppState>,
) -> Result<(String, String), String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let mut tracker = state.tracker.lock().map_err(|e| e.to_string())?;
    save_image_asset(&root, &data_base64, &ext, &mut tracker)
}

#[tauri::command]
fn resolve_note_conflict(
    conflict_id: String,
    original_id: Option<String>,
    resolution: String,
    merged_body: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let mut db = state.db.lock().map_err(|e| e.to_string())?;
    let mut tracker = state.tracker.lock().map_err(|e| e.to_string())?;
    resolve_conflict(
        &root,
        &conflict_id,
        original_id.as_deref(),
        &resolution,
        merged_body.as_deref(),
        &mut db,
        &mut tracker,
    )
}

#[tauri::command]
fn get_note_snapshots(
    note_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<SnapshotHistoryItem>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.list_snapshots(&note_id)
}

#[tauri::command]
fn export_note_bundle(
    note_id: String,
    dest_dir: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let db = state.db.lock().map_err(|e| e.to_string())?;
    export_markdown_bundle(&root, &db, &note_id, PathBuf::from(dest_dir).as_path())
}

#[tauri::command]
fn export_note_markdown_file(
    note_id: String,
    output_path: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let db = state.db.lock().map_err(|e| e.to_string())?;
    export_note_markdown_to_file(&root, &db, &note_id, PathBuf::from(output_path).as_path())
}

#[tauri::command]
fn export_note_docx(
    note_id: String,
    output_path: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let root = state.vault_root.lock().map_err(|e| e.to_string())?.clone();
    let db = state.db.lock().map_err(|e| e.to_string())?;
    export_note_docx_file(&root, &db, &note_id, PathBuf::from(output_path).as_path())
}

#[tauri::command]
fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
fn get_app_config() -> AppConfig {
    load_config()
}

#[tauri::command]
fn set_theme_pref(theme: String) -> Result<(), String> {
    let mut cfg = load_config();
    cfg.theme = Some(theme);
    save_config(&cfg)
}

#[tauri::command]
fn set_view_mode_pref(mode: String) -> Result<(), String> {
    let mut cfg = load_config();
    cfg.view_mode = Some(mode);
    save_config(&cfg)
}

#[tauri::command]
fn set_default_folder_pref(folder: Option<String>) -> Result<(), String> {
    let mut cfg = load_config();
    cfg.default_folder = folder
        .map(|f| f.trim().trim_matches('/').replace('\\', "/"))
        .filter(|f| !f.is_empty());
    save_config(&cfg)
}

#[tauri::command]
fn save_binary_file(output_path: String, data_base64: String) -> Result<(), String> {
    let clean_b64 = data_base64
        .split_once(',')
        .map(|(_, b)| b)
        .unwrap_or(&data_base64);
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(clean_b64.trim())
        .map_err(|e| format!("Decode base64 failed: {e}"))?;
    write_file_atomic(PathBuf::from(output_path).as_path(), &bytes)
}

#[tauri::command]
async fn export_note_pdf(app: AppHandle, output_path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2Environment6, ICoreWebView2_7,
        };
        use webview2_com::PrintToPdfCompletedHandler;
        use windows_core::{Interface, PCWSTR};

        let window = app
            .get_webview_window("main")
            .ok_or_else(|| "Main window not found".to_string())?;
        let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
        let out_clone = output_path.clone();

        window
            .with_webview(move |webview| unsafe {
                let controller = webview.controller();
                let core_webview = match controller.CoreWebView2() {
                    Ok(cw) => cw,
                    Err(e) => {
                        let _ = tx.send(Err(format!("CoreWebView2 failed: {e}")));
                        return;
                    }
                };
                let environment = webview.environment();
                let env6 = match environment.cast::<ICoreWebView2Environment6>() {
                    Ok(e6) => e6,
                    Err(e) => {
                        let _ = tx.send(Err(format!("ICoreWebView2Environment6 failed: {e}")));
                        return;
                    }
                };
                let print_settings = match env6.CreatePrintSettings() {
                    Ok(ps) => ps,
                    Err(e) => {
                        let _ = tx.send(Err(format!("CreatePrintSettings failed: {e}")));
                        return;
                    }
                };

                // Tight print margins (~15mm top/bottom, ~17mm left/right) — compact
                // layout close to the page edge, still with a small safety gutter.
                let _ = print_settings.SetMarginTop(0.6);
                let _ = print_settings.SetMarginBottom(0.6);
                let _ = print_settings.SetMarginLeft(0.65);
                let _ = print_settings.SetMarginRight(0.65);
                let _ = print_settings.SetShouldPrintBackgrounds(true);
                let _ = print_settings.SetShouldPrintHeaderAndFooter(false);

                let core_webview7 = match core_webview.cast::<ICoreWebView2_7>() {
                    Ok(cw7) => cw7,
                    Err(e) => {
                        let _ = tx.send(Err(format!("ICoreWebView2_7 failed: {e}")));
                        return;
                    }
                };

                let handler = PrintToPdfCompletedHandler::create(Box::new(
                    move |res: windows_core::Result<()>, ok: bool| {
                        if res.is_ok() && ok {
                            let _ = tx.send(Ok(()));
                        } else {
                            let _ = tx.send(Err(format!(
                                "PrintToPdf failed: {:?} (ok={})",
                                res, ok
                            )));
                        }
                        Ok(())
                    },
                ));

                let wide_path: Vec<u16> =
                    out_clone.encode_utf16().chain(std::iter::once(0)).collect();
                if let Err(e) =
                    core_webview7.PrintToPdf(PCWSTR(wide_path.as_ptr()), &print_settings, &handler)
                {
                    eprintln!("PrintToPdf invoke error: {e}");
                }
            })
            .map_err(|e| format!("with_webview failed: {e}"))?;

        rx.await
            .map_err(|_| "PDF export channel closed unexpectedly".to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = (app, output_path);
        Err("Direct PrintToPdf is currently implemented for Windows WebView2".to_string())
    }
}

fn focus_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

/// 系统托盘：使用与窗口/安装包同一份品牌图标（bundle icons）。
fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出 Clip", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

    let mut builder = TrayIconBuilder::with_id("clip-tray")
        .menu(&menu)
        .tooltip("Clip")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => focus_main_window(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                focus_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = std::fs::create_dir_all(app_data_dir());
    let cfg = load_config();
    let initial_vault = cfg
        .vault_path
        .map(PathBuf::from)
        .unwrap_or_else(default_vault_dir);

    let db = IndexDb::open(&index_db_path()).expect("Failed to open local SQLite index");

    let state = AppState {
        vault_root: Mutex::new(initial_vault),
        db: Arc::new(Mutex::new(db)),
        tracker: Arc::new(Mutex::new(SelfWriteTracker::new())),
        watcher: Mutex::new(None),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(path) = viewer::extract_markdown_arg(&argv) {
                let _ = app.emit("open-markdown-file", path);
            }
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(state)
        .setup(|app| {
            if let Err(err) = setup_tray(app) {
                eprintln!("Failed to setup tray icon: {err}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            init_vault,
            switch_vault,
            rescan_vault,
            get_snapshot,
            get_note,
            create_new_note,
            save_note_content,
            rename_note,
            move_note_to_trash,
            restore_trashed_note,
            clear_trash,
            add_folder,
            rename_folder,
            delete_folder,
            search_vault,
            get_backlinks,
            save_pasted_image,
            resolve_note_conflict,
            get_note_snapshots,
            export_note_bundle,
            export_note_markdown_file,
            export_note_docx,
            save_binary_file,
            export_note_pdf,
            import_files,
            reveal_note_in_folder,
            open_external_url,
            get_startup_markdown,
            read_external_markdown_file,
            save_external_markdown,
            get_app_config,
            get_app_version,
            set_theme_pref,
            set_view_mode_pref,
            set_default_folder_pref,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
