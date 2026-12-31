import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Settings } from '../lib/config';
import { loadAssetForDisplay } from '../lib/graph';
import {
  findBacklinks,
  formatDate,
  extractOutlineFromHtml,
  type NoteRecord,
} from '../lib/notes';
import { extractImageRefs, markdownToHtml, normalizeAssetRel } from '../lib/markdown';
import { IconBack, IconClose, IconFolder, IconHash, IconOutline, IconPin } from './Icons';

interface Props {
  note: NoteRecord;
  allNotes: NoteRecord[];
  settings: Settings;
  getToken: () => Promise<string | null>;
  canGoBackToNote: boolean;
  onBack: () => void;
  onOpenNote: (path: string) => void;
  onOpenWikilink: (target: string) => void;
  onToast: (message: string) => void;
}

export function buildPlaceholderImage(): string {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="150" viewBox="0 0 640 150">' +
    '<rect width="640" height="150" rx="14" fill="#eceae5"/>' +
    '<text x="320" y="82" text-anchor="middle" font-family="-apple-system,PingFang SC,sans-serif" font-size="19" fill="#a8a299">图片未缓存 · 联网后重新打开即可加载</text>' +
    '</svg>';
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function stripLeadingTitle(body: string): string {
  const lines = body.split('\n');
  const idx = lines.findIndex((l) => l.trim().length > 0);
  if (idx >= 0 && lines[idx].trimStart().startsWith('# ')) {
    lines.splice(idx, 1);
    return lines.join('\n');
  }
  return body;
}

function openExternal(url: string) {
  try {
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch {
    window.location.href = url;
  }
}

export function ReaderView({
  note,
  allNotes,
  settings,
  getToken,
  canGoBackToNote,
  onBack,
  onOpenNote,
  onOpenWikilink,
  onToast,
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const objectUrlsRef = useRef<string[]>([]);
  const [assetMap, setAssetMap] = useState<Record<string, string>>({});
  const [outlineOpen, setOutlineOpen] = useState(false);

  const renderBody = useMemo(() => stripLeadingTitle(note.body), [note.path, note.body]);
  const isDemo = note.itemId.startsWith('demo-');

  // 载入本地缓存图片 / 按需从 OneDrive 下载图片
  useEffect(() => {
    let cancelled = false;
    const refs = extractImageRefs(renderBody)
      .filter((src) => !/^(https?:|data:|blob:)/i.test(src.trim()))
      .map((src) => normalizeAssetRel(src));
    const uniqueRefs = [...new Set(refs)];

    setAssetMap({});
    if (uniqueRefs.length === 0) return;

    (async () => {
      let token: string | null = null;
      try {
        token = await getToken();
      } catch {
        token = null;
      }
      await Promise.all(
        uniqueRefs.map(async (ref) => {
          try {
            const result = await loadAssetForDisplay(token, settings, ref);
            if (cancelled) {
              if (result?.blobUrl) URL.revokeObjectURL(result.blobUrl);
              return;
            }
            if (result?.blobUrl) {
              objectUrlsRef.current.push(result.blobUrl);
              setAssetMap((prev) => ({ ...prev, [ref]: result.blobUrl! }));
            } else if (result?.remoteUrl) {
              setAssetMap((prev) => ({ ...prev, [ref]: result.remoteUrl! }));
            }
          } catch (err) {
            console.warn(`[reader] 图片加载失败：${ref}`, err);
          }
        })
      );
    })();

    return () => {
      cancelled = true;
      for (const url of objectUrlsRef.current) URL.revokeObjectURL(url);
      objectUrlsRef.current = [];
    };
  }, [note.path, renderBody, settings.vaultFolder, isDemo]);

  // 切换笔记时回到顶部并关闭大纲
  useEffect(() => {
    setOutlineOpen(false);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [note.path]);

  const resolveAsset = useCallback(
    (src: string): string => {
      const raw = src.trim();
      if (/^(https?:|data:|blob:)/i.test(raw)) return raw;
      if (raw.startsWith('//')) return `https:${raw}`;
      const rel = normalizeAssetRel(raw);
      return assetMap[rel] ?? buildPlaceholderImage();
    },
    [assetMap]
  );

  const html = useMemo(
    () => markdownToHtml(renderBody, resolveAsset),
    [renderBody, resolveAsset]
  );
  const outline = useMemo(() => extractOutlineFromHtml(html), [html]);
  const backlinks = useMemo(() => findBacklinks(allNotes, note), [allNotes, note]);

  const handleContentClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const wiki = target.closest('.wikilink') as HTMLElement | null;
      if (wiki) {
        e.preventDefault();
        const t = wiki.getAttribute('data-wikilink') || '';
        if (t) onOpenWikilink(t);
        return;
      }

      const subpage = target.closest('[data-type="subpage-card"]') as HTMLElement | null;
      if (subpage) {
        e.preventDefault();
        const t =
          subpage.getAttribute('data-target') || subpage.getAttribute('data-label') || '';
        if (t) onOpenWikilink(t);
        return;
      }

      const linkCard = target.closest('[data-type="link-card"]') as HTMLElement | null;
      if (linkCard) {
        e.preventDefault();
        const url = linkCard.getAttribute('data-url') || '';
        if (url) openExternal(url);
        return;
      }

      const anchor = target.closest('a[href]') as HTMLAnchorElement | null;
      if (anchor) {
        const href = anchor.getAttribute('href') || '';
        e.preventDefault();
        if (/^(https?:|mailto:)/i.test(href)) openExternal(href);
        else if (href.startsWith('#')) {
          const id = href.slice(1);
          if (id) document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          else onToast('暂不支持该链接');
        } else if (href) {
          onToast('暂不支持打开该链接');
        }
        return;
      }

      // 折叠块：点击标题行（伪元素所在的 div 本身）切换展开/收起
      const toggle = target.closest('div[data-type="toggle"]') as HTMLElement | null;
      if (toggle && target === toggle) {
        toggle.classList.toggle('is-collapsed');
      }
    },
    [onOpenWikilink, onToast]
  );

  const scrollToHeading = (id: string) => {
    setOutlineOpen(false);
    requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  return (
    <div className="reader-page">
      <header className="reader-topbar">
        <button type="button" className="icon-btn" onClick={onBack} aria-label="返回">
          <IconBack size={24} />
        </button>
        <div className="reader-topbar-title">
          {canGoBackToNote ? '上一篇' : note.title}
        </div>
        {outline.length >= 2 ? (
          <button
            type="button"
            className="icon-btn"
            onClick={() => setOutlineOpen((v) => !v)}
            aria-label="大纲"
          >
            <IconOutline size={21} />
          </button>
        ) : (
          <span className="icon-btn-placeholder" />
        )}
      </header>

      <div className="reader-scroll" ref={scrollRef}>
        <article className="reader-article">
          {note.isConflictCopy && (
            <div className="notice notice-warn">
              这是 OneDrive 同步产生的冲突副本，建议回到桌面端 Clip 中合并处理。
            </div>
          )}

          <h1 className="reader-title">{note.title || '无标题笔记'}</h1>

          <div className="article-meta-line">
            {note.folder && (
              <span className="article-folder">
                <IconFolder size={13} />
                {note.folder}
              </span>
            )}
            <span>{formatDate(note.updatedAt)}</span>
            {note.pinned && (
              <span className="article-pinned">
                <IconPin size={12} />
                置顶
              </span>
            )}
          </div>

          {note.tags.length > 0 && (
            <div className="article-tags">
              {note.tags.map((tag) => (
                <span key={tag} className="meta-tag">
                  #{tag}
                </span>
              ))}
            </div>
          )}

          <div
            className="reader-body"
            ref={bodyRef}
            onClick={handleContentClick}
            dangerouslySetInnerHTML={{ __html: html }}
          />

          {!note.body.trim() && <p className="reader-empty">这篇笔记还没有内容</p>}

          {backlinks.length > 0 && (
            <section className="backlinks">
              <div className="backlinks-title">反向链接 · {backlinks.length}</div>
              <div className="backlinks-list">
                {backlinks.map(({ note: src }) => (
                  <button
                    key={src.path}
                    type="button"
                    className="backlink-card"
                    onClick={() => onOpenNote(src.path)}
                  >
                    <span className="backlink-name">{src.title}</span>
                    {src.snippet && <span className="backlink-snippet">{src.snippet}</span>}
                  </button>
                ))}
              </div>
            </section>
          )}

          <div className="reader-footer-space" />
        </article>
      </div>

      {outlineOpen && (
        <div className="sheet-backdrop" onClick={() => setOutlineOpen(false)}>
          <div className="outline-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <span className="sheet-title">大纲</span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setOutlineOpen(false)}
                aria-label="关闭大纲"
              >
                <IconClose size={20} />
              </button>
            </div>
            <div className="outline-list">
              {outline.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`outline-item level-${item.level}`}
                  onClick={() => scrollToHeading(item.id)}
                >
                  <IconHash size={12} />
                  <span>{item.text}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
