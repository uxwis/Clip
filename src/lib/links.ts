import { invoke } from '@tauri-apps/api/core';

export type LinkStyle = 'link' | 'card';

/** 微信公众号文章等微信域名链接 */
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

export async function openExternalUrl(url: string): Promise<void> {
  const target = (url || '').trim();
  if (!target) return;
  try {
    await invoke('open_external_url', { url: target });
  } catch {
    try {
      window.open(target, '_blank', 'noopener,noreferrer');
    } catch {
      // ignore
    }
  }
}

export function fallbackCopyText(text: string): boolean {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to legacy copy
  }
  return fallbackCopyText(text);
}

/* ===== Link card markdown dialect =====
 * Inline link:  [Title](https://example.com)
 * Card link:    [link-card] https://example.com | Title
 */
const LINK_CARD_LINE_RE = /^\s*\[link-card\]\s+(\S+)(?:\s+\|\s+(.*))?\s*$/;

export function parseLinkCardLine(line: string): { url: string; title: string } | null {
  const m = line.match(LINK_CARD_LINE_RE);
  if (!m) return null;
  return { url: m[1].trim(), title: (m[2] || '').trim() };
}

export function formatLinkCardMarkdown(url: string, title?: string): string {
  const cleanTitle = (title || '').replace(/\r?\n/g, ' ').trim();
  return `[link-card] ${url.trim()}${cleanTitle ? ` | ${cleanTitle}` : ''}`;
}

/** Replace the nth inline markdown link matching (text, url) with a link-card block. */
export function markdownLinkToCard(
  markdown: string,
  text: string,
  url: string,
  occurrence = 0
): string | null {
  const re = /(!?)\[([^\]]*)\]\(([^)\s]+)\)/g;
  const candidates: Array<{ index: number; length: number; label: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown)) !== null) {
    if (m[1] === '!') continue;
    if (m[3] === url) {
      candidates.push({ index: m.index, length: m[0].length, label: m[2] });
    }
  }
  if (candidates.length === 0) return null;
  const exact = candidates.filter((c) => c.label === text);
  const pool = exact.length > 0 ? exact : candidates;
  const target = pool[Math.min(occurrence, pool.length - 1)];
  if (!target) return null;

  const host = getLinkHost(url);
  const rawLabel = (target.label || text || '').trim();
  const redundant =
    !rawLabel ||
    rawLabel === url.trim() ||
    (!!host && rawLabel.toLowerCase() === host.toLowerCase());
  const card = formatLinkCardMarkdown(url, redundant ? '' : rawLabel);
  const before = markdown.slice(0, target.index);
  const after = markdown.slice(target.index + target.length);
  let pre = '';
  if (before.length > 0) {
    if (before.endsWith('\n\n')) pre = '';
    else if (before.endsWith('\n')) pre = '\n';
    else pre = '\n\n';
  }
  let post = '';
  if (after.length > 0) {
    if (after.startsWith('\n\n')) post = '';
    else if (after.startsWith('\n')) post = '\n';
    else post = '\n\n';
  }
  return `${before}${pre}${card}${post}${after}`;
}

/** Replace the nth link-card line matching (url, title) with an inline markdown link. */
export function markdownCardToLink(
  markdown: string,
  url: string,
  title?: string,
  occurrence = 0
): string | null {
  const lines = markdown.split('\n');
  let count = 0;
  for (let i = 0; i < lines.length; i++) {
    const parsed = parseLinkCardLine(lines[i]);
    if (!parsed || parsed.url !== url) continue;
    if (title && parsed.title && parsed.title !== title) continue;
    if (count === occurrence) {
      const label = parsed.title || parsed.url;
      lines.splice(i, 1, `[${label}](${parsed.url})`);
      return lines.join('\n');
    }
    count++;
  }
  return null;
}
