# CLI Reference — `google-flow-image-cli`

Run as `google-flow-image-cli <cmd> [opts]` (after `npm link`) or `node bin/google-flow-image-cli.mjs <cmd> [opts]`. Default stdout is compact single-line JSON (quiet stderr except warnings); pass `-v`/`--verbose` for pretty JSON and full logs.

Session file: `%LOCALAPPDATA%\google-flow-image-cli\session.json` on Windows, or `~/.cache/google-flow-image-cli/session.json` on macOS/Linux.

## Commands & Flags

| Command | Purpose & Key Flags |
| :--- | :--- |
| `browser-daemon` | Keep Chrome CDP (`9222`) alive in the background across commands. |
| `stop-browser` | Close CDP Chrome and release the profile lock (e.g., before running `launch-chrome.cmd`). |
| `launch-chrome.cmd` | Windows desktop helper (`./launch-chrome.cmd`) opening Chrome visibly at `https://labs.google/fx/tools/flow`. |
| `login` | Wait up to `--timeout <sec>` (`300`) until signed into Flow. |
| `status` | Compact CDP + active session status (`--all`, `-s`, or `-v` for full session list). |
| `generate` | Create a new project (or `--project-url`), lock Image mode, generate & download.<br>`-p/--prompt` (req), `-o/--output` (`./generated_images/<YYYYMMDD_HHMMSS>_<slug>.<ext>`), `--model` (`nb3\|nano-banana-3\|banana-3\|nb2.1\|nano-banana-2\|nb2-lite\|imagen-4`), `--strict-model`, `--aspect` (`16:9\|9:16\|1:1\|4:3\|3:4\|3:2\|2:3\|5:4\|4:5\|21:9\|4:1\|1:4\|8:1\|1:8`), `--resolution` (`max\|1k\|2k\|4k`, def `max`; also toggles NB3 `1K`/`2K`), `--thinking` (`low\|medium\|high`), `--count` (`1..4`, def `1`), `--style`, `--ref <path>` (repeatable; duplicate basenames staged with 6-char SHA-1 prefix), `--project-url`, `--save-meta`, `--keep-open-on-error`, `--timeout` (`120`), `-v/--verbose`. |
| `followup` / `edit` | Iterate in the active project (`-s/--session`), locks Image mode, carries previous output unless `--no-prev-ref`. Same options as `generate` (inherits aspect/model/thinking/count). |
| `close` | Close tracked tab(s); keeps the Flow Project unless `--delete-project`. Flags: `-s`, `--all`, `--delete-project`. |
| `diagnose` | Inspect live DOM (`--open-project`, `--try-image-mode`, `--project-url`, `--screenshot`, `-s`, `-v` for full sample). |

## Environment Variables & Global Flags

`--url` (`GOOGLE_FLOW_URL`, default `https://labs.google/fx/tools/flow`), `--port` (`GOOGLE_FLOW_CDP_PORT`, `9222`), `--cdp-url` (`GOOGLE_FLOW_CDP_URL`), `--proxy` (`GOOGLE_FLOW_PROXY`), `--profile-dir` (`GOOGLE_FLOW_PROFILE_DIR`), `--chrome-path` (`GOOGLE_FLOW_CHROME_PATH`), `--minimized`, `--headless`.

## Exit Codes

| Exit | Codes | Action |
| :---: | :--- | :--- |
| `0` | — | `ok: true` |
| `1` | `INVALID_INPUT`, `SESSION_NOT_FOUND`, `UNEXPECTED_ERROR` | Fix arguments or start a fresh `generate` |
| `2` | `AUTH_REQUIRED`, `VERIFICATION_REQUIRED` | Run `stop-browser`; sign in manually via `launch-chrome.cmd` (or `login`) |
| `3` | `IMAGE_MODE_NOT_CONFIRMED` | Veo-credit guard; run `diagnose --open-project --try-image-mode` |
| `4` | `SELECTOR_NOT_FOUND` | Run `diagnose -v`; update `lib/selectors.mjs` |
| `5` | `POLICY_OR_SAFETY_BLOCKED`, `GENERATION_FAILED`, `SUBMISSION_NOT_TRIGGERED`, `GENERATION_TIMEOUT`, `NO_IMAGE_GENERATED`, `DOWNLOAD_FAILED` | Inspect `details.errorScreenshotPath` and `details.alerts` |
| `6` | `CREDITS_OR_QUOTA_BLOCKED` | Out-of-credits or upgrade wall; abort and check account quota |
