# Helper 发布与 SHA-256 回填指南

Agent Island 的桌面悬浮岛 Helper 是一个独立编译的原生可执行文件（Rust crate，位于 `helper/`），**不提交进本仓库**。插件在用户点击「下载并启用桌面悬浮岛」时，才会从 GitHub Releases 下载对应平台的资产，校验 SHA-256 通过后才写入用户缓存目录并启动。本文档说明资产约定、Release workflow、**v0.2.7 两阶段发版（插件 `0.2.7` + Helper `0.2.7`）的 Stage 1、Draft Release 与 Stage 2 摘要回填状态（Stage 2 停在合并前）**、v0.2.6 纯插件侧功能发布历史（复用 v0.2.4 Helper）、v0.2.4 两阶段发版历史（PR #53 已合入、Release `v0.2.4` 已发布）、v0.2.3 / v0.2.2 / v0.2.1 / v0.2.0 / v0.1.1 / v0.1.0 发布历史、校验值回填、商店资产，以及未签名二进制的用户指引。

> **v0.2.7 当前状态（Stage 2 已提交评审，停在合并前；Draft Release 未 Publish）：** Stage 1 PR #62 已 squash 合入 `main` 得到 **`M1_v027 = 6c2b5baed41035e5d7ff2017fc6c9979d615bf83`**，`main` push CI run **`52686869191`** attempt 1 **7/7 SUCCESS**。Stage 1 将插件与 Helper 标记同步为 `0.2.7`，添加 `HELPER_SHA256['0.2.7']` 空占位，更新版本绑定的 Rust protocol 测试并重建 `dist/`。在 `M1_v027` 上已创建并只推送一次 annotated tag **`helper-v0.2.7`**（tag 对象 `7b8492399d9040262f5dc97ad61cb4fb21a3de5d`，message `Release Agent Island helper v0.2.7`，解引用 `M1_v027`），触发 Release workflow run **`52687160913`** attempt 1 **4/4 SUCCESS**，创建 Draft Release **`v0.2.7`**（id **`503474779`**，name `Agent Island v0.2.7`，`tag_name: v0.2.7`、`draft: true`、`prerelease: false`、`target_commitish: main`、`published_at: null`，4 个已上传资产）。四个资产已下载到仓库外并完成本地重算、`SHA256SUMS.txt` 与 GitHub API `assets[].digest` 四重校验；Stage 2 分支 `release/v0.2.7-stage2-checksums`（基于 `M1_v027`）已回填 `HELPER_SHA256['0.2.7']`、更新默认清单就绪测试与文档并重建 `dist/`。相对 `M1_v027`，`helper/` 与 `.github/workflows/` 为零 diff，capabilities 保持 7 项；测试规模 24 个测试文件 / 929 个 Vitest 用例与 176 个 Rust 单测。**严格停止点：Stage 2 PR 未合并、`v0.2.7` tag 不存在、Release `v0.2.7` 仍是 Draft、所有历史 tag/Release 与 Owner 本机插件环境均未改动。**
>
> **v0.2.6 纯插件侧功能发布（Issue #56；复用 v0.2.4 Helper，不发布新 Helper）：** 本版只改插件层：控制台「桌面悬浮岛 Helper」区块新增 **重新下载 Helper**（`island.helper.redownload` / `HelperManager.redownload()`：运行中先停止，只删除当前 `HELPER_VERSION` 的缓存文件，从同一固定版本的官方 Release 重新下载、校验 SHA-256 后写回缓存并启动；占位/缺失清单在任何删除或网络请求前拒绝；下载失败复用现有下载错误文案，缓存删除/进程停止失败有各自可读错误，旧文件已删除而下载失败时回到「未安装 Helper」状态并保留「下载并启用」入口）与 **清理旧版本**（`island.helper.cleanup` / `HelperManager.cleanOldVersions()`：列出 `bin` 缓存根目录中除 `HELPER_VERSION` 外名称形如版本号、非符号链接的文件夹及占用空间，只删除这些文件夹并再次确认当前版本不在列表内，不跟随符号链接、不触碰 `bin` 之外内容或自定义 `helperBinaryPath`，无法删除条目跳过并在结果中说明；运行中的 Helper 不受影响）。插件版本标记升至 **`0.2.6`**（`package.json`、`package-lock.json` 顶层与根包条目、`orca-plugin.json` `version`、控制台顶栏四语言副标题、`build.mjs` `WORKER_BANNER`；`orca-plugin.json` 的 `cover.alt` 仅说明沿用 v0.2.4 截图）；`HELPER_VERSION` 保持 `'0.2.4'`，`HELPER_SHA256['0.2.4']` 三平台真实摘要与历史摘要逐字不变，`helper/`、`helper/Cargo.toml`、`helper/Cargo.lock`、`src/helper-manifest.ts` 与 `.github/workflows/` 零改动，不创建 `helper-v0.2.6` tag；capabilities 保持 7 项。测试规模 24 个测试文件 / 919 个 Vitest 用例；Rust 单测不变。
>
> **v0.2.5 纯插件侧修复发布（Issue #51；复用 v0.2.4 Helper，不发布新 Helper）：** 本版只改插件层（远程 Bot 点击先在现有主窗口通过宿主 `workspace.open` 打开 Bot 首页，失败或宿主不支持再回退现有新窗口逻辑），插件版本标记升至 **`0.2.5`**（`package.json`、`package-lock.json` 顶层与根包条目、`orca-plugin.json` `version`、控制台顶栏四语言副标题、`build.mjs` `WORKER_BANNER`；`orca-plugin.json` 的 `cover.alt` 仅说明沿用 v0.2.4 截图，不作为 0.2.5 版本标记）；`HELPER_VERSION` 保持 `'0.2.4'`，`HELPER_SHA256['0.2.4']` 三平台真实摘要与历史摘要逐字不变，`helper/`、`helper/Cargo.toml`、`helper/Cargo.lock`、`src/helper-manifest.ts` 与 `.github/workflows/` 零改动，不创建 `helper-v0.2.5` tag。测试规模 24 个测试文件 / 840 个 Vitest 用例；Rust 单测不变。
>
> **v0.2.4 已发布状态（v0.2.4 两阶段发版 Stage 2 已通过 PR #53 合入 `main` 得 `M2_v024 = d731a7dcd3cff41c9d7a7796a83f082e364c251b`，Release `v0.2.4` 已发布、`v0.2.4` tag 已打；v0.2.5 复用 v0.2.4 Helper）：** Stage 1 PR #50 已 squash 合入 `main` 得到 **`M1_v024 = 1c3cf7ba92a7a391ee70ca7fb28a0d5a0a9f2c83`**（合并于 2026-12-29T05:47:43Z；Issue #45–#49 已自动关闭），`main` push CI run **`52459198699`** 7/7 jobs SUCCESS。在 `M1_v024` 上已创建并推送 annotated tag **`helper-v0.2.4`**（tag 对象 `059d9157b88cafabf85d94afa27a1d2e041b064d`，message `Release Agent Island helper v0.2.4`，解引用 `M1_v024`，只推一次），触发 `release.yml` run **`52459497647`** **4/4 jobs SUCCESS**（3 个 Build helper + Draft GitHub Release with checksums），创建 Draft Release **`v0.2.4`**（id **`501934080`**，name `Agent Island v0.2.4`，`tag_name: v0.2.4`、`draft: true`、`prerelease: false`、`target_commitish: main`，created_at `2026-12-29T05:54:01Z`，draft URL `https://github.com/williamscohen/orca-agent-island/releases/tag/untagged-5e808595678d564fc0d7`，4 个资产已上传、`state: uploaded`）；**该 Draft 后续在 PR #53 合入后已 Publish 为正式 Release `v0.2.4`（`v0.2.4` tag 已打），资产未改动**。`refs/tags/v0.2.4` 现已存在。Stage 2 回填（PR #53）已从 `SHA256SUMS.txt` 与 GitHub API `assets[].digest` 核验并把 `HELPER_SHA256['0.2.4']` 三项空占位回填为真实 64 位小写十六进制摘要（下载资产本地重算逐字节一致：`win32-x64` `76d6c90b5e63a07692bd7adf80751e60f89053c77bd35dac6c955682a8fd4a43`，704,000 字节；`darwin-arm64` `d57b2e8c610750f1565440ec41c3b688dd4646e059d4a836dbaf0e2d8000c9f4`，942,320 字节；`darwin-x64` `143c15eb2ba7335b08a49eebabf205b524b9e37aaaaa6a1eb376f5b330af74e3`，978,704 字节；`SHA256SUMS.txt` 311 字节、SHA-256 `de0777a25fa57c38eee0e3015d9fc3f6f24ff56775e30de335851e78a0804cd0`），默认 `HELPER_SHA256['0.2.4']` 已就绪（`detect()` 报告 `manifestReady: true`，默认下载可用并校验摘要），测试恢复为当前版本 ready 断言（同时保留显式注入空/畸形清单的 `manifest_placeholder` 拒绝回归），重建 `dist/` 并同步文档；`helper/`、`package.json`、`package-lock.json`、`orca-plugin.json` 与 `.github/workflows/` 相对 `M1_v024` 零 diff；版本号仍为 `0.2.4`；历史 `0.1.0` / `0.1.1` / `0.2.0` / `0.2.1` / `0.2.3` 摘要逐字不变且就绪。本版包含 Issue #45（岛面只显示 Bot）、#46（远程 Bot 服务器色 + 首字母占位）、#47（点击展开 + 按状态分组卡片 + 行内二级信息）、#48（等待中不再算待确认）、#49（Helper 区块置顶、默认折叠、未安装提醒）。测试规模 24 个测试文件 / 821 个 Vitest 用例；176 个 Rust 单测（Windows 本地；Linux/macOS 由 CI 矩阵运行）。**已发布：`v0.2.4` tag 已打、Release `v0.2.4` 已 Publish，历史 tag/Release 保持不动**
>
> **历史快照（v0.2.3 两阶段发版 Stage 2 摘要回填完成时；当时 PR 停在合并前，后续 PR #44 已合并、`v0.2.3` tag 与 Release 已发布；分支 `release/v0.2.3-stage2-checksums`，基于 `M1` `311f3f7b6051079d15d448dbccd6d43bd2034309`）：** Stage 1 PR #43 已 squash 合入 `main` 得到 **`M1 = 311f3f7b6051079d15d448dbccd6d43bd2034309`**（合并于 2026-12-28T11:26:02Z），`main` push CI run **`52285132647`** 7/7 jobs SUCCESS。在 `M1` 上已创建并推送 annotated tag **`helper-v0.2.3`**（tag 对象 `88bc49b4bcbfe6d92bfc5fcbeb4dc105ff5382f8`，message `Build Agent Island Helper v0.2.3`，解引用 `M1`），触发 `release.yml` run **`52285177376`** **4/4 jobs SUCCESS**（3 个 Build helper + Draft GitHub Release with checksums），创建 Draft Release **`v0.2.3`**（id **`500786141`**，name `Agent Island v0.2.3`，`tag_name: v0.2.3`、`draft: true`、`prerelease: false`、`target_commitish: main`，created_at `2026-12-28T11:42:38Z`，draft URL `https://github.com/williamscohen/orca-agent-island/releases/tag/untagged-c4d33cfc00ca8e71889a`，4 个资产已上传）；**历史快照：当时 Release 仍为 Draft、未 Publish（后续已 Publish 为正式 `v0.2.3` Release，`refs/tags/v0.2.3` 已存在）；当时任何资产未改动。**本 Stage 2 PR 已从 `SHA256SUMS.txt` 与 GitHub API `assets[].digest` 核验并把 `HELPER_SHA256['0.2.3']` 三项空占位回填为真实 64 位小写十六进制摘要（下载资产本地重算逐字节一致），测试恢复为当前版本 ready 断言（同时保留显式注入空/畸形清单的 `manifest_placeholder` 拒绝回归），重建 `dist/` 并同步文档；`helper/`、`package.json`、`package-lock.json`、`orca-plugin.json` 与 `.github/workflows/` 相对 `M1` 零 diff；版本号仍为 `0.2.3`。测试规模 23 个测试文件 / 768 个 Vitest 用例；179 个 Rust 单测（Windows/Linux；macOS 182 个）。**历史快照（当时停在合并前：未打 `v0.2.3` tag、未 Publish Release；后续 PR #44 已合并并发布 `v0.2.3`；始终未改动任何已公开历史 tag/Release（`v0.1.0` / `v0.1.1` / `v0.2.0` / `v0.2.1` / `v0.2.2` 与 `helper-v0.1.0` / `helper-v0.1.1` / `helper-v0.2.0` / `helper-v0.2.1` / `helper-v0.2.3` 均保持不动），未在 GitHub 发表评论/评审或修改任何已有 PR/Issue。`docs/screenshots/` 仍沿用 v0.1.1 商店截图，`.github/workflows/` 零改动。**
>
> **v0.2.3 后续步骤（历史快照；后续 PR #44 已合并、`v0.2.3` 已发布）：** ① 审阅并通过三方门禁后合并 Stage 2 PR 得到 `M2`，等待 `main` push CI 7/7；② 在 `M2` 上打 annotated tag `v0.2.3`（`release.yml` 仅由 `helper-v*` 触发，不会重建或覆盖 run `52285177376` 已验证的资产）；③ 核对 Draft Release `v0.2.3`（id `500786141`）内容与四个资产后手动 **Publish Release `v0.2.3`**；④ 核对公开下载 URL（`https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.3/<asset>`）与 `SHA256SUMS.txt` 哈希，在干净缓存下完成「下载并启用桌面悬浮岛」端到端下载/校验/启动验证；⑤ **历史版本不可变红线：** 绝不移动、删除或重推任何已公开 tag（含 `helper-v0.2.3`），绝不覆盖已公开 Release 资产，`v0.1.0` / `v0.1.1` / `v0.2.0` / `v0.2.1` / `v0.2.2` 的 tag 与 Release 保持不动。
>
> **v0.2.2 历史完成记录（已完成发布，保持不动）：** PR #35（分支 `release/v0.2.2-bump`，基于 `M_PR34` `cc3947f0bdb83f2835f4108fe4b4c159ca99771f`）已 squash 合入 `main` 得到 `4bf638105f13580f7155b586825ceb67f0ff885f`；annotated tag `v0.2.2`（tag 对象 `0ac94550794c178d6a684a365d6854215772d024`，解引用 `4bf63810…`）已打在发布提交上；Release `Agent Island v0.2.2`（id `498708779`，0 个上传资产）已于 2026-12-26T18:07:34Z 手动 **Publish**（`https://github.com/williamscohen/orca-agent-island/releases/tag/v0.2.2`），`v0.2.1` 公开 Helper 下载 URL 与 `SHA256SUMS.txt` 保持可用。未创建 `helper-v0.2.2` tag，未重建 Helper，未重新上传或覆盖任何已公开 Release 资产；以上均已完成并保持不动。
>
> **v0.2.0 已发布历史记录（保持不动）：** PR #27（Stage 1，`M1_v020 = 1ebeae0df864622f1224e143b772a31f68b47c65`）、`helper-v0.2.0`（tag 对象 `27d4df11ed5858d7d297dd9d2d0e4871bdc1741d`）Release workflow run `51885953197`（4/4 SUCCESS，创建 Draft Release `v0.2.0`，id `RE_kwDOWfmf284drn1Z`，4 个资产，`SHA256SUMS.txt` 311 字节）、PR #28（Stage 2，squash 合入 `main` 为 `M2_v020 = 200fbdff8dd00fc745f7bfaa54bb1c7d12f24450`，回填 `HELPER_SHA256['0.2.0']` 三平台真实摘要）、annotated tag `v0.2.0`（tag 对象 `0447ed7e8132d866978b124ebee4a5307e25db5f`，位于 `M2_v020`）与正式 Release `Agent Island v0.2.0`（publish 于 2026-12-26T03:32:36Z，`https://github.com/williamscohen/orca-agent-island/releases/tag/v0.2.0`）均已完成；`HELPER_SHA256['0.2.0']` 摘要与四个资产保持不可变。完整过程见下文 v0.2.0 完成清单。
>
> **v0.1.1 历史记录（原 Stage 1 回填完成时的状态；v0.1.1 后续已正式发布并保持不动，`v0.1.1` tag 位于 `a175b363009d58fe52a7e7edeb1ff368e7a5fdee`，发布流程已结束）：** 插件与 Helper 源码版本当时统一升级到 `0.1.1`（`orca-plugin.json`、`package.json`、`helper/Cargo.toml`、`helper/Cargo.lock` 本包条目、`src/helper-manifest.ts` 的 `HELPER_VERSION = '0.1.1'`）。`helper-v0.1.1` annotated tag（对象 `9669ccde56d0b8aa953510f6866187ca28563dd4`，message `Build Agent Island Helper v0.1.1`）推在 M1_v011 `96cb511ca6b445483a547be44504df11af96b599` 上；Release workflow run **`51750096278`** attempt 1 **4/4 SUCCESS** 构建并验证了三平台资产与 311 字节 `SHA256SUMS.txt`，四个资产已下载并在本地按 `SHA256SUMS.txt` 与 GitHub API `assets[].digest` 逐一核对一致。
>
> **draft Release `v0.1.1`（历史记录；该 Release 已在后续流程中 Publish，现为正式 Release `v0.1.1`，保持不动）：** Release id `497079063`、name `Agent Island v0.1.1`、tag_name `v0.1.1`、`draft=true`、`prerelease=false`、`target_commitish=main`、`created_at=2026-12-25T07:53:00Z`；draft URL 为 `https://github.com/williamscohen/orca-agent-island/releases/tag/untagged-905073a04d77b6780196`（Publish 后变为 `/releases/tag/v0.1.1`）。**远端未自动创建 `refs/tags/v0.1.1`**（`git ls-remote --tags origin 'refs/tags/v0.1.1*'` 为空，仅存在 `helper-v0.1.1`）。PR #4（分支 `release/v0.1.1-manifest-and-p2`，基于 M1_v011 `96cb511…`）已回填 `HELPER_SHA256['0.1.1']` 的三项真实摘要，并包含 v0.1.1 的 4 项 P2 收口（BotTracker PNG 品牌回退、`resolveAgentBrandToken` 长串守卫、`inferAgentKind` 常见词精确标题分离、真实 0.1.1 控制台截图与文档同步）；`helper/`、`package.json`、`package-lock.json`、`.github/workflows/` 相对 M1_v011 零 diff（`helper/` 树仍为 `7fce3dd9bbabcb1bd3a2da5a850cca1444a76ae7`）。`HELPER_SHA256['0.1.0']` 保留已发布 v0.1.0 的三项历史摘要不变；`HELPER_SHA256['0.1.1']` 已就绪，默认下载会从 v0.1.1 Release 下载、校验并缓存（显式空/畸形清单仍以 `manifest_placeholder` 拒绝）。
>
> **v0.1.1 历史 Stage 2 记录（已完成）：** 审阅并合并 PR #4 → 发布提交 M2_v011；将 annotated tag `v0.1.1` 打在 M2_v011 上（`release.yml` 仅 `helper-v*` 触发，**不会重建或覆盖 run `51750096278` 产出的资产**）；随后手动 **Publish** draft Release `v0.1.1`；Publish 后核对公开下载 URL 与 `SHA256SUMS.txt`，并在干净缓存下做「下载并启用桌面悬浮岛」端到端验证。
>
> **v0.1.0 历史状态（已正式发布，保持不动）：** Release workflow run `51713068677` 在 M1 `b8eba5034106b1c5ba754564bbab649dc8b2f312` 上构建并验证了三平台资产与 `SHA256SUMS.txt`；PR #2 合入 `main` 得到 M2 `cefb43b6fc9bf6417ddf6bcb95983c60fdf37d85`，回填摘要、商店资产并将 `release.yml` 触发解耦为 `helper-v*`。`v0.1.0` annotated tag 打在 M2 上，正式 GitHub Release `Agent Island v0.1.0`（tag `v0.1.0`）已发布三平台资产与 `SHA256SUMS.txt`。**已公开/已发布的 `v0.1.0` tag 与 Release 绝不移动、删除、重推或覆盖资产；不要修改/重跑 v0.1.0 Release workflow，也不要编辑或替换 run `51713068677` 产出的资产或已回填摘要。**
>
> **红线（v0.1.1 起各版本，含 v0.2.0、v0.2.1、v0.2.2、v0.2.3 与 v0.2.4）：** 绝不重推/移动已公开 tag，绝不覆盖已公开 Release 资产；`helper-v*` 只用于触发新版本构建，插件发布 tag `vX.Y.Z` 打在包含真实回填摘要与商店资源的发布提交上。**v0.2.2 复用已公开的 v0.2.1 Helper，不创建 `helper-v0.2.2` tag、不重建 Helper；v0.2.3 的 Helper 为新建版本，已在 `M1` 上打 `helper-v0.2.3` 触发全新构建（run `52285177376`，已发布 Release `v0.2.3`）；v0.2.4 的 Helper 为新建版本，已在 `M1_v024` 上打 `helper-v0.2.4` 触发全新构建（run `52459497647`，已发布 Release `v0.2.4`），不得复用或覆盖任何已公开资产。**

## 1. 平台与资产名

| 平台（`platform`） | 对应 Node 平台 | 构建目标（Rust target） | Release 资产名 |
| --- | --- | --- | --- |
| `win32-x64` | Windows x64 | `x86_64-pc-windows-msvc` | `orca-agent-island-helper-win32-x64.exe` |
| `darwin-arm64` | macOS Apple Silicon | `aarch64-apple-darwin` | `orca-agent-island-helper-darwin-arm64` |
| `darwin-x64` | macOS Intel | `x86_64-apple-darwin` | `orca-agent-island-helper-darwin-x64` |

**v0.2.7 当前版本（Stage 2 摘要已回填；Draft Release `v0.2.7` 尚未 Publish，`v0.2.7` tag 不存在；停在第 2 阶段合并前）：**

| 平台 | Release 资产 | 资产字节数 | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 704,000 | `2e3bdd67f5a0dfca05241969ecedf3883340a06375000edb8f7a66f1e7663d72` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 942,384 | `e1f08b61e07d8be80e3176ee5090dfff532e17fb90ec642552aa048db3287af9` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 978,768 | `120eae84ebec8cde1471cafcec97d72fc2983d6a77fa0b012e580aa1d8e824a5` |

v0.2.7 的 `SHA256SUMS.txt` 为 311 字节（SHA-256 `c35fd83e8aca03f880afb929cf53ea7c84af5c15ec815202d9bb14616ff86ee7`），由 Release workflow run `52687160913` 在 `M1_v027` `6c2b5baed41035e5d7ff2017fc6c9979d615bf83` 上生成，内容为三行 LF、`sha256sum` 两空格格式。Draft Release `v0.2.7`（id `503474779`）的四个资产已下载到仓库外临时目录，并与本地 SHA-256 重算、`SHA256SUMS.txt` 及 GitHub API `assets[].digest` 逐字节核验一致后回填到 `HELPER_SHA256['0.2.7']`：

```text
2e3bdd67f5a0dfca05241969ecedf3883340a06375000edb8f7a66f1e7663d72  orca-agent-island-helper-win32-x64.exe
e1f08b61e07d8be80e3176ee5090dfff532e17fb90ec642552aa048db3287af9  orca-agent-island-helper-darwin-arm64
120eae84ebec8cde1471cafcec97d72fc2983d6a77fa0b012e580aa1d8e824a5  orca-agent-island-helper-darwin-x64
```

Draft 资产对应的 staging URL 为 `https://github.com/williamscohen/orca-agent-island/releases/download/untagged-6cbaae8a269f26943a82/<asset>`；Publish 后将使用 `https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.7/<asset>`。

**v0.2.4 已发布历史版本（Stage 2 摘要已回填；Release `v0.2.4` 已发布、`v0.2.4` tag 已打；v0.2.5 / v0.2.6 原样复用同一 Helper；保持不动）：**

| 平台 | Release 资产 | 资产字节数 | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 704,000 | `76d6c90b5e63a07692bd7adf80751e60f89053c77bd35dac6c955682a8fd4a43` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 942,320 | `d57b2e8c610750f1565440ec41c3b688dd4646e059d4a836dbaf0e2d8000c9f4` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 978,704 | `143c15eb2ba7335b08a49eebabf205b524b9e37aaaaa6a1eb376f5b330af74e3` |

v0.2.4 的 `SHA256SUMS.txt` 为 311 字节（SHA-256 `de0777a25fa57c38eee0e3015d9fc3f6f24ff56775e30de335851e78a0804cd0`），由 Release workflow run `52459497647` 在 `M1_v024` `1c3cf7ba92a7a391ee70ca7fb28a0d5a0a9f2c83` 上生成，内容为三行 LF、`sha256sum` 两空格格式；Draft Release `v0.2.4`（id `501934080`）的四个资产已下载到仓库外临时目录本地重算，并与 `SHA256SUMS.txt` 及 GitHub API `assets[].digest` 逐字节核验一致后回填到 `HELPER_SHA256['0.2.4']`：

```text
76d6c90b5e63a07692bd7adf80751e60f89053c77bd35dac6c955682a8fd4a43  orca-agent-island-helper-win32-x64.exe
d57b2e8c610750f1565440ec41c3b688dd4646e059d4a836dbaf0e2d8000c9f4  orca-agent-island-helper-darwin-arm64
143c15eb2ba7335b08a49eebabf205b524b9e37aaaaa6a1eb376f5b330af74e3  orca-agent-island-helper-darwin-x64
```

v0.2.4 的下载地址（Release `v0.2.4` 已发布，公开可用；v0.2.5 / v0.2.6 复用同一 Helper 资产）：

- `https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.4/orca-agent-island-helper-win32-x64.exe`
- `https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.4/orca-agent-island-helper-darwin-arm64`
- `https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.4/orca-agent-island-helper-darwin-x64`
- `https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.4/SHA256SUMS.txt`

**v0.2.3 历史版本（Stage 2 已回填真实摘要；历史快照：当时 Draft Release 尚未 Publish，后续 PR #44 已合并并发布 `v0.2.3`；保持不动）：**

| 平台 | Release 资产 | 资产字节数 | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 679,424 | `01bd518ac2f0bca32fc46c642e16b2f5ae8007d6a84228dcab61f7e7914c9907` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 925,808 | `1bb8ac95a59ffe4f57e8b2a3f9298b49b0170202f8574d5db80aac3a3a8e1b4f` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 953,936 | `1be9bf6eee66b7cab7cbed33a696acccb02a04a5072748c07d849f2f4aeb370b` |

v0.2.3 的 `SHA256SUMS.txt` 为 311 字节（SHA-256 `e0c61635f5f8c7570ad3fab85120b81e2f3a3b02253c6a3eba5fc8f3cacdfa7c`），由 Release workflow run `52285177376` 在 `M1` `311f3f7b6051079d15d448dbccd6d43bd2034309` 上生成，内容为三行 LF、`sha256sum` 两空格格式；Draft Release `v0.2.3`（id `500786141`）的四个资产已下载到仓库外临时目录本地重算，并与 `SHA256SUMS.txt` 及 GitHub API `assets[].digest` 逐字节核验一致后回填到 `HELPER_SHA256['0.2.3']`：

```text
01bd518ac2f0bca32fc46c642e16b2f5ae8007d6a84228dcab61f7e7914c9907  orca-agent-island-helper-win32-x64.exe
1bb8ac95a59ffe4f57e8b2a3f9298b49b0170202f8574d5db80aac3a3a8e1b4f  orca-agent-island-helper-darwin-arm64
1be9bf6eee66b7cab7cbed33a696acccb02a04a5072748c07d849f2f4aeb370b  orca-agent-island-helper-darwin-x64
```

**v0.2.1 已发布版本（`HELPER_SHA256['0.2.1']` 已回填；v0.2.2 原样复用同一 Helper；Release `v0.2.1` 已正式发布且保持不动）：**

| 平台 | Release 资产 | 资产字节数 | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 673,280 | `7ab2e9f2d97a36284dc9683c97d1070f6a2f319c07db514f452bb668123c4964` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 908,960 | `025b830cda11cfcf070b4726fd26b2ca9b855ee8d0b525a14b12b320c5574085` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 933,008 | `486669b62903fe422d48e687b574557b25ac48725acceef28863b258dbf0f92e` |

v0.2.2 为纯插件侧轻量发布，复用 v0.2.1 Helper 二进制，**0 上传资产（未新增或覆盖任何 Release 资产）**；`HELPER_SHA256` 未新增 `0.2.2` 条目。v0.2.1 的四项资产与 `HELPER_SHA256['0.2.1']` 摘要保持不变。

**v0.2.0 已发布历史版本（保持不动；Release workflow run `51885953197`，已回填到 `HELPER_SHA256['0.2.0']`，已 Publish）：**

| 平台 | Release 资产 | 资产字节数 | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 671,232 | `e47e1e16c87c132ff7d0a708762de6bd8fe861bd131d389c575890e298c3c858` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 908,688 | `cb8a47a7321a28ffae76da204f984199a6e806184417561636c295a4e5e44c04` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 928,624 | `8eb168a900fe78cd3aefd59a77f521282237244a3f0d0bffbacf666e5e6ad6d3` |

**v0.1.1 历史版本（已发布，保持不动；Release workflow run `51750096278`，已回填到 `HELPER_SHA256['0.1.1']`）：**

| 平台 | Release 资产 | 资产字节数 | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 637,440 | `a7cd56b2a61e5e5da9f0094b1ed15b190b508777acd059e846f132a60f743ba0` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 875,584 | `e900211c82c86bcf47e238106101bdd09710fa9195ccb46041d634f2e7e84f5a` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 895,552 | `54d9590067236947b06e9a65445a05e1889f7cc5f75fe153f310d5cee712b1be` |

**v0.1.0 已发布历史（保持不动，保留在 `HELPER_SHA256['0.1.0']`）：**

| 平台 | Release 资产 | 资产字节数 | SHA-256 |
| --- | --- | ---: | --- |
| `win32-x64` | `orca-agent-island-helper-win32-x64.exe` | 622,080 | `e8b73a0575c43a033b39c2d8d85b631ed490f4f6e0496f7bcf4109302e702019` |
| `darwin-arm64` | `orca-agent-island-helper-darwin-arm64` | 859,072 | `be3a8bbf83a5df4e3b35264c1683712dc863e412cc284e8bbbb3437e4e2691bb` |
| `darwin-x64` | `orca-agent-island-helper-darwin-x64` | 879,040 | `114c0ae163d24d4a4dccd897651cb33e571c53685f73e03d19e1907100fce8a6` |

每个 Release 还必须附带一个校验和清单资产：

```
SHA256SUMS.txt
```

v0.1.1 的 `SHA256SUMS.txt` 为 311 字节（SHA-256 `0823074152f3d4e51af5336a83eb0f5fa6e24727530363e658a89ca8ca5ffe65`），内容为三行 LF、`sha256sum` 两空格格式：

```text
a7cd56b2a61e5e5da9f0094b1ed15b190b508777acd059e846f132a60f743ba0  orca-agent-island-helper-win32-x64.exe
e900211c82c86bcf47e238106101bdd09710fa9195ccb46041d634f2e7e84f5a  orca-agent-island-helper-darwin-arm64
54d9590067236947b06e9a65445a05e1889f7cc5f75fe153f310d5cee712b1be  orca-agent-island-helper-darwin-x64
```

v0.1.0 的 `SHA256SUMS.txt` 为 311 字节（SHA-256 `ecb17670ed912e40ee742988acd3001429ce23c3e002aac14a1ed1ee44ca2061`），内容为：

```text
e8b73a0575c43a033b39c2d8d85b631ed490f4f6e0496f7bcf4109302e702019  orca-agent-island-helper-win32-x64.exe
be3a8bbf83a5df4e3b35264c1683712dc863e412cc284e8bbbb3437e4e2691bb  orca-agent-island-helper-darwin-arm64
114c0ae163d24d4a4dccd897651cb33e571c53685f73e03d19e1907100fce8a6  orca-agent-island-helper-darwin-x64
```

v0.2.0 已发布历史的 `SHA256SUMS.txt` 为 311 字节（SHA-256 `1c181a2732e655545ac46fb311770ae5c51c166137e19df1f9d2324224f43585`），由 Release workflow run `51885953197` 生成，内容为三行 LF、`sha256sum` 两空格格式：

```text
e47e1e16c87c132ff7d0a708762de6bd8fe861bd131d389c575890e298c3c858  orca-agent-island-helper-win32-x64.exe
cb8a47a7321a28ffae76da204f984199a6e806184417561636c295a4e5e44c04  orca-agent-island-helper-darwin-arm64
8eb168a900fe78cd3aefd59a77f521282237244a3f0d0bffbacf666e5e6ad6d3  orca-agent-island-helper-darwin-x64
```

v0.2.1 的 `SHA256SUMS.txt` 为 311 字节（SHA-256 `5f9bdd205b7e1f7ba150af60129ec3e280fa2e8129bfbed2d7633761cf15d84c`），由 Release workflow run `51964063303` 生成，内容为三行 LF、`sha256sum` 两空格格式：

```text
7ab2e9f2d97a36284dc9683c97d1070f6a2f319c07db514f452bb668123c4964  orca-agent-island-helper-win32-x64.exe
025b830cda11cfcf070b4726fd26b2ca9b855ee8d0b525a14b12b320c5574085  orca-agent-island-helper-darwin-arm64
486669b62903fe422d48e687b574557b25ac48725acceef28863b258dbf0f92e  orca-agent-island-helper-darwin-x64
```

Release 由维护者发布后，下载地址固定为：

```
https://github.com/williamscohen/orca-agent-island/releases/download/v<HELPER_VERSION>/<asset>
```

例如 v0.2.1 的 Windows 资产（已由正式 Release `v0.2.1` 公开发布；v0.2.2 直接复用，不重新上传）：

```
https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.1/orca-agent-island-helper-win32-x64.exe
```

v0.2.3 的下载地址（历史快照：当时 Draft Release 尚未 Publish；后续 PR #44 已合并、`v0.2.3` tag 已打并已 Publish，以下 URL 现已公开可用）：

```
https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.3/orca-agent-island-helper-win32-x64.exe
```

v0.2.0 已发布历史下载地址（v0.1.1 与 v0.1.0 历史地址同样保留）：

```
https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.0/orca-agent-island-helper-win32-x64.exe
```

v0.1.1 历史下载地址：

```
https://github.com/williamscohen/orca-agent-island/releases/download/v0.1.1/orca-agent-island-helper-win32-x64.exe
```

`<HELPER_VERSION>` 与资产名定义在 `src/helper-manifest.ts`（`HELPER_VERSION`、`HELPER_ASSET_NAMES`、`helperDownloadUrl`、`HELPER_CHECKSUM_ASSET`）。`HELPER_VERSION` 与 `helper/Cargo.toml` 的 `version` 保持一致；通常 `orca-plugin.json` 与 `package.json` 的 `version` 与之一致，但纯插件侧发布（如 v0.2.2 复用 `'0.2.1'`，v0.2.5 / v0.2.6 复用 `'0.2.4'`）可仅升插件版本号并继续复用已公开的 `HELPER_VERSION` Helper 二进制。v0.2.3、v0.2.4 与 v0.2.7 均为插件与 Helper 同时升版的常规两阶段发布：当前 `HELPER_VERSION = '0.2.7'`，`helper/Cargo.toml` 与 `helper/Cargo.lock` 本包条目同步为 `0.2.7`。

## 2. 缓存位置与下载校验

校验通过后的 Helper 存放在插件目录之外的用户缓存目录，按版本隔离：

| 平台 | 缓存路径 |
| --- | --- |
| Windows | `%LOCALAPPDATA%\orca-agent-island\bin\<version>\<asset>` |
| macOS | `~/Library/Application Support/orca-agent-island/bin/<version>/<asset>` |

下载流程（`src/helper-manager.ts`）：

1. 校验内嵌 SHA-256 清单：空值或非 64 位十六进制（`normalizeDigest()` 会先 trim 并转小写）视为占位/非法，**直接报 `manifest_placeholder` 并拒绝**，不会发起任何网络请求；
2. 下载到同目录临时文件 `<asset>.part-<随机 hex>`（先检查 HTTP 状态、`Content-Length`、非空与大小上限）；
3. 对**磁盘上的临时文件**计算 SHA-256；
4. 与内嵌清单逐字符严格比较；
5. 不匹配：删除临时文件、报 `checksum_mismatch`、绝不移动或执行；
6. 匹配：原子地移动到最终缓存路径（Windows 如遇目标已存在则先删除再重命名；macOS 额外 `chmod 0o755`），然后才启动进程；
7. 每次 `detect()` 发现缓存文件时都会**重新计算哈希**，被篡改或损坏的缓存会被删除并报错。

本地验证已下载的 Release 资产：

```bash
# Linux / WSL / Git Bash（三个资产与 SHA256SUMS.txt 位于同一目录）
sha256sum -c SHA256SUMS.txt

# 仅验证单个资产
grep orca-agent-island-helper-win32-x64.exe SHA256SUMS.txt | sha256sum -c -

# macOS
shasum -a 256 -c SHA256SUMS.txt

# Windows PowerShell
Get-FileHash .\orca-agent-island-helper-win32-x64.exe -Algorithm SHA256
```

另外，用户可以在设置里填写 `helperBinaryPath` 指向本地构建的 Helper：自定义路径**优先于**下载与内嵌哈希（跳过网络与校验），若文件不存在或不可执行会给出明确错误。

## 3. Release 流程、v0.2.4 Stage 2 状态、v0.2.3 已发布历史、v0.2.2 轻量发布记录、v0.2.1 已发布状态与 v0.2.0 / v0.1.1 / v0.1.0 历史

Release workflow **只在向仓库推送 `helper-v*` tag 时触发**（`on.push.tags: ["helper-v*"]`），普通提交、PR、普通插件发布 tag `vX.Y.Z` 与 `ci.yml` 都不会触发它。权限遵循最小化原则：顶层 `permissions: contents: read`，仅 `release` 任务声明 `contents: write`（用于创建/更新 draft Release），三平台构建任务只读。

分阶段发版流程（v0.1.0、v0.1.1、v0.2.0、v0.2.1 均已按此流程完成发布；`v0.2.2` 为纯插件侧轻量修复发布，不重建 Helper，复用已公开的 `v0.2.1` Helper 二进制，不执行下方步骤 1 的 `helper-v*` 构建且已完成发布；v0.2.3 为两阶段发版，历史快照：Stage 1（PR #43）已合并得到 `M1 = 311f3f7b6051079d15d448dbccd6d43bd2034309`，已在 `M1` 打 `helper-v0.2.3` 触发 run `52285177376` 并生成 Draft Release `v0.2.3`（id `500786141`），Stage 2 PR（分支 `release/v0.2.3-stage2-checksums`，基于 `M1`）已回填 `HELPER_SHA256['0.2.3']`，后续 PR #44 已合并并完成步骤 2/3；v0.2.4 为两阶段发版，Stage 1（PR #50）已合并得到 `M1_v024 = 1c3cf7ba92a7a391ee70ca7fb28a0d5a0a9f2c83`，已在 `M1_v024` 打 `helper-v0.2.4` 触发 run `52459497647` 并生成、后续已发布为正式 Release `v0.2.4`（id `501934080`），步骤 1 已完成；Stage 2 PR（PR #53 已合入 `main` 为 `M2_v024 = d731a7dcd3cff41c9d7a7796a83f082e364c251b`）已回填 `HELPER_SHA256['0.2.4']`，Release `v0.2.4` 已发布）：

1. **推送 `helper-vX.Y.Z`**：触发三平台构建矩阵生成 Helper 二进制；`release` 任务下载全部 artifact、生成 `SHA256SUMS.txt` 并创建 draft Release `vX.Y.Z`（v0.2.4 已完成：`helper-v0.2.4` → run `52459497647` 4/4 SUCCESS → 已发布 Release `v0.2.4`；v0.2.3 已完成：`helper-v0.2.3` → run `52285177376` 4/4 SUCCESS → 已发布 Release `v0.2.3`；v0.2.1 对应 `helper-v0.2.1`；v0.2.0 对应 `helper-v0.2.0`；v0.1.1 对应 `helper-v0.1.1`；v0.2.2 为纯插件侧发布，无此步骤）。
2. **PR 回填并合入**：开 PR 回填 SHA-256 摘要与商店资源并合入 `main`（得到发布提交 `M`；v0.1.0 对应 `M2`）。
3. **打发布 tag 并发布**：将 annotated tag `vX.Y.Z` 打在发布提交 `M` 上；因为 Release workflow 仅触发于 `helper-v*`，在 `M` 上推送 `vX.Y.Z` 不触发重建/覆盖已验证资产；随后在 GitHub Release 页面 Publish Release `vX.Y.Z`（v0.1.0 的 tag/Release 已发布，勿再动）。
4. **社区目录收录**：以发布提交 `M` 收录插件（`releases.lock.json` 锁定含真实摘要与商店图片的完整发布提交；v0.1.0 已锁定到 `M2`）。

流程细节（供后续版本参考）：

1. **构建矩阵**（与 `ci.yml` 的 helper-build 相同）：
   - `windows-latest`：`cargo build --release --locked --manifest-path helper/Cargo.toml --target x86_64-pc-windows-msvc` → `orca-agent-island-helper-win32-x64.exe`
   - `macos-15-intel`：`--target aarch64-apple-darwin` → `orca-agent-island-helper-darwin-arm64`
   - `macos-15-intel`：`--target x86_64-apple-darwin` → `orca-agent-island-helper-darwin-x64`
   - macOS 二进制构建后执行 ad-hoc 签名：`codesign --force --sign - <binary>` 并 `codesign --verify --verbose=2 <binary>`（**不是** Developer ID 签名，也未公证）；
   - 每个任务把产物复制为 `dist-assets/<asset>` 并用 `actions/upload-artifact@v4` 上传。
2. **draft Release 任务**（`ubuntu-latest`）：
   - 下载全部 `helper-*` artifact 到 `dist-assets/`；
   - 在 `dist-assets/` 内按**固定顺序**生成 GNU 格式校验和：

     ```bash
     sha256sum \
       orca-agent-island-helper-win32-x64.exe \
       orca-agent-island-helper-darwin-arm64 \
       orca-agent-island-helper-darwin-x64 \
       > SHA256SUMS.txt
     ```

     文件内容应为三行 `<64位小写hex>  <资产名>`，顺序与上面一致；
   - `Create or update draft release` step（`shell: bash`，`set -euo pipefail`，`GH_TOKEN` 已配置）执行：
     - 从 `GITHUB_REF_NAME` 剥离 `helper-` 前缀：`RELEASE_TAG="${GITHUB_REF_NAME#helper-}"`（缺失 `helper-` 前缀同样拒绝）；
     - **严格 SemVer 2.0.0 校验**（`v` 前缀后）：

       ```bash
       SEMVER_TAG_RE='^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-((0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*)(\.(0|[1-9][0-9]*|[0-9]*[a-zA-Z-][0-9a-zA-Z-]*))*))?([+]([0-9a-zA-Z-]+(\.[0-9a-zA-Z-]+)*))?$'
       if [[ "$RELEASE_TAG" == "$GITHUB_REF_NAME" || ! "$RELEASE_TAG" =~ $SEMVER_TAG_RE ]]; then
         echo "::error::Invalid release tag after stripping helper- prefix: ${RELEASE_TAG}" >&2
         exit 1
       fi
       ```

       该正则遵循 SemVer 2.0.0 官方语法：主/次/修订号数字标识无前导零（`0` 除外）；可选预发布 `-alpha.1` 的点分标识中，纯数字标识无前导零，含字母/连字符的字母数字标识允许（如 `0a`、`01a`）；可选构建元数据 `+build.5` 接受但构建标识不受前导零限制。会拒绝 `v1.2.3.4`、`v01.2.3`、`v1.02.3`、`v1.2.03`、`v1.2.3-`、`v1.2.3-.`、`v1.2.3+`、`v1.2.3-01`、`v1.2.3-alpha.01`、`v1.2.3+build..5`、`v1.2.3+build_5` 等非法形式；接受 `v1.2.3`、`v0.0.0`、`v1.2.3-rc.1`、`v1.2.3+build.5`、`v1.2.3-rc.1+build.5` 等合法形式。注意 workflow 全局仅接受 `helper-v*` 触发，因此任何经此步骤的 tag 都必须先成功剥离 `helper-` 再通过该正则；
     - 用 `gh release view "$RELEASE_TAG" --json isDraft -q .isDraft` 查询已有 Release，并**明确区分 not found 与其它错误**（捕获 stdout、stderr 与退出码）：
       - 退出码 0 且 `IS_DRAFT == "true"`（仍是 draft）：仅执行 `gh release upload "$RELEASE_TAG" "${ASSETS[@]}" --clobber`；
       - 退出码 0 且 `IS_DRAFT != "true"`（已公开正式版）：输出 `::error::Release ${RELEASE_TAG} is already published; refusing to overwrite assets.` 并 `exit 1`，**绝不覆盖已公开资产**；
       - 退出码非 0 且 stderr 匹配 `release not found` 或 `HTTP 404`（Release 尚不存在）：执行 `gh release create "$RELEASE_TAG" "${ASSETS[@]}" --draft --target main --title "Agent Island ${RELEASE_TAG}" --generate-notes`；
       - 退出码非 0 且为其它错误（鉴权失败如 `HTTP 401: Bad credentials`、网络/DNS 错误、API 报错/空错误等）：输出 `::error::Failed to query release ${RELEASE_TAG} (exit N): <stderr>` 并 `exit 1`，不创建、不上传、不覆盖任何 Release。
3. **不会自动公开发布**：workflow 只创建/更新 draft 且拒绝覆盖已公开 Release；维护者确认资产完整后手动点击 Publish。

### v0.2.7 两阶段发布清单（插件 `0.2.7` + Helper `0.2.7`；Stage 2 停在合并前）

- [x] Stage 1 PR #62（分支 `release/v0.2.7-stage1-helper-bump`）已 squash 合入 `main` 得到 **`M1_v027 = 6c2b5baed41035e5d7ff2017fc6c9979d615bf83`**；PR CI run `52686601795` 与 `main` push CI run `52686869191` 均在 attempt 1 通过 7/7 jobs。
- [x] Stage 1 将插件与 Helper 版本标记同步为 `0.2.7`：`package.json`、`package-lock.json` 顶层与根包条目、`orca-plugin.json`、四语言顶栏副标题、`build.mjs` worker banner、`helper/Cargo.toml`、`helper/Cargo.lock` 本包条目、`helper/README.md`、`HELPER_VERSION` 与版本绑定的 Rust/TS 测试；新增空 `HELPER_SHA256['0.2.7']` 占位并重建 `dist/`。
- [x] Issue #58（PR #59，squash 合入 `03026d40900d8e0f041e02074aeccbab4aaf292e`）：macOS 固定画布使用 `IslandPanel: NSPanel` 子类覆写 `constrainFrameRect:toScreen:`，允许透明画布在边缘拖拽时越过可见屏幕边界；落定逻辑不变，胶囊最终仍齐平留在工作区。Issue #60（PR #61，squash 合入 `2e36439916939751b4504390b99c85c6cf3e9a1e`；合并前更新 head `66c735ad181f998da8d05c8a8aeb20dae6636f02`）：把每次成功 `worktree ps` 轮询得到的全部远程 Bot 首页 folder id 保存在仅用于跳转的索引中，隐藏首页也能补全 `workspaceId`，点击远程 Bot 头像/条目通过 `workspace.open` 在当前主窗口打开。两个 Issue 均已 `CLOSED / COMPLETED`；合并后的 `main` CI run `52684942490` 与 `52685592986` 均 attempt 1 通过 7/7。
- [x] 在干净 `M1_v027` 上创建并只推送一次 annotated tag `helper-v0.2.7`：tag 对象 `7b8492399d9040262f5dc97ad61cb4fb21a3de5d`，tagger 使用仓库现有 Owner 身份，message `Release Agent Island helper v0.2.7`，解引用 `M1_v027`。Release workflow run `52687160913` attempt 1 **4/4 SUCCESS**，创建 Draft Release `v0.2.7`（id `503474779`，`draft: true`、`prerelease: false`、`tag_name: v0.2.7`、`target_commitish: main`、`published_at: null`）。
- [x] Draft Release `v0.2.7` 的四个资产已下载到仓库外临时目录：`win32-x64` 704,000 字节 / `2e3bdd67f5a0dfca05241969ecedf3883340a06375000edb8f7a66f1e7663d72`；`darwin-arm64` 942,384 字节 / `e1f08b61e07d8be80e3176ee5090dfff532e17fb90ec642552aa048db3287af9`；`darwin-x64` 978,768 字节 / `120eae84ebec8cde1471cafcec97d72fc2983d6a77fa0b012e580aa1d8e824a5`；`SHA256SUMS.txt` 311 字节 / `c35fd83e8aca03f880afb929cf53ea7c84af5c15ec815202d9bb14616ff86ee7`。三个二进制与 `SHA256SUMS.txt` 均通过本地重算、`SHA256SUMS.txt` 三行 LF 格式及 GitHub API `assets[].digest` 四重校验；临时下载目录在本地与 PR 校验后删除。
- [x] Stage 2 分支 `release/v0.2.7-stage2-checksums` 基于 `M1_v027`：`HELPER_SHA256['0.2.7']` 回填三项已验证摘要，历史 `0.1.0` / `0.1.1` / `0.2.0` / `0.2.1` / `0.2.3` / `0.2.4` 条目逐字不变；默认清单测试恢复为 `manifestReady: true`，仍保留显式空/畸形清单的 `manifest_placeholder` 拒绝回归；`dist/` 已重建并内嵌真实摘要。
- [x] 文档同步：`README.md`、`README.zh-CN.md`、`docs/protocol.md` 与本节记录 v0.2.7 / Helper `0.2.7`、Issue #58 / #60 行为、Draft Release 与四重校验；当前测试规模为 24 个测试文件 / 929 个 Vitest 用例，Rust 单测 176 个（Windows 本地；Linux/macOS 由 CI 矩阵运行）。
- [x] 本地验证（Windows）：`npm run typecheck`、`npx vitest run`（24 个测试文件 / 929 个用例通过）、`node build.mjs` 两次重建确定性一致、`git diff --check`、`node scripts/validate-plugin.mjs`、`orca plugin validate .`、`node --check helper/src/ui/app.js`、`cargo fmt --all -- --check`、`cargo test --all-targets --locked`（176 个通过）。
- [x] 不变量：`git diff M1_v027 -- helper/ .github/workflows/` 为空；`orca-plugin.json` 的 7 项 capabilities 与 `M1_v027` 完全相同；历史 tag 与 Release 未移动或重写。
- [x] **停止点：** Stage 2 PR 未合并，未创建/推送 `v0.2.7` tag，Draft Release `v0.2.7` 未 Publish，Owner 的 Windows / Mac 官方 0.2.6 插件开发环境、设置与缓存均未改动。

### v0.2.6 纯插件侧功能发布清单（Issue #56；复用 v0.2.4 Helper，不发布新 Helper）

- [x] 只升插件版本 `0.2.5` → `0.2.6`：`package.json`、`package-lock.json` 顶层与根包条目、`orca-plugin.json`（`version`；`cover.alt` 仅说明沿用 v0.2.4 截图，不作为 0.2.6 版本标记）、控制台顶栏四语言副标题（`v0.2.6`）与 `build.mjs` 的 `WORKER_BANNER`；零依赖增删或升级，capabilities 保持 7 项不变。
- [x] 复用 v0.2.4 Helper：`HELPER_VERSION` 保持 `'0.2.4'`，`HELPER_SHA256['0.2.4']` 三平台真实摘要与历史摘要逐字不变；`helper/`（含 `Cargo.toml` / `Cargo.lock` / 源码 / README）、`src/helper-manifest.ts` 与 `.github/workflows/` 相对 `main` 零 diff；不创建 `helper-v0.2.6` tag。
- [x] Issue #56 重新下载 Helper：`HelperManager.redownload()` 先停止运行中的 Helper，只删除当前 `HELPER_VERSION` 缓存文件，再从该版本官方 Release 重新下载、校验 SHA-256 后写入缓存并启动；占位/缺失清单在删除与网络请求前拒绝；下载失败复用现有下载错误文案，缓存删除/进程停止失败有各自可读错误，旧文件已删除而下载失败时状态回到未安装并提供「下载并启用」入口；不下载其他版本、不跳过校验；下载/重下中按钮置灰并显示进度。
- [x] Issue #56 清理旧版本：`HelperManager.cleanOldVersions()` 只列出/删除 `bin` 缓存根目录下名称形如版本号、非符号链接且不等于当前 `HELPER_VERSION` 的文件夹（删除前再次确认当前版本不在列表），不跟随符号链接、不删除 `bin` 之外内容；无法删除的条目跳过并在结果中说明，不中断；返回已删除/跳过版本与释放字节数；自定义 `helperBinaryPath` 指向的文件不受影响，运行中的 Helper 不受影响。
- [x] 四语言文案（`en` / `zh-CN` / `ko` / `ja`）与面板 UI（`src/panel/render.ts`、`src/panel/main.ts`、`src/panel/format.ts`、`src/panel/styles.css`）同步。门禁整改补充：自定义/运行中路径保护改为 realpath + Windows/macOS 大小写不敏感比较并在删除每个版本文件夹前重新读取；旧进程未确认退出时中止；当前版本文件夹必须为缓存根目录内的真实目录；递归删除逐项 lstat/realpath 且符号链接越界时跳过整版；重下/下载/清理互斥并在面板置灰；`cache_delete_failed` 后改用只读探针探测缓存状态并清理 `readyAt`；缓存根目录读取失败返回错误；清理结果展示跳过文件与原因且全跳过时不显示占位；`formatBytes` 单位进位与 `removeSymlink` 平台参数化；第二轮门禁整改：清理/列表前先 lstat 缓存根目录并拒绝符号链接/目录联接根目录；下载/重下同步占位与 await 后复查；redownload 在每个 await 后复查运行/启动中进程与 customPath 变化；停止仅以真实 exit 事件确认（kill 抛错/子进程报错视为未确认并保留记录）；删除失败改用只读探针；detect/start 先做缓存目录安全检查；清理原因改为四语言错误码、受保护/跳过旧版本在列表标注；面板维护期间禁用路径控件与重启/下载按钮。第三轮门禁整改：缓存目录从可信基准逐级 realpath+lstat 检查并拒绝上级链接；启动同步占位/取消与检测复查；维护操作集合跟踪；停止失败按操作区分文案并保留来源/路径；启动/检测缓存文件 lstat 检查；已知限制写入 README；第四轮门禁整改：setCustomPath 立即失效旧就绪状态；start 使用 wasReady 前校验路径一致性并支持取消恢复；stop 等待启动结束；handleCustomPathChanged 等待维护与启动重试；tryStartIfAvailable 仅等待阻塞子进程退出并重试启动（不等待维护操作）；检测 customPath 一致性与悬挂链接拒绝；下载写入/替换前后复查 customPath 且替换后先 chmod 再中止；已知限制引导句与 cacheUnsafe/cacheDelete 文案同步；第五轮门禁整改：新增 activeBinaryPath 记录实际启动的子进程可执行文件路径，仅在确认子进程退出后清除；清理旧版本的异步/同步保护检查始终纳入 activeBinaryPath 并标记为 protected_running_path；stop_failed 保留原 source 与 binaryPath；并明确只有 handleCustomPathChanged 会等待维护操作结束，tryStartIfAvailable 不等待；回归测试补充至 24 个测试文件 / 919 个 Vitest 用例。
- [x] 单测：`test/helper-manager.test.ts` 新增重新下载成功/损坏恢复/下载失败回退/占位清单拒绝/自定义路径保护、清理保留当前版本且 Helper 继续运行/不跟随符号链接且不删 `bin` 外内容/跳过无法删除文件并报告/自定义路径不受影响等用例；`test/runtime.test.ts` 新增 `island.helper.redownload` 与 `island.helper.cleanup` 集成用例；`test/panel-render.test.ts` 新增按钮、旧版本列表、进度置灰、自定义路径、未安装入口与转义用例；版本绑定测试同步 `manifest.version === '0.2.6'` 与顶栏 `v0.2.6`。
- [x] 文档同步：`README.md`、`README.zh-CN.md`、`docs/helper-release.md`、`docs/protocol.md` 标注 v0.2.6 纯插件侧功能发布、Issue #56 行为与测试计数（24 个测试文件 / 919 个 Vitest 用例）。
- [x] `node build.mjs` 重建 `dist/` 且 `git diff --exit-code -- dist/` 退出码 0。
- [x] 本地验证（Windows）：`orca plugin types .`、`npm run typecheck`、`npx vitest run`（24 个测试文件 / 919 个用例通过）、`node build.mjs` + `git diff --exit-code -- dist/`、`node --check helper/src/ui/app.js`、`node scripts/validate-plugin.mjs`（`agent-island@0.2.6`，7 capabilities，0 external URLs，LF clean）、`orca plugin validate .`、`git diff --check`、变更文件 LF 检查均退出码 0。

### v0.2.5 纯插件侧修复发布清单（Issue #51；复用 v0.2.4 Helper，不发布新 Helper）

- [x] 只升插件版本 `0.2.4` → `0.2.5`：`package.json`、`package-lock.json` 顶层与根包条目、`orca-plugin.json`（`version`；`cover.alt` 仅说明沿用 v0.2.4 截图，不作为 0.2.5 版本标记）、控制台顶栏四语言副标题（`v0.2.5`）与 `build.mjs` 的 `WORKER_BANNER`；零依赖增删或升级，capabilities 保持 7 项，`workspace:write` 保持。
- [x] 复用 v0.2.4 Helper：`HELPER_VERSION` 保持 `'0.2.4'`，`HELPER_SHA256['0.2.4']` 三平台真实摘要与历史摘要逐字不变；`helper/`、`helper/Cargo.toml`、`helper/Cargo.lock`、`src/helper-manifest.ts`、`.github/workflows/` 相对 v0.2.4 零 diff；不创建 `helper-v0.2.5` tag。
- [x] Issue #51：`src/jump.ts` 的 `jumpRemoteBotChat` 在保留远程对话 best-effort 打开与存活窗口/主窗口工作区聚焦步骤后、`openBotWindow` 新窗口回退之前，新增「当 `target.workspaceId` 存在且宿主支持 `workspace.open` 时先聚焦主窗口（失败不阻断），再调用 `workspace.open { workspaceId }`」；成功记录 `workspace-open` 且不新开窗口，失败回退现有新窗口逻辑；本机 Bot 跳转不变。`src/main.ts` 新增 `remoteBotWorkspaceIdForTarget` / `withRemoteBotWorkspace`，匹配前先排除 `botId` 或 Bot 名冲突的候选（`botId` 相等即视为同一 Bot），双方都有 `environmentId` 时以其为准，缺少时比较环境名且区分大小写，再按 `chatId` → `botId` → Bot 名评分；把 RemoteTracker Bot 首页行的 folder `workspaceId` 带到 BotTracker 的远程 `bot_item` / `bot_chat` 目标（状态、`findAnyEntry` 与 Helper `open_bot_chat` 路径均生效）。
- [x] 单测：`test/jump.test.ts` 新增成功、宿主不支持、调用失败回退、`focusWindow` 失败不阻断、缺少 `workspaceId` 跳过、已有 Bot 窗口/主窗口命中不调用 `workspace.open`、焦点与打开同时失败回退、`openBotChat` 失败但 `workspace.open` 成功、en/ko/ja 本地化回退等用例；`test/remote-runtime.test.ts` 更新 `bot_item` 目标带 `workspaceId` 断言，并新增面板与 Helper 路径各覆盖 `bot_item` 与 RemoteTracker 首页行的 runtime 集成用例；版本绑定测试同步 `manifest.version === '0.2.5'` 与顶栏 `v0.2.5`。
- [x] 文档同步：`README.md`、`README.zh-CN.md`、`docs/helper-release.md`、`docs/protocol.md` 标注 v0.2.5 纯插件侧修复发布（复用 v0.2.4 Helper 与已回填摘要）、Issue #51 行为与已知局限、测试计数（24 个测试文件 / 840 个 Vitest 用例）。
- [x] `node build.mjs` 重建 `dist/` 且 `git diff --exit-code -- dist/` 退出码 0。
- [x] 本地验证（Windows）：`orca plugin types .`、`npm run typecheck`、`npx vitest run`（24 个测试文件 / 840 个用例通过）、`node build.mjs` + `git diff --exit-code -- dist/`、`node --check helper/src/ui/app.js`、`node scripts/validate-plugin.mjs`（`agent-island@0.2.5`，7 capabilities，0 external URLs，LF clean）、`orca plugin validate .`、`cargo fmt --all -- --check`、`cargo test --locked`、`git diff --check`、变更文件 LF 检查均退出码 0。

### v0.2.4 两阶段发版清单（Stage 1 已合并、Helper 构建与 Draft Release 已完成、Stage 2 摘要回填已通过 PR #53 合入、Release 已发布）

**Stage 1 已完成（PR #50 已 squash 合入 `main` 得到 `M1_v024 = 1c3cf7ba92a7a391ee70ca7fb28a0d5a0a9f2c83`，合并于 2026-12-29T05:47:43Z；原分支 `feat/v0.2.4-bot-island-click-expand`，基于 `main` `31b9ce1405fdf785c4a289a8f71eff7b57b8ca0d` = v0.2.3；Issue #45–#49 已自动关闭；`main` push CI run `52459198699` 7/7 jobs SUCCESS）**

- [x] 全部版本号升级到 `0.2.4`：`package.json`、`package-lock.json` 顶层与根包条目、`orca-plugin.json`（`version` 与 `cover.alt`，capabilities 保持 7 项不变）、`helper/Cargo.toml`、`helper/Cargo.lock` 本包条目、`helper/README.md`、`src/helper-manifest.ts` 的 `HELPER_VERSION = '0.2.4'`、控制台顶栏四语言副标题、`build.mjs` 的 `WORKER_BANNER`。
- [x] Stage 1 仅新增 `HELPER_SHA256['0.2.4']` 三个平台空字符串占位；历史 `0.1.0` / `0.1.1` / `0.2.0` / `0.2.1` / `0.2.3` 真实摘要逐字不变且就绪；不写入任何虚假摘要、run ID 或 Release ID。（三平台占位已在 Stage 2 回填为真实摘要。）
- [x] 文档同步：`README.md`、`README.zh-CN.md`、`docs/helper-release.md`、`docs/protocol.md`、`helper/README.md` 更新为 v0.2.4 Stage 1 状态与 #45–#49 行为说明；`docs/screenshots/*.png` 用虚构演示数据重新生成；`.github/workflows/` 零改动。
- [x] 本地验证：`orca plugin types .`、`npm run typecheck`、`node build.mjs`、`npx vitest run`（24 文件 / 821 用例）、`node --check helper/src/ui/app.js`、`cargo fmt --all -- --check`、`cargo test --locked`（176 用例）、`node scripts/validate-plugin.mjs`、`orca plugin validate .`（0 error / 0 warning，7 capabilities）、`git diff --check` 与 LF 检查。

**Helper 构建与 Release 已完成（Release `v0.2.4` 已发布，`v0.2.4` tag 已打）**

- [x] 在 `M1_v024` 上创建并推送 annotated tag `helper-v0.2.4`（tag 对象 `059d9157b88cafabf85d94afa27a1d2e041b064d`，message `Release Agent Island helper v0.2.4`，解引用 `M1_v024` `1c3cf7ba92a7a391ee70ca7fb28a0d5a0a9f2c83`），只推一次；发布阶段已创建 `v0.2.4` tag 并 Publish 为正式 Release `v0.2.4`。
- [x] `release.yml` run **`52459497647`**（event=push、headBranch `helper-v0.2.4`、headSha `1c3cf7ba…`）**4/4 jobs SUCCESS**（3 个 Build helper + Draft GitHub Release with checksums），创建 Draft Release `v0.2.4`（id `501934080`，name `Agent Island v0.2.4`、`tag_name: v0.2.4`、`draft: true`、`prerelease: false`、`target_commitish: main`、`published_at: null`、created_at `2026-12-29T05:54:01Z`、draft URL `https://github.com/williamscohen/orca-agent-island/releases/tag/untagged-5e808595678d564fc0d7`，4 个资产已上传且 `state: uploaded`）；**发布前历史状态：当时为 Draft 且未 Publish；后续 PR #53 合入 Stage 2 并已 Publish 为正式 `v0.2.4`。**
- [x] 四个 v0.2.4 资产已下载到仓库外临时目录并本地重算 SHA-256：三平台资产字节数与摘要见第 1 节表格；`SHA256SUMS.txt` 311 字节、纯 LF 3 行（0 个 CR）、SHA-256 `de0777a25fa57c38eee0e3015d9fc3f6f24ff56775e30de335851e78a0804cd0`；本地重算 ↔ `SHA256SUMS.txt` ↔ GitHub API `assets[].digest` 三方一致；临时目录已删除。

**Stage 2 已完成并合入（PR #53 → `M2_v024 = d731a7dcd3cff41c9d7a7796a83f082e364c251b`）**

- [x] 回填 `HELPER_SHA256['0.2.4']` 三项真实摘要（`win32-x64` `76d6c90b5e63a07692bd7adf80751e60f89053c77bd35dac6c955682a8fd4a43`、`darwin-arm64` `d57b2e8c610750f1565440ec41c3b688dd4646e059d4a836dbaf0e2d8000c9f4`、`darwin-x64` `143c15eb2ba7335b08a49eebabf205b524b9e37aaaaa6a1eb376f5b330af74e3`），`HELPER_VERSION` 仍为 `'0.2.4'`、版本号仍为 `0.2.4`；历史 `0.1.0` / `0.1.1` / `0.2.0` / `0.2.1` / `0.2.3` 摘要逐字保留且就绪。
- [x] 测试更新：`test/helper-manifest.test.ts` 断言 `0.2.4` 三项与 `SHA256SUMS.txt` 逐字符一致且 `digestFor` / `isDigestReady` 为真、下载 URL 指向 `v0.2.4`、缓存路径为 `.../0.2.4/...`，保留历史摘要就绪断言与注入空/63–65 位/非 hex/`sha256:` 前缀/null 等畸形摘要返回 `null` 的拒绝用例；`test/helper-manager.test.ts` 更新默认清单断言（`manifestReady: true`、当前平台真实摘要、默认 `detect()` 离线空闲、默认下载指向 v0.2.4 Release URL 且字节不匹配以 `checksum_mismatch` 拒绝而不启动进程），并保留显式注入空/畸形清单触发 `manifest_placeholder`、不发起网络请求/不启动进程的回归与 `readyManifest()` 完整下载/校验/缓存/启动链路测试。
- [x] `npx vitest run` 全量通过（24 个测试文件 / 821 个用例）；`dist/` 重建且提交后再次构建零 diff、`dist/main.mjs` 内嵌 3 个 `0.2.4` 真实摘要且无空占位。
- [x] 文档同步：`docs/helper-release.md`、`README.md`、`README.zh-CN.md` 更新 v0.2.4 状态、摘要、Draft Release 与后续步骤；`docs/screenshots/`（沿用 Stage 1 重绘）与 `.github/workflows/` 保持不动。
- [x] 不变量：`git diff --exit-code 1c3cf7ba92a7a391ee70ca7fb28a0d5a0a9f2c83..HEAD -- helper/ package.json package-lock.json orca-plugin.json .github/workflows/` 退出码 0；`helper-v0.2.4` 仍指向 `059d9157…`；发布完成后 `refs/tags/v0.2.4` 已打、Release `v0.2.4` 已发布（历史资产未改动）。

**发布后续步骤（由协调者/维护者执行；已完成发布，历史保持不动）**

- [x] Stage 2 已通过 PR #53 合入 `main` 得 `M2_v024 = d731a7dcd3cff41c9d7a7796a83f082e364c251b`；`main` push CI 7/7 绿。
- [x] `v0.2.4` tag 已打在发布提交上（`release.yml` 仅由 `helper-v*` 触发，不会重建或覆盖 run `52459497647` 已验证的资产）。
- [x] Release `v0.2.4`（id `501934080`，4 个资产）已手动 **Publish**；公开下载 URL（`https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.4/<asset>`）与 `SHA256SUMS.txt` 哈希已核对，并在干净缓存下完成端到端「下载并启用桌面悬浮岛」验证。
- [x] 已发布 `v0.1.0`、`v0.1.1`、`v0.2.0`、`v0.2.1`、`v0.2.2`、`v0.2.3`、`v0.2.4` 的 tag / Release 与 `helper-v0.1.1`、`helper-v0.2.0`、`helper-v0.2.1`、`helper-v0.2.3`、`helper-v0.2.4` tag 保持不可变；绝不移动 / 删除 / 重推已公开 tag，绝不覆盖已公开 Release 资产。

### v0.2.3 两阶段发版清单（历史快照：Stage 1 与 Helper 构建已完成；当时 Stage 2 摘要回填 PR 停在合并前，后续 PR #44 已合并、`v0.2.3` 已发布）

**基线（已完成并保持）**

- [x] PR #40 已合入 `main` 得到 **`e36b33153fa0ed8eb743f04f3d03855ac4ff936e`**（整合社区 PR #36 / #37 并保留原作者署名：控制台面板分区折叠与实时摘要、Helper 生命周期与正常重启不再误报异常、macOS 固定画布零闪屏平滑悬浮岛、透明区点击穿透、跨朝向拖拽释放一致、问题气泡 3 行截断；Issue #38 / #39 已关闭）。
- [x] PR #41 / #42 以 `merge -s ours` 对齐祖先关系（树内容零差异），社区 PR #36 / #37 在 GitHub 上显示为 MERGED；最新 `main` 为 **`7d0fd2889f637d3d86a8c1ad57f3172bb68ad8a3`**（与 `e36b3315…` 逐字节一致），`main` push CI run **`52280551822`** 7/7 jobs SUCCESS。

**Stage 1 已完成（PR #43 已 squash 合入 `main` 得到 `M1 = 311f3f7b6051079d15d448dbccd6d43bd2034309`，合并于 2026-12-28T11:26:02Z；原分支 `release/v0.2.3-stage1-prep`，基于 `7d0fd288…`；`main` push CI run `52285132647` 7/7 jobs SUCCESS）**

- [x] 全部版本号升级到 `0.2.3`：`package.json`、`package-lock.json` 顶层与根包条目（未改动任何依赖版本或 integrity）、`orca-plugin.json`（`version` 与 `cover.alt`；`capabilities` 零改动）、`helper/Cargo.toml`、`helper/Cargo.lock` 本包 `orca-agent-island-helper` 条目（第三方依赖条目零改动）、`src/helper-manifest.ts` 的 `HELPER_VERSION = '0.2.3'`、控制台顶栏四语言副标题（`v0.2.3 · 协议 v{version}`）、`build.mjs` 的 `WORKER_BANNER` 仅版本字符串 1 行、`helper/README.md` crate 版本；无新增第三方依赖。
- [x] Stage 1 仅新增 `HELPER_SHA256['0.2.3']` 三个平台空字符串占位，保留 `HELPER_SHA256['0.2.1']`、`['0.2.0']`、`['0.1.1']` 与 `['0.1.0']` 历史真实摘要逐字不变且 `digestFor()` / `isDigestReady()` 为真；不写入任何虚假摘要、run ID 或 Release ID。（三平台占位已在 Stage 2 回填为真实摘要。）
- [x] 测试更新：`test/helper-manifest.test.ts` 断言 `HELPER_VERSION = '0.2.3'`、`HELPER_SHA256['0.2.3']` 为空占位且未就绪、历史 `0.1.0` / `0.1.1` / `0.2.0` / `0.2.1` 摘要保持就绪、默认下载 URL 与缓存路径指向 `0.2.3`；`test/helper-manager.test.ts` 验证默认 `0.2.3` 占位清单在 detect 时 `manifestReady: false`、在下载前以 `manifest_placeholder` 拒绝且不发起网络请求或启动进程，并保留显式注入空/畸形清单回归；其余绑定当前版本的夹具统一更新为 `0.2.3`；`helper/src/protocol.rs` 仅适配 `ready_message_shape_is_stable` 测试断言中的版本字面量（协议逻辑零改动）；`test/panel-render.test.ts` 断言顶栏副标题含 `v0.2.3`；`test/settings.test.ts` 断言 `manifest.version === '0.2.3'`。
- [x] 文档同步：`README.md`、`README.zh-CN.md`、`docs/helper-release.md` 标注 v0.2.3 Stage 1 准备状态、v0.2.3 亮点（控制台分区折叠与实时摘要、Helper 正常重启不再误报、macOS 固定画布零闪屏 / 平滑过渡 / 透明区点击穿透 / 跨朝向拖拽释放稳定 / 问题气泡 3 行截断）与历史记录（v0.2.2 纯插件发布复用 v0.2.1 Helper、0 上传资产；v0.2.1 等已发布资产与摘要保持不动），测试规模更新为 23 个测试文件 / 768 个 Vitest 用例与 179 个 Rust 单测（Windows/Linux；macOS 182 个）；`docs/protocol.md` 更新 `ready` 示例 `helperVersion` 为 `0.2.3`，补充 WebView IPC `reduced_motion` / `frame_applied` 与原生 JS 桥接 `setPhase` / `setSlots` 说明；`docs/screenshots/*.png` 与 `.github/workflows/*` 保持不动。
- [x] `node build.mjs` 重建 `dist/` 并在提交后再次构建确认 `git diff --exit-code -- dist/` 退出码 0；`dist/main.mjs` 首行 banner 为 `Agent Island v0.2.3`。
- [x] 本地验证（Windows）：`npm ci`、`npm run types`、`npx tsc --noEmit`、`npx vitest run`（23 个测试文件 / 768 个用例通过）、`node build.mjs` + 二次构建无 diff、`cargo fmt --all -- --check`、`cargo test --locked`（179 个通过）、`node scripts/validate-plugin.mjs`、`orca plugin validate .`、`git diff --check`、变更文件 LF 检查均退出码 0。

**Helper 构建与 Draft Release 已完成（历史快照：当时未 Publish；后续已发布 `v0.2.3`）**

- [x] 在 `M1` 上创建并推送 annotated tag `helper-v0.2.3`（tag 对象 `88bc49b4bcbfe6d92bfc5fcbeb4dc105ff5382f8`，message `Build Agent Island Helper v0.2.3`，解引用 `M1` `311f3f7b6051079d15d448dbccd6d43bd2034309`）；当时 `refs/tags/v0.2.3` 尚未创建（后续已创建并 Publish 为正式 `v0.2.3`）。
- [x] `release.yml` run **`52285177376`**（event=push、headSha `311f3f7b…`）**4/4 jobs SUCCESS**（3 个 Build helper + Draft GitHub Release with checksums），创建 Draft Release `v0.2.3`（id `500786141`，name `Agent Island v0.2.3`、`tag_name: v0.2.3`、`draft: true`、`prerelease: false`、`target_commitish: main`、created_at `2026-12-28T11:42:38Z`、draft URL `https://github.com/williamscohen/orca-agent-island/releases/tag/untagged-c4d33cfc00ca8e71889a`，4 个资产已上传）；**历史快照：当时仍为 Draft、未 Publish；后续已 Publish 为正式 `v0.2.3`。**
- [x] 四个 v0.2.3 资产已下载到仓库外临时目录并本地重算 SHA-256：三平台资产字节数与摘要见第 1 节表格；`SHA256SUMS.txt` 311 字节、纯 LF 3 行、SHA-256 `e0c61635f5f8c7570ad3fab85120b81e2f3a3b02253c6a3eba5fc8f3cacdfa7c`；本地重算 ↔ `SHA256SUMS.txt` ↔ GitHub API `assets[].digest` 三方一致。

**Stage 2 已完成（历史快照：分支 `release/v0.2.3-stage2-checksums`，基于 `M1`；当时 PR 停在合并前，后续 PR #44 已合并、`v0.2.3` 已发布）**

- [x] 回填 `HELPER_SHA256['0.2.3']` 三项真实摘要（`win32-x64`、`darwin-arm64`、`darwin-x64`），`HELPER_VERSION` 仍为 `'0.2.3'`、版本号仍为 `0.2.3`；历史 `0.1.0` / `0.1.1` / `0.2.0` / `0.2.1` 摘要逐字保留且就绪。
- [x] 测试更新：`test/helper-manifest.test.ts` 断言 `0.2.3` 三项与 `SHA256SUMS.txt` 逐字符一致且 `digestFor` / `isDigestReady` 为真、下载 URL 指向 `v0.2.3`、缓存路径为 `.../0.2.3/...`，保留历史摘要就绪断言与注入空/63–65 位/非 hex/`sha256:` 前缀/null 等畸形摘要返回 `null` 的拒绝用例；`test/helper-manager.test.ts` 更新默认清单断言（`manifestReady: true`、当前平台真实摘要、默认 `detect()` 离线空闲、默认下载指向 v0.2.3 Release URL 且字节不匹配以 `checksum_mismatch` 拒绝而不启动进程），并保留显式注入空/畸形清单触发 `manifest_placeholder`、不发起网络请求/不启动进程的回归与 `readyManifest()` 完整下载/校验/缓存/启动链路测试。
- [x] `npx vitest run` 全量通过（23 个测试文件 / 768 个用例）；`dist/` 重建且提交后再次构建零 diff、`dist/main.mjs` 内嵌 3 个 `0.2.3` 真实摘要且无空占位。
- [x] 文档同步：`docs/protocol.md` 修正 WebView IPC 多余字段说明（已知消息多余字段忽略并继续解析已知字段，仅超 8 KiB、非 JSON、非对象、未知 `type` 或已知字段类型不符才返回 `Ignore`）；`docs/helper-release.md`、`README.md`、`README.zh-CN.md` 更新 v0.2.3 状态、摘要、Draft Release 与后续步骤，并把 v0.2.2 残留待办归档为历史完成记录；`docs/screenshots/` 与 `.github/workflows/` 保持不动。
- [x] 不变量：`git diff --exit-code 311f3f7b6051079d15d448dbccd6d43bd2034309..HEAD -- helper/ package.json package-lock.json orca-plugin.json .github/workflows/` 退出码 0；历史快照当时远端 `refs/tags/v0.2.3` 不存在、`helper-v0.2.3` 仍指向 `88bc49b4…`、Draft Release `v0.2.3` 仍为 draft（后续已 Publish 且资产保持不变）。

**Stage 2 剩余步骤（历史快照：由协调者/维护者执行；本 PR 当时停在合并前，后续 PR #44 已合并并发布 `v0.2.3`）**

- [x] Stage 2 已通过 PR #44 合入 `main` 得 `M2 = 31b9ce1405fdf785c4a289a8f71eff7b57b8ca0d`；`main` push CI 7/7 绿。
- [x] 在 `M2` 上打 annotated tag `v0.2.3`（`release.yml` 仅由 `helper-v*` 触发，不会重建或覆盖 run `52285177376` 已验证的资产）。
- [x] 核对 Release `v0.2.3`（id `500786141`）内容与四个资产后已手动 **Publish**；公开下载 URL（`https://github.com/williamscohen/orca-agent-island/releases/download/v0.2.3/<asset>`）与 `SHA256SUMS.txt` 哈希可核对，并在干净缓存下完成端到端「下载并启用桌面悬浮岛」验证。
- [x] 保留已发布 `v0.1.0`、`v0.1.1`、`v0.2.0`、`v0.2.1`、`v0.2.2` 的 tag / Release 与 `helper-v0.1.0`、`helper-v0.1.1`、`helper-v0.2.0`、`helper-v0.2.1`、`helper-v0.2.3` tag 不可变；绝不移动 / 删除 / 重推已公开 tag，绝不覆盖已公开 Release 资产。

### v0.2.2 轻量发布完成记录（纯插件侧修复发布，复用已公开的 v0.2.1 Helper；已完成发布，保持不动）

**合并前置（已完成）**

- [x] PR #34 以 squash 方式合入 `main` 得到 **`M_PR34 = cc3947f0bdb83f2835f4108fe4b4c159ca99771f`**（subject 含 `(#34)`，正文 `Fixes #33`）；Issue #33 自动关闭（state `CLOSED`，stateReason `COMPLETED`）。
- [x] `main` push CI run **`51981968345`** **7/7 jobs SUCCESS**（绑定 `M_PR34`）。

**升版 PR 已完成并发布（分支 `release/v0.2.2-bump`，基于 `M_PR34`）**

- [x] 仅升插件版本号 `0.2.1` → `0.2.2`：`package.json`、`package-lock.json` 顶层与根包条目、`orca-plugin.json`（`version` 与 `cover.alt`）、控制台顶栏四语言副标题（`v0.2.2`）与 Worker 构建 banner；零依赖增删或升级。
- [x] 复用已公开的 `v0.2.1` Helper：`HELPER_VERSION` 保持 `'0.2.1'`，`HELPER_SHA256` 不变；`helper/`、`src/helper-manifest.ts`、`.github/workflows/`、`docs/screenshots/` 相对 `M_PR34` 零 diff；不创建 `helper-v0.2.2` tag。
- [x] 版本绑定测试同步：`test/settings.test.ts` 断言 `manifest.version === '0.2.2'`；`test/panel-render.test.ts` 断言顶栏副标题含 `v0.2.2`；`test/helper-manifest.test.ts` 保持断言 `HELPER_VERSION === '0.2.1'` 及 `0.2.1` 摘要就绪。
- [x] 文档同步：`README.md`、`README.zh-CN.md`、`docs/helper-release.md` 与 `docs/protocol.md` 标注 v0.2.2 纯插件侧修复发布、复用已公开 v0.2.1 Helper（老用户升级免重下，新用户从 `v0.2.1` Release 下载校验）、v0.2.1 已发布历史与测试计数（22 个测试文件 / 725 个 Vitest 用例；159 个 Rust 单测）。
- [x] `node build.mjs` 重建 `dist/` 且 `git diff --exit-code -- dist/` 退出码 0。
- [x] 本地验证（Windows）：`npm run typecheck`、`orca plugin types .`、`npx vitest run`（22 个测试文件 / 725 个用例通过）、`node scripts/validate-plugin.mjs`（`agent-island@0.2.2`，7 capabilities，0 external URLs，LF clean）、`orca plugin validate .`、`git diff --check` 均退出码 0。

**发布结果（已完成；历史保持不变）**

- [x] PR #35（分支 `release/v0.2.2-bump`）已以 squash 方式合入 `main`，得到发布提交 `4bf638105f13580f7155b586825ceb67f0ff885f`（subject 含 `(#35)`）。
- [x] annotated tag `v0.2.2`（tag 对象 `0ac94550794c178d6a684a365d6854215772d024`，message `Release Agent Island v0.2.2`，解引用 `4bf63810…`）已打在发布提交上；未创建或推送 `helper-v0.2.2` tag（`release.yml` 仅由 `helper-v*` 触发，不会且不应重建/覆盖 run `51964063303` 产出的 v0.2.1 资产）。
- [x] Release `Agent Island v0.2.2`（id `498708779`，tag `v0.2.2`，`draft: false`、`prerelease: false`、0 个上传资产）已于 2026-12-26T18:07:34Z 手动 **Publish**（`https://github.com/williamscohen/orca-agent-island/releases/tag/v0.2.2`）。
- [x] 保留已发布 `v0.1.0`、`v0.1.1`、`v0.2.0`、`v0.2.1` tag/Release 与 `helper-v0.1.0`、`helper-v0.1.1`、`helper-v0.2.0`、`helper-v0.2.1` tag 不可变；绝不重推/移动已公开 tag，绝不覆盖已公开 Release 资产。
- [x] 已核对 `v0.2.1` 公开下载 URL 与 `SHA256SUMS.txt` 哈希；老用户从 v0.2.1 升级到 v0.2.2 复用已有缓存无需重下，新用户从 `v0.2.1` Release 下载校验后启动。

### v0.2.1 完成清单（已全部完成并正式发布，保持不动）

**合并前置（已完成）**

- [x] PR #30 以 squash 方式合入 `main` 得到 **`c4de020e6a0d93fd4fc29859ecbdb12cdd5ab0e3`**（`Fixes #29`、`Refs #24, #25`，保留 `Co-authored-by: Pr1p` 与 `Co-authored-by: YuLinXi` 两条署名）；Issue #29 自动关闭；`main` push CI run **`51961174684`** **7/7 jobs SUCCESS**。
- [x] PR #24 与 PR #25 已分别致谢并附合并链接关闭（改动已整合进 `main` 并随 `v0.2.1` 发布）。

**Stage 1 已完成（已通过 PR #31 squash 合入 `main` 得到 `M1_v021 = c8f73ccb9b27ec452aadb9c76b48f8d281ee5ca0`，parent `c4de020e6a0d93fd4fc29859ecbdb12cdd5ab0e3`；`main` push CI run `51963794662` 7/7 SUCCESS）**

- [x] 全部版本号升级到 `0.2.1`：`package.json`、`package-lock.json` 顶层与根包条目、`orca-plugin.json`（`version` 与 `cover.alt`）、`helper/Cargo.toml`、`helper/Cargo.lock` 本包条目、`src/helper-manifest.ts` 的 `HELPER_VERSION = '0.2.1'`、控制台顶栏四语言副标题（`v0.2.1 · 协议 v{version}`）与构建 banner；无新增第三方依赖。
- [x] Stage 1 仅新增 `HELPER_SHA256['0.2.1']` 三个平台空字符串占位，保留 `HELPER_SHA256['0.2.0']`、`HELPER_SHA256['0.1.1']` 与 `HELPER_SHA256['0.1.0']` 历史真实摘要且 `digestFor()` / `isDigestReady()` 为真；不写入任何虚假摘要、run ID 或 Release ID。
- [x] 测试更新：`test/helper-manifest.test.ts` 断言 `HELPER_VERSION = '0.2.1'`、`HELPER_SHA256['0.2.1']` 为空占位且未就绪、历史 `0.1.0` / `0.1.1` / `0.2.0` 摘要保持就绪、默认下载 URL 与缓存路径指向 `0.2.1`；`test/helper-manager.test.ts` 验证默认 `0.2.1` 占位清单在 detect 时 `manifestReady: false`、在下载前以 `manifest_placeholder` 拒绝且不发起网络请求或启动进程，并保留显式注入空/畸形清单回归；其余绑定当前版本的夹具统一更新为 `0.2.1`。
- [x] 文档同步：`README.md`、`README.zh-CN.md`、`docs/helper-release.md` 标注 v0.2.1 Stage 1 准备状态与 v0.2.0 已发布历史，测试规模更新为 22 个测试文件 / 695 个 Vitest 用例与 159 个 Rust 单测；`docs/protocol.md` 示例 `helperVersion` 更新为 `0.2.1`；`helper/README.md` 对齐 crate 版本与 Windows 拖拽定时器 `8 ms` 文案；`docs/screenshots/*.png` 与 `.github/workflows/*` 保持不动。
- [x] 本地验证（Windows）：`orca plugin types .`、`npm run typecheck`、`npx vitest run`（22 个测试文件 / 695 个用例通过）、`node build.mjs` + `git diff --exit-code -- dist/`（重建后为空）、`node --check helper/src/ui/app.js`、`node scripts/validate-plugin.mjs`、`orca plugin validate .`、`cargo fmt --all -- --check`、`cargo test --locked`（159 个通过）、`git diff --check`、变更文件 LF 检查。

**Stage 2 已完成（PR #32：摘要回填、测试更新与文档同步）**

- [x] `helper-v0.2.1` annotated tag（tag 对象 `1ed79d911b96da62ccd284364f4b88866d8bbc64`，message `Build Agent Island helper v0.2.1`，解引用 `c8f73ccb…`）触发 Release workflow run **`51964063303`** **4/4 jobs SUCCESS**，并创建 Draft Release `v0.2.1`（id `RE_kwDOWfmf284dtv5P`、databaseId `498531919`、name `Agent Island v0.2.1`、`tag_name: v0.2.1`、`isDraft: true`、`prerelease: false`、`target_commitish: main`、draft URL `https://github.com/williamscohen/orca-agent-island/releases/tag/untagged-530970b1bcac10ba8849`，共 4 个资产）。
- [x] 四个 v0.2.1 资产重新下载到仓库外临时目录核对：`SHA256SUMS.txt` 311 字节、SHA-256 `5f9bdd205b7e1f7ba150af60129ec3e280fa2e8129bfbed2d7633761cf15d84c`（3 行 LF、0 个 CR），三平台资产字节数与 SHA-256（见第 1 节表格与第 4 节清单）与 `SHA256SUMS.txt` 及 GitHub API `assets[].digest` 逐字节一致；临时目录已删除。
- [x] 回填 `HELPER_SHA256['0.2.1']` 三项真实摘要（`0.2.0` / `0.1.1` / `0.1.0` 原样保留），`HELPER_VERSION` 仍为 `'0.2.1'`、版本号保持 `0.2.1`；`test/helper-manifest.test.ts` 断言 `0.2.1` 三项与 `SHA256SUMS.txt` 逐字符一致且就绪、历史 `0.1.0` / `0.1.1` / `0.2.0` 摘要不变；`test/helper-manager.test.ts` 更新默认清单断言（`manifestReady: true`、真实摘要、默认下载指向 v0.2.1 Release URL、字节不匹配以 `checksum_mismatch` 拒绝且不启动进程），并保留显式注入空/畸形清单（`''`、`not-hex`、63/65 位、`sha256:` 前缀）触发 `manifest_placeholder` 且不发起网络请求/不启动进程的回归；`test/runtime.test.ts` 以显式注入占位清单继续覆盖 `manifest_placeholder` 路径。
- [x] 文档同步：`README.md`、`README.zh-CN.md`、`docs/protocol.md` 与 `docs/helper-release.md` 更新 v0.2.1 摘要就绪、资产字节数、run `51964063303`、Draft Release 状态、Stage 2 待办与测试计数（22 个测试文件 / 696 个 Vitest 用例；159 个 Rust 单测）。
- [x] 本地验证（Windows）：`orca plugin types .`、`npm run typecheck`、`npx vitest run`（22 个测试文件 / 696 个用例通过）、`node build.mjs` + `git diff --exit-code -- dist/`（重建后为空）、`node --check helper/src/ui/app.js`、`node scripts/validate-plugin.mjs`、`orca plugin validate .`、`cargo fmt --all -- --check`、`cargo test --locked`（159 个通过）、`git diff --check`、变更文件 LF 检查；`git diff --exit-code c8f73ccb9b27ec452aadb9c76b48f8d281ee5ca0..HEAD -- helper/` exit 0；`docs/screenshots/*.png` 与 `.github/workflows/*` 零 diff。

**发布记录（已完成；历史保持不变）**

- [x] PR #32（分支 `release/v0.2.1-stage2-checksums`，基于 `M1_v021`）已以 squash 方式合入 `main`，得到 `M2_v021 = a97f6844ed7163b2c46ed9b9d7534826551959b5`。
- [x] annotated tag `v0.2.1`（tag 对象 `a969265e205528eaf492ffe4f5d3ab3e93ce4d3c`，解引用 `M2_v021`）已打在 `M2_v021` 上；Release `Agent Island v0.2.1`（id `RE_kwDOWfmf284dtv5P`）已手动 **Publish**（`publishedAt = 2026-12-26T15:49:17Z`，`isDraft = false`，`https://github.com/williamscohen/orca-agent-island/releases/tag/v0.2.1`），4 个资产保持不可变。
- [x] 保留已发布 `v0.1.0`、`v0.1.1`、`v0.2.0`、`v0.2.1` tag/Release 与 `helper-v0.1.0`、`helper-v0.1.1`、`helper-v0.2.0`、`helper-v0.2.1` tag 不可变；绝不重推/移动已公开 tag，绝不覆盖已公开 Release 资产。

### v0.2.0 完成清单（已全部完成并正式发布，保持不动）

**Stage 1 已完成（已通过 PR #27 squash 合入 `main` 得到 `M1_v020 = 1ebeae0df864622f1224e143b772a31f68b47c65`，parent `983239fa042aca57221d63d2e7e860ae7ed74988`；`M1_v020:helper` 树哈希 `677e26f68b2bbdacd632b1702f5c17bdbf2df8f5`）**

- [x] 全部版本号升级到 `0.2.0`：`package.json`、`package-lock.json` 根条目、`orca-plugin.json`（`version` 与 `cover.alt`）、`helper/Cargo.toml`、`helper/Cargo.lock` 本包条目、`src/helper-manifest.ts` 的 `HELPER_VERSION = '0.2.0'`、控制台顶栏四语言副标题（`v0.2.0 · 协议 v{version}`）与构建 banner；无新增第三方依赖。
- [x] Stage 1 仅新增 `HELPER_SHA256['0.2.0']` 三个平台空字符串占位，保留 `HELPER_SHA256['0.1.0']` 与 `HELPER_SHA256['0.1.1']` 历史真实摘要且 `digestFor()` / `isDigestReady()` 为真；这些占位已在 Stage 2 回填为真实摘要。
- [x] 三项评审遗留尾项收口：`helper/src/protocol.rs` 的 `parse_target` 拒绝 `terminal` 的 `terminalId` / `workspaceId`、`workspace` 的 `workspaceId` 以及 `bot_chat` 的 `bot` / `environment` / `chatId` 中的控制字符（`char::is_control`；`bot_chat` 不解析 `botId` / `environmentId` / `workspaceId`）并新增逐字段 Rust 单测；`src/panel/state-cache.ts` 在吉祥物目录未初始化（`mascotsInitialized === false`）且推送省略 `availableMascots` 时，把无法解析的 `mascot:*` key 纳入既有 `beginMissingAvatarFetch` 64 签名有界门控以触发一次后台补拉；`src/panel/state-adopt.ts` 抽出可测试的 `adoptPanelState` / `commitPanelState`，覆盖状态写入、远程 Bot 控件清理与缺失头像尝试清理的接线，并把头像回退用例改为不同 data URI 以消除同 URI 假阳性。
- [x] 文档同步：`README.md`、`README.zh-CN.md`、`docs/protocol.md`、`docs/helper-release.md` 与 `helper/README.md` 补充 v0.2.0 能力与状态；`docs/screenshots/*.png` 保持 v0.1.1 商店截图不动。

**Stage 2 已完成（PR #28；摘要回填、测试更新、P2-1 / P3-1 收口与文档同步）**

- [x] `helper-v0.2.0` annotated tag（tag 对象 `27d4df11ed5858d7d297dd9d2d0e4871bdc1741d`，解引用 `1ebeae0d…`）触发 Release workflow run **`51885953197`** **4/4 jobs SUCCESS**，并创建 Draft Release `v0.2.0`（id `RE_kwDOWfmf284drn1Z`、name `Agent Island v0.2.0`、`tag_name: v0.2.0`、`isDraft: true`、`prerelease: false`、`target_commitish: main`、draft URL `https://github.com/williamscohen/orca-agent-island/releases/tag/untagged-5acc60658886d1e3a6ba`，共 4 个资产）。
- [x] 四个 v0.2.0 资产重新下载到仓库外临时目录核对：`SHA256SUMS.txt` 311 字节、SHA-256 `1c181a2732e655545ac46fb311770ae5c51c166137e19df1f9d2324224f43585`（3 行 LF），三平台资产字节数与 SHA-256（见第 1 节表格与第 4 节清单）与 `SHA256SUMS.txt` 及 GitHub API `assets[].digest` 逐字节一致；临时目录已删除。
- [x] 回填 `HELPER_SHA256['0.2.0']` 三项真实摘要（`0.1.0` / `0.1.1` 原样保留），`HELPER_VERSION` 仍为 `'0.2.0'`、版本号保持 `0.2.0`；`test/helper-manifest.test.ts` 断言 `0.2.0` 三项与 `SHA256SUMS.txt` 逐字符一致且就绪、历史 `0.1.0` / `0.1.1` 摘要不变；`test/helper-manager.test.ts` 更新默认清单断言（`manifestReady: true`、真实摘要、默认下载指向 v0.2.0 Release URL、字节不匹配以 `checksum_mismatch` 拒绝且不启动进程），并保留显式注入空/畸形清单（`''`、`not-hex`、63/65 位、`sha256:` 前缀）触发 `manifest_placeholder` 且不发起网络请求/不启动进程的回归；`test/runtime.test.ts` 以显式注入占位清单继续覆盖 `manifest_placeholder` 路径。
- [x] 评审 P2-1 / P3-1 收口（仅 TS 与文档，`helper/` 零改动）：`src/protocol.ts`（`isJumpTarget`、`sanitizeSnapshotTarget`）、`src/main.ts`（`sanitizeJumpTarget`）与 `src/jump.ts`（`isJumpTarget`）为 `terminal`（`terminalId` / `workspaceId`）与 `workspace`（`workspaceId`）补齐与 `bot_chat` 一致的控制字符拒绝；`test/protocol.test.ts`、`test/jump.test.ts`、`test/runtime.test.ts` 覆盖 `\u0000` / `\n` / `\r` / `\u2028` / `\u2029` / DEL / C1 拒绝与正常 UUID / 短 ID 放行；`docs/protocol.md` 准确区分 Worker 侧 `CONTROL_CHARS_PATTERN`（含 `U+2028` / `U+2029`）与 Rust `parse_target`（Unicode `Cc` 控制字符），并说明 Rust `bot_chat` 仅解析 `bot` / `environment` / `chatId`（不校验 `botId` / `environmentId` / `workspaceId`）。
- [x] 文档同步：`README.md`、`README.zh-CN.md`、`docs/protocol.md` 与 `docs/helper-release.md` 更新 v0.2.0 摘要就绪、资产字节数、run `51885953197`、Draft Release 状态、Stage 2 待办与测试计数（22 个测试文件 / 677 个 Vitest 用例）。
- [x] 本地验证（Windows）：`orca plugin types .`、`npm run typecheck`、`npx vitest run`（22 个测试文件 / 677 个用例通过）、`node build.mjs` + `git diff --exit-code -- dist/`（重建后为空）、`node --check helper/src/ui/app.js`、`node scripts/validate-plugin.mjs`、`orca plugin validate .`、`git diff --check`、变更文件 LF 检查；`git diff --exit-code 1ebeae0df864622f1224e143b772a31f68b47c65..HEAD -- helper/` exit 0；`docs/screenshots/*.png` 与 `.github/workflows/*` 零 diff。
- [x] `docs/screenshots/*.png` 当时按红线保持原样不动。历史说明：当时 `scripts/capture-panel-demo.mjs` 固定读取 `HELPER_SHA256['0.1.1']['win32-x64']` 以复现 v0.1.1 商店截图；v0.2.4 已改为 Stage 1 空占位 mock 并重绘全部截图。

**发布记录（已完成；历史保持不变）**

- [x] PR #28（分支 `release/v0.2.0-stage2-checksums`，基于 `M1_v020`）已以 squash 方式合入 `main`，得到 `M2_v020 = 200fbdff8dd00fc745f7bfaa54bb1c7d12f24450`（2026-12-26T03:28:37Z）。
- [x] annotated tag `v0.2.0`（tag 对象 `0447ed7e8132d866978b124ebee4a5307e25db5f`）打在 `M2_v020` 上，Draft Release `v0.2.0`（id `RE_kwDOWfmf284drn1Z`）已手动 **Publish**（`publishedAt = 2026-12-26T03:32:36Z`，`isDraft = false`，`https://github.com/williamscohen/orca-agent-island/releases/tag/v0.2.0`）。
- [x] 保留已发布 `v0.1.0`、`v0.1.1`、`v0.2.0` tag/Release 与 `helper-v0.1.0`、`helper-v0.1.1`、`helper-v0.2.0` tag 不可变；绝不重推/移动已公开 tag，绝不覆盖已公开 Release 资产。

### v0.1.1 完成清单（历史记录；Stage 1 已回填，随后已发布并保持不动）

**已完成**

- [x] 全部版本号升级到 `0.1.1`：`orca-plugin.json`、`package.json`、`package-lock.json` 根条目、`helper/Cargo.toml`、`helper/Cargo.lock` 本包条目、`HELPER_VERSION = '0.1.1'`、控制台顶栏与构建 banner；无新增第三方依赖。
- [x] `HELPER_SHA256['0.1.0']` 历史摘要保留不变；推送 `helper-v0.1.1`（annotated tag 对象 `9669ccde56d0b8aa953510f6866187ca28563dd4`，位于 M1_v011 `96cb511ca6b445483a547be44504df11af96b599`）后，Release workflow run **`51750096278`** attempt 1 **4/4 SUCCESS**（win32-x64、darwin-arm64、darwin-x64、Draft GitHub Release with checksums），创建 draft Release `v0.1.1`（id `497079063`，保持 draft；远端未创建 `refs/tags/v0.1.1`）。
- [x] 四个 v0.1.1 资产已下载到仓库外临时目录验证：`sha256sum -c SHA256SUMS.txt` 全 OK，GitHub API `assets[].digest` 与本地实算逐字一致。
- [x] PR #4（分支 `release/v0.1.1-manifest-and-p2`，基于 M1_v011）回填 `HELPER_SHA256['0.1.1']` 三项真实摘要（`0.1.0` 保留），并包含 4 项 P2：BotTracker 无本地头像/emoji 条目 PNG 品牌回退、`resolveAgentBrandToken` 长串/非数字结尾前置守卫、`inferAgentKind` 常见词仅整段标题精确匹配、真实 0.1.1 控制台截图与文档同步。`test/helper-manifest.test.ts` 断言 0.1.0/0.1.1 摘要与各自 `SHA256SUMS.txt` 逐字符一致，`test/helper-manager.test.ts` / `test/runtime.test.ts` 以显式注入空/畸形清单覆盖 `manifest_placeholder` 拒绝（不联网、不执行）。
- [x] 原版 Agent 品牌图标（10 个原版 SVG + 35 个原版 PNG，覆盖 40+ Coding Agent，离线构建期嵌入、清爽中性圆底）、`MAX_AVATARS = 128`、`brand:<key>` 头像通道、release.yml 严格 SemVer 2.0.0 与 `gh release view` not-found/错误区分、AgentTracker `terminalId` 目标刷新与 dirty 回填、截图脚本去 `new Function`/静态读取清单摘要/PNG chunk 校验/原子替换、商店资产与双语文档同步。
- [x] `helper/` 树与 M1_v011 逐字节一致（树 `7fce3dd9bbabcb1bd3a2da5a850cca1444a76ae7`）；`helper/`、`package.json`、`package-lock.json`、`.github/workflows/` 相对 M1_v011 零 diff。

**Stage 2 待办（由协调者/维护者执行）**

- [ ] 审阅并合并 PR #4 到 `main`，得到发布提交 M2_v011。
- [ ] 在 M2_v011 上打 annotated tag `v0.1.1`（`release.yml` 仅触发于 `helper-v*`，不会重建或覆盖 run `51750096278` 产出的资产；**Stage 1 不创建/移动 `v0.1.1` tag**）。
- [ ] 手动 **Publish** draft Release `v0.1.1`（id `497079063`；目前 draft URL 为 `untagged-905073a04d77b6780196`，Publish 后为 `/releases/tag/v0.1.1`）。
- [ ] Publish 后核对公开下载 URL 与 `SHA256SUMS.txt`，在干净缓存下点击「下载并启用桌面悬浮岛」做端到端验证；必要时以新版本提交社区目录收录。
- [ ] 保留已发布 `v0.1.0` tag/Release 与 `helper-v0.1.1` tag 不可变；绝不重推/移动已公开 tag，绝不覆盖已公开 Release 资产。

### v0.1.0 历史记录（已正式发布，保持不动）

- [x] Release workflow run `51713068677` 成功（3 个平台构建 + `Draft GitHub Release with checksums` 共 4/4 jobs），构建并验证三平台资产与 311 字节 `SHA256SUMS.txt`。
- [x] `src/helper-manifest.ts` 的 `HELPER_SHA256['0.1.0']` 三项摘要已按 `SHA256SUMS.txt` 回填并保持至今。
- [x] PR #2 将 `release.yml` 触发 tag 解耦为 `helper-v*`，合入 `main` 得到 M2 `cefb43b6fc9bf6417ddf6bcb95983c60fdf37d85`；`v0.1.0` tag 打在 M2 上，正式 GitHub Release `Agent Island v0.1.0` 已 Publish 三平台资产与 `SHA256SUMS.txt`。
- [x] 已公开/已发布的 `v0.1.0` tag 与 Release 绝不移动、删除、重推或覆盖资产；其历史资产大小与摘要见第 1 节。

## 4. SHA-256 回填位置与记录

唯一回填位置是 `src/helper-manifest.ts` 的 `HELPER_SHA256`。当前文件保留 v0.1.0、v0.1.1 与 v0.2.0 已发布历史真实摘要、v0.2.1 回填后的真实摘要（v0.2.2 复用 v0.2.1，不新增条目）、v0.2.3 Stage 2 回填后的真实摘要、v0.2.4 Stage 2 回填后的真实摘要，以及 v0.2.7 Stage 2 回填后的真实摘要：

```ts
export const HELPER_SHA256: ChecksumManifest = {
  '0.1.0': {
    'win32-x64': 'e8b73a0575c43a033b39c2d8d85b631ed490f4f6e0496f7bcf4109302e702019',
    'darwin-arm64': 'be3a8bbf83a5df4e3b35264c1683712dc863e412cc284e8bbbb3437e4e2691bb',
    'darwin-x64': '114c0ae163d24d4a4dccd897651cb33e571c53685f73e03d19e1907100fce8a6'
  },
  '0.1.1': {
    'win32-x64': 'a7cd56b2a61e5e5da9f0094b1ed15b190b508777acd059e846f132a60f743ba0',
    'darwin-arm64': 'e900211c82c86bcf47e238106101bdd09710fa9195ccb46041d634f2e7e84f5a',
    'darwin-x64': '54d9590067236947b06e9a65445a05e1889f7cc5f75fe153f310d5cee712b1be'
  },
  '0.2.0': {
    'win32-x64': 'e47e1e16c87c132ff7d0a708762de6bd8fe861bd131d389c575890e298c3c858',
    'darwin-arm64': 'cb8a47a7321a28ffae76da204f984199a6e806184417561636c295a4e5e44c04',
    'darwin-x64': '8eb168a900fe78cd3aefd59a77f521282237244a3f0d0bffbacf666e5e6ad6d3'
  },
  '0.2.1': {
    'win32-x64': '7ab2e9f2d97a36284dc9683c97d1070f6a2f319c07db514f452bb668123c4964',
    'darwin-arm64': '025b830cda11cfcf070b4726fd26b2ca9b855ee8d0b525a14b12b320c5574085',
    'darwin-x64': '486669b62903fe422d48e687b574557b25ac48725acceef28863b258dbf0f92e'
  },
  '0.2.3': {
    'win32-x64': '01bd518ac2f0bca32fc46c642e16b2f5ae8007d6a84228dcab61f7e7914c9907',
    'darwin-arm64': '1bb8ac95a59ffe4f57e8b2a3f9298b49b0170202f8574d5db80aac3a3a8e1b4f',
    'darwin-x64': '1be9bf6eee66b7cab7cbed33a696acccb02a04a5072748c07d849f2f4aeb370b'
  },
  '0.2.4': {
    'win32-x64': '76d6c90b5e63a07692bd7adf80751e60f89053c77bd35dac6c955682a8fd4a43',
    'darwin-arm64': 'd57b2e8c610750f1565440ec41c3b688dd4646e059d4a836dbaf0e2d8000c9f4',
    'darwin-x64': '143c15eb2ba7335b08a49eebabf205b524b9e37aaaaa6a1eb376f5b330af74e3'
  },
  '0.2.7': {
    'win32-x64': '2e3bdd67f5a0dfca05241969ecedf3883340a06375000edb8f7a66f1e7663d72',
    'darwin-arm64': 'e1f08b61e07d8be80e3176ee5090dfff532e17fb90ec642552aa048db3287af9',
    'darwin-x64': '120eae84ebec8cde1471cafcec97d72fc2983d6a77fa0b012e580aa1d8e824a5'
  }
}
```

v0.1.0 的三项摘要为已发布历史值，永不修改；v0.1.1 的三项摘要来自 Release workflow run `51750096278` 的 `SHA256SUMS.txt`，已与下载资产的本地实算及 GitHub API `assets[].digest` 校验一致；v0.2.0 的三项摘要来自 Release workflow run `51885953197` 的 `SHA256SUMS.txt`，已与从 Draft Release `v0.2.0`（现已正式发布）重新下载的四项资产的本地实算及 GitHub API `assets[].digest` 校验一致（Stage 2 PR #28 已回填）；v0.2.1 的三项摘要来自 Release workflow run `51964063303` 的 `SHA256SUMS.txt`，已与从 Draft Release `v0.2.1`（现已正式发布）重新下载的四项资产的本地实算及 GitHub API `assets[].digest` 校验一致（PR #32 已回填；v0.2.2 原样复用）；v0.2.3 的三项摘要来自 Release workflow run `52285177376` 在 `M1` `311f3f7b6051079d15d448dbccd6d43bd2034309` 上生成的 Draft Release `v0.2.3`（id `500786141`）的 `SHA256SUMS.txt`，已与从该 Draft Release 下载的四项资产的本地实算及 GitHub API `assets[].digest` 校验一致（Stage 2 已回填）；v0.2.4 的三项摘要来自 Release workflow run `52459497647` 在 `M1_v024` `1c3cf7ba92a7a391ee70ca7fb28a0d5a0a9f2c83` 上生成的 Draft Release `v0.2.4`（id `501934080`）的 `SHA256SUMS.txt`，已与从该 Draft Release 下载的四项资产的本地实算及 GitHub API `assets[].digest` 校验一致（Stage 2 已回填）；v0.2.7 的三项摘要来自 Release workflow run `52687160913` 在 `M1_v027` `6c2b5baed41035e5d7ff2017fc6c9979d615bf83` 上生成的 Draft Release `v0.2.7`（id `503474779`）的 `SHA256SUMS.txt`，已与从该 Draft Release 下载的四项资产的本地实算及 GitHub API `assets[].digest` 校验一致（Stage 2 已回填）。回填与验证步骤（v0.1.1 起各版本统一遵循）：

1. 从 draft Release 的 `SHA256SUMS.txt`（或对下载后的资产本地重算）取得三个 64 位小写十六进制值，按资产名填入 `HELPER_SHA256['<新版本>']`（v0.2.1 Stage 2 对应 `'0.2.1'`；v0.2.3 Stage 2 对应 `'0.2.3'`；v0.2.4 Stage 2 对应 `'0.2.4'`；v0.2.7 Stage 2 对应 `'0.2.7'`）对应平台，旧版本（如 `'0.1.0'`、`'0.1.1'`、`'0.2.0'`、`'0.2.1'`、`'0.2.3'`、`'0.2.4'`）条目保持不变；
2. 确认是 **64 位十六进制**（`/^[0-9a-f]{64}$/`，`normalizeDigest()` 会先 trim 并转小写）；长度不对、空值或含非十六进制字符会被判为不可用（等同占位，仍会拒绝下载）；
3. `test/helper-manifest.test.ts` 断言目标版本三项与 `SHA256SUMS.txt` 逐字符一致且 `digestFor` / `isDigestReady` 为真，同时保留历史 0.1.0 / 0.1.1 / 0.2.0 / 0.2.1 / 0.2.3 / 0.2.4 摘要断言与独立占位用例：显式注入空字符串/null/非法摘要时 `digestFor` 返回 null、`isDigestReady` 为 false；`test/helper-manager.test.ts` 与 `test/runtime.test.ts` 以显式注入的占位/畸形 manifest 覆盖 `manifest_placeholder` 拒绝路径，不依赖真实网络；
4. 若发布新版本 Helper，同时在 `HELPER_VERSION` 中更新版本号，并在 `HELPER_SHA256` 中新增对应版本条目（旧版本条目可保留）；
5. 搜索源码、测试与文档确认没有遗留的旧发布注释或空占位标记。
6. 运行本地校验与测试并重新构建：
   ```bash
   npm run typecheck
   npx vitest run
   npm run build
   git diff --stat -- dist/        # dist/main.mjs 应包含回填摘要变化
   orca plugin validate .
   node scripts/validate-plugin.mjs
   ```
7. 提交更新后的 `src/helper-manifest.ts`、`test/helper-manifest.test.ts`、相关测试与 `dist/`，按第 3 节分阶段流程合入后，再将 annotated tag `vX.Y.Z` 打在发布提交上并手动 Publish（绝不重推已公开 tag；v0.1.1 的发布 tag 为 `v0.1.1`，v0.2.0 的发布 tag 为 `v0.2.0`，v0.2.1 的发布 tag 为 `v0.2.1`，v0.2.3 的发布 tag 为 `v0.2.3`，v0.2.4 的发布 tag 为 `v0.2.4`）。

## 5. 构建产物、商店资产与提交

- 构建命令：`node build.mjs`（等价于 `npm run build`），会重新生成：
  - `src/agent-brand-icons.generated.ts` 与 `src/agent-brand-icons.generated.json`（读取 `src/agent-brand-data.json` 与 `assets/agent-icons/*.png`，校验 PNG 魔数与单文件 ≤16 KiB 后离线编码为 base64 data URI；确定性输出，重跑零 diff）
  - `dist/main.mjs`（Worker，esbuild 打包，非混淆、非压缩）
  - `dist/panel.html`（控制面板，单文件内联 CSS/JS，零外链）
- `dist/` **必须提交**（`.gitignore` 不忽略 `dist/`），因为 Orca 从仓库/社区目录安装时直接加载 `dist/main.mjs` 与 `dist/panel.html`。
- Helper 二进制、`helper/target/` 与下载的 Release 资产**不得**提交进仓库；CI 的 plugin 任务会检查并拒绝 `target/` 或 Helper 二进制入库。
- 提交前检查行尾：`git ls-files --eol` 应全部为 LF（`.gitattributes` 已强制；CI 同样检查）。
- **品牌图标素材（v0.1.1 入库，v0.2.0 继续沿用并补齐遗漏别名）：** `assets/agent-icons/` 下 35 个未修改原版 PNG（单文件 ≤16 KiB，最大 6150 B）与 `NOTICE.md` 归属声明；10 个原版 SVG 图形与别名表位于 `src/agent-brand-data.json`；运行时零扫盘、零外链。
- **商店资产位置（v0.2.4 用虚构演示数据重新生成并入库；v0.1.1、v0.2.0、v0.2.1、v0.2.2 与 v0.2.3 的历史截图已被本次重绘覆盖）：**
  - 插件图标：`assets/icon.png`（512×512 PNG，≤256 KB；`orca-plugin.json` 顶层 `icon`）
  - 商店封面：`docs/screenshots/cover.png`（1600×1000 PNG，≤1024 KB；`orca-plugin.json` 顶层 `cover.path` + 中文 `alt`）
  - 4 张商店截图：`docs/screenshots/island-dark.png`（dark）、`island-light.png`（light）、`console-dark.png`（dark）、`console-light.png`（light），均为 1440×900 PNG、每张 ≤1536 KB；manifest 的 `screenshots` 含中文 `alt`、`caption` 与 `theme`；`icon` + `cover` + 4 张截图合计 ≤8 MB。
  - 历史 `docs/screenshots/console-narrow-520.png` 保持原样不改不删，且不列入 manifest。
  - 复现命令：`node scripts/capture-panel-demo.mjs [outDir]`（默认 `docs/screenshots`，同时写入 `assets/icon.png`），静态读取 `src/agent-brand-data.json` 与 `src/agent-brand-icons.generated.json` 品牌数据（不执行代码；v0.2.4 Stage 1 重绘的截图与脚本在 Stage 2 回填 PR 保持不动，脚本内演示 mock 仍为 `manifestReady: false`、`manifestDigest: null` 空占位，不读取或伪造 `HELPER_SHA256` 摘要，不代表回填后的默认清单；控制台截图按 1440×900 折叠状态展示 Helper 区块置顶、Bot 分组（含等待中与远程 Bot 占位）、默认折叠的完工与失败及终端 Agent 追溯分组，无底部裁切），使用本地无头 Chromium 渲染真实 `dist/panel.html` / `helper/src/ui/` 与虚构演示数据，检查退出码/信号/尺寸/字节上限/PNG chunk（仅允许 `IHDR`、`IDAT`、`IEND`）后以临时文件 + `renameSync` 原子替换，不启动 Helper；`console-narrow-520.png` 保持不动。
  - v0.2.4 控制台截图展示 Stage 1 Helper 状态（`helper.version`/`helper.helperVersion` = `0.2.4`、`manifestReady: false`、`manifestDigest: null`，为 Stage 1 拍摄时的演示 mock；Stage 2 未重绘）；`cover.png` 内嵌重新生成的 `console-dark.png` 与 498×514 / 480×582 的真实场景悬浮岛 iframe（v0.2.4 / Bot-only / 点击展开）。
- 文档：`README.md`（英文）与 `README.zh-CN.md`（简体中文）内容对等，包含 v0.2.4 两阶段发版 Stage 2 状态（插件 `0.2.4` + Helper `0.2.4`，`M1_v024 = 1c3cf7ba…`、`helper-v0.2.4` 构建与已发布 Release `v0.2.4`、PR #53 已合入 `main` 并回填 `HELPER_SHA256['0.2.4']` 三项真实摘要，Release `v0.2.4` 已发布）与 v0.2.4 亮点（Bot-only 悬浮岛、远程 Bot 占位头像、点击展开分组卡片、等待中独立分组、Helper 区块置顶）、v0.2.3 已发布历史（控制台分区折叠与实时摘要、Helper 正常重启不再误报、macOS 固定画布零闪屏 / 平滑过渡 / 透明区点击穿透 / 跨朝向拖拽释放稳定 / 问题气泡 3 行截断）、v0.2.2 纯插件侧轻量修复发布历史（已完成发布，复用已公开的 v0.2.1 Helper，`HELPER_VERSION = '0.2.1'`，0 上传资产）与 v0.2.1 已发布历史、macOS 兼容修复说明、原版品牌图标与中性圆底说明、v0.2.0 / v0.1.1 / v0.1.0 已发布历史、资产大小/摘要与手动验收清单；`docs/protocol.md` 的测试计数同步为当前 24 个测试文件 / 840 个 Vitest 用例；Helper 侧为 176 个 Rust 用例（Windows 本地；Linux/macOS 由 CI 矩阵运行）；`docs/helper-release.md` 同步 v0.2.4 Stage 2 流程、已完成/剩余步骤清单及历史记录。

## 6. 未签名二进制的用户指引

v0.1.0 的 Helper 未做 Windows 代码签名 / Apple 公证（macOS 仅 ad-hoc 签名）；v0.1.1 与后续 v0.2.0 / v0.2.1 构建沿用同样的未签名方案；v0.2.2 复用 v0.2.1 Helper 二进制，不产生新的未签名二进制；v0.2.3 Helper 已由 `helper-v0.2.3` 触发的 Release workflow run `52285177376` 在 `M1` 上构建并放入 Draft Release `v0.2.3`（历史快照：后续已 Publish 为正式 `v0.2.3`）；v0.2.4 Helper 已由 `helper-v0.2.4` 触发的 Release workflow run `52459497647` 在 `M1_v024` 上构建并放入 Release `v0.2.4`（已 Publish；v0.2.5 / v0.2.6 复用同一 v0.2.4 Helper）；v0.2.7 Helper 已由 `helper-v0.2.7` 触发的 Release workflow run `52687160913` 在 `M1_v027` 上构建并放入 Draft Release `v0.2.7`（停在 Publish 前），沿用同一未签名方案。Worker 会识别以下失败并在控制台展示**三步放行指引**（`src/helper-errors.ts` 的 `unsignedGuidance`）：

- **macOS Gatekeeper**（`macos_gatekeeper_killed`）：进程被 `SIGKILL`（stderr 常见 `zsh: killed ...` / `killed: 9`，或退出码 137 / signal 9）。控制台展示的三步指引：
  1. 打开「系统设置」→「隐私与安全性」，在「安全性」底部找到被阻止的 `orca-agent-island-helper`，点击「仍要打开」；
  2. 若仍被拦截，打开「终端」执行 `xattr -dr com.apple.quarantine "<Helper 路径>"` 清除下载隔离标记；
  3. 回到 Agent Island 控制台点击「重新检测 / 启动 Helper」。
- **Windows SmartScreen / Defender / 拒绝访问**（`windows_smart_screen_blocked`、`windows_defender_blocked`、`windows_access_denied`）：stderr 出现对应文案，或 `EACCES`/`EPERM`，或进程以 `0xC000xxxx` 形式的 NTSTATUS 退出码结束。控制台展示的三步指引：
  1. 打开「Windows 安全中心」→「病毒和威胁防护」→「保护历史记录」，找到被拦截的 `orca-agent-island-helper`，选择「允许在设备上」；
  2. 若出现「Windows 已保护你的电脑」（SmartScreen），点击「更多信息」→「仍要运行」（信任本插件时也可在管理员 PowerShell 执行 `Add-MpPreference -ExclusionPath "<Helper 所在目录>"`）；
  3. 回到 Agent Island 控制台点击「重新检测 / 启动 Helper」。

其他失败分类（`lastError.code`）：`manifest_placeholder`、`unsupported_platform`、`cache_unavailable`、`download_failed`、`checksum_mismatch`、`custom_path_missing`、`custom_path_not_executable`、`binary_missing`、`macos_not_executable`、`helper_exited`、`ready_timeout`、`spawn_failed` 等；无论哪种失败，Worker 都会进入降级模式（状态栏计数 + 控制台 + 系统通知继续可用）。

## 7. 本地开发与调试

本地调试或后续版本开发时，可以直接指向本地构建产物验证端到端：

```bash
# 1. 构建（不提交 target/）
cd helper && cargo build --release --locked && cd ..

# 2. 无窗口协议冒烟（断言 ready/config/snapshot/畸形行处理/退出码/无残留进程）
node scripts/helper-smoke.mjs

# 3. 预览悬浮岛外观（默认隐藏；PREVIEW=1 以空闲态显示）
AGENT_ISLAND_PREVIEW=1 helper/target/release/orca-agent-island-helper.exe

# 4. 或接入真实 Orca：在插件设置 helperBinaryPath 填入本地 Helper 绝对路径
#    Windows: <repo>\helper\target\release\orca-agent-island-helper.exe
#    macOS:   <repo>/helper/target/release/orca-agent-island-helper
```

1. 在设置中把 `helperBinaryPath` 设为本地路径（例如 `helper/target/release/orca-agent-island-helper.exe`），或在控制台「自定义 Helper 路径」输入并保存；
2. 插件会跳过下载与内嵌哈希校验，直接以子进程方式启动该文件并走 `docs/protocol.md` 的 NDJSON 协议；
3. 本地 Helper 必须实现 `ready` 消息，否则约 10 秒后会被判定 `ready_timeout` 并终止；
4. 验证结束后在 Orca 中卸载开发版插件（`orca plugin dev unload .`），确认没有残留的 `orca-agent-island-helper` 进程。
