export interface AppConfig {
  vault_path: string | null;
  theme: string | null;
  view_mode: string | null;
  default_folder?: string | null;
}

export type ViewMode = 'list' | 'gallery';

export interface NoteMeta {
  /** Stable UUID stored in frontmatter — survives rename / move / cloud copies. */
  id: string;
  /** Current vault-relative path, e.g. `工作/周报.md`. Only a locator. */
  rel_path: string;
  title: string;
  folder: string;
  snippet: string;
  tags: string[];
  wikilinks: string[];
  thumbnail: string | null;
  pinned: boolean;
  trashed: boolean;
  created_at: number;
  updated_at: number;
  word_count: number;
  is_conflict: boolean;
  conflict_of: string | null;
}

export interface NoteDetail {
  meta: NoteMeta;
  content: string;
  raw_markdown: string;
}

/** Present when a save was rejected because another device changed the file on disk. */
export interface SaveConflict {
  disk_body: string;
  disk_updated_at: number;
}

export type SaveNoteResult = NoteDetail & {
  save_conflict?: SaveConflict | null;
};

export interface TagCount {
  name: string;
  count: number;
}

export interface BacklinkItem {
  source_id: string;
  source_title: string;
  context: string;
}

export interface ConflictPair {
  conflict_id: string;
  original_id: string | null;
  conflict_title: string;
  conflict_content: string;
  original_content: string | null;
}

export interface VaultSnapshot {
  vault_path: string;
  notes: NoteMeta[];
  folders: string[];
  tags: TagCount[];
  conflicts: ConflictPair[];
}

export interface ExternalChangeEvent {
  kind: string;
  changed_ids: string[];
  snapshot: VaultSnapshot;
}

export interface SnapshotHistoryItem {
  id: number;
  note_id: string;
  saved_at: number;
  preview: string;
  content: string;
}

export interface ImportResult {
  imported: number;
  note_ids: string[];
  errors: string[];
}

/** 由系统文件关联 / 命令行传入的外部 Markdown 文档 */
export interface ExternalMarkdownDoc {
  path: string;
  title: string;
  content: string;
  dir: string;
}

export type FilterView =
  | { kind: 'all' }
  | { kind: 'pinned' }
  | { kind: 'trash' }
  | { kind: 'folder'; folder: string };
