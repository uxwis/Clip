import { useEffect, useRef, useState } from 'react';
import type { NoteRecord } from '../lib/notes';
import { formatDate } from '../lib/notes';
import type { SyncProgress } from '../lib/graph';
import { setThemeColor } from '../lib/viewport';
import {
  IconBook,
  IconClose,
  IconFolder,
  IconHash,
  IconPin,
  IconSearch,
  IconSliders,
} from './Icons';

export interface SyncUiState {
  status: 'idle' | 'syncing' | 'ok' | 'error';
  message?: string;
  lastSyncAt?: number;
  progress?: SyncProgress;
}

interface Props {
  filtered: NoteRecord[];
  totalCount: number;
  query: string;
  setQuery: (v: string) => void;
  folderFilter: string | null;
  setFolderFilter: (v: string | null) => void;
  tagFilter: string | null;
  setTagFilter: (v: string | null) => void;
  folders: Array<{ name: string; count: number }>;
  tags: Array<{ name: string; count: number }>;
  demoMode: boolean;
  sync: SyncUiState;
  onOpenNote: (path: string) => void;
  onRefresh: () => void;
  onOpenSettings: () => void;
  onExitDemo: () => void;
}

export function NoteListView({
  filtered,
  totalCount,
  query,
  setQuery,
  folderFilter,
  setFolderFilter,
  tagFilter,
  setTagFilter,
  folders,
  tags,
  demoMode,
  sync,
  onOpenNote,
  onRefresh,
  onOpenSettings,
  onExitDemo,
}: Props) {
  const searchRef = useRef<HTMLInputElement>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // 从阅读页返回时若仍在搜索，则保持搜索栏展开
  const [searchOpen, setSearchOpen] = useState(() => query.length > 0);

  const syncing = !demoMode && sync.status === 'syncing';
  const hasFilter = query.length > 0 || folderFilter !== null || tagFilter !== null;

  useEffect(() => {
    if (!searchOpen) return;
    const t = window.setTimeout(() => searchRef.current?.focus(), 80);
    return () => window.clearTimeout(t);
  }, [searchOpen]);

  // 抽屉展开时让状态栏与抽屉同色（--bg-paper），收起后恢复列表底色
  useEffect(() => {
    setThemeColor(drawerOpen ? 'paper' : 'list');
    if (!drawerOpen) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setThemeColor('paper');
    media.addEventListener('change', onChange);
    return () => {
      media.removeEventListener('change', onChange);
      setThemeColor('list');
    };
  }, [drawerOpen]);

  let pillLabel: string;
  let pillTone: 'ok' | 'warn' | 'err' | 'muted';
  if (demoMode) {
    pillLabel = '示例';
    pillTone = 'muted';
  } else if (syncing) {
    pillLabel = '同步中';
    pillTone = 'warn';
  } else if (sync.status === 'error') {
    pillLabel = '同步失败';
    pillTone = 'err';
  } else if (sync.status === 'ok' || sync.lastSyncAt) {
    pillLabel = '已同步';
    pillTone = 'ok';
  } else {
    pillLabel = '待同步';
    pillTone = 'muted';
  }

  const toggleSearch = () => {
    if (searchOpen) {
      setSearchOpen(false);
      if (query) setQuery('');
    } else {
      setSearchOpen(true);
    }
  };

  const selectFolder = (folder: string | null) => {
    setFolderFilter(folder);
    setDrawerOpen(false);
  };

  return (
    <div className="list-page">
      <header className="topbar">
        <div className="topbar-left">
          <button
            type="button"
            className="topbar-brand"
            onClick={() => setDrawerOpen(true)}
            aria-label="打开笔记库导航"
          >
            <img className="brand-logo" src="./logo.svg" alt="" />
            <span className="brand-name">Clip</span>
          </button>
          <button
            type="button"
            className={`sync-pill tone-${pillTone}`}
            onClick={onRefresh}
            disabled={demoMode || syncing}
            aria-label={`${pillLabel}，点击立即同步`}
            title="点击立即同步"
          >
            {syncing ? <span className="sync-spinner" /> : <span className="sync-dot" />}
            {pillLabel}
          </button>
        </div>
        <div className="topbar-actions">
          <button
            type="button"
            className={`icon-btn ${searchOpen ? 'is-active' : ''}`}
            onClick={toggleSearch}
            aria-label={searchOpen ? '关闭搜索' : '搜索'}
            aria-pressed={searchOpen}
          >
            <IconSearch size={20} />
          </button>
        </div>
      </header>

      {!demoMode && sync.status === 'error' && (
        <div className="error-strip">
          <span className="error-dot" />
          <span className="error-text">{sync.message || '同步失败'}</span>
          <button type="button" className="status-action" onClick={onRefresh}>
            重试
          </button>
        </div>
      )}

      {searchOpen && (
        <div className="search-wrap">
          <IconSearch size={17} className="search-icon" />
          <input
            ref={searchRef}
            className="search-input"
            type="search"
            inputMode="search"
            enterKeyHint="search"
            placeholder="搜索标题、正文、标签…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          {query && (
            <button
              type="button"
              className="search-clear"
              onClick={() => {
                setQuery('');
                searchRef.current?.focus();
              }}
              aria-label="清空搜索"
            >
              <IconClose size={15} />
            </button>
          )}
        </div>
      )}

      {tags.length > 0 && (
        <div className="chip-row chip-row-tags" aria-label="标签筛选">
          {tags.slice(0, 30).map((t) => (
            <button
              key={t.name}
              type="button"
              className={`tag-chip ${tagFilter === t.name ? 'is-active' : ''}`}
              onClick={() => setTagFilter(tagFilter === t.name ? null : t.name)}
            >
              <IconHash size={11} />
              <span>{t.name}</span>
            </button>
          ))}
        </div>
      )}

      <main className="note-scroll">
        {hasFilter && (
          <div className="result-summary">
            <span>
              {folderFilter !== null && <span className="summary-folder">{folderFilter} · </span>}
              筛选出 {filtered.length} 篇 / 共 {totalCount} 篇
            </span>
            <button
              type="button"
              className="text-btn small"
              onClick={() => {
                setQuery('');
                setFolderFilter(null);
                setTagFilter(null);
                setSearchOpen(false);
              }}
            >
              清除筛选
            </button>
          </div>
        )}

        {filtered.length === 0 ? (
          <div className="empty-state">
            {totalCount === 0 ? (
              <>
                <div className="empty-title">还没有笔记</div>
                <div className="empty-desc">
                  {demoMode
                    ? '示例笔记为空'
                    : '请确认电脑端 Clip 的笔记库已放在 OneDrive 的 Clip 文件夹，然后点右上角刷新同步。'}
                </div>
                {!demoMode && (
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={onRefresh}
                    disabled={syncing}
                  >
                    立即同步
                  </button>
                )}
              </>
            ) : (
              <>
                <div className="empty-title">没有匹配的笔记</div>
                <div className="empty-desc">换个关键词，或清除下面的筛选条件。</div>
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => {
                    setQuery('');
                    setFolderFilter(null);
                    setTagFilter(null);
                    setSearchOpen(false);
                  }}
                >
                  清除筛选
                </button>
              </>
            )}
          </div>
        ) : (
          <ul className="note-list">
            {filtered.map((note) => (
              <li key={note.path}>
                <button type="button" className="note-card" onClick={() => onOpenNote(note.path)}>
                  <div className="note-card-top">
                    <span className="note-title">
                      {note.pinned && <IconPin size={13} className="pin-mark" />}
                      {note.title}
                    </span>
                  </div>
                  {note.snippet && <div className="note-snippet">{note.snippet}</div>}
                  <div className="note-meta">
                    {note.folder && (
                      <span className="meta-folder">
                        <IconFolder size={12} />
                        {note.folder}
                      </span>
                    )}
                    <span className="meta-date">{formatDate(note.updatedAt)}</span>
                    {note.isConflictCopy && <span className="badge-conflict">冲突副本</span>}
                    {note.tags.slice(0, 3).map((tag) => (
                      <span key={tag} className="meta-tag">
                        #{tag}
                      </span>
                    ))}
                    {note.tags.length > 3 && (
                      <span className="meta-tag">+{note.tags.length - 3}</span>
                    )}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="list-footer-space" />
      </main>

      {drawerOpen && (
        <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)}>
          <aside
            className="drawer"
            onClick={(e) => e.stopPropagation()}
            aria-label="笔记库导航"
          >
            <div className="drawer-head">
              <div className="drawer-brand">
                <img className="drawer-logo" src="./logo.svg" alt="" />
                <span className="drawer-brand-name">Clip</span>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  setDrawerOpen(false);
                  onOpenSettings();
                }}
                aria-label="设置"
              >
                <IconSliders size={21} />
              </button>
            </div>

            <div className="drawer-scroll">
              <div className="drawer-section-label">笔记库</div>
              <button
                type="button"
                className={`drawer-item ${folderFilter === null ? 'is-active' : ''}`}
                onClick={() => selectFolder(null)}
              >
                <IconBook size={18} />
                <span className="drawer-item-name">全部</span>
                <span className="drawer-item-count">{totalCount}</span>
              </button>
              {folders.map((f) => (
                <button
                  key={f.name}
                  type="button"
                  className={`drawer-item ${folderFilter === f.name ? 'is-active' : ''}`}
                  onClick={() => selectFolder(f.name)}
                >
                  <IconFolder size={18} />
                  <span className="drawer-item-name">{f.name}</span>
                  <span className="drawer-item-count">{f.count}</span>
                </button>
              ))}
              {folders.length === 0 && <div className="drawer-empty">暂无文件夹</div>}
            </div>

            {demoMode && (
              <div className="drawer-foot">
                <button
                  type="button"
                  className="drawer-exit"
                  onClick={() => {
                    setDrawerOpen(false);
                    onExitDemo();
                  }}
                >
                  退出示例模式
                </button>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
