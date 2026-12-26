import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const VALID_RESOLUTIONS = new Set(['max', '1k', '2k', '4k']);
export const VALID_THINKING_LEVELS = new Set(['low', 'medium', 'high']);

/**
 * Detect an installed Chrome or Edge executable on the current platform.
 * @param {NodeJS.ProcessEnv} [env]
 * @param {(p: string) => boolean} [existsFn]
 * @returns {string | null}
 */
export function detectChromeExecutable(env = process.env, existsFn = fs.existsSync) {
  const candidates = [];

  if (process.platform === 'win32') {
    candidates.push(
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    );
    if (env.LOCALAPPDATA) {
      candidates.push(
        path.join(env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      );
    }
    candidates.push(
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    );
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
    );
  }

  for (const candidate of candidates) {
    if (candidate && existsFn(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Resolve runtime configuration from CLI flags, environment variables, and defaults.
 * @param {Record<string, any>} [cliFlags]
 * @param {NodeJS.ProcessEnv} [env]
 * @param {(p: string) => boolean} [existsFn]
 */
export function resolveConfig(cliFlags = {}, env = process.env, existsFn = fs.existsSync) {
  const rawCdpUrl = cliFlags.cdpUrl ?? cliFlags['cdp-url'] ?? env.GOOGLE_FLOW_CDP_URL ?? null;
  const rawPort = cliFlags.port ?? env.GOOGLE_FLOW_CDP_PORT ?? null;

  let port = 9222;
  if (rawPort !== null && rawPort !== undefined && String(rawPort).trim() !== '') {
    port = Number(rawPort);
  } else if (rawCdpUrl) {
    try {
      const parsed = new URL(String(rawCdpUrl));
      if (parsed.port) {
        port = Number(parsed.port);
      }
    } catch {
      throw new Error(`Invalid --cdp-url: ${rawCdpUrl}`);
    }
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid CDP port: ${rawPort}`);
  }

  const cdpUrl = String(rawCdpUrl || `http://127.0.0.1:${port}`).replace(/\/+$/, '');

  const baseAppData = env.LOCALAPPDATA || path.join(os.homedir(), '.cache');
  const stateDir = path.join(baseAppData, 'google-flow-image-cli');
  const profileDir =
    cliFlags.profileDir ??
    cliFlags['profile-dir'] ??
    env.GOOGLE_FLOW_PROFILE_DIR ??
    path.join(stateDir, 'chrome-profile');
  const sessionFile = path.join(stateDir, 'session.json');

  const chromePath =
    cliFlags.chromePath ??
    cliFlags['chrome-path'] ??
    env.GOOGLE_FLOW_CHROME_PATH ??
    detectChromeExecutable(env, existsFn);

  const rawProxy = cliFlags.proxy ?? env.GOOGLE_FLOW_PROXY ?? '';
  const proxy = String(rawProxy).trim() || null;

  const flowUrl =
    String(cliFlags.url ?? env.GOOGLE_FLOW_URL ?? 'https://labs.google/fx/tools/flow').trim() ||
    'https://labs.google/fx/tools/flow';

  const rawCount = cliFlags.count ?? 1;
  const count = Number(rawCount);
  if (!Number.isInteger(count) || count < 1 || count > 4) {
    throw new Error(`Invalid --count "${rawCount}". Must be an integer between 1 and 4.`);
  }

  const resolution = String(cliFlags.resolution ?? 'max').trim().toLowerCase();
  if (!VALID_RESOLUTIONS.has(resolution)) {
    throw new Error(`Invalid --resolution "${cliFlags.resolution}". Must be max, 1k, 2k, or 4k.`);
  }

  let thinking = null;
  if (cliFlags.thinking !== undefined && cliFlags.thinking !== null && String(cliFlags.thinking).trim() !== '') {
    const rawThinking = String(cliFlags.thinking).trim().toLowerCase();
    thinking = rawThinking === 'med' ? 'medium' : rawThinking;
    if (!VALID_THINKING_LEVELS.has(thinking)) {
      throw new Error(`Invalid --thinking "${cliFlags.thinking}". Must be low, medium, or high.`);
    }
  }

  const verbose = Boolean(cliFlags.verbose);

  const displayMode = cliFlags.headless
    ? 'headless'
    : cliFlags.minimized
      ? 'minimized'
      : 'headed';

  const rawTimeoutSec = cliFlags.timeout ?? 120;
  const timeoutSec = Number(rawTimeoutSec);
  if (!Number.isFinite(timeoutSec) || timeoutSec <= 0) {
    throw new Error(`Invalid timeout seconds: ${rawTimeoutSec}`);
  }

  return {
    port,
    cdpUrl,
    stateDir,
    profileDir,
    sessionFile,
    chromePath,
    proxy,
    flowUrl,
    count,
    resolution,
    thinking,
    verbose,
    displayMode,
    timeoutMs: Math.round(timeoutSec * 1000),
  };
}

/**
 * Format local date/time as YYYYMMDD_HHMMSS.
 * @param {Date} date
 * @returns {string}
 */
export function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

/**
 * Create a filesystem-safe ASCII slug from a prompt string.
 * @param {string} prompt
 * @param {number} [maxLen]
 * @returns {string}
 */
export function slugifyPrompt(prompt = '', maxLen = 40) {
  const ascii = String(prompt)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/g, '');
  return ascii || 'image';
}

/**
 * Resolve output file path from --output, prompt, detected extension, and batch index.
 * @param {object} options
 * @param {string} [options.output]
 * @param {string} [options.prompt]
 * @param {string} [options.ext]
 * @param {number} [options.index]
 * @param {number} [options.total]
 * @param {string} [options.cwd]
 * @param {Date} [options.now]
 * @param {(p: string) => boolean} [options.existsFn]
 * @param {(p: string) => { isDirectory: () => boolean }} [options.statFn]
 * @returns {string}
 */
export function resolveOutputPath({
  output,
  prompt = '',
  ext = '.png',
  index = 1,
  total = 1,
  cwd = process.cwd(),
  now = new Date(),
  existsFn = fs.existsSync,
  statFn = fs.statSync,
} = {}) {
  const normalizedExt = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
  const suffix = total > 1 ? `_${index}` : '';
  const defaultFilename = `${formatTimestamp(now)}_${slugifyPrompt(prompt)}${suffix}${normalizedExt}`;

  if (!output || !String(output).trim()) {
    return path.resolve(cwd, 'generated_images', defaultFilename);
  }

  const raw = String(output).trim();
  const endsWithSep = raw.endsWith('/') || raw.endsWith('\\');
  const resolved = path.resolve(cwd, raw);

  if (endsWithSep || (existsFn(resolved) && statFn(resolved).isDirectory())) {
    return path.join(resolved, defaultFilename);
  }

  const existingExt = path.extname(resolved);
  if (!existingExt) {
    return `${resolved}${suffix}${normalizedExt}`;
  }

  if (total > 1) {
    return `${resolved.slice(0, -existingExt.length)}${suffix}${existingExt}`;
  }

  return resolved;
}

/**
 * Inspect buffer magic bytes to verify an actual image payload and detect its extension.
 * Returns null for non-image payloads (e.g., HTML error pages or empty buffers).
 * @param {Uint8Array | Buffer | null | undefined} buffer
 * @returns {'.png' | '.jpg' | '.webp' | '.gif' | null}
 */
export function detectImageExtension(buffer) {
  if (!buffer || buffer.length < 12) {
    return null;
  }

  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return '.png';
  }

  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return '.jpg';
  }

  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return '.webp';
  }

  if (
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38 &&
    (buffer[4] === 0x37 || buffer[4] === 0x39) &&
    buffer[5] === 0x61
  ) {
    return '.gif';
  }

  return null;
}
