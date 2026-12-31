/**
 * 与 Clip 桌面端 `src-tauri/src/parser.rs` 对齐的笔记解析规则：
 *  - YAML frontmatter：id / pinned / created / updated（时间是 Unix 秒）
 *  - 标题：正文第一行是 `# 标题` 则取标题，否则取文件名
 *  - 标签：#tag 或 #parent/child（跳过代码块、行内代码、Markdown 标题）
 *  - 双链：[[标题]] / [[标题|别名]]
 */

export interface NoteRecord {
  /** 库内相对路径，例如 `工作/周报.md` */
  path: string;
  /** OneDrive driveItem id */
  itemId: string;
  /** frontmatter 中的稳定 id；没有时退回路径 */
  noteId: string;
  fileStem: string;
  title: string;
  /** 所在文件夹，根目录为空字符串 */
  folder: string;
  body: string;
  snippet: string;
  wordCount: number;
  tags: string[];
  wikilinks: string[];
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  eTag: string;
  size: number;
  /** OneDrive 返回的 lastModifiedDateTime（ISO 字符串） */
  serverModifiedAt: string;
  isConflictCopy: boolean;
}

export interface OutlineItem {
  level: number;
  text: string;
  id: string;
}

export interface FrontmatterData {
  id?: string;
  pinned: boolean;
  createdAt?: number;
  updatedAt?: number;
  body: string;
}

const TAG_RE = /(?:^|[\s(\[（【])#([\p{L}\p{N}_-]+(?:\/[\p{L}\p{N}_-]+)*)/gu;
const WIKILINK_RE = /\[\[([^[\]|\r\n]+?)(?:\|[^[\]\r\n]+?)?\]\]/g;

export function isMarkdownPath(path: string): boolean {
  const lower = path.toLowerCase();
  return lower.endsWith('.md') || lower.endsWith('.markdown');
}

export function basename(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(idx + 1) : path;
}

export function dirname(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
}

export function fileStemOf(path: string): string {
  const base = basename(path);
  return base.replace(/\.(md|markdown)$/i, '');
}

function stripInlineCode(line: string): string {
  return line.replace(/`[^`]*`/g, ' ');
}

export function parseFrontmatter(raw: string): FrontmatterData {
  const normalized = raw.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return { pinned: false, body: normalized };
  }
  // 注意：JS 的 indexOf 返回绝对下标（Rust 的 slice(4..).find 返回相对下标）
  const endIdx = normalized.indexOf('\n---\n', 4);
  if (endIdx < 0) {
    return { pinned: false, body: normalized };
  }
  const block = normalized.slice(4, endIdx);
  const body = normalized.slice(endIdx + 5);
  const data: FrontmatterData = { pinned: false, body };
  for (const line of block.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('id:')) {
      const clean = trimmed
        .slice(3)
        .trim()
        .replace(/^["']|["']$/g, '')
        .trim();
      if (clean.length >= 8 && clean.length <= 64) data.id = clean;
    } else if (trimmed.startsWith('pinned:')) {
      data.pinned = trimmed.slice(7).trim().toLowerCase() === 'true';
    } else if (trimmed.startsWith('created:')) {
      const n = Number.parseInt(trimmed.slice(8).trim(), 10);
      if (Number.isFinite(n)) data.createdAt = n;
    } else if (trimmed.startsWith('updated:')) {
      const n = Number.parseInt(trimmed.slice(8).trim(), 10);
      if (Number.isFinite(n)) data.updatedAt = n;
    }
  }
  return data;
}

export function extractTitle(body: string, fileStem: string): string {
  for (const line of body.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('# ')) {
      const clean = trimmed.slice(2).trim();
      if (clean) return clean;
    }
    break;
  }
  return fileStem;
}

export function extractTags(body: string): string[] {
  const tags = new Set<string>();
  let inFence = false;
  for (const line of body.split('\n')) {
    const trimmedStart = line.trimStart();
    if (trimmedStart.startsWith('```') || trimmedStart.startsWith('~~~')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    // 跳过 Markdown 标题行 `# Title` / `## Section`
    const hashes = trimmedStart.match(/^#+/)?.[0].length ?? 0;
    if (
      hashes >= 1 &&
      hashes <= 6 &&
      trimmedStart[hashes] !== undefined &&
      /\s/.test(trimmedStart[hashes])
    ) {
      continue;
    }

    const stripped = stripInlineCode(line);
    TAG_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = TAG_RE.exec(stripped)) !== null) {
      const tag = m[1].replace(/[^\p{L}\p{N}_/-]+$/gu, '');
      if (!tag) continue;
      if (/^\d+$/.test(tag)) continue;
      tags.add(tag);
    }
  }
  return [...tags].sort((a, b) => a.localeCompare(b));
}

export function extractWikilinks(body: string): string[] {
  const links = new Set<string>();
  let inFence = false;
  for (const line of body.split('\n')) {
    const trimmedStart = line.trimStart();
    if (trimmedStart.startsWith('```') || trimmedStart.startsWith('~~~')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const stripped = stripInlineCode(line);
    WIKILINK_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = WIKILINK_RE.exec(stripped)) !== null) {
      const target = m[1].trim();
      if (target) links.add(target);
    }
  }
  return [...links].sort((a, b) => a.localeCompare(b));
}

/** 与 parser.rs 的 build_snippet_and_word_count 对齐的简化版 */
export function buildSnippetAndWordCount(body: string): { snippet: string; wordCount: number } {
  const linesOut: string[] = [];
  let skippedH1 = false;
  let totalChars = 0;

  for (const line of body.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (!skippedH1 && trimmed.startsWith('# ')) {
      skippedH1 = true;
      continue;
    }
    if (trimmed.startsWith('```') || trimmed === '---') continue;
    let cleaned = trimmed.replace(/^[#>*-]+/, '').trim();
    cleaned = cleaned
      .replace('[ ] ', '')
      .replace('[x] ', '')
      .replace('[X] ', '')
      .replace(/\*\*|__|`|\[\[|\]\]/g, '')
      .trim();
    if (!cleaned || cleaned.startsWith('[!')) continue;
    totalChars += cleaned.replace(/\s/g, '').length;
    if (linesOut.length < 3) linesOut.push(cleaned);
  }

  const fullCount = Math.max(
    totalChars,
    body.replace(/\s|#|\*/g, '').length
  );
  let snippet = linesOut.join(' ');
  if (snippet.length > 140) snippet = snippet.slice(0, 140) + '...';
  return { snippet, wordCount: fullCount };
}

export function detectConflictCopy(fileStem: string): boolean {
  return /冲突副本|conflicted copy/i.test(fileStem);
}

export function parseNoteFile(
  path: string,
  raw: string,
  meta: {
    itemId: string;
    eTag: string;
    size: number;
    serverModifiedAt: string;
  }
): NoteRecord {
  const fm = parseFrontmatter(raw);
  const body = fm.body.replace(/^\n+/, '');
  const fileStem = fileStemOf(path);
  const title = extractTitle(body, fileStem);
  const { snippet, wordCount } = buildSnippetAndWordCount(body);
  const serverSeconds = Math.floor(new Date(meta.serverModifiedAt || 0).getTime() / 1000) || 0;

  return {
    path,
    itemId: meta.itemId,
    noteId: fm.id || path,
    fileStem,
    title,
    folder: dirname(path),
    body,
    snippet,
    wordCount,
    tags: extractTags(body),
    wikilinks: extractWikilinks(body),
    pinned: fm.pinned,
    createdAt: fm.createdAt || serverSeconds,
    updatedAt: fm.updatedAt || serverSeconds,
    eTag: meta.eTag,
    size: meta.size,
    serverModifiedAt: meta.serverModifiedAt,
    isConflictCopy: detectConflictCopy(fileStem),
  };
}

export function sortNotes(notes: NoteRecord[]): NoteRecord[] {
  return [...notes].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
    return a.title.localeCompare(b.title, 'zh-Hans-CN');
  });
}

export interface NoteFilter {
  query: string;
  folder: string | null;
  tag: string | null;
}

export function filterNotes(notes: NoteRecord[], filter: NoteFilter): NoteRecord[] {
  const tokens = filter.query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  return notes.filter((note) => {
    if (filter.folder !== null && note.folder !== filter.folder) return false;
    if (filter.tag !== null && !note.tags.includes(filter.tag)) return false;
    if (tokens.length === 0) return true;
    const haystack =
      `${note.title}\n${note.folder}\n${note.tags.join(' ')}\n${note.body}`.toLowerCase();
    return tokens.every((t) => haystack.includes(t));
  });
}

export function listFolders(notes: NoteRecord[]): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>();
  for (const note of notes) {
    if (!note.folder) continue;
    counts.set(note.folder, (counts.get(note.folder) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
}

export function listTags(notes: NoteRecord[]): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>();
  for (const note of notes) {
    for (const tag of note.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** 按 [[目标]] 解析到具体笔记：标题 / 文件名 / 带路径的文件名，忽略大小写 */
export function resolveWikilink(notes: NoteRecord[], target: string): NoteRecord | null {
  const raw = target.trim();
  if (!raw) return null;
  const clean = raw.replace(/\.(md|markdown)$/i, '').toLowerCase();
  const withPath = notes.find(
    (n) => n.path.replace(/\.(md|markdown)$/i, '').toLowerCase() === clean
  );
  if (withPath) return withPath;
  return (
    notes.find((n) => n.title.toLowerCase() === clean) ||
    notes.find((n) => n.fileStem.toLowerCase() === clean) ||
    null
  );
}

export interface BacklinkRef {
  note: NoteRecord;
}

export function findBacklinks(notes: NoteRecord[], target: NoteRecord): BacklinkRef[] {
  const titleLower = target.title.toLowerCase();
  const stemLower = target.fileStem.toLowerCase();
  return notes
    .filter(
      (n) =>
        n.path !== target.path &&
        n.wikilinks.some((w) => {
          const lw = w.toLowerCase();
          return lw === titleLower || lw === stemLower;
        })
    )
    .map((note) => ({ note }));
}

/** 从已渲染的 HTML 中提取标题大纲（h1–h4，带 h-{n} 锚点） */
export function extractOutlineFromHtml(html: string): OutlineItem[] {
  const out: OutlineItem[] = [];
  const re = /<h([1-4])[^>]*id="(h-\d+)"[^>]*>([\s\S]*?)<\/h\1>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const text = m[3]
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .trim();
    if (text) out.push({ level: Number(m[1]), text, id: m[2] });
  }
  return out;
}

export function formatDate(seconds: number): string {
  if (!seconds) return '';
  const d = new Date(seconds * 1000);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return sameYear ? `${mm}-${dd} ${hh}:${mi}` : `${d.getFullYear()}-${mm}-${dd}`;
}

export function formatRelativeTime(ms: number): string {
  if (!ms) return '';
  const diff = Date.now() - ms;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  const d = new Date(ms);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(
    d.getHours()
  ).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
