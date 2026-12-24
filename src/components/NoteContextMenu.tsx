import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  Pin,
  PinOff,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { NoteMeta } from '../types';

export interface NoteContextMenuState {
  note: NoteMeta;
  x: number;
  y: number;
}

interface NoteContextMenuProps {
  state: NoteContextMenuState;
  folders: string[];
  onClose: () => void;
  onTogglePin: (note: NoteMeta) => void;
  onTrash: (note: NoteMeta) => void;
  onRestore: (note: NoteMeta) => void;
  onReveal: (note: NoteMeta) => void;
  onMoveToFolder: (note: NoteMeta, folder: string) => void;
}

export const NoteContextMenu: React.FC<NoteContextMenuProps> = ({
  state,
  folders,
  onClose,
  onTogglePin,
  onTrash,
  onRestore,
  onReveal,
  onMoveToFolder,
}) => {
  const { note } = state;
  const [moveOpen, setMoveOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Clamp inside the viewport so the menu never opens off-screen.
  const menuWidth = 196;
  const submenuCount = moveOpen ? folders.length + 2 : 0;
  const menuHeight = (note.trashed ? 150 : 134) + submenuCount * 30;
  const left = Math.min(state.x, window.innerWidth - menuWidth - 8);
  const top = Math.min(
    state.y,
    window.innerHeight - Math.min(menuHeight, window.innerHeight - 16) - 8
  );
  const style: React.CSSProperties = { left: Math.max(8, left), top: Math.max(8, top) };

  const run = (fn: () => void) => {
    onClose();
    fn();
  };

  const moveTo = (folder: string) => {
    run(() => onMoveToFolder(note, folder));
  };

  return (
    <div
      className="note-context-backdrop"
      onClick={onClose}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div
        className="note-context-menu"
        style={style}
        onClick={(e) => e.stopPropagation()}
        role="menu"
      >
        {!note.trashed && (
          <>
            <button
              type="button"
              className="note-context-item"
              role="menuitem"
              onClick={() => run(() => onTogglePin(note))}
            >
              {note.pinned ? <PinOff size={14} /> : <Pin size={14} />}
              <span>{note.pinned ? '取消置顶' : '置顶笔记'}</span>
            </button>
            <button
              type="button"
              className="note-context-item"
              role="menuitem"
              onClick={() => run(() => onReveal(note))}
            >
              <FolderOpen size={14} />
              <span>在文件夹中显示</span>
            </button>
            <button
              type="button"
              className={`note-context-item ${moveOpen ? 'is-open' : ''}`}
              role="menuitem"
              aria-expanded={moveOpen}
              onClick={(e) => {
                e.stopPropagation();
                setMoveOpen((v) => !v);
              }}
            >
              <Folder size={14} />
              <span>移动至</span>
              <span className="note-context-caret">
                {moveOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </span>
            </button>
            {moveOpen && (
              <div className="note-context-submenu" role="group">
                <button
                  type="button"
                  className={`note-context-subitem ${!note.folder ? 'is-current' : ''}`}
                  onClick={() => moveTo('')}
                >
                  根目录
                </button>
                {folders.map((folder) => (
                  <button
                    key={folder}
                    type="button"
                    className={`note-context-subitem ${note.folder === folder ? 'is-current' : ''}`}
                    onClick={() => moveTo(folder)}
                  >
                    {folder}
                  </button>
                ))}
                <div className="note-context-subdivider" />
                <button
                  type="button"
                  className="note-context-subitem danger"
                  onClick={() => run(() => onTrash(note))}
                >
                  回收站
                </button>
              </div>
            )}
          </>
        )}
        {note.trashed && (
          <>
            <button
              type="button"
              className="note-context-item"
              role="menuitem"
              onClick={() => run(() => onRestore(note))}
            >
              <RotateCcw size={14} />
              <span>恢复笔记</span>
            </button>
            <button
              type="button"
              className="note-context-item"
              role="menuitem"
              onClick={() => run(() => onReveal(note))}
            >
              <FolderOpen size={14} />
              <span>在文件夹中显示</span>
            </button>
            <div className="note-context-divider" />
            <button
              type="button"
              className="note-context-item danger"
              role="menuitem"
              onClick={() => run(() => onTrash(note))}
            >
              <Trash2 size={14} />
              <span>彻底删除</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
};
