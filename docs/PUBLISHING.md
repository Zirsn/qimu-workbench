# 栖木技能库：维护与发布

栖木没有独立的后端。公开的 GitHub 仓库 `Zirsn/qimu-workbench` 同时承担两件事：

- `main` 分支托管桌面软件的源码与安装包发布；
- `skills/` 目录是栖木客户端的 GitHub 技能库。

客户端默认读取：
`https://raw.githubusercontent.com/Zirsn/qimu-workbench/main/skills/catalog.json`

同时配置了以下备用镜像（主源不可达时自动尝试）：

- `https://cdn.jsdelivr.net/gh/Zirsn/qimu-workbench@main/skills/catalog.json`
- `https://fastly.jsdelivr.net/gh/Zirsn/qimu-workbench@main/skills/catalog.json`

## 1. 仓库中的发布物

```
skills/
├─ java-studio/                 技能源目录（手写）
├─ python-studio/               技能源目录（手写）
├─ chinese-chess/               技能源目录（手写）
├─ junqi-flip/                  技能源目录（手写）
├─ packages/                    构建产物（由脚本生成，入库）
│  ├─ java-studio-1.1.0.zip
│  ├─ python-studio-1.1.0.zip
│  ├─ chinese-chess-1.0.0.zip
│  └─ junqi-flip-1.0.0.zip
└─ catalog.json                 构建产物（由脚本生成，入库）
```

- **只改技能源目录**，不要手改 `catalog.json` 或 `packages/`。
- 打包时按相对路径字典序写入，统一时间戳与属性，采用 STORED 存储（技能包只有几十 KB）；相同源文件在不同系统和 Node 版本上都会产出字节完全相同的 ZIP，便于复核与缓存。
- 新版本打包后会删除旧版本 ZIP；已经安装旧版的用户继续使用本地文件，直到看到更新提示。
- 索引中只保存最新版，最多 100 个技能；单包上限 25 MB，索引上限 1 MB。

`skills/catalog.json` 的结构（schemaVersion 2）：

```json
{
  "schemaVersion": 2,
  "repository": "https://github.com/Zirsn/qimu-workbench",
  "updatedAt": "2026-12-24T15:41:31.953Z",
  "skills": [
    {
      "id": "java-studio",
      "manifest": { "id": "java-studio", "version": "1.1.0", "...": "规范化后的完整技能清单" },
      "package": {
        "path": "packages/java-studio-1.1.0.zip",
        "size": 15631,
        "sha256": "由构建脚本生成"
      }
    }
  ]
}
```

客户端下载技能包时，把 `package.path` 解析到目录 URL 所在位置（主源或镜像），随后核对字节数和 SHA-256，再按本地安装规则校验并安装 ZIP。

## 2. 添加或更新一个技能

1. 在 `skills/<id>/` 准备技能源目录，`manifest.json` 的 `id` 必须与目录名一致，入口文件必须存在。格式见 [SKILL_FORMAT.md](SKILL_FORMAT.md)。
2. 更新版本时修改 `manifest.json` 中的 `version`（使用语义化版本，例如 `1.1.0` → `1.2.0`）。
3. 在仓库根目录运行：

   ```powershell
   npm run catalog:build
   npm run catalog:check
   npm test
   ```

4. 把**技能源文件、重建的 `skills/catalog.json` 与 `skills/packages/`** 一起提交并推送：

   ```powershell
   git add skills/catalog.json skills/packages skills/<id>
   git commit -m "feat(skill): 发布 <id> 新版本"
   git push origin main
   ```

推送后，客户端在技能中心刷新即可看到新版本卡片与「可更新」按钮。也可以直接重新启动应用；已缓存的客户端不会自动轮询，需要一次刷新。

## 3. GitHub Actions 自动重建

工作流：[`.github/workflows/skills-catalog.yml`](../.github/workflows/skills-catalog.yml)

触发条件：

- 推送到 `main`，且改动包含技能清单、脚本、样式、页面、图片、`scripts/build-catalog.mjs` 或技能服务相关文件；
- 在 Actions 页面手动触发 `Refresh skill catalog`。

工作流执行：

1. `npm ci --ignore-scripts`
2. `npm run catalog:build`
3. `npm run catalog:check`
4. 若 `skills/catalog.json` 或 `skills/packages/` 有变化，以 `github-actions[bot]` 提交 `chore: refresh skill catalog` 并推回 `main`。

说明：

- 如果你已在本地执行过 `npm run catalog:build` 并提交了产物，工作流会发现没有差异并以成功结束。
- 建议在推送前本地构建并提交；这样 `main` 不会出现源文件已更新但目录尚未重建的短暂窗口。
- 镜像（jsDelivr）会缓存旧版本一段时间；点击刷新仍拿到旧目录时，可稍后重试。
- 工作流使用仓库自带的 `GITHUB_TOKEN`，需要仓库 Actions 处于启用状态，且 Settings → Actions → General 的 Workflow permissions 允许 `Read and write permissions`（或保留默认的允许工作流写回配置）。

## 4. 发布桌面应用版本

应用版本与技能版本相互独立。发布桌面安装包时：

1. 更新 `package.json` 的版本、README 的下载链接与说明。
2. 运行完整验证与打包：

   ```powershell
   npm test
   npm run catalog:check
   npm run test:e2e
   npm run dist
   npm run pack
   ```

3. 计算安装包 SHA-256 并写入 `SHA256SUMS.txt`。
4. 创建并推送版本标签，例如 `git tag v1.2.0 && git push origin v1.2.0`。
5. 在 GitHub 创建对应 Release，上传 `Qimu-Setup-<version>.exe`、`SHA256SUMS.txt`（以及按需附加免安装版）。README 中的 Releases 链接即可直接下载。

> `dist/` 被 `.gitignore` 忽略，不随源码入库；安装包作为 Release 附件分发。

## 5. 本地与自建镜像

不需要修改源码即可让栖木读取其他目录地址：

```powershell
$env:QIMU_SKILL_CATALOG_URL = 'https://your-mirror.example/skills/catalog.json'
$env:QIMU_SKILL_CATALOG_MIRRORS = ''   # 可选：禁用默认 jsDelivr 镜像
npm start
```

- 目录地址必须为 HTTPS；自动化测试可使用本机回环 HTTP 地址。
- `QIMU_SKILL_CATALOG_MIRRORS` 接受逗号分隔的多个 HTTPS 地址。
- 技能包的 `package.path` 必须是索引内的相对路径，不允许绝对 URL、协议切换或 `..`。
- 自建镜像需同时提供 `catalog.json` 与 `packages/*.zip`，保持相对目录结构不变。
- 本地验收脚本见 [`tests/e2e/run-e2e.mjs`](../tests/e2e/run-e2e.mjs)：它会在回环地址启动临时技能库，真实走完索引获取、包下载、校验、安装与升级。

## 6. 排查清单

| 现象 | 检查 |
| --- | --- |
| 技能中心提示暂时离线 | 能否打开默认 `catalog.json` 地址；Actions 是否已成功写回目录；稍后刷新重试。 |
| 卡片出现但下载安装失败 | 确认 `skills/packages/<id>-<version>.zip` 已提交到 `main`；运行 `npm run catalog:check`。 |
| 改了技能却仍是旧版本 | 是否提高了清单的 `version`？是否提交了重新生成的目录与 ZIP？客户端是否已点击刷新？ |
| 更新后其他用户没看到 | 镜像可能缓存旧目录；让客户端刷新或稍等再试；也可以重启后刷新。 |
| Actions 没有自动提交 | 检查仓库 Actions 权限、工作流是否在默认分支触发，以及 `catalog:check` 是否报错。 |
