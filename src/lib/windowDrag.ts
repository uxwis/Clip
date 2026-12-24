import type { MouseEvent as ReactMouseEvent } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';

/**
 * 菜单栏/标题栏空白区域拖拽窗口：
 * 除功能点击区域（按钮、输入框、下拉弹层等）外，点击任意位置都可拖动窗口，双击则最大化/还原。
 */
const NO_DRAG_SELECTOR = [
  'button',
  'input',
  'textarea',
  'select',
  'a',
  'label',
  '[contenteditable="true"]',
  '[role="button"]',
  '[data-no-drag]',
  '.search-box',
  '.gallery-search-box',
  '.filter-anchor',
  '.filter-popover',
  '.more-menu-anchor',
  '.popover-backdrop',
  '.modal-backdrop',
  '.modal-card',
  '.win-controls',
].join(', ');

export function handleWindowDragMouseDown(e: ReactMouseEvent<HTMLElement>) {
  if (e.button !== 0) return;
  const target = e.target;
  if (!(target instanceof Element)) return;
  if (target.closest(NO_DRAG_SELECTOR)) return;
  if (e.detail > 2) return;

  e.preventDefault();
  try {
    const win = getCurrentWindow();
    if (e.detail === 2) {
      void win.toggleMaximize().catch(() => {});
    } else {
      void win.startDragging().catch(() => {});
    }
  } catch {
    // 非 Tauri 运行环境（纯浏览器预览）下忽略
  }
}
