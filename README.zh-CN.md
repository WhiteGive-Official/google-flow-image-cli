# google-flow-image-cli

[English](README.md) | 简体中文

一个轻量的 Node.js 命令行工具，通过本地 Chrome DevTools Protocol（`playwright-core`）驱动 **Google Flow**（`https://labs.google/fx/tools/flow` / `flow.google`），在**严格锁定的图片模式**下完成生图与多轮改图。

## 核心特性

- **严格锁定图片模式**：每次提交前校验 Google Flow 当前处于 `Image` / `图片` 模式（而非 `Video` / `Veo` / `Omni`），保护视频额度（未确认时以退出码 `3` 中止）。
- **AI 积分保护**：检测到积分不足、配额耗尽或升级提示时立即中止（退出码 `6`）。
- **多轮连续改图**：通过 `followup` / `edit` 在同一 Flow 项目中持续迭代，默认自动携带上一轮生成图作为参考（可传 `--no-prev-ref` 关闭）。
- **参考图上传（Ingredients）**：支持可重复的 `--ref <path>` 参数；多张图片重名时自动添加 6 位 SHA-1 前缀暂存，避免素材库冲突。
- **原生参数控制**：支持模型选择（`nb3` / `nano-banana-3`、`nb2.1`、`nb2-lite`、`imagen-4`）、14 种画幅比例、原生生成与下载分辨率（`max`、`1k`、`2k`、`4k`）、思考等级（`low`、`medium`、`high`）以及生成数量（`1..4`）。
- **中英文选择器与诊断**：同时兼容中英文 Flow 界面标签；失败时自动保存错误截图；默认输出紧凑单行 JSON（传 `-v` 查看完整格式与进度日志）；内置 `diagnose` 命令用于检查 DOM 选择器。

## 环境要求

- **Node.js** `>= 20`
- 本地已安装 **Google Chrome** 或 **Microsoft Edge**
- 拥有 [Google Flow](https://labs.google/fx/tools/flow) 访问权限的 Google 账号

## 安装

```bash
npm install
```

如需全局直接调用 `google-flow-image-cli`，可执行：

```bash
npm link
```

## 快速开始

1. **首次登录**
   - Windows：双击 [launch-chrome.cmd](launch-chrome.cmd) 在桌面打开可见的 Chrome 窗口，在 `https://labs.google/fx/tools/flow` 登录 Google 账号（如果后台已有 CDP Chrome 占用配置目录，请先运行 `node bin/google-flow-image-cli.mjs stop-browser` 解锁）。
   - 跨平台：

     ```bash
     node bin/google-flow-image-cli.mjs login
     ```

2. **查看 CDP 与当前会话状态**：

   ```bash
   node bin/google-flow-image-cli.mjs status
   ```

3. **新建 Flow 项目并生成图片**（锁定图片模式）：

   ```bash
   node bin/google-flow-image-cli.mjs generate --prompt "Isometric sunlit glass terrarium with a sleeping ginger cat, warm morning light, detailed botanical miniatures" --aspect 1:1 --save-meta
   ```

4. **在同一 Flow 项目中继续改图**：

   ```bash
   node bin/google-flow-image-cli.mjs followup --prompt "Change the background to twilight blue with soft glowing fireflies"
   ```

5. **关闭当前跟踪的标签页**（默认保留 Flow 项目；加 `--delete-project` 可一并删除）：

   ```bash
   node bin/google-flow-image-cli.mjs close
   ```

6. **诊断线上页面选择器**（适用于 Google Flow 界面更新后排查）：

   ```bash
   node bin/google-flow-image-cli.mjs diagnose --open-project --try-image-mode -v --screenshot generated_images/diagnose.png
   ```

## 命令与退出码

| 命令 | 说明 |
| :--- | :--- |
| `browser-daemon` | 在后台保持 Chrome CDP（`9222`）存活，便于多次连续调用 |
| `stop-browser` | 关闭 CDP Chrome 并释放配置目录锁 |
| `login` | 等待用户完成 Google Flow 登录 |
| `status` | 查看 CDP 连通性及当前活动会话状态 |
| `generate` | 创建或打开 Flow 项目，锁定图片模式并生成、下载图片 |
| `followup` / `edit` | 在当前项目中继续迭代（默认携带上一轮输出图） |
| `close` | 关闭跟踪的标签页（默认保留项目，传 `--delete-project` 可删除） |
| `diagnose` | 检查实时 DOM 选择器并支持保存截图 |

| 退出码 | 含义 |
| :---: | :--- |
| `0` | 成功（`"ok": true`） |
| `1` | 参数无效、会话不存在或未预期错误 |
| `2` | 需要登录或人工验证（需用户手动完成） |
| `3` | 未能确认处于图片模式（Veo 额度保护） |
| `4` | 未找到页面选择器 |
| `5` | 安全策略拦截、生成失败/超时或下载失败 |
| `6` | 积分不足、配额耗尽或出现升级提示 |

完整参数、环境变量与选择器排障指南请见（英文）：
- [CLI Reference](docs/cli-reference.md)
- [Selectors & Troubleshooting](docs/selectors-and-troubleshooting.md)

## 项目结构

```text
.
├── bin/
│   └── google-flow-image-cli.mjs
├── docs/
│   ├── cli-reference.md
│   └── selectors-and-troubleshooting.md
├── lib/
│   ├── browser.mjs
│   ├── config.mjs
│   ├── flow.mjs
│   ├── prompt.mjs
│   ├── selectors.mjs
│   └── session.mjs
├── test/
│   ├── browser.test.mjs
│   ├── config.test.mjs
│   ├── prompt.test.mjs
│   ├── selectors.test.mjs
│   └── session.test.mjs
├── .github/
│   └── workflows/ci.yml
├── .gitattributes
├── .gitignore
├── launch-chrome.cmd
├── LICENSE
├── package.json
├── package-lock.json
├── README.md
└── README.zh-CN.md
```

## 运行测试

运行离线单元测试：

```bash
npm test
```

## 安全与免责声明

- 仅通过本地 Chrome/Edge CDP 连接运行，并使用独立的浏览器配置目录（Windows：`%LOCALAPPDATA%\google-flow-image-cli\chrome-profile`；macOS/Linux：`~/.cache/google-flow-image-cli/chrome-profile`）。
- 仓库内**不会**保存任何密码、API Key 或 Cookie。
- 绝不绕过 Google 登录、验证码（CAPTCHA）或积分/配额限制。
- 本项目为非官方自动化工具，与 Google 无隶属或背书关系。由于直接操作网页界面，若 Google Flow 更新 UI，可能需要使用 `diagnose` 检查并更新 `lib/selectors.mjs`。

## 许可证

基于 [MIT License](LICENSE) 开源。
