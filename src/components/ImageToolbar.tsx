import React, { useLayoutEffect, useRef, useState } from 'react';
import { Check, Copy, Scissors, Trash2 } from 'lucide-react';

interface ImageToolbarProps {
  rect: DOMRect;
  copied: boolean;
  onCopy: () => void;
  onCut: () => void;
  onDelete: () => void;
}

/**
 * Floating action bar shown above a selected image inside the editor.
 * Positioned against the image's viewport rect and clamped to the window.
 */
export const ImageToolbar: React.FC<ImageToolbarProps> = ({
  rect,
  copied,
  onCopy,
  onCut,
  onDelete,
}) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>(() => ({
    top: rect.top - 44,
    left: rect.left,
  }));

  useLayoutEffect(() => {
    const el = ref.current;
    const width = el?.offsetWidth || 176;
    const height = el?.offsetHeight || 34;
    let left = rect.left + rect.width - width;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    let top = rect.top - height - 10;
    if (top < 8) top = rect.bottom + 10;
    setPos({ top, left });
  }, [rect]);

  return (
    <div
      ref={ref}
      className="link-hover-toolbar image-toolbar"
      style={{ top: pos.top, left: pos.left }}
      onMouseDown={(e) => e.preventDefault()}
      role="toolbar"
      aria-label="图片操作"
    >
      <button
        type="button"
        className={`link-tool-btn ${copied ? 'is-copied' : ''}`}
        onClick={onCopy}
        title="复制图片 (Ctrl+C)"
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
        <span>{copied ? '已复制' : '复制'}</span>
      </button>
      <button
        type="button"
        className="link-tool-btn"
        onClick={onCut}
        title="剪切图片 (Ctrl+X)"
      >
        <Scissors size={12} />
        <span>剪切</span>
      </button>
      <span className="link-tool-divider" />
      <button
        type="button"
        className="link-tool-btn is-danger"
        onClick={onDelete}
        title="删除图片 (Delete)"
      >
        <Trash2 size={12} />
        <span>删除</span>
      </button>
    </div>
  );
};
