# 栖木技能包格式

一个栖木技能就是一个自带界面与逻辑的小应用。它不需要修改工作台源码，只需要准备一个文件夹，打成 ZIP 后从「技能中心 → 导入技能包」导入；也可以把文件夹放进本仓库的 `skills/`，构建后发布到 GitHub 技能库，让所有栖木用户都能在技能中心一键安装。

技能自己**不能直接联网**，也不能直接执行程序。需要提供安装包下载时，在清单中声明 `downloads`，由栖木的下载服务向官方地址请求、校验并保存文件；是否打开安装程序始终由用户点击决定。

## 1. 目录结构

```
my-tool/
├─ manifest.json      # 必填：技能说明与入口
├─ index.html         # 必填：入口页面（或 manifest.entry 指向的其他页面）
├─ style.css          # 可选：自己拆分的外置样式
└─ app.js             # 可选：自己拆分的外置脚本
```

- ZIP 里可以直接是这些文件，也可以在外面只包一层文件夹。
- 入口及 `style` 必须是技能目录内的相对路径。
- 压缩包内不要放符号链接、绝对路径或 `..` 路径。

## 2. manifest.json

最小示例：

```json
{
  "schemaVersion": 1,
  "id": "my-first-skill",
  "name": "我的技能",
  "tagline": "一句话说明它能做什么。",
  "description": "更完整的模块介绍，可以在这里说明使用方式与规则。",
  "version": "1.0.0",
  "category": "tools",
  "author": "你的名字",
  "icon": "sparkles",
  "accent": "#4f7464",
  "tags": ["效率", "本地数据"],
  "features": ["一个亮点", "另一个亮点"],
  "permissions": [],
  "entry": "index.html",
  "style": "style.css"
}
```

| 字段 | 必填 | 规则 |
| --- | --- | --- |
| `schemaVersion` | 是 | 目前只支持数字 `1`。 |
| `id` | 是 | 小写字母开头，只含小写字母、数字和连字符，长度 2–41，例如 `my-tool`。 |
| `name` | 是 | 最多 30 个字符。 |
| `tagline` | 是 | 一句话简介，最多 100 个字符。 |
| `description` | 是 | 最多 3000 个字符，详情抽屉会按段落展示。 |
| `version` | 是 | `主.次.修订` 语义化版本，例如 `1.0.0` / `1.2.0-beta.1`。 |
| `category` | 是 | `code`（编程）、`games`（棋牌游戏）或 `tools`（效率工具）。 |
| `author` | 是 | 最多 40 个字符。 |
| `icon` | 否 | 内置线条图标名，未提供或无法识别时回退为 `puzzle`。 |
| `accent` | 否 | `#RRGGBB` 十六进制强调色，默认 `#4E6E63`。 |
| `tags` | 否 | 最多 6 个，每个不超过 18 个字符。 |
| `features` | 否 | 最多 8 条，每条不超过 100 个字符。 |
| `permissions` | 否 | 目前只支持 `download:file`，允许宿主按 `downloads` 清单下载安装包。 |
| `requires` | 否 | 最多 4 项，声明希望检测的本机环境（`java` / `python`），仅用于展示与可选检测。 |
| `downloads` | 否 | 最多 12 项官方安装包声明，需要同时申请 `download:file`，详见下文。 |
| `entry` | 否 | 默认 `index.html`。 |
| `style` | 否 | 可选的外置样式相对路径，仅作为入口元信息记录；页面仍需自行用 `<link rel="stylesheet">` 引用样式。 |
| `order` | 否 | 技能库中的推荐排序，数值越小越靠前，默认 `500`。 |

可用的 `icon`：`coffee`、`code`、`chess`、`flag`、`grid`、`timer`、`package`、`puzzle`、`terminal`、`book`、`pen`、`music`、`leaf`、`notes`、`calc`、`globe`、`sparkles`。

### 2.1 声明官方下载（`downloads` + `download:file`）

只有同时满足「技能已安装且已启用」「`permissions` 包含 `download:file`」「清单里有对应的下载项」时，`QimuSkill.downloads` 才会工作。技能不能临时指定 URL、文件名或保存目录。

```json
{
  "permissions": ["download:file"],
  "requires": [
    { "runtime": "python", "label": "已安装检测（可选，不影响下载）" }
  ],
  "downloads": [
    {
      "id": "example-314",
      "name": "Example 3.14",
      "version": "3.14.1",
      "publisher": "Example Foundation",
      "fileName": "example-3.14.1-amd64.exe",
      "size": 31457280,
      "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      "url": "https://downloads.example.org/example-3.14.1-amd64.exe",
      "page": "https://downloads.example.org/releases/",
      "license": "Example License",
      "note": "成熟稳定版 · 64 位安装程序",
      "recommended": true
    }
  ]
}
```

| 字段 | 必填 | 规则 |
| --- | --- | --- |
| `id` | 是 | 技能内唯一的下载标识，格式同技能 `id`（小写字母开头，2–41 个字符）。 |
| `name` | 是 | 展示名称，最多 80 个字符。 |
| `version` | 是 | 版本文字，最多 40 个字符。 |
| `publisher` | 否 | 发行方，最多 60 个字符，默认使用技能 `author`。 |
| `fileName` | 是 | 最终保存的安全文件名，最多 160 个字符；不能含路径分隔符、Windows 保留字符或保留设备名。 |
| `size` | 是 | 文件精确字节数，整数，范围 1 字节–4 GiB。 |
| `sha256` | 是 | 文件完整的 SHA-256（64 位十六进制）。下载完成后逐字节校验，不匹配会删除临时文件并报错。 |
| `url` | 是 | 安装包的 HTTPS 地址，最多 2048 个字符，不能带账号密码；运行时只允许公网 HTTPS 目标，重定向同样校验，最多 5 次。 |
| `page` | 否 | 官方版本 / 发布页 HTTPS 地址，最多 2048 个字符。 |
| `license` | 否 | 许可协议名称，最多 80 个字符。 |
| `note` | 否 | 版本提示，最多 120 个字符。 |
| `recommended` | 否 | 布尔值，只有 `true` 会显示“推荐”。 |

下载行为：

- 文件保存到 Windows 用户下载目录下的 `Qimu Downloads\<技能 id>\<fileName>`。下载中的临时文件使用 `.qimu-part` 后缀；校验通过后写入 `.qimu-ok` 标记。
- 支持取消、失败后重试、断点状态重置与重新下载；同一文件已有完整且校验通过的副本时，直接识别为已完成，不重复下载。
- 栖木不会静默运行或安装下载的文件。只有用户在技能界面中触发 `launch()` 后，才会把已校验的安装包交给系统（等同打开 `.exe` / `.msi`）；`reveal()` 在资源管理器中定位文件。
- `openPage(downloadId)` 只打开清单内声明的 `page`。若清单里没有 `page`，调用会返回错误。
- 下载任务在后台继续，切换模块不会中断；技能卸载或停用时会取消该技能的进行中任务。重启应用后历史已完成文件会被重新识别，未完成任务回到待下载状态。
- 技能界面不能自行发起网络请求，也不能把任意网址交给宿主下载；CSP 仍然禁止技能页面中的 `fetch` / XHR / WebSocket。

### 2.2 可选的运行环境检测（`requires`）

```json
{
  "requires": [
    { "runtime": "java", "label": "JDK 检测（可选）" },
    { "runtime": "python", "label": "Python 检测（可选）" }
  ]
}
```

- `requires[].runtime` 支持 `java`、`python`；`label` 是可选的说明文字。
- 它只影响技能详情抽屉里展示的环境状态。任何已启用技能都可以调用 `QimuSkill.environment.detect()` 做点击时的主动检测；未声明也不影响下载、游戏或其他功能。
- 栖木只**检测**本机已有或用户手动指定的 JDK / Python，不会自动安装，也不会代替用户运行下载的安装程序，更不提供运行用户代码的功能。

### 2.3 安装、更新与限制

- ZIP 最大 **25 MB**，解压后总大小最大 **20 MB**，文件条目最多 **300** 个。
- 从技能中心安装时，客户端先从 GitHub 下载技能目录与对应 ZIP，再按下面的同一套规则校验清单与大小、摘要；本地导入与远程安装走相同的安全校验。
- 导入同 `id`、更高 `version` 的包时，会更新程序文件并**保留本地技能数据**。
- 同版本或更低版本会被拒绝；想重装同版本，请先在详情抽屉中卸载。
- 每个技能最多保存 **512 KB** 本地数据；卸载该技能会清理这份数据。
- 技能包不能向 GitHub 技能库写入内容；`featured` / `order` 由仓库内的清单控制，在技能库构建时写入索引。

### 2.4 发布到 GitHub 技能库

栖木的官方技能库就是本仓库的 [`skills/`](../skills) 目录：

- 每个技能放在 `skills/<id>/`，目录名必须与清单的 `id` 一致；源文件不提交构建产物到目录内部。
- 执行 `npm run catalog:build`，生成 [`skills/catalog.json`](../skills/catalog.json) 与 `skills/packages/<id>-<version>.zip`。索引包含完整清单、包的相对路径、字节数与 SHA-256。
- 把技能源文件与生成产物一起提交并推送到 `main`。GitHub Actions 的 `Refresh skill catalog` 工作流会在技能源文件变化时自动重建并校验目录（见 [PUBLISHING.md](PUBLISHING.md)）。
- 发布新版本时只需提高 `manifest.json` 的 `version` 并重新构建；旧版本 ZIP 会被清理，尚未升级的客户端会看到「可更新」。技能包的下载地址来自索引中的相对路径，因此请保持 `skills/packages/` 与 `skills/catalog.json` 同时提交。
- 客户端默认从 `https://raw.githubusercontent.com/Zirsn/qimu-workbench/main/skills/catalog.json` 同步，并可回退到 jsDelivr 镜像。请勿手动修改生成的目录或 ZIP。

## 3. 页面沙箱与可用能力

技能界面由宿主放在独立来源的 iframe 中打开：

- 没有 Node.js、Electron、`require`、`fs` 或工作台界面 DOM；技能只能操作自己的页面。
- 每个技能拥有独立的 `qimu-skill://<id>` 来源，与其他技能及工作台界面隔离。
- 技能页启用 CSP：默认禁止网络连接、加载子框架与插件对象；脚本只能来自技能自身或宿主的 `./__qimu/` 共享资源。下载由宿主的下载服务完成，而不是页面自己联网。
- 因此**不要写内联 `<script>`、内联 `onclick` 等事件属性，也不要依赖 CDN、在线字体或远程图片**。把脚本放到独立的 `.js` 文件，再由 HTML 引用。
- 不要在代码里给 `style` 属性拼插值字符串（严格 CSP 会拦截 `style-src-attr`）；需要动态样式时使用 CSSOM，例如 `element.style.setProperty('--progress', '42%')` 或切换 class。内联 `<style>` 标签可以使用。

需要保存数据、检测环境、下载安装包或给工作台写一条动态时，在页面里引入宿主提供的 SDK：

```html
<script src="./__qimu/qimu-skill.js"></script>
<script src="./app.js"></script>
```

`./__qimu/...` 是宿主的虚拟共享资源目录，不需要真的放进 ZIP。也可以使用共享设计系统：

```html
<link rel="stylesheet" href="./__qimu/design-system.css">
```

它提供与栖木界面一致的色彩变量、按钮、标签、滚动条等基础样式（变量如 `--ink`、`--brand`、`--paper`、`--amber`，组件类如 `.sk-btn`、`.sk-card`、`.sk-tag`）；技能自己的样式负责布局与个性。完整示例见 [`examples/focus-timer-source`](../examples/focus-timer-source)。

### QimuSkill API

```js
// 保存 / 读取本技能的本地数据，key 只能含字母、数字、下划线、点和连字符，最长 64
const count = await QimuSkill.storage.get('count', 0);
await QimuSkill.storage.set('count', count + 1);

// 给「使用记录」追加一条动态（会截断到 140 字）
await QimuSkill.log('完成了一轮专注');

// 可选：检测本机 JDK / Python（用于展示安装前后的环境状态）
const runtimes = await QimuSkill.environment.detect();
console.log(runtimes.java, runtimes.python);

// 列出清单声明的安装包及其当前状态
const { directory, tasks } = await QimuSkill.downloads.list();
```

#### 下载接口（需要 `download:file` 与 `downloads` 声明）

```js
const off = QimuSkill.downloads.onChanged(({ directory, tasks }) => {
  // 每当后台状态变化时更新界面；切换页面后不要重复订阅
  render(tasks);
});

await QimuSkill.downloads.start('example-314');   // 开始 / 重试
await QimuSkill.downloads.cancel('example-314');  // 取消进行中的任务
await QimuSkill.downloads.reveal('example-314');  // 校验完成后：在资源管理器中定位
await QimuSkill.downloads.launch('example-314');  // 校验完成后：交给系统打开安装包
await QimuSkill.downloads.openPage('example-314');// 打开清单中的官方 page
off();                                             // 取消事件订阅
```

- 方法返回 Promise；失败时抛出带 `code` 的 Error（如 `PERMISSION_DENIED`、`DOWNLOAD_NOT_FOUND`、`DOWNLOAD_NOT_READY`、`DOWNLOAD_HTTP_ERROR`、`DOWNLOAD_CHECKSUM_MISMATCH`、`OPEN_FAILED`、`NO_DOWNLOAD_PAGE`），可直接把 `error.message` 显示给用户。
- `list()` 返回 `{ directory, tasks }`。`directory` 是当前技能的保存目录；`tasks` 中每一项包含清单字段以及：`state`（`idle` / `downloading` / `verifying` / `completed` / `failed` / `cancelled`）、`received`、`percent`、`bytesPerSecond`、`error`、`errorCode`、`filePath`（仅完成时非空）、`downloaded`、`updatedAt`。
- `onChanged(handler)` 返回一个取消订阅的函数；事件负载同样为 `{ skillId, directory, tasks }`。进度事件会合并节流，不建议依赖每个百分比都触发。
- `start()` 对正在进行的任务返回当前状态快照；对 `failed` / `cancelled` 的任务会从头开始。`reveal()` / `launch()` 只接受已通过校验的下载项；`launch()` 是否真的启动安装向导由操作系统决定，应用不会静默安装。
- `ready` 是宿主握手的 Promise，通常无需手动等待；在它完成后调用其他接口最稳妥。
- `storage.get(key, fallback)` 失败时会回退到内存副本或 `fallback`；`storage.set` 返回是否落盘成功。
- Java 工坊与 Python 工坊的完整实现分别位于 [`skills/java-studio`](../skills/java-studio) 与 [`skills/python-studio`](../skills/python-studio)，可作为多版本下载、进度、取消、校验和错误展示的参考。

## 4. 从示例开始

```powershell
# 修改 examples/focus-timer-source 后重新打包
npm run make:example

# 得到 examples/qimu-focus-timer.zip，然后在技能中心点击「导入技能包」
```

示例「片刻 · 专注计时」演示了这些做法：外置脚本与样式、共享设计系统、`QimuSkill.storage` 持久化、按真实时间恢复的计时、键盘快捷键以及本地今日统计。它是可导入的外部技能示例，首次启动时不在 GitHub 技能库中；想发布自己的技能，把它放进 `skills/<id>/` 后按 2.4 节构建即可。
