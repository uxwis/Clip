import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  CloudUpload,
  Copy,
  Download,
  Folder,
  GripVertical,
  History,
  ListTree,
  Minus,
  MoreHorizontal,
  PanelLeftOpen,
  Pin,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  extractOutlineFromMarkdown,
  htmlToMarkdown,
  markdownToHtml,
} from '../lib/markdown';
import { BacklinkItem, NoteDetail, NoteMeta } from '../types';
import {
  BearSyntaxHighlight,
  CalloutNode,
  CodeBlockWithCopy,
  ColumnNode,
  ColumnsNode,
  LinkCardNode,
  LinkHoverExtension,
  LinkHoverInfo,
  SubpageCardNode,
  ToggleNode,
  VaultImage,
} from './editor/extensions';
import { SLASH_ITEMS, SlashMenu } from './editor/SlashMenu';
import { QuickLinkModal } from './Modals';
import { handleWindowDragMouseDown } from '../lib/windowDrag';
import { LinkHoverToolbar, computeLinkToolbarPosition, LinkHoverState } from './LinkHoverToolbar';
import { ImageToolbar } from './ImageToolbar';
import { BrandLogo } from './BrandLogo';
import { NodeSelection } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import { copyText, markdownCardToLink, markdownLinkToCard, openExternalUrl, LinkStyle } from '../lib/links';

interface NoteEditorProps {
  vaultPath: string;
  note: NoteDetail | null;
  allNotes: NoteMeta[];
  folders: string[];
  backlinks: BacklinkItem[];
  sidebarCollapsed: boolean;
  externalUpdatePending: boolean;
  saveStatus: 'saved' | 'saving' | 'unsaved';
  /** 本机最近一次成功写入本地文件的时间戳（毫秒） */
  lastSavedAt?: number | null;
  /** 仅在显式从磁盘重新加载当前笔记（加载磁盘版本/重新打开同一篇）时递增，用于避免自动保存回写导致光标跳到末尾 */
  reloadToken?: number;
  /** 最近一次监听到外部（网盘同步）文件变更的时间戳（毫秒） */
  lastExternalSyncAt?: number | null;
  /** 保存时发现磁盘文件被其他设备修改，等待用户选择处理方式 */
  saveConflict?: { diskBody: string; diskUpdatedAt: number } | null;
  onResolveSaveConflict?: (action: 'use_disk' | 'overwrite' | 'dismiss') => void;
  onExpandSidebar: () => void;
  onSaveBody: (noteId: string, markdownBody: string) => void;
  onRenameNote: (noteId: string, newTitle: string) => void;
  onMoveFolder: (noteId: string, newFolder: string) => void;
  onTogglePin: (note: NoteMeta) => void;
  onTrashNote: (noteId: string) => void;
  onOpenOrCreateByTitle: (title: string) => void;
  onSelectNoteId: (id: string) => void;
  onSavePastedImage: (base64: string, ext: string) => Promise<{ rel: string; full: string }>;
  onOpenSnapshots: () => void;
  onOpenExport: () => void;
  onReloadExternalNote: () => void;
  onDismissExternalNotice: () => void;
  /** 宫格视图进入全屏笔记时传入：左上角显示返回按钮，点击回到宫格 */
  onBackToGallery?: () => void;
}

interface ActiveLinkHover extends LinkHoverState {
  text: string;
  occurrence: number;
}

function formatClock(ts: number | null | undefined): string {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export const WindowControls: React.FC = () => {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const win = getCurrentWindow();
        setMaximized(await win.isMaximized());
        unlisten = await win.onResized(async () => {
          setMaximized(await win.isMaximized());
        });
      } catch {
        // Ignore outside Tauri runtime
      }
    })();
    return () => unlisten?.();
  }, []);

  return (
    <div className="win-controls">
      <button
        type="button"
        className="win-btn"
        title="最小化"
        onClick={() => void getCurrentWindow().minimize()}
      >
        <Minus size={14} />
      </button>
      <button
        type="button"
        className="win-btn"
        title={maximized ? '还原' : '最大化'}
        onClick={() => void getCurrentWindow().toggleMaximize()}
      >
        {maximized ? <Copy size={12} /> : <Square size={11} />}
      </button>
      <button
        type="button"
        className="win-btn win-btn-close"
        title="关闭"
        onClick={() => void getCurrentWindow().close()}
      >
        <X size={14} />
      </button>
    </div>
  );
};

export const NoteEditor: React.FC<NoteEditorProps> = ({
  vaultPath,
  note,
  allNotes,
  folders,
  backlinks,
  sidebarCollapsed,
  externalUpdatePending,
  saveStatus,
  lastSavedAt = null,
  reloadToken = 0,
  lastExternalSyncAt = null,
  saveConflict = null,
  onResolveSaveConflict,
  onExpandSidebar,
  onSaveBody,
  onRenameNote,
  onMoveFolder,
  onTogglePin,
  onTrashNote,
  onOpenOrCreateByTitle,
  onSelectNoteId,
  onSavePastedImage,
  onOpenSnapshots,
  onOpenExport,
  onReloadExternalNote,
  onDismissExternalNotice,
  onBackToGallery,
}) => {
  const [titleInput, setTitleInput] = useState('');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [showOutline, setShowOutline] = useState(false);
  const [backlinksOpen, setBacklinksOpen] = useState(false);
  const [showQuickLink, setShowQuickLink] = useState(false);
  const [slashState, setSlashState] = useState<{
    open: boolean;
    query: string;
    from: number;
    to: number;
    position: { top: number; left: number; anchorTop: number };
    selectedIndex: number;
  }>({
    open: false,
    query: '',
    from: 0,
    to: 0,
    position: { top: 0, left: 0, anchorTop: 0 },
    selectedIndex: 0,
  });

  const saveTimerRef = useRef<number | null>(null);
  const loadedNoteIdRef = useRef<string | null>(null);
  const suppressChangeRef = useRef(false);
  const latestMarkdownRef = useRef('');
  const onSaveBodyRef = useRef(onSaveBody);
  onSaveBodyRef.current = onSaveBody;

  /* ===== 链接悬浮工具栏（复制 / 切换链接与卡片样式） ===== */
  const [linkHover, setLinkHover] = useState<ActiveLinkHover | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const linkHideTimerRef = useRef<number | null>(null);
  const linkCopiedTimerRef = useRef<number | null>(null);

  /* ===== 图片选中工具栏（复制 / 剪切 / 删除，同时支持拖拽移动） ===== */
  const [imageSelection, setImageSelection] = useState<{ rect: DOMRect } | null>(null);
  const [imageCopied, setImageCopied] = useState(false);
  const imageCopiedTimerRef = useRef<number | null>(null);

  /* ===== 块级拖拽（图片、链接卡片、表格等上下调整位置） ===== */
  const [blockDragHandle, setBlockDragHandle] = useState<{
    top: number;
    left: number;
    index: number;
    nodeType: string;
  } | null>(null);
  const [blockDropLine, setBlockDropLine] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const blockDragRef = useRef<{ index: number; node: PMNode } | null>(null);
  const blockHandleHideTimerRef = useRef<number | null>(null);


  const cancelLinkHide = useCallback(() => {
    if (linkHideTimerRef.current) {
      window.clearTimeout(linkHideTimerRef.current);
      linkHideTimerRef.current = null;
    }
  }, []);

  const hideLinkToolbarSoon = useCallback(() => {
    cancelLinkHide();
    linkHideTimerRef.current = window.setTimeout(() => {
      linkHideTimerRef.current = null;
      setLinkHover(null);
      setLinkCopied(false);
    }, 180);
  }, [cancelLinkHide]);

  const handleLinkHover = useCallback((info: LinkHoverInfo) => {
    cancelLinkHide();
    const pos = computeLinkToolbarPosition(info.rect);
    setLinkHover((prev) => {
      if (
        prev &&
        prev.url === info.url &&
        prev.style === info.style &&
        prev.occurrence === info.occurrence &&
        prev.top === pos.top &&
        prev.left === pos.left
      ) {
        return prev;
      }
      return {
        url: info.url,
        text: info.text,
        style: info.style,
        occurrence: info.occurrence,
        top: pos.top,
        left: pos.left,
      };
    });
    setLinkCopied((prev) => (prev ? false : prev));
  }, [cancelLinkHide]);

  const handleCopyLink = useCallback(async () => {
    if (!linkHover) return;
    const ok = await copyText(linkHover.url);
    if (!ok) return;
    setLinkCopied(true);
    if (linkCopiedTimerRef.current) window.clearTimeout(linkCopiedTimerRef.current);
    linkCopiedTimerRef.current = window.setTimeout(() => {
      setLinkCopied(false);
      linkCopiedTimerRef.current = null;
    }, 1600);
  }, [linkHover]);

  // Keep latest values for editor extension callbacks created once.
  const linkHoverInfoRef = useRef<ActiveLinkHover | null>(null);
  linkHoverInfoRef.current = linkHover;
  const noteRef = useRef<NoteDetail | null>(note);
  noteRef.current = note;

  const handleSwitchLinkStyle = useCallback(
    (nextStyle: LinkStyle) => {
      const active = linkHoverInfoRef.current;
      const currentNote = noteRef.current;
      if (!active || !currentNote || active.style === nextStyle) return;
      const currentMd = latestMarkdownRef.current || currentNote.content;
      let nextMd: string | null = null;
      if (active.style === 'link' && nextStyle === 'card') {
        nextMd = markdownLinkToCard(currentMd, active.text, active.url, active.occurrence);
      } else if (active.style === 'card' && nextStyle === 'link') {
        nextMd = markdownCardToLink(currentMd, active.url, active.text, active.occurrence);
      }
      setLinkHover(null);
      setLinkCopied(false);
      cancelLinkHide();
      if (!nextMd) return;
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      onSaveBodyRef.current(currentNote.meta.id, nextMd);
    },
    [cancelLinkHide]
  );

  useEffect(() => {
    return () => {
      if (linkHideTimerRef.current) window.clearTimeout(linkHideTimerRef.current);
      if (linkCopiedTimerRef.current) window.clearTimeout(linkCopiedTimerRef.current);
      if (imageCopiedTimerRef.current) window.clearTimeout(imageCopiedTimerRef.current);
    };
  }, []);

  // Flush a pending auto-save when the editor unmounts (e.g. switching to the gallery view)
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        const pendingId = loadedNoteIdRef.current;
        if (pendingId) {
          onSaveBodyRef.current(pendingId, latestMarkdownRef.current);
        }
      }
    };
  }, []);

  const openNoteRef = useRef(onOpenOrCreateByTitle);
  openNoteRef.current = onOpenOrCreateByTitle;
  const pasteImageRef = useRef(onSavePastedImage);
  pasteImageRef.current = onSavePastedImage;

  const insertImageFile = useCallback(
    async (file: File, editorInstance: ReturnType<typeof useEditor>) => {
      if (!editorInstance) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        if (!result) return;
        const ext = file.type.split('/')[1] || file.name.split('.').pop() || 'png';
        try {
          const { rel, full } = await pasteImageRef.current(result, ext);
          let srcUrl = rel;
          try {
            srcUrl = convertFileSrc(full);
          } catch {
            srcUrl = result;
          }
          editorInstance
            .chain()
            .focus()
            .setImage({ src: srcUrl, alt: file.name || 'image' })
            .updateAttributes('image', { 'data-rel-src': rel })
            .run();
        } catch (err) {
          console.error('Save pasted image failed:', err);
        }
      };
      reader.readAsDataURL(file);
    },
    []
  );

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4] },
        codeBlock: false,
        link: {
          openOnClick: false,
          autolink: true,
          HTMLAttributes: {
            class: 'clip-link',
            rel: 'noopener noreferrer nofollow',
            target: '_blank',
          },
        },
      }),
      LinkCardNode,
      LinkHoverExtension.configure({
        onHoverLink: (info) => handleLinkHover(info),
        onLeaveLink: () => hideLinkToolbarSoon(),
        onOpenLink: (url) => void openExternalUrl(url),
      }),
      CodeBlockWithCopy,
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({
        placeholder: '开始书写… 输入 / 插入提示框、分栏、折叠块或子页面卡片',
      }),
      VaultImage,
      CalloutNode,
      ToggleNode,
      ColumnNode,
      ColumnsNode,
      SubpageCardNode.configure({
        onOpenNote: (target) => openNoteRef.current(target),
      }),
      BearSyntaxHighlight.configure({
        onOpenNote: (target) => openNoteRef.current(target),
      }),
    ],
    content: '<p></p>',
    editorProps: {
      attributes: {
        class: 'clip-tiptap-editor',
      },
      handlePaste(_view, event) {
        const items = event.clipboardData?.items;
        if (!items) return false;
        for (const item of Array.from(items)) {
          if (item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file) {
              event.preventDefault();
              window.dispatchEvent(new CustomEvent('clip:paste-image', { detail: file }));
              return true;
            }
          }
        }
        return false;
      },
      handleDrop(_view, event) {
        const files = event.dataTransfer?.files;
        if (!files || files.length === 0) return false;
        const imgFile = Array.from(files).find((f) => f.type.startsWith('image/'));
        if (imgFile) {
          event.preventDefault();
          window.dispatchEvent(new CustomEvent('clip:paste-image', { detail: imgFile }));
          return true;
        }
        return false;
      },
    },
    onUpdate({ editor: ed }) {
      if (suppressChangeRef.current || !loadedNoteIdRef.current) return;
      const targetId = loadedNoteIdRef.current;

      const { state } = ed;
      const { $from } = state.selection;
      const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
      const slashMatch = textBefore.match(/(?:^|\s)\/([^\s/]*)$/);
      if (slashMatch) {
        const coords = ed.view.coordsAtPos(state.selection.from);
        const query = slashMatch[1] || '';
        const slashFrom = state.selection.from - query.length - 1;
        setSlashState((prev) => ({
          open: true,
          query,
          from: slashFrom,
          to: state.selection.from,
          position: {
            top: coords.bottom + 8,
            left: coords.left,
            anchorTop: coords.top,
          },
          selectedIndex: prev.open ? prev.selectedIndex : 0,
        }));
      } else {
        setSlashState((prev) => (prev.open ? { ...prev, open: false } : prev));
      }

      const md = htmlToMarkdown(ed.getHTML());
      latestMarkdownRef.current = md;

      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        onSaveBody(targetId, md);
      }, 450);
    },
  });

  const BLOCK_DRAG_TYPES = useMemo(
    () =>
      new Set([
        'image',
        'linkCard',
        'subpageCard',
        'callout',
        'toggle',
        'columns',
        'codeBlock',
        'blockquote',
        'table',
      ]),
    []
  );

  // 鼠标悬停在可拖拽块上时，在块左侧显示拖拽手柄
  useEffect(() => {
    if (!editor) return;
    const clearHideTimer = () => {
      if (blockHandleHideTimerRef.current) {
        window.clearTimeout(blockHandleHideTimerRef.current);
        blockHandleHideTimerRef.current = null;
      }
    };
    const scheduleHide = () => {
      if (blockHandleHideTimerRef.current) return;
      // 留出足够时间从块移动到左侧手柄（两者之间有少量间隙）
      blockHandleHideTimerRef.current = window.setTimeout(() => {
        blockHandleHideTimerRef.current = null;
        setBlockDragHandle(null);
      }, 400);
    };
    const onMove = (e: MouseEvent) => {
      if (blockDragRef.current) return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest('.block-drag-handle')) {
        clearHideTimer();
        return;
      }
      const root = editor.view.dom as HTMLElement;
      let el = target as HTMLElement | null;
      let next: { top: number; left: number; index: number; nodeType: string } | null = null;
      if (el && root.contains(el)) {
        while (el && el.parentElement !== root) el = el.parentElement;
        if (el) {
          const kids = Array.from(root.children);
          const idx = kids.indexOf(el);
          const doc = editor.state.doc;
          if (idx >= 0 && idx < doc.childCount) {
            const node = doc.child(idx);
            if (BLOCK_DRAG_TYPES.has(node.type.name)) {
              const rect = el.getBoundingClientRect();
              next = {
                top: Math.round(rect.top + 2),
                left: Math.max(8, Math.round(rect.left - 29)),
                index: idx,
                nodeType: node.type.name,
              };
            }
          }
        }
      }
      if (!next) {
        scheduleHide();
        return;
      }
      clearHideTimer();
      setBlockDragHandle((prev) => {
        if (
          prev &&
          prev.top === next!.top &&
          prev.left === next!.left &&
          prev.index === next!.index &&
          prev.nodeType === next!.nodeType
        ) {
          return prev;
        }
        return next;
      });
    };
    window.addEventListener('mousemove', onMove);
    return () => {
      clearHideTimer();
      window.removeEventListener('mousemove', onMove);
    };
  }, [editor, BLOCK_DRAG_TYPES]);

  useEffect(() => {
    if (blockHandleHideTimerRef.current) {
      window.clearTimeout(blockHandleHideTimerRef.current);
      blockHandleHideTimerRef.current = null;
    }
    setBlockDragHandle(null);
    setBlockDropLine(null);
    blockDragRef.current = null;
  }, [note?.meta.id]);

  const startBlockDrag = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!editor || !blockDragHandle) return;
      e.preventDefault();
      e.stopPropagation();
      const { index } = blockDragHandle;
      const doc = editor.state.doc;
      if (index < 0 || index >= doc.childCount) return;
      const node = doc.child(index);
      blockDragRef.current = { index, node };
      setBlockDragHandle(null);
      document.body.classList.add('is-dragging-block');

      const root = editor.view.dom as HTMLElement;
      const scrollEl = root.closest('.editor-scroll-area') as HTMLElement | null;

      const computeDrop = (clientY: number) => {
        const kids = Array.from(root.children) as HTMLElement[];
        const rootRect = root.getBoundingClientRect();
        let dropIndex = kids.length;
        let indicatorTop = rootRect.bottom;
        for (let i = 0; i < kids.length; i++) {
          const r = kids[i].getBoundingClientRect();
          if (clientY < r.top + r.height / 2) {
            dropIndex = i;
            indicatorTop =
              i === 0 ? r.top : (kids[i - 1].getBoundingClientRect().bottom + r.top) / 2;
            break;
          }
        }
        if (dropIndex === kids.length && kids.length > 0) {
          indicatorTop = kids[kids.length - 1].getBoundingClientRect().bottom;
        }
        return {
          dropIndex,
          line: {
            top: Math.round(indicatorTop),
            left: Math.round(rootRect.left),
            width: Math.round(rootRect.width),
          },
        };
      };

      let current = computeDrop(e.clientY);
      setBlockDropLine(current.line);

      const onMove = (ev: PointerEvent) => {
        if (scrollEl) {
          const sr = scrollEl.getBoundingClientRect();
          if (ev.clientY < sr.top + 56) scrollEl.scrollTop -= 16;
          else if (ev.clientY > sr.bottom - 56) scrollEl.scrollTop += 16;
        }
        current = computeDrop(ev.clientY);
        setBlockDropLine(current.line);
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        document.body.classList.remove('is-dragging-block');
        setBlockDropLine(null);
        const drag = blockDragRef.current;
        blockDragRef.current = null;
        if (!drag) return;
        const { dropIndex } = current;
        if (dropIndex === drag.index || dropIndex === drag.index + 1) return;
        const { state, view } = editor;
        const fromIndex = drag.index;
        if (fromIndex >= state.doc.childCount) return;
        let from = 0;
        for (let i = 0; i < fromIndex; i++) from += state.doc.child(i).nodeSize;
        const nodeSize = state.doc.child(fromIndex).nodeSize;
        if (nodeSize !== drag.node.nodeSize) return;
        const tr = state.tr.delete(from, from + nodeSize);
        let targetIndex = dropIndex <= fromIndex ? dropIndex : dropIndex - 1;
        targetIndex = Math.max(0, Math.min(targetIndex, tr.doc.childCount));
        let insertPos = 0;
        for (let i = 0; i < targetIndex; i++) insertPos += tr.doc.child(i).nodeSize;
        tr.insert(insertPos, drag.node);
        view.dispatch(tr);
        view.focus();
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [editor, blockDragHandle]
  );

  useEffect(() => {
    const handler = (e: Event) => {
      const custom = e as CustomEvent<File>;
      if (custom.detail && editor) {
        void insertImageFile(custom.detail, editor);
      }
    };
    window.addEventListener('clip:paste-image', handler);
    return () => window.removeEventListener('clip:paste-image', handler);
  }, [editor, insertImageFile]);

  useEffect(() => {
    if (!editor) return;
    let blurTimer: number | null = null;
    const sync = () => {
      const { selection } = editor.state;
      if (selection instanceof NodeSelection && selection.node.type.name === 'image') {
        const dom = editor.view.nodeDOM(selection.from);
        if (dom instanceof HTMLElement) {
          const rect = dom.getBoundingClientRect();
          setImageSelection((prev) => {
            if (
              prev &&
              prev.rect.top === rect.top &&
              prev.rect.left === rect.left &&
              prev.rect.width === rect.width &&
              prev.rect.height === rect.height
            ) {
              return prev;
            }
            return { rect };
          });
          return;
        }
      }
      setImageSelection(null);
      setImageCopied(false);
    };
    const hideDelayed = () => {
      if (blurTimer) window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => {
        blurTimer = null;
        setImageSelection(null);
        setImageCopied(false);
      }, 150);
    };
    editor.on('selectionUpdate', sync);
    editor.on('focus', sync);
    editor.on('blur', hideDelayed);
    return () => {
      if (blurTimer) window.clearTimeout(blurTimer);
      editor.off('selectionUpdate', sync);
      editor.off('focus', sync);
      editor.off('blur', hideDelayed);
    };
  }, [editor]);

  const copySelectedImage = useCallback(() => {
    if (!editor) return;
    editor.commands.focus();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    if (!ok) return;
    setImageCopied(true);
    if (imageCopiedTimerRef.current) window.clearTimeout(imageCopiedTimerRef.current);
    imageCopiedTimerRef.current = window.setTimeout(() => {
      imageCopiedTimerRef.current = null;
      setImageCopied(false);
    }, 1400);
  }, [editor]);

  const cutSelectedImage = useCallback(() => {
    if (!editor) return;
    editor.commands.focus();
    try {
      document.execCommand('copy');
    } catch {
      // ignore clipboard failures; still remove the selected image
    }
    editor.chain().focus().deleteSelection().run();
    setImageSelection(null);
    setImageCopied(false);
  }, [editor]);

  const deleteSelectedImage = useCallback(() => {
    if (!editor) return;
    editor.chain().focus().deleteSelection().run();
    setImageSelection(null);
    setImageCopied(false);
  }, [editor]);

  const appliedReloadTokenRef = useRef(reloadToken);

  useEffect(() => {
    if (!editor) return;
    if (!note) {
      loadedNoteIdRef.current = null;
      suppressChangeRef.current = true;
      editor.commands.setContent('<p></p>');
      suppressChangeRef.current = false;
      setTitleInput('');
      return;
    }

    const isDifferentNote = loadedNoteIdRef.current !== note.meta.id;
    const tokenChanged = appliedReloadTokenRef.current !== reloadToken;

    // 仅在切换笔记或显式从磁盘重新加载（reloadToken 变化）时重置编辑器内容。
    // 自动保存回写导致的 activeNote 更新不再 setContent，避免打字过程中光标跳到末尾。
    if (isDifferentNote || tokenChanged) {
      appliedReloadTokenRef.current = reloadToken;
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
      loadedNoteIdRef.current = note.meta.id;
      latestMarkdownRef.current = note.content;
      setTitleInput(note.meta.title);
      setMoreMenuOpen(false);
      suppressChangeRef.current = true;
      editor.commands.setContent(markdownToHtml(note.content, vaultPath));
      suppressChangeRef.current = false;
      if (isDifferentNote && !note.content.trim()) {
        // 新建的空文档：光标直接落在正文输入区，显示占位提示
        window.requestAnimationFrame(() => {
          try {
            editor.commands.focus('end');
          } catch {
            // ignore
          }
        });
      }
    }
  }, [editor, note, vaultPath, reloadToken]);

  const applySlashCommand = useCallback(
    (cmdId: string) => {
      if (!editor) return;
      const { from, to } = slashState;
      editor.chain().focus().deleteRange({ from, to }).run();
      setSlashState((prev) => ({ ...prev, open: false }));

      switch (cmdId) {
        case 'h1':
          editor.chain().focus().setHeading({ level: 1 }).run();
          break;
        case 'h2':
          editor.chain().focus().setHeading({ level: 2 }).run();
          break;
        case 'h3':
          editor.chain().focus().setHeading({ level: 3 }).run();
          break;
        case 'callout':
          editor
            .chain()
            .focus()
            .insertContent({
              type: 'callout',
              attrs: { calloutType: 'tip' },
              content: [{ type: 'paragraph' }],
            })
            .run();
          break;
        case 'toggle':
          editor
            .chain()
            .focus()
            .insertContent({
              type: 'toggle',
              attrs: { summary: '折叠内容标题' },
              content: [{ type: 'paragraph' }],
            })
            .run();
          break;
        case 'subpage':
          setShowQuickLink(true);
          break;
        case 'task':
          editor.chain().focus().toggleTaskList().run();
          break;
        case 'bullet':
          editor.chain().focus().toggleBulletList().run();
          break;
        case 'ordered':
          editor.chain().focus().toggleOrderedList().run();
          break;
        case 'quote':
          editor.chain().focus().toggleBlockquote().run();
          break;
        case 'code':
          editor.chain().focus().toggleCodeBlock().run();
          break;
        case 'table':
          editor
            .chain()
            .focus()
            .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
            .run();
          break;
        case 'divider':
          editor.chain().focus().setHorizontalRule().run();
          break;
        case 'columns':
          editor
            .chain()
            .focus()
            .insertContent({
              type: 'columns',
              content: [
                { type: 'column', content: [{ type: 'paragraph' }] },
                { type: 'column', content: [{ type: 'paragraph' }] },
              ],
            })
            .run();
          break;
      }
    },
    [editor, slashState]
  );

  const insertTableAtSlash = useCallback(
    (rows: number, cols: number) => {
      if (!editor) return;
      const { from, to } = slashState;
      editor
        .chain()
        .focus()
        .deleteRange({ from, to })
        .insertTable({ rows, cols, withHeaderRow: true })
        .run();
      setSlashState((prev) => ({ ...prev, open: false }));
    },
    [editor, slashState]
  );

  /* ===== 大纲目录：快捷键 Ctrl+Shift+O 切换，点击条目定位到对应标题 ===== */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        e.stopPropagation();
        if (!editor || !loadedNoteIdRef.current) return;
        setShowOutline((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [editor]);

  const jumpToOutlineHeading = useCallback(
    (index: number) => {
      if (!editor) return;
      const root = editor.view.dom as HTMLElement;
      const headings = Array.from(root.querySelectorAll('h1, h2, h3, h4')) as HTMLElement[];
      const el = headings[index];
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      el.classList.remove('outline-jump-flash');
      // 触发重排以重新播放高亮动画
      void el.offsetWidth;
      el.classList.add('outline-jump-flash');
      window.setTimeout(() => el.classList.remove('outline-jump-flash'), 1200);
      try {
        const pos = editor.view.posAtDOM(el, 0);
        editor.chain().setTextSelection(pos).run();
      } catch {
        // 仅滚动定位，忽略光标定位失败
      }
    },
    [editor]
  );

  useEffect(() => {
    if (!slashState.open) return;
    const q = slashState.query.trim().toLowerCase();
    const filtered = SLASH_ITEMS.filter(
      (item) =>
        !q ||
        item.label.toLowerCase().includes(q) ||
        item.keywords.includes(q) ||
        item.hint.toLowerCase().includes(q)
    );

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashState((prev) => ({
          ...prev,
          selectedIndex: filtered.length ? (prev.selectedIndex + 1) % filtered.length : 0,
        }));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashState((prev) => ({
          ...prev,
          selectedIndex: filtered.length
            ? (prev.selectedIndex - 1 + filtered.length) % filtered.length
            : 0,
        }));
      } else if (e.key === 'Enter' && filtered.length > 0) {
        e.preventDefault();
        const chosen = filtered[Math.min(slashState.selectedIndex, filtered.length - 1)];
        if (chosen) applySlashCommand(chosen.id);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setSlashState((prev) => ({ ...prev, open: false }));
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [slashState, applySlashCommand]);

  const outline = useMemo(
    () => extractOutlineFromMarkdown(note?.content || ''),
    [note?.content]
  );

  return (
    <main className="editor-pane">
      {/* Invisible-border top drag strip with top-right Windows controls */}
      <div className="editor-drag-strip" onMouseDown={handleWindowDragMouseDown}>
        <div className="editor-strip-left">
          {onBackToGallery ? (
            <button
              type="button"
              className="icon-btn"
              onClick={onBackToGallery}
              title="返回宫格视图"
              aria-label="返回宫格视图"
            >
              <ArrowLeft size={16} />
            </button>
          ) : (
            sidebarCollapsed && (
              <button
                type="button"
                className="icon-btn"
                onClick={onExpandSidebar}
                title="展开笔记列表 (Ctrl+\\)"
              >
                <PanelLeftOpen size={16} />
              </button>
            )
          )}
          {note && (
            <span
              className={`sync-status ${saveConflict ? 'has-conflict' : ''}`}
              title="Clip 只能确认写入本地文件；“等待网盘同步”表示等待网盘客户端上传，不代表云端已完成上传。"
            >
              <CloudUpload size={13} />
              <span>
                {saveStatus === 'saving'
                  ? '保存中…'
                  : saveStatus === 'unsaved'
                    ? '有未保存更改'
                    : '已保存到本地'}
              </span>
              {saveStatus === 'saved' && <span className="sync-status-dim">· 等待网盘同步</span>}
              {lastSavedAt ? (
                <span className="sync-status-dim">· 上次保存 {formatClock(lastSavedAt)}</span>
              ) : null}
              {lastExternalSyncAt ? (
                <span className="sync-status-dim">· 外部更新 {formatClock(lastExternalSyncAt)}</span>
              ) : null}
            </span>
          )}
        </div>

        <div className="editor-strip-right">
          {note && (
            <div className="more-menu-anchor">
              <button
                type="button"
                className="icon-btn"
                onClick={() => setMoreMenuOpen((v) => !v)}
                title="更多操作（大纲 / 文件夹 / 快照 / 导出）"
              >
                <MoreHorizontal size={16} />
              </button>

              {moreMenuOpen && (
                <>
                  <div
                    className="popover-backdrop"
                    onClick={() => setMoreMenuOpen(false)}
                  />
                  <div className="more-popover">
                    <div className="more-pop-meta">
                      <span>{note.meta.word_count} 字</span>
                      <span>·</span>
                      <span title={note.meta.rel_path}>{note.meta.rel_path}</span>
                    </div>
                    <div className="filter-pop-divider" />

                    <div className="more-pop-folder">
                      <Folder size={13} />
                      <select
                        value={note.meta.folder}
                        onChange={(e) => {
                          onMoveFolder(note.meta.id, e.target.value);
                          setMoreMenuOpen(false);
                        }}
                      >
                        <option value="">根目录</option>
                        {folders.map((f) => (
                          <option key={f} value={f}>
                            {f}
                          </option>
                        ))}
                      </select>
                    </div>

                    <button
                      type="button"
                      className="more-pop-item"
                      onClick={() => {
                        onTogglePin(note.meta);
                        setMoreMenuOpen(false);
                      }}
                    >
                      <Pin size={14} />
                      <span>{note.meta.pinned ? '取消置顶' : '置顶笔记'}</span>
                    </button>

                    <button
                      type="button"
                      className="more-pop-item"
                      onClick={() => {
                        setShowOutline((v) => !v);
                        setMoreMenuOpen(false);
                      }}
                    >
                      <ListTree size={14} />
                      <span>{showOutline ? '隐藏大纲目录 (Ctrl+Shift+O)' : '显示大纲目录 (Ctrl+Shift+O)'}</span>
                    </button>

                    <button
                      type="button"
                      className="more-pop-item"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onOpenSnapshots();
                      }}
                    >
                      <History size={14} />
                      <span>历史快照</span>
                    </button>

                    <button
                      type="button"
                      className="more-pop-item"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onOpenExport();
                      }}
                    >
                      <Download size={14} />
                      <span>导出 (PDF / 长图 / MD)</span>
                    </button>

                    <div className="filter-pop-divider" />
                    <button
                      type="button"
                      className="more-pop-item danger"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onTrashNote(note.meta.id);
                      }}
                    >
                      <Trash2 size={14} />
                      <span>{note.meta.trashed ? '彻底删除' : '移入回收站'}</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          <WindowControls />
        </div>
      </div>

      {externalUpdatePending && (
        <div className="external-sync-banner">
          <AlertCircle size={14} />
          <span className="external-sync-text">磁盘文件已被外部修改</span>
          <button
            type="button"
            className="btn-primary-xs"
            onClick={onReloadExternalNote}
            title="用磁盘上的最新内容替换当前编辑"
          >
            加载磁盘版本
          </button>
          <button
            type="button"
            className="btn-secondary-xs"
            onClick={onDismissExternalNotice}
            title="忽略这次外部修改，继续使用当前编辑内容"
          >
            保留当前内容
          </button>
        </div>
      )}

      {saveConflict && (
        <div className="external-sync-banner save-conflict-banner">
          <AlertCircle size={14} />
          <span className="external-sync-text">
            磁盘文件已被其他设备修改，本次保存未写入
          </span>
          <button
            type="button"
            className="btn-primary-xs"
            onClick={() => onResolveSaveConflict?.('use_disk')}
            title="放弃当前未同步的编辑，加载磁盘上的最新内容"
          >
            加载磁盘版本
          </button>
          <button
            type="button"
            className="btn-secondary-xs"
            onClick={() => onResolveSaveConflict?.('overwrite')}
            title="用当前编辑内容覆盖磁盘文件"
          >
            用我的内容覆盖
          </button>
          <button
            type="button"
            className="btn-secondary-xs"
            onClick={() => onResolveSaveConflict?.('dismiss')}
            title="暂不处理，继续编辑（下次保存会再次提示）"
          >
            稍后处理
          </button>
        </div>
      )}

      {!note ? (
        <div className="editor-empty-state">
          <div className="empty-logo">
            <BrandLogo size={44} className="empty-logo-mark" />
            <span>Clip</span>
          </div>
          <p>选择左侧笔记开始书写，或按 Ctrl+N 新建</p>
        </div>
      ) : (
        <div className="editor-workspace">
          <div
            className="editor-scroll-area"
            onScroll={() => {
              if (linkHover) {
                cancelLinkHide();
                setLinkHover(null);
                setLinkCopied(false);
              }
              if (imageSelection) {
                setImageSelection(null);
                setImageCopied(false);
              }
              if (blockDragHandle) setBlockDragHandle(null);
            }}
          >
            <article className="editor-canvas">
              <input
                type="text"
                className="paper-filename-input"
                value={titleInput}
                placeholder="无标题笔记"
                onChange={(e) => setTitleInput(e.target.value)}
                onBlur={() => {
                  const trimmed = titleInput.trim();
                  if (trimmed && trimmed !== note.meta.title) {
                    onRenameNote(note.meta.id, trimmed);
                  } else {
                    setTitleInput(note.meta.title);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                    editor?.commands.focus();
                  }
                }}
              />

              <EditorContent editor={editor} />

              {backlinks.length > 0 && (
                <section className="backlinks-collapsed-wrap">
                  <button
                    type="button"
                    className="backlinks-toggle-btn"
                    onClick={() => setBacklinksOpen((v) => !v)}
                  >
                    {backlinksOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <span>反向链接 ({backlinks.length})</span>
                  </button>
                  {backlinksOpen && (
                    <div className="backlinks-inline-list">
                      {backlinks.map((bl) => (
                        <button
                          key={bl.source_id}
                          type="button"
                          className="backlink-inline-item"
                          onClick={() => onSelectNoteId(bl.source_id)}
                        >
                          <span>[[{bl.source_title}]]</span>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </article>
          </div>

          {showOutline && (
            <aside className="outline-floating">
              <div className="outline-header">
                <span>大纲</span>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setShowOutline(false)}
                >
                  <X size={13} />
                </button>
              </div>
              {outline.length === 0 ? (
                <div className="outline-empty">暂无 # 标题</div>
              ) : (
                outline.map((h, i) => (
                  <div
                    key={`${h.text}-${i}`}
                    className="outline-item"
                    style={{ paddingLeft: `${(h.level - 1) * 10 + 6}px` }}
                    role="button"
                    tabIndex={0}
                    title={h.text}
                    onClick={() => jumpToOutlineHeading(i)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        jumpToOutlineHeading(i);
                      }
                    }}
                  >
                    {h.text}
                  </div>
                ))
              )}
            </aside>
          )}
        </div>
      )}

      {linkHover && note && (
        <LinkHoverToolbar
          state={linkHover}
          copied={linkCopied}
          onSetStyle={handleSwitchLinkStyle}
          onCopy={() => void handleCopyLink()}
          onMouseEnter={cancelLinkHide}
          onMouseLeave={hideLinkToolbarSoon}
        />
      )}

      {imageSelection && note && (
        <ImageToolbar
          rect={imageSelection.rect}
          copied={imageCopied}
          onCopy={copySelectedImage}
          onCut={cutSelectedImage}
          onDelete={deleteSelectedImage}
        />
      )}

      {blockDragHandle && note && !blockDragRef.current && (
        <button
          type="button"
          className={`block-drag-handle is-${blockDragHandle.nodeType}`}
          style={{ top: blockDragHandle.top, left: blockDragHandle.left }}
          title="按住拖动调整位置"
          aria-label="拖动调整块位置"
          onPointerDown={startBlockDrag}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <GripVertical size={14} />
        </button>
      )}

      {blockDropLine && (
        <div
          className="block-drop-line"
          style={{
            top: blockDropLine.top,
            left: blockDropLine.left,
            width: blockDropLine.width,
          }}
        />
      )}

      {slashState.open && (
        <SlashMenu
          query={slashState.query}
          position={slashState.position}
          selectedIndex={slashState.selectedIndex}
          onSelect={applySlashCommand}
          onInsertTable={insertTableAtSlash}
        />
      )}

      {showQuickLink && (
        <QuickLinkModal
          notes={allNotes}
          onClose={() => setShowQuickLink(false)}
          onPickTarget={(targetTitle) => {
            setShowQuickLink(false);
            editor
              ?.chain()
              .focus()
              .insertContent({
                type: 'subpageCard',
                attrs: { target: targetTitle, label: targetTitle },
              })
              .run();
          }}
        />
      )}
    </main>
  );
};
