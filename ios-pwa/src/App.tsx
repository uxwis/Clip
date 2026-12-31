import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AccountInfo } from '@azure/msal-browser';
import {
  NeedLoginError,
  getAccessToken,
  initAuth,
  loginWithRedirect,
  logout,
} from './lib/auth';
import {
  isSettingsConfigured,
  loadSettings,
  saveSettings,
  type Settings,
} from './lib/config';
import { clearAssetCache, clearLocalData, dbGetAllNotes } from './lib/db';
import { syncVault, type SyncProgress } from './lib/graph';
import {
  filterNotes,
  listFolders,
  listTags,
  resolveWikilink,
  sortNotes,
  type NoteRecord,
} from './lib/notes';
import { DEMO_NOTES } from './demo';
import { LoginScreen, SetupScreen, SplashScreen } from './components/Onboarding';
import { NoteListView, type SyncUiState } from './components/NoteListView';
import { ReaderView } from './components/ReaderView';
import { SettingsSheet } from './components/SettingsSheet';

export default function App() {
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [authPhase, setAuthPhase] = useState<'boot' | 'done'>('boot');
  const [authError, setAuthError] = useState<string | null>(null);

  const [notes, setNotes] = useState<NoteRecord[]>([]);
  const [demoMode, setDemoMode] = useState(false);
  const [sync, setSync] = useState<SyncUiState>({ status: 'idle' });

  const [history, setHistory] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [folderFilter, setFolderFilter] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const toastTimer = useRef<number | null>(null);
  const syncInFlight = useRef(false);
  const lastSyncAtRef = useRef<number>(0);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    },
    []
  );

  // ---- 登录初始化（Client ID / 授权机构变化时重建 MSAL） ----
  useEffect(() => {
    let cancelled = false;
    setAuthPhase('boot');
    setAuthError(null);

    if (!isSettingsConfigured(settings)) {
      setAccount(null);
      setAuthPhase('done');
      dbGetAllNotes()
        .then((cached) => {
          if (!cancelled && cached.length) setNotes(cached);
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }

    (async () => {
      try {
        const acc = await initAuth(settings);
        if (cancelled) return;
        setAccount(acc);
        try {
          const cached = await dbGetAllNotes();
          if (!cancelled && cached.length) setNotes(cached);
        } catch (err) {
          console.warn('[app] 读取本地缓存失败', err);
        }
      } catch (err) {
        if (!cancelled) setAuthError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setAuthPhase('done');
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.clientId, settings.authority, settings.redirectUri]);

  // ---- 同步 ----
  const runSync = useCallback(async () => {
    if (demoMode || !isSettingsConfigured(settings)) return;
    if (syncInFlight.current) return;
    syncInFlight.current = true;
    setSync({
      status: 'syncing',
      progress: { processed: 0, downloaded: 0, phase: 'listing' },
    });
    try {
      const token = await getAccessToken();
      const outcome = await syncVault(token, settings, (progress: SyncProgress) => {
        setSync((prev) => ({ ...prev, status: 'syncing', progress }));
      });
      setNotes(outcome.notes);
      const now = Date.now();
      lastSyncAtRef.current = now;
      setSync({
        status: outcome.failures.length ? 'error' : 'ok',
        lastSyncAt: now,
        message: outcome.failures.length
          ? `${outcome.failures.length} 篇笔记下载失败，下次同步会自动重试`
          : undefined,
      });
      if (outcome.failures.length) {
        showToast(`${outcome.failures.length} 篇笔记下载失败，下次同步会重试`);
      }
    } catch (err) {
      if (err instanceof NeedLoginError) {
        setAccount(null);
        setSync({ status: 'idle', lastSyncAt: lastSyncAtRef.current });
        showToast(err.message);
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        setSync({ status: 'error', message: msg, lastSyncAt: lastSyncAtRef.current });
      }
    } finally {
      syncInFlight.current = false;
    }
  }, [demoMode, settings, showToast]);

  // 已登录且就绪 → 自动同步（含首次登录返回、切换库文件夹）
  useEffect(() => {
    if (demoMode || authPhase !== 'done' || !account) return;
    if (!isSettingsConfigured(settings)) return;
    void runSync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoMode, authPhase, account?.homeAccountId, settings.vaultFolder]);

  // 回到前台/恢复网络时自动增量同步（30 秒内不重复）
  useEffect(() => {
    const maybeSync = () => {
      if (document.visibilityState !== 'visible') return;
      if (demoMode || !account || authPhase !== 'done') return;
      if (syncInFlight.current) return;
      if (Date.now() - lastSyncAtRef.current < 30_000) return;
      void runSync();
    };
    document.addEventListener('visibilitychange', maybeSync);
    window.addEventListener('online', maybeSync);
    return () => {
      document.removeEventListener('visibilitychange', maybeSync);
      window.removeEventListener('online', maybeSync);
    };
  }, [demoMode, account, authPhase, runSync]);

  // ---- 派生数据 ----
  const sortedNotes = useMemo(() => sortNotes(notes), [notes]);
  const filtered = useMemo(
    () =>
      filterNotes(sortedNotes, {
        query,
        folder: folderFilter,
        tag: tagFilter,
      }),
    [sortedNotes, query, folderFilter, tagFilter]
  );
  const folders = useMemo(() => listFolders(sortedNotes), [sortedNotes]);
  const tags = useMemo(() => listTags(sortedNotes), [sortedNotes]);
  const activePath = history.length > 0 ? history[history.length - 1] : null;
  const activeNote = useMemo(
    () => (activePath ? sortedNotes.find((n) => n.path === activePath) ?? null : null),
    [activePath, sortedNotes]
  );

  // ---- 交互 ----
  const handleLogin = useCallback(async () => {
    try {
      await loginWithRedirect();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`登录失败：${msg}`);
    }
  }, [showToast]);

  const handleLogout = useCallback(async () => {
    try {
      await logout();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`退出失败：${msg}`);
    }
  }, [showToast]);

  const handleRefresh = useCallback(() => {
    if (demoMode) return;
    if (!account) {
      void handleLogin();
      return;
    }
    void runSync();
  }, [demoMode, account, handleLogin, runSync]);

  const handleSaveSettings = useCallback(
    async (
      next: Settings,
      meta: { vaultChanged: boolean; authChanged: boolean }
    ) => {
      try {
        if (meta.vaultChanged && !demoMode) {
          await clearLocalData();
          setNotes([]);
          setHistory([]);
          setSync({ status: 'idle' });
          lastSyncAtRef.current = 0;
        }
      } catch (err) {
        console.warn('[app] 清理旧库缓存失败', err);
      }

      if (demoMode) {
        setDemoMode(false);
        setNotes([]);
        setHistory([]);
        setQuery('');
        setFolderFilter(null);
        setTagFilter(null);
      }

      saveSettings(next);
      if (meta.authChanged) {
        setAccount(null);
        setSync({ status: 'idle' });
      }
      setSettings(next);
      setSettingsOpen(false);
      showToast('设置已保存');
    },
    [demoMode, showToast]
  );

  const handleEnterDemo = useCallback(() => {
    setDemoMode(true);
    setSettingsOpen(false);
    setNotes(DEMO_NOTES);
    setHistory([]);
    setQuery('');
    setFolderFilter(null);
    setTagFilter(null);
    setSync({ status: 'idle' });
    showToast('已进入示例笔记模式');
  }, [showToast]);

  const handleExitDemo = useCallback(() => {
    setDemoMode(false);
    setNotes([]);
    setHistory([]);
    setQuery('');
    setFolderFilter(null);
    setTagFilter(null);
    setSync({ status: 'idle' });
    dbGetAllNotes()
      .then((cached) => {
        if (cached.length) setNotes(cached);
      })
      .catch(() => undefined);
  }, []);

  const getTokenOptional = useCallback(async (): Promise<string | null> => {
    if (demoMode || !isSettingsConfigured(settings) || !account) return null;
    try {
      return await getAccessToken();
    } catch {
      return null;
    }
  }, [demoMode, settings, account]);

  const handleOpenNote = useCallback((path: string) => {
    setHistory((prev) => (prev[prev.length - 1] === path ? prev : [...prev, path]));
  }, []);

  const handleBack = useCallback(() => {
    setHistory((prev) => prev.slice(0, -1));
  }, []);

  const handleOpenWikilink = useCallback(
    (target: string) => {
      const found = resolveWikilink(sortedNotes, target);
      if (found) {
        setHistory((prev) => (prev[prev.length - 1] === found.path ? prev : [...prev, found.path]));
      } else {
        showToast(`未找到笔记：${target}`);
      }
    },
    [sortedNotes, showToast]
  );

  const handleSyncNowFromSettings = useCallback(() => {
    if (!account) {
      showToast('请先登录 Microsoft 账户');
      return;
    }
    void runSync();
  }, [account, runSync, showToast]);

  const handleClearAssets = useCallback(async () => {
    try {
      await clearAssetCache();
      showToast('图片缓存已清除');
    } catch (err) {
      showToast(`清除失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }, [showToast]);

  const handleClearAll = useCallback(async () => {
    if (!window.confirm('确定清空本机缓存的全部笔记、图片与同步游标吗？OneDrive 中的原始笔记不会受影响。')) {
      return;
    }
    try {
      await clearLocalData();
      setNotes([]);
      setHistory([]);
      setSync({ status: 'idle' });
      lastSyncAtRef.current = 0;
      showToast('本地缓存已清空');
    } catch (err) {
      showToast(`清空失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }, [showToast]);

  // ---- 渲染 ----
  let screen: React.ReactNode;

  if (demoMode) {
    screen = activeNote ? (
      <ReaderView
        note={activeNote}
        allNotes={sortedNotes}
        settings={settings}
        getToken={getTokenOptional}
        canGoBackToNote={history.length > 1}
        onBack={handleBack}
        onOpenNote={handleOpenNote}
        onOpenWikilink={handleOpenWikilink}
        onToast={showToast}
      />
    ) : (
      <NoteListView
        filtered={filtered}
        totalCount={sortedNotes.length}
        query={query}
        setQuery={setQuery}
        folderFilter={folderFilter}
        setFolderFilter={setFolderFilter}
        tagFilter={tagFilter}
        setTagFilter={setTagFilter}
        folders={folders}
        tags={tags}
        demoMode
        sync={sync}
        onOpenNote={handleOpenNote}
        onRefresh={handleRefresh}
        onOpenSettings={() => setSettingsOpen(true)}
        onExitDemo={handleExitDemo}
      />
    );
  } else if (!isSettingsConfigured(settings)) {
    screen = (
      <SetupScreen
        settings={settings}
        bootError={authError}
        onSave={(next) => void handleSaveSettings(next, { vaultChanged: false, authChanged: true })}
        onDemo={handleEnterDemo}
        onLogin={() => undefined}
      />
    );
  } else if (authPhase === 'boot') {
    screen = <SplashScreen />;
  } else if (!account) {
    screen = (
      <LoginScreen
        settings={settings}
        onLogin={handleLogin}
        onDemo={handleEnterDemo}
        onOpenSettings={() => setSettingsOpen(true)}
      />
    );
  } else {
    screen = activeNote ? (
      <ReaderView
        note={activeNote}
        allNotes={sortedNotes}
        settings={settings}
        getToken={getTokenOptional}
        canGoBackToNote={history.length > 1}
        onBack={handleBack}
        onOpenNote={handleOpenNote}
        onOpenWikilink={handleOpenWikilink}
        onToast={showToast}
      />
    ) : (
      <NoteListView
        filtered={filtered}
        totalCount={sortedNotes.length}
        query={query}
        setQuery={setQuery}
        folderFilter={folderFilter}
        setFolderFilter={setFolderFilter}
        tagFilter={tagFilter}
        setTagFilter={setTagFilter}
        folders={folders}
        tags={tags}
        demoMode={false}
        sync={sync}
        onOpenNote={handleOpenNote}
        onRefresh={handleRefresh}
        onOpenSettings={() => setSettingsOpen(true)}
        onExitDemo={handleExitDemo}
      />
    );
  }

  return (
    <div className="app-root">
      {screen}

      {settingsOpen && (
        <SettingsSheet
          settings={settings}
          accountEmail={account?.username}
          accountName={account?.name}
          demoMode={demoMode}
          sync={sync}
          onClose={() => setSettingsOpen(false)}
          onSaveSettings={(next, meta) => void handleSaveSettings(next, meta)}
          onLogin={() => {
            setSettingsOpen(false);
            void handleLogin();
          }}
          onLogout={() => {
            setSettingsOpen(false);
            void handleLogout();
          }}
          onSyncNow={handleSyncNowFromSettings}
          onClearAssets={() => void handleClearAssets()}
          onClearAll={() => void handleClearAll()}
          onEnterDemo={handleEnterDemo}
          onExitDemo={handleExitDemo}
          onToast={showToast}
        />
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
