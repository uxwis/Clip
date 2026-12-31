import { useState } from 'react';
import {
  AUTHORITY_OPTIONS,
  cleanVaultFolder,
  defaultRedirectUri,
  type Settings,
} from '../lib/config';
import { IconCheck, IconCloud, IconCopy } from './Icons';

interface OnboardingProps {
  settings: Settings;
  bootError?: string | null;
  onSave: (settings: Settings) => void;
  onDemo: () => void;
  onLogin: () => void;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallthrough
  }
  return false;
}

export function SplashScreen() {
  return (
    <div className="onboarding">
      <img className="splash-logo-img" src="./logo.svg" alt="" />
      <h1 className="onboarding-title">Clip</h1>
      <p className="onboarding-sub">正在准备笔记…</p>
      <div className="splash-bar">
        <span />
      </div>
    </div>
  );
}

export function LoginScreen({ settings, onLogin, onDemo, onOpenSettings }: {
  settings: Settings;
  onLogin: () => void;
  onDemo: () => void;
  onOpenSettings: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const handleLogin = async () => {
    setBusy(true);
    try {
      await onLogin();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="onboarding">
      <img className="splash-logo-img" src="./logo.svg" alt="" />
      <h1 className="onboarding-title">Clip</h1>
      <p className="onboarding-sub">
        在 iPhone 上查看 OneDrive 中 <strong>{settings.vaultFolder}</strong> 文件夹里的 Clip 笔记
      </p>

      <div className="onboarding-card">
        <div className="onboarding-row">
          <IconCloud size={18} />
          <div>
            <div className="onboarding-row-title">OneDrive 同步</div>
            <div className="onboarding-row-desc">
              笔记与图片直接从你的 OneDrive 下载到本机缓存，不会上传到任何第三方服务器。
            </div>
          </div>
        </div>
        <div className="onboarding-row">
          <IconCheck size={18} />
          <div>
            <div className="onboarding-row-title">仅需读取权限</div>
            <div className="onboarding-row-desc">登录后只申请 Files.Read（读取文件）权限。</div>
          </div>
        </div>
      </div>

      <button type="button" className="primary-btn" onClick={handleLogin} disabled={busy}>
        {busy ? '正在跳转…' : '使用 Microsoft 账户登录'}
      </button>
      <div className="onboarding-links">
        <button type="button" className="text-btn" onClick={onDemo}>
          先看看示例笔记
        </button>
        <span className="dot-sep">·</span>
        <button type="button" className="text-btn" onClick={onOpenSettings}>
          设置
        </button>
      </div>
    </div>
  );
}

export function SetupScreen({ settings, bootError, onSave, onDemo }: OnboardingProps) {
  const [clientId, setClientId] = useState(settings.clientId);
  const [authority, setAuthority] = useState(settings.authority);
  const [vaultFolder, setVaultFolder] = useState(settings.vaultFolder);
  const [redirectUri] = useState(settings.redirectUri || defaultRedirectUri());
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyText(redirectUri);
    setCopied(ok);
    if (ok) setTimeout(() => setCopied(false), 1600);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      clientId: clientId.trim(),
      authority,
      redirectUri: redirectUri.trim() || defaultRedirectUri(),
      vaultFolder: cleanVaultFolder(vaultFolder),
    });
  };

  return (
    <div className="onboarding onboarding-top">
      <img className="splash-logo-img" src="./logo.svg" alt="" />
      <h1 className="onboarding-title">首次设置</h1>
      <p className="onboarding-sub">
        在 Azure 门户免费注册一个应用，填入 Client ID 即可连接个人 OneDrive。
      </p>

      {bootError && <div className="notice notice-error">{bootError}</div>}

      <form className="form-card" onSubmit={handleSubmit}>
        <label className="field">
          <span className="field-label">重定向 URI（Azure 门户 → 应用注册 → 身份验证 → 单页应用程序）</span>
          <div className="copy-row">
            <input className="field-input mono" readOnly value={redirectUri} />
            <button type="button" className="icon-box-btn" onClick={handleCopy} aria-label="复制重定向 URI">
              {copied ? <IconCheck size={18} /> : <IconCopy size={18} />}
            </button>
          </div>
          <span className="field-hint">必须与下方填写的地址完全一致（含末尾斜杠）。</span>
        </label>

        <label className="field">
          <span className="field-label">应用程序（客户端）ID</span>
          <input
            className="field-input mono"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            placeholder="例如 0a1b2c3d-4e5f-6789-abcd-ef0123456789"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
          />
          <span className="field-hint">
            Azure 门户 → 应用注册 → 应用（客户端）ID。受支持的账户类型请选择「仅个人 Microsoft 账户」。
          </span>
        </label>

        <label className="field">
          <span className="field-label">租户 / 授权机构</span>
          <select className="field-input" value={authority} onChange={(e) => setAuthority(e.target.value)}>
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
          <span className="field-hint">位于 OneDrive「我的文件」根目录下的文件夹名，与桌面端笔记库保持一致。</span>
        </label>

        <button type="submit" className="primary-btn" disabled={!clientId.trim()}>
          保存并开始登录
        </button>
      </form>

      <div className="onboarding-links">
        <button type="button" className="text-btn" onClick={onDemo}>
          先看看示例笔记
        </button>
      </div>

      <div className="onboarding-help">
        <div className="onboarding-help-title">设置步骤</div>
        <ol>
          <li>登录 portal.azure.com → Microsoft Entra ID → 应用注册 → 新注册。</li>
          <li>受支持的账户类型选「仅个人 Microsoft 账户」；重定向 URI 平台选「单页应用程序 (SPA)」，粘贴上面的重定向 URI。</li>
          <li>在「API 权限」中添加 Microsoft Graph 的委派权限 <code>Files.Read</code>（openid、profile、offline_access 默认已包含）。</li>
          <li>把「应用（客户端）ID」填到这里并保存；电脑端 Clip 的笔记库放到 OneDrive 的 ClipVault 文件夹。</li>
        </ol>
      </div>
    </div>
  );
}
