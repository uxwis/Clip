import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  AlertTriangle,
  Download,
  FileArchive,
  HardDrive,
  History,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Moon,
  Printer,
  RefreshCw,
  RotateCcw,
  Settings,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ConflictPair, NoteMeta, SnapshotHistoryItem, ViewMode } from '../types';

interface SettingsModalProps {
  vaultPath: string;
  theme: 'light' | 'dark';
  viewMode: ViewMode;
  conflictCount: number;
  onClose: () => void;
  onSwitchVault: () => void;
  onRescanVault: () => void;
  onChangeTheme: (theme: 'light' | 'dark') => void;
  onChangeViewMode: (mode: ViewMode) => void;
  onImportFiles: () => void;
  onOpenConflicts: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  vaultPath,
  theme,
  viewMode,
  conflictCount,
  onClose,
  onSwitchVault,
  onRescanVault,
  onChangeTheme,
  onChangeViewMode,
  onImportFiles,
  onOpenConflicts,
}) => {
  const [appVersion, setAppVersion] = useState('');
  useEffect(() => {
    invoke<string>('get_app_version')
      .then((v) => setAppVersion(v))
      .catch(() => {});
  }, []);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-compact settings-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <Settings size={17} />
            <h3>设置</h3>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="settings-group">
          <div className="settings-label">外观主题</div>
          <div className="settings-option-row">
            <span className="settings-option-name">主题</span>
            <button
              type="button"
              className="btn-secondary-xs settings-toggle-btn"
              onClick={() => onChangeTheme(theme === 'light' ? 'dark' : 'light')}
            >
              {theme === 'light' ? <Moon size={13} /> : <Sun size={13} />}
              <span>{theme === 'light' ? '切换深色' : '切换浅色'}</span>
            </button>
          </div>
          <div className="settings-option-row">
            <span className="settings-option-name settings-option-with-kbd">
              界面视图
              <span className="settings-shortcut-inline" aria-hidden="true">
                <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd>
              </span>
            </span>
            <button
              type="button"
              className="btn-secondary-xs settings-toggle-btn"
              title={viewMode === 'list' ? '切换到宫格视图 (Ctrl+Shift+V)' : '切换到列表视图 (Ctrl+Shift+V)'}
              onClick={() => onChangeViewMode(viewMode === 'list' ? 'gallery' : 'list')}
            >
              {viewMode === 'list' ? <LayoutGrid size={13} /> : <List size={13} />}
              <span>{viewMode === 'list' ? '切换宫格' : '切换列表'}</span>
            </button>
          </div>
        </div>

        <div className="settings-group">
          <div className="settings-label">本地笔记库（网盘同步目录）</div>
          <div className="settings-path" title={vaultPath}>
            <HardDrive size={14} />
            <span>{vaultPath || '默认库'}</span>
          </div>
          <div className="settings-actions">
            <button type="button" className="btn-secondary-xs" onClick={onSwitchVault}>
              切换库目录
            </button>
            <button type="button" className="btn-secondary-xs" onClick={onRescanVault}>
              <RefreshCw size={12} />
              <span>重新扫描索引</span>
            </button>
          </div>
        </div>

        <div className="settings-group">
          <div className="settings-label">导入文档</div>
          <div className="settings-row">
            <span
              className="settings-desc"
              title="支持导入 .md、.markdown、.docx 以及包含 Markdown 与图片的 .zip 压缩包"
            >
              支持 Markdown、Word 与含图片 ZIP
            </span>
            <button type="button" className="btn-secondary-xs" onClick={onImportFiles}>
              <Upload size={12} />
              <span>导入文件…</span>
            </button>
          </div>
        </div>

        <div className="settings-group">
          <div className="settings-label">网盘同步冲突</div>
          <div className="settings-row">
            <span className="settings-desc">
              {conflictCount > 0
                ? `检测到 ${conflictCount} 个网盘冲突副本`
                : '当前无同步冲突'}
            </span>
            {conflictCount > 0 && (
              <button type="button" className="btn-primary-xs" onClick={onOpenConflicts}>
                处理冲突
              </button>
            )}
          </div>
        </div>

        {appVersion && <div className="settings-version">Clip v{appVersion}</div>}
      </div>
    </div>
  );
};

interface ConflictModalProps {
  conflicts: ConflictPair[];
  onClose: () => void;
  onResolve: (
    conflictId: string,
    originalId: string | null,
    resolution: 'keep_original' | 'keep_conflict' | 'save_merged',
    mergedBody?: string
  ) => Promise<void>;
}

export const ConflictModal: React.FC<ConflictModalProps> = ({
  conflicts,
  onClose,
  onResolve,
}) => {
  const [idx, setIdx] = useState(0);
  const current = conflicts[Math.min(idx, Math.max(conflicts.length - 1, 0))];
  const [mergedText, setMergedText] = useState(() =>
    current
      ? `${current.original_content || ''}\n\n---\n### 冲突副本内容\n\n${current.conflict_content}`
      : ''
  );
  const [showMergeEditor, setShowMergeEditor] = useState(false);

  if (!current) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <AlertTriangle size={18} className="conflict-inline-icon" />
            <h3>
              网盘同步冲突对比 ({idx + 1}/{conflicts.length})
            </h3>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <p className="modal-subtitle">
          检测到冲突文件：<code>{current.conflict_id}</code>
          {current.original_id ? (
            <>
              ，对应主笔记：<code>{current.original_id}</code>
            </>
          ) : (
            '（未找到同名原文件，可直接保留并规范化文件名）'
          )}
        </p>

        {!showMergeEditor ? (
          <div className="diff-columns">
            <div className="diff-pane">
              <div className="diff-pane-title">当前主笔记版本</div>
              <pre className="diff-pre">
                {current.original_content ?? '（无对应原文件）'}
              </pre>
            </div>
            <div className="diff-pane">
              <div className="diff-pane-title">网盘冲突副本</div>
              <pre className="diff-pre">{current.conflict_content}</pre>
            </div>
          </div>
        ) : (
          <div className="merge-editor-wrap">
            <div className="diff-pane-title">手动合并内容（保存为 Markdown）</div>
            <textarea
              className="merge-textarea"
              value={mergedText}
              onChange={(e) => setMergedText(e.target.value)}
            />
          </div>
        )}

        <div className="modal-actions">
          {conflicts.length > 1 && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setIdx((idx + 1) % conflicts.length);
                setShowMergeEditor(false);
              }}
            >
              切换下一条
            </button>
          )}
          <div className="spacer" />
          {current.original_id && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() =>
                onResolve(current.conflict_id, current.original_id, 'keep_original')
              }
            >
              保留主版本
            </button>
          )}
          <button
            type="button"
            className="btn-secondary"
            onClick={() =>
              onResolve(current.conflict_id, current.original_id, 'keep_conflict')
            }
          >
            采用冲突副本
          </button>
          {!showMergeEditor ? (
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                setMergedText(
                  `${current.original_content || ''}\n\n---\n\n${current.conflict_content}`
                );
                setShowMergeEditor(true);
              }}
            >
              合并两边内容
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary"
              onClick={() =>
                onResolve(
                  current.conflict_id,
                  current.original_id,
                  'save_merged',
                  mergedText
                )
              }
            >
              保存合并结果
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

interface SnapshotModalProps {
  snapshots: SnapshotHistoryItem[];
  onClose: () => void;
  onRestoreSnapshot: (content: string) => void;
}

export const SnapshotModal: React.FC<SnapshotModalProps> = ({
  snapshots,
  onClose,
  onRestoreSnapshot,
}) => {
  const [selectedId, setSelectedId] = useState<number>(snapshots[0]?.id ?? -1);
  const active = snapshots.find((s) => s.id === selectedId) || snapshots[0];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <History size={18} />
            <h3>本机历史快照</h3>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {snapshots.length === 0 ? (
          <p className="modal-subtitle">当前笔记暂无历史快照，编辑保存后会自动生成。</p>
        ) : (
          <div className="snapshot-layout">
            <div className="snapshot-list">
              {snapshots.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`snapshot-item ${active?.id === item.id ? 'is-active' : ''}`}
                  onClick={() => setSelectedId(item.id)}
                >
                  <div className="snapshot-time">
                    {new Date(item.saved_at * 1000).toLocaleString('zh-CN')}
                  </div>
                  <div className="snapshot-preview">{item.preview || '（空白内容）'}</div>
                </button>
              ))}
            </div>
            <div className="snapshot-viewer">
              <pre className="diff-pre">{active?.content}</pre>
            </div>
          </div>
        )}

        <div className="modal-actions">
          <div className="spacer" />
          <button type="button" className="btn-secondary" onClick={onClose}>
            关闭
          </button>
          {active && (
            <button
              type="button"
              className="btn-primary"
              onClick={() => onRestoreSnapshot(active.content)}
            >
              <RotateCcw size={14} /> 恢复此版本
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

interface ExportModalProps {
  noteTitle: string;
  exporting?: boolean;
  onClose: () => void;
  onExportPdf: () => void;
  onExportLongImage: () => void;
  onExportMarkdownBundle: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  noteTitle,
  exporting = false,
  onClose,
  onExportPdf,
  onExportLongImage,
  onExportMarkdownBundle,
}) => {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-compact" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <Download size={18} />
            <h3>导出：{noteTitle}</h3>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="export-options">
          <button
            type="button"
            className="export-card"
            disabled={exporting}
            onClick={onExportPdf}
          >
            <Printer size={18} />
            <div>
              <div className="export-card-title">直接导出 PDF</div>
              <div className="export-card-desc">跳过预览直接生成 PDF 文件，保留舒适页边距</div>
            </div>
          </button>
          <button
            type="button"
            className="export-card"
            disabled={exporting}
            onClick={onExportLongImage}
          >
            <ImageIcon size={18} />
            <div>
              <div className="export-card-title">导出长图 (PNG)</div>
              <div className="export-card-desc">高清整篇长图渲染，适合手机分享与保存</div>
            </div>
          </button>
          <button
            type="button"
            className="export-card"
            disabled={exporting}
            onClick={onExportMarkdownBundle}
          >
            <FileArchive size={18} />
            <div>
              <div className="export-card-title">导出 Markdown 打包</div>
              <div className="export-card-desc">复制 .md 与关联图片附件至指定目录</div>
            </div>
          </button>
        </div>
      </div>
    </div>
  );
};

interface ConfirmEmptyTrashModalProps {
  count: number;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ConfirmEmptyTrashModal: React.FC<ConfirmEmptyTrashModalProps> = ({
  count,
  onCancel,
  onConfirm,
}) => {
  const hasItems = count > 0;
  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal-card modal-compact" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <Trash2 size={17} />
            <h3>清空回收站</h3>
          </div>
          <button type="button" className="icon-btn" onClick={onCancel} aria-label="关闭">
            <X size={16} />
          </button>
        </div>
        <p className="modal-subtitle">
          {hasItems
            ? `将永久删除回收站中的 ${count} 条笔记，此操作无法恢复。`
            : '回收站已经是空的。'}
        </p>
        <div className="modal-actions">
          <span className="spacer" />
          <button type="button" className="btn-secondary" onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn-primary btn-danger-solid"
            onClick={onConfirm}
            disabled={!hasItems}
          >
            清空
          </button>
        </div>
      </div>
    </div>
  );
};

interface ConfirmDeleteFolderModalProps {
  folder: string;
  noteCount: number;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ConfirmDeleteFolderModal: React.FC<ConfirmDeleteFolderModalProps> = ({
  folder,
  noteCount,
  onCancel,
  onConfirm,
}) => {
  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal-card modal-compact" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <AlertTriangle size={17} className="conflict-inline-icon" />
            <h3>删除文件夹</h3>
          </div>
          <button type="button" className="icon-btn" onClick={onCancel} aria-label="关闭">
            <X size={16} />
          </button>
        </div>
        <p className="modal-subtitle">
          确定删除文件夹 <code>{folder}</code> 吗？
          {noteCount > 0
            ? `其中的 ${noteCount} 篇笔记将被移入回收站（可随时恢复），文件夹本身会被删除。`
            : '该文件夹为空，删除后不可恢复。'}
        </p>
        <div className="modal-actions">
          <span className="spacer" />
          <button type="button" className="btn-secondary" onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn-primary btn-danger-solid"
            onClick={onConfirm}
          >
            删除文件夹
          </button>
        </div>
      </div>
    </div>
  );
};

interface QuickLinkModalProps {
  notes: NoteMeta[];
  onClose: () => void;
  onPickTarget: (targetTitle: string) => void;
}

export const QuickLinkModal: React.FC<QuickLinkModalProps> = ({
  notes,
  onClose,
  onPickTarget,
}) => {
  const [query, setQuery] = useState('');
  const filtered = notes
    .filter((n) => !n.trashed)
    .filter(
      (n) =>
        !query.trim() || n.title.toLowerCase().includes(query.trim().toLowerCase())
    )
    .slice(0, 12);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-compact" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>插入子页面 / 双向链接</h3>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <input
          type="text"
          className="quicklink-input"
          autoFocus
          placeholder="搜索已有笔记标题，或输入新标题直接创建..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && query.trim()) {
              e.preventDefault();
              onPickTarget(query.trim());
            }
          }}
        />
        <div className="quicklink-list">
          {filtered.map((n) => (
            <button
              key={n.id}
              type="button"
              className="quicklink-item"
              onClick={() => onPickTarget(n.title)}
            >
              <span className="quicklink-title">{n.title}</span>
              <span className="quicklink-folder">{n.folder || '根目录'}</span>
            </button>
          ))}
          {query.trim() &&
            !filtered.some(
              (n) => n.title.toLowerCase() === query.trim().toLowerCase()
            ) && (
              <button
                type="button"
                className="quicklink-item is-create"
                onClick={() => onPickTarget(query.trim())}
              >
                <span>+ 创建并链接「{query.trim()}」</span>
              </button>
            )}
        </div>
      </div>
    </div>
  );
};
