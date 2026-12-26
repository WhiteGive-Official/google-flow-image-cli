import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

/**
 * Quote arguments containing whitespace or double-quotes for PowerShell Start-Process -ArgumentList.
 * @param {string[]} args
 * @returns {string[]}
 */
export function formatWindowsStartProcessArgs(args) {
  return args.map((raw) => {
    const arg = String(raw);
    if (arg === '' || /[\s"]/.test(arg)) {
      const escaped = arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1');
      return `"${escaped}"`;
    }
    return arg;
  });
}

/**
 * Check if a Chrome DevTools Protocol (CDP) HTTP endpoint is reachable.
 * @param {string} cdpUrl
 * @param {number} [timeoutMs]
 * @returns {Promise<{ ready: boolean, info?: any }>}
 */
export async function isCdpReady(cdpUrl, timeoutMs = 1500) {
  const url = `${cdpUrl.replace(/\/+$/, '')}/json/version`;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return { ready: false };
    }
    const info = await res.json();
    return { ready: true, info };
  } catch {
    return { ready: false };
  }
}

async function waitForCdpReady(cdpUrl, maxWaitMs = 15000) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const status = await isCdpReady(cdpUrl, 1200);
    if (status.ready) {
      return status;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return { ready: false };
}

function launchChromeProcess(chromePath, args, displayMode) {
  if (process.platform === 'win32' && displayMode !== 'headless') {
    const windowStyle = displayMode === 'minimized' ? 'Minimized' : 'Normal';
    const psArgs = formatWindowsStartProcessArgs(args);
    const psScript = [
      '$argList = [string[]]($env:GFI_CHROME_ARGS_JSON | ConvertFrom-Json)',
      `$p = Start-Process -FilePath $env:GFI_CHROME_EXE -ArgumentList $argList -WindowStyle ${windowStyle} -PassThru`,
      'if ($p) { Write-Output $p.Id }',
    ].join('; ');

    const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
      env: {
        ...process.env,
        GFI_CHROME_EXE: chromePath,
        GFI_CHROME_ARGS_JSON: JSON.stringify(psArgs),
      },
      encoding: 'utf8',
      windowsHide: true,
    });

    if (res.error) {
      throw res.error;
    }
    if (res.status !== 0) {
      throw new Error(`Start-Process failed (exit ${res.status}): ${(res.stderr || res.stdout || '').trim()}`);
    }
    const parsedPid = Number.parseInt((res.stdout || '').trim(), 10);
    return Number.isInteger(parsedPid) ? parsedPid : null;
  }

  const child = spawn(chromePath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: displayMode === 'headless',
  });
  child.unref();
  return child.pid ?? null;
}

/**
 * Connect to an existing Chrome CDP endpoint, or launch system Chrome with a dedicated profile.
 * @param {object} config
 * @param {{ initialUrl?: string }} [options]
 * @returns {Promise<{ browser: import('playwright-core').Browser, launchedByUs: boolean, pid: number | null, cdpInfo?: any }>}
 */
export async function connectOrLaunchBrowser(config, { initialUrl = 'about:blank' } = {}) {
  const initial = await isCdpReady(config.cdpUrl);
  if (initial.ready) {
    const browser = await chromium.connectOverCDP(config.cdpUrl);
    return { browser, launchedByUs: false, pid: null, cdpInfo: initial.info };
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(config.cdpUrl);
  } catch {
    throw new Error(`Invalid CDP URL: ${config.cdpUrl}`);
  }
  const isLocalHost = parsedUrl.hostname === '127.0.0.1' || parsedUrl.hostname === 'localhost';
  if (!isLocalHost) {
    throw new Error(`Remote CDP endpoint ${config.cdpUrl} is unreachable.`);
  }

  if (!config.chromePath || !fs.existsSync(config.chromePath)) {
    throw new Error(
      `Chrome/Edge executable not found (${config.chromePath || 'none detected'}). ` +
        `Pass --chrome-path or set GOOGLE_FLOW_CHROME_PATH.`,
    );
  }

  fs.mkdirSync(config.profileDir, { recursive: true });

  const args = [
    `--remote-debugging-port=${config.port}`,
    `--user-data-dir=${config.profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
  ];

  if (config.proxy) {
    args.push(`--proxy-server=${config.proxy}`);
  }

  if (config.displayMode === 'headless') {
    args.push('--headless=new', '--window-size=1440,960');
  } else if (config.displayMode === 'minimized') {
    args.push('--start-minimized');
  }

  args.push(initialUrl || 'about:blank');

  const pid = launchChromeProcess(config.chromePath, args, config.displayMode);

  const ready = await waitForCdpReady(config.cdpUrl, 15000);
  if (!ready.ready) {
    throw new Error(
      `Launched Chrome (PID ${pid ?? 'unknown'}) with profile "${config.profileDir}", ` +
        `but CDP did not respond at ${config.cdpUrl} within 15s.`,
    );
  }

  const browser = await chromium.connectOverCDP(config.cdpUrl);
  return { browser, launchedByUs: true, pid, cdpInfo: ready.info };
}

/**
 * Restore and focus the browser window holding the given page when in headed mode.
 * @param {import('playwright-core').Page} page
 */
export async function bringWindowToFront(page) {
  if (!page || page.isClosed()) {
    return;
  }
  try {
    const client = await page.context().newCDPSession(page);
    try {
      const { windowId } = await client.send('Browser.getWindowForTarget');
      await client.send('Browser.setWindowBounds', {
        windowId,
        bounds: { windowState: 'normal' },
      });
    } finally {
      await client.detach().catch(() => {});
    }
  } catch {
    // Ignore if browser target doesn't support window bounds
  }
  await page.bringToFront().catch(() => {});
}

/**
 * Safely read window.name on an existing Playwright Page.
 * @param {import('playwright-core').Page} page
 * @returns {Promise<string | null>}
 */
export async function getPageWindowName(page) {
  try {
    if (page.isClosed()) {
      return null;
    }
    return await page.evaluate(() => window.name || '');
  } catch {
    return null;
  }
}

/**
 * Tag a page with a persistent window.name identifier.
 * @param {import('playwright-core').Page} page
 * @param {string} windowName
 */
export async function tagPage(page, windowName) {
  if (!windowName || page.isClosed()) {
    return;
  }
  try {
    await page.evaluate((name) => {
      window.name = name;
    }, windowName);
  } catch {
    // Ignore transient navigation races
  }
}

/**
 * Find an existing tab matching a tracked windowName.
 * @param {import('playwright-core').Browser} browser
 * @param {string} windowName
 * @returns {Promise<import('playwright-core').Page | null>}
 */
export async function findTrackedPage(browser, windowName) {
  if (!windowName) {
    return null;
  }
  for (const context of browser.contexts()) {
    for (const page of context.pages()) {
      const name = await getPageWindowName(page);
      if (name === windowName) {
        return page;
      }
    }
  }
  return null;
}

/**
 * Open a new tab in the default browser context and optionally tag its window.name.
 * @param {import('playwright-core').Browser} browser
 * @param {string} [windowName]
 * @returns {Promise<import('playwright-core').Page>}
 */
export async function createTab(browser, windowName) {
  const contexts = browser.contexts();
  const context = contexts.length > 0 ? contexts[0] : await browser.newContext();
  const page = await context.newPage();
  if (windowName) {
    await tagPage(page, windowName);
  }
  return page;
}

/**
 * Disconnect the CDP client cleanly without terminating the running Chrome process.
 * @param {import('playwright-core').Browser | null | undefined} browser
 */
export async function disconnectBrowser(browser) {
  if (!browser) {
    return;
  }
  try {
    await browser.close();
  } catch {
    // Ignore already-closed CDP connection
  }
}
