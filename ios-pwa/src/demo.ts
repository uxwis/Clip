import { parseNoteFile, type NoteRecord } from './lib/notes';

interface DemoSeed {
  path: string;
  updated: string;
  raw: string;
}

const SEEDS: DemoSeed[] = [
  {
    path: '欢迎使用 Clip 阅读.md',
    updated: '2026-12-24T06:30:00Z',
    raw: `---
id: 11111111-1111-4111-8111-111111111111
pinned: true
created: 1794000000
updated: 1794200000
---
# 欢迎使用 Clip 阅读

这是 Clip 笔记在 iPhone 上的**只读视图**。登录 Microsoft 账户后，它会通过 OneDrive 同步你在桌面端 Clip 里写的笔记。 #使用说明

> [!tip] 使用步骤
> 1. 在电脑上把 Clip 的笔记库放到 OneDrive 同步目录
> 2. 在右上角「设置」里填入 Azure 应用注册的 Client ID
> 3. 登录后等待首次同步完成

## 支持的 Clip 排版

- **加粗**、*斜体*、~~删除线~~ 与 \`行内代码\`
- [x] 支持双链跳转与反向链接
- [ ] 暂不支持在手机上编辑（只读）

| 功能 | 状态 |
| --- | --- |
| 列表 / 搜索 / 筛选 | 支持 |
| 双链 / 反链 | 支持 |
| 离线缓存 | 支持 |
| 编辑 | 只读 |

<details>
<summary>点击展开：折叠内容示例</summary>

折叠块里的内容同样支持 Markdown，比如 \`代码\` 和 [[工作/周报模板|周报模板]]。

</details>

## 双链与卡片

行内可以引用其他笔记：[[读书笔记：思考，快与慢]]。独占一行的双链会显示为卡片：

[[工作/周报模板|周报模板]]

> [!info] 提示
> 标签 #使用说明 也可以在列表页用来筛选。

---

更多示例见 [[工作/周报模板]]。
`,
  },
  {
    path: '读书笔记/思考，快与慢.md',
    updated: '2026-12-23T12:10:00Z',
    raw: `---
id: 22222222-2222-4222-8222-222222222222
created: 1794000000
updated: 1794180000
---
# 读书笔记：思考，快与慢

> 我们以为自己很理性，其实大多数判断来自系统 1 的直觉。 #读书/心理学 #读书

## 两个系统

| 系统 | 特点 | 例子 |
| --- | --- | --- |
| 系统 1 | 快、自动、直觉 | 看到 2+2 立刻想到 4 |
| 系统 2 | 慢、费力、逻辑 | 计算 17 × 24 |

> [!warning] 注意
> 系统 1 很容易受锚定效应影响，做重要决策时要刻意放慢。

[link-card] https://learn.microsoft.com/graph/api/resources/driveitem | Microsoft Graph driveItem

相关笔记：[[工作/周报模板]] #待整理
`,
  },
  {
    path: '工作/周报模板.md',
    updated: '2026-12-22T09:05:00Z',
    raw: `---
id: 33333333-3333-4333-8333-333333333333
pinned: false
created: 1794000000
updated: 1794105000
---
# 周报模板

## 本周完成

- [x] 完成 OneDrive 只读同步
- [ ] 整理接口文档

## 分栏示例

<div data-type="columns">
<!-- column -->
### 左栏
- 事项 A
- 事项 B
<!-- /column -->
<!-- column -->
### 右栏
- 事项 C

> [!important] 重点
> 这段内容在右栏里。
<!-- /column -->
</div>

> [!note] 备注
> 在 Clip 的桌面端创建同名文件夹即可归类到「工作」。 #工作/周报

返回 [[欢迎使用 Clip 阅读]]。
`,
  },
];

export const DEMO_NOTES: NoteRecord[] = SEEDS.map((seed, idx) =>
  parseNoteFile(seed.path, seed.raw, {
    itemId: `demo-${idx + 1}`,
    eTag: `demo-etag-${idx + 1}`,
    size: seed.raw.length,
    serverModifiedAt: seed.updated,
  })
);
