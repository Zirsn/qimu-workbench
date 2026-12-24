<p align="center">
  <img src="build/icon.png" width="104" alt="栖木图标">
</p>

<h1 align="center">栖木 · Qimu</h1>

<p align="center"><strong>把需要的，装进工作台。</strong><br>
一个从 GitHub 技能库按需安装技能、安静克制的 Windows 模块化桌面工作台。</p>

![栖木 · 技能中心](docs/screenshots/skill-center.png)

## 这是什么

栖木是一张可以随需要生长的工作台：

- **初始保持简洁**：首次启动只有首页、技能中心、使用记录与偏好设置；需要什么，再装什么。
- **GitHub 技能库**：目录和安装包都托管在本仓库。首次启动只拉取很小的技能目录，点击「安装」时才下载对应 ZIP，校验 SHA-256 后装进工作台。技能库暂时离线时，自动回退到上次同步的本机缓存。
- **四个官方技能**：Java 工坊、Python 工坊、中国象棋、军棋 · 翻翻棋。
- **安装包下载助手**：Java 工坊与 Python 工坊从官方发布源下载安装包、显示实时进度、支持取消与重试、完成 SHA-256 校验，再由你决定何时打开安装程序。它们只负责下载与校验，不执行用户代码或自动安装。
- **真正可玩、可用**：两种棋都能与三档本地 AI 完整对弈；另附可导入的「片刻 · 专注计时」示例技能。
- **安静克制的美化**：墨绿、米白与暖灰配色，衬线标题搭配清晰的无衬线正文，桌面工具式的克制表达。

当前版本 **v1.2.1**，目标平台为 Windows 10 / 11 x64。界面使用系统自带字体，不加载在线字体或统计脚本。v1.2.1 的功能与 v1.2.0 相同，变更的是项目许可证（见文末「许可」）。

## 直接使用

前往 [GitHub Releases](https://github.com/Zirsn/qimu-workbench/releases/latest) 下载最新发行版：

1. 下载并运行 [`Qimu-Setup-1.2.1.exe`](https://github.com/Zirsn/qimu-workbench/releases/download/v1.2.1/Qimu-Setup-1.2.1.exe)，按向导安装。安装程序可选择目录，会创建桌面与开始菜单的「栖木」快捷方式。
2. 也可以在本地源码目录执行 `npm run pack` 后，运行免安装版 `dist/win-unpacked/Qimu.exe`。
3. 发行版附件中的 [`SHA256SUMS.txt`](https://github.com/Zirsn/qimu-workbench/releases/download/v1.2.1/SHA256SUMS.txt) 可用于核对安装包。

> 当前安装程序**未配置代码签名证书**。如果 Windows SmartScreen 提示来源未知，这属于未签名应用的正常提示：可点击「更多信息 → 仍要运行」，或自行从源码构建。
>
> SHA-256（Qimu-Setup-1.2.1.exe）：`f42add21aa75f015330b2bca65d839ebe931c2480acbed3a19556a5332926e23`

首次打开后，应用会从本仓库同步技能目录。点击左侧「技能中心」，挑选模块并点击「安装」；安装时才会下载并校验对应的技能包。装好的技能出现在左侧「我的模块」中，点击即可打开。

### 技能库与离线使用

- 技能目录位于 [`skills/catalog.json`](skills/catalog.json)，技能包位于 [`skills/packages/`](skills/packages)。它们随本仓库一起发布，可查看、可审计；每次改动技能后由 GitHub Actions 自动重建。
- 默认目录地址为 `https://raw.githubusercontent.com/Zirsn/qimu-workbench/main/skills/catalog.json`；同时配置了 jsDelivr 备用镜像。可以在「技能中心」手动点击「刷新技能库」。
- 同步过的目录会缓存在本机。之后断网启动仍能浏览缓存目录、打开已安装技能，也可以导入本地 ZIP；下载新技能包或检查更新需要联网。如果从未同步过目录，首次启动需要网络连接。
- 在「偏好设置 → 数据与存储」中可查看本机数据目录。技能缓存、安装记录与技能数据都在本机；卸载技能会删除该技能的程序和数据，不影响其他模块。

### 下载 Java 与 Python 安装包

1. 从技能中心安装并打开「Java 工坊」或「Python 工坊」。
2. 选择需要的官方版本，点击「下载安装包」。下载在后台进行，可随时切换页面；再次回来会显示最新进度。
3. 完成后应用会校验文件字节数与清单中的 SHA-256。校验通过后可点击「打开安装包」由你启动安装向导，或点击「定位文件」在资源管理器中查看。
4. 后续安装步骤由官方安装程序负责：Python 安装时是否加入 PATH、Java 的安装目录与关联设置，都由你在安装向导中决定。栖木不会静默安装，也不会代替你运行命令。

下载位置默认为 Windows 用户下载目录下的 `Qimu Downloads\<技能 id>\`，可在「偏好设置 → 数据与存储」中查看本机数据目录；应用不会修改系统“下载”文件夹的位置。

### 本机环境（可选）

- **棋牌游戏、专注计时不需要额外环境**。下载 Java / Python 安装包同样不要求本机已经装好它们。
- 偏好设置会检测本机已有的 JDK 与 Python，方便你确认自己是否已经安装成功。若未自动找到，可手动选择 JDK 安装目录或 Python 解释器路径，也可以重新检测。
- 环境检测只是展示与辅助信息，不影响下载，**不会代替你安装**，也不会运行任何用户代码。

## 功能

| 模块 | 类型 | 说明 |
| --- | --- | --- |
| **Java 工坊** | 官方技能 · 下载助手 | 从 Eclipse Adoptium 官方发布源获取 Temurin JDK 安装包。提供 JDK 25（25.0.5.1+2，推荐）与 JDK 21（21.0.13.1+2）两个长期支持版本；展示大小、版本、发行方、许可协议与 SHA-256，支持实时速度与进度、取消、失败重试、校验中状态、完成后打开或定位文件，以及跳转官方发布页。 |
| **Python 工坊** | 官方技能 · 下载助手 | 从 Python Software Foundation 官方发布源获取官方 Windows 64 位安装程序。提供 Python 3.15（3.15.3，推荐）与 Python 3.14（3.14.11）两个版本；同样支持进度、取消、重试、SHA-256 校验、手动打开、定位文件与官方发布页。 |
| **中国象棋** | 官方技能 · 棋牌 | 完整中国象棋规则：马腿、象眼、炮架、兵/卒过河、九宫、将帅照面、将军应将判定等。执红先行，支持三档本地 AI（入门 / 进阶 / 棋手）、同屏双人对弈、合法落点提示、中文棋谱与吃子记录、悔棋、新对局与本地自动存档。 |
| **军棋 · 翻翻棋** | 官方技能 · 棋牌 | 四行八列、32 枚暗子的轻量军棋玩法，双方各 16 子。翻暗子即一手棋；明子按上下左右相邻移动。采用司令至工兵的大小关系，包含同级同归于尽、炸弹对子、工兵排雷、地雷不可移动、夺旗获胜与 60 半回合无战斗和棋。支持三档 AI、悔棋、新对局、走棋记录、兵种速查与自动存档。 |
| **片刻 · 专注计时** | 外部示例 ZIP | 25 分钟专注 / 5 分钟短休 / 15 分钟长休；离开模块后按真实时间继续计时，暂停与重新载入后恢复；统计今日完成轮数与专注分钟；支持空格开始/暂停、`R` 重置。它不预装，用于演示如何用技能包扩展栖木。 |

此外，工作台本身还提供：技能搜索与分类筛选、技能详情抽屉、远程技能来源与更新提示、停用/启用、卸载前确认、版本更新、导入本地技能包与示例、使用记录、启动时回到上次位置、本机数据目录入口与一键重新检测环境。偏好设置都保存在本机。

### 界面预览

| Python 工坊：校验完成 | Java 工坊：校验完成 |
| --- | --- |
| ![Python 工坊](docs/screenshots/python-studio.png) | ![Java 工坊](docs/screenshots/java-studio.png) |

| 中国象棋 | 军棋 · 翻翻棋 |
| --- | --- |
| ![中国象棋](docs/screenshots/chinese-chess.png) | ![军棋 · 翻翻棋](docs/screenshots/junqi-flip.png) |

| 片刻 · 专注计时（导入示例包） | 偏好设置 |
| --- | --- |
| ![片刻 · 专注计时](docs/screenshots/focus-timer.png) | ![偏好设置](docs/screenshots/settings.png) |

| 技能库发现新版本 | 目录暂时离线，回退到缓存 |
| --- | --- |
| ![技能库更新提示](docs/screenshots/catalog-update.png) | ![离线缓存回退](docs/screenshots/catalog-offline.png) |

## 技能：安装、更新与卸载

- **从技能库安装**：技能中心 → 卡片上的「安装」。应用从本仓库下载对应 ZIP、校验大小与 SHA-256，再解压安装到本机。之后即可离线打开。
- **刷新与更新**：新版本发布后，在技能中心点击「刷新技能库」。有新版本的卡片会显示「可更新」，点击后覆盖程序文件并保留本机技能数据。启动时若已有缓存，会先显示缓存目录，不阻塞在网络上。
- **导入外部 ZIP**：技能中心右上角「导入技能包」→ 选择 `.zip` 或 `.qimuskill`。示例包位于 [`examples/qimu-focus-timer.zip`](examples/qimu-focus-timer.zip)。
- **详情与停用/卸载**：点击卡片标题打开详情抽屉，可停用、重新启用或卸载。停用只是收起模块并保留数据；卸载会删除技能程序与它的专属本地数据。
- **导入更新**：导入同 `id` 且 `version` 更高的包即更新程序文件，并保留该技能的本地数据。同版本或低版本会被拒绝，防止误覆盖。
- **限制与校验**：压缩包 ≤ 25 MB，解压后 ≤ 20 MB，最多 300 个文件条目。ZIP 路径穿越、错误清单、未知权限、缺失入口、大小或摘要不符等都会被拒绝。

技能包格式、下载清单、可用图标、SDK 与完整示例见：[技能包开发指南](docs/SKILL_FORMAT.md)。想向 GitHub 技能库发布新技能或新版本，见：[技能库维护与发布](docs/PUBLISHING.md)。

### 做自己的技能

一个技能就是一个包含 `manifest.json`、`index.html` 和自备资源的文件夹，打为 ZIP 即可导入；把文件夹放进 `skills/` 并推送到本仓库，则会成为 GitHub 技能库中的一项。技能通过宿主提供的共享 SDK 保存数据、写工作台动态、检测本机环境；需要提供官方安装包下载时，在清单里声明 `downloads` 并申请 `download:file`：

```html
<link rel="stylesheet" href="./__qimu/design-system.css">
<script src="./__qimu/qimu-skill.js"></script>
<script src="./app.js"></script>
```

```js
await QimuSkill.storage.set('draft', '只属于这个技能的本地数据');
const count = await QimuSkill.storage.get('count', 0);
await QimuSkill.log('完成了一轮专注');

// 只有清单中声明了 downloads 且技能申请了 download:file 才可用
const { directory, tasks } = await QimuSkill.downloads.list();
const off = QimuSkill.downloads.onChanged(({ tasks }) => renderTasks(tasks));
await QimuSkill.downloads.start('my-download-id');
```

- 技能页面本身**不能直接联网**。安装包下载由主进程按清单声明的官方 HTTPS 地址执行，保存路径固定且文件名经过安全校验。
- 清单必须提供精确的 `size` 与 `sha256`；下载完成后只保留校验通过的文件。
- 技能只有被启用且拥有 `download:file` 权限时才能读写自己的下载任务；不能读取其他技能的下载，也不能指定任意 URL。
- `launch()` 只有在用户点击技能里的按钮后才会打开已经校验的安装程序；`reveal()` 仅定位文件；`openPage()` 只打开清单里声明的官方页面。

修改 [`examples/focus-timer-source`](examples/focus-timer-source) 后执行 `npm run make:example` 会重新生成 [`examples/qimu-focus-timer.zip`](examples/qimu-focus-timer.zip)。示例只使用公开的技能接口，没有修改工作台源码。

## 数据与安全

- **本机优先**：没有账号、遥测、广告或云同步。联网动作只有从 GitHub 技能库同步公开目录、按需下载技能 ZIP、以及你主动发起的官方安装包下载 / 打开官方页面。安装记录、偏好设置、棋局、草稿、使用记录与技能数据均写入这台电脑；数据目录可在「偏好设置 → 数据与存储」中打开或清理，默认位于当前 Windows 用户的 `%APPDATA%\Qimu`。
- **远程技能供应链校验**：技能目录与技能包均通过 HTTPS 获取；索引内的安装包路径只能指向目录相对路径并限制字符集；下载后严格核对字节数与 SHA-256，校验失败不会安装。默认源失败时自动尝试备用镜像；离线时继续使用上次成功同步的缓存。
- **界面沙箱**：每个技能的界面运行在独立来源（`qimu-skill://<id>`）的 sandbox iframe 中，与工作台界面及其他技能隔离，无法直接访问 Node.js、Electron 或工作台 DOM。技能页 CSP 禁止网络连接、子框架与插件对象；新窗口请求被拒绝，技能之间不能读取对方数据。
- **受限的技能通道**：技能只能通过宿主提供的 `postMessage` 桥接调用有限的接口：自己专属的存储、写一条使用动态、检测本机环境，以及在声明 `download:file` 后按清单管理自己的下载。工作台不提供运行任意代码的接口。
- **下载边界**：只允许清单中的公网 HTTPS 地址（拒绝本机、私网、凭据、非 443 端口及不安全重定向）；限制跳转次数；按声明长度边下边计数，超出立即停止；完成时校对精确字节数与 SHA-256，不符则删除临时文件并报错。
- **不执行下载的文件**：应用只负责下载、校验与定位；唯一会请求系统打开安装程序的是用户主动触发的「打开安装包」。安装过程由 Windows / 官方安装程序负责。

## 从源码启动

环境建议：Windows 10/11 x64、Node.js 22 LTS 或更新版本、npm。JDK 与 Python 仅用于本机环境检测，完全可选。

```powershell
npm ci
npm start
```

`npm start` 会启动 Electron 桌面应用。项目没有前端打包器与开发服务器：主进程使用原生 CommonJS，工作台界面使用原生 ES Modules 与 CSS；修改渲染层文件后重启应用即可。

### 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm start` | 以 Electron 启动栖木（等同 `npm run dev`）。 |
| `npm test` | 运行 `tests/unit` 下全部单元与集成测试（59 项）。 |
| `npm run test:e2e` | 启动真实 Electron 窗口执行端到端验收（10 个阶段，自动截图）。 |
| `npm run catalog:build` | 从 `skills/*/` 重新生成 `skills/catalog.json` 与 `skills/packages/*.zip`。 |
| `npm run catalog:check` | 校验仓库里的技能目录与 ZIP 是否为最新（CI 使用）。 |
| `npm run make:example` | 把 `examples/focus-timer-source` 打成可导入的示例 ZIP。 |
| `npm run pack` | 生成免安装版 `dist/win-unpacked/Qimu.exe`。 |
| `npm run dist` | 生成 NSIS 安装包 `dist/Qimu-Setup-1.2.1.exe`。 |

端到端验收默认使用系统临时目录中的隔离用户数据与下载目录，不会改动真实使用数据或下载文件夹；截图输出到 `test-results/e2e`。测试会启动本机回环地址上的临时技能库服务，真实走完目录拉取、ZIP 下载、SHA-256 校验、安装、更新与缓存回退；Java / Python 安装包页面的传输层则替换为确定性状态机，避免依赖外网速度或真的拉起安装程序。权限、IPC、SDK 桥接、持久化与界面均为真实运行。

默认技能库地址可通过环境变量覆盖，便于自建镜像或本地验收：

| 环境变量 | 作用 |
| --- | --- |
| `QIMU_SKILL_CATALOG_URL` | 覆盖主技能库地址（必须是 HTTPS；回环地址可用于测试）。 |
| `QIMU_SKILL_CATALOG_MIRRORS` | 逗号分隔的备用目录地址；设为空字符串可禁用默认镜像。 |

也可以验收打包后的可执行文件：

```powershell
$env:QIMU_E2E_EXECUTABLE = (Resolve-Path 'dist\win-unpacked\Qimu.exe').Path
$env:QIMU_E2E_SHOTS = (Join-Path (Get-Location) 'test-results\packaged-e2e')
node tests/e2e/run-e2e.mjs
```

### 验证结果

以下验证均在 Windows x64 上完成：

- **单元与集成测试 59 / 59 通过**：技能目录构建与可复现 ZIP、技能库解析 / 镜像回退 / 缓存、技能权限与安装 / 导入 / 更新 / 设置、下载清单与官方包下载服务（进度、取消、重试、校验标记复用、摘要不符拒绝、跳转防护、长度不符、并发合并、停用取消）、象棋规则与 AI、翻翻棋规则与 AI、本机环境探测。
- **桌面端端到端验收通过（10 个阶段）**：覆盖首次从技能库同步、按需下载四个 ZIP 并校验安装、实际打开中国象棋落子并等待 AI 应对再悔棋、打开军棋翻子并由 AI 应对再悔棋、导入示例技能包、详情抽屉、Python / Java 选择版本 → 下载 → 取消 → 重试 → 校验 → 完成 → 定位 / 打开 / 官方发布页、专注计时、使用记录、偏好设置、停用 / 启用 / 卸载确认、技能库刷新与覆盖升级（保留技能本地数据）、断网重启使用缓存目录以及恢复网络后重新同步。同一套验收也已在打包后的 `dist/win-unpacked/Qimu.exe` 上通过。
- **真实官方安装包下载实测通过（v1.1.0 起）**：通过应用真实的下载服务从官方地址下载并校验了 Python 3.14.11（`python-3.14.11-amd64.exe`，33,396,784 字节）与 Eclipse Temurin JDK 25 MSI（116,097,024 字节）。两者 SHA-256 均与清单一致，Windows 数字签名均为 `Valid`。v1.2.0 与 v1.2.1 未改变官方包下载服务；测试仍有单元与状态机验收覆盖。
- **Windows 安装包构建成功**：`dist/Qimu-Setup-1.2.1.exe`（NSIS，x64，未签名）。SHA-256 记录在 `dist/SHA256SUMS.txt` 与对应 GitHub Release 附件中。应用资源目录同时附带 `LICENSE.txt` 与 `COPYING.txt`。

## 项目结构

```text
├─ .github/workflows/
│  └─ skills-catalog.yml     推送技能改动后自动重建目录与安装包
├─ src/
│  ├─ main/
│  │  ├─ main.js             自定义安全协议、窗口、CSP、权限与生命周期
│  │  ├─ ipc.js              主进程 IPC 路由与参数校验
│  │  ├─ skill-service.js    技能安装/更新/存储/偏好，接入远程技能库
│  │  ├─ skill-catalog.js    技能库目录拉取、镜像回退、缓存与 ZIP 下载校验
│  │  ├─ app-error.js        主进程结构化错误
│  │  ├─ download-service.js 官方安装包下载、SHA-256 校验、打开与定位
│  │  └─ runtime-service.js  本机 JDK / Python 检测与自定义路径
│  ├─ preload.js             仅暴露 window.qimu 的窄接口
│  ├─ renderer/              工作台界面（ES Modules）、视图、样式、图标
│  └─ skill-runtime/         技能共享设计系统、QimuSkill SDK
├─ skills/                   GitHub 技能库的源与发布物
│  ├─ java-studio/           Java 安装包下载助手（官方技能）
│  ├─ python-studio/         Python 安装包下载助手（官方技能）
│  ├─ chinese-chess/         中国象棋（官方技能）
│  ├─ junqi-flip/            军棋 · 翻翻棋（官方技能）
│  ├─ packages/              构建生成的技能 ZIP（安装时按需下载）
│  └─ catalog.json           构建生成的技能目录
├─ examples/                 外部示例技能源码与已构建 ZIP
├─ tests/helpers/            技能库构建与本地测试服务
├─ tests/unit/               59 项单元与集成测试（node:test）
├─ tests/e2e/                真实 Electron 端到端验收脚本
├─ scripts/                  目录构建、图标生成、示例技能打包
├─ docs/                     技能格式、发布流程与截图
├─ build/                    应用图标资源
├─ dist/                     安装包与免安装版（构建产物，不入库）
├─ package.json
└─ README.md
```

### 主要设计

- **隔离**：主界面通过 `qimu-app://app` 加载，技能通过 `qimu-skill://<id>` 加载；两者不共享来源。主窗口启用 `contextIsolation`、关闭 `nodeIntegration`，preload 只暴露白名单 API。
- **远程技能库**：`SkillCatalogService` 启动时加载本机缓存；首次无缓存时拉取目录，之后由「技能中心」刷新。目录获取按主源、备用镜像顺序回退；技能包仅从成功目录的来源或其镜像下载，且校验大小和摘要后才交给 `SkillService` 安装。
- **技能生命周期**：官方技能、导入技能统一由 `SkillService` 管理，安装/更新通过暂存目录与备份回滚保证原子性；技能程序、注册表与用户数据分开存放。
- **下载生命周期**：`DownloadService` 使用 Node.js 的流式网络请求与文件写入，校验通过后以标记文件确认；重新打开应用会复用已校验文件；失败与取消会清理未完成临时文件；停用或卸载技能会中止对应任务。
- **棋类引擎**：两套引擎均为纯本地 JavaScript，逻辑与界面分离，并有独立单元测试。中国象棋使用经典 9×10 棋盘与三档搜索 / 评估策略；翻翻棋采用紧凑 4×8 棋盘，AI 依据不完全信息进行启发式推演。
- **持久化**：注册表、设置、使用记录与技能库缓存采用原子写文件；技能通过 `QimuSkill.storage` 写入归属自己的 JSON 数据文件；棋局与计时器均由技能自身自动存档。下载完成后重新打开会从磁盘识别已校验文件。

## 已知边界

- 只提供并验证了 **Windows x64** 的构建配置与运行路径；其他桌面系统需要自行适配打包与平台细节。
- 技能库是本仓库托管的 GitHub 技能目录，不是多人账户市场；新增技能需向仓库提交并经过构建，用户也可自行导入本地 ZIP。应用本身没有自动更新器，下载新版本请前往 Releases。
- 安装包未签名。若需对外分发，建议配置代码签名证书并更新版本信息。
- 首次启动需要能访问 GitHub 技能库（或其镜像）以获取目录；有些网络环境可能需要代理。目录同步成功后已安装技能可离线使用；下载其他技能包仍需网络。
- Java / Python 安装包下载需要网络连接到各自官方发布源。栖木按清单下载**固定的两个版本**，不是版本管理器，也不会自动追踪上游更新；版本或校验值变化需要更新技能清单。下载是否可用取决于上游官方发布源的可达性。
- Java 工坊与 Python 工坊只负责下载与校验安装包，不执行安装、不修改 PATH / JAVA_HOME，也不运行用户代码。首次安装后若在偏好设置里没有自动检测到环境，可点击「重新检测环境」或手动选择安装目录。
- 「军棋 · 翻翻棋」是适合快速对局的 4×8 暗棋玩法，并非包含铁路、行营、大本营与暗棋裁判的完整四国军棋；中国象棋为完整对弈规则。
- 「片刻 · 专注计时」是外部示例技能包，不在 GitHub 技能库中，用来演示公开技能接口与本地 ZIP 导入流程。

## 许可

**GNU Lesser General Public License v3.0 only**（SPDX：`LGPL-3.0-only`）© 2026 Qimu。

- [LICENSE](LICENSE) 是 GNU LGPL v3 全文；LGPL v3 引用的 [COPYING](COPYING) 是 GNU GPL v3 全文（详见 `package.json` 的 `license` 字段）。
- LGPL v3 是自由/开源许可证，**允许商业使用**；但分发软件或修改版时须遵守许可证的声明、源码提供与组合作品条件。如果你的目标是禁止商业使用，LGPL v3 并不实现这一目标，需要选择其他许可证。
- `v1.2.0` 及更早版本按其发布时的 MIT 许可证提供；已经授予的许可不可撤回。`v1.2.1` 起的新版本采用 LGPL-3.0-only。
