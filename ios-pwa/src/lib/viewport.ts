/**
 * iOS 主屏幕（standalone）顶部微调。
 *
 * iOS 26/27 主屏幕 Web App 会在页面顶部叠一条几像素的磨砂状态栏边缘：
 * 顶栏文字贴着顶部时上半截会被虚化，但只需要额外下移约 10px 即可避开。
 * 仅在 standalone 模式下输出 --app-top-inset: 10px，浏览器标签页模式不生效。
 */

const STANDALONE_TOP_INSET = 10;

function isStandalone(): boolean {
  const nav = window.navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  try {
    return window.matchMedia('(display-mode: standalone)').matches;
  } catch {
    return false;
  }
}

export function applyViewportInsets(): void {
  const root = document.documentElement;
  if (isStandalone()) {
    root.style.setProperty('--app-top-inset', `${STANDALONE_TOP_INSET}px`);
  } else {
    root.style.removeProperty('--app-top-inset');
  }
}

export function initViewportInsets(): void {
  applyViewportInsets();
  window.addEventListener('resize', applyViewportInsets);
  window.addEventListener('orientationchange', () => window.setTimeout(applyViewportInsets, 120));
}

/** 切换状态栏底色：iOS 主屏幕模式会用 theme-color 给状态栏区域着色 */
export function setThemeColor(kind: 'paper' | 'list'): void {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  const name = kind === 'paper' ? '--bg-paper' : '--bg-list';
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (value) meta.setAttribute('content', value);
}
