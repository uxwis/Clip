import React from 'react';
import { Check, Copy, CreditCard, Link2 } from 'lucide-react';
import { LinkStyle } from '../lib/links';

export interface LinkHoverState {
  url: string;
  style: LinkStyle;
  top: number;
  left: number;
}

export function computeLinkToolbarPosition(rect: DOMRect): { top: number; left: number } {
  const width = 210;
  const height = 34;
  let left = rect.left + rect.width / 2 - width / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
  let top = rect.top - height - 8;
  if (top < 8) top = rect.bottom + 8;
  return { top, left };
}

interface LinkHoverToolbarProps {
  state: LinkHoverState;
  copied: boolean;
  onSetStyle: (style: LinkStyle) => void;
  onCopy: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

export const LinkHoverToolbar: React.FC<LinkHoverToolbarProps> = ({
  state,
  copied,
  onSetStyle,
  onCopy,
  onMouseEnter,
  onMouseLeave,
}) => {
  return (
    <div
      className="link-hover-toolbar"
      style={{ top: state.top, left: state.left }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onMouseDown={(e) => e.preventDefault()}
      role="toolbar"
      aria-label="链接操作"
    >
      <button
        type="button"
        className={`link-tool-btn ${state.style === 'link' ? 'is-active' : ''}`}
        onClick={() => onSetStyle('link')}
        title="以链接形式显示"
      >
        <Link2 size={12} />
        <span>链接</span>
      </button>
      <button
        type="button"
        className={`link-tool-btn ${state.style === 'card' ? 'is-active' : ''}`}
        onClick={() => onSetStyle('card')}
        title="以卡片形式显示"
      >
        <CreditCard size={12} />
        <span>卡片</span>
      </button>
      <span className="link-tool-divider" />
      <button
        type="button"
        className={`link-tool-btn ${copied ? 'is-copied' : ''}`}
        onClick={onCopy}
        title="复制链接地址"
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
        <span>{copied ? '已复制' : '复制'}</span>
      </button>
    </div>
  );
};
