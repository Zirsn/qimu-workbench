<p align="center">
  <img src="build/icon.png" width="92" alt="栖木 Qimu 图标">
</p>

<h1 align="center">栖木 · Qimu</h1>

<p align="center"><strong>把需要的，装进工作台。</strong><br>
一个可按需安装技能的 Windows 模块化桌面工作台。</p>

<p align="center">
  <a href="#如何使用">如何使用</a>
  &nbsp;·&nbsp;
  <a href="#如何制造技能">如何制造技能</a>
  &nbsp;·&nbsp;
  <a href="#开源协议">开源协议</a>
</p>

---

## 如何使用

### 下载与安装

适用于 **Windows 10 / 11（64 位）**。

1. 前往 [GitHub Releases](https://github.com/Zirsn/qimu-workbench/releases/latest)，下载最新版本的 `Qimu-Setup-1.2.2.exe`。
2. 运行安装程序，按向导选择安装位置。安装完成后，可以从桌面或开始菜单的「栖木」快捷方式启动。
3. Release 同时提供 [`SHA256SUMS.txt`](https://github.com/Zirsn/qimu-workbench/releases/latest/download/SHA256SUMS.txt)，可用来核对安装包完整性。

> 安装包目前没有配置代码签名证书。如果 Windows SmartScreen 提示来源未知，可以点「更多信息 → 仍要运行」，也可以从源码自行构建。

### 第一次打开

应用启动后会从本仓库同步技能目录。左侧是主要入口：

- **技能中心**：浏览、搜索已收录的技能，点击「安装」后才会下载对应的技能包，并校验文件大小与 SHA-256。右上角「导入技能包」可以安装本地 ZIP。
- **我的模块**：打开已经安装的技能。暂时不用的技能可以在详情里停用，想彻底移除时再卸载。
- **使用记录**：查看本机的安装、导入、启停与卸载记录。
- **偏好设置**：管理已有 JDK / Python 的检测（可选）、启动位置和本机数据。

技能目录同步过之后，即使暂时断网，也能浏览缓存目录、打开已安装的技能；安装或更新技能需要连接 GitHub。技能、棋谱和计时记录都保存在本机，不需要注册账号。

### 官方技能

| 技能 | 可以做什么 | 本机要求 |
| --- | --- | --- |
| **Java 工坊** | 选择 Eclipse Temurin JDK 25 或 21，从 Adoptium 官方发布源下载安装包，校验后由你打开安装 | 无需预先安装 JDK；已有环境可以检测 |
| **Python 工坊** | 选择 Python 3.15.3 或 3.14.11，从 Python Software Foundation 官方发布源下载安装包，校验后由你打开安装 | 无需预先安装 Python；已有环境可以检测 |
| **中国象棋** | 与三档本地 AI 对弈，也支持双人同屏、悔棋和自动保存棋局 | 无 |
| **军棋 · 翻翻棋** | 四人军衔、4×8 暗棋棋盘，与三档本地 AI 对弈，支持悔棋和自动保存 | 无 |

Java 工坊与 Python 工坊是**官方安装包下载助手**，不是代码编辑器：它们不会运行你写的代码，也不会静默执行安装程序。下载时显示实时进度，可以切换页面，支持取消与重试；只有文件大小和 SHA-256 都通过校验后，才会提供「打开安装包」按钮。是否安装、何时安装始终由你决定。

本地示例技能「**片刻 · 专注计时**」不随技能库预装。在「技能中心 → 导入技能包」选择 [`examples/qimu-focus-timer.zip`](examples/qimu-focus-timer.zip) 即可体验；它提供 25 分钟专注、5 分钟短休和 15 分钟长休，离开页面后仍会继续计时。

---

## 如何制造技能

一个栖木技能就是一个自带界面和逻辑的小应用。**不需要修改工作台源码**：准备一个文件夹，写好清单和页面，打成 ZIP，就能在「技能中心 → 导入技能包」中安装。

### 1. 准备文件夹

```text
my-first-skill/
├─ manifest.json   # 技能说明与入口，必填
├─ index.html      # 入口页面
├─ style.css       # 自己的样式
└─ app.js          # 自己的界面逻辑
```

`manifest.json` 的最小示例：

```json
{
  "schemaVersion": 1,
  "id": "my-first-skill",
  "name": "我的技能",
  "tagline": "一句话说明它能做什么。",
  "description": "更完整的介绍与使用说明。",
  "version": "1.0.0",
  "category": "tools",
  "author": "你的名字",
  "icon": "sparkles",
  "entry": "index.html",
  "permissions": []
}
```

- `id` 使用小写字母、数字和连字符，以字母开头；同一个 `id` 就是同一个技能。
- `version` 使用 `1.0.0` 这样的语义化版本。更新技能时提高版本号即可。
- `category` 目前可选 `code`、`games` 或 `tools`。
- 其余可选字段、下载清单、图标和权限说明见 [技能包格式参考](docs/SKILL_FORMAT.md)。

### 2. 写界面与逻辑

将脚本放在独立文件中，不要写内联 `<script>`、`onclick` 等事件属性，也不要依赖 CDN、在线字体或远程图片。技能运行在隔离沙箱里，不能直接联网，也不能访问 Node.js、Electron 或工作台界面。

宿主提供了一套可选的共享设计系统与 `QimuSkill` 接口。它们通过虚拟目录 `./__qimu/` 引入，不需要放进技能包。

`index.html`：

```html
<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="stylesheet" href="./__qimu/design-system.css">
  <link rel="stylesheet" href="./style.css">
</head>
<body>
  <h1>我的技能</h1>
  <button id="hello">记录一次</button>
  <output id="count">0</output>
  <script src="./__qimu/qimu-skill.js"></script>
  <script src="./app.js"></script>
</body>
</html>
```

`app.js`：

```js
const button = document.querySelector('#hello');
const output = document.querySelector('#count');
let count = 0;

async function init() {
  await QimuSkill.ready;
  count = await QimuSkill.storage.get('count', 0);
  output.textContent = count;
}

button.addEventListener('click', async () => {
  count += 1;
  output.textContent = count;
  await QimuSkill.storage.set('count', count);
  await QimuSkill.log(`已经记录 ${count} 次`);
});

init();
```

- `QimuSkill.storage.get(key, fallback)` / `set(key, value)`：读写只属于这个技能的本地数据，每个技能最多保存 **512 KB**。
- `QimuSkill.log(message)`：向工作台的「使用记录」追加一条动态。
- `QimuSkill.environment.detect()`：按需检测本机已有的 JDK / Python。
- `QimuSkill.downloads`：如果技能需要提供官方安装包下载，请在清单中声明 `permissions: ["download:file"]` 和 `downloads` 列表，再调用 `list()`、`start()`、`cancel()`、`launch()`、`reveal()` 等方法。下载地址、文件大小和 SHA-256 都必须预先写在清单中，页面不能自行指定网址，也不能绕过校验。

需要动态样式时，使用 CSSOM，例如 `element.style.setProperty('--progress', '42%')`，不要拼接带 `style` 属性的 HTML 字符串。完整的接口说明、错误码与安全约束见 [技能包格式参考](docs/SKILL_FORMAT.md)。

### 3. 打包并导入

把技能目录压缩成 ZIP。ZIP 根目录可以直接放 `manifest.json`，也可以只在外层包一个文件夹。包内不能有符号链接、绝对路径或 `..` 路径。

- ZIP 最大 **25 MB**，解压后最大 **20 MB**，最多 **300** 个文件条目。
- 打开栖木的「技能中心 → 导入技能包」，选择 ZIP 即可安装。
- **更新技能**：保持相同 `id`，提高 `manifest.json` 中的 `version` 后重新导入；程序文件会更新，本地技能数据会保留。
- 相同或更低版本会被拒绝；需要重装同版本时先卸载。卸载技能会清理它的程序文件和专属数据。

想在现有代码上修改，可以直接查看完整示例 [`examples/focus-timer-source`](examples/focus-timer-source)：它演示了外置脚本与样式、共享设计系统、本地存储和键盘快捷键。修改后重新打包为 `examples/qimu-focus-timer.zip` 再导入即可。

### 4. 分享给所有栖木用户

官方技能库就是本仓库的 [`skills/`](skills) 目录。要上架自己的技能，把源目录放到 `skills/<你的技能 id>/`，然后执行：

```powershell
npm run catalog:build
```

这会生成 [`skills/catalog.json`](skills/catalog.json) 和对应的 `skills/packages/<id>-<version>.zip`。把源文件和生成产物一起提交，并确保 GitHub Action 校验通过，用户就能在技能中心直接看到它。更完整的流程见 [技能库发布说明](docs/PUBLISHING.md)。

---

## 开源协议

栖木以 **[GNU Lesser General Public License v3.0 only（LGPL-3.0-only）](LICENSE)** 发布，版权归 © 2026 Qimu 所有。

- [`LICENSE`](LICENSE) 是 LGPL v3 许可全文；[`COPYING`](COPYING) 是 LGPL v3 引用的 GNU GPL v3 全文。
- 你可以按照许可证使用、修改和再分发栖木，包括用于商业用途。分发软件或修改版本时，请遵守 LGPL-3.0-only 的条款，包括保留版权与许可声明、提供对应的源代码等。软件按「现状」提供，不附带任何明示或暗示的担保。
- 自 `v1.2.1` 起，新版本采用 LGPL-3.0-only。此前已经公开发布的版次适用其发布时的 MIT 许可；已经授予的许可不会因旧发行物被移除而撤回。

---

<p align="center"><sub>栖木 · Qimu &nbsp;—&nbsp; 把需要的，装进工作台。</sub></p>
