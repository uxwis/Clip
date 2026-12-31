import { useState } from 'react';
import {
  AUTHORITY_OPTIONS,
  cleanVaultFolder,
  defaultRedirectUri,
  type Settings,
} from '../lib/config';
import type { SyncUiState } from './NoteListView';
import { IconCheck, IconClose, IconCopy } from './Icons';

interface Props {
  settings: Settings;
  accountEmail?: string;
  accountName?: string;
  demoMode: boolean;
  sync: SyncUiState;
  onClose: () => void;
  onSaveSettings: (
    next: Settings,
    meta: { vaultChanged: boolean; authChanged: boolean }
  ) => void;
  onLogin: () => void;
  onLogout: () => void;
  onSyncNow: () => void;
  onClearAssets: () => void;
  onClearAll: () => void;
  onEnterDemo: () => void;
  onExitDemo: () => void;
  onToast: (msg: string) => void;
}

export function SettingsSheet({
  settings,
  accountEmail,
  accountName,
  demoMode,
  sync,
  onClose,
  onSaveSettings,
  onLogin,
  onLogout,
  onSyncNow,
  onClearAssets,
  onClearAll,
  onEnterDemo,
  onExitDemo,
  onToast,
}: Props) {
  const [clientId, setClientId] = useState(settings.clientId);
  const [authority, setAuthority] = useState(settings.authority);
  const [vaultFolder, setVaultFolder] = useState(settings.vaultFolder);
  const [redirectUri] = useState(settings.redirectUri || defaultRedirectUri());
  const [copied, setCopied] = useState(false);

  const dirty =
    clientId.trim() !== settings.clientId ||
    authority !== settings.authority ||
    cleanVaultFolder(vaultFolder) !== settings.vaultFolder ||
    redirectUri.trim() !== settings.redirectUri;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(redirectUri);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      onToast('复制失败，请长按输入框手动复制');
    }
  };

  const handleSave = () => {
    const next: Settings = {
      clientId: clientId.trim(),
      authority,
      redirectUri: redirectUri.trim() || defaultRedirectUri(),
      vaultFolder: cleanVaultFolder(vaultFolder),
    };
    const vaultChanged = next.vaultFolder !== settings.vaultFolder;
    const authChanged =
      next.clientId !== settings.clientId ||
      next.authority !== settings.authority ||
      next.redirectUri !== settings.redirectUri;
    if (!next.clientId && !demoMode) {
      onToast('请填写 Client ID');
      return;
    }
    onSaveSettings(next, { vaultChanged, authChanged });
  };

  const syncing = sync.status === 'syncing';

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="settings-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <span className="sheet-title">设置</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭设置">
            <IconClose size={22} />
          </button>
        </div>

        <div className="settings-scroll">
          <section className="settings-section">
            <div className="settings-section-title">Microsoft 账户</div>
            <div className="settings-card">
              {demoMode ? (
                <div className="settings-line">
                  <div>
                    <div className="settings-value">当前为示例笔记模式</div>
                    <div className="settings-hint">未连接 OneDrive，不会请求你的账户数据。</div>
                  </div>
                  <button type="button" className="secondary-btn compact" onClick={onExitDemo}>
                    退出示例
                  </button>
                </div>
              ) : accountEmail || accountName ? (
                <div className="settings-line">
                  <div className="settings-account">
                    <div className="settings-value">{accountName || accountEmail}</div>
                    {accountEmail && accountName && (
                      <div className="settings-hint">{accountEmail}</div>
                    )}
                  </div>
                  <button type="button" className="secondary-btn compact" onClick={onLogout}>
                    退出登录
                  </button>
                </div>
              ) : (
                <div className="settings-line">
                  <div>
                    <div className="settings-value">尚未登录</div>
                    <div className="settings-hint">登录后才能从 OneDrive 同步笔记。</div>
                  </div>
                  <button type="button" className="primary-btn compact" onClick={onLogin}>
                    登录
                  </button>
                </div>
              )}
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section-title">OneDrive 同步</div>
            <div className="settings-card">
              <div className="settings-line">
                <div>
                  <div className="settings-value">只读同步</div>
                  <div className="settings-hint">
                    通过 Microsoft Graph 增量同步，打开笔记时按需下载图片。
                  </div>
                </div>
                <button
                  type="button"
                  className="secondary-btn compact"
                  onClick={onSyncNow}
                  disabled={syncing || demoMode}
                >
                  {syncing ? '同步中…' : '立即同步'}
                </button>
              </div>
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section-title">连接设置</div>
            <div className="settings-card settings-form">
              <label className="field">
                <span className="field-label">重定向 URI（与 Azure 门户登记完全一致）</span>
                <div className="copy-row">
                  <input className="field-input mono" readOnly value={redirectUri} />
                  <button
                    type="button"
                    className="icon-box-btn"
                    onClick={handleCopy}
                    aria-label="复制重定向 URI"
                  >
                    {copied ? <IconCheck size={18} /> : <IconCopy size={18} />}
                  </button>
                </div>
              </label>

              <label className="field">
                <span className="field-label">应用程序（客户端）ID</span>
                <input
                  className="field-input mono"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  placeholder="Azure 应用注册的 Client ID"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </label>

              <label className="field">
                <span className="field-label">租户 / 授权机构</span>
                <select
                  className="field-input"
                  value={authority}
                  onChange={(e) => setAuthority(e.target.value)}
                >
                  {AUTHORITY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">OneDrive 笔记库文件夹</span>
                <input
                  className="field-input"
                  value={vaultFolder}
                  onChange={(e) => setVaultFolder(e.target.value)}
                  placeholder="ClipVault"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />
                <span className="field-hint">
                  位于 OneDrive「我的文件」根目录下；修改后会清空旧缓存并重新同步。
                </span>
              </label>

              <button type="button" className="primary-btn" onClick={handleSave} disabled={!dirty}>
                {dirty ? '保存设置' : '设置已保存'}
              </button>
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section-title">本地存储</div>
            <div className="settings-card">
              <div className="settings-line">
                <div>
                  <div className="settings-value">清除图片缓存</div>
                  <div className="settings-hint">下次查看笔记时按需重新下载图片。</div>
                </div>
                <button type="button" className="secondary-btn compact" onClick={onClearAssets}>
                  清除
                </button>
              </div>
              <div className="settings-divider" />
              <div className="settings-line">
                <div>
                  <div className="settings-value">清空本地数据</div>
                  <div className="settings-hint">删除本机缓存的笔记、图片与同步游标。</div>
                </div>
                <button type="button" className="danger-btn compact" onClick={onClearAll}>
                  清空
                </button>
              </div>
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section-title">关于</div>
            <div className="settings-card">
              <div className="settings-about">
                <p>
                  <strong>Clip 笔记</strong> 是 Clip 桌面端笔记的 iOS 查看器。把笔记库放到
                  OneDrive 的 Clip 文件夹后，在 iPhone 上用 Safari 打开本页面并「添加到主屏幕」即可像
                  App 一样使用。
                </p>
                <p>本应用为纯静态页面，登录与文件读取都在你的设备与 Microsoft 之间完成。</p>
                {!demoMode && (
                  <button type="button" className="text-btn" onClick={onEnterDemo}>
                    查看内置示例笔记
                  </button>
                )}
              </div>
            </div>
          </section>

          <div className="settings-bottom-space" />
        </div>
      </div>
    </div>
  );
}
