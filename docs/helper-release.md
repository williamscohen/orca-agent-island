# Helper 发布与 SHA-256 回填指南

Agent Island 的桌面悬浮岛 Helper 是一个独立编译的原生可执行文件（Rust crate，位于 `helper/`），**不提交进本仓库**。插件在用户点击「下载并启用桌面悬浮岛」时，才会从 GitHub Releases 下载对应平台的资产，校验 SHA-256 通过后才写入用户缓存目录并启动。本文档说明资产约定、Release workflow、v0.1.0 发布进度、校验值回填、商店资产，以及未签名二进制的用户指引。

> **当前状态（v0.1.0）：** `v0.1.0` annotated tag 已推送到 `main` 的 squash 提交 `b8eba5034106b1c5ba754564bbab649dc8b2f312`；Release workflow run `51713068677` 已成功完成三平台构建与 draft Release 任务，`SHA256SUMS.txt` 与全部资产已验证。`src/helper-manifest.ts` 的 `HELPER_SHA256['0.1.0']` 三项摘要已按 `SHA256SUMS.txt` 回填（见第 4 节）。GitHub Release 仍为 **draft**（`Agent Island v0.1.0`，tag_name `v0.1.0`，draft=true，prerelease=false），后续由维护者在 Stage 2 手动 Publish；**Publish 前后都绝不移动、删除或重推 `v0.1.0` tag**（重新构建会改变 PE 时间戳/二进制哈希，破坏已回填摘要），也不要修改/重跑 Release workflow 或编辑 draft 资产。

## 1. 平台与资产名

| 平台（`platform`） | 对应 Node 平台 | 构建目标（Rust target） | Release 资产名 | 资产字节数 | SHA-256 |
| --- | --- | --- | --- | ---: | --- |
| `win32-x64` | Windows x64 | `x86_64-pc-windows-msvc` | `orca-agent-island-helper-win32-x64.exe` | 622,080 | `e8b73a0575c43a033b39c2d8d85b631ed490f4f6e0496f7bcf4109302e702019` |
| `darwin-arm64` | macOS Apple Silicon | `aarch64-apple-darwin` | `orca-agent-island-helper-darwin-arm64` | 859,072 | `be3a8bbf83a5df4e3b35264c1683712dc863e412cc284e8bbbb3437e4e2691bb` |
| `darwin-x64` | macOS Intel | `x86_64-apple-darwin` | `orca-agent-island-helper-darwin-x64` | 879,040 | `114c0ae163d24d4a4dccd897651cb33e571c53685f73e03d19e1907100fce8a6` |

每个 Release 还必须附带一个校验和清单资产：

```
SHA256SUMS.txt
```

v0.1.0 的 `SHA256SUMS.txt` 为 311 字节（SHA-256 `ecb17670ed912e40ee742988acd3001429ce23c3e002aac14a1ed1ee44ca2061`），内容为三行 LF、`sha256sum` 两空格格式：

```text
e8b73a0575c43a033b39c2d8d85b631ed490f4f6e0496f7bcf4109302e702019  orca-agent-island-helper-win32-x64.exe
be3a8bbf83a5df4e3b35264c1683712dc863e412cc284e8bbbb3437e4e2691bb  orca-agent-island-helper-darwin-arm64
114c0ae163d24d4a4dccd897651cb33e571c53685f73e03d19e1907100fce8a6  orca-agent-island-helper-darwin-x64
```

draft Release 由维护者手动 Publish 后，下载地址固定为：

```
https://github.com/williamscohen/orca-agent-island/releases/download/v<HELPER_VERSION>/<asset>
```

例如 v0.1.0 的 Windows 资产：

```
https://github.com/williamscohen/orca-agent-island/releases/download/v0.1.0/orca-agent-island-helper-win32-x64.exe
```

`<HELPER_VERSION>` 与资产名定义在 `src/helper-manifest.ts`（`HELPER_VERSION`、`HELPER_ASSET_NAMES`、`helperDownloadUrl`、`HELPER_CHECKSUM_ASSET`）。版本号需与 `orca-plugin.json` 的 `version`、`package.json` 的 `version`、`helper/Cargo.toml` 的 `version` 保持一致。

## 2. 缓存位置与下载校验

校验通过后的 Helper 存放在插件目录之外的用户缓存目录，按版本隔离：

| 平台 | 缓存路径 |
| --- | --- |
| Windows | `%LOCALAPPDATA%\orca-agent-island\bin\<version>\<asset>` |
| macOS | `~/Library/Application Support/orca-agent-island/bin/<version>/<asset>` |

下载流程（`src/helper-manager.ts`）：

1. 校验内嵌 SHA-256 清单：空值或非 64 位小写十六进制视为占位/非法，**直接报 `manifest_placeholder` 并拒绝**，不会发起任何网络请求；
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

## 3. Release 流程与 v0.1.0 进度

Release workflow **只在向仓库推送 `v*` tag 时触发**（`on.push.tags: ["v*"]`），普通提交、PR 与 `ci.yml` 都不会触发它。权限遵循最小化原则：顶层 `permissions: contents: read`，仅 `release` 任务声明 `contents: write`（用于创建/更新 draft Release），三平台构建任务只读。

流程（供后续版本参考）：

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
   - 使用 `gh release create "$TAG" ... --draft --title "Agent Island ${TAG}" --generate-notes` 创建 **draft** Release 并上传 3 个二进制与 `SHA256SUMS.txt`；若同名 Release 已存在（例如重跑工作流）则改为 `gh release upload "$TAG" ... --clobber`。
3. **不会自动公开发布**：workflow 只创建/更新 draft；Owner 需在 GitHub Release 页面检查资产完整性与校验和后再手动点击 Publish。

### v0.1.0 已完成 / 待完成清单

**已完成（Stage 1）**

- [x] `v0.1.0` tag 一次性推送到 `main` 的 M1 `b8eba5034106b1c5ba754564bbab649dc8b2f312`；避免再次触碰 tag。
- [x] Release workflow run `51713068677` 成功（3 个平台构建 + `Draft GitHub Release with checksums` 共 4/4 jobs）；draft Release 已生成，tag_name `v0.1.0`、name `Agent Island v0.1.0`、draft=true、prerelease=false、target_commitish `main`。
- [x] 4 个资产已下载到本地并用 `sha256sum -c` 验证：三个二进制字节数与摘要见第 1 节，`SHA256SUMS.txt` 311 字节。
- [x] `src/helper-manifest.ts` 已回填三个摘要；`test/helper-manifest.test.ts` 断言默认清单与 `SHA256SUMS.txt` 一致，并保留注入空/非法清单的占位拒绝测试。
- [x] 商店资产已生成并纳入 PR #2：`assets/icon.png`（512×512）、`docs/screenshots/cover.png`（1600×1000）、`docs/screenshots/{island-dark,island-light,console-dark,console-light}.png`（1440×900）；`orca-plugin.json` 已添加 `icon`、`cover`、`screenshots` 字段；`scripts/capture-panel-demo.mjs` 可复现生成全部资产。

**待完成（Stage 2，由维护者手动执行）**

- [ ] 审阅并合并 PR #2（回填摘要、Low #1 安全修复、商店资产、双语文档）。
- [ ] 在 GitHub Release 页面确认 draft `v0.1.0` 的 3 个二进制与 `SHA256SUMS.txt` 完整后，手动点击 **Publish**（不要在此前声称下载链接已公开）。
- [ ] Publish 后核对公开下载 URL 与 `SHA256SUMS.txt`，在干净缓存下点击「下载并启用桌面悬浮岛」做端到端验证。
- [ ] 如后续配置 Windows 代码签名证书与 Apple Developer ID + notarization，可更新 workflow 并在**新版本**上发布；不要重推 `v0.1.0` tag。

**绝对不要做**：移动/删除/重推 `v0.1.0` tag；修改或重跑 v0.1.0 Release workflow；编辑或替换 draft Release 资产；用重新构建的二进制覆盖已回填摘要。

## 4. SHA-256 回填位置与记录

唯一回填位置是 `src/helper-manifest.ts` 的 `HELPER_SHA256`。v0.1.0 实际回填值：

```ts
export const HELPER_SHA256: ChecksumManifest = {
  '0.1.0': {
    'win32-x64': 'e8b73a0575c43a033b39c2d8d85b631ed490f4f6e0496f7bcf4109302e702019',
    'darwin-arm64': 'be3a8bbf83a5df4e3b35264c1683712dc863e412cc284e8bbbb3437e4e2691bb',
    'darwin-x64': '114c0ae163d24d4a4dccd897651cb33e571c53685f73e03d19e1907100fce8a6'
  }
}
```

v0.1.0 回填与验证步骤（同样适用于后续版本的历史流程）：

1. 从 draft Release 的 `SHA256SUMS.txt`（或对下载后的资产本地重算）取得三个 64 位小写十六进制值，按资产名填入 `HELPER_SHA256['0.1.0']` 对应平台；
2. 确认是 **64 位小写十六进制**（`/^[0-9a-f]{64}$/`）；大写或长度不对会被 `normalizeDigest()` 判为不可用（等同占位，仍会拒绝下载）；
3. `test/helper-manifest.test.ts` 断言默认清单三项与 `SHA256SUMS.txt` 逐字符一致且 `digestFor` / `isDigestReady` 为真，同时保留独立用例：注入空字符串/null/非法摘要时 `digestFor` 返回 null、`isDigestReady` 为 false；`test/helper-manager.test.ts` 与 `test/runtime.test.ts` 的占位拒绝测试显式注入占位 manifest，不依赖真实网络；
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
7. 提交更新后的 `src/helper-manifest.ts`、`test/helper-manifest.test.ts`、相关测试与 `dist/`，推送后在 GitHub Release 页面手动 Publish（不得重推 tag）。

## 5. 构建产物、商店资产与提交

- 构建命令：`node build.mjs`（等价于 `npm run build`），会重新生成：
  - `dist/main.mjs`（Worker，esbuild 打包，非混淆、非压缩）
  - `dist/panel.html`（控制面板，单文件内联 CSS/JS，零外链）
- `dist/` **必须提交**（`.gitignore` 不忽略 `dist/`），因为 Orca 从仓库/社区目录安装时直接加载 `dist/main.mjs` 与 `dist/panel.html`。
- Helper 二进制、`helper/target/` 与下载的 Release 资产**不得**提交进仓库；CI 的 plugin 任务会检查并拒绝 `target/` 或 Helper 二进制入库。
- 提交前检查行尾：`git ls-files --eol` 应全部为 LF（`.gitattributes` 已强制；CI 同样检查）。
- **商店资产位置（PR #2 入库）：**
  - 插件图标：`assets/icon.png`（512×512 PNG，≤256 KB；`orca-plugin.json` 顶层 `icon`）
  - 商店封面：`docs/screenshots/cover.png`（1600×1000 PNG，≤1024 KB；`orca-plugin.json` 顶层 `cover.path` + 中文 `alt`）
  - 4 张商店截图：`docs/screenshots/island-dark.png`（dark）、`island-light.png`（light）、`console-dark.png`（dark）、`console-light.png`（light），均为 1440×900 PNG、每张 ≤1536 KB；manifest 的 `screenshots` 含中文 `alt`、`caption` 与 `theme`；`icon` + `cover` + 4 张截图合计 ≤8 MB。
  - 历史 `docs/screenshots/console-narrow-520.png` 保持原样不改不删，且不列入 manifest。
  - 复现命令：`node scripts/capture-panel-demo.mjs [outDir]`（默认 `docs/screenshots`，同时写入 `assets/icon.png`），使用本地无头 Chromium 渲染真实 `dist/panel.html` / `helper/src/ui/` 与虚构演示数据，不启动 Helper。
- 文档：`README.md`（英文）与 `README.zh-CN.md`（简体中文）内容对等，包含 v0.1.0 发布状态、资产大小/摘要与手动验收清单；`docs/protocol.md` 的测试计数同步为当前 14 个测试文件 / 347 个 Vitest 用例；Helper 侧保持 103 个 Rust 用例。

## 6. 未签名二进制的用户指引

v0.1.0 的 Helper 未做 Windows 代码签名 / Apple 公证（macOS 仅 ad-hoc 签名）。Worker 会识别以下失败并在控制台展示**三步放行指引**（`src/helper-errors.ts` 的 `unsignedGuidance`）：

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
