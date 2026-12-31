import {
  InteractionRequiredAuthError,
  LogLevel,
  PublicClientApplication,
  type AccountInfo,
  type AuthenticationResult,
} from '@azure/msal-browser';
import type { Settings } from './config';

/** 只读权限：读取 OneDrive 文件；offline_access 由 MSAL 自动附带用于续期 */
export const GRAPH_SCOPES = ['Files.Read'];

export class NeedLoginError extends Error {
  constructor(message = '需要登录 Microsoft 账户') {
    super(message);
    this.name = 'NeedLoginError';
  }
}

let pca: PublicClientApplication | null = null;
let activeSettings: Settings | null = null;
let initializedKey: string | null = null;
let redirectResult: AuthenticationResult | null = null;
let initPromise: Promise<AccountInfo | null> | null = null;

function settingsKey(s: Settings): string {
  return `${s.clientId}|${s.authority}|${s.redirectUri}`;
}

async function ensurePca(settings: Settings): Promise<PublicClientApplication> {
  const key = settingsKey(settings);
  if (!pca || initializedKey !== key) {
    pca = new PublicClientApplication({
      auth: {
        clientId: settings.clientId,
        authority: settings.authority,
        redirectUri: settings.redirectUri,
        postLogoutRedirectUri: settings.redirectUri,
        navigateToLoginRequestUrl: true,
      },
      cache: {
        cacheLocation: 'localStorage',
      },
      system: {
        loggerOptions: {
          loggerCallback: () => undefined,
          piiLoggingEnabled: false,
          logLevel: LogLevel.Error,
        },
      },
    });
    initializedKey = key;
    redirectResult = null;
    initPromise = null;
  }
  activeSettings = settings;

  if (!initPromise) {
    initPromise = (async () => {
      try {
        // MSAL v4 必须先 initialize 才能调用 getActiveAccount / handleRedirectPromise 等 API
        await pca!.initialize();
        redirectResult = await pca!.handleRedirectPromise();
        if (redirectResult?.account) {
          pca!.setActiveAccount(redirectResult.account);
        }
      } catch (err) {
        console.warn('[auth] handleRedirectPromise failed:', err);
        redirectResult = null;
      }
      const account = pca!.getActiveAccount() ?? pca!.getAllAccounts()[0] ?? null;
      if (account) pca!.setActiveAccount(account);
      return account;
    })();
  }
  return pca;
}

/** 初始化 MSAL 并处理登录回调，返回当前已登录账户 */
export async function initAuth(settings: Settings): Promise<AccountInfo | null> {
  await ensurePca(settings);
  return initPromise;
}

export function getAccount(): AccountInfo | null {
  if (!pca) return null;
  return pca.getActiveAccount() ?? pca.getAllAccounts()[0] ?? null;
}

export function getRedirectResult(): AuthenticationResult | null {
  return redirectResult;
}

/** 跳转到 Microsoft 登录页（授权码 + PKCE，由 MSAL 处理），成功后浏览器回到本应用 */
export async function loginWithRedirect(): Promise<void> {
  if (!pca) throw new Error('MSAL 尚未初始化');
  await pca.loginRedirect({ scopes: GRAPH_SCOPES });
}

/** 静默获取访问令牌；若需要交互则抛出 NeedLoginError，由界面提示重新登录 */
export async function getAccessToken(): Promise<string> {
  if (!pca) throw new NeedLoginError();
  const account = getAccount();
  if (!account) throw new NeedLoginError();
  try {
    const result = await pca.acquireTokenSilent({
      scopes: GRAPH_SCOPES,
      account,
    });
    return result.accessToken;
  } catch (err) {
    if (err instanceof InteractionRequiredAuthError) {
      throw new NeedLoginError('登录已过期，请重新登录');
    }
    const message = err instanceof Error ? err.message : String(err);
    const code = (err as { errorCode?: string } | null)?.errorCode ?? '';
    if (
      /interaction_required|login_required|consent_required|no_tokens_found|monitor_window_timeout/i.test(
        `${code} ${message}`
      )
    ) {
      throw new NeedLoginError('登录已过期，请重新登录');
    }
    throw err;
  }
}

export async function logout(): Promise<void> {
  if (!pca) return;
  const account = getAccount() ?? undefined;
  await pca.logoutRedirect({
    account,
    postLogoutRedirectUri: activeSettings?.redirectUri,
  });
}

export function clearMsalCache(): void {
  if (!pca) return;
  try {
    pca.clearCache();
  } catch {
    // ignore
  }
}
