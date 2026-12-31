<p align="center">
  <img src="public/logo.svg" width="88" height="88" alt="Clip logo" />
</p>

<h1 align="center">Clip</h1>

<p align="center">
  <strong>Local-first Markdown notes &amp; viewer for Windows</strong><br />
  本地优先的 Windows Markdown 笔记与阅读应用
</p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0078D6?style=flat-square&logo=windows11&logoColor=white" alt="Platform: Windows 10/11" />
  <img src="https://img.shields.io/badge/Tauri-2.x-24C8DB?style=flat-square&logo=tauri&logoColor=white" alt="Tauri 2" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Rust-stable-000000?style=flat-square&logo=rust&logoColor=white" alt="Rust" />
  <img src="https://img.shields.io/badge/SQLite-FTS5-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite FTS5" />
  <img src="https://img.shields.io/badge/license-MIT-2EA44F?style=flat-square" alt="License: MIT" />
</p>

<p align="center">
  <a href="#中文文档">简体中文</a> · <a href="#english-documentation">English</a>
</p>

## 界面预览 · Screenshots

<p align="center">
  <img src="docs/screenshot-list.png" alt="Clip 列表视图：侧栏 + 所见即所得 Markdown 编辑器（List view）" width="100%" />
  <br />
  <sub><strong>列表视图</strong> · List view — 侧栏、全文搜索与所见即所得编辑器</sub>
</p>

<p align="center">
  <img src="docs/screenshot-gallery.png" alt="Clip 图库视图：带封面的卡片网格（Gallery view）" width="100%" />
  <br />
  <sub><strong>图库视图</strong> · Gallery view — 带封面、摘要、标签与字数的卡片网格（<code>Ctrl + Shift + V</code> 切换）</sub>
</p>

---

## 中文文档

**Clip** 是一款安静、克制的本地优先 Markdown 笔记应用，也是一款极简的 Markdown 阅读器。每篇笔记都是磁盘上的一个纯 `.md` 文件，没有私有数据库、没有账号、没有云端锁定——你的笔记库就是一个普通文件夹，可以随手放进 OneDrive、坚果云、iCloud 或 Dropbox 同步。

它支持双向链接（`[[笔记]]`）与反向链接、标签、文件夹、SQLite 全文搜索、列表 / 图库双视图、所见即所得编辑与外部 Markdown 只读查看器，并可将笔记导出为 PDF、Word（`.docx`）、PNG 长图或 Markdown（连同图片附件）。如果你在寻找一款轻量、数据完全透明、类 Obsidian / Typora / Bear 体验的 Windows 桌面笔记软件，Clip 就是为此而生的。

### 功能特性

- **纯 Markdown 本地存储**：库内每篇笔记为独立的 `.md` 文件，图片保存在 `assets/`（按内容哈希命名，多端同时粘贴也不会互相覆盖），可与任何编辑器、网盘、手机阅读器协作。
- **双视图与双主题**：列表视图（侧栏 + 编辑器）与图库视图（卡片网格）一键切换；浅色 / 深色主题。
- **所见即所得编辑**：基于 Tiptap 3 的富文本 Markdown 编辑，支持表格、任务列表、代码块、图片粘贴、链接悬浮工具条与斜杠菜单；输入即自动保存并显示保存状态；内置大纲目录与反向链接面板。
- **双向链接与知识组织**：`[[双向链接]]`、反向链接面板、`#标签`、嵌套文件夹、置顶、回收站（可恢复 / 清空）。
- **Clip Markdown 扩展**：Callout 提示块（`info` / `tip` / `warning` / `important`）、`<details>` 折叠块、分栏布局、链接卡片、子页面卡片、任务列表与 YAML frontmatter（`id` / `pinned` / `created` / `updated`）。
- **全文搜索**：SQLite FTS5 索引，对中文等 CJK 内容提供子串回退检索；`Ctrl+K` 即可唤起。
- **版本快照**：保存时自动记录快照（最近 15 次），可随时回滚到历史版本。
- **网盘友好与冲突保护**：暂存文件 + 原子替换写入，避免云盘同步到写了一半的文件；文件监听自动热重载；正在编辑的笔记被外部改动时弹出对比合并 / 保存冲突提示，绝不静默覆盖。
- **导入**：支持 `.md`、`.markdown`、`.docx`（Word 转 Markdown）以及包含 Markdown 与图片的 `.zip` 压缩包（兼容 Obsidian `![[image.png]]` 图片嵌入）。
- **导出**：PDF、PNG 长图、Word `.docx`、Markdown 单文件，或连同图片附件的 Markdown 包。
- **桌面集成**：无边框自绘窗口、系统托盘（显示 / 退出）、单实例运行；注册为 `.md` / `.markdown` 文件关联后，可直接打开外部 Markdown 文件阅读并一键保存到笔记库。
- **iOS 只读伴侣**：[`ios-pwa/`](ios-pwa/README.md) 是一个纯静态 PWA，通过 Microsoft Graph 只读同步 OneDrive 里的 `ClipVault` 文件夹，在 iPhone 上离线翻阅笔记（含图片与双链）。

### 快速开始

#### 直接安装

从 [GitHub Releases](https://github.com/uxwis/Clip/releases) 下载最新的 Windows 安装包（`Clip_x.x.x_x64-setup.exe`），双击安装即可。安装包为简体中文 NSIS 安装器，默认按当前用户安装。

> 如果 Releases 页尚无构建产物，请按下面的步骤从源码构建，打包后的安装包位于 `src-tauri/target/release/bundle/nsis/`。

#### 从源码运行

环境要求：

- [Node.js](https://nodejs.org/) 20 或更高版本
- [Rust](https://www.rust-lang.org/tools/install) stable 工具链
- Windows 10 / 11 64 位：已安装 WebView2 Runtime（Windows 11 自带）与 Microsoft Visual C++ 生成工具（Rust 编译需要）

```bash
# 安装前端依赖
npm install

# 启动开发环境（Tauri 窗口 + Vite 热更新）
npm run tauri dev
```

#### 构建安装包

```bash
npm run tauri build
```

产物位于 `src-tauri/target/release/bundle/`（NSIS 安装器在 `bundle/nsis/` 下）。

#### 只读 iOS PWA

```bash
cd ios-pwa
npm install
npm run dev
```

需要准备 OneDrive 里的 `ClipVault` 文件夹并完成一次免费的 Azure 应用注册，详细步骤见 [`ios-pwa/README.md`](ios-pwa/README.md)。

### 数据与隐私

Clip 不联网、无账号体系、无遥测，所有数据都保存在你自己的电脑上：

| 内容 | 位置 | 说明 |
| --- | --- | --- |
| 笔记库 | `文档\ClipVault`（默认，可在设置中切换到任意文件夹，如网盘同步目录） | 每篇笔记一个 `.md` 文件，附带 `assets/` 图片目录 |
| 应用配置 | `%APPDATA%\Clip\config.json` | 库路径、主题、视图偏好 |
| 搜索索引 | `%APPDATA%\Clip\index.db` | SQLite 数据库，可随时由笔记文件重建 |
| 回收站 | `%APPDATA%\Clip\trash\` | 仅存本机，不写入笔记库，避免同步冲突 |
| 快照历史 | 索引数据库内 | 每篇笔记最近 15 次保存快照 |

**同步与迁移**：只要同步或复制 `ClipVault` 文件夹即可（OneDrive、坚果云、iCloud、Dropbox 均可）。建议首次启动后在「设置 → 切换库」中把库指向你的网盘同步目录。

### 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl + N` | 新建笔记 |
| `Ctrl + K` | 聚焦搜索 |
| `Ctrl + \` | 折叠 / 展开列表侧栏（列表视图） |
| `Ctrl + Shift + V` | 切换列表视图 / 图库视图 |
| `Ctrl + Shift + O` | 切换大纲目录 |

### Markdown 扩展语法

除了标准 Markdown（标题、列表、任务列表、表格、代码块、引用、图片、链接），Clip 还支持：

```markdown
> [!tip] 小提示
> 彩色 Callout 提示块，支持 info / tip / warning / important。

[[另一篇笔记]]          双向链接，自动生成反向链接
#标签                   标签（支持层级，如 #project/clip）
```

其中 `> [!类型]` 后可跟可选的标题文字，`note` 类型按 `info` 渲染。此外还支持 `<details>` 折叠块、`<div data-type="columns">` 分栏布局、链接卡片与子页面卡片；frontmatter 中的 `id`、`pinned`、`created`、`updated` 由应用自动维护。

### 技术栈

| 层 | 技术 |
| --- | --- |
| 桌面壳与后端 | Tauri 2（Rust），`tauri-plugin-dialog`、`tauri-plugin-single-instance` |
| 前端 | React 19 + TypeScript 5.8 + Vite 6 |
| 编辑器 | Tiptap 3（ProseMirror），`lucide-react` 图标 |
| 本地索引 | SQLite（`rusqlite`，bundled）+ FTS5 全文搜索 |
| 文件监听 | `notify`，原子写入 + 冲突检测 |
| Word 处理 | 自研 `.docx` 解析 / 导出（`quick-xml` + `zip` 读写） |
| 平台 | 面向 Windows 10 / 11 x64 打包（NSIS 简体中文安装器） |
| iOS 伴侣 | React 19 + Vite + MSAL.js + Microsoft Graph（PWA，IndexedDB 离线） |

### 项目结构

```text
Clip/
├─ src/                     前端（React + TypeScript）
│  ├─ components/           编辑器、图库、外部文件查看视图、侧栏、弹窗等
│  ├─ components/editor/    斜杠菜单与 Tiptap 扩展
│  ├─ lib/                  Markdown 渲染、链接解析、格式化、窗口拖拽
│  └─ styles/app.css
├─ src-tauri/               Tauri 2 / Rust 后端
│  ├─ src/vault.rs          笔记库读写、原子写入、快照、冲突处理
│  ├─ src/db.rs             SQLite 索引与 FTS5 搜索
│  ├─ src/parser.rs         Markdown / frontmatter / 标签 / 双链解析
│  ├─ src/import.rs         导入 .md / .docx / .zip
│  ├─ src/docx.rs           导出 Word .docx
│  ├─ src/watcher.rs        文件监听与热重载
│  ├─ src/viewer.rs         外部 Markdown 文件查看
│  └─ nsis/                 中文 NSIS 安装器模板
├─ ios-pwa/                 iPhone 只读 PWA（OneDrive + Microsoft Graph）
├─ public/                  图标等静态资源
└─ package.json
```

### 常见问题（FAQ）

**Clip 和 Obsidian、Typora、Bear 有什么区别？**
Clip 走的是轻量、克制的路线：纯 `.md` 文件 + 一个精心打磨的编辑器、图库与外部文件查看器，没有插件市场与复杂配置；同时内置双链、全文搜索、快照回滚与 PDF / Word / 长图导出，并专门为网盘同步场景做了冲突保护。

**数据会被上传到云端吗？**
不会。Clip 本身不发起任何笔记数据上传，没有账号与遥测；是否同步、同步到哪里，完全由你把笔记库放在哪个文件夹决定。

**支持 macOS 或 Linux 吗？**
Clip 基于 Tauri 2，理论上具备跨平台能力，但目前仅针对 Windows 10 / 11 进行开发、打包与测试（安装器、文件关联、托盘等均为 Windows 配置），其他平台尚未验证。

**在 iPhone 上怎么查看笔记？**
两种方式：把笔记库放进 OneDrive 后，用 iOS 上的网盘 App 或任意 Markdown 阅读器打开；或部署 [`ios-pwa/`](ios-pwa/README.md) 只读 PWA 到主屏幕，获得接近原生 App 的浏览体验（含图片、双链与离线缓存）。

**笔记格式会被锁定吗？**
不会。没有任何专有格式：笔记是普通 `.md` 文本，图片是普通图片文件，删除 Clip 后依然可以用任何文本编辑器打开。

**Clip 是开源软件吗？**
是的。Clip 以 [MIT 许可证](LICENSE) 开源，你可以自由使用、修改与分发，只需保留版权声明与许可声明。

### 许可证

本项目基于 [MIT 许可证](LICENSE) 开源，© 2026 uxwis。欢迎通过 Issue 反馈问题或提出建议。

---

## English Documentation

**Clip** is a quiet, local-first Markdown notes app and minimalist Markdown viewer for Windows. Every note is a plain `.md` file on disk — no proprietary database, no account, no cloud lock-in. Your vault is just a folder, so you can sync or back it up with OneDrive, Dropbox, iCloud Drive, Nutstore, or Git whenever you like.

Clip blends a Tiptap-based WYSIWYG Markdown editor with a gallery view, a lightweight read-only viewer for external Markdown files, `[[wikilinks]]` and backlinks, `#tags`, nested folders, SQLite FTS5 full-text search, automatic version snapshots, and sync-safe conflict handling. Export any note to PDF, Word (`.docx`), a long PNG image, or Markdown with its image assets. If you are looking for a lightweight, transparent Windows desktop note-taking app with an Obsidian / Typora / Bear-like feel, Clip is built for exactly that.

### Features

- **Plain Markdown, local-first**: one `.md` file per note, images stored in `assets/` with content-hash filenames (no overwrite conflicts across devices). Your vault works with any editor, cloud drive, or mobile Markdown reader.
- **Two views, two themes**: list view (sidebar + editor) and gallery view (card grid), plus light / dark themes.
- **WYSIWYG editing**: Tiptap 3 (ProseMirror) editor with tables, task lists, code blocks, pasted images, link hover toolbars, and a slash menu; debounced auto-save with save status; outline panel and backlinks panel.
- **Bidirectional linking & organization**: `[[wikilinks]]`, backlinks panel, `#tags`, nested folders, pinning, and a recoverable trash bin.
- **Clip Markdown extensions**: colored callouts (`info` / `tip` / `warning` / `important`), `<details>` collapsible blocks, multi-column layouts, link cards, subpage cards, task lists, and YAML frontmatter (`id` / `pinned` / `created` / `updated`).
- **Full-text search**: SQLite FTS5 index with a substring fallback for CJK text; press `Ctrl+K` to jump to search.
- **Automatic snapshots**: the last 15 saved versions of every note are kept for one-click rollback.
- **Cloud-drive friendly with conflict protection**: staged atomic writes so cloud clients never upload half-written files; filesystem watcher for silent hot-reload; diff / merge / save-conflict prompts when an open note changes externally — never a silent overwrite.
- **Import**: `.md`, `.markdown`, `.docx` (Word to Markdown), and `.zip` archives containing Markdown plus images (handles Obsidian-style `![[image.png]]` embeds).
- **Export**: PDF, long PNG image, Word `.docx`, Markdown single file, or a Markdown bundle with image assets.
- **Desktop integration**: frameless custom-chrome window, system tray, single-instance behavior, and `.md` / `.markdown` file association so Clip can open external Markdown files directly and save them into your vault.
- **Read-only iOS companion**: [`ios-pwa/`](ios-pwa/README.md) is a static PWA that syncs a `ClipVault` folder from OneDrive via Microsoft Graph, giving you offline reading with images and wikilinks on iPhone.

### Quick Start

#### Install

Download the latest Windows installer (`Clip_x.x.x_x64-setup.exe`) from [GitHub Releases](https://github.com/uxwis/Clip/releases) and run it. The NSIS installer ships with a Simplified Chinese UI and installs per-user by default.

> If no build artifact is published yet, build from source (see below). The installer will be generated under `src-tauri/target/release/bundle/nsis/`.

#### Run from source

Prerequisites:

- [Node.js](https://nodejs.org/) 20 or newer
- [Rust](https://www.rust-lang.org/tools/install) stable toolchain
- Windows 10 / 11 64-bit with WebView2 Runtime (preinstalled on Windows 11) and Microsoft Visual C++ Build Tools

```bash
npm install
npm run tauri dev   # launch the desktop app with Vite hot reload
```

#### Build the installer

```bash
npm run tauri build
```

Outputs are written to `src-tauri/target/release/bundle/` (the NSIS installer is under `bundle/nsis/`).

#### iOS read-only PWA

```bash
cd ios-pwa
npm install
npm run dev
```

Requires your `ClipVault` folder in OneDrive and a free Azure app registration; see [`ios-pwa/README.md`](ios-pwa/README.md) for the full walkthrough.

### Data & Privacy

Clip makes no network calls for your notes. There is no account system and no telemetry — everything stays on your machine:

| Data | Location | Notes |
| --- | --- | --- |
| Vault | `Documents\ClipVault` (default; switch to any folder in Settings, e.g. your cloud sync folder) | One `.md` per note plus an `assets/` image folder |
| App config | `%APPDATA%\Clip\config.json` | Vault path, theme, view preference |
| Search index | `%APPDATA%\Clip\index.db` | SQLite database, rebuildable from your note files |
| Trash | `%APPDATA%\Clip\trash\` | Local-only, kept outside the vault to avoid sync conflicts |
| Snapshots | Inside the index database | Last 15 saved versions per note |

**Syncing and moving**: just sync or copy the `ClipVault` folder (OneDrive, Dropbox, iCloud, Nutstore, etc.). On first run you can repoint the vault to your sync folder via **Settings → Switch vault**.

### Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl + N` | New note |
| `Ctrl + K` | Focus search |
| `Ctrl + \` | Collapse / expand the note list (list view) |
| `Ctrl + Shift + V` | Toggle list view / gallery view |
| `Ctrl + Shift + O` | Toggle outline panel |

### Extended Markdown

Alongside standard Markdown (headings, lists, task lists, tables, code blocks, quotes, images, links), Clip understands:

```markdown
> [!tip] Quick tip
> Colored callout block. Types: info / tip / warning / important.

[[Another note]]        Bidirectional wikilink with backlinks
#tag                    Tags (hierarchical, e.g. #project/clip)
```

An optional title may follow `> [!type]`; the `note` type renders as `info`. `<details>` collapsible blocks, `<div data-type="columns">` column layouts, link cards, and subpage cards are also supported. Frontmatter fields `id`, `pinned`, `created`, and `updated` are maintained automatically.

### Tech Stack

| Layer | Technology |
| --- | --- |
| Desktop shell & backend | Tauri 2 (Rust), `tauri-plugin-dialog`, `tauri-plugin-single-instance` |
| Frontend | React 19 + TypeScript 5.8 + Vite 6 |
| Editor | Tiptap 3 (ProseMirror), `lucide-react` icons |
| Local index | SQLite via `rusqlite` (bundled) with FTS5 full-text search |
| File watching | `notify`, atomic writes, conflict detection |
| Word support | Built-in `.docx` parser / exporter (`quick-xml` + zip reader/writer) |
| Platform | Packaged for Windows 10 / 11 x64 (Simplified Chinese NSIS installer) |
| iOS companion | React 19 + Vite + MSAL.js + Microsoft Graph (PWA with IndexedDB offline cache) |

### Project Structure

```text
Clip/
├─ src/                     Frontend (React + TypeScript)
│  ├─ components/           Editor, gallery, external file viewer, sidebar, modals
│  ├─ components/editor/    Slash menu and Tiptap extensions
│  ├─ lib/                  Markdown renderer, link parsing, formatting, window drag
│  └─ styles/app.css
├─ src-tauri/               Tauri 2 / Rust backend
│  ├─ src/vault.rs          Vault I/O, atomic writes, snapshots, conflict handling
│  ├─ src/db.rs             SQLite index and FTS5 search
│  ├─ src/parser.rs         Markdown / frontmatter / tags / wikilink parser
│  ├─ src/import.rs         Import .md / .docx / .zip
│  ├─ src/docx.rs           Export Word .docx
│  ├─ src/watcher.rs        Filesystem watcher and hot reload
│  ├─ src/viewer.rs         External Markdown file viewer
│  └─ nsis/                 Chinese NSIS installer templates
├─ ios-pwa/                 Read-only iPhone PWA (OneDrive + Microsoft Graph)
├─ public/                  Static assets such as the logo
└─ package.json
```

### FAQ

**How is Clip different from Obsidian, Typora, or Bear?**
Clip stays deliberately small: plain `.md` files plus a polished editor, gallery, and external Markdown viewer — no plugin marketplace or configuration maze. It still ships wikilinks, full-text search, snapshot rollback, PDF / Word / long-image export, and conflict handling built specifically for cloud-synced folders.

**Does Clip upload my notes anywhere?**
No. Clip sends no note data over the network and has no account or telemetry. Whether and where your notes sync is entirely up to which folder you keep the vault in.

**Does it run on macOS or Linux?**
Clip is built on Tauri 2, so it is portable in principle, but development, packaging, and testing currently target Windows 10 / 11 only (Windows installer, file associations, tray). Other platforms are untested.

**How do I read notes on iPhone?**
Either open your synced vault with a cloud-drive app or any Markdown reader on iOS, or deploy the [`ios-pwa/`](ios-pwa/README.md) read-only PWA to your home screen for an app-like experience with images, wikilinks, and offline caching.

**Is my data locked in?**
No. Notes are plain `.md` text and images are plain image files. Uninstall Clip and your notes remain fully readable in any text editor.

**Is Clip open source?**
Yes. Clip is open source under the [MIT License](LICENSE) — you are free to use, modify, and distribute it, provided the copyright and permission notice are kept.

### License

Released under the [MIT License](LICENSE). © 2026 uxwis. Issues and suggestions are welcome.

---

<p align="center">
  <sub>Clip — plain-text notes, local-first by design.</sub>
</p>
