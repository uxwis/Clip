import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  CheckSquare,
  ChevronRightSquare,
  Code2,
  Columns2,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Info,
  List,
  ListOrdered,
  Minus,
  Quote,
  Table2,
} from 'lucide-react';

export interface SlashItem {
  id: string;
  label: string;
  hint: string;
  keywords: string;
  icon: React.ReactNode;
}

export const SLASH_ITEMS: SlashItem[] = [
  {
    id: 'h1',
    label: '一级标题',
    hint: '# 大标题',
    keywords: 'h1 heading title biaoti 1',
    icon: <Heading1 size={16} />,
  },
  {
    id: 'h2',
    label: '二级标题',
    hint: '## 章节标题',
    keywords: 'h2 heading subtitle biaoti 2',
    icon: <Heading2 size={16} />,
  },
  {
    id: 'h3',
    label: '三级标题',
    hint: '### 小标题',
    keywords: 'h3 heading biaoti 3',
    icon: <Heading3 size={16} />,
  },
  {
    id: 'callout',
    label: '提示框 Callout',
    hint: 'Craft 风格高亮提示卡片',
    keywords: 'callout tip info warning note tishi',
    icon: <Info size={16} />,
  },
  {
    id: 'toggle',
    label: '折叠块 Toggle',
    hint: '可展开收起的内容区块',
    keywords: 'toggle details collapse zhedie',
    icon: <ChevronRightSquare size={16} />,
  },
  {
    id: 'subpage',
    label: '子页面卡片',
    hint: '[[笔记]] 卡片式双向链接',
    keywords: 'subpage card page link wikilink ziyemian',
    icon: <FileText size={16} />,
  },
  {
    id: 'columns',
    label: '分栏',
    hint: '双栏并排，可填入任意内容',
    keywords: 'columns column split fenge fenlan lianglan 分栏 双栏',
    icon: <Columns2 size={16} />,
  },
  {
    id: 'task',
    label: '待办清单',
    hint: '- [ ] 可勾选任务项',
    keywords: 'todo task check daiban',
    icon: <CheckSquare size={16} />,
  },
  {
    id: 'bullet',
    label: '无序列表',
    hint: '- 项目符号列表',
    keywords: 'ul bullet list liebiao',
    icon: <List size={16} />,
  },
  {
    id: 'ordered',
    label: '有序列表',
    hint: '1. 编号列表',
    keywords: 'ol ordered number list',
    icon: <ListOrdered size={16} />,
  },
  {
    id: 'quote',
    label: '引用块',
    hint: '> 引用一段话',
    keywords: 'quote blockquote yinyong',
    icon: <Quote size={16} />,
  },
  {
    id: 'code',
    label: '代码块',
    hint: '``` 代码高亮区块',
    keywords: 'code block daima',
    icon: <Code2 size={16} />,
  },
  {
    id: 'table',
    label: '表格',
    hint: '插入表格，可选行列数',
    keywords: 'table grid biaoge hang lie 表格 行列',
    icon: <Table2 size={16} />,
  },
  {
    id: 'divider',
    label: '分割线',
    hint: '--- 视觉分隔线',
    keywords: 'hr divider line fengexian',
    icon: <Minus size={16} />,
  },
];

interface SlashMenuProps {
  query: string;
  position: { top: number; left: number; anchorTop: number };
  selectedIndex: number;
  onSelect: (id: string) => void;
  onInsertTable: (rows: number, cols: number) => void;
}

const TABLE_GRID_COLS = 6;
const TABLE_GRID_ROWS = 6;

export const SlashMenu: React.FC<SlashMenuProps> = ({
  query,
  position,
  selectedIndex,
  onSelect,
  onInsertTable,
}) => {
  const q = query.trim().toLowerCase();
  const filtered = SLASH_ITEMS.filter(
    (item) =>
      !q ||
      item.label.toLowerCase().includes(q) ||
      item.keywords.includes(q) ||
      item.hint.toLowerCase().includes(q)
  );

  const menuRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState({ top: position.top, left: position.left });
  const [tablePicker, setTablePicker] = useState(false);
  const [gridHover, setGridHover] = useState({ rows: 3, cols: 3 });

  useEffect(() => {
    setTablePicker(false);
    setGridHover({ rows: 3, cols: 3 });
  }, [query, position.top, position.left]);

  // 根据实际菜单尺寸夹取到窗口可视区域内，避免被应用窗口底部/右侧截断
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const gap = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.max(gap, Math.min(position.left, vw - w - gap));
    let top = position.top;
    if (top + h > vh - gap) {
      const above = position.anchorTop - gap - h;
      top = above >= gap ? above : Math.max(gap, vh - gap - h);
    }
    setCoords({ top, left });
  }, [position.top, position.left, position.anchorTop, filtered.length]);

  if (filtered.length === 0) return null;
  const activeIdx = Math.min(selectedIndex, filtered.length - 1);

  if (tablePicker) {
    return (
      <div
        ref={menuRef}
        className="slash-menu slash-table-picker"
        style={{ top: coords.top, left: coords.left }}
        onMouseDown={(e) => e.preventDefault()}
      >
        <div className="slash-menu-header">插入表格</div>
        <div
          className="slash-table-grid"
          onMouseLeave={() => setGridHover({ rows: 3, cols: 3 })}
        >
          {Array.from({ length: TABLE_GRID_ROWS }).map((_, r) =>
            Array.from({ length: TABLE_GRID_COLS }).map((__, c) => {
              const rows = r + 1;
              const cols = c + 1;
              const active = rows <= gridHover.rows && cols <= gridHover.cols;
              return (
                <button
                  key={`${rows}-${cols}`}
                  type="button"
                  className={`slash-table-cell ${active ? 'is-active' : ''}`}
                  title={`${rows} 行 × ${cols} 列`}
                  onMouseEnter={() => setGridHover({ rows, cols })}
                  onClick={() => onInsertTable(rows, cols)}
                />
              );
            })
          )}
        </div>
        <div className="slash-table-label">
          {gridHover.rows} 行 × {gridHover.cols} 列
        </div>
      </div>
    );
  }

  return (
    <div
      ref={menuRef}
      className="slash-menu"
      style={{ top: coords.top, left: coords.left }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="slash-menu-header">插入块元素</div>
      {filtered.map((item, idx) => (
        <button
          key={item.id}
          type="button"
          className={`slash-menu-item ${idx === activeIdx ? 'is-active' : ''}`}
          onClick={() => {
            if (item.id === 'table') {
              setTablePicker(true);
              setGridHover({ rows: 3, cols: 3 });
              return;
            }
            onSelect(item.id);
          }}
        >
          <span className="slash-menu-icon">{item.icon}</span>
          <span className="slash-menu-text">
            <span className="slash-menu-label">{item.label}</span>
            <span className="slash-menu-hint">{item.hint}</span>
          </span>
        </button>
      ))}
    </div>
  );
};
