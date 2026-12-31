import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { toPng } from './lib/htmlToImage/index';
import { NoteList } from './components/NoteList';
import { NoteEditor } from './components/NoteEditor';
import { NoteGallery } from './components/NoteGallery';
import { NoteContextMenu, NoteContextMenuState } from './components/NoteContextMenu';
import { ReaderView } from './components/ReaderView';
import {
  ConfirmDeleteFolderModal,
  ConfirmEmptyTrashModal,
  ConflictModal,
  ExportModal,
  SettingsModal,
  SnapshotModal,
} from './components/Modals';
import { markdownToHtml } from './lib/markdown';
import {
  AppConfig,
  BacklinkItem,
  ExternalChangeEvent,
  ExternalMarkdownDoc,
  FilterView,
  ImportResult,
  NoteDetail,
  NoteMeta,
  SaveNoteResult,
  SnapshotHistoryItem,
  VaultSnapshot,
  ViewMode,
} from './types';

const LONG_IMAGE_WIDTH = 860;

const LONG_IMAGE_CSS = `
.clip-longimg-root {
  box-sizing: border-box;
  background: #ffffff;
  color: #23211f;
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Segoe UI', sans-serif;
  font-size: 15.5px;
  line-height: 1.6;
  padding: 56px 60px 44px;
}
.clip-longimg-root * { box-sizing: border-box; }
.clip-longimg-root .clip-longimg-title {
  font-size: 30px;
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: -0.02em;
  margin: 0 0 24px;
  padding-bottom: 16px;
  border-bottom: 1px solid #eeeae3;
  color: #1f1e1c;
}
.clip-longimg-root .clip-longimg-body > :first-child { margin-top: 0; }
.clip-longimg-root p { margin: 0 0 0.9em; }
.clip-longimg-root h1 { font-size: 1.6em; margin: 0.9em 0 0.45em; line-height: 1.3; }
.clip-longimg-root h2 { font-size: 1.32em; margin: 0.85em 0 0.4em; line-height: 1.35; }
.clip-longimg-root h3 { font-size: 1.12em; margin: 0.75em 0 0.35em; }
.clip-longimg-root h4 { font-size: 1em; margin: 0.7em 0 0.3em; }
.clip-longimg-root strong { font-weight: 700; }
.clip-longimg-root a { color: #c0394b; text-decoration: none; border-bottom: 1px solid rgba(192, 57, 75, 0.3); }
.clip-longimg-root blockquote {
  border-left: 3px solid #e04f5f;
  margin: 14px 0;
  padding: 0 16px;
  color: #767168;
}
.clip-longimg-root blockquote > :first-child { margin-top: 0; }
.clip-longimg-root blockquote > :last-child { margin-bottom: 0; }
.clip-longimg-root pre {
  background: #f7f7f7;
  padding: 14px 16px;
  border-radius: 9px;
  font-family: 'JetBrains Mono', Consolas, 'Courier New', monospace;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  margin: 12px 0;
}
.clip-longimg-root code {
  background: #f2efe9;
  padding: 2px 5px;
  border-radius: 4px;
  font-family: 'JetBrains Mono', Consolas, 'Courier New', monospace;
  font-size: 0.9em;
}
.clip-longimg-root pre code { background: transparent; padding: 0; font-size: 13px; }
.clip-longimg-root img { max-width: 100%; border-radius: 9px; margin: 12px 0; display: block; }
.clip-longimg-root ul, .clip-longimg-root ol { margin: 0 0 0.9em; padding-left: 1.35em; }
.clip-longimg-root li { margin: 0.18em 0; }
.clip-longimg-root li > ul, .clip-longimg-root li > ol { margin: 0.1em 0 0; padding-left: 1.35em; }
.clip-longimg-root ul[data-type='taskList'] { list-style: none; padding-left: 2px; }
.clip-longimg-root ul[data-type='taskList'] li { position: relative; padding-left: 24px; }
.clip-longimg-root ul[data-type='taskList'] li::before {
  content: '☐';
  position: absolute;
  left: 0;
  top: 0;
  color: #9a948a;
}
.clip-longimg-root ul[data-type='taskList'] li[data-checked='true']::before { content: '☑'; color: #e04f5f; }
.clip-longimg-root ul[data-type='taskList'] li[data-checked='true'] { color: #9a948a; }
.clip-longimg-root hr { border: none; border-top: 1px solid #eeeeee; margin: 24px 0; }
.clip-longimg-root s { color: #9a948a; }
.clip-longimg-root div[data-type='callout'] {
  border-radius: 9px;
  padding: 12px 16px;
  margin: 14px 0;
  border-left: 4px solid #3b82f6;
  background: #f3f7fe;
}
.clip-longimg-root div[data-type='callout'][data-callout='tip'] { border-left-color: #10b981; background: #f0faf5; }
.clip-longimg-root div[data-type='callout'][data-callout='warning'] { border-left-color: #f59e0b; background: #fff8ec; }
.clip-longimg-root div[data-type='callout'][data-callout='important'] { border-left-color: #e04f5f; background: #fdf1f2; }
.clip-longimg-root div[data-type='callout'] > :first-child { margin-top: 0; }
.clip-longimg-root div[data-type='callout'] > :last-child { margin-bottom: 0; }
.clip-longimg-root div[data-type='toggle'] {
  border: 1px solid #e7e3db;
  border-radius: 9px;
  padding: 10px 14px;
  margin: 12px 0;
  background: #faf9f7;
}
.clip-longimg-root div[data-type='toggle']::before {
  content: '▸ ' attr(data-summary);
  display: block;
  font-weight: 600;
  color: #3f3b35;
  margin-bottom: 6px;
}
.clip-longimg-root div[data-type='toggle'] > :last-child { margin-bottom: 0; }
.clip-longimg-root div[data-type='subpage-card'] {
  display: inline-block;
  border: 1px solid #e7e3db;
  border-radius: 8px;
  padding: 6px 12px;
  margin: 4px 0;
  color: #c0394b;
  background: #faf9f7;
  font-weight: 500;
}
.clip-longimg-root div[data-type='subpage-card']::before { content: '↗ ' attr(data-label); }
.clip-longimg-root div[data-type='link-card'] {
  border: 1px solid #e7e3db;
  border-radius: 12px;
  padding: 12px 14px;
  margin: 14px 0;
  background: #faf9f7;
}
.clip-longimg-root div[data-type='link-card']::before {
  content: attr(data-display-title);
  display: block;
  font-size: 14px;
  font-weight: 600;
  color: #1f1e1c;
}
.clip-longimg-root div[data-type='link-card']::after {
  content: attr(data-sub);
  display: block;
  font-size: 11.5px;
  color: #8a847a;
  margin-top: 2px;
}
.clip-longimg-root div[data-type='link-card'][data-sub='']::after { display: none; }
.clip-longimg-root div[data-type='link-card'].is-wechat {
  padding-left: 50px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' rx='6' fill='%2307C160'/%3E%3Cpath fill='%23fff' d='M9.3 4.2C5.4 4.2 2.2 6.8 2.2 10c0 1.9 1 3.5 2.7 4.6l-.7 2.2 2.5-1.3c.8.3 1.7.4 2.6.4h.4a5.6 5.6 0 0 1-.2-1.5c0-3 2.8-5.4 6.3-5.4h.4c-.6-2.8-3.8-4.8-6.9-4.8Zm-2.6 3.3a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm5.2 0a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z'/%3E%3Cpath fill='%23fff' d='M21.8 14.3c0-2.6-2.5-4.6-5.6-4.6s-5.6 2-5.6 4.6 2.5 4.6 5.6 4.6c.6 0 1.3-.1 1.9-.2l1.8 1-.5-1.6c1.5-.9 2.4-2.2 2.4-3.8Zm-7.7-1.4a.9.9 0 1 1 0-1.8.9.9 0 0 1 0 1.8Zm4 0a.9.9 0 1 1 0-1.8.9.9 0 0 1 0 1.8Z'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: 12px center;
  background-size: 28px 28px;
  min-height: 52px;
}
.clip-longimg-root table { border-collapse: collapse; width: 100%; margin: 16px 0; font-size: 14px; }
.clip-longimg-root th, .clip-longimg-root td { border: 1px solid #e5e1da; padding: 7px 10px; vertical-align: top; }
.clip-longimg-root th { background: #f7f6f3; font-weight: 600; text-align: left; }
.clip-longimg-root th p, .clip-longimg-root td p { margin: 0; }
.clip-longimg-root div[data-type='columns'] {
  display: flex;
  gap: 24px;
  align-items: flex-start;
  margin: 10px 0;
}
.clip-longimg-root div[data-type='column'] {
  flex: 1 1 0;
  min-width: 0;
  padding: 0;
  border: none;
  background: transparent;
}
.clip-longimg-root div[data-type='column'] > :first-child { margin-top: 0; }
.clip-longimg-root div[data-type='column'] > :last-child { margin-bottom: 0; }
.clip-longimg-root .clip-longimg-footer {
  margin-top: 34px;
  padding-top: 12px;
  border-top: 1px solid #f0ece5;
  text-align: right;
  font-size: 11px;
  color: #b3ada3;
}
`;

function escapeExportHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').trim() || '无标题笔记';
}

/** 笔记中是否引用了需要随文档一起导出的本地图片附件 */
function noteHasLocalImages(markdown: string): boolean {
  const imageRe = /!\[[^\]]*\]\(([^)\s]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = imageRe.exec(markdown)) !== null) {
    const src = match[1].trim();
    if (!/^(https?:|data:|asset:)/i.test(src)) {
      return true;
    }
  }
  return false;
}

async function renderLongImageDataUrl(note: NoteDetail, vaultPath: string): Promise<string> {
  const host = document.createElement('div');
  host.style.cssText =
    'position:fixed;left:-100000px;top:0;pointer-events:none;z-index:-1;';
  const style = document.createElement('style');
  style.textContent = LONG_IMAGE_CSS;
  host.appendChild(style);

  const root = document.createElement('div');
  root.className = 'clip-longimg-root';
  root.style.width = `${LONG_IMAGE_WIDTH}px`;
  root.innerHTML = `
    <h1 class="clip-longimg-title">${escapeExportHtml(note.meta.title || '无标题笔记')}</h1>
    <div class="clip-longimg-body">${markdownToHtml(note.content, vaultPath)}</div>
    <div class="clip-longimg-footer">Clip · ${escapeExportHtml(
      new Date().toLocaleString('zh-CN')
    )}</div>
  `;
  host.appendChild(root);
  document.body.appendChild(host);

  try {
    const imgs = Array.from(root.querySelectorAll('img'));
    await Promise.all(
      imgs.map((img) => {
        if (img.complete && img.naturalWidth > 0) return Promise.resolve();
        return new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, 4000);
          img.onload = () => {
            window.clearTimeout(timer);
            resolve();
          };
          img.onerror = () => {
            window.clearTimeout(timer);
            resolve();
          };
        });
      })
    );

    // Prefer inlining local vault images as data URLs so html-to-image never depends on asset fetch
    for (const img of imgs) {
      try {
        if (!img.naturalWidth || !img.naturalHeight) continue;
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;
        ctx.drawImage(img, 0, 0);
        const dataUrl = canvas.toDataURL('image/png');
        if (dataUrl.startsWith('data:image/png') && dataUrl.length > 64) {
          img.src = dataUrl;
        }
      } catch {
        // Canvas tainted: let html-to-image handle the original URL
      }
    }

    const width = Math.ceil(root.offsetWidth) || LONG_IMAGE_WIDTH;
    const height = Math.ceil(root.offsetHeight) || 1;
    const pixelRatio = Math.max(0.8, Math.min(2, 12000 / Math.max(height, 1)));

    return await toPng(root, {
      width,
      height,
      pixelRatio: Number(pixelRatio.toFixed(2)),
      backgroundColor: '#ffffff',
      skipFonts: true,
      cacheBust: false,
    });
  } finally {
    host.remove();
  }
}

export const App: React.FC = () => {
  const [snapshot, setSnapshot] = useState<VaultSnapshot | null>(null);
  const [activeFilter, setActiveFilter] = useState<FilterView>({ kind: 'all' });
  /** 启动时默认显示的文件夹（持久化在 config.json 的 default_folder） */
  const [defaultFolder, setDefaultFolder] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchHitIds, setSearchHitIds] = useState<string[] | null>(null);
  const [activeNote, setActiveNote] = useState<NoteDetail | null>(null);
  /** 仅显式从磁盘重新加载当前笔记时递增，通知编辑器重置内容（自动保存回写不触发） */
  const [noteReloadToken, setNoteReloadToken] = useState(0);
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  /** 宫格视图下点开笔记后进入全屏笔记，返回时回到宫格 */
  const [galleryNoteOpen, setGalleryNoteOpen] = useState(false);
  /** 通过系统文件关联 / 命令行打开的 Markdown 文档，以极简阅读器展示 */
  const [externalDoc, setExternalDoc] = useState<ExternalMarkdownDoc | null>(null);
  const [backlinks, setBacklinks] = useState<BacklinkItem[]>([]);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  const [externalUpdatePending, setExternalUpdatePending] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [lastExternalSyncAt, setLastExternalSyncAt] = useState<number | null>(null);
  /** 保存时发现磁盘文件被其他设备改过：暂存冲突信息，等待用户选择 */
  const [saveConflict, setSaveConflict] = useState<{
    noteId: string;
    diskBody: string;
    diskUpdatedAt: number;
    pendingBody: string;
  } | null>(null);
  const [noteMenu, setNoteMenu] = useState<NoteContextMenuState | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [toast, setToast] = useState<string | null>(null);

  const [showSettings, setShowSettings] = useState(false);
  const [showConflicts, setShowConflicts] = useState(false);
  const [showSnapshots, setShowSnapshots] = useState(false);
  const [snapshots, setSnapshots] = useState<SnapshotHistoryItem[]>([]);
  const [showExport, setShowExport] = useState(false);
  const [showEmptyTrashConfirm, setShowEmptyTrashConfirm] = useState(false);
  const [pendingDeleteFolder, setPendingDeleteFolder] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const activeNoteIdRef = useRef<string | null>(null);
  activeNoteIdRef.current = activeNote?.meta.id ?? null;
  const activeNoteRelPathRef = useRef<string | null>(null);
  activeNoteRelPathRef.current = activeNote?.meta.rel_path ?? null;
  /** Last state we know is on disk for the open note (for external-change detection). */
  const lastKnownRef = useRef<{ id: string; updatedAt: number; content: string } | null>(null);
  /** All saves are serialized so a save never races with the previous one. */
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  const refreshSnapshot = useCallback(async () => {
    const snap = await invoke<VaultSnapshot>('get_snapshot');
    setSnapshot(snap);
    return snap;
  }, []);

  const openNoteById = useCallback(async (id: string) => {
    try {
      const detail = await invoke<NoteDetail>('get_note', { id });
      const reloadingSameNote = activeNoteIdRef.current === detail.meta.id;
      setActiveNote(detail);
      if (reloadingSameNote) {
        setNoteReloadToken((v) => v + 1);
      }
      lastKnownRef.current = {
        id: detail.meta.id,
        updatedAt: detail.meta.updated_at,
        content: detail.content,
      };
      setSaveConflict((prev) => (prev && prev.noteId !== detail.meta.id ? null : prev));
      setExternalUpdatePending(false);
      setSaveStatus('saved');
      const bl = await invoke<BacklinkItem[]>('get_backlinks', {
        title: detail.meta.title,
        id: detail.meta.id,
      });
      setBacklinks(bl);
    } catch (err) {
      console.error('Open note failed:', err);
    }
  }, []);

  useEffect(() => {
    const unlisteners: Array<() => void> = [];
    (async () => {
      // 启动时带上的 Markdown 文件参数（作为默认 .md 查看应用时）：优先展示阅读器，避免先闪现笔记库
      try {
        const startupDoc = await invoke<ExternalMarkdownDoc | null>('get_startup_markdown');
        if (startupDoc) {
          setExternalDoc(startupDoc);
        }
      } catch (err) {
        console.error('Read startup markdown failed:', err);
      }

      try {
        const cfg = await invoke<AppConfig>('get_app_config');
        if (cfg.theme === 'dark' || cfg.theme === 'light') {
          setTheme(cfg.theme);
        }
        if (cfg.view_mode === 'gallery' || cfg.view_mode === 'list') {
          setViewMode(cfg.view_mode);
        }
        const savedDefaultFolder =
          typeof cfg.default_folder === 'string' && cfg.default_folder.trim()
            ? cfg.default_folder.trim()
            : null;
        setDefaultFolder(savedDefaultFolder);
        const snap = await invoke<VaultSnapshot>('init_vault');
        setSnapshot(snap);
        const folderAvailable =
          !!savedDefaultFolder &&
          (snap.folders.includes(savedDefaultFolder) ||
            snap.notes.some((n) => !n.trashed && n.folder === savedDefaultFolder));
        if (folderAvailable && savedDefaultFolder) {
          setActiveFilter({ kind: 'folder', folder: savedDefaultFolder });
        }
        const firstNote = folderAvailable
          ? snap.notes.find((n) => !n.trashed && n.folder === savedDefaultFolder)
          : snap.notes.find((n) => !n.trashed);
        if (firstNote) {
          await openNoteById(firstNote.id);
        }
      } catch (err) {
        console.error('Init vault failed:', err);
      }

      unlisteners.push(
        await listen<ExternalChangeEvent>('vault:updated', async (event) => {
          const payload = event.payload;
          setSnapshot(payload.snapshot);
          if (payload.changed_ids.length > 0) {
            setLastExternalSyncAt(Date.now());
          }
          const currentId = activeNoteIdRef.current;
          if (currentId && payload.changed_ids.includes(currentId)) {
            setExternalUpdatePending(true);
          }
          if (payload.snapshot.conflicts.length > 0) {
            showToast(`检测到 ${payload.snapshot.conflicts.length} 个网盘冲突副本`);
          }
        })
      );

      // 已有实例收到系统文件关联再次打开 .md 的请求（单实例插件转发路径）
      unlisteners.push(
        await listen<string>('open-markdown-file', async (event) => {
          const path = event.payload;
          if (!path) return;
          try {
            const doc = await invoke<ExternalMarkdownDoc>('read_external_markdown_file', {
              path,
            });
            setExternalDoc(doc);
          } catch (err) {
            console.error('Open external markdown failed:', err);
            showToast('无法打开该 Markdown 文档');
          }
        })
      );
    })();

    return () => {
      unlisteners.forEach((fn) => fn());
    };
  }, [openNoteById, showToast]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // 禁用 WebView 默认右键菜单（刷新/另存为/检查等），仅输入框与可编辑正文保留系统菜单
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('input, textarea, [contenteditable="true"], .note-context-menu')) return;
      e.preventDefault();
    };
    document.addEventListener('contextmenu', onContextMenu);
    return () => document.removeEventListener('contextmenu', onContextMenu);
  }, []);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchHitIds(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const ids = await invoke<string[]>('search_vault', { query: q });
        setSearchHitIds(ids);
      } catch (err) {
        console.error('Search failed:', err);
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const handleCreateNote = useCallback(
    async (customTitle?: string) => {
      const targetFolder = activeFilter.kind === 'folder' ? activeFilter.folder : '';
      try {
        const created = await invoke<NoteDetail>('create_new_note', {
          folder: targetFolder,
          title: customTitle || '无标题笔记',
          initialBody: '',
        });
        await refreshSnapshot();
        setActiveNote(created);
        setBacklinks([]);
        setExternalUpdatePending(false);
        setSaveStatus('saved');
        if (viewMode === 'gallery') {
          setGalleryNoteOpen(true);
        }
      } catch (err) {
        console.error('Create note failed:', err);
      }
    },
    [activeFilter, refreshSnapshot, viewMode]
  );

  const applyViewMode = useCallback((mode: ViewMode) => {
    setViewMode(mode);
    setGalleryNoteOpen(false);
    if (mode === 'list') {
      setSidebarCollapsed(false);
    }
    void invoke('set_view_mode_pref', { mode }).catch((err) => {
      console.error('Save view mode preference failed:', err);
    });
  }, []);

  const toggleViewMode = useCallback(() => {
    applyViewMode(viewMode === 'gallery' ? 'list' : 'gallery');
  }, [applyViewMode, viewMode]);

  // Shortcuts: Ctrl+N (new), Ctrl+K (search), Ctrl+\ (collapse/expand list), Ctrl+Shift+V (toggle view)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        toggleViewMode();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        void handleCreateNote();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (viewMode === 'gallery') {
          setGalleryNoteOpen(false);
        }
        setSidebarCollapsed(false);
        window.setTimeout(() => searchInputRef.current?.focus(), 20);
      } else if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault();
        if (viewMode === 'list') {
          setSidebarCollapsed((v) => !v);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleCreateNote, toggleViewMode, viewMode]);

  const filteredNotes = useMemo(() => {
    if (!snapshot) return [];
    let list = snapshot.notes;

    if (searchHitIds !== null) {
      const set = new Set(searchHitIds);
      list = list.filter((n) => !n.trashed && set.has(n.id));
    } else {
      switch (activeFilter.kind) {
        case 'all':
          list = list.filter((n) => !n.trashed);
          break;
        case 'pinned':
          list = list.filter((n) => !n.trashed && n.pinned);
          break;
        case 'trash':
          list = list.filter((n) => n.trashed);
          break;
        case 'folder':
          list = list.filter((n) => !n.trashed && n.folder === activeFilter.folder);
          break;
      }
    }

    return list;
  }, [snapshot, activeFilter, searchHitIds]);

  const handleSaveBody = useCallback(
    (noteId: string, markdownBody: string, opts?: { force?: boolean }): Promise<void> => {
      const run = async () => {
        setSaveStatus('saving');
        try {
          const force = !!opts?.force;
          const lastKnown = lastKnownRef.current;
          const baseUpdatedAt =
            !force && lastKnown && lastKnown.id === noteId ? lastKnown.updatedAt : null;
          const baseBody =
            !force && lastKnown && lastKnown.id === noteId ? lastKnown.content : null;
          const res = await invoke<SaveNoteResult>('save_note_content', {
            id: noteId,
            body: markdownBody,
            pinned: null,
            baseUpdatedAt,
            baseBody,
            force,
          });
          if (res.save_conflict && !force) {
            // Disk changed on another device since we loaded/last saved: don't overwrite.
            setSaveConflict({
              noteId,
              diskBody: res.save_conflict.disk_body,
              diskUpdatedAt: res.save_conflict.disk_updated_at,
              pendingBody: markdownBody,
            });
            setSaveStatus('unsaved');
            return;
          }
          if (lastKnownRef.current?.id === noteId) {
            lastKnownRef.current = {
              id: res.meta.id,
              updatedAt: res.meta.updated_at,
              content: res.content,
            };
          }
          setSaveConflict((prev) => (prev && prev.noteId === noteId ? null : prev));
          setActiveNote((prev) =>
            prev?.meta.id === noteId
              ? { meta: res.meta, content: res.content, raw_markdown: res.raw_markdown }
              : prev
          );
          setLastSavedAt(Date.now());
          await refreshSnapshot();
          setSaveStatus('saved');
        } catch (err) {
          console.error('Save failed:', err);
          setSaveStatus('unsaved');
        }
      };
      const next = saveQueueRef.current.then(run, run);
      saveQueueRef.current = next.catch(() => {});
      return next;
    },
    [refreshSnapshot]
  );

  const handleRenameNote = useCallback(
    async (noteId: string, newTitle: string) => {
      try {
        const updated = await invoke<NoteDetail>('rename_note', {
          id: noteId,
          newTitle,
          newFolder: null,
        });
        await refreshSnapshot();
        if (lastKnownRef.current?.id === updated.meta.id) {
          lastKnownRef.current = {
            id: updated.meta.id,
            updatedAt: updated.meta.updated_at,
            content: updated.content,
          };
        }
        setActiveNote(updated);
        const bl = await invoke<BacklinkItem[]>('get_backlinks', {
          title: updated.meta.title,
          id: updated.meta.id,
        });
        setBacklinks(bl);
        showToast('已重命名并更新链接');
      } catch (err) {
        console.error('Rename failed:', err);
      }
    },
    [refreshSnapshot, showToast]
  );

  const handleMoveFolder = useCallback(
    async (noteId: string, newFolder: string) => {
      try {
        const updated = await invoke<NoteDetail>('rename_note', {
          id: noteId,
          newTitle: null,
          newFolder,
        });
        await refreshSnapshot();
        if (lastKnownRef.current?.id === updated.meta.id) {
          lastKnownRef.current = {
            id: updated.meta.id,
            updatedAt: updated.meta.updated_at,
            content: updated.content,
          };
        }
        setActiveNote(updated);
        showToast(`已移动到 ${newFolder || '根目录'}`);
      } catch (err) {
        console.error('Move folder failed:', err);
      }
    },
    [refreshSnapshot, showToast]
  );

  const handleTogglePin = useCallback(
    async (note: NoteMeta) => {
      try {
        const detail = await invoke<NoteDetail>('get_note', { id: note.id });
        const res = await invoke<SaveNoteResult>('save_note_content', {
          id: note.id,
          body: detail.content,
          pinned: !note.pinned,
          baseUpdatedAt: detail.meta.updated_at,
          baseBody: detail.content,
          force: false,
        });
        if (res.save_conflict) {
          showToast('文件已被其他设备修改，请先打开该笔记再置顶');
          await refreshSnapshot();
          return;
        }
        if (lastKnownRef.current?.id === note.id) {
          lastKnownRef.current = {
            id: res.meta.id,
            updatedAt: res.meta.updated_at,
            content: res.content,
          };
        }
        await refreshSnapshot();
        if (activeNote?.meta.id === note.id) {
          setActiveNote(res);
        }
      } catch (err) {
        console.error('Toggle pin failed:', err);
      }
    },
    [activeNote?.meta.id, refreshSnapshot, showToast]
  );

  const handleTrashNote = useCallback(
    async (id: string) => {
      const wasTrashed =
        activeNote?.meta.id === id
          ? activeNote.meta.trashed
          : !!snapshot?.notes.find((n) => n.id === id)?.trashed;
      try {
        await invoke('move_note_to_trash', { id });
        const snap = await refreshSnapshot();
        if (activeNote?.meta.id === id) {
          const next = snap.notes.find((n) => !n.trashed && n.id !== id);
          if (next) {
            await openNoteById(next.id);
          } else {
            setActiveNote(null);
            setBacklinks([]);
          }
        }
        showToast(wasTrashed ? '已彻底删除' : '已移入回收站');
      } catch (err) {
        console.error('Trash failed:', err);
        showToast(typeof err === 'string' && err ? `删除失败：${err}` : '删除失败');
      }
    },
    [activeNote, openNoteById, refreshSnapshot, showToast, snapshot]
  );

  const handleRestoreNote = useCallback(
    async (id: string) => {
      try {
        const restoredId = await invoke<string>('restore_trashed_note', { id });
        await refreshSnapshot();
        await openNoteById(restoredId);
        showToast('已从回收站恢复');
      } catch (err) {
        console.error('Restore failed:', err);
        showToast(typeof err === 'string' && err ? `恢复失败：${err}` : '恢复失败');
      }
    },
    [openNoteById, refreshSnapshot, showToast]
  );

  const handleEmptyTrash = useCallback(async () => {
    try {
      const removed = await invoke<number>('clear_trash');
      const snap = await refreshSnapshot();
      const currentId = activeNoteIdRef.current;
      if (currentId && !snap.notes.some((n) => n.id === currentId)) {
        const next = snap.notes.find((n) => !n.trashed);
        if (next) {
          await openNoteById(next.id);
        } else {
          setActiveNote(null);
          setBacklinks([]);
        }
      }
      showToast(removed > 0 ? `已清空回收站（${removed} 条）` : '已清空回收站');
    } catch (err) {
      console.error('Empty trash failed:', err);
      showToast('清空回收站失败');
    }
  }, [openNoteById, refreshSnapshot, showToast]);

  const handleRequestEmptyTrash = useCallback(() => {
    const count = snapshot?.notes.filter((n) => n.trashed).length || 0;
    if (count === 0) {
      showToast('回收站已经是空的');
      return;
    }
    setShowEmptyTrashConfirm(true);
  }, [showToast, snapshot]);

  const handleOpenOrCreateByTitle = useCallback(
    async (targetTitle: string) => {
      if (!snapshot) return;
      const clean = targetTitle.trim().toLowerCase();
      const match = snapshot.notes.find(
        (n) => !n.trashed && n.title.trim().toLowerCase() === clean
      );
      if (match) {
        await openNoteById(match.id);
        return;
      }
      await handleCreateNote(targetTitle.trim());
      showToast(`已创建子页面「${targetTitle.trim()}」`);
    },
    [handleCreateNote, openNoteById, showToast, snapshot]
  );

  const handleSwitchVault = useCallback(async () => {
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
        title: '选择本地笔记库目录（建议选择网盘同步文件夹）',
      });
      if (typeof selected === 'string' && selected) {
        const snap = await invoke<VaultSnapshot>('switch_vault', { newPath: selected });
        setSnapshot(snap);
        const folderAvailable =
          !!defaultFolder &&
          (snap.folders.includes(defaultFolder) ||
            snap.notes.some((n) => !n.trashed && n.folder === defaultFolder));
        if (folderAvailable && defaultFolder) {
          setActiveFilter({ kind: 'folder', folder: defaultFolder });
        } else {
          if (defaultFolder) setDefaultFolder(null);
          setActiveFilter({ kind: 'all' });
        }
        const first = folderAvailable
          ? snap.notes.find((n) => !n.trashed && n.folder === defaultFolder)
          : snap.notes.find((n) => !n.trashed);
        if (first) {
          await openNoteById(first.id);
        } else {
          setActiveNote(null);
        }
        setShowSettings(false);
        showToast(`已切换本地库：${selected}`);
      }
    } catch (err) {
      console.error('Switch vault failed:', err);
    }
  }, [defaultFolder, openNoteById, showToast]);

  const handleSetDefaultFolder = useCallback(
    async (folder: string | null) => {
      const next = folder && folder.trim() ? folder.trim() : null;
      const prev = defaultFolder;
      setDefaultFolder(next);
      try {
        await invoke('set_default_folder_pref', { folder: next });
        showToast(
          next ? `已将「${next}」设为启动默认文件夹` : prev ? '已取消默认文件夹' : '已取消默认'
        );
      } catch (err) {
        console.error('Set default folder failed:', err);
        setDefaultFolder(prev);
        showToast('设置默认文件夹失败');
      }
    },
    [defaultFolder, showToast]
  );

  const handleSavePastedImage = useCallback(async (base64: string, ext: string) => {
    const [rel, full] = await invoke<[string, string]>('save_pasted_image', {
      dataBase64: base64,
      ext,
    });
    return { rel, full };
  }, []);

  const handleOpenSnapshots = useCallback(async () => {
    if (!activeNote) return;
    try {
      const list = await invoke<SnapshotHistoryItem[]>('get_note_snapshots', {
        noteId: activeNote.meta.id,
      });
      setSnapshots(list);
      setShowSnapshots(true);
    } catch (err) {
      console.error('Load snapshots failed:', err);
    }
  }, [activeNote]);

  const handleExportPdf = useCallback(async () => {
    if (!activeNote || exporting) return;
    setExporting(true);
    try {
      const outPath = await saveDialog({
        defaultPath: `${sanitizeFileName(activeNote.meta.title)}.pdf`,
        filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
      });
      if (!outPath) return;
      // 关闭弹窗并等待布局稳定，再让 WebView2 直接输出 PDF（不经打印预览）
      setShowExport(false);
      (document.activeElement as HTMLElement | null)?.blur?.();
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
      });
      await invoke('export_note_pdf', { outputPath: outPath });
      showToast(`已导出 PDF：${outPath}`);
    } catch (err) {
      console.error('Export PDF failed:', err);
      showToast('导出 PDF 失败');
    } finally {
      setExporting(false);
    }
  }, [activeNote, exporting, showToast]);

  const handleExportLongImage = useCallback(async () => {
    if (!activeNote || !snapshot || exporting) return;
    setExporting(true);
    try {
      const outPath = await saveDialog({
        defaultPath: `${sanitizeFileName(activeNote.meta.title)}.png`,
        filters: [{ name: 'PNG 长图', extensions: ['png'] }],
      });
      if (!outPath) return;
      const dataUrl = await renderLongImageDataUrl(activeNote, snapshot.vault_path);
      await invoke('save_binary_file', {
        outputPath: outPath,
        dataBase64: dataUrl,
      });
      setShowExport(false);
      showToast(`已导出长图：${outPath}`);
    } catch (err) {
      console.error('Export long image failed:', err);
      showToast('导出长图失败');
    } finally {
      setExporting(false);
    }
  }, [activeNote, exporting, showToast, snapshot]);

  const handleExportMarkdownBundle = useCallback(async () => {
    if (!activeNote) return;
    try {
      if (!noteHasLocalImages(activeNote.content)) {
        const outPath = await saveDialog({
          defaultPath: `${sanitizeFileName(activeNote.meta.title)}.md`,
          filters: [{ name: 'Markdown 文档', extensions: ['md'] }],
        });
        if (!outPath) return;
        await invoke('export_note_markdown_file', {
          noteId: activeNote.meta.id,
          outputPath: outPath,
        });
        setShowExport(false);
        showToast(`已导出 Markdown：${outPath}`);
        return;
      }
      const dest = await openDialog({
        directory: true,
        multiple: false,
        title: '选择 Markdown 导出目录（将连同图片附件一起导出）',
      });
      if (typeof dest === 'string' && dest) {
        const outDir = await invoke<string>('export_note_bundle', {
          noteId: activeNote.meta.id,
          destDir: dest,
        });
        setShowExport(false);
        showToast(`已导出 Markdown 包至 ${outDir}`);
      }
    } catch (err) {
      console.error('Export markdown failed:', err);
      showToast('导出 Markdown 失败');
    }
  }, [activeNote, showToast]);

  const handleExportDocx = useCallback(async () => {
    if (!activeNote || exporting) return;
    setExporting(true);
    try {
      const outPath = await saveDialog({
        defaultPath: `${sanitizeFileName(activeNote.meta.title)}.docx`,
        filters: [{ name: 'Word 文档', extensions: ['docx'] }],
      });
      if (!outPath) return;
      await invoke('export_note_docx', {
        noteId: activeNote.meta.id,
        outputPath: outPath,
      });
      setShowExport(false);
      showToast(`已导出 Word 文档：${outPath}`);
    } catch (err) {
      console.error('Export docx failed:', err);
      showToast(typeof err === 'string' ? `导出 Word 失败：${err}` : '导出 Word 失败');
    } finally {
      setExporting(false);
    }
  }, [activeNote, exporting, showToast]);

  const handleCreateFolder = useCallback(
    async (folderName: string) => {
      await invoke('add_folder', { folderPath: folderName });
      await refreshSnapshot();
      setActiveFilter({ kind: 'folder', folder: folderName });
    },
    [refreshSnapshot]
  );

  const handleRenameFolder = useCallback(
    async (oldFolder: string, newFolder: string) => {
      try {
        const snap = await invoke<VaultSnapshot>('rename_folder', {
          oldFolder,
          newFolder,
        });
        setSnapshot(snap);
        setActiveFilter((prev) => {
          if (prev.kind !== 'folder') return prev;
          if (prev.folder === oldFolder) return { kind: 'folder', folder: newFolder };
          if (prev.folder.startsWith(`${oldFolder}/`)) {
            return { kind: 'folder', folder: `${newFolder}${prev.folder.slice(oldFolder.length)}` };
          }
          return prev;
        });
        const currentId = activeNoteIdRef.current;
        const currentRel = activeNoteRelPathRef.current;
        if (currentId && currentRel && currentRel.startsWith(`${oldFolder}/`)) {
          // 笔记 id 是稳定 UUID，重命名文件夹后按 id 重新加载即可拿到新路径
          if (snap.notes.some((n) => n.id === currentId)) {
            await openNoteById(currentId);
          }
        }
        setPendingDeleteFolder((prev) =>
          prev === oldFolder
            ? newFolder
            : prev && prev.startsWith(`${oldFolder}/`)
              ? `${newFolder}${prev.slice(oldFolder.length)}`
              : prev
        );
        setDefaultFolder((prev) => {
          if (!prev) return prev;
          if (prev === oldFolder) return newFolder;
          if (prev.startsWith(`${oldFolder}/`)) return `${newFolder}${prev.slice(oldFolder.length)}`;
          return prev;
        });
        showToast(`文件夹已重命名为「${newFolder}」`);
      } catch (err) {
        console.error('Rename folder failed:', err);
        showToast(typeof err === 'string' ? err : '重命名文件夹失败');
      }
    },
    [openNoteById, showToast]
  );

  const requestDeleteFolder = useCallback((folder: string) => {
    setPendingDeleteFolder(folder);
  }, []);

  const handleConfirmDeleteFolder = useCallback(async () => {
    const folder = pendingDeleteFolder;
    if (!folder) return;
    setPendingDeleteFolder(null);
    try {
      const snap = await invoke<VaultSnapshot>('delete_folder', { folder });
      setSnapshot(snap);
      if (defaultFolder && (defaultFolder === folder || defaultFolder.startsWith(`${folder}/`))) {
        setDefaultFolder(null);
      }
      if (
        activeFilter.kind === 'folder' &&
        (activeFilter.folder === folder || activeFilter.folder.startsWith(`${folder}/`))
      ) {
        setActiveFilter({ kind: 'all' });
      }
      const currentRel = activeNoteRelPathRef.current;
      if (currentRel && currentRel.startsWith(`${folder}/`)) {
        const next = snap.notes.find((n) => !n.trashed);
        if (next) {
          await openNoteById(next.id);
        } else {
          setActiveNote(null);
          setBacklinks([]);
        }
      }
      showToast(`已删除文件夹「${folder}」，其中笔记已移入回收站`);
    } catch (err) {
      console.error('Delete folder failed:', err);
      showToast(typeof err === 'string' ? err : '删除文件夹失败');
    }
  }, [activeFilter, defaultFolder, openNoteById, pendingDeleteFolder, showToast]);

  const handleImportFiles = useCallback(async () => {
    try {
      const selected = await openDialog({
        multiple: true,
        title: '导入文档（支持 Markdown、Word .docx 与含图片的 ZIP 压缩包）',
        filters: [
          {
            name: 'Markdown / Word / ZIP 压缩包',
            extensions: ['md', 'markdown', 'docx', 'zip'],
          },
        ],
      });
      const paths: string[] = Array.isArray(selected)
        ? selected.filter((p): p is string => typeof p === 'string')
        : typeof selected === 'string'
          ? [selected]
          : [];
      if (paths.length === 0) return;
      const folder = activeFilter.kind === 'folder' ? activeFilter.folder : '';
      const result = await invoke<ImportResult>('import_files', { paths, folder });
      await refreshSnapshot();
      if (result.imported > 0) {
        const firstId = result.note_ids[0];
        if (firstId) {
          await openNoteById(firstId);
          if (viewMode === 'gallery') {
            setGalleryNoteOpen(true);
          }
        }
        if (activeFilter.kind === 'trash') {
          setActiveFilter({ kind: 'all' });
        }
        const failed = result.errors.length;
        showToast(
          failed > 0
            ? `已导入 ${result.imported} 篇，${failed} 篇失败`
            : `已导入 ${result.imported} 篇笔记`
        );
        if (failed > 0) {
          console.warn('Some files failed to import:', result.errors);
        }
      } else {
        showToast(result.errors[0] || '导入失败');
      }
    } catch (err) {
      console.error('Import failed:', err);
      showToast('导入失败');
    }
  }, [activeFilter, openNoteById, refreshSnapshot, showToast, viewMode]);

  const handleGalleryFilterSelect = useCallback((f: FilterView) => {
    setSearchQuery('');
    setActiveFilter(f);
  }, []);

  const openNoteFromGallery = useCallback(
    async (id: string) => {
      await openNoteById(id);
      setGalleryNoteOpen(true);
    },
    [openNoteById]
  );

  const handleNoteContextMenu = useCallback((note: NoteMeta, x: number, y: number) => {
    setNoteMenu({ note, x, y });
  }, []);

  const handleRevealNote = useCallback(
    async (note: NoteMeta) => {
      try {
        await invoke('reveal_note_in_folder', { id: note.id });
      } catch (err) {
        console.error('Reveal note failed:', err);
        showToast('无法在文件夹中定位该笔记');
      }
    },
    [showToast]
  );

  const inGalleryView = viewMode === 'gallery';

  const handleResolveSaveConflict = useCallback(
    async (action: 'use_disk' | 'overwrite' | 'dismiss') => {
      const sc = saveConflict;
      if (!sc) return;
      if (action === 'use_disk') {
        setSaveConflict(null);
        await openNoteById(sc.noteId);
        showToast('已加载磁盘上的最新版本');
      } else if (action === 'overwrite') {
        setSaveConflict(null);
        await handleSaveBody(sc.noteId, sc.pendingBody, { force: true });
        showToast('已用当前编辑覆盖磁盘版本');
      } else {
        setSaveConflict(null);
      }
    },
    [saveConflict, openNoteById, handleSaveBody, showToast]
  );

  const renderEditor = (backToGallery?: () => void) => (
    <NoteEditor
      vaultPath={snapshot?.vault_path || ''}
      note={activeNote}
      allNotes={snapshot?.notes || []}
      folders={snapshot?.folders || []}
      backlinks={backlinks}
      sidebarCollapsed={sidebarCollapsed}
      externalUpdatePending={externalUpdatePending}
      saveStatus={saveStatus}
      lastSavedAt={lastSavedAt}
      reloadToken={noteReloadToken}
      lastExternalSyncAt={lastExternalSyncAt}
      saveConflict={
        saveConflict && activeNote?.meta.id === saveConflict.noteId
          ? { diskBody: saveConflict.diskBody, diskUpdatedAt: saveConflict.diskUpdatedAt }
          : null
      }
      onResolveSaveConflict={(action) => void handleResolveSaveConflict(action)}
      onExpandSidebar={() => setSidebarCollapsed(false)}
      onSaveBody={(id, md) => void handleSaveBody(id, md)}
      onRenameNote={(id, t) => void handleRenameNote(id, t)}
      onMoveFolder={(id, f) => void handleMoveFolder(id, f)}
      onTogglePin={(n) => void handleTogglePin(n)}
      onTrashNote={(id) => void handleTrashNote(id)}
      onOpenOrCreateByTitle={(t) => void handleOpenOrCreateByTitle(t)}
      onSelectNoteId={(id) => void openNoteById(id)}
      onSavePastedImage={handleSavePastedImage}
      onOpenSnapshots={() => void handleOpenSnapshots()}
      onOpenExport={() => setShowExport(true)}
      onReloadExternalNote={() => {
        if (activeNote) {
          setExternalUpdatePending(false);
          void openNoteById(activeNote.meta.id);
        }
      }}
      onDismissExternalNotice={() => setExternalUpdatePending(false)}
      onBackToGallery={backToGallery}
    />
  );

  const handleSaveExternalToClip = useCallback(async () => {
    const doc = externalDoc;
    if (!doc) return;
    try {
      const vaultRoot = snapshot?.vault_path || '';
      const toRel = (full: string, root: string): string | null => {
        const f = full.replace(/\\/g, '/');
        const r = root.replace(/\\/g, '/').replace(/\/+$/, '');
        if (!r || !f.toLowerCase().startsWith(`${r.toLowerCase()}/`)) return null;
        return f.slice(r.length + 1);
      };
      let noteId: string | null = null;
      const rel = toRel(doc.path, vaultRoot);
      if (rel) {
        // 外部文档本身就在 Clip 笔记库里：直接打开该笔记进入编辑，不重复导入
        const existing = snapshot?.notes.find(
          (n) => !n.trashed && n.rel_path.toLowerCase() === rel.toLowerCase()
        );
        if (existing) noteId = existing.id;
      }
      if (!noteId) {
        const res = await invoke<ImportResult>('import_files', {
          paths: [doc.path],
          folder: '',
        });
        if (res.imported === 0 || res.note_ids.length === 0) {
          showToast(res.errors[0] || '保存到 Clip 失败');
          return;
        }
        noteId = res.note_ids[0];
        await refreshSnapshot();
      }
      await openNoteById(noteId);
      setExternalDoc(null);
      if (viewMode === 'gallery') setGalleryNoteOpen(true);
      showToast('已保存到 Clip，可开始编辑');
    } catch (err) {
      console.error('Save external doc to Clip failed:', err);
      showToast(typeof err === 'string' && err ? `保存到 Clip 失败：${err}` : '保存到 Clip 失败');
    }
  }, [externalDoc, openNoteById, refreshSnapshot, showToast, snapshot, viewMode]);

  if (externalDoc) {
    const doc = externalDoc;
    return (
      <div className="app-shell is-collapsed is-reader">
        <ReaderView
          docKey={doc.path}
          title={doc.title}
          content={doc.content}
          vaultPath={doc.dir}
          onExit={() => setExternalDoc(null)}
          onSaveToClip={handleSaveExternalToClip}
        />
        {toast && <div className="clip-toast">{toast}</div>}
      </div>
    );
  }

  return (
    <div
      className={`app-shell ${inGalleryView || sidebarCollapsed ? 'is-collapsed' : ''} ${
        inGalleryView ? 'is-gallery' : ''
      }`}
    >
      {!inGalleryView && !sidebarCollapsed && (
        <NoteList
          notes={filteredNotes}
          allNotes={snapshot?.notes || []}
          folders={snapshot?.folders || []}
          conflictCount={snapshot?.conflicts.length || 0}
          trashCount={snapshot?.notes.filter((n) => n.trashed).length || 0}
          activeNoteId={activeNote?.meta.id ?? null}
          activeFilter={activeFilter}
          searchQuery={searchQuery}
          searchInputRef={searchInputRef}
          onSearchChange={setSearchQuery}
          onSelectFilter={handleGalleryFilterSelect}
          onCreateFolder={handleCreateFolder}
          onRenameFolder={(oldF, newF) => void handleRenameFolder(oldF, newF)}
          onDeleteFolder={requestDeleteFolder}
          defaultFolder={defaultFolder}
          onSetDefaultFolder={(f) => void handleSetDefaultFolder(f)}
          onSelectNote={(id) => void openNoteById(id)}
          onCreateNote={() => void handleCreateNote()}
          onTogglePin={(n) => void handleTogglePin(n)}
          onTrashNote={(id) => void handleTrashNote(id)}
          onRestoreNote={(id) => void handleRestoreNote(id)}
          onEmptyTrash={handleRequestEmptyTrash}
          onCollapse={() => setSidebarCollapsed(true)}
          onOpenSettings={() => setShowSettings(true)}
          onNoteContextMenu={handleNoteContextMenu}
        />
      )}

      {inGalleryView ? (
        galleryNoteOpen ? (
          renderEditor(() => setGalleryNoteOpen(false))
        ) : (
          <NoteGallery
            vaultPath={snapshot?.vault_path || ''}
            notes={filteredNotes}
            allNotes={snapshot?.notes || []}
            folders={snapshot?.folders || []}
            activeFilter={activeFilter}
            searchQuery={searchQuery}
            searchInputRef={searchInputRef}
            onSearchChange={setSearchQuery}
            activeNoteId={activeNote?.meta.id ?? null}
            canCreate={activeFilter.kind !== 'trash'}
            trashCount={snapshot?.notes.filter((n) => n.trashed).length || 0}
            conflictCount={snapshot?.conflicts.length || 0}
            onOpenSettings={() => setShowSettings(true)}
            onSelectFilter={handleGalleryFilterSelect}
            onCreateFolder={handleCreateFolder}
            onRenameFolder={(oldF, newF) => void handleRenameFolder(oldF, newF)}
            onDeleteFolder={requestDeleteFolder}
            defaultFolder={defaultFolder}
            onSetDefaultFolder={(f) => void handleSetDefaultFolder(f)}
            onSelectNote={(id) => void openNoteFromGallery(id)}
            onCreateNote={() => void handleCreateNote()}
            onEmptyTrash={handleRequestEmptyTrash}
            onNoteContextMenu={handleNoteContextMenu}
          />
        )
      ) : (
        renderEditor()
      )}

      {showSettings && (
        <SettingsModal
          vaultPath={snapshot?.vault_path || ''}
          theme={theme}
          viewMode={viewMode}
          conflictCount={snapshot?.conflicts.length || 0}
          onClose={() => setShowSettings(false)}
          onSwitchVault={() => void handleSwitchVault()}
          onRescanVault={async () => {
            const snap = await invoke<VaultSnapshot>('rescan_vault');
            setSnapshot(snap);
            showToast('已完成本地库重新扫描');
          }}
          onChangeTheme={async (next) => {
            setTheme(next);
            await invoke('set_theme_pref', { theme: next });
          }}
          onChangeViewMode={applyViewMode}
          onImportFiles={() => {
            setShowSettings(false);
            void handleImportFiles();
          }}
          onOpenConflicts={() => {
            setShowSettings(false);
            setShowConflicts(true);
          }}
        />
      )}

      {showConflicts && snapshot && snapshot.conflicts.length > 0 && (
        <ConflictModal
          conflicts={snapshot.conflicts}
          onClose={() => setShowConflicts(false)}
          onResolve={async (conflictId, originalId, resolution, mergedBody) => {
            await invoke('resolve_note_conflict', {
              conflictId,
              originalId,
              resolution,
              mergedBody: mergedBody ?? null,
            });
            const snap = await refreshSnapshot();
            if (snap.conflicts.length === 0) {
              setShowConflicts(false);
            }
            if (originalId && activeNote?.meta.id === originalId) {
              await openNoteById(originalId);
            }
            showToast('已解决同步冲突');
          }}
        />
      )}

      {showSnapshots && activeNote && (
        <SnapshotModal
          snapshots={snapshots}
          onClose={() => setShowSnapshots(false)}
          onRestoreSnapshot={async (content) => {
            await handleSaveBody(activeNote.meta.id, content, { force: true });
            await openNoteById(activeNote.meta.id);
            setShowSnapshots(false);
            showToast('已恢复所选快照');
          }}
        />
      )}

      {showExport && activeNote && (
        <ExportModal
          exporting={exporting}
          onClose={() => setShowExport(false)}
          onExportPdf={() => void handleExportPdf()}
          onExportLongImage={() => void handleExportLongImage()}
          onExportMarkdownBundle={() => void handleExportMarkdownBundle()}
          onExportDocx={() => void handleExportDocx()}
        />
      )}

      {pendingDeleteFolder && (
        <ConfirmDeleteFolderModal
          folder={pendingDeleteFolder}
          noteCount={
            snapshot?.notes.filter(
              (n) =>
                !n.trashed &&
                (n.folder === pendingDeleteFolder ||
                  n.folder.startsWith(`${pendingDeleteFolder}/`))
            ).length || 0
          }
          onCancel={() => setPendingDeleteFolder(null)}
          onConfirm={() => void handleConfirmDeleteFolder()}
        />
      )}

      {showEmptyTrashConfirm && (
        <ConfirmEmptyTrashModal
          count={snapshot?.notes.filter((n) => n.trashed).length || 0}
          onCancel={() => setShowEmptyTrashConfirm(false)}
          onConfirm={() => {
            setShowEmptyTrashConfirm(false);
            void handleEmptyTrash();
          }}
        />
      )}

      {noteMenu && (
        <NoteContextMenu
          state={noteMenu}
          folders={snapshot?.folders || []}
          onClose={() => setNoteMenu(null)}
          onTogglePin={(n) => void handleTogglePin(n)}
          onTrash={(n) => void handleTrashNote(n.id)}
          onRestore={(n) => void handleRestoreNote(n.id)}
          onReveal={(n) => void handleRevealNote(n)}
          onMoveToFolder={(n, folder) => void handleMoveFolder(n.id, folder)}
        />
      )}
      {toast && <div className="clip-toast">{toast}</div>}
    </div>
  );
};

export default App;
