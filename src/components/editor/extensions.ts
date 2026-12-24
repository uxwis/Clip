import { Extension, mergeAttributes, Node as TiptapNode } from '@tiptap/react';
import Image from '@tiptap/extension-image';
import CodeBlock from '@tiptap/extension-code-block';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { getLinkHost, isWechatLinkUrl, openExternalUrl } from '../../lib/links';

export const VaultImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      'data-rel-src': {
        default: null,
        parseHTML: (element) => element.getAttribute('data-rel-src'),
        renderHTML: (attributes) => {
          if (!attributes['data-rel-src']) return {};
          return { 'data-rel-src': attributes['data-rel-src'] };
        },
      },
    };
  },
});

const CALLOUT_LABELS: Record<string, { icon: string; label: string }> = {
  info: { icon: 'ℹ️', label: '说明' },
  tip: { icon: '💡', label: '提示' },
  warning: { icon: '⚠️', label: '注意' },
  important: { icon: '📌', label: '重点' },
};

const CALLOUT_ORDER = ['info', 'tip', 'warning', 'important'];

export const CalloutNode = TiptapNode.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      calloutType: {
        default: 'tip',
        parseHTML: (element) => element.getAttribute('data-callout') || 'tip',
        renderHTML: (attributes) => ({
          'data-callout': attributes.calloutType || 'tip',
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-type': 'callout', class: 'craft-callout' }),
      0,
    ];
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      const kind = (node.attrs.calloutType as string) || 'tip';
      dom.className = `craft-callout craft-callout-${kind}`;
      dom.setAttribute('data-type', 'callout');
      dom.setAttribute('data-callout', kind);

      const badge = document.createElement('button');
      badge.type = 'button';
      badge.contentEditable = 'false';
      badge.className = 'craft-callout-badge';
      const meta = CALLOUT_LABELS[kind] || CALLOUT_LABELS.tip;
      badge.textContent = `${meta.icon} ${meta.label}`;
      badge.title = '点击切换提示框类型';
      badge.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (typeof getPos !== 'function') return;
        const pos = getPos();
        if (pos === undefined) return;
        const current = (node.attrs.calloutType as string) || 'tip';
        const next = CALLOUT_ORDER[(CALLOUT_ORDER.indexOf(current) + 1) % CALLOUT_ORDER.length];
        editor
          .chain()
          .focus()
          .command(({ tr }) => {
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, calloutType: next });
            return true;
          })
          .run();
      });

      const contentDOM = document.createElement('div');
      contentDOM.className = 'craft-callout-content';

      dom.appendChild(badge);
      dom.appendChild(contentDOM);

      return {
        dom,
        contentDOM,
        update(updatedNode) {
          if (updatedNode.type.name !== 'callout') return false;
          const nextKind = (updatedNode.attrs.calloutType as string) || 'tip';
          dom.className = `craft-callout craft-callout-${nextKind}`;
          dom.setAttribute('data-callout', nextKind);
          const m = CALLOUT_LABELS[nextKind] || CALLOUT_LABELS.tip;
          badge.textContent = `${m.icon} ${m.label}`;
          return true;
        },
      };
    };
  },
});

export const ToggleNode = TiptapNode.create({
  name: 'toggle',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      summary: {
        default: '折叠标题（点击编辑）',
        parseHTML: (element) => element.getAttribute('data-summary') || '折叠内容',
        renderHTML: (attributes) => ({
          'data-summary': attributes.summary || '折叠内容',
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="toggle"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-type': 'toggle', class: 'craft-toggle' }),
      0,
    ];
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      let open = true;
      const dom = document.createElement('div');
      dom.className = 'craft-toggle is-open';
      dom.setAttribute('data-type', 'toggle');
      dom.setAttribute('data-summary', node.attrs.summary || '折叠内容');

      const header = document.createElement('div');
      header.className = 'craft-toggle-header';
      header.contentEditable = 'false';

      const chevron = document.createElement('button');
      chevron.type = 'button';
      chevron.className = 'craft-toggle-btn';
      chevron.textContent = '▾';
      chevron.title = '折叠 / 展开';
      chevron.setAttribute('aria-label', '折叠或展开内容');
      chevron.setAttribute('aria-expanded', 'true');
      const applyOpen = (next: boolean) => {
        open = next;
        dom.classList.toggle('is-open', open);
        chevron.textContent = open ? '▾' : '▸';
        chevron.setAttribute('aria-expanded', String(open));
      };
      chevron.addEventListener('mousedown', (e) => {
        // 避免抢占 ProseMirror 的选区/焦点
        e.preventDefault();
        e.stopPropagation();
      });
      chevron.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        applyOpen(!open);
      });

      const titleInput = document.createElement('input');
      titleInput.type = 'text';
      titleInput.className = 'craft-toggle-title';
      titleInput.value = (node.attrs.summary as string) || '折叠内容';
      titleInput.placeholder = '输入折叠块标题...';
      titleInput.addEventListener('input', () => {
        if (typeof getPos !== 'function') return;
        const pos = getPos();
        if (pos === undefined) return;
        editor
          .chain()
          .command(({ tr }) => {
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, summary: titleInput.value });
            return true;
          })
          .run();
      });

      header.appendChild(chevron);
      header.appendChild(titleInput);

      const contentDOM = document.createElement('div');
      contentDOM.className = 'craft-toggle-body';

      dom.appendChild(header);
      dom.appendChild(contentDOM);

      return {
        dom,
        contentDOM,
        stopEvent(event) {
          const target = event.target as Node | null;
          if (!target) return false;
          return (
            target === titleInput ||
            titleInput.contains(target) ||
            target === chevron ||
            chevron.contains(target)
          );
        },
        ignoreMutation(mutation) {
          // 折叠状态（is-open 类、箭头字符）是节点视图的本地 UI 状态，
          // 不能让 ProseMirror 把它当成文档内容变更，否则会重建节点视图并把折叠状态重置为展开。
          if (mutation.type === 'selection') return false;
          const target = mutation.target as Node;
          if (target === dom) return true;
          if (dom.contains(target) && !contentDOM.contains(target)) return true;
          return false;
        },
        update(updatedNode) {
          if (updatedNode.type.name !== 'toggle') return false;
          const nextSummary = (updatedNode.attrs.summary as string) || '';
          dom.setAttribute('data-summary', nextSummary);
          if (document.activeElement !== titleInput && titleInput.value !== nextSummary) {
            titleInput.value = nextSummary;
          }
          return true;
        },
      };
    };
  },
});

export interface SubpageCardOptions {
  onOpenNote?: (targetTitle: string) => void;
}

export const SubpageCardNode = TiptapNode.create<SubpageCardOptions>({
  name: 'subpageCard',
  group: 'block',
  atom: true,

  addOptions() {
    return {
      onOpenNote: undefined,
    };
  },

  addAttributes() {
    return {
      target: {
        default: '未命名子页面',
        parseHTML: (element) => element.getAttribute('data-target') || '未命名子页面',
        renderHTML: (attributes) => ({ 'data-target': attributes.target }),
      },
      label: {
        default: '未命名子页面',
        parseHTML: (element) =>
          element.getAttribute('data-label') || element.getAttribute('data-target') || '未命名子页面',
        renderHTML: (attributes) => ({ 'data-label': attributes.label }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="subpage-card"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-type': 'subpage-card', class: 'craft-subpage-card' }),
    ];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div');
      dom.className = 'craft-subpage-card';
      dom.contentEditable = 'false';
      const target = (node.attrs.target as string) || '子页面';
      const label = (node.attrs.label as string) || target;
      dom.setAttribute('data-type', 'subpage-card');
      dom.setAttribute('data-target', target);
      dom.setAttribute('data-label', label);

      dom.innerHTML = `
        <span class="subpage-icon">📄</span>
        <span class="subpage-text">
          <span class="subpage-title"></span>
          <span class="subpage-hint">子页面 · 点击打开或创建</span>
        </span>
        <span class="subpage-arrow">→</span>
      `;
      const titleEl = dom.querySelector('.subpage-title');
      if (titleEl) titleEl.textContent = label;

      dom.addEventListener('click', (e) => {
        e.preventDefault();
        this.options.onOpenNote?.(target);
      });

      return { dom };
    };
  },
});

/* ===== 双栏分栏节点：每栏可放入任意块级内容 ===== */
export const ColumnNode = TiptapNode.create({
  name: 'column',
  group: 'block',
  content: 'block+',
  isolating: true,

  parseHTML() {
    return [{ tag: 'div[data-type="column"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-type': 'column', class: 'craft-column' }),
      0,
    ];
  },
});

export const ColumnsNode = TiptapNode.create({
  name: 'columns',
  group: 'block',
  content: 'column{2}',
  isolating: true,

  parseHTML() {
    return [{ tag: 'div[data-type="columns"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-type': 'columns', class: 'craft-columns' }),
      0,
    ];
  },
});

/* ===== 代码块：鼠标移入时右上角显示复制按钮 ===== */
const CODE_COPY_ICON =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
const CODE_CHECK_ICON =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

function fallbackCopyText(text: string) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
  } catch {
    // ignore
  }
  document.body.removeChild(ta);
}

export const CodeBlockWithCopy = CodeBlock.extend({
  addNodeView() {
    const languagePrefix = this.options.languageClassPrefix || 'language-';
    return ({ node }) => {
      let currentNode: PMNode = node;

      const wrapper = document.createElement('div');
      wrapper.className = 'code-block-wrap';

      const pre = document.createElement('pre');
      const code = document.createElement('code');
      const applyLanguage = (n: PMNode) => {
        const lang = (n.attrs.language as string) || '';
        code.className = lang ? `${languagePrefix}${lang}` : '';
      };
      applyLanguage(node);
      pre.appendChild(code);

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'code-copy-btn';
      copyBtn.contentEditable = 'false';
      copyBtn.title = '复制代码';
      copyBtn.setAttribute('aria-label', '复制代码');
      copyBtn.innerHTML = CODE_COPY_ICON;

      let resetTimer: number | null = null;
      const markCopied = () => {
        copyBtn.classList.add('is-copied');
        copyBtn.innerHTML = CODE_CHECK_ICON;
        copyBtn.title = '已复制';
        if (resetTimer) window.clearTimeout(resetTimer);
        resetTimer = window.setTimeout(() => {
          copyBtn.classList.remove('is-copied');
          copyBtn.innerHTML = CODE_COPY_ICON;
          copyBtn.title = '复制代码';
        }, 1500);
      };

      copyBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      copyBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const text = currentNode.textContent || '';
        try {
          if (navigator.clipboard?.writeText) {
            navigator.clipboard
              .writeText(text)
              .then(markCopied)
              .catch(() => {
                fallbackCopyText(text);
                markCopied();
              });
          } else {
            fallbackCopyText(text);
            markCopied();
          }
        } catch {
          fallbackCopyText(text);
          markCopied();
        }
      });

      wrapper.appendChild(pre);
      wrapper.appendChild(copyBtn);

      return {
        dom: wrapper,
        contentDOM: code,
        stopEvent(event) {
          const target = event.target as Node | null;
          return !!target && (target === copyBtn || copyBtn.contains(target));
        },
        update(updatedNode) {
          if (updatedNode.type.name !== 'codeBlock') return false;
          currentNode = updatedNode;
          applyLanguage(updatedNode);
          return true;
        },
        destroy() {
          if (resetTimer) window.clearTimeout(resetTimer);
        },
      };
    };
  },
});

const LINK_CARD_ICON =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
const LINK_CARD_ARROW =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>';
/* 微信图标的双气泡标志，用于微信公众号链接卡片 */
const WECHAT_CARD_ICON =
  '<svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9.3 4.2C5.4 4.2 2.2 6.8 2.2 10c0 1.9 1 3.5 2.7 4.6l-.7 2.2 2.5-1.3c.8.3 1.7.4 2.6.4h.4a5.6 5.6 0 0 1-.2-1.5c0-3 2.8-5.4 6.3-5.4h.4c-.6-2.8-3.8-4.8-6.9-4.8Zm-2.6 3.3a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm5.2 0a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z"/><path d="M21.8 14.3c0-2.6-2.5-4.6-5.6-4.6s-5.6 2-5.6 4.6 2.5 4.6 5.6 4.6c.6 0 1.3-.1 1.9-.2l1.8 1-.5-1.6c1.5-.9 2.4-2.2 2.4-3.8Zm-7.7-1.4a.9.9 0 1 1 0-1.8.9.9 0 0 1 0 1.8Zm4 0a.9.9 0 1 1 0-1.8.9.9 0 0 1 0 1.8Z"/></svg>';

/* ===== 链接卡片节点：[link-card] url | title ===== */
export const LinkCardNode = TiptapNode.create({
  name: 'linkCard',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      url: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-url') || '',
        renderHTML: (attributes) => ({ 'data-url': attributes.url || '' }),
      },
      title: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-title') || '',
        renderHTML: (attributes) => ({ 'data-title': attributes.title || '' }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="link-card"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'link-card',
        class: 'craft-link-card',
      }),
    ];
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;
      const dom = document.createElement('div');
      dom.className = 'craft-link-card';
      dom.contentEditable = 'false';
      dom.setAttribute('data-type', 'link-card');

      const main = document.createElement('div');
      main.className = 'link-card-main';

      const icon = document.createElement('span');
      icon.className = 'link-card-icon';
      icon.innerHTML = LINK_CARD_ICON;

      const textWrap = document.createElement('span');
      textWrap.className = 'link-card-text';

      const titleInput = document.createElement('input');
      titleInput.type = 'text';
      titleInput.className = 'link-card-title link-card-title-input';
      titleInput.placeholder = '添加标题';
      titleInput.spellcheck = false;
      titleInput.setAttribute('aria-label', '链接卡片标题');

      const hostEl = document.createElement('span');
      hostEl.className = 'link-card-host';

      textWrap.appendChild(titleInput);
      textWrap.appendChild(hostEl);

      const arrow = document.createElement('span');
      arrow.className = 'link-card-arrow';
      arrow.innerHTML = LINK_CARD_ARROW;

      main.appendChild(icon);
      main.appendChild(textWrap);
      main.appendChild(arrow);
      dom.appendChild(main);

      const updateSubLine = (url: string, rawTitle: string) => {
        const title = rawTitle.trim();
        const host = getLinkHost(url);
        const showSub =
          !!host &&
          !!title &&
          title.toLowerCase() !== host.toLowerCase() &&
          title !== url;
        hostEl.textContent = showSub ? host : '';
        hostEl.style.display = showSub ? '' : 'none';
      };

      const applyNode = (n: PMNode) => {
        current = n;
        const url = (n.attrs.url as string) || '';
        const title = ((n.attrs.title as string) || '').trim();
        const host = getLinkHost(url);
        dom.setAttribute('data-type', 'link-card');
        dom.setAttribute('data-url', url);
        dom.setAttribute('data-title', title);
        dom.title = url ? `${url}\n点击空白处用浏览器打开，点击标题可编辑` : '';
        if (document.activeElement !== titleInput && titleInput.value !== title) {
          titleInput.value = title;
        }
        titleInput.placeholder = host || url || '添加标题';
        const wechat = isWechatLinkUrl(url);
        if (icon.dataset.kind !== (wechat ? 'wechat' : 'link')) {
          icon.dataset.kind = wechat ? 'wechat' : 'link';
          icon.innerHTML = wechat ? WECHAT_CARD_ICON : LINK_CARD_ICON;
          icon.classList.toggle('is-wechat', wechat);
        }
        updateSubLine(url, title);
      };
      applyNode(node);

      titleInput.addEventListener('mousedown', (e) => e.stopPropagation());
      titleInput.addEventListener('click', (e) => e.stopPropagation());
      titleInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          titleInput.blur();
        }
      });
      titleInput.addEventListener('input', () => {
        const nextTitle = titleInput.value;
        const url = (current.attrs.url as string) || '';
        updateSubLine(url, nextTitle);
        if (typeof getPos !== 'function') return;
        const pos = getPos();
        if (typeof pos !== 'number') return;
        editor
          .chain()
          .command(({ tr }) => {
            tr.setNodeMarkup(pos, undefined, { ...current.attrs, title: nextTitle });
            return true;
          })
          .run();
      });

      dom.addEventListener('click', (e) => {
        const target = e.target as HTMLElement | null;
        if (target && (target === titleInput || target.closest('.link-card-title-input'))) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const url = (current.attrs.url as string) || '';
        if (url) void openExternalUrl(url);
      });

      return {
        dom,
        stopEvent(event) {
          const target = event.target as Node | null;
          return !!target && (target === titleInput || titleInput.contains(target));
        },
        update(updatedNode) {
          if (updatedNode.type.name !== 'linkCard') return false;
          applyNode(updatedNode);
          return true;
        },
      };
    };
  },
});

/* ===== 普通链接的悬浮/点击行为：浏览器打开、通知父级显示悬浮工具栏 ===== */
export interface LinkHoverInfo {
  url: string;
  text: string;
  style: 'link' | 'card';
  occurrence: number;
  rect: DOMRect;
}

export const LinkHoverExtension = Extension.create<{
  onHoverLink?: (info: LinkHoverInfo) => void;
  onLeaveLink?: () => void;
  onOpenLink?: (url: string) => void;
}>({
  name: 'linkHover',

  addOptions() {
    return {
      onHoverLink: undefined,
      onLeaveLink: undefined,
      onOpenLink: undefined,
    };
  },

  addProseMirrorPlugins() {
    const { onHoverLink, onLeaveLink, onOpenLink } = this.options;
    const key = new PluginKey('linkHover');

    const findHolder = (target: HTMLElement, root: HTMLElement): HTMLElement | null => {
      const anchor = target.closest('a[href]') as HTMLElement | null;
      if (anchor && root.contains(anchor)) {
        const url = anchor.getAttribute('href') || '';
        if (url && !url.startsWith('#')) return anchor;
      }
      const card = target.closest('[data-type="link-card"]') as HTMLElement | null;
      if (card && root.contains(card)) {
        if (card.getAttribute('data-url')) return card;
      }
      return null;
    };

    const emitHover = (view: { dom: HTMLElement }, holder: HTMLElement) => {
      if (holder.tagName.toLowerCase() === 'a') {
        const url = holder.getAttribute('href') || '';
        const text = (holder.textContent || '').trim();
        const anchors = Array.from(view.dom.querySelectorAll('a[href]')).filter(
          (a) => a.getAttribute('href') === url && (a.textContent || '').trim() === text
        );
        const occurrence = Math.max(0, anchors.indexOf(holder));
        onHoverLink?.({
          url,
          text,
          style: 'link',
          occurrence,
          rect: holder.getBoundingClientRect(),
        });
        return;
      }
      const url = holder.getAttribute('data-url') || '';
      const title = holder.getAttribute('data-title') || '';
      const cards = Array.from(view.dom.querySelectorAll('[data-type="link-card"]')).filter(
        (el) =>
          (el.getAttribute('data-url') || '') === url &&
          (el.getAttribute('data-title') || '') === title
      );
      const occurrence = Math.max(0, cards.indexOf(holder));
      onHoverLink?.({
        url,
        text: title,
        style: 'card',
        occurrence,
        rect: holder.getBoundingClientRect(),
      });
    };

    return [
      new Plugin({
        key,
        props: {
          handleDOMEvents: {
            mouseover(view, event) {
              const target = event.target as HTMLElement | null;
              if (!target) return false;
              const holder = findHolder(target, view.dom);
              if (!holder) return false;
              const related = event.relatedTarget as HTMLElement | null;
              if (related && holder.contains(related)) return false;
              emitHover(view, holder);
              return false;
            },
            mouseout(view, event) {
              const target = event.target as HTMLElement | null;
              if (!target) return false;
              const holder = findHolder(target, view.dom);
              if (!holder) return false;
              const related = event.relatedTarget as HTMLElement | null;
              if (related && holder.contains(related)) return false;
              onLeaveLink?.();
              return false;
            },
            click(view, event) {
              const target = event.target as HTMLElement | null;
              if (!target) return false;
              const anchor = target.closest('a[href]') as HTMLElement | null;
              if (anchor && view.dom.contains(anchor)) {
                const url = anchor.getAttribute('href') || '';
                if (!url) return false;
                // Alt+点击保留编辑光标定位能力
                if (event.altKey) return false;
                event.preventDefault();
                event.stopPropagation();
                onOpenLink?.(url);
                return true;
              }
              return false;
            },
          },
        },
      }),
    ];
  },
});

const bearSyntaxPluginKey = new PluginKey('bearSyntaxHighlight');

export const BearSyntaxHighlight = Extension.create<{
  onOpenNote?: (targetTitle: string) => void;
}>({
  name: 'bearSyntaxHighlight',

  addOptions() {
    return {
      onOpenNote: undefined,
    };
  },

  addProseMirrorPlugins() {
    const { onOpenNote } = this.options;
    return [
      new Plugin({
        key: bearSyntaxPluginKey,
        props: {
          decorations(state) {
            const decorations: Decoration[] = [];
            const wikiRe = /(\[\[[^\[\]\r\n]+?\]\])/g;

            state.doc.descendants((node, pos) => {
              if (!node.isText || !node.text) return;
              const text = node.text;

              let match: RegExpExecArray | null;
              wikiRe.lastIndex = 0;
              while ((match = wikiRe.exec(text)) !== null) {
                const from = pos + match.index;
                const to = from + match[1].length;
                const inner = match[1].slice(2, -2).split('|')[0].trim();
                decorations.push(
                  Decoration.inline(from, to, {
                    class: 'craft-inline-wikilink',
                    'data-wikilink': inner,
                  })
                );
              }
            });

            return DecorationSet.create(state.doc, decorations);
          },
          handleClick(_view, _pos, event) {
            const target = event.target as HTMLElement | null;
            if (!target) return false;
            const wikiTarget = target.getAttribute('data-wikilink');
            if (wikiTarget) {
              event.preventDefault();
              onOpenNote?.(wikiTarget);
              return true;
            }
            return false;
          },
        },
      }),
    ];
  },
});
