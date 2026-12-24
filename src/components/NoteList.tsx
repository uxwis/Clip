import React from 'react';
import {
  PanelLeftClose,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { FilterView, NoteMeta } from '../types';
import { formatRelativeTime } from '../lib/format';
import { handleWindowDragMouseDown } from '../lib/windowDrag';
import { FilterDropdown } from './FilterDropdown';
import { BrandLogo } from './BrandLogo';

interface NoteListProps {
  notes: NoteMeta[];
  allNotes: NoteMeta[];
  folders: string[];
  conflictCount: number;
  trashCount: number;
  activeNoteId: string | null;
  activeFilter: FilterView;
  searchQuery: string;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onSearchChange: (q: string) => void;
  onSelectFilter: (filter: FilterView) => void;
  onCreateFolder: (folderName: string) => void;
  onRenameFolder: (oldFolder: string, newFolder: string) => void;
  onDeleteFolder: (folder: string) => void;
  defaultFolder?: string | null;
  onSetDefaultFolder?: (folder: string | null) => void;
  onSelectNote: (id: string) => void;
  onCreateNote: () => void;
  onTogglePin: (note: NoteMeta) => void;
  onTrashNote: (id: string) => void;
  onRestoreNote: (id: string) => void;
  onEmptyTrash: () => void;
  onCollapse: () => void;
  onOpenSettings: () => void;
  onNoteContextMenu?: (note: NoteMeta, x: number, y: number) => void;
}

export const NoteList: React.FC<NoteListProps> = ({
  notes,
  allNotes,
  folders,
  conflictCount,
  trashCount,
  activeNoteId,
  activeFilter,
  searchQuery,
  searchInputRef,
  onSearchChange,
  onSelectFilter,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  defaultFolder = null,
  onSetDefaultFolder,
  onSelectNote,
  onCreateNote,
  onTogglePin,
  onTrashNote,
  onRestoreNote,
  onEmptyTrash,
  onCollapse,
  onOpenSettings,
  onNoteContextMenu,
}) => {
  return (
    <aside className="left-pane">
      <div className="left-pane-header" onMouseDown={handleWindowDragMouseDown}>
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

        <div className="left-header-actions">
          {activeFilter.kind === 'trash' ? (
            <button
              type="button"
              className="icon-btn danger"
              onClick={onEmptyTrash}
              disabled={trashCount === 0}
              title={trashCount > 0 ? '清空回收站' : '回收站已空'}
              aria-label="清空回收站"
            >
              <Trash2 size={15} />
            </button>
          ) : (
            <button
              type="button"
              className="icon-btn"
              onClick={onCreateNote}
              title="新建笔记 (Ctrl+N)"
            >
              <Plus size={16} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={onCollapse}
            title="收起列表 (Ctrl+\)"
          >
            <PanelLeftClose size={15} />
          </button>
        </div>
      </div>

      <div className="left-search-wrap">
        <div className="search-box">
          <Search size={13} className="search-icon" />
          <input
            ref={searchInputRef}
            type="text"
            placeholder="搜索笔记..."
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

      <div className="notelist-scroll">
        {notes.length === 0 ? (
          <div className="notelist-empty">
            <p>{searchQuery ? '无匹配笔记' : '暂无笔记'}</p>
            {activeFilter.kind !== 'trash' && !searchQuery && (
              <button type="button" className="btn-secondary-xs" onClick={onCreateNote}>
                新建笔记
              </button>
            )}
          </div>
        ) : (
          notes.map((note) => {
            const isActive = note.id === activeNoteId;
            return (
              <div
                key={note.id}
                className={`note-row ${isActive ? 'is-active' : ''}`}
                onClick={() => onSelectNote(note.id)}
                onContextMenu={(e) => {
                  if (!onNoteContextMenu) return;
                  const target = e.target as HTMLElement | null;
                  if (target?.closest('input, textarea, [contenteditable="true"]')) return;
                  e.preventDefault();
                  onNoteContextMenu(note, e.clientX, e.clientY);
                }}
              >
                <div className="note-row-top">
                  <div className="note-row-title">
                    {note.pinned && <Pin size={11} className="pin-badge" />}
                    <span>{note.title}</span>
                  </div>
                  <div className="note-row-actions">
                    {!note.trashed && (
                      <button
                        type="button"
                        className={`icon-btn ${note.pinned ? 'is-pinned' : ''}`}
                        title={note.pinned ? '取消置顶' : '置顶'}
                        onClick={(e) => {
                          e.stopPropagation();
                          onTogglePin(note);
                        }}
                      >
                        <Pin size={12} />
                      </button>
                    )}
                    {note.trashed && (
                      <button
                        type="button"
                        className="icon-btn"
                        title="恢复"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRestoreNote(note.id);
                        }}
                      >
                        <RotateCcw size={12} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-btn danger"
                      title={note.trashed ? '彻底删除' : '删除'}
                      onClick={(e) => {
                        e.stopPropagation();
                        onTrashNote(note.id);
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {note.snippet && <p className="note-row-snippet">{note.snippet}</p>}

                <div className="note-row-meta">
                  <span>{formatRelativeTime(note.updated_at)}</span>
                  {note.folder && <span className="note-row-folder">{note.folder}</span>}
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
