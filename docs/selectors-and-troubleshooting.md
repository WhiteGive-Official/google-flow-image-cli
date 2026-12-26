# Selectors, Diagnostics & Troubleshooting — Google Flow

## 1. Exit-5 Codes & Error Screenshots
- `POLICY_OR_SAFETY_BLOCKED`: Safety/policy block; **never auto-retried**.
- `GENERATION_FAILED` / `SUBMISSION_NOT_TRIGGERED`: Auto-retried **once** via `reattachUploadedAssetsFromPicker()`.
- `GENERATION_TIMEOUT`: Exceeded `--timeout` (`120s`) or `25s` idle no-progress.
- Failures save `./generated_images/error_<YYYYMMDD_HHMMSS>_<code>.png` (`details.errorScreenshotPath`) and close the failed `generate` tab unless `--keep-open-on-error` is passed. Inspect `details.errorScreenshotPath` to see the exact page state.

## 2. CDP & Windows `SingletonLock` Recovery
- The CLI attaches to `GET <cdpUrl>/json/version` if live; otherwise it spawns Chrome with a dedicated profile (`%LOCALAPPDATA%\google-flow-image-cli\chrome-profile` on Windows, `~/.cache/google-flow-image-cli/chrome-profile` on macOS/Linux).
- If `launch-chrome.cmd` hits a locked background Chrome (`MainWindowHandle = 0`), run `node bin/google-flow-image-cli.mjs stop-browser`, confirm `"cdpReachable":false` via `status`, then double-click `launch-chrome.cmd` to sign in visibly.

## 3. Calibrated Selectors (`lib/selectors.mjs`)
- **Direct Bar vs Sidebar**: Bottom bar (`button.settings-trigger-button`, `button.add-menu-trigger`, `div[contenteditable="true"][role="textbox"]`, `button.generate-icon-button`). `ensureDirectComposerBar()` closes the Flow Agent sidebar (`Flow 智能体`/`right_panel_close`).
- **Settings (`button.settings-trigger-button`)**: Order matters: Mode (`image 图片` vs `videocam 视频`) -> Model (`button[aria-label="选择模型系列"]`: `Nano Banana 2 Lite`, `Nano Banana 2.1`, `Nano Banana 3`) -> NB3 native resolution radios (`1K`/`2K`) -> Thinking level radios (`思考等级`: `低`/`中`/`高`) -> Aspect (`button.aspect-ratio-menu-trigger`, 14 `menuitemradio` ratios) -> Outputs (`x1`..`x4`, default `x2`).
- **Uploads (`--ref`)**: `button.add-menu-trigger` -> `上传媒体`/`Upload media` -> rights consent (`我同意`/`I agree`) -> `button.asset-item` (`button.detail-add-to-prompt-btn`) in `上传的内容`/`Uploaded` -> `img.chip-image` ready -> `.cdk-overlay-backdrop` cleared. Duplicate basenames are staged with `<hash6>_<basename>`.
- **Submit & Monitor**: `waitForGenerateButtonEnabled()` waits `10s` for `button.generate-icon-button`; `submitPrompt()` verifies within ~`2.2s` (up to 3 clicks). `waitForGeneratedImages()` watches `flow-grid-tile-container` `%`, `mat-snack-bar-container`, `[role="status"]`, `[aria-live="polite"]` (~`1.5s` error / `25s` idle fast-fail).
- **Tile & Project Actions (`flow-image-tile`)**: Newest tiles first; hover -> `button[aria-label="更多选项"]` -> `添加到提示`/`Add to prompt` and `下载`/`Download` (`1K 原始尺寸` / `2K 原始尺寸` / `2K 已高清重塑` / `4K 已高清重塑` when enabled). Project deletion via `button[aria-label="更多项目选项"]` skips `delete 查看回收站` and clicks `delete 删除` (polls `5s` for menu hydration).

## 4. UI Drift (`exit 3` / `4`) & Proxy
- Run:
  ```bash
  node bin/google-flow-image-cli.mjs diagnose --open-project --try-image-mode -v --screenshot generated_images/diagnose.png
  ```
- Inspect the saved screenshot and `domReport.visibleButtonsSample`, update `lib/selectors.mjs`, then re-run `diagnose`.
- Proxy defaults to the OS proxy; override with `--proxy http://127.0.0.1:7890` or `GOOGLE_FLOW_PROXY`.
