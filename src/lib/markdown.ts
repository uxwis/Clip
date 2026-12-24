import { convertFileSrc } from '@tauri-apps/api/core';
import { formatLinkCardMarkdown, getLinkHost, isWechatLinkUrl, parseLinkCardLine } from './links';

/** 切分 Markdown 表格行（支持转义竖线 \|） */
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

function escapeHtml(text: string): string {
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

export function resolveVaultAssetUrl(vaultPath: string, relOrUrl: string): string {
  if (!relOrUrl) return '';
  if (
    relOrUrl.startsWith('http://') ||
    relOrUrl.startsWith('https://') ||
    relOrUrl.startsWith('data:') ||
    relOrUrl.startsWith('asset://')
  ) {
    return relOrUrl;
  }
  let localRel = relOrUrl;
  try {
    localRel = decodeURIComponent(relOrUrl);
  } catch {
    localRel = relOrUrl;
  }
  const normalizedRel = localRel.replace(/^\.\//, '').replace(/^(\.\.\/)+/, '').replace(/\\/g, '/');
  const cleanVault = vaultPath.replace(/[\\/]+$/, '');
  const sep = cleanVault.includes('\\') ? '\\' : '/';
  const fullPath = `${cleanVault}${sep}${normalizedRel.replace(/\//g, sep)}`;
  try {
    return convertFileSrc(fullPath);
  } catch {
    return relOrUrl;
  }
}

function renderInlineMarkdown(line: string, vaultPath: string): string {
  // Protect inline code spans first
  const codeSpans: string[] = [];
  let text = line.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeSpans.length;
    codeSpans.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  text = escapeHtml(text);

  // Images: ![alt](src)
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => {
    const cleanSrc = unescapeHtml(src);
    const resolved = resolveVaultAssetUrl(vaultPath, cleanSrc);
    return `<img src="${escapeHtml(resolved)}" alt="${alt}" data-rel-src="${escapeHtml(cleanSrc)}" />`;
  });

  // Links: [label](url)
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    const href = unescapeHtml(url);
    return `<a href="${escapeHtml(href)}" class="clip-link" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  // Bold & Italic
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  text = text.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  text = text.replace(/~~([^~]+)~~/g, '<s>$1</s>');

  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeSpans[Number(i)] || '');
  return text;
}

/**
 * Converts our Markdown dialect (standard MD + Craft Callouts + Toggle details + Subpage cards)
 * into clean HTML for TipTap v3.
 */
export function markdownToHtml(markdown: string, vaultPath: string): string {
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

    // Craft Toggle block: <details> ... <summary>Title</summary> ... </details>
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
      const innerHtml = markdownToHtml(innerLines.join('\n').trim(), vaultPath) || '<p></p>';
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

      // Split top-level columns while keeping nested columns intact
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
          const innerHtml = markdownToHtml(buf.join('\n').trim(), vaultPath) || '<p></p>';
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
        `<div data-type="link-card"${linkCardClass} data-url="${escapeHtml(linkCard.url)}" data-title="${escapeHtml(
          rawTitle
        )}" data-display-title="${escapeHtml(displayTitle)}" data-sub="${escapeHtml(
          showSub ? host : ''
        )}"></div>`
      );
      i++;
      continue;
    }

    // Standalone Subpage card: [[Note Title]] on its own line
    const subpageMatch = trimmed.match(/^\[\[([^\[\]|\r\n]+?)(?:\|([^\[\]\r\n]+?))?\]\]$/);
    if (subpageMatch) {
      const target = subpageMatch[1].trim();
      const label = (subpageMatch[2] || target).trim();
      out.push(
        `<div data-type="subpage-card" data-target="${escapeHtml(target)}" data-label="${escapeHtml(label)}"></div>`
      );
      i++;
      continue;
    }

    // Craft Callout: > [!info] Optional title
    const calloutMatch = trimmed.match(/^>\s*\[!(info|tip|warning|important|note)\]\s*(.*)$/i);
    if (calloutMatch) {
      const kind = calloutMatch[1].toLowerCase() === 'note' ? 'info' : calloutMatch[1].toLowerCase();
      const titleLine = calloutMatch[2].trim();
      const bodyLines: string[] = [];
      if (titleLine) {
        bodyLines.push(titleLine);
      }
      i++;
      while (i < lines.length && lines[i].trimStart().startsWith('>')) {
        bodyLines.push(lines[i].trimStart().replace(/^>\s?/, ''));
        i++;
      }
      const innerHtml = markdownToHtml(bodyLines.join('\n'), vaultPath) || '<p></p>';
      out.push(`<div data-type="callout" data-callout="${kind}">${innerHtml}</div>`);
      continue;
    }

    // Standard Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trimStart().startsWith('>')) {
        quoteLines.push(lines[i].trimStart().replace(/^>\s?/, ''));
        i++;
      }
      const inner = markdownToHtml(quoteLines.join('\n'), vaultPath) || '<p></p>';
      out.push(`<blockquote>${inner}</blockquote>`);
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push('<hr />');
      i++;
      continue;
    }

    // GFM pipe table: header row + separator row (| --- | --- |) + body rows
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
        return `<${tag}${style}><p>${renderInlineMarkdown(text || '', vaultPath)}</p></${tag}>`;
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
      out.push(`<h${level}>${renderInlineMarkdown(headingMatch[2], vaultPath)}</h${level}>`);
      i++;
      continue;
    }

    // Task list: - [ ] or - [x]
    if (/^\s*[-*]\s+\[[ xX]\]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+\[[ xX]\]\s+/.test(lines[i])) {
        const m = lines[i].match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/);
        if (m) {
          const checked = m[1].toLowerCase() === 'x';
          items.push(
            `<li data-type="taskItem" data-checked="${checked}"><p>${renderInlineMarkdown(
              m[2],
              vaultPath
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
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i]) && !/^\s*[-*]\s+\[[ xX]\]\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s*[-*+]\s+/, '');
        items.push(`<li><p>${renderInlineMarkdown(content, vaultPath)}</p></li>`);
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
        items.push(`<li><p>${renderInlineMarkdown(content, vaultPath)}</p></li>`);
        i++;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Empty line
    if (trimmed === '') {
      // Preserve intentional blank lines between paragraphs only inside editor if needed
      i++;
      continue;
    }

    // Image on its own line
    const imgOnly = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (imgOnly) {
      const rel = imgOnly[2];
      const resolved = resolveVaultAssetUrl(vaultPath, rel);
      out.push(
        `<img src="${escapeHtml(resolved)}" alt="${escapeHtml(imgOnly[1])}" data-rel-src="${escapeHtml(rel)}" />`
      );
      i++;
      continue;
    }

    // Paragraph
    out.push(`<p>${renderInlineMarkdown(line, vaultPath)}</p>`);
    i++;
  }

  return out.length > 0 ? out.join('') : '<p></p>';
}

function serializeInlineNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent || '';
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (tag === 'br') return '\n';
  if (tag === 'img') {
    const rel = el.getAttribute('data-rel-src') || el.getAttribute('src') || '';
    const alt = el.getAttribute('alt') || '';
    return `![${alt}](${rel})`;
  }

  const inner = Array.from(el.childNodes).map(serializeInlineNode).join('');
  switch (tag) {
    case 'strong':
    case 'b':
      return inner ? `**${inner}**` : '';
    case 'em':
    case 'i':
      return inner ? `*${inner}*` : '';
    case 's':
    case 'del':
      return inner ? `~~${inner}~~` : '';
    case 'code':
      return inner ? `\`${inner}\`` : '';
    case 'a': {
      const href = el.getAttribute('href') || '';
      return `[${inner}](${href})`;
    }
    default:
      return inner;
  }
}

function serializeBlockNodes(nodes: NodeListOf<ChildNode> | ChildNode[]): string[] {
  const blocks: string[] = [];

  for (const node of Array.from(nodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = (node.textContent || '').trim();
      if (t) blocks.push(t);
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    const dataType = el.getAttribute('data-type');

    if (dataType === 'subpage-card') {
      const target = el.getAttribute('data-target') || '新子页面';
      const label = el.getAttribute('data-label') || target;
      blocks.push(label !== target ? `[[${target}|${label}]]` : `[[${target}]]`);
      continue;
    }

    if (dataType === 'link-card') {
      const url = el.getAttribute('data-url') || '';
      const title = el.getAttribute('data-title') || '';
      if (url) blocks.push(formatLinkCardMarkdown(url, title));
      continue;
    }

    if (dataType === 'callout') {
      const kind = el.getAttribute('data-callout') || 'info';
      const innerMd = serializeBlockNodes(el.childNodes).join('\n\n');
      const quoted = innerMd
        .split('\n')
        .map((l) => (l ? `> ${l}` : '>'))
        .join('\n');
      blocks.push(`> [!${kind}]\n${quoted}`);
      continue;
    }

    if (dataType === 'toggle') {
      const summary = el.getAttribute('data-summary') || '折叠内容';
      const innerMd = serializeBlockNodes(el.childNodes).join('\n\n');
      blocks.push(`<details>\n<summary>${summary}</summary>\n\n${innerMd}\n\n</details>`);
      continue;
    }

    if (dataType === 'columns') {
      const colEls = Array.from(el.children).filter(
        (child) => (child as HTMLElement).getAttribute('data-type') === 'column'
      );
      const colLines: string[] = ['<div data-type="columns">'];
      for (const colEl of colEls) {
        const innerMd = serializeBlockNodes(colEl.childNodes).join('\n\n');
        colLines.push('<!-- column -->');
        if (innerMd) colLines.push(innerMd);
        colLines.push('<!-- /column -->');
      }
      colLines.push('</div>');
      blocks.push(colLines.join('\n'));
      continue;
    }

    switch (tag) {
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4': {
        const level = Number(tag.slice(1));
        const text = Array.from(el.childNodes).map(serializeInlineNode).join('');
        blocks.push(`${'#'.repeat(level)} ${text}`);
        break;
      }
      case 'p': {
        const text = Array.from(el.childNodes).map(serializeInlineNode).join('');
        blocks.push(text);
        break;
      }
      case 'hr':
        blocks.push('---');
        break;
      case 'pre': {
        const codeEl = el.querySelector('code');
        const classAttr = codeEl?.getAttribute('class') || '';
        const langMatch = classAttr.match(/language-([^\s]+)/);
        const lang = langMatch ? langMatch[1] : '';
        const codeText = codeEl?.textContent ?? el.textContent ?? '';
        blocks.push(`\`\`\`${lang}\n${codeText}\n\`\`\``);
        break;
      }
      case 'blockquote': {
        const innerMd = serializeBlockNodes(el.childNodes).join('\n\n');
        const quoted = innerMd
          .split('\n')
          .map((l) => (l ? `> ${l}` : '>'))
          .join('\n');
        blocks.push(quoted);
        break;
      }
      case 'ul': {
        const isTask = dataType === 'taskList';
        const lines: string[] = [];
        for (const li of Array.from(el.children)) {
          if (li.tagName.toLowerCase() !== 'li') continue;
          const liEl = li as HTMLElement;
          if (isTask || liEl.getAttribute('data-type') === 'taskItem') {
            const checked = liEl.getAttribute('data-checked') === 'true';
            const text = serializeListItemText(liEl);
            lines.push(`- [${checked ? 'x' : ' '}] ${text}`);
          } else {
            const text = serializeListItemText(liEl);
            lines.push(`- ${text}`);
          }
        }
        blocks.push(lines.join('\n'));
        break;
      }
      case 'ol': {
        const lines: string[] = [];
        let idx = 1;
        for (const li of Array.from(el.children)) {
          if (li.tagName.toLowerCase() !== 'li') continue;
          const text = serializeListItemText(li as HTMLElement);
          lines.push(`${idx}. ${text}`);
          idx++;
        }
        blocks.push(lines.join('\n'));
        break;
      }
      case 'table': {
        const rows = Array.from(el.querySelectorAll('tr'));
        if (rows.length > 0) {
          const matrix = rows.map((row) =>
            Array.from(row.children)
              .filter((c) => /^(th|td)$/i.test((c as HTMLElement).tagName))
              .map((cell) => {
                const parts = Array.from(cell.childNodes)
                  .map((child) => serializeInlineNode(child).replace(/\s*\n+\s*/g, ' ').trim())
                  .filter(Boolean);
                return parts.join(' ').replace(/\|/g, '\\|');
              })
          );
          const cols = Math.max(...matrix.map((r) => r.length), 1);
          const padRow = (row: string[]) => {
            const cells = row.slice();
            while (cells.length < cols) cells.push('');
            return `| ${cells.join(' | ')} |`;
          };
          const header = matrix[0] && matrix[0].length > 0 ? matrix[0] : new Array(cols).fill('');
          const body = matrix.slice(1);
          blocks.push(
            [
              padRow(header),
              `| ${new Array(cols).fill('---').join(' | ')} |`,
              ...body.map(padRow),
            ].join('\n')
          );
        }
        break;
      }
      case 'img': {
        blocks.push(serializeInlineNode(el));
        break;
      }
      default: {
        const nested = serializeBlockNodes(el.childNodes);
        if (nested.length > 0) {
          blocks.push(nested.join('\n\n'));
        }
      }
    }
  }

  return blocks;
}

function serializeListItemText(liEl: HTMLElement): string {
  const parts: string[] = [];
  for (const child of Array.from(liEl.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE && (child as HTMLElement).tagName.toLowerCase() === 'p') {
      parts.push(Array.from(child.childNodes).map(serializeInlineNode).join(''));
    } else if (child.nodeType === Node.ELEMENT_NODE && (child as HTMLElement).tagName.toLowerCase() === 'label') {
      // TipTap taskItem renders a <label><input type="checkbox"></label> before <div><p>
      continue;
    } else if (child.nodeType === Node.ELEMENT_NODE && (child as HTMLElement).tagName.toLowerCase() === 'div') {
      parts.push(serializeBlockNodes(child.childNodes).join(' '));
    } else {
      parts.push(serializeInlineNode(child));
    }
  }
  return parts.join(' ').trim();
}

/**
 * Serializes TipTap's HTML back into clean standard Markdown.
 */
export function htmlToMarkdown(html: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const blocks = serializeBlockNodes(doc.body.childNodes);
  return blocks.join('\n\n').replace(/\n{3,}/g, '\n\n') + '\n';
}

export function extractOutlineFromMarkdown(markdown: string): Array<{ level: number; text: string }> {
  const headings: Array<{ level: number; text: string }> = [];
  let inFence = false;
  for (const line of markdown.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = line.match(/^(#{1,4})\s+(.+)$/);
    if (m) {
      headings.push({ level: m[1].length, text: m[2].trim() });
    }
  }
  return headings;
}
