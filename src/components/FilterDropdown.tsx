import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Folder,
  FolderPlus,
  MoreHorizontal,
  Notebook,
  Pencil,
  Pin,
  Star,
  Trash2,
} from 'lucide-react';
import { FilterView, NoteMeta } from '../types';

export function describeFilter(filter: FilterView): string {
  switch (filter.kind) {
    case 'all':
      return '全部笔记';
    case 'pinned':
      return '置顶';
    case 'trash':
      return '回收站';
    case 'folder':
      return filter.folder;
  }
}

interface FilterDropdownProps {
  activeFilter: FilterView;
  allNotes: NoteMeta[];
  folders: string[];
  onSelectFilter: (filter: FilterView) => void;
  onCreateFolder: (folderName: string) => void;
  onRenameFolder: (oldFolder: string, newFolder: string) => void;
  onDeleteFolder: (folder: string) => void;
  defaultFolder?: string | null;
  onSetDefaultFolder?: (folder: string | null) => void;
}

export const FilterDropdown: React.FC<FilterDropdownProps> = ({
  activeFilter,
  allNotes,
  folders,
  onSelectFilter,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  defaultFolder = null,
  onSetDefaultFolder,
}) => {
  const [filterOpen, setFilterOpen] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [folderMenu, setFolderMenu] = useState<{
    folder: string;
    top: number;
    left: number;
  } | null>(null);
  const renameDoneRef = useRef(false);

  useEffect(() => {
    if (!filterOpen) setFolderMenu(null);
  }, [filterOpen]);

  const counts = useMemo(() => {
    const active = allNotes.filter((n) => !n.trashed);
    const byFolder: Record<string, number> = {};
    for (const n of active) {
      if (n.folder) {
        byFolder[n.folder] = (byFolder[n.folder] || 0) + 1;
      }
    }
    return {
      all: active.length,
      pinned: active.filter((n) => n.pinned).length,
      trash: allNotes.filter((n) => n.trashed).length,
      byFolder,
    };
  }, [allNotes]);

  const startRename = (folder: string) => {
    renameDoneRef.current = false;
    setCreatingFolder(false);
    setRenamingFolder(folder);
    setRenameValue(folder);
  };

  const cancelRename = () => {
    renameDoneRef.current = true;
    setRenamingFolder(null);
    setRenameValue('');
  };

  const commitRename = (oldFolder: string) => {
    if (renameDoneRef.current) return;
    const cleaned = renameValue.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!cleaned || cleaned === oldFolder) {
      cancelRename();
      return;
    }
    renameDoneRef.current = true;
    setRenamingFolder(null);
    setRenameValue('');
    setFilterOpen(false);
    onRenameFolder(oldFolder, cleaned);
  };

  return (
    <div className="filter-anchor">
      <button
        type="button"
        className="filter-trigger-btn"
        onClick={() => setFilterOpen((v) => !v)}
        title="切换文件夹分类"
      >
        <span className="filter-trigger-text">{describeFilter(activeFilter)}</span>
        <ChevronDown size={14} />
      </button>

      {filterOpen && (
        <>
          <div className="popover-backdrop" onClick={() => setFilterOpen(false)} />
          <div className="filter-popover">
            <div
              className={`filter-pop-item ${activeFilter.kind === 'all' ? 'is-active' : ''}`}
              onClick={() => {
                onSelectFilter({ kind: 'all' });
                setFilterOpen(false);
              }}
            >
              <Notebook size={14} />
              <span className="filter-pop-label">全部笔记</span>
              <span className="filter-pop-count">{counts.all}</span>
            </div>
            <div
              className={`filter-pop-item ${
                activeFilter.kind === 'pinned' ? 'is-active' : ''
              }`}
              onClick={() => {
                onSelectFilter({ kind: 'pinned' });
                setFilterOpen(false);
              }}
            >
              <Pin size={14} />
              <span className="filter-pop-label">置顶</span>
              <span className="filter-pop-count">{counts.pinned}</span>
            </div>
            <div
              className={`filter-pop-item ${
                activeFilter.kind === 'trash' ? 'is-active' : ''
              }`}
              onClick={() => {
                onSelectFilter({ kind: 'trash' });
                setFilterOpen(false);
              }}
            >
              <Trash2 size={14} />
              <span className="filter-pop-label">回收站</span>
              <span className="filter-pop-count">{counts.trash}</span>
            </div>

            <div className="filter-pop-divider" />
            <div className="filter-pop-section">
              <span>文件夹</span>
              <button
                type="button"
                className="icon-btn"
                title="新建文件夹"
                onClick={() => {
                  setRenamingFolder(null);
                  setCreatingFolder((v) => !v);
                }}
              >
                <FolderPlus size={13} />
              </button>
            </div>
            {creatingFolder && (
              <form
                className="inline-folder-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const cleaned = newFolderName.trim();
                  if (cleaned) {
                    onCreateFolder(cleaned);
                    setFilterOpen(false);
                  }
                  setNewFolderName('');
                  setCreatingFolder(false);
                }}
              >
                <input
                  type="text"
                  autoFocus
                  placeholder="例如：工作/周报"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                />
              </form>
            )}
            {folders.length === 0 ? (
              <div className="filter-pop-empty">暂无子文件夹</div>
            ) : (
              folders.map((folder) =>
                renamingFolder === folder ? (
                  <form
                    key={folder}
                    className="inline-folder-form folder-rename-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      commitRename(folder);
                    }}
                  >
                    <input
                      type="text"
                      autoFocus
                      placeholder="新的文件夹名称或路径"
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onFocus={(e) => e.currentTarget.select()}
                      onBlur={() => commitRename(folder)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          cancelRename();
                        }
                      }}
                    />
                  </form>
                ) : (
                  <div
                    key={folder}
                    className={`filter-pop-item filter-folder-item ${
                      activeFilter.kind === 'folder' && activeFilter.folder === folder
                        ? 'is-active'
                        : ''
                    }`}
                    onClick={() => {
                      onSelectFilter({ kind: 'folder', folder });
                      setFilterOpen(false);
                    }}
                  >
                    <Folder size={13} />
                    <span className="filter-pop-label">{folder}</span>
                    <span className="filter-folder-tail">
                      <button
                        type="button"
                        className={`folder-more-btn ${
                          folderMenu?.folder === folder ? 'is-open' : ''
                        }`}
                        title="更多操作"
                        aria-label="文件夹更多操作"
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          setFolderMenu((prev) =>
                            prev?.folder === folder
                              ? null
                              : {
                                  folder,
                                  top: rect.bottom + 4,
                                  left: Math.max(8, Math.min(rect.right - 124, window.innerWidth - 132)),
                                }
                          );
                        }}
                      >
                        <MoreHorizontal size={14} />
                      </button>
                      <span className="filter-pop-count">{counts.byFolder[folder] || 0}</span>
                    </span>
                  </div>
                )
              )
            )}

            {folderMenu && (
              <>
                <div
                  className="folder-menu-backdrop"
                  onClick={(e) => {
                    e.stopPropagation();
                    setFolderMenu(null);
                  }}
                />
                <div
                  className="folder-action-menu"
                  style={{ top: folderMenu.top, left: folderMenu.left }}
                >
                  <button
                    type="button"
                    className="folder-menu-item"
                    onClick={(e) => {
                      e.stopPropagation();
                      const target = folderMenu.folder;
                      const isDefault = defaultFolder === target;
                      setFolderMenu(null);
                      setFilterOpen(false);
                      onSetDefaultFolder?.(isDefault ? null : target);
                    }}
                  >
                    <Star size={12} />
                    <span>{defaultFolder === folderMenu.folder ? '取消默认' : '设为默认'}</span>
                  </button>
                  <button
                    type="button"
                    className="folder-menu-item"
                    onClick={(e) => {
                      e.stopPropagation();
                      const target = folderMenu.folder;
                      setFolderMenu(null);
                      startRename(target);
                    }}
                  >
                    <Pencil size={12} />
                    <span>重命名</span>
                  </button>
                  <button
                    type="button"
                    className="folder-menu-item danger"
                    onClick={(e) => {
                      e.stopPropagation();
                      const target = folderMenu.folder;
                      setFolderMenu(null);
                      setFilterOpen(false);
                      onDeleteFolder(target);
                    }}
                  >
                    <Trash2 size={12} />
                    <span>删除</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
};
