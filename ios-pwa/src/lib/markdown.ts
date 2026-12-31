/**
 * 移植自 Clip 桌面端 `src/lib/markdown.ts` 的 markdownToHtml，
 * 保留同一套 Clip 方言：
 *  - GFM 表格、任务列表、围栏代码块、标题、引用、分割线
 *  - `> [!info|tip|warning|important|note]` Callout
 *  - `<details><summary>` 折叠块
 *  - `<div data-type="columns">` 分栏
 *  - `[link-card] url | 标题` 链接卡片
 *  - 独占一行的 `[[目标|标签]]` 子页面卡片；行内 `[[目标|标签]]` 双链
 * 图片地址由调用方传入的 resolveAsset 解析（本地缓存 Blob 地址或占位图）。
 */

export type AssetResolver = (src: string) => string;

function splitTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let k = 0; k < s.length; k++) {
    const ch = s[k];
    if (ch === '\\' && s[k + 1] === '|') {
      cur += '|';
      k++;
      continue;
    }
    if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSeparatorLine(line: string): boolean {
  const t = line.trim();
  if (!t.includes('|')) return false;
  if (!/^[|\s:-]+$/.test(t)) return false;
  return t.includes('-');
}

function tableAlignments(line: string): Array<string | null> {
  return splitTableRow(line).map((cell) => {
    const t = cell.trim();
    const left = t.startsWith(':');
    const right = t.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    if (left) return 'left';
    return null;
  });
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function unescapeHtml(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

export function isWechatLinkUrl(url: string): boolean {
  const raw = (url || '').trim();
  if (!raw) return false;
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return host === 'mp.weixin.qq.com' || host === 'weixin.qq.com' || host.endsWith('.weixin.qq.com');
  } catch {
    return /(?:^|\/\/|\.)weixin\.qq\.com/i.test(raw);
  }
}

export function getLinkHost(url: string): string {
  const clean = (url || '').trim();
  if (!clean) return '';
  try {
    const u = new URL(clean);
    if (u.protocol === 'mailto:') return u.pathname;
    return u.hostname.replace(/^www\./i, '') || clean;
  } catch {
    return clean
      .replace(/^mailto:/i, '')
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '');
  }
}

const LINK_CARD_LINE_RE = /^\s*\[link-card\]\s+(\S+)(?:\s+\|\s+(.*))?\s*$/;

export function parseLinkCardLine(line: string): { url: string; title: string } | null {
  const m = line.match(LINK_CARD_LINE_RE);
  if (!m) return null;
  return { url: m[1].trim(), title: (m[2] || '').trim() };
}

/** 提取正文中所有 Markdown 图片引用（用于提前加载本地缓存/下载） */
export function extractImageRefs(markdown: string): string[] {
  const refs: string[] = [];
  const seen = new Set<string>();
  const re = /!\[[^\]]*\]\(([^)\s]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown)) !== null) {
    const src = m[1].trim();
    if (src && !seen.has(src)) {
      seen.add(src);
      refs.push(src);
    }
  }
  return refs;
}

/** 规范化图片相对路径（去掉 ./ 并解码） */
export function normalizeAssetRel(src: string): string {
  let rel = src.trim();
  try {
    rel = decodeURIComponent(rel);
  } catch {
    // 保留原始值
  }
  return rel
    .replace(/^\.\//, '')
    .replace(/^(\.\.\/)+/, '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
}

function renderInlineMarkdown(line: string, resolveAsset: AssetResolver): string {
  const codeSpans: string[] = [];
  let text = line.replace(/`([^`]+)`/g, (_, code: string) => {
    const idx = codeSpans.length;
    codeSpans.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // 行内双链 [[目标|标签]]
  const wikiLinks: string[] = [];
  text = text.replace(/\[\[([^[\]|\r\n]+?)(?:\|([^[\]\r\n]+?))?\]\]/g, (_, target: string, label?: string) => {
    const idx = wikiLinks.length;
    const cleanTarget = target.trim();
    const display = (label ?? target).trim();
    wikiLinks.push(
      `<a href="#" class="wikilink" data-wikilink="${escapeHtml(cleanTarget)}">${escapeHtml(display)}</a>`
    );
    return `\u0001WIKI${idx}\u0001`;
  });

  text = escapeHtml(text);

  // Images: ![alt](src)
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt: string, src: string) => {
    const cleanSrc = unescapeHtml(src);
    const resolved = resolveAsset(cleanSrc);
    return `<img src="${escapeHtml(resolved)}" alt="${alt}" data-rel-src="${escapeHtml(cleanSrc)}" loading="lazy" />`;
  });

  // Links: [label](url)
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label: string, url: string) => {
    const href = unescapeHtml(url);
    return `<a href="${escapeHtml(href)}" class="clip-link" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  // Bold / Italic / Strikethrough
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  text = text.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  text = text.replace(/~~([^~]+)~~/g, '<s>$1</s>');

  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_, i: string) => codeSpans[Number(i)] || '');
  text = text.replace(/\u0001WIKI(\d+)\u0001/g, (_, i: string) => wikiLinks[Number(i)] || '');
  return text;
}

interface RenderContext {
  resolveAsset: AssetResolver;
  nextHeadingId: () => string;
}

function renderBlocks(markdown: string, ctx: RenderContext): string[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      const langAttr = lang ? ` class="language-${escapeHtml(lang)}"` : '';
      out.push(`<pre><code${langAttr}>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // Clip Toggle block: <details> ... <summary>Title</summary> ... </details>
    if (trimmed === '<details>' || trimmed.startsWith('<details ')) {
      i++;
      let summary = '折叠内容';
      const innerLines: string[] = [];
      while (i < lines.length && lines[i].trim() !== '</details>') {
        const cur = lines[i].trim();
        const sumMatch = cur.match(/^<summary>(.*)<\/summary>$/);
        if (sumMatch) {
          summary = sumMatch[1];
        } else {
          innerLines.push(lines[i]);
        }
        i++;
      }
      i++; // skip </details>
      const innerHtml = renderBlocks(innerLines.join('\n').trim(), ctx).join('') || '<p></p>';
      out.push(
        `<div data-type="toggle" data-summary="${escapeHtml(summary)}">${innerHtml}</div>`
      );
      continue;
    }

    // Columns block: <div data-type="columns"> ... <!-- column --> ... <!-- /column --> ... </div>
    if (/^<div\s+data-type="columns"[^>]*>$/.test(trimmed)) {
      i++;
      let depth = 1;
      const bodyLines: string[] = [];
      while (i < lines.length) {
        const t = lines[i].trim();
        if (/^<div\s+data-type="columns"[^>]*>$/.test(t)) {
          depth++;
        } else if (t === '</div>') {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
        }
        bodyLines.push(lines[i]);
        i++;
      }

      const columnBuffers: string[][] = [];
      let current: string[] | null = null;
      let nested = 0;
      for (const rawLine of bodyLines) {
        const t = rawLine.trim();
        if (nested === 0 && t === '<!-- column -->') {
          current = [];
          columnBuffers.push(current);
          continue;
        }
        if (nested === 0 && t === '<!-- /column -->') {
          current = null;
          continue;
        }
        if (/^<div\s+data-type="columns"[^>]*>$/.test(t)) {
          nested++;
        } else if (t === '</div>' && nested > 0) {
          nested--;
        }
        if (current) current.push(rawLine);
      }

      const columnsHtml = columnBuffers
        .map((buf) => {
          const innerHtml = renderBlocks(buf.join('\n').trim(), ctx).join('') || '<p></p>';
          return `<div data-type="column">${innerHtml}</div>`;
        })
        .join('');
      out.push(`<div data-type="columns">${columnsHtml}</div>`);
      continue;
    }

    // Standalone link card: [link-card] url | title
    const linkCard = parseLinkCardLine(trimmed);
    if (linkCard) {
      const host = getLinkHost(linkCard.url);
      const rawTitle = linkCard.title.trim();
      const displayTitle = rawTitle || host || linkCard.url;
      const showSub =
        !!host &&
        !!rawTitle &&
        rawTitle.toLowerCase() !== host.toLowerCase() &&
        rawTitle !== linkCard.url;
      const linkCardClass = isWechatLinkUrl(linkCard.url) ? ' class="is-wechat"' : '';
      out.push(
        `<div data-type="link-card"${linkCardClass} data-url="${escapeHtml(
          linkCard.url
        )}" data-title="${escapeHtml(rawTitle)}" data-display-title="${escapeHtml(
          displayTitle
        )}" data-sub="${escapeHtml(showSub ? host : '')}"></div>`
      );
      i++;
      continue;
    }

    // Standalone Subpage card: [[Note Title]] on its own line
    const subpageMatch = trimmed.match(/^\[\[([^[\]|\r\n]+?)(?:\|([^[\]\r\n]+?))?\]\]$/);
    if (subpageMatch) {
      const target = subpageMatch[1].trim();
      const label = (subpageMatch[2] || target).trim();
      out.push(
        `<div data-type="subpage-card" data-target="${escapeHtml(
          target
        )}" data-label="${escapeHtml(label)}"></div>`
      );
      i++;
      continue;
    }

    // Clip Callout: > [!info] Optional title
    const calloutMatch = trimmed.match(/^>\s*\[!(info|tip|warning|important|note)\]\s*(.*)$/i);
    if (calloutMatch) {
      const kind = calloutMatch[1].toLowerCase() === 'note' ? 'info' : calloutMatch[1].toLowerCase();
      const titleLine = calloutMatch[2].trim();
      const bodyLines: string[] = [];
      if (titleLine) bodyLines.push(titleLine);
      i++;
      while (i < lines.length && lines[i].trimStart().startsWith('>')) {
        bodyLines.push(lines[i].trimStart().replace(/^>\s?/, ''));
        i++;
      }
      const innerHtml = renderBlocks(bodyLines.join('\n'), ctx).join('') || '<p></p>';
      out.push(`<div data-type="callout" data-callout="${kind}">${innerHtml}</div>`);
      continue;
    }

    // Standard blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trimStart().startsWith('>')) {
        quoteLines.push(lines[i].trimStart().replace(/^>\s?/, ''));
        i++;
      }
      const inner = renderBlocks(quoteLines.join('\n'), ctx).join('') || '<p></p>';
      out.push(`<blockquote>${inner}</blockquote>`);
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push('<hr />');
      i++;
      continue;
    }

    // GFM pipe table
    if (
      trimmed.includes('|') &&
      !isTableSeparatorLine(trimmed) &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const headerCells = splitTableRow(trimmed);
      const aligns = tableAlignments(lines[i + 1]);
      const colCount = Math.max(headerCells.length, aligns.length);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length) {
        const t = lines[i].trim();
        if (!t || !t.includes('|') || isTableSeparatorLine(t)) break;
        if (/^```/.test(t) || /^>\s*\[!/.test(t) || t === '<details>') break;
        bodyRows.push(splitTableRow(t));
        i++;
      }
      const renderCell = (tag: 'th' | 'td', text: string, idx: number) => {
        const align = aligns[idx];
        const style = align ? ` style="text-align:${align}"` : '';
        return `<${tag}${style}><p>${renderInlineMarkdown(text || '', ctx.resolveAsset)}</p></${tag}>`;
      };
      const headCells: string[] = [];
      for (let c = 0; c < colCount; c++) headCells.push(renderCell('th', headerCells[c] || '', c));
      const bodyHtml = bodyRows
        .map((row) => {
          const cells: string[] = [];
          for (let c = 0; c < colCount; c++) cells.push(renderCell('td', row[c] || '', c));
          return `<tr>${cells.join('')}</tr>`;
        })
        .join('');
      out.push(
        `<table><thead><tr>${headCells.join('')}</tr></thead>${
          bodyHtml ? `<tbody>${bodyHtml}</tbody>` : '<tbody></tbody>'
        }</table>`
      );
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const id = ctx.nextHeadingId();
      out.push(
        `<h${level} id="${id}">${renderInlineMarkdown(headingMatch[2], ctx.resolveAsset)}</h${level}>`
      );
      i++;
      continue;
    }

    // Task list
    if (/^\s*[-*]\s+\[[ xX]\]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+\[[ xX]\]\s+/.test(lines[i])) {
        const m = lines[i].match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/);
        if (m) {
          const checked = m[1].toLowerCase() === 'x';
          items.push(
            `<li data-type="taskItem" data-checked="${checked}"><p>${renderInlineMarkdown(
              m[2],
              ctx.resolveAsset
            )}</p></li>`
          );
        }
        i++;
      }
      out.push(`<ul data-type="taskList">${items.join('')}</ul>`);
      continue;
    }

    // Bullet list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (
        i < lines.length &&
        /^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*[-*]\s+\[[ xX]\]\s+/.test(lines[i])
      ) {
        const content = lines[i].replace(/^\s*[-*+]\s+/, '');
        items.push(`<li><p>${renderInlineMarkdown(content, ctx.resolveAsset)}</p></li>`);
        i++;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s*\d+\.\s+/, '');
        items.push(`<li><p>${renderInlineMarkdown(content, ctx.resolveAsset)}</p></li>`);
        i++;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Empty line
    if (trimmed === '') {
      i++;
      continue;
    }

    // Image on its own line
    const imgOnly = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (imgOnly) {
      const rel = imgOnly[2];
      const resolved = ctx.resolveAsset(rel);
      out.push(
        `<img src="${escapeHtml(resolved)}" alt="${escapeHtml(
          imgOnly[1]
        )}" data-rel-src="${escapeHtml(rel)}" loading="lazy" />`
      );
      i++;
      continue;
    }

    // Paragraph
    out.push(`<p>${renderInlineMarkdown(line, ctx.resolveAsset)}</p>`);
    i++;
  }

  return out;
}

/** 把 Clip 方言 Markdown 转为阅读区 HTML（标题带 h-1、h-2… 锚点） */
export function markdownToHtml(markdown: string, resolveAsset: AssetResolver): string {
  let headingSeq = 0;
  const ctx: RenderContext = {
    resolveAsset,
    nextHeadingId: () => `h-${++headingSeq}`,
  };
  const blocks = renderBlocks(markdown, ctx);
  return blocks.length > 0 ? blocks.join('') : '<p></p>';
}
