export interface Settings {
  /** Azure 应用注册的客户端 ID（仅个人 Microsoft 账户应用） */
  clientId: string;
  /** 授权机构；个人账户使用 consumers */
  authority: string;
  /** 重定向 URI，必须与 Azure 门户中登记的完全一致 */
  redirectUri: string;
  /** OneDrive 中 Clip 笔记库的文件夹名（位于「我的文件」根目录下） */
  vaultFolder: string;
}

export const DEFAULT_AUTHORITY = 'https://login.microsoftonline.com/consumers';
export const DEFAULT_VAULT_FOLDER = 'ClipVault';

export const AUTHORITY_OPTIONS = [
  { label: '仅个人 Microsoft 账户（推荐）', value: 'https://login.microsoftonline.com/consumers' },
  { label: '个人账户 + 工作/学校账户', value: 'https://login.microsoftonline.com/common' },
];

const STORAGE_KEY = 'clip.reader.settings.v1';

export function defaultRedirectUri(): string {
  if (typeof window === 'undefined') return '';
  const { origin, pathname } = window.location;
  return origin + pathname.replace(/index\.html$/i, '');
}

export function cleanVaultFolder(input: string): string {
  const normalized = input.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  return normalized || DEFAULT_VAULT_FOLDER;
}

function envValue(key: string): string {
  const env = import.meta.env as Record<string, string | undefined>;
  return (env[key] ?? '').trim();
}

export function loadSettings(): Settings {
  let stored: Partial<Settings> = {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) stored = JSON.parse(raw) as Partial<Settings>;
  } catch {
    stored = {};
  }
  return {
    clientId: (stored.clientId ?? envValue('VITE_MSAL_CLIENT_ID')).trim(),
    authority:
      (stored.authority ?? envValue('VITE_MSAL_AUTHORITY')).trim() || DEFAULT_AUTHORITY,
    redirectUri:
      (stored.redirectUri ?? envValue('VITE_MSAL_REDIRECT_URI')).trim() || defaultRedirectUri(),
    vaultFolder: cleanVaultFolder(
      stored.vaultFolder ?? envValue('VITE_VAULT_FOLDER') ?? DEFAULT_VAULT_FOLDER
    ),
  };
}

export function saveSettings(settings: Settings): void {
  const clean: Settings = {
    clientId: settings.clientId.trim(),
    authority: settings.authority.trim() || DEFAULT_AUTHORITY,
    redirectUri: settings.redirectUri.trim() || defaultRedirectUri(),
    vaultFolder: cleanVaultFolder(settings.vaultFolder),
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
}

export function isSettingsConfigured(settings: Settings): boolean {
  return Boolean(settings.clientId);
}
