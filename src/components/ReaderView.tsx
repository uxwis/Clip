import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Save } from 'lucide-react';
import { markdownToHtml } from '../lib/markdown';
import { openExternalUrl } from '../lib/links';
import { handleWindowDragMouseDown } from '../lib/windowDrag';
import { WindowControls } from './NoteEditor';

interface ReaderViewProps {
  /** 用于重置滚动位置的文档标识（路径或笔记 id） */
  docKey: string;
  title: string;
  content: string;
  /** 解析相对图片路径的根目录（外部文档为其所在目录） */
  vaultPath: string;
  onExit: () => void;
  /** 把当前外部文档保存进 Clip 笔记库并进入编辑状态 */
  onSaveToClip: () => Promise<void> | void;
  onOpenByTitle?: (title: string) => void;
}

export const ReaderView: React.FC<ReaderViewProps> = ({
  docKey,
  title,
  content,
  vaultPath,
  onExit,
  onSaveToClip,
  onOpenByTitle,
}) => {
  const articleRef = useRef<HTMLDivElement | null>(null);
  const [saving, setSaving] = useState(false);

  const renderedHtml = useMemo(() => markdownToHtml(content, vaultPath), [content, vaultPath]);

  const handleSave = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSaveToClip();
    } catch (err) {
      console.error('Save to Clip failed:', err);
    } finally {
      setSaving(false);
    }
  }, [onSaveToClip, saving]);

  // Reset scroll & transient state when switching document
  useEffect(() => {
    setSaving(false);
    if (articleRef.current) articleRef.current.scrollTop = 0;
  }, [docKey]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onExit();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave, onExit]);

  const handleArticleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const anchor = target.closest('a[href]') as HTMLAnchorElement | null;
      if (anchor) {
        const href = anchor.getAttribute('href') || '';
        if (href) {
          e.preventDefault();
          void openExternalUrl(href);
        }
        return;
      }
      const linkCard = target.closest('[data-type="link-card"]') as HTMLElement | null;
      if (linkCard) {
        const url = linkCard.getAttribute('data-url') || '';
        if (url) {
          e.preventDefault();
          void openExternalUrl(url);
        }
        return;
      }
      const subpage = target.closest('[data-type="subpage-card"]') as HTMLElement | null;
      if (subpage) {
        const t = subpage.getAttribute('data-target') || subpage.getAttribute('data-label') || '';
        if (t && onOpenByTitle) {
          e.preventDefault();
          onOpenByTitle(t);
        }
        return;
      }
      // 折叠块：点击标题行（::before 伪元素区域）切换展开/收起
      const toggle = target.closest('div[data-type="toggle"]') as HTMLElement | null;
      if (toggle && target === toggle) {
        const collapsed = toggle.classList.toggle('is-collapsed');
        toggle.setAttribute('aria-expanded', String(!collapsed));
      }
    },
    [onOpenByTitle]
  );

  return (
    <div className="reader-pane">
      <header className="reader-topbar" onMouseDown={handleWindowDragMouseDown}>
        <div className="reader-topbar-left">
          <span className="reader-topbar-title">{title || '无标题文档'}</span>
        </div>
        <div className="reader-topbar-right">
          <button
            type="button"
            className="reader-save-clip-btn"
            onClick={() => void handleSave()}
            disabled={saving}
            title="保存到 Clip 笔记库并开始编辑 (Ctrl+S)"
          >
            <Save size={13} />
            <span>{saving ? '保存中…' : '保存到Clip'}</span>
          </button>
          <WindowControls />
        </div>
      </header>

      <div className="reader-scroll" ref={articleRef} onClick={handleArticleClick}>
        <article className="reader-article">
          <h1 className="reader-title">{title || '无标题文档'}</h1>
          <div className="reader-body" dangerouslySetInnerHTML={{ __html: renderedHtml }} />
          {!content.trim() && <p className="reader-empty">这篇文档还没有内容</p>}
        </article>
      </div>
    </div>
  );
};
