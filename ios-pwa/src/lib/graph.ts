import { NeedLoginError } from './auth';
import { cleanVaultFolder, type Settings } from './config';
import {
  dbApplySyncBatch,
  dbGetAllIndex,
  dbGetAllNotes,
  dbGetAsset,
  dbPutAsset,
  kvGet,
  kvSet,
  type DriveIndexEntry,
  type SyncBatch,
} from './db';
import { isMarkdownPath, parseNoteFile, type NoteRecord } from './notes';

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
const MAX_DOWNLOAD_CONCURRENCY = 3;

export class GraphError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'GraphError';
    this.status = status;
    this.code = code;
  }
}

export class VaultNotFoundError extends Error {
  constructor(folder: string) {
    super(
      `OneDrive 的「我的文件」根目录下没有找到笔记库文件夹「${folder}」。请确认桌面端 Clip 的库已放在 OneDrive 同步目录中。`
    );
    this.name = 'VaultNotFoundError';
  }
}

interface DriveItem {
  id: string;
  name?: string;
  size?: number;
  eTag?: string;
  lastModifiedDateTime?: string;
  file?: { mimeType?: string };
  folder?: { childCount?: number };
  deleted?: { state?: string };
  parentReference?: { id?: string; path?: string };
  '@microsoft.graph.downloadUrl'?: string;
}

interface DeltaResponse {
  value?: DriveItem[];
  '@odata.nextLink'?: string;
  '@odata.deltaLink'?: string;
}

export interface SyncProgress {
  processed: number;
  downloaded: number;
  phase: 'listing' | 'downloading' | 'saving';
}

export interface SyncOutcome {
  notes: NoteRecord[];
  changed: number;
  removed: number;
  deltaLink: string;
  failures: string[];
}

function encodeDrivePath(path: string): string {
  return path
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function graphErrorFromResponse(res: Response, fallback: string): Promise<Error> {
  let message = fallback;
  let code: string | undefined;
  try {
    const data = (await res.json()) as { error?: { code?: string; message?: string } };
    if (data.error?.message) message = data.error.message;
    code = data.error?.code;
  } catch {
    // ignore
  }
  if (res.status === 401) return new NeedLoginError('登录已过期，请重新登录');
  return new GraphError(`${fallback}（HTTP ${res.status}${code ? `，${code}` : ''}）：${message}`, res.status, code);
}

/** 带 Bearer 的 Graph 请求；401 抛出 NeedLoginError，429/503 按 Retry-After 重试 */
async function graphRequest(url: string, token: string, retries = 3): Promise<Response> {
  let attempt = 0;
  for (;;) {
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
    } catch (err) {
      if (attempt < retries) {
        attempt++;
        await sleep(600 * attempt);
        continue;
      }
      throw new Error('无法连接 OneDrive（请检查网络）');
    }
    if (res.status === 401) {
      throw new NeedLoginError('登录已过期，请重新登录');
    }
    if ((res.status === 429 || res.status === 503 || res.status === 509) && attempt < retries) {
      attempt++;
      const retryAfter = Number.parseInt(res.headers.get('Retry-After') ?? '', 10);
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 8000)
        : 800 * attempt;
      await sleep(waitMs);
      continue;
    }
    return res;
  }
}

async function getVaultRoot(token: string, folder: string): Promise<DriveItem> {
  const url = `${GRAPH_BASE}/me/drive/root:/${encodeDrivePath(folder)}?$select=id,name,folder`;
  const res = await graphRequest(url, token);
  if (res.status === 404) throw new VaultNotFoundError(folder);
  if (!res.ok) throw await graphErrorFromResponse(res, '读取 OneDrive 笔记库失败');
  const data = (await res.json()) as DriveItem;
  if (!data.id) throw new Error('OneDrive 返回了无效的文件夹信息');
  if (!data.folder) throw new Error(`OneDrive 中的「${folder}」不是文件夹`);
  return data;
}

function resolveRelPath(
  item: DriveItem,
  folder: string,
  folderPaths: Map<string, string>
): string | null {
  const name = item.name;
  if (!name) return null;

  const parentId = item.parentReference?.id;
  if (parentId !== undefined) {
    const parentPath = folderPaths.get(parentId);
    if (parentPath !== undefined) {
      return parentPath ? `${parentPath}/${name}` : name;
    }
  }

  // 兜底：从 parentReference.path（如 `/drive/root:/ClipVault/工作`）推导
  const p = item.parentReference?.path;
  if (p) {
    const idx = p.indexOf('root:');
    if (idx >= 0) {
      let suffix = p.slice(idx + 5).replace(/^\/+/, '');
      if (suffix.includes('%')) {
        try {
          suffix = decodeURIComponent(suffix);
        } catch {
          // 保留原样
        }
      }
      if (suffix === folder) return name;
      if (suffix.startsWith(`${folder}/`)) {
        return `${suffix.slice(folder.length + 1)}/${name}`;
      }
    }
  }
  return null;
}

async function fetchDownloadUrl(token: string, item: DriveItem): Promise<string> {
  const inline = item['@microsoft.graph.downloadUrl'];
  if (inline) return inline;
  const res = await graphRequest(
    `${GRAPH_BASE}/me/drive/items/${encodeURIComponent(item.id)}`,
    token
  );
  if (!res.ok) throw await graphErrorFromResponse(res, `获取下载地址失败：${item.name ?? item.id}`);
  const data = (await res.json()) as DriveItem;
  const dl = data['@microsoft.graph.downloadUrl'];
  if (!dl) throw new Error(`OneDrive 未返回下载地址：${item.name ?? item.id}`);
  return dl;
}

/** 下载笔记正文文本：先走预授权下载地址，失败再退回 Graph /content */
async function downloadText(token: string, item: DriveItem): Promise<string> {
  let firstError: unknown = null;
  try {
    const dl = await fetchDownloadUrl(token, item);
    const res = await fetch(dl, { cache: 'no-store' });
    if (res.ok) return await res.text();
    firstError = new Error(`下载失败：HTTP ${res.status}`);
  } catch (err) {
    firstError = err;
  }
  try {
    const res = await graphRequest(
      `${GRAPH_BASE}/me/drive/items/${encodeURIComponent(item.id)}/content`,
      token
    );
    if (res.ok) return await res.text();
    throw await graphErrorFromResponse(res, '下载笔记内容失败');
  } catch (err) {
    if (err instanceof NeedLoginError) throw err;
    const reason = firstError instanceof Error ? firstError.message : String(firstError);
    const fallback = err instanceof Error ? err.message : String(err);
    throw new Error(`下载失败（${reason}；回退 Graph 亦失败：${fallback}）`);
  }
}

function dedupeBatch(batch: SyncBatch): SyncBatch {
  const putNotes = new Map<string, NoteRecord>();
  for (const note of batch.putNotes) putNotes.set(note.path, note);
  const putIndex = new Map<string, DriveIndexEntry>();
  for (const entry of batch.putIndex) putIndex.set(entry.itemId, entry);

  const deleteNotes = [...new Set(batch.deleteNotes)].filter((p) => !putNotes.has(p));
  const deleteIndexIds = [...new Set(batch.deleteIndexIds)].filter((id) => !putIndex.has(id));
  const deleteAssets = [...new Set(batch.deleteAssets)];

  return {
    putNotes: [...putNotes.values()],
    deleteNotes,
    putIndex: [...putIndex.values()],
    deleteIndexIds,
    deleteAssets,
  };
}

/**
 * 同步 OneDrive 中的 ClipVault 到本地缓存（只读）：
 *  - 首次：全量增量枚举 + 下载所有 .md
 *  - 之后：用 deltaLink 只拉变更
 *  - assets/ 图片仅在查看对应笔记时按需下载并缓存
 */
export async function syncVault(
  token: string,
  settings: Settings,
  onProgress?: (p: SyncProgress) => void
): Promise<SyncOutcome> {
  const folder = cleanVaultFolder(settings.vaultFolder);
  const root = await getVaultRoot(token, folder);
  const deltaKey = `delta:${folder}`;
  const savedDelta = await kvGet<string>(deltaKey);

  const existingNotes = new Map<string, NoteRecord>(
    (await dbGetAllNotes()).map((note) => [note.path, note])
  );
  const indexEntries = await dbGetAllIndex();
  const driveIndex = new Map<string, DriveIndexEntry>(
    indexEntries.map((entry) => [entry.itemId, entry])
  );
  const folderPaths = new Map<string, string>();
  folderPaths.set(root.id, '');
  for (const entry of indexEntries) {
    if (entry.kind === 'folder') folderPaths.set(entry.itemId, entry.path);
  }

  let fullScan = !savedDelta;
  let nextUrl: string | undefined =
    savedDelta ?? `${GRAPH_BASE}/me/drive/items/${encodeURIComponent(root.id)}/delta`;

  const batch: SyncBatch = {
    putNotes: [],
    deleteNotes: [],
    putIndex: [],
    deleteIndexIds: [],
    deleteAssets: [],
  };
  const pending: Array<{ item: DriveItem; relPath: string }> = [];
  const seenPaths = new Set<string>();
  const failures: string[] = [];
  let processed = 0;
  let downloaded = 0;
  let nextDeltaLink = '';

  const removeEntry = (entry: DriveIndexEntry) => {
    driveIndex.delete(entry.itemId);
    batch.deleteIndexIds.push(entry.itemId);
    if (entry.kind === 'note') {
      batch.deleteNotes.push(entry.path);
      existingNotes.delete(entry.path);
      folderPaths.delete(entry.itemId);
      return;
    }
    if (entry.kind === 'asset') {
      batch.deleteAssets.push(entry.path);
      return;
    }
    // 文件夹被删除：级联清理其下所有缓存条目
    const prefix = `${entry.path}/`;
    for (const [id, child] of [...driveIndex]) {
      if (child.path === entry.path || child.path.startsWith(prefix)) {
        driveIndex.delete(id);
        batch.deleteIndexIds.push(id);
        if (child.kind === 'note') {
          batch.deleteNotes.push(child.path);
          existingNotes.delete(child.path);
        } else if (child.kind === 'asset') {
          batch.deleteAssets.push(child.path);
        } else {
          folderPaths.delete(id);
        }
      }
    }
    folderPaths.delete(entry.itemId);
  };

  onProgress?.({ processed, downloaded, phase: 'listing' });

  while (nextUrl) {
    const res = await graphRequest(nextUrl, token);
    if ((res.status === 404 || res.status === 410) && savedDelta && !fullScan) {
      // delta 游标过期 → 退回全量扫描，并做一次对账
      fullScan = true;
      nextUrl = `${GRAPH_BASE}/me/drive/items/${encodeURIComponent(root.id)}/delta`;
      continue;
    }
    if (!res.ok) throw await graphErrorFromResponse(res, '同步 OneDrive 笔记库失败');
    const data = (await res.json()) as DeltaResponse;
    const items = data.value ?? [];

    // 先解析本轮出现的文件夹相对路径（多轮，兼容父子顺序）
    let remainingFolders = items.filter(
      (it) => !it.deleted && it.folder && it.id !== root.id
    );
    for (let pass = 0; pass < 6 && remainingFolders.length > 0; pass++) {
      const nextRound: DriveItem[] = [];
      let progressed = false;
      for (const f of remainingFolders) {
        const rel = resolveRelPath(f, folder, folderPaths);
        if (rel !== null) {
          folderPaths.set(f.id, rel);
          const entry: DriveIndexEntry = { itemId: f.id, path: rel, kind: 'folder' };
          driveIndex.set(f.id, entry);
          batch.putIndex.push(entry);
          progressed = true;
        } else {
          nextRound.push(f);
        }
      }
      remainingFolders = nextRound;
      if (!progressed) break;
    }

    for (const item of items) {
      if (item.id === root.id) continue;
      if (item.deleted) {
        const known = driveIndex.get(item.id);
        if (known) removeEntry(known);
        continue;
      }
      if (item.folder) continue;
      if (!item.file || !item.name) continue;

      const rel = resolveRelPath(item, folder, folderPaths);
      if (rel === null) continue;

      if (isMarkdownPath(rel)) {
        seenPaths.add(rel);
        pending.push({ item, relPath: rel });
        continue;
      }

      const normalized = rel.replace(/\\/g, '/');
      if (normalized.toLowerCase().startsWith('assets/')) {
        seenPaths.add(rel);
        const cached = await dbGetAsset(normalized);
        if (cached && (cached.eTag !== (item.eTag ?? '') || cached.itemId !== item.id)) {
          batch.deleteAssets.push(normalized);
        }
        const entry: DriveIndexEntry = { itemId: item.id, path: normalized, kind: 'asset' };
        driveIndex.set(item.id, entry);
        batch.putIndex.push(entry);
      }
    }

    processed += items.length;
    onProgress?.({ processed, downloaded, phase: 'listing' });

    if (data['@odata.nextLink']) {
      nextUrl = data['@odata.nextLink'];
    } else {
      nextUrl = undefined;
    }
    if (data['@odata.deltaLink']) {
      nextDeltaLink = data['@odata.deltaLink'];
    }
  }

  // 下载变更的笔记（有限并发）
  const jobQueue = [...pending];
  const worker = async () => {
    for (;;) {
      const job = jobQueue.shift();
      if (!job) return;
      const { item, relPath } = job;
      const eTag = item.eTag ?? '';
      const size = item.size ?? 0;

      const indexEntry: DriveIndexEntry = { itemId: item.id, path: relPath, kind: 'note' };
      driveIndex.set(item.id, indexEntry);
      batch.putIndex.push(indexEntry);

      const existing = existingNotes.get(relPath);
      const unchanged =
        existing &&
        existing.eTag === eTag &&
        existing.itemId === item.id &&
        existing.size === size;

      if (!unchanged) {
        try {
          const raw = await downloadText(token, item);
          const record = parseNoteFile(relPath, raw, {
            itemId: item.id,
            eTag,
            size,
            serverModifiedAt: item.lastModifiedDateTime ?? '',
          });
          existingNotes.set(relPath, record);
          batch.putNotes.push(record);
          downloaded++;
        } catch (err) {
          if (err instanceof NeedLoginError) throw err;
          failures.push(relPath);
          console.warn(`[sync] 下载失败：${relPath}`, err);
        }
      }
      processed++;
      onProgress?.({ processed, downloaded, phase: 'downloading' });
    }
  };

  onProgress?.({ processed, downloaded, phase: 'downloading' });
  await Promise.all(
    Array.from({ length: Math.min(MAX_DOWNLOAD_CONCURRENCY, Math.max(1, jobQueue.length)) }, () =>
      worker()
    )
  );

  // 全量扫描对账：清理已不在 OneDrive 中的旧缓存
  if (fullScan) {
    const stale = new Set<string>();
    for (const entry of driveIndex.values()) {
      if (entry.kind === 'note' && !seenPaths.has(entry.path)) stale.add(entry.path);
      else if (entry.kind === 'asset' && !seenPaths.has(entry.path)) batch.deleteAssets.push(entry.path);
    }
    for (const path of stale) {
      const note = existingNotes.get(path);
      if (note) {
        const entry = driveIndex.get(note.itemId);
        if (entry) removeEntry(entry);
      }
      batch.deleteNotes.push(path);
      existingNotes.delete(path);
    }
  }

  onProgress?.({ processed, downloaded, phase: 'saving' });

  const finalBatch = dedupeBatch(batch);
  if (
    finalBatch.putNotes.length ||
    finalBatch.deleteNotes.length ||
    finalBatch.putIndex.length ||
    finalBatch.deleteIndexIds.length ||
    finalBatch.deleteAssets.length
  ) {
    await dbApplySyncBatch(finalBatch);
  }

  // 有下载失败时不推进游标，下次同步会重放这段 delta 以便重试
  if (nextDeltaLink && failures.length === 0) {
    await kvSet(deltaKey, nextDeltaLink);
  }

  return {
    notes: await dbGetAllNotes(),
    changed: finalBatch.putNotes.length,
    removed: finalBatch.deleteNotes.length,
    deltaLink: nextDeltaLink,
    failures,
  };
}

export type AssetDisplayResult = {
  blobUrl?: string;
  /** 当浏览器无法 fetch 成 Blob（如跨域限制）时，退回直接把预授权下载地址交给 <img> */
  remoteUrl?: string;
};

/** 按需加载笔记图片：先查本地 Blob 缓存，否则从 OneDrive 下载并缓存 */
export async function loadAssetForDisplay(
  token: string | null,
  settings: Settings,
  assetPath: string
): Promise<AssetDisplayResult | null> {
  const cached = await dbGetAsset(assetPath);
  if (cached?.blob) {
    return { blobUrl: URL.createObjectURL(cached.blob) };
  }
  if (!token) return null;

  const folder = cleanVaultFolder(settings.vaultFolder);
  const itemPath = `${folder}/${assetPath.replace(/^\/+/, '')}`;
  const res = await graphRequest(
    `${GRAPH_BASE}/me/drive/root:/${encodeDrivePath(itemPath)}`,
    token
  );
  if (res.status === 404) return null;
  if (!res.ok) throw await graphErrorFromResponse(res, `读取图片信息失败：${assetPath}`);
  const meta = (await res.json()) as DriveItem;

  const dl = await fetchDownloadUrl(token, meta);
  try {
    const blobRes = await fetch(dl, { cache: 'no-store' });
    if (!blobRes.ok) throw new Error(`HTTP ${blobRes.status}`);
    const blob = await blobRes.blob();
    await dbPutAsset({
      path: assetPath,
      blob,
      eTag: meta.eTag ?? '',
      itemId: meta.id,
      fetchedAt: Date.now(),
    });
    return { blobUrl: URL.createObjectURL(blob) };
  } catch {
    return { remoteUrl: dl };
  }
}
