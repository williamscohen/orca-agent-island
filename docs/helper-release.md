# Helper 发布与 SHA-256 回填指南

Agent Island 的桌面悬浮岛 Helper 是一个独立编译的原生可执行文件，**不提交进本仓库**。插件在用户点击「下载并启用桌面悬浮岛」时，才会从 GitHub Releases 下载对应平台的资产，校验 SHA-256 通过后才写入用户缓存目录并启动。本文档说明资产约定、发布流程、校验值回填位置，以及未签名二进制的用户指引。

> Phase 1 只包含 TypeScript Worker、控制面板与下载/校验/进程管理逻辑。Rust Helper 本体、打包与 release workflow 属于后续阶段；当前仓库的校验清单为**占位状态**，不会下载或执行任何未校验文件。

## 1. 平台与资产名

| 平台（`platform`） | 对应 Node 平台 | Release 资产名 |
| --- | --- | --- |
| `win32-x64` | Windows x64 | `orca-agent-island-helper-win32-x64.exe` |
| `darwin-arm64` | macOS Apple Silicon | `orca-agent-island-helper-darwin-arm64` |
| `darwin-x64` | macOS Intel | `orca-agent-island-helper-darwin-x64` |

每个 Release 还必须附带一个校验和清单资产：

```
SHA256SUMS.txt
```

下载地址固定为：

```
https://github.com/williamscohen/orca-agent-island/releases/download/v<HELPER_VERSION>/<asset>
```

例如 v0.1.0 的 Windows 资产：

```
https://github.com/williamscohen/orca-agent-island/releases/download/v0.1.0/orca-agent-island-helper-win32-x64.exe
```

`<HELPER_VERSION>` 与资产名定义在 `src/helper-manifest.ts`（`HELPER_VERSION`、`HELPER_ASSET_NAMES`、`helperDownloadUrl`）。版本号需与 `orca-plugin.json` 的 `version`、`package.json` 的 `version` 保持一致。

## 2. 缓存位置

校验通过后的 Helper 存放在插件目录之外的用户缓存目录，按版本隔离：

| 平台 | 缓存路径 |
| --- | --- |
| Windows | `%LOCALAPPDATA%\orca-agent-island\bin\<version>\<asset>` |
| macOS | `~/Library/Application Support/orca-agent-island/bin/<version>/<asset>` |

下载流程（`src/helper-manager.ts`）：

1. 校验内嵌 SHA-256 清单：空值或非 64 位十六进制视为占位，**直接报 `manifest_placeholder` 并拒绝**，不会发起任何网络请求；
2. 下载到同目录临时文件 `<asset>.part-<随机 hex>`（先检查 HTTP 状态、`Content-Length`、非空与大小上限）；
3. 对**磁盘上的临时文件**计算 SHA-256；
4. 与内嵌清单逐字符严格比较；
5. 不匹配：删除临时文件、报 `checksum_mismatch`、绝不移动或执行；
6. 匹配：原子地移动到最终缓存路径（Windows 如遇目标已存在则先删除再重命名；macOS 额外 `chmod 0o755`），然后才启动进程；
7. 每次 `detect()` 发现缓存文件时都会**重新计算哈希**，被篡改或损坏的缓存会被删除并报错。

另外，用户可以在设置里填写 `helperBinaryPath` 指向本地构建的 Helper：自定义路径**优先于**下载与内嵌哈希（跳过网络与校验），若文件不存在或不可执行会给出明确错误。

## 3. Release 流程（Phase 2/3 使用）

1. 在 Helper 仓库/同一仓库的 `helper/` 目录构建三个平台的二进制（建议 Rust `tao` + `wry` + 系统 WebView，协议见 `docs/protocol.md`）。
2. 生成 `SHA256SUMS.txt`（GNU 格式，`sha256sum` / `shasum -a 256` 均可解析）：

   ```text
   <64位小写hex>  orca-agent-island-helper-win32-x64.exe
   <64位小写hex>  orca-agent-island-helper-darwin-arm64
   <64位小写hex>  orca-agent-island-helper-darwin-x64
   ```

   Windows（PowerShell）：

   ```powershell
   Get-FileHash .\orca-agent-island-helper-win32-x64.exe -Algorithm SHA256
   ```

   macOS：

   ```bash
   shasum -a 256 orca-agent-island-helper-darwin-arm64 orca-agent-island-helper-darwin-x64
   ```

3. 打 tag `v<version>` 并创建 GitHub Release，上传上述 3 个二进制与 `SHA256SUMS.txt`（资产名必须与第 1 节完全一致）。
4. 回到插件仓库，按第 4 节回填 SHA-256。
5. 重新构建 `dist/` 并提交（见第 5 节）。

> 资产签名/公证（Windows 代码签名、macOS Developer ID + notarization）尚未配置时，用户首次启动会看到系统安全提示，见第 6 节。

## 4. SHA-256 回填位置

唯一需要回填的位置是 `src/helper-manifest.ts` 的 `HELPER_SHA256`：

```ts
export const HELPER_SHA256: ChecksumManifest = {
  '0.1.0': {
    'win32-x64': '',   // TODO(release): 填入 64 位小写十六进制
    'darwin-arm64': '',
    'darwin-x64': ''
  }
}
```

步骤：

1. 用上面生成的 `SHA256SUMS.txt` 里的值替换 `0.1.0` 下三个平台的空字符串；
2. 确认是 **64 位小写十六进制**（`/^[0-9a-f]{64}$/`）；大写或长度不对会被 `normalizeDigest()` 判为不可用（等同占位，仍会拒绝下载）；
3. 若发布新版本 Helper，同时在 `HELPER_VERSION` 中更新版本号，并在 `HELPER_SHA256` 中新增对应版本条目（旧版本条目可保留）；
4. 搜索 `TODO(release)` 确认没有遗漏：

   ```bash
   grep -rn "TODO(release)" src/
   ```

5. 运行校验与测试：

   ```bash
   npm run typecheck
   npm run test
   npm run build
   orca plugin validate .
   ```

`test/helper-manifest.test.ts` 会断言当前默认清单仍为占位（空/非 64 hex 必须被拒绝）。回填之后请同步更新该断言（改为断言三个条目均为合法 64 位十六进制且与 `SHA256SUMS.txt` 一致），避免测试与发布状态冲突。

## 5. 构建产物与提交

- 构建命令：`node build.mjs`（等价于 `npm run build`），会重新生成：
  - `dist/main.mjs`（Worker，esbuild 打包，非混淆、非压缩）
  - `dist/panel.html`（控制面板，单文件内联 CSS/JS，零外链）
- `dist/` **必须提交**（`.gitignore` 不忽略 `dist/`），因为 Orca 从仓库/市场安装时直接加载 `dist/main.mjs` 与 `dist/panel.html`。
- 提交前检查行尾：`git ls-files --eol` 应全部为 LF（`.gitattributes` 已强制）。

## 6. 未签名二进制的用户指引

v0.1 的 Helper 可能尚未签名/公证。Worker 会识别以下失败并在控制台展示**三步放行指引**（`src/helper-errors.ts` 的 `unsignedGuidance`）：

- **macOS Gatekeeper**（`macos_gatekeeper_killed`）：进程被 `SIGKILL`（stderr 常见 `zsh: killed ...` / `killed: 9`，或退出码 137 / signal 9）。控制台展示的三步指引：
  1. 打开「系统设置」→「隐私与安全性」，在「安全性」底部找到被阻止的 `orca-agent-island-helper`，点击「仍要打开」；
  2. 若仍被拦截，打开「终端」执行 `xattr -dr com.apple.quarantine "<Helper 路径>"` 清除下载隔离标记；
  3. 回到 Agent Island 控制台点击「重新检测 / 启动 Helper」。
- **Windows SmartScreen / Defender / 拒绝访问**（`windows_smart_screen_blocked`、`windows_defender_blocked`、`windows_access_denied`）：stderr 出现对应文案，或 `EACCES`/`EPERM`，或进程以 `0xC000xxxx` 形式的 NTSTATUS 退出码结束。控制台展示的三步指引：
  1. 打开「Windows 安全中心」→「病毒和威胁防护」→「保护历史记录」，找到被拦截的 `orca-agent-island-helper`，选择「允许在设备上」；
  2. 若出现「Windows 已保护你的电脑」（SmartScreen），点击「更多信息」→「仍要运行」（信任本插件时也可在管理员 PowerShell 执行 `Add-MpPreference -ExclusionPath "<Helper 所在目录>"`）；
  3. 回到 Agent Island 控制台点击「重新检测 / 启动 Helper」。

其他失败分类（`lastError.code`）：`manifest_placeholder`、`unsupported_platform`、`cache_unavailable`、`download_failed`、`checksum_mismatch`、`custom_path_missing`、`custom_path_not_executable`、`binary_missing`、`macos_not_executable`、`helper_exited`、`ready_timeout`、`spawn_failed` 等；无论哪种失败，Worker 都会进入降级模式（状态栏计数 + 控制台 + 系统通知继续可用）。

## 7. 本地开发不发布 Helper

在 Helper 尚未 Release 时，可以直接指向本地构建产物验证端到端：

1. 在设置中把 `helperBinaryPath` 设为本地路径（例如 `helper/target/release/orca-agent-island-helper.exe`），或在控制台「自定义 Helper 路径」输入并保存；
2. 插件会跳过下载与内嵌哈希校验，直接以子进程方式启动该文件并走 `docs/protocol.md` 的 NDJSON 协议；
3. 本地 Helper 必须实现 `ready` 消息，否则约 10 秒后会被判定 `ready_timeout` 并终止。
