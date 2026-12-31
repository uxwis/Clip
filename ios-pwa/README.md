# Clip 只读 · iOS PWA

在 iPhone 上只读查看 OneDrive 里的 Clip 笔记。纯静态网页应用（PWA），用 Safari 打开后「添加到主屏幕」即可像 App 一样使用。

- 只读：不会修改 OneDrive 中的任何文件
- 个人免费 OneDrive：通过 Microsoft Graph `Files.Read` 读取 `ClipVault` 文件夹
- 无后端：登录与文件下载都在设备与 Microsoft 之间完成
- 离线：笔记正文、图片、同步游标都存在 iPhone 本地（IndexedDB + Service Worker 应用壳缓存）

## 工作方式

```
Windows Clip ──写──▶ OneDrive\ClipVault\ (*.md + assets/*)
                            │
                Microsoft Graph v1.0（delta 增量）
                            │
                  iOS PWA（Safari / 主屏幕 App）
                  ├─ MSAL.js 授权码 + PKCE 登录
                  ├─ IndexedDB：笔记、图片 Blob、deltaLink
                  └─ 移植自 Clip 的 Markdown 渲染器
```

- **笔记**：库内所有 `.md` / `.markdown`，解析方式与桌面端 `parser.rs` 对齐（frontmatter `id / pinned / created / updated`、标题、`#标签`、`[[双链]]`）。
- **图片**：`assets/` 下的图片在打开对应笔记时按需下载并缓存，之后离线可看。
- **排版**：与桌面端 `markdown.ts` 相同的 Clip 方言——`> [!info|tip|warning|important|note]` Callout、`<details>` 折叠、`<div data-type="columns">` 分栏、`[link-card]` 卡片、`[[子页面]]` 卡片、任务列表、表格、代码块等。
- **同步**：首次全量拉取后保存 `deltaLink`，之后只拉变更；打开应用回到前台时自动增量同步（30 秒内不重复），也可点右上角立即同步。

## 目录结构

```
ios-pwa/
├─ index.html                 入口（PWA meta / manifest / apple-touch-icon）
├─ public/
│  ├─ manifest.webmanifest    PWA 清单
│  ├─ sw.js                   Service Worker（应用外壳离线缓存）
│  ├─ apple-touch-icon.png    主屏幕图标 180×180
│  └─ icons/                  128 / 192 / 256 / 512 图标
├─ src/
│  ├─ App.tsx                 登录态、同步、导航与筛选状态
│  ├─ demo.ts                 内置示例笔记（离线演示）
│  ├─ lib/
│  │  ├─ config.ts            设置读写（env 默认值 + localStorage 覆盖）
│  │  ├─ auth.ts              MSAL 封装（登录/静默令牌/退出）
│  │  ├─ graph.ts             OneDrive delta 同步、图片按需下载
│  │  ├─ db.ts                IndexedDB：notes / assets / driveIndex / kv
│  │  ├─ notes.ts             解析、搜索、双链解析、反向链接
│  │  └─ markdown.ts          移植自桌面端的 Markdown 渲染器
│  ├─ components/
│  │  ├─ Onboarding.tsx       首次设置 / 登录 / 启动页
│  │  ├─ NoteListView.tsx     列表、搜索、文件夹/标签筛选、同步状态
│  │  ├─ ReaderView.tsx       阅读页、图片按需加载、大纲、反向链接
│  │  ├─ SettingsSheet.tsx    设置面板、存储管理
│  │  └─ Icons.tsx            内联 SVG 图标
│  └─ styles/app.css          移动端样式 + 阅读区排版（沿用桌面端配色）
├─ .env.example
└─ package.json
```

## 第一步：准备 OneDrive 里的笔记库

1. Windows 上安装并登录 OneDrive 客户端（个人免费账户即可），确保 `C:\Users\<你>\OneDrive` 已同步。
2. 把电脑上 Clip 的笔记库文件夹（含全部 `.md` 与 `assets/`）移动到 OneDrive 根目录，例如 `C:\Users\<你>\OneDrive\ClipVault`。
3. 在 Clip 里打开设置，把库目录切换到这个 `ClipVault` 文件夹（Clip 的切换对话框本身就建议选网盘同步文件夹）。
4. 右键 `ClipVault` 文件夹 →「始终保留在此设备上」，避免按需文件导致读取延迟或监听失效。

> 库文件夹也可以放在「我的文件」下的子目录，如 `文档/ClipVault`；应用里把「OneDrive 笔记库文件夹」填成同样路径即可。

## 第二步：Azure 应用注册（免费，个人账户可用）

**找不到入口时**：Azure 门户首页没有直接的「Microsoft Entra ID」图标，用顶部搜索栏即可。

1. 登录 [Azure 门户](https://portal.azure.com)。点页面**最上方搜索栏**（`Search resources, services, and docs`），输入 `Microsoft Entra ID`，在下拉结果里点服务 **Microsoft Entra ID**。
   - 或直接打开「应用注册」列表页：`https://portal.azure.com/#view/Microsoft_AAD_IAM/ActiveDirectoryMenuBlade/~/RegisteredApps`
   - 或访问 `https://entra.microsoft.com` → 左侧「应用」→「应用注册」。
   - 左侧菜单若被折叠，点左上角 ☰ 展开。
2. 点「**应用注册 / App registrations**」→ 顶部「**+ 新注册 / New registration**」。
3. 名称任意（如 `Clip Reader`）；**受支持的账户类型**选择「**仅个人 Microsoft 账户**」（若该选项不存在，选「任何组织目录中的账户和个人 Microsoft 账户」）。
4. **重定向 URI**：右侧平台下拉选择「**单页应用程序 (SPA)**」（不要选 Web！否则登录会报 `AADSTS9002325/9002327`）。URI 先用 `http://localhost:5173/` 完成注册，拿到部署好的 HTTPS 地址后再回「身份验证」页添加。
   - 每个实际访问地址都要登记，必须与页面地址**完全一致**（含协议、子路径和末尾斜杠）。
5. 注册完成后，在「概述 / Overview」页复制 **应用程序（客户端）ID**。不需要创建客户端密码。
6. 左侧「**API 权限 / API permissions**」→「**+ 添加权限 / Add a permission**」→ **Microsoft Graph** → **委托的权限 / Delegated permissions** → 搜索并勾选 `Files.Read`（不是 `Files.Read.All`）→「添加权限」。状态显示「未授予」是正常的，首次登录时用个人账户点同意即可，无需管理员同意。
   - `openid`、`profile`、`offline_access` 由登录流程自动附带。

## 第三步：构建并部署（需要 HTTPS）

在 `ios-pwa` 目录执行：

```bash
npm install
npm run build      # 产物在 dist/
```

把 `dist/` 部署到任意 HTTPS 静态托管（任选其一）：

| 方式 | 做法 |
| --- | --- |
| Cloudflare Pages | 控制台直接上传 `dist` 文件夹，或 `npx wrangler pages deploy dist --project-name clip-reader` |
| Vercel | `npx vercel --prod`（先 `npm i -g vercel` 并登录） |
| GitHub Pages（本仓库已用） | `dist/` 本身是仓库 `uxwis/Clip-iOS-PWA` 的根目录：改完代码后重新 `npm run build`，在 `dist/` 里 `git commit` + `git push origin main`；然后在 GitHub 仓库 **Settings → Pages → Build and deployment**：Source 选 `Deploy from a branch`，Branch 选 `main` / `/ (root)`，保存。网址固定为 `https://uxwis.github.io/Clip-iOS-PWA/` |
| 其他 | Nginx / 国内对象存储静态网站等，保证全站 HTTPS 即可 |

> 重新构建会清空 `dist/`（`.git` 会保留）；构建后最好顺手 `touch dist/.nojekyll` 避免 GitHub Pages 跑 Jekyll。

部署后得到形如 `https://uxwis.github.io/Clip-iOS-PWA/` 的地址：

1. 回到 Azure 门户 → 你的应用 `Clip Reader` → **身份验证 / Authentication** → 在「单页应用程序」平台下**添加 URI**：`https://uxwis.github.io/Clip-iOS-PWA/`（末尾斜杠不能少），保存。
2. 打开部署地址后，页面会自动以当前页地址作为重定向 URI，无需再手动修改；如之前在某个浏览器保存过设置（如旧库文件夹 `ClipVault`），在应用「设置」里改成 `Clip` 保存并重新同步。

> 也可以在构建时通过 `.env.local` 注入（见 `.env.example`）：`VITE_MSAL_CLIENT_ID`、`VITE_MSAL_AUTHORITY`、`VITE_MSAL_REDIRECT_URI`、`VITE_VAULT_FOLDER`。环境变量在构建时写入产物；应用内「设置」里保存的值优先级更高。

本地开发预览（电脑浏览器）：

```bash
npm run dev        # http://localhost:5173
npm run preview    # 预览构建产物 http://localhost:4173
```

## 第四步：在 iPhone 上安装使用

1. 用 iPhone 的 **Safari**（不要用微信内置浏览器）打开部署好的 HTTPS 地址。
2. 点底部「共享」→「**添加到主屏幕**」，桌面上出现 Clip 图标，从主屏幕启动即是全屏 App 体验。
3. 首次打开如未预置 Client ID，会看到「首次设置」：填写 **客户端 ID**、确认库文件夹（默认 `ClipVault`），可以先把重定向 URI 复制下来核对。保存后进入登录页。
4. 点「使用 Microsoft 账户登录」→ 用与 OneDrive 相同的个人 Microsoft 账户登录并同意只读权限 → 跳回应用后自动开始首次同步。
5. 首次同步完成后列表出现笔记；之后每次打开/回到前台会自动增量同步，也可点右上角刷新按钮或「设置 → 立即同步」。

> 想先不登录看看界面：首次设置/登录页都有「先看看示例笔记」，展示内置的示例笔记（含 Callout、折叠、分栏、双链等），完全离线可用。

## 功能与已知限制

- **只读**：不支持编辑、新建、删除、重命名笔记，也不会改动 OneDrive。
- **不同步的内容**：桌面端本机回收站、历史快照（都在桌面电脑的 AppData 里，本来就不在笔记库文件夹中），以及非 `.md`、非 `assets/` 的文件。OneDrive 产生的冲突副本会同步过来，并在列表和阅读页用「冲突副本」标记提示，建议回桌面端 Clip 合并。
- **离线范围**：所有笔记正文都会缓存；图片只在查看过对应笔记后才有缓存，未缓存的图片显示占位图，联网后重新打开即可加载。
- **后台同步**：PWA 没有真正的后台刷新，只在打开应用/回到前台时同步。
- **登录续期**：Safari 的 ITP 会限制静默续期，偶尔需要点一次重新登录；已缓存的笔记仍可离线阅读。
- **本地存储**：iOS 可能在长期未使用后清理网站数据，重新打开会自动重新同步。
- **配额**：个人版 OneDrive 的 Graph 请求有速率限制，应用已对 429/503 做退避重试，并始终走增量 delta。

## 故障排查

| 现象 | 处理 |
| --- | --- |
| 登录后报 `AADSTS50011` / `redirect_uri` 不匹配 | 核对 Azure「单页应用程序」平台里的 URI 与页面实际地址完全一致（https、路径、末尾 `/`） |
| 登录提示账户类型不支持 | 应用注册的「受支持的账户类型」要包含个人 Microsoft 账户；授权机构保持 `https://login.microsoftonline.com/consumers` |
| 提示未找到 `ClipVault` | 确认 OneDrive「我的文件」根目录下存在该文件夹（或设置里填写的相对路径正确），且该文件夹已同步到 OneDrive 云端 |
| 同步失败，提示 `下载失败…` / HTTP 403 | 重新登录（令牌过期）；若仍失败，检查网络是否能访问 `graph.microsoft.com` 与 `onedrive.live.com` |
| 某些图片一直显示占位图 | 该图片尚未缓存且当前无法从 OneDrive 下载；联网后重新打开笔记，或「设置 → 清除图片缓存」后重试 |
| 列表一直为空 | 查看顶部状态条的错误信息；检查桌面端 Clip 的库确实已切换到 OneDrive 同步目录，并在电脑上确认文件已上传完成 |
| 改了 Client ID / 库文件夹后不对 | 保存后应用会重建登录态；如切换了库文件夹，旧缓存会被清空并重新全量同步 |
| 需要彻底重来 | 「设置 → 清空本地数据」，然后重新登录同步（不会影响 OneDrive 原始文件） |

## 开发说明

- Node 20+；`npm run build` 会先做 `tsc --noEmit` 类型检查再打包。
- 修改 `src/lib/markdown.ts` 时请保持与桌面端 `src/lib/markdown.ts` 的方言一致（只新增了标题 `h-n` 锚点与行内双链渲染）。
- Service Worker 只在生产构建（`npm run build` / `preview`）中注册；如修改了 `public/sw.js` 的缓存逻辑，请同步调整 `CACHE_NAME` 版本号以便旧缓存被清理。
- 代码托管在 Clip 仓库的 `ios-pwa/` 子目录，与桌面端互不影响。
