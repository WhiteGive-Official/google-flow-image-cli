# google-flow-image-cli

English | [简体中文](README.zh-CN.md)

A lightweight Node.js CLI tool that drives **Google Flow** (`https://labs.google/fx/tools/flow` / `flow.google`) via local Chrome DevTools Protocol (`playwright-core`) to generate and iteratively edit images in a **strictly locked Image mode**.

## Features

- **Strict Image-Mode Lock**: Verifies that Google Flow is locked to `Image` mode (not `Video`/`Veo`/`Omni`) before every submission, protecting video credits (exit code `3` if unconfirmed).
- **AI Credits Guard**: Detects insufficient-credits, quota, or upgrade walls and aborts immediately (exit code `6`).
- **Multi-Turn Follow-Ups**: Iteratively edit within the same Flow Project via `followup` / `edit`, carrying over the previous generated image by default unless `--no-prev-ref` is passed.
- **Reference Image Uploads (Ingredients)**: Repeatable `--ref <path>` uploads with automatic SHA-1 prefix staging when multiple files share the same basename.
- **Native Flow Controls**: Supports model selection (`nb3` / `nano-banana-3`, `nb2.1`, `nb2-lite`, `imagen-4`), 14 aspect ratios, native generation & download resolution (`max`, `1k`, `2k`, `4k`), thinking level (`low`, `medium`, `high`), and output count (`1..4`).
- **Bilingual Selectors & Diagnostics**: Supports English and Chinese Flow UI labels, saves error screenshots on failures, emits compact single-line JSON by default (`-v` for verbose logs), and includes a `diagnose` command for DOM inspection.

## Prerequisites

- **Node.js** `>= 20`
- **Google Chrome** or **Microsoft Edge** installed locally
- A Google account with access to [Google Flow](https://labs.google/fx/tools/flow)

## Installation

```bash
npm install
```

Optionally link the CLI globally so you can invoke `google-flow-image-cli` directly from anywhere:

```bash
npm link
```

## Quick Start

1. **First-time login**
   - On Windows: double-click [launch-chrome.cmd](launch-chrome.cmd) to open Chrome visibly on your desktop and sign in to Google on `https://labs.google/fx/tools/flow` (if a background Chrome is running, run `node bin/google-flow-image-cli.mjs stop-browser` first to unlock the profile).
   - Cross-platform:

     ```bash
     node bin/google-flow-image-cli.mjs login
     ```

2. **Check CDP and session status**:

   ```bash
   node bin/google-flow-image-cli.mjs status
   ```

3. **Generate an image in a new Flow Project** (locked to Image mode):

   ```bash
   node bin/google-flow-image-cli.mjs generate --prompt "Isometric sunlit glass terrarium with a sleeping ginger cat, warm morning light, detailed botanical miniatures" --aspect 1:1 --save-meta
   ```

4. **Iterate in the same Flow Project**:

   ```bash
   node bin/google-flow-image-cli.mjs followup --prompt "Change the background to twilight blue with soft glowing fireflies"
   ```

5. **Close the tracked tab** (keeps the Flow Project by default; pass `--delete-project` to remove it):

   ```bash
   node bin/google-flow-image-cli.mjs close
   ```

6. **Diagnose live UI selectors** (useful if Google Flow updates its DOM):

   ```bash
   node bin/google-flow-image-cli.mjs diagnose --open-project --try-image-mode -v --screenshot generated_images/diagnose.png
   ```

## Commands & Exit Codes

| Command | Purpose |
| :--- | :--- |
| `browser-daemon` | Keep Chrome CDP (`9222`) alive across commands |
| `stop-browser` | Close CDP Chrome and release the profile lock |
| `login` | Wait until signed into Google Flow |
| `status` | Show CDP reachability and active session status |
| `generate` | Create/open a Flow Project, lock Image mode, generate & download |
| `followup` / `edit` | Iterate in the active Flow Project (carries over previous output by default) |
| `close` | Close tracked tab(s) (keeps project unless `--delete-project`) |
| `diagnose` | Inspect live DOM selectors and optionally save a screenshot |

| Exit Code | Meaning |
| :---: | :--- |
| `0` | Success (`"ok": true`) |
| `1` | Invalid input, session not found, or unexpected error |
| `2` | Auth or human verification required (user must complete manually) |
| `3` | Image mode could not be confirmed (Veo-credit guard) |
| `4` | UI selector not found |
| `5` | Policy block, generation failure/timeout, or download failure |
| `6` | Credits, quota, or upgrade block |

For complete flags, environment variables, and selector troubleshooting, see:
- [CLI Reference](docs/cli-reference.md)
- [Selectors & Troubleshooting](docs/selectors-and-troubleshooting.md)

## Project Structure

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

## Testing

Run the offline unit test suite:

```bash
npm test
```

## Safety & Disclaimer

- Operates strictly through a local Chrome/Edge CDP connection with a dedicated browser profile directory (`%LOCALAPPDATA%\google-flow-image-cli\chrome-profile` on Windows, `~/.cache/google-flow-image-cli/chrome-profile` on macOS/Linux).
- Does **not** store passwords, API keys, or cookies in this repository.
- Never bypasses Google authentication, CAPTCHAs, or quota/credit checks.
- This is an unofficial automation tool and is not affiliated with or endorsed by Google. Because it drives a web UI, Flow UI updates may occasionally require selector updates in `lib/selectors.mjs` (use `diagnose` to recalibrate).

## License

Licensed under the [MIT License](LICENSE).
