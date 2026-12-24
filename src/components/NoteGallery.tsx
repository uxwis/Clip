import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Folder, Pin, Plus, Search, Trash2, X } from 'lucide-react';
import { FilterView, NoteMeta } from '../types';
import { resolveVaultAssetUrl } from '../lib/markdown';
import { formatRelativeTime } from '../lib/format';
import { handleWindowDragMouseDown } from '../lib/windowDrag';
import { WindowControls } from './NoteEditor';
import { FilterDropdown } from './FilterDropdown';
import { BrandLogo } from './BrandLogo';

const COVER_HEIGHTS = [132, 158, 114, 146];

interface NoteGalleryProps {
  vaultPath: string;
  notes: NoteMeta[];
  allNotes: NoteMeta[];
  folders: string[];
  activeFilter: FilterView;
  searchQuery: string;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onSearchChange: (q: string) => void;
  activeNoteId: string | null;
  canCreate: boolean;
  trashCount: number;
  conflictCount: number;
  onOpenSettings: () => void;
  onSelectFilter: (filter: FilterView) => void;
  onCreateFolder: (folderName: string) => void;
  onRenameFolder: (oldFolder: string, newFolder: string) => void;
  onDeleteFolder: (folder: string) => void;
  defaultFolder?: string | null;
  onSetDefaultFolder?: (folder: string | null) => void;
  onSelectNote: (id: string) => void;
  onCreateNote: () => void;
  onEmptyTrash: () => void;
  onNoteContextMenu?: (note: NoteMeta, x: number, y: number) => void;
}

export const NoteGallery: React.FC<NoteGalleryProps> = ({
  vaultPath,
  notes,
  allNotes,
  folders,
  activeFilter,
  searchQuery,
  searchInputRef,
  onSearchChange,
  activeNoteId,
  canCreate,
  trashCount,
  conflictCount,
  onOpenSettings,
  onSelectFilter,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  defaultFolder = null,
  onSetDefaultFolder,
  onSelectNote,
  onCreateNote,
  onEmptyTrash,
  onNoteContextMenu,
}) => {
  const [failedCovers, setFailedCovers] = useState<Record<string, boolean>>({});
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [columnCount, setColumnCount] = useState(5);
  const hasNotes = notes.length > 0;

  // 按窗口宽度自适应计算列数，始终铺满整个容器
  const computeColumns = useCallback(() => {
    const el = gridRef.current;
    if (!el) return;
    const width = el.clientWidth;
    if (width <= 0) return;
    const gap = 16;
    const minCol = 220;
    const next = Math.max(1, Math.floor((width + gap) / (minCol + gap)));
    setColumnCount(next);
  }, []);

  useLayoutEffect(() => {
    computeColumns();
    const el = gridRef.current;
    if (!el) return;
    const ro = new ResizeObserver(computeColumns);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasNotes, computeColumns]);

  // 每次渲染后兜底校正一次，避免热更新或字体加载后列数停留在旧值
  useLayoutEffect(() => {
    computeColumns();
  });

  // 瀑布流：把笔记依次放入当前估算高度最短的一列，避免行间出现大块空白
  const columns = useMemo(() => {
    const cols: Array<Array<{ note: NoteMeta; index: number }>> = Array.from(
      { length: columnCount },
      () => []
    );
    const heights = new Array<number>(columnCount).fill(0);
    notes.forEach((note, index) => {
      const hasCover = !!note.thumbnail && !failedCovers[note.id];
      const coverHeight = hasCover ? COVER_HEIGHTS[index % COVER_HEIGHTS.length] : 0;
      const snippetLen = (note.snippet || '').length;
      const snippetLines = note.snippet ? Math.min(5, Math.max(1, Math.ceil(snippetLen / 26))) : 1;
      const tagsHeight = note.tags.length > 0 ? 26 : 0;
      const estimate = coverHeight + 88 + snippetLines * 21 + tagsHeight;

      let target = 0;
      for (let c = 1; c < heights.length; c++) {
        if (heights[c] < heights[target]) target = c;
      }
      cols[target].push({ note, index });
      heights[target] += estimate + 16;
    });
    return cols;
  }, [notes, columnCount, failedCovers]);

  const emptyText = useMemo(() => {
    if (searchQuery.trim()) return '没有匹配的笔记';
    if (activeFilter.kind === 'trash') return '回收站是空的';
    if (activeFilter.kind === 'pinned') return '还没有置顶的笔记';
    if (activeFilter.kind === 'folder') return '这个文件夹里还没有笔记';
    return '这里还没有笔记';
  }, [activeFilter, searchQuery]);

  return (
    <main className="gallery-pane">
      <header className="gallery-topbar" onMouseDown={handleWindowDragMouseDown}>
        <div className="left-brand-filter">
          <button
            type="button"
            className="logo-settings-btn"
            onClick={onOpenSettings}
            title="打开设置（视图 / 外观 / 本地库 / 同步冲突）"
          >
            {/* 原 Logo 20px 视口内实际图形约 16.7px，这里保持同样的视觉尺寸 */}
            <BrandLogo size={17} />
            {conflictCount > 0 && <span className="conflict-dot" />}
          </button>

          <FilterDropdown
            activeFilter={activeFilter}
            allNotes={allNotes}
            folders={folders}
            onSelectFilter={onSelectFilter}
            onCreateFolder={onCreateFolder}
            onRenameFolder={onRenameFolder}
            onDeleteFolder={onDeleteFolder}
            defaultFolder={defaultFolder}
            onSetDefaultFolder={onSetDefaultFolder}
          />
        </div>

        <div className="gallery-topbar-center">
          <div className="search-box gallery-search-box">
            <Search size={13} className="search-icon" />
            <input
              ref={searchInputRef}
              type="text"
              placeholder="搜索笔记…"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => onSearchChange('')}
                title="清除搜索"
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>

        <div className="gallery-topbar-right">
          {canCreate ? (
            <button
              type="button"
              className="icon-btn"
              onClick={onCreateNote}
              title="新建笔记 (Ctrl+N)"
            >
              <Plus size={16} />
            </button>
          ) : (
            <button
              type="button"
              className="icon-btn danger"
              onClick={onEmptyTrash}
              disabled={trashCount === 0}
              title={trashCount > 0 ? '清空回收站' : '回收站已空'}
              aria-label="清空回收站"
            >
              <Trash2 size={16} />
            </button>
          )}
          <WindowControls />
        </div>
      </header>

      <div className="gallery-scroll">
        <div className="gallery-inner">
          {notes.length === 0 ? (
            <div className="gallery-empty">
              <p>{emptyText}</p>
              {canCreate && !searchQuery.trim() && activeFilter.kind === 'all' && (
                <button type="button" className="btn-primary-xs" onClick={onCreateNote}>
                  新建第一篇笔记
                </button>
              )}
            </div>
          ) : (
            <div
              ref={gridRef}
              className="gallery-grid"
              style={{ gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))` }}
            >
              {columns.map((column, colIndex) => (
                <div className="gallery-col" key={colIndex}>
                  {column.map(({ note, index }) => {
                    const isActive = note.id === activeNoteId;
                    const cover =
                      note.thumbnail && !failedCovers[note.id]
                        ? resolveVaultAssetUrl(vaultPath, note.thumbnail)
                        : '';
                    const coverHeight = COVER_HEIGHTS[index % COVER_HEIGHTS.length];
                    const tags = note.tags.slice(0, 3);

                    return (
                      <button
                        key={note.id}
                        type="button"
                        className={`gallery-card ${isActive ? 'is-active' : ''}`}
                        onClick={() => onSelectNote(note.id)}
                        onContextMenu={(e) => {
                          if (!onNoteContextMenu) return;
                          e.preventDefault();
                          onNoteContextMenu(note, e.clientX, e.clientY);
                        }}
                        title={note.title || '无标题笔记'}
                      >
                        {cover && (
                          <div className="gallery-card-cover" style={{ height: coverHeight }}>
                            <img
                              src={cover}
                              alt=""
                              loading="lazy"
                              draggable={false}
                              onError={() =>
                                setFailedCovers((prev) => ({ ...prev, [note.id]: true }))
                              }
                            />
                          </div>
                        )}

                        <div className="gallery-card-body">
                          <div className="gallery-card-top">
                            <h3 className="gallery-card-title">
                              {note.title || '无标题笔记'}
                            </h3>
                            {note.pinned && <Pin size={12} className="gallery-pin" />}
                          </div>

                          {note.snippet ? (
                            <p className="gallery-card-snippet">{note.snippet}</p>
                          ) : (
                            <p className="gallery-card-snippet is-empty">
                              空白笔记，点击开始书写…
                            </p>
                          )}

                          {tags.length > 0 && (
                            <div className="gallery-card-tags">
                              {tags.map((tag) => (
                                <span key={tag} className="gallery-tag">
                                  #{tag}
                                </span>
                              ))}
                            </div>
                          )}

                          <div className="gallery-card-footer">
                            <span>{formatRelativeTime(note.updated_at)}</span>
                            <span className="gallery-dot">·</span>
                            <span>{note.word_count} 字</span>
                            {note.folder && (
                              <span className="gallery-card-folder">
                                <Folder size={11} />
                                {note.folder}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </main>
  );
};
