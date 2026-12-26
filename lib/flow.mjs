import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectImageExtension, resolveOutputPath } from './config.mjs';
import {
  ADD_REFERENCE_SELECTORS,
  ADD_TO_PROMPT_RE,
  AGENT_TOGGLE_SELECTORS,
  ASPECT_OPTION_MAP,
  ASPECT_PICKER_SELECTORS,
  AUTH_HOST_RE,
  CHALLENGE_TEXT_RE,
  COMPOSER_SELECTORS,
  CREDITS_BLOCK_RE,
  DELETE_PROJECT_RE,
  DELETE_PROJECT_SKIP_RE,
  DOWNLOAD_BUTTON_RE,
  DOWNLOAD_BUTTON_SELECTORS,
  FILE_INPUT_SELECTORS,
  FLOW_HOST_RE,
  GENERATE_BUTTON_SELECTORS,
  GENERATED_IMAGE_SELECTORS,
  GENERATING_INDICATOR_SELECTORS,
  GENERATION_FAILURE_TEXT_RE,
  GEN_RESOLUTION_MAP,
  GRID_TILE_SELECTORS,
  HOME_BUTTON_SELECTORS,
  IMAGE_MODE_RE,
  IMAGE_SUMMARY_MODEL_RE,
  MODEL_ALIAS_MAP,
  MODEL_PICKER_SELECTORS,
  MODE_TAB_SELECTORS,
  NEW_PROJECT_RE,
  NEW_PROJECT_SELECTORS,
  OUTPUT_COUNT_SELECTORS,
  POLICY_BLOCK_RE,
  PROJECT_MENU_SELECTORS,
  PROJECT_URL_RE,
  PROMPT_CHIP_IMAGE_SELECTOR,
  RESOLUTION_OPTION_MAP,
  SETTINGS_BUTTON_SELECTORS,
  SIGN_IN_TEXT_RE,
  SNACKBAR_AND_ALERT_SELECTORS,
  THINKING_OPTION_MAP,
  TILE_MORE_BUTTON_SELECTORS,
  UPLOADED_TAB_RE,
  UPLOADING_TEXT_RE,
  UPLOAD_CONSENT_AGREE_RE,
  UPLOAD_MENU_FILE_ITEM_RE,
  VIDEO_MODE_RE,
  VIDEO_SUMMARY_MODEL_RE,
} from './selectors.mjs';

export const EXIT_CODES = {
  OK: 0,
  GENERAL_ERROR: 1,
  AUTH_OR_VERIFICATION: 2,
  IMAGE_MODE_NOT_CONFIRMED: 3,
  SELECTOR_NOT_FOUND: 4,
  GENERATION_OR_DOWNLOAD_FAILED: 5,
  CREDITS_OR_QUOTA_BLOCKED: 6,
};

export class FlowWebError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {Record<string, any>} [details]
   */
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'FlowWebError';
    this.code = code;
    this.details = details;
    this.exitCode = FlowWebError.mapExitCode(code);
  }

  static mapExitCode(code) {
    switch (code) {
      case 'AUTH_REQUIRED':
      case 'VERIFICATION_REQUIRED':
        return EXIT_CODES.AUTH_OR_VERIFICATION;
      case 'IMAGE_MODE_NOT_CONFIRMED':
        return EXIT_CODES.IMAGE_MODE_NOT_CONFIRMED;
      case 'SELECTOR_NOT_FOUND':
        return EXIT_CODES.SELECTOR_NOT_FOUND;
      case 'POLICY_OR_SAFETY_BLOCKED':
      case 'GENERATION_FAILED':
      case 'SUBMISSION_NOT_TRIGGERED':
      case 'NO_IMAGE_GENERATED':
      case 'DOWNLOAD_FAILED':
      case 'GENERATION_TIMEOUT':
        return EXIT_CODES.GENERATION_OR_DOWNLOAD_FAILED;
      case 'CREDITS_OR_QUOTA_BLOCKED':
        return EXIT_CODES.CREDITS_OR_QUOTA_BLOCKED;
      default:
        return EXIT_CODES.GENERAL_ERROR;
    }
  }
}

let verboseLogging = false;

export function setVerboseLogging(enabled) {
  verboseLogging = Boolean(enabled);
}

function logProgress(msg, { important = false } = {}) {
  if (verboseLogging || important) {
    process.stderr.write(`[google-flow-image-cli] ${msg}\n`);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cleanButtonLabel(raw) {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\s*arrow_drop_down\s*$/i, '')
    .trim();
}

async function firstVisibleLocator(pageOrContainer, selectors) {
  for (const selector of selectors) {
    const loc = pageOrContainer.locator(selector);
    let count = 0;
    try {
      count = await loc.count();
    } catch {
      continue;
    }
    for (let i = 0; i < count; i += 1) {
      const candidate = loc.nth(i);
      try {
        if (await candidate.isVisible()) {
          return { locator: candidate, selector };
        }
      } catch {
        // Ignore detached elements
      }
    }
  }
  return null;
}

/**
 * Inspect whether the current page requires Google Sign-in or manual human verification.
 * Never attempts to bypass authentication or solve CAPTCHAs.
 * @param {import('playwright-core').Page} page
 */
export async function detectAuthOrChallenge(page) {
  const url = page.url();
  if (AUTH_HOST_RE.test(url)) {
    return {
      blocked: true,
      code: 'AUTH_REQUIRED',
      reason: `Redirected to Google authentication page (${url}).`,
      url,
    };
  }

  try {
    const info = await page.evaluate(
      ({ signInSource, challengeSource }) => {
        const signInRe = new RegExp(signInSource, 'i');
        const challengeRe = new RegExp(challengeSource, 'i');

        const isVisible = (el) => {
          if (!el) return false;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
            return false;
          }
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };

        const bodyText = (document.body?.innerText || '').slice(0, 5000);
        const challengeMatch = bodyText.match(challengeRe);

        const challengeIframe = Array.from(document.querySelectorAll('iframe')).find((frame) => {
          const src = `${frame.src || ''} ${frame.title || ''}`;
          return /recaptcha|hcaptcha|turnstile|challenge/i.test(src) && isVisible(frame);
        });

        const signInControls = Array.from(document.querySelectorAll('a, button')).filter((el) => {
          if (!isVisible(el)) return false;
          const text = (el.innerText || el.getAttribute('aria-label') || '').trim();
          const href = el.getAttribute('href') || '';
          return signInRe.test(text) || /accounts\.google\.com\/ServiceLogin/i.test(href);
        });

        const hasComposer = Array.from(
          document.querySelectorAll('textarea, div[contenteditable="true"][role="textbox"], [contenteditable="true"]'),
        ).some(isVisible);

        return {
          challengeText: challengeMatch ? challengeMatch[0] : null,
          hasChallengeIframe: Boolean(challengeIframe),
          signInControlCount: signInControls.length,
          hasComposer,
        };
      },
      {
        signInSource: SIGN_IN_TEXT_RE.source,
        challengeSource: CHALLENGE_TEXT_RE.source,
      },
    );

    if (info.hasChallengeIframe || info.challengeText) {
      return {
        blocked: true,
        code: 'VERIFICATION_REQUIRED',
        reason: `Verification challenge detected (${info.challengeText || 'challenge iframe'}). Complete it manually in Chrome.`,
        url,
      };
    }

    if (info.signInControlCount > 0 && !info.hasComposer) {
      return {
        blocked: true,
        code: 'AUTH_REQUIRED',
        reason: 'Google Flow shows a sign-in prompt; please sign in to your Google account in Chrome.',
        url,
      };
    }
  } catch {
    // Transient navigation error
  }

  return { blocked: false, url };
}

/**
 * Detect out-of-credits / quota / upgrade prompts so the CLI fails safely without confirming paid actions.
 * @param {import('playwright-core').Page} page
 */
export async function detectCreditsOrQuotaBlock(page) {
  try {
    const match = await page.evaluate((creditsSource) => {
      const re = new RegExp(creditsSource, 'i');
      const isVisible = (el) => {
        if (!el) return false;
        const st = window.getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };

      const priorityContainers = Array.from(
        document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="alert"], [aria-live]'),
      ).filter(isVisible);

      for (const el of priorityContainers) {
        const txt = (el.innerText || '').trim();
        const found = txt.match(re);
        if (found) {
          return found[0];
        }
      }

      const bodySlice = (document.body?.innerText || '').slice(0, 4000);
      const bodyMatch = bodySlice.match(re);
      return bodyMatch ? bodyMatch[0] : null;
    }, CREDITS_BLOCK_RE.source);

    if (match) {
      return {
        blocked: true,
        reason: `Google Flow credits/quota notice detected: "${match}". Aborting to protect AI Credits.`,
      };
    }
  } catch {
    // Ignore transient DOM evaluation error
  }

  return { blocked: false };
}

export async function assertAuthenticated(page) {
  const auth = await detectAuthOrChallenge(page);
  if (auth.blocked) {
    throw new FlowWebError(auth.code, auth.reason, { url: auth.url });
  }
}

export async function assertCreditsOk(page) {
  const credits = await detectCreditsOrQuotaBlock(page);
  if (credits.blocked) {
    throw new FlowWebError('CREDITS_OR_QUOTA_BLOCKED', credits.reason, { url: page.url() });
  }
}

/**
 * Ensure Flow's direct bottom generation bar (with settings-trigger-button) is visible
 * rather than the right-hand Agent sidebar.
 * @param {import('playwright-core').Page} page
 */
export async function ensureDirectComposerBar(page) {
  const settingsBtn = await firstVisibleLocator(page, SETTINGS_BUTTON_SELECTORS);
  if (settingsBtn) {
    return true;
  }

  // Try toggling off the Flow Agent switch or closing the right panel
  const agentToggle = await firstVisibleLocator(page, AGENT_TOGGLE_SELECTORS);
  if (agentToggle) {
    logProgress('Switching from Flow Agent sidebar to direct generation bar...');
    await agentToggle.locator.click();
    await sleep(600);
    if (await firstVisibleLocator(page, SETTINGS_BUTTON_SELECTORS)) {
      return true;
    }
  }

  const closeRightPanel = page
    .locator('button[aria-label="关闭"], button[aria-label="Close" i]')
    .filter({ hasText: /right_panel_close/i });
  if ((await closeRightPanel.count().catch(() => 0)) > 0) {
    const btn = closeRightPanel.first();
    if (await btn.isVisible().catch(() => false)) {
      logProgress('Closing right-hand Flow Agent panel to reveal direct generation bar...');
      await btn.click();
      await sleep(600);
      if (await firstVisibleLocator(page, SETTINGS_BUTTON_SELECTORS)) {
        return true;
      }
    }
  }

  return Boolean(await firstVisibleLocator(page, SETTINGS_BUTTON_SELECTORS));
}

async function findNewProjectTrigger(page) {
  const direct = await firstVisibleLocator(page, NEW_PROJECT_SELECTORS);
  if (direct) return direct.locator;

  const byText = page.locator('button, a').filter({ hasText: NEW_PROJECT_RE });
  const cnt = await byText.count().catch(() => 0);
  for (let i = 0; i < cnt; i += 1) {
    if (await byText.nth(i).isVisible().catch(() => false)) {
      return byText.nth(i);
    }
  }
  return null;
}

/**
 * Open Google Flow and wait until the user finishes signing in and the Flow UI is ready.
 * @param {import('playwright-core').Page} page
 * @param {object} config
 * @param {number} [timeoutMs]
 */
export async function waitForLogin(page, config, timeoutMs = 300000) {
  await page.goto(config.flowUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  const deadline = Date.now() + timeoutMs;
  let lastLog = 0;

  while (Date.now() < deadline) {
    const auth = await detectAuthOrChallenge(page);
    const onFlowHost = FLOW_HOST_RE.test(page.url());
    const composer = await firstVisibleLocator(page, COMPOSER_SELECTORS);
    const newProj = await findNewProjectTrigger(page);

    if (!auth.blocked && onFlowHost && (composer || newProj)) {
      return { authenticated: true, url: page.url() };
    }

    if (Date.now() - lastLog >= 10000) {
      logProgress(
        auth.blocked
          ? `Waiting for manual login/verification in Chrome (${auth.reason})...`
          : 'Waiting for Google Flow workspace to finish loading...',
        { important: Boolean(auth.blocked) },
      );
      lastLog = Date.now();
    }
    await sleep(1500);
  }

  const finalAuth = await detectAuthOrChallenge(page);
  throw new FlowWebError(
    finalAuth.blocked ? finalAuth.code : 'AUTH_REQUIRED',
    finalAuth.reason || 'Timed out waiting for Google Flow authentication.',
    { url: page.url() },
  );
}

/**
 * Navigate to an existing Flow project URL or create a fresh Flow project from the home dashboard.
 * @param {import('playwright-core').Page} page
 * @param {object} config
 * @param {{ projectUrl?: string | null }} [options]
 */
export async function ensureProjectWorkspace(page, config, { projectUrl = null } = {}) {
  const targetUrl = projectUrl || config.flowUrl;
  logProgress(`Opening ${targetUrl}...`);
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

  const loadDeadline = Date.now() + 25000;
  while (Date.now() < loadDeadline) {
    await assertAuthenticated(page);
    await assertCreditsOk(page);
    const composer = await firstVisibleLocator(page, COMPOSER_SELECTORS);
    const newProj = await findNewProjectTrigger(page);
    if (composer || newProj) {
      break;
    }
    await sleep(500);
  }

  await assertAuthenticated(page);
  await assertCreditsOk(page);

  if (projectUrl) {
    await ensureDirectComposerBar(page);
    const composer = await firstVisibleLocator(page, COMPOSER_SELECTORS);
    if (!composer) {
      throw new FlowWebError(
        'SELECTOR_NOT_FOUND',
        `Opened project URL (${projectUrl}), but prompt composer did not appear.`,
        { url: page.url() },
      );
    }
    return { projectUrl: page.url(), createdNew: false };
  }

  // If landing redirected into an existing non-empty project, navigate back Home to create a fresh project
  if (PROJECT_URL_RE.test(page.url())) {
    const existing = await snapshotProjectImages(page);
    if (existing.imageKeys.length > 0) {
      const homeBtn = await firstVisibleLocator(page, HOME_BUTTON_SELECTORS);
      if (homeBtn) {
        logProgress('Redirected to non-empty project; returning Home to create a fresh project...');
        await homeBtn.locator.click();
        await sleep(2000);
      }
    } else {
      await ensureDirectComposerBar(page);
      return { projectUrl: page.url(), createdNew: false };
    }
  }

  const newProjTrigger = await findNewProjectTrigger(page);
  if (newProjTrigger) {
    logProgress('Creating a new Google Flow project...');
    await newProjTrigger.click();

    const wsDeadline = Date.now() + 20000;
    while (Date.now() < wsDeadline) {
      await assertAuthenticated(page);
      await assertCreditsOk(page);
      const comp = await firstVisibleLocator(page, COMPOSER_SELECTORS);
      if (comp && PROJECT_URL_RE.test(page.url())) {
        await ensureDirectComposerBar(page);
        logProgress(`Project workspace ready: ${page.url()}`);
        return { projectUrl: page.url(), createdNew: true };
      }
      await sleep(500);
    }
  }

  await ensureDirectComposerBar(page);
  const fallbackComposer = await firstVisibleLocator(page, COMPOSER_SELECTORS);
  if (fallbackComposer) {
    return { projectUrl: page.url(), createdNew: PROJECT_URL_RE.test(page.url()) };
  }

  throw new FlowWebError(
    'SELECTOR_NOT_FOUND',
    'Could not open a Google Flow project workspace (neither New project button nor composer was found). Run `diagnose --open-project`.',
    { url: page.url() },
  );
}

/**
 * Strictly verify that Image mode (and NOT Video/Veo/Omni mode) is active in Flow.
 * Checks open radio toggles first, then settings-trigger summary button when popover is closed.
 * @param {import('playwright-core').Page} page
 */
export async function verifyImageModeActive(page) {
  try {
    return await page.evaluate(
      ({
        imageSource,
        videoSource,
        imageSummarySource,
        videoSummarySource,
        modeSelectors,
        settingsSelectors,
      }) => {
        const imageRe = new RegExp(imageSource, 'i');
        const videoRe = new RegExp(videoSource, 'i');
        const imageSummaryRe = new RegExp(imageSummarySource, 'i');
        const videoSummaryRe = new RegExp(videoSummarySource, 'i');

        const isVisible = (el) => {
          if (!el) return false;
          const st = window.getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };

        const isSelected = (el) => {
          const ariaSel = el.getAttribute('aria-selected');
          const ariaPress = el.getAttribute('aria-pressed');
          const ariaChecked = el.getAttribute('aria-checked');
          const dataState = el.getAttribute('data-state') || '';
          const cls = typeof el.className === 'string' ? el.className : '';
          return (
            ariaSel === 'true' ||
            ariaPress === 'true' ||
            ariaChecked === 'true' ||
            /^(active|checked|on|selected)$/i.test(dataState) ||
            /\b(active|selected|mat-button-toggle-checked)\b/i.test(cls)
          );
        };

        const controls = [];
        const seen = new Set();
        for (const sel of modeSelectors) {
          for (const el of document.querySelectorAll(sel)) {
            if (seen.has(el) || !isVisible(el)) continue;
            seen.add(el);
            const label = (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ');
            if (!label || label.length > 60) continue;
            controls.push({
              label,
              role: el.getAttribute('role') || el.tagName.toLowerCase(),
              selected: isSelected(el),
            });
          }
        }

        const activeVideo = controls.find((c) => videoRe.test(c.label) && c.selected);
        if (activeVideo) {
          return {
            active: false,
            videoActive: true,
            evidence: `${activeVideo.role}: ${activeVideo.label}`,
          };
        }

        const activeImage = controls.find((c) => imageRe.test(c.label) && c.selected);
        if (activeImage) {
          return {
            active: true,
            videoActive: false,
            method: 'active_mode_radio',
            evidence: activeImage.label,
          };
        }

        // If popover is closed, inspect settings-trigger-button summary label
        for (const sel of settingsSelectors) {
          for (const btn of document.querySelectorAll(sel)) {
            if (!isVisible(btn)) continue;
            const summary = (btn.innerText || '').trim().replace(/\s+/g, ' ');
            if (!summary) continue;
            if (videoSummaryRe.test(summary)) {
              return {
                active: false,
                videoActive: true,
                evidence: `settings-trigger summary: ${summary}`,
              };
            }
            if (imageSummaryRe.test(summary)) {
              return {
                active: true,
                videoActive: false,
                method: 'settings_trigger_summary',
                evidence: summary,
              };
            }
          }
        }

        return {
          active: false,
          videoActive: false,
          evidence: `Detected mode controls: ${controls.map((c) => `${c.label}(sel=${c.selected})`).join(', ') || 'none'}`,
        };
      },
      {
        imageSource: IMAGE_MODE_RE.source,
        videoSource: VIDEO_MODE_RE.source,
        imageSummarySource: IMAGE_SUMMARY_MODEL_RE.source,
        videoSummarySource: VIDEO_SUMMARY_MODEL_RE.source,
        modeSelectors: MODE_TAB_SELECTORS,
        settingsSelectors: SETTINGS_BUTTON_SELECTORS,
      },
    );
  } catch {
    return { active: false, videoActive: false, evidence: 'evaluation_failed' };
  }
}

async function findVisibleByNormalizedText(root, selector, pattern, { skipPattern = null } = {}) {
  const loc = root.locator(selector);
  const count = await loc.count().catch(() => 0);
  for (let i = 0; i < count; i += 1) {
    const candidate = loc.nth(i);
    if (!(await candidate.isVisible().catch(() => false))) continue;
    const raw = (await candidate.innerText().catch(() => '')) || '';
    const text = raw.trim().replace(/\s+/g, ' ');
    if (!text) continue;
    if (skipPattern && skipPattern.test(text)) continue;
    if (pattern.test(text)) {
      return { locator: candidate, text };
    }
  }
  return null;
}

async function isModeRadioPopoverOpen(page) {
  const found = await findVisibleByNormalizedText(
    page,
    'button[role="radio"], [role="radio"]',
    IMAGE_MODE_RE,
  );
  return Boolean(found);
}

async function waitForPopoverClosed(page, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const open = await isModeRadioPopoverOpen(page);
    const backdropCount = await page.locator('.cdk-overlay-backdrop').count().catch(() => 0);
    if (!open && backdropCount === 0) {
      return true;
    }
    await sleep(100);
  }
  return false;
}

async function openSettingsPopover(page) {
  if (await isModeRadioPopoverOpen(page)) {
    return { alreadyOpen: true, opened: false };
  }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    // Clear any lingering overlay backdrop before clicking trigger
    const backdrop = page.locator('.cdk-overlay-backdrop');
    if ((await backdrop.count().catch(() => 0)) > 0) {
      await page.keyboard.press('Escape').catch(() => {});
      await waitForPopoverClosed(page, 1200);
    }

    const trigger = await firstVisibleLocator(page, SETTINGS_BUTTON_SELECTORS);
    if (!trigger) {
      return { alreadyOpen: false, opened: false };
    }

    await trigger.locator.click();
    const waitEnd = Date.now() + 1500;
    while (Date.now() < waitEnd) {
      if (await isModeRadioPopoverOpen(page)) {
        return { alreadyOpen: false, opened: true };
      }
      await sleep(100);
    }
  }

  return { alreadyOpen: false, opened: false };
}

async function closeSettingsPopover(page) {
  for (let i = 0; i < 3; i += 1) {
    const backdropCount = await page.locator('.cdk-overlay-backdrop').count().catch(() => 0);
    if (!(await isModeRadioPopoverOpen(page)) && backdropCount === 0) {
      break;
    }
    await page.keyboard.press('Escape').catch(() => {});
    await waitForPopoverClosed(page, 800);
  }
}

/**
 * Lock Google Flow into Image mode by opening the settings trigger popover and checking
 * the Image vs Video radio toggle state. Fails closed with IMAGE_MODE_NOT_CONFIRMED.
 * @param {import('playwright-core').Page} page
 * @param {{ keepOpen?: boolean }} [options]
 */
export async function ensureImageModeLocked(page, { keepOpen = false } = {}) {
  await ensureDirectComposerBar(page);

  const pop = await openSettingsPopover(page);
  let check = await verifyImageModeActive(page);

  if (!check.active || check.videoActive || check.method !== 'active_mode_radio') {
    const foundImg = await findVisibleByNormalizedText(
      page,
      'button[role="radio"], [role="radio"], [role="tab"], button',
      IMAGE_MODE_RE,
      { skipPattern: VIDEO_MODE_RE },
    );
    if (foundImg) {
      await foundImg.locator.click();
      await sleep(450);
      check = await verifyImageModeActive(page);
    }
  }

  if (!keepOpen && pop.opened) {
    await closeSettingsPopover(page);
  }

  if (!check.active || check.videoActive) {
    throw new FlowWebError(
      'IMAGE_MODE_NOT_CONFIRMED',
      `Refusing to submit prompt because Google Flow Image mode could not be confirmed (${check.evidence}). Run \`diagnose --open-project --try-image-mode\`.`,
      { url: page.url(), evidence: check.evidence },
    );
  }

  logProgress(`Image mode verified (${check.method}: ${check.evidence}).`);
  return check;
}

async function clickVisibleRadioOrOption(page, pattern) {
  const pane = page.locator('.cdk-overlay-pane');
  const root = (await pane.count().catch(() => 0)) > 0 ? pane : page;

  let found = await findVisibleByNormalizedText(
    root,
    'button[role="radio"], [role="radio"]',
    pattern,
    { skipPattern: VIDEO_MODE_RE },
  );

  if (!found) {
    found = await findVisibleByNormalizedText(
      root,
      '[role="menuitemradio"], [role="menuitem"], [role="option"]',
      pattern,
      { skipPattern: VIDEO_MODE_RE },
    );
  }

  if (!found) {
    return { selected: false, label: null };
  }
  const alreadyChecked = (await found.locator.getAttribute('aria-checked').catch(() => null)) === 'true';
  if (!alreadyChecked) {
    await found.locator.click();
    await sleep(300);
  }
  return { selected: true, label: cleanButtonLabel(found.text) };
}

async function selectAspectRatioInPopover(page, aspect) {
  const cleanAspect = String(aspect || '').trim();
  const escaped = cleanAspect.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const aspectRe = ASPECT_OPTION_MAP[cleanAspect] || new RegExp(`(?<![\\d:])${escaped}(?![\\d:])`, 'i');

  const pane = page.locator('.cdk-overlay-pane');
  const root = (await pane.count().catch(() => 0)) > 0 ? pane : page;
  const picker = await firstVisibleLocator(root, ASPECT_PICKER_SELECTORS);

  if (!picker) {
    return clickVisibleRadioOrOption(page, aspectRe);
  }

  const ariaLabel = ((await picker.locator.getAttribute('aria-label').catch(() => '')) || '').trim();
  const triggerText = cleanButtonLabel(await picker.locator.innerText().catch(() => ''));
  if (aspectRe.test(ariaLabel) || aspectRe.test(triggerText)) {
    return { selected: true, label: triggerText || ariaLabel };
  }

  await picker.locator.click();

  const optionSelector = '.cdk-overlay-pane [role="menuitemradio"], .cdk-overlay-pane [role="menuitem"], .cdk-overlay-pane [role="option"]';
  const menuDeadline = Date.now() + 1500;
  while (Date.now() < menuDeadline) {
    const cnt = await page.locator(optionSelector).count().catch(() => 0);
    if (cnt > 0) break;
    await sleep(100);
  }

  const menuOpts = page.locator(optionSelector);
  const count = await menuOpts.count().catch(() => 0);
  for (let i = 0; i < count; i += 1) {
    const opt = menuOpts.nth(i);
    if (!(await opt.isVisible().catch(() => false))) continue;
    if (!(await opt.isEnabled().catch(() => true))) continue;
    const text = cleanButtonLabel(await opt.innerText().catch(() => ''));
    if (!text || VIDEO_MODE_RE.test(text)) continue;
    if (aspectRe.test(text)) {
      await opt.click();
      await sleep(350);
      return { selected: true, label: text };
    }
  }

  await page.keyboard.press('Escape').catch(() => {});
  await sleep(250);
  return { selected: false, label: null };
}

/**
 * Configure native Google Flow settings inside the settings popover:
 * Image mode lock, model (must run before model-specific toggles), native resolution (1K/2K on NB3),
 * thinking level (low/medium/high), aspect ratio, and output count (1..4 — Flow defaults to x2!).
 * @param {import('playwright-core').Page} page
 * @param {{ model?: string | null, aspect?: string | null, count?: number, resolution?: string, thinking?: string | null, strictModel?: boolean }} options
 */
export async function configureGenerationSettings(
  page,
  { model = null, aspect = null, count = 1, resolution = 'max', thinking = null, strictModel = false } = {},
) {
  await ensureDirectComposerBar(page);
  const pop = await openSettingsPopover(page);

  let aspectAppliedInUi = !aspect;
  let countAppliedInUi = false;
  let modelApplied = !model;
  let selectedModelLabel = null;
  let genResolution = null;
  let thinkingApplied = !thinking;
  let modeCheck = null;

  try {
    // 1. Ensure Image radio is active before changing sub-options
    modeCheck = await ensureImageModeLocked(page, { keepOpen: true });

    // 2. Optional model switch via model picker dropdown (run BEFORE model-specific controls like 1K/2K)
    const picker = await firstVisibleLocator(page, MODEL_PICKER_SELECTORS);
    if (picker) {
      const currentLabel = cleanButtonLabel(await picker.locator.innerText().catch(() => ''));
      if (currentLabel) {
        selectedModelLabel = currentLabel;
      }

      if (model) {
        const cleanModel = String(model).trim();
        const modelRe =
          MODEL_ALIAS_MAP[cleanModel.toLowerCase()] ||
          new RegExp(cleanModel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

        if (modelRe.test(currentLabel)) {
          modelApplied = true;
        } else {
          await picker.locator.click();
          const menuSelector =
            '.cdk-overlay-pane [role="menuitem"], .cdk-overlay-pane [role="menuitemradio"], .cdk-overlay-pane [role="option"]';
          const menuDeadline = Date.now() + 1500;
          while (Date.now() < menuDeadline) {
            if ((await page.locator(menuSelector).count().catch(() => 0)) > 0) break;
            await sleep(100);
          }

          const menuOpt = page.locator(menuSelector).filter({ hasText: modelRe });
          const mCount = await menuOpt.count().catch(() => 0);
          for (let i = 0; i < mCount; i += 1) {
            const opt = menuOpt.nth(i);
            if (!(await opt.isVisible().catch(() => false))) continue;
            if (!(await opt.isEnabled().catch(() => true))) continue;
            const label = cleanButtonLabel(await opt.innerText().catch(() => '')) || cleanModel;
            await opt.click();
            await sleep(450);
            modelApplied = true;
            selectedModelLabel = label;
            break;
          }
          if (!modelApplied) {
            await page.keyboard.press('Escape').catch(() => {});
            await sleep(250);
          }
        }
      }
    }

    // 3. Native generation resolution toggle (1K / 2K on models such as Nano Banana 3)
    const targetGenResKey = resolution === '1k' ? '1k' : '2k';
    const genResRes = await clickVisibleRadioOrOption(page, GEN_RESOLUTION_MAP[targetGenResKey]);
    if (genResRes.selected) {
      genResolution = genResRes.label;
    }

    // 4. Thinking level (思考等级: 低 / 中 / 高) when explicitly requested
    if (thinking && THINKING_OPTION_MAP[thinking]) {
      const thinkRes = await clickVisibleRadioOrOption(page, THINKING_OPTION_MAP[thinking]);
      thinkingApplied = thinkRes.selected;
    }

    // 5. Apply native aspect ratio if requested
    if (aspect) {
      const aspectRes = await selectAspectRatioInPopover(page, aspect);
      aspectAppliedInUi = aspectRes.selected;
    }

    // 6. Always enforce output count (Flow defaults to x2!)
    const countRe = new RegExp(`^x?${count}(?:\\s*(?:outputs?|images?|张))?$`, 'i');
    const countRes = await clickVisibleRadioOrOption(page, countRe);
    countAppliedInUi = countRes.selected;

    // Final verification inside popover before closing
    const finalMode = await verifyImageModeActive(page);
    if (!finalMode.active || finalMode.videoActive) {
      throw new FlowWebError(
        'IMAGE_MODE_NOT_CONFIRMED',
        `Image mode was lost after configuring settings (${finalMode.evidence}).`,
      );
    }
    modeCheck = finalMode;
  } finally {
    if (pop.opened || (await isModeRadioPopoverOpen(page))) {
      await closeSettingsPopover(page);
    }
  }

  if (model && !modelApplied) {
    const msg = `Requested model "${model}" was not found in Flow model menu.`;
    if (strictModel) {
      throw new FlowWebError('SELECTOR_NOT_FOUND', msg);
    }
    logProgress(`Warning: ${msg}`, { important: true });
  }

  if (!countAppliedInUi) {
    logProgress(`Warning: Could not match native output count x${count}; Flow default may apply.`, { important: true });
  }

  if (thinking && !thinkingApplied) {
    logProgress(`Warning: Could not match thinking level "${thinking}" in popover.`, { important: true });
  }

  return {
    modelApplied,
    selectedModelLabel,
    genResolution,
    thinkingApplied,
    aspectAppliedInUi,
    countAppliedInUi,
    imageModeCheck: modeCheck,
  };
}

async function handleUploadRightsConsentIfPresent(page, waitMs = 2500) {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const dialogBtns = page.locator('.mat-mdc-dialog-panel button, [role="dialog"] button');
    const count = await dialogBtns.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const btn = dialogBtns.nth(i);
      if (!(await btn.isVisible().catch(() => false))) continue;
      const text = ((await btn.innerText().catch(() => '')) || '').trim().replace(/\s+/g, ' ');
      if (UPLOAD_CONSENT_AGREE_RE.test(text)) {
        logProgress(`Accepting image rights confirmation dialog ("${text}")...`);
        await btn.click();
        await sleep(600);
        return true;
      }
    }
    await sleep(250);
  }
  return false;
}

/**
 * Dismiss any non-blocking overlay backdrops (such as the asset picker or menus)
 * so the composer and generate buttons are clickable. Never auto-dismisses auth/credits dialogs.
 * @param {import('playwright-core').Page} page
 */
export async function dismissOverlayBackdrops(page, timeoutMs = 4000) {
  await assertCreditsOk(page);
  await handleUploadRightsConsentIfPresent(page, 400);

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const backdropCount = await page.locator('.cdk-overlay-backdrop').count().catch(() => 0);
    if (backdropCount === 0) {
      return true;
    }

    // If add-menu-trigger shows "close", click it to cleanly close the asset picker
    const addTrig = await firstVisibleLocator(page, ADD_REFERENCE_SELECTORS);
    if (addTrig) {
      const trigText = ((await addTrig.locator.innerText().catch(() => '')) || '').trim().toLowerCase();
      if (trigText === 'close') {
        await addTrig.locator.click({ force: true }).catch(() => {});
        await sleep(350);
        continue;
      }
    }

    await page.keyboard.press('Escape').catch(() => {});
    await sleep(350);

    if ((await page.locator('.cdk-overlay-backdrop').count().catch(() => 0)) > 0) {
      await page
        .locator('.cdk-overlay-backdrop')
        .last()
        .click({ position: { x: 10, y: 10 }, force: true })
        .catch(() => {});
      await sleep(350);
    }
  }

  return (await page.locator('.cdk-overlay-backdrop').count().catch(() => 0)) === 0;
}

async function openAssetPicker(page) {
  if ((await page.locator('.cdk-overlay-pane button.asset-item, .cdk-overlay-pane button').filter({ hasText: UPLOAD_MENU_FILE_ITEM_RE }).count().catch(() => 0)) > 0) {
    return true;
  }
  const trigger = await firstVisibleLocator(page, ADD_REFERENCE_SELECTORS);
  if (!trigger) {
    return false;
  }
  await trigger.locator.click();
  await sleep(600);
  return true;
}

async function waitForUploadedAssetsReady(page, fileNames, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await assertCreditsOk(page);
    await handleUploadRightsConsentIfPresent(page, 250);

    // Check asset items inside the open overlay pane
    const status = await page.evaluate(
      ({ names, uploadingSource }) => {
        const uploadingRe = new RegExp(uploadingSource, 'i');
        const items = Array.from(document.querySelectorAll('.cdk-overlay-pane button.asset-item'));
        const itemInfos = items.map((el) => ({
          text: (el.innerText || '').trim().replace(/\s+/g, ' '),
          hasSpinner: Boolean(el.querySelector('[role="progressbar"], mat-spinner, mat-progress-spinner, circle')),
        }));

        const allMatchedReady = names.every((name) => {
          const match = itemInfos.find((it) => it.text.includes(name));
          return match && !match.hasSpinner && !uploadingRe.test(match.text);
        });

        const anyUploading = itemInfos.some((it) => it.hasSpinner || uploadingRe.test(it.text));
        return { allMatchedReady, anyUploading, count: itemInfos.length };
      },
      { names: fileNames, uploadingSource: UPLOADING_TEXT_RE.source },
    );

    if (status.allMatchedReady) {
      return true;
    }
    await sleep(700);
  }
  return false;
}

async function selectUploadedTabIfPresent(page) {
  const tabs = page.locator('.cdk-overlay-pane [role="tab"]');
  const count = await tabs.count().catch(() => 0);
  for (let i = 0; i < count; i += 1) {
    const tab = tabs.nth(i);
    if (!(await tab.isVisible().catch(() => false))) continue;
    const text = ((await tab.innerText().catch(() => '')) || '').trim().replace(/\s+/g, ' ');
    if (UPLOADED_TAB_RE.test(text)) {
      await tab.click();
      await sleep(500);
      return true;
    }
  }
  return false;
}

async function countPromptChips(page) {
  return page
    .evaluate((chipSelector) => {
      return Array.from(document.querySelectorAll(chipSelector)).filter((im) => {
        const s = getComputedStyle(im);
        const r = im.getBoundingClientRect();
        return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      }).length;
    }, PROMPT_CHIP_IMAGE_SELECTOR)
    .catch(() => 0);
}

async function waitForPromptChipsReady(page, expectedCount, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = await page
      .evaluate((chipSelector) => {
        const chips = Array.from(document.querySelectorAll(chipSelector)).filter((im) => {
          const s = getComputedStyle(im);
          const r = im.getBoundingClientRect();
          return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
        });
        const allComplete = chips.every((im) => {
          const parent = im.parentElement;
          const hasSpinner = parent
            ? Boolean(parent.querySelector('[role="progressbar"], mat-spinner, mat-progress-spinner'))
            : false;
          return im.complete && (im.naturalWidth || 0) > 0 && !hasSpinner;
        });
        return { count: chips.length, allComplete };
      }, PROMPT_CHIP_IMAGE_SELECTOR)
      .catch(() => ({ count: 0, allComplete: false }));

    if (state.count >= expectedCount && state.allComplete) {
      return true;
    }
    await sleep(250);
  }
  return false;
}

/**
 * Prepare local reference files for upload, staging temporary uniquely-named copies
 * if multiple files share the same basename so they never collide in Flow's asset library.
 * @param {string[]} refPaths
 * @returns {{ resolvedPaths: string[], uploadPaths: string[], assetNames: string[], cleanup: () => void }}
 */
export function prepareUploadFiles(refPaths) {
  const resolvedPaths = (refPaths || []).map((p) => {
    const abs = path.resolve(p);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      throw new FlowWebError('INVALID_INPUT', `Reference image file not found: ${p}`);
    }
    return abs;
  });

  const basenameCounts = new Map();
  for (const abs of resolvedPaths) {
    const base = path.basename(abs);
    basenameCounts.set(base, (basenameCounts.get(base) || 0) + 1);
  }

  const hasDuplicateBasenames = Array.from(basenameCounts.values()).some((cnt) => cnt > 1);
  if (!hasDuplicateBasenames) {
    const assetNames = resolvedPaths.map((p) => path.basename(p));
    return {
      resolvedPaths,
      uploadPaths: resolvedPaths,
      assetNames,
      cleanup: () => {},
    };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gfi-upload-'));
  const uploadPaths = [];
  const assetNames = [];
  const seenNames = new Set();

  for (let i = 0; i < resolvedPaths.length; i += 1) {
    const abs = resolvedPaths[i];
    const base = path.basename(abs);
    if ((basenameCounts.get(base) || 0) > 1 || seenNames.has(base)) {
      const hash = crypto
        .createHash('sha1')
        .update(`${abs}:${i}`)
        .update(fs.readFileSync(abs))
        .digest('hex')
        .slice(0, 6);
      const uniqueBase = `${hash}_${base}`;
      const stagedPath = path.join(tmpDir, uniqueBase);
      fs.copyFileSync(abs, stagedPath);
      uploadPaths.push(stagedPath);
      assetNames.push(uniqueBase);
      seenNames.add(uniqueBase);
    } else {
      uploadPaths.push(abs);
      assetNames.push(base);
      seenNames.add(base);
    }
  }

  return {
    resolvedPaths,
    uploadPaths,
    assetNames,
    cleanup: () => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

async function selectAssetsFromOpenOrClosedPicker(page, baseNames, beforeChipCount) {
  let expectedChipCount = beforeChipCount;
  for (const name of baseNames) {
    const pickerVisible =
      (await page.locator('.cdk-overlay-pane button.asset-item').count().catch(() => 0)) > 0;
    if (!pickerVisible) {
      await openAssetPicker(page);
      await selectUploadedTabIfPresent(page);
    }

    const prefix = name.slice(0, Math.min(20, name.length));
    let targetItem = page
      .locator('.cdk-overlay-pane button.asset-item')
      .filter({ hasText: name })
      .first();

    if (!(await targetItem.isVisible().catch(() => false))) {
      targetItem = page
        .locator('.cdk-overlay-pane button.asset-item')
        .filter({ hasText: prefix })
        .first();
    }

    if (!(await targetItem.isVisible().catch(() => false))) {
      targetItem = page.locator('.cdk-overlay-pane button.asset-item').first();
    }

    if (await targetItem.isVisible().catch(() => false)) {
      await targetItem.click();
      expectedChipCount += 1;

      const attachDeadline = Date.now() + 2500;
      let attached = false;
      while (Date.now() < attachDeadline) {
        if ((await countPromptChips(page)) >= expectedChipCount) {
          attached = true;
          break;
        }
        await sleep(250);
      }

      if (!attached) {
        const detailAdd = page.locator('.cdk-overlay-pane button.detail-add-to-prompt-btn').first();
        if (await detailAdd.isVisible().catch(() => false)) {
          await detailAdd.click();
          await sleep(700);
        }
      }
    }
  }
}

/**
 * Re-attach already-uploaded reference assets directly from the current Flow Project's
 * "上传的内容 / Uploaded" asset picker without re-uploading from disk, falling back to
 * full attachReferenceImages if any asset is missing from the picker.
 * @param {import('playwright-core').Page} page
 * @param {string[]} assetNames
 * @param {string[]} [fallbackRefPaths]
 */
export async function reattachUploadedAssetsFromPicker(page, assetNames = [], fallbackRefPaths = []) {
  if ((!assetNames || assetNames.length === 0) && (!fallbackRefPaths || fallbackRefPaths.length === 0)) {
    return { method: 'none', count: 0 };
  }

  const targetNames =
    assetNames && assetNames.length > 0
      ? assetNames
      : fallbackRefPaths.map((p) => path.basename(p));

  await ensureDirectComposerBar(page);
  await dismissOverlayBackdrops(page, 1500);

  const currentChips = await countPromptChips(page);
  if (currentChips >= targetNames.length) {
    return { method: 'already_attached', count: currentChips };
  }

  logProgress(`Re-selecting ${targetNames.length} uploaded reference image(s) from project library...`);
  try {
    await openAssetPicker(page);
    await selectUploadedTabIfPresent(page);
    await selectAssetsFromOpenOrClosedPicker(page, targetNames, currentChips);
    await dismissOverlayBackdrops(page, 3000);
    await waitForPromptChipsReady(page, targetNames.length, 5000);

    const afterChips = await countPromptChips(page);
    if (afterChips >= targetNames.length) {
      return { method: 'picker_reselect', count: afterChips };
    }
  } catch (err) {
    logProgress(`Picker re-select warning (${err.message}); falling back to full upload...`, { important: true });
    await dismissOverlayBackdrops(page, 2000).catch(() => {});
  }

  if (fallbackRefPaths && fallbackRefPaths.length > 0) {
    await attachReferenceImages(page, fallbackRefPaths);
    return { method: 'reupload_fallback', count: await countPromptChips(page) };
  }

  return { method: 'incomplete', count: await countPromptChips(page) };
}

/**
 * Attach local reference image(s) (Ingredients / prompt media upload) in Google Flow.
 * Handles Flow's upload rights consent modal, multi-file upload completion, and attaching
 * each uploaded asset from the picker to the prompt bar without leaving blocking overlays.
 * @param {import('playwright-core').Page} page
 * @param {string[]} refPaths
 */
export async function attachReferenceImages(page, refPaths) {
  if (!refPaths || refPaths.length === 0) {
    return [];
  }

  const { resolvedPaths: resolved, uploadPaths, assetNames: baseNames, cleanup } =
    prepareUploadFiles(refPaths);

  try {
    await ensureDirectComposerBar(page);
    await dismissOverlayBackdrops(page, 1500);
    logProgress(`Attaching ${resolved.length} reference image(s) to Google Flow...`);

    const beforeChipCount = await countPromptChips(page);
    const trigger = await firstVisibleLocator(page, ADD_REFERENCE_SELECTORS);
    if (!trigger) {
      const directInput = page.locator(FILE_INPUT_SELECTORS[0]);
      if ((await directInput.count().catch(() => 0)) > 0) {
        await directInput.first().setInputFiles(uploadPaths);
        await handleUploadRightsConsentIfPresent(page, 2500);
        await sleep(2500);
        await dismissOverlayBackdrops(page);
        return resolved;
      }
      throw new FlowWebError(
        'SELECTOR_NOT_FOUND',
        'Could not find Add Asset / Ingredient trigger in Google Flow.',
      );
    }

    // Trigger upload via add-menu-trigger + 上传媒体 / Upload media
    let uploadedAll = false;
    const immediateFcPromise = page.waitForEvent('filechooser', { timeout: 2500 }).catch(() => null);
    await trigger.locator.click();
    const immediateFc = await immediateFcPromise;

    if (immediateFc) {
      if (immediateFc.isMultiple() || uploadPaths.length === 1) {
        await immediateFc.setFiles(uploadPaths);
        await handleUploadRightsConsentIfPresent(page, 2500);
      } else {
        await immediateFc.setFiles([uploadPaths[0]]);
        await handleUploadRightsConsentIfPresent(page, 2500);
      }
      uploadedAll = true;
    } else {
      await sleep(500);
      const uploadBtn = await findVisibleByNormalizedText(
        page,
        '.cdk-overlay-pane button, button, [role="menuitem"], [role="option"]',
        UPLOAD_MENU_FILE_ITEM_RE,
      );

      if (uploadBtn) {
        const nextFcPromise = page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null);
        await uploadBtn.locator.click();
        const fc = await nextFcPromise;
        if (fc) {
          if (fc.isMultiple() || uploadPaths.length === 1) {
            await fc.setFiles(uploadPaths);
            await handleUploadRightsConsentIfPresent(page, 2500);
          } else {
            await fc.setFiles([uploadPaths[0]]);
            await handleUploadRightsConsentIfPresent(page, 2500);
            for (let i = 1; i < uploadPaths.length; i += 1) {
              await openAssetPicker(page);
              const nextBtn = await findVisibleByNormalizedText(
                page,
                '.cdk-overlay-pane button, button',
                UPLOAD_MENU_FILE_ITEM_RE,
              );
              if (!nextBtn) break;
              const singleFcPromise = page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null);
              await nextBtn.locator.click();
              const singleFc = await singleFcPromise;
              if (singleFc) {
                await singleFc.setFiles([uploadPaths[i]]);
                await handleUploadRightsConsentIfPresent(page, 1500);
              }
            }
          }
          uploadedAll = true;
        }
      }

      if (!uploadedAll) {
        const directInput = page.locator(FILE_INPUT_SELECTORS[0]);
        if ((await directInput.count().catch(() => 0)) > 0) {
          await directInput.first().setInputFiles(uploadPaths);
          await handleUploadRightsConsentIfPresent(page, 2500);
          uploadedAll = true;
        }
      }
    }

    if (!uploadedAll) {
      await dismissOverlayBackdrops(page, 2000);
      throw new FlowWebError(
        'SELECTOR_NOT_FOUND',
        'Failed to trigger file chooser for uploading reference images in Google Flow.',
      );
    }

    // Wait for uploads to complete inside the picker
    await selectUploadedTabIfPresent(page);
    const ready = await waitForUploadedAssetsReady(page, baseNames, 45000);
    if (!ready) {
      logProgress('Warning: Upload progress indicator did not clear cleanly within timeout; continuing...', { important: true });
    }
    await sleep(600);

    // Attach each uploaded asset to the prompt bar and verify chip count increments
    await selectAssetsFromOpenOrClosedPicker(page, baseNames, beforeChipCount);

    // Ensure all modal/backdrop overlays are dismissed before typing prompt
    const cleared = await dismissOverlayBackdrops(page, 4000);
    if (!cleared) {
      throw new FlowWebError(
        'SELECTOR_NOT_FOUND',
        'Upload modal overlay backdrop remained open and could not be dismissed.',
      );
    }

    // Wait for any background project-grid upload progress indicators to finish before snapshotting
    const gridDeadline = Date.now() + 15000;
    while (Date.now() < gridDeadline) {
      const stillUploadingGrid = await page
        .evaluate(() => {
          return Array.from(document.querySelectorAll('[role="progressbar"], mat-spinner, mat-progress-spinner')).some(
            (el) => {
              const s = getComputedStyle(el);
              const r = el.getBoundingClientRect();
              return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
            },
          );
        })
        .catch(() => false);
      if (!stillUploadingGrid) break;
      await sleep(500);
    }

    await waitForPromptChipsReady(page, beforeChipCount + resolved.length, 6000);
    await sleep(500);

    const afterChipCount = await countPromptChips(page);
    logProgress(
      `Attached reference images (prompt chip-image before=${beforeChipCount}, after=${afterChipCount}).`,
    );

    if (afterChipCount < beforeChipCount + resolved.length) {
      throw new FlowWebError(
        'SELECTOR_NOT_FOUND',
        `Uploaded ${resolved.length} reference image(s), but only ${afterChipCount - beforeChipCount} attached as prompt chip-image(s).`,
      );
    }

    Object.defineProperty(resolved, 'uploadedAssetNames', {
      value: baseNames,
      enumerable: false,
      configurable: true,
    });
    return resolved;
  } finally {
    cleanup();
  }
}

async function openTileMoreMenu(page, imgLocator) {
  await imgLocator.scrollIntoViewIfNeeded().catch(() => {});
  await imgLocator.hover().catch(() => {});
  await imgLocator.locator('xpath=..').hover().catch(() => {});
  await sleep(450);

  for (const xpath of ['xpath=..', 'xpath=../..', 'xpath=../../..']) {
    const container = imgLocator.locator(xpath);
    if ((await container.count().catch(() => 0)) === 0) continue;
    const moreBtn = await firstVisibleLocator(container, TILE_MORE_BUTTON_SELECTORS);
    if (moreBtn) {
      await moreBtn.locator.click();
      await sleep(450);
      if ((await page.locator('[role="menu"], .mat-mdc-menu-panel').count().catch(() => 0)) > 0) {
        return true;
      }
    }
  }
  return false;
}

async function closeAnyMenu(page) {
  for (let i = 0; i < 2; i += 1) {
    if ((await page.locator('[role="menu"], .mat-mdc-menu-panel').count().catch(() => 0)) === 0) {
      break;
    }
    await page.keyboard.press('Escape').catch(() => {});
    await sleep(250);
  }
}

/**
 * Attempt Flow's native "Add to prompt / 添加到提示" action on the latest generated image.
 * @param {import('playwright-core').Page} page
 */
export async function tryAddLatestImageToPrompt(page) {
  for (const sel of GENERATED_IMAGE_SELECTORS) {
    const imgs = page.locator(sel);
    const count = await imgs.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const img = imgs.nth(i);
      const isValid = await img
        .evaluate((el) => {
          if (el.closest('header, nav, [role="banner"], .header-user-button, a[aria-label*="Google"]')) {
            return false;
          }
          return (el.naturalWidth || 0) >= 256 && (el.naturalHeight || 0) >= 256;
        })
        .catch(() => false);
      if (!isValid) continue;
      if (!(await img.isVisible().catch(() => false))) continue;

      await img.scrollIntoViewIfNeeded().catch(() => {});
      await img.hover().catch(() => {});
      await img.locator('xpath=..').hover().catch(() => {});
      await sleep(450);

      for (const xpath of ['xpath=..', 'xpath=../..', 'xpath=../../..']) {
        const container = img.locator(xpath);
        if ((await container.count().catch(() => 0)) === 0) continue;
        const btn = container.locator('button, [role="menuitem"]').filter({ hasText: ADD_TO_PROMPT_RE });
        const bCount = await btn.count().catch(() => 0);
        for (let j = 0; j < bCount; j += 1) {
          if (await btn.nth(j).isVisible().catch(() => false)) {
            await btn.nth(j).click();
            await sleep(800);
            return { usedNative: true };
          }
        }
      }

      // Open the tile's More Options (⋮) menu and click "添加到提示" / "Add to prompt"
      const opened = await openTileMoreMenu(page, img);
      if (opened) {
        const menuBtn = page
          .locator('[role="menu"] button, [role="menu"] [role="menuitem"], .mat-mdc-menu-panel button')
          .filter({ hasText: ADD_TO_PROMPT_RE });
        const mCount = await menuBtn.count().catch(() => 0);
        for (let j = 0; j < mCount; j += 1) {
          if (await menuBtn.nth(j).isVisible().catch(() => false)) {
            await menuBtn.nth(j).click();
            await sleep(900);
            await closeAnyMenu(page);
            return { usedNative: true };
          }
        }
        await closeAnyMenu(page);
      }
      break;
    }
  }

  return { usedNative: false };
}

/**
 * Snapshot existing large workspace images, grid tile count, and existing alert texts before prompt submission.
 * @param {import('playwright-core').Page} page
 */
export async function snapshotProjectImages(page) {
  return page.evaluate(
    ({ imageSelectors, tileSelectors, alertSelectors }) => {
      const vh = window.innerHeight || 900;
      const isVisible = (el) => {
        if (!el) return false;
        const st = window.getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };

      const imageKeys = [];
      const seen = new Set();
      for (const sel of imageSelectors) {
        for (const img of document.querySelectorAll(sel)) {
          if (seen.has(img)) continue;
          seen.add(img);
          if (img.closest('header, nav, [role="banner"], .header-user-button, a[aria-label*="Google"], .cdk-overlay-pane')) {
            continue;
          }
          const rect = img.getBoundingClientRect();
          if (rect.top > vh * 0.78 && !img.closest('flow-image-tile, flow-grid-tile-container')) {
            continue;
          }
          const src = img.currentSrc || img.src || '';
          if (src && (img.naturalWidth >= 128 || src.startsWith('blob:') || src.startsWith('data:image/'))) {
            imageKeys.push(src);
          }
        }
      }

      const tiles = new Set();
      for (const sel of tileSelectors) {
        for (const t of document.querySelectorAll(sel)) {
          if (isVisible(t)) tiles.add(t);
        }
      }

      const existingAlertTexts = [];
      for (const sel of alertSelectors) {
        for (const el of document.querySelectorAll(sel)) {
          if (!isVisible(el)) continue;
          const txt = (el.innerText || '').trim().replace(/\s+/g, ' ');
          if (txt && txt.length <= 400) existingAlertTexts.push(txt);
        }
      }

      return {
        imageKeys,
        tileCount: tiles.size,
        existingAlertTexts,
      };
    },
    {
      imageSelectors: GENERATED_IMAGE_SELECTORS,
      tileSelectors: GRID_TILE_SELECTORS,
      alertSelectors: SNACKBAR_AND_ALERT_SELECTORS,
    },
  );
}

/**
 * Wait until the Generate button is visible and enabled (not disabled while reference chips finish binding).
 * @param {import('playwright-core').Page} page
 * @param {number} [timeoutMs]
 */
export async function waitForGenerateButtonEnabled(page, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  let lastFound = null;

  while (Date.now() < deadline) {
    const genBtn = await firstVisibleLocator(page, GENERATE_BUTTON_SELECTORS);
    if (genBtn) {
      lastFound = genBtn;
      const isEnabled = await genBtn.locator
        .evaluate((el) => {
          const disabledAttr = el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';
          const cls = typeof el.className === 'string' ? el.className : '';
          return !disabledAttr && !/\bmat-mdc-button-disabled\b/i.test(cls);
        })
        .catch(() => false);

      if (isEnabled) {
        return { enabled: true, locator: genBtn.locator, selector: genBtn.selector };
      }
    }
    await sleep(250);
  }

  return {
    enabled: false,
    locator: lastFound?.locator || null,
    selector: lastFound?.selector || null,
  };
}

/**
 * Enter prompt text into Google Flow's composer, wait for the Generate button to enable,
 * click Generate, and verify within 5s (up to 2 automatic re-clicks) that submission actually triggered.
 * @param {import('playwright-core').Page} page
 * @param {string} promptText
 * @param {{ imageKeys?: string[], tileCount?: number, existingAlertTexts?: string[] } | null} [beforeState]
 */
export async function submitPrompt(page, promptText, beforeState = null) {
  await assertCreditsOk(page);
  await dismissOverlayBackdrops(page, 2500);
  await ensureDirectComposerBar(page);

  const modeCheck = await verifyImageModeActive(page);
  if (!modeCheck.active || modeCheck.videoActive) {
    await ensureImageModeLocked(page);
  }

  const found = await firstVisibleLocator(page, COMPOSER_SELECTORS);
  if (!found) {
    throw new FlowWebError(
      'SELECTOR_NOT_FOUND',
      'Prompt input box not found on Google Flow.',
    );
  }

  const chipsBeforeSubmit = await countPromptChips(page);
  const baselineTiles = beforeState?.tileCount ?? 0;
  const baselineAlerts = new Set(beforeState?.existingAlertTexts || []);

  const composer = found.locator;
  const tagName = await composer.evaluate((el) => el.tagName.toLowerCase()).catch(() => '');

  await composer.click();
  await composer.focus();

  if (tagName === 'textarea' || tagName === 'input') {
    await composer.fill(promptText);
  } else {
    const selectAllKey = process.platform === 'darwin' ? 'Meta+A' : 'Control+A';
    await page.keyboard.press(selectAllKey).catch(() => {});
    await page.keyboard.press('Backspace').catch(() => {});
    await page.keyboard.insertText(promptText);
  }

  await sleep(350);

  // Wait for Generate button to become enabled (critical right after attaching reference image chips!)
  const btnReady = await waitForGenerateButtonEnabled(page, 10000);
  if (!btnReady.locator) {
    throw new FlowWebError(
      'SELECTOR_NOT_FOUND',
      'Generate submit button not found on Google Flow.',
    );
  }
  if (!btnReady.enabled) {
    throw new FlowWebError(
      'SUBMISSION_NOT_TRIGGERED',
      'Generate button remained disabled for 10s after entering prompt and reference image(s).',
    );
  }

  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const currentReady = attempt === 1 ? btnReady : await waitForGenerateButtonEnabled(page, 2500);
    if (currentReady.locator && currentReady.enabled) {
      await currentReady.locator.click();
    } else if (attempt === 1 && currentReady.locator) {
      await currentReady.locator.click({ force: true }).catch(() => {});
    }

    // Poll up to 2.2s to confirm submission actually took effect
    const confirmDeadline = Date.now() + 2200;
    while (Date.now() < confirmDeadline) {
      await sleep(350);
      await assertAuthenticated(page);
      await assertCreditsOk(page);

      const triggerStatus = await page
        .evaluate(
          ({
            composerSelectors,
            chipSelector,
            tileSelectors,
            generatingSelectors,
            alertSelectors,
            prevAlerts,
            prevTiles,
            prevChips,
          }) => {
            const prevAlertSet = new Set(prevAlerts);
            const isVisible = (el) => {
              if (!el) return false;
              const st = window.getComputedStyle(el);
              if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            };

            let composerText = '';
            for (const sel of composerSelectors) {
              for (const el of document.querySelectorAll(sel)) {
                if (isVisible(el)) {
                  composerText = (el.innerText || el.value || '').trim();
                  break;
                }
              }
              if (composerText) break;
            }

            const currentChips = Array.from(document.querySelectorAll(chipSelector)).filter(isVisible).length;

            const tiles = new Set();
            let hasPercentTile = false;
            for (const sel of tileSelectors) {
              for (const t of document.querySelectorAll(sel)) {
                if (!isVisible(t)) continue;
                tiles.add(t);
                if (/\b\d{1,3}%/.test(t.innerText || '')) {
                  hasPercentTile = true;
                }
              }
            }

            let indicatorVisible = hasPercentTile;
            if (!indicatorVisible) {
              for (const sel of generatingSelectors) {
                for (const el of document.querySelectorAll(sel)) {
                  if (isVisible(el)) {
                    indicatorVisible = true;
                    break;
                  }
                }
                if (indicatorVisible) break;
              }
            }

            const newAlerts = [];
            for (const sel of alertSelectors) {
              for (const el of document.querySelectorAll(sel)) {
                if (!isVisible(el)) continue;
                const txt = (el.innerText || '').trim().replace(/\s+/g, ' ');
                if (txt && txt.length <= 400 && !prevAlertSet.has(txt)) {
                  newAlerts.push(txt);
                }
              }
            }

            const promptCleared = composerText.length === 0;
            const chipsCleared = prevChips > 0 && currentChips === 0;
            const tilesIncreased = tiles.size > prevTiles;

            let signal = null;
            if (indicatorVisible) signal = 'generating_indicator';
            else if (tilesIncreased) signal = 'new_grid_tile';
            else if (promptCleared) signal = 'prompt_cleared';
            else if (chipsCleared) signal = 'chips_cleared';
            else if (newAlerts.length > 0) signal = 'alert_appeared';

            return {
              triggered: Boolean(signal),
              signal,
              composerTextLength: composerText.length,
            };
          },
          {
            composerSelectors: COMPOSER_SELECTORS,
            chipSelector: PROMPT_CHIP_IMAGE_SELECTOR,
            tileSelectors: GRID_TILE_SELECTORS,
            generatingSelectors: GENERATING_INDICATOR_SELECTORS,
            alertSelectors: SNACKBAR_AND_ALERT_SELECTORS,
            prevAlerts: Array.from(baselineAlerts),
            prevTiles: baselineTiles,
            prevChips: chipsBeforeSubmit,
          },
        )
        .catch(() => ({ triggered: false, signal: null, composerTextLength: promptText.length }));

      if (triggerStatus.triggered) {
        return {
          submittedVia: btnReady.selector,
          attempts: attempt,
          triggerSignal: triggerStatus.signal,
        };
      }
    }

    if (attempt < maxAttempts) {
      logProgress(`Submission not yet detected after click #${attempt}; re-clicking Generate button...`);
    }
  }

  throw new FlowWebError(
    'SUBMISSION_NOT_TRIGGERED',
    `Clicked Generate button ${maxAttempts} times, but Google Flow did not start generation or clear the prompt.`,
    { promptLength: promptText.length },
  );
}

/**
 * Wait for expectedCount new completed images in the Flow workspace, with fast-fail detection
 * for policy/safety blocks, error snackbars/failed tiles, and 25s no-progress idle states.
 * @param {import('playwright-core').Page} page
 * @param {{ imageKeys: string[], tileCount?: number, existingAlertTexts?: string[] }} beforeState
 * @param {{ expectedCount?: number, timeoutMs?: number, idleTimeoutMs?: number }} [options]
 */
export async function waitForGeneratedImages(
  page,
  beforeState,
  { expectedCount = 1, timeoutMs = 120000, idleTimeoutMs = 25000 } = {},
) {
  const deadline = Date.now() + timeoutMs;
  const knownSrcs = new Set(beforeState.imageKeys || []);
  const baselineAlerts = new Set(beforeState.existingAlertTexts || []);
  let lastNewCount = 0;
  let stableSince = null;
  let idleNoImageSince = null;
  let alertSeenSince = null;

  logProgress(`Waiting for ${expectedCount} generated image(s) from Google Flow...`);

  while (Date.now() < deadline) {
    await assertAuthenticated(page);
    await assertCreditsOk(page);

    const state = await page.evaluate(
      ({
        imageSelectors,
        generatingSelectors,
        tileSelectors,
        alertSelectors,
        policySource,
        failureSource,
        prevKeys,
        prevAlerts,
      }) => {
        const prevKeySet = new Set(prevKeys);
        const prevAlertSet = new Set(prevAlerts);
        const policyRe = new RegExp(policySource, 'i');
        const failureRe = new RegExp(failureSource, 'i');

        const isVisible = (el) => {
          if (!el) return false;
          const st = window.getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };

        let isGenerating = false;
        for (const sel of generatingSelectors) {
          for (const el of document.querySelectorAll(sel)) {
            if (isVisible(el)) {
              isGenerating = true;
              break;
            }
          }
          if (isGenerating) break;
        }

        const tiles = [];
        const tileSet = new Set();
        for (const sel of tileSelectors) {
          for (const t of document.querySelectorAll(sel)) {
            if (!tileSet.has(t) && isVisible(t)) {
              tileSet.add(t);
              tiles.push(t);
            }
          }
        }

        const failedTileTexts = [];
        for (const t of tiles) {
          const txt = (t.innerText || '').trim().replace(/\s+/g, ' ');
          if (/\b\d{1,3}%/.test(txt) || t.querySelector('[role="progressbar"], mat-spinner, mat-progress-spinner')) {
            isGenerating = true;
            continue;
          }
          const hasLoadedLargeImg = Array.from(t.querySelectorAll('img')).some(
            (im) => im.complete && (im.naturalWidth || 0) >= 256,
          );
          if (!hasLoadedLargeImg && txt && (policyRe.test(txt) || failureRe.test(txt))) {
            failedTileTexts.push(txt.slice(0, 240));
          }
        }

        const newImages = [];
        const seen = new Set();
        for (const sel of imageSelectors) {
          for (const img of document.querySelectorAll(sel)) {
            if (seen.has(img)) continue;
            seen.add(img);
            if (img.closest('header, nav, [role="banner"], .header-user-button, a[aria-label*="Google"], .cdk-overlay-pane')) {
              continue;
            }
            const src = img.currentSrc || img.src || '';
            if (!src || prevKeySet.has(src)) continue;
            const w = img.naturalWidth || 0;
            const h = img.naturalHeight || 0;
            const r = img.getBoundingClientRect();
            const inPromptBar = r.top > window.innerHeight * 0.78 && !img.closest('flow-image-tile, flow-grid-tile-container');
            if (!inPromptBar && w >= 256 && h >= 256 && img.complete && isVisible(img) && r.width >= 100) {
              newImages.push({
                src,
                alt: img.alt || '',
                naturalWidth: w,
                naturalHeight: h,
              });
            }
          }
        }

        const newAlerts = [];
        for (const sel of alertSelectors) {
          for (const el of document.querySelectorAll(sel)) {
            if (!isVisible(el)) continue;
            const txt = (el.innerText || '').trim().replace(/\s+/g, ' ');
            if (txt && txt.length <= 400 && !prevAlertSet.has(txt)) {
              newAlerts.push(txt);
            }
          }
        }

        return {
          isGenerating,
          tileCount: tiles.length,
          newImages,
          newAlerts: Array.from(new Set(newAlerts)),
          failedTileTexts: Array.from(new Set(failedTileTexts)),
        };
      },
      {
        imageSelectors: GENERATED_IMAGE_SELECTORS,
        generatingSelectors: GENERATING_INDICATOR_SELECTORS,
        tileSelectors: GRID_TILE_SELECTORS,
        alertSelectors: SNACKBAR_AND_ALERT_SELECTORS,
        policySource: POLICY_BLOCK_RE.source,
        failureSource: GENERATION_FAILURE_TEXT_RE.source,
        prevKeys: Array.from(knownSrcs),
        prevAlerts: Array.from(baselineAlerts),
      },
    );

    if (state.newImages.length !== lastNewCount) {
      lastNewCount = state.newImages.length;
      stableSince = Date.now();
    }

    if (state.newImages.length >= expectedCount) {
      if (!state.isGenerating || (stableSince && Date.now() - stableSince >= 2500)) {
        return state.newImages.slice(0, expectedCount);
      }
    } else if (!state.isGenerating && state.newImages.length > 0) {
      if (stableSince && Date.now() - stableSince >= 4000) {
        return state.newImages;
      }
    }

    const candidateErrors = [...state.newAlerts, ...state.failedTileTexts];
    if (candidateErrors.length > 0 && state.newImages.length === 0) {
      if (alertSeenSince === null) {
        alertSeenSince = Date.now();
      }
      const joined = candidateErrors.join(' | ');
      const isPolicy = POLICY_BLOCK_RE.test(joined);
      const isExplicitFailure = GENERATION_FAILURE_TEXT_RE.test(joined);

      if ((isPolicy || isExplicitFailure || !state.isGenerating) && Date.now() - alertSeenSince >= 1500) {
        if (isPolicy) {
          throw new FlowWebError(
            'POLICY_OR_SAFETY_BLOCKED',
            `Google Flow blocked image generation due to safety/policy restrictions: ${joined}`,
            { alerts: candidateErrors },
          );
        }
        if (isExplicitFailure || !state.isGenerating) {
          throw new FlowWebError(
            'GENERATION_FAILED',
            `Google Flow reported a generation failure: ${joined}`,
            { alerts: candidateErrors },
          );
        }
      }
    } else {
      alertSeenSince = null;
    }

    if (!state.isGenerating && state.newImages.length === 0) {
      if (idleNoImageSince === null) {
        idleNoImageSince = Date.now();
      } else if (Date.now() - idleNoImageSince >= idleTimeoutMs) {
        throw new FlowWebError(
          'GENERATION_FAILED',
          `Google Flow showed no active generation progress or new image for ${Math.round(idleTimeoutMs / 1000)}s after submission.`,
          {
            alerts: candidateErrors,
            tileCount: state.tileCount,
            beforeTileCount: beforeState.tileCount ?? null,
          },
        );
      }
    } else {
      idleNoImageSince = null;
    }

    await sleep(1000);
  }

  throw new FlowWebError(
    'GENERATION_TIMEOUT',
    `Timed out after ${Math.round(timeoutMs / 1000)}s waiting for Google Flow image generation.`,
  );
}

async function locateImageElement(page, targetSrc) {
  for (const sel of GENERATED_IMAGE_SELECTORS) {
    const imgs = page.locator(sel);
    const count = await imgs.count().catch(() => 0);
    for (let i = count - 1; i >= 0; i -= 1) {
      const candidate = imgs.nth(i);
      const src = await candidate.evaluate((el) => el.currentSrc || el.src || '').catch(() => '');
      if (src === targetSrc && (await candidate.isVisible().catch(() => false))) {
        return candidate;
      }
    }
  }
  return null;
}

async function findDownloadButtonNearImage(page, imgLocator) {
  for (const xpath of ['xpath=..', 'xpath=../..', 'xpath=../../..', 'xpath=../../../..']) {
    const container = imgLocator.locator(xpath);
    if ((await container.count().catch(() => 0)) === 0) continue;

    const btn = await firstVisibleLocator(container, DOWNLOAD_BUTTON_SELECTORS);
    if (btn) {
      return btn.locator;
    }

    const byRole = container.locator('button, a').filter({ hasText: DOWNLOAD_BUTTON_RE });
    const count = await byRole.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      if (await byRole.nth(i).isVisible().catch(() => false)) {
        return byRole.nth(i);
      }
    }
  }
  return null;
}

function finalizeOutputFile({ outputArg, prompt, buffer, index, total, cwd }) {
  const detectedExt = detectImageExtension(buffer);
  if (!detectedExt) {
    throw new FlowWebError(
      'DOWNLOAD_FAILED',
      'Downloaded payload is not a valid image (PNG/JPG/WEBP/GIF).',
      { byteLength: buffer?.length ?? 0 },
    );
  }
  if (buffer.length < 1024) {
    throw new FlowWebError(
      'DOWNLOAD_FAILED',
      `Downloaded image is suspiciously small (${buffer.length} bytes).`,
    );
  }

  const finalPath = resolveOutputPath({
    output: outputArg,
    prompt,
    ext: detectedExt,
    index,
    total,
    cwd,
  });

  fs.mkdirSync(path.dirname(finalPath), { recursive: true });
  fs.writeFileSync(finalPath, buffer);
  return { finalPath, ext: detectedExt, fileSizeBytes: buffer.length };
}

/**
 * Download generated images, prioritizing Flow's Download button + resolution submenu,
 * falling back cleanly to authenticated in-page fetch of image src.
 * @param {import('playwright-core').Page} page
 * @param {Array<{ src: string }>} images
 * @param {{ output?: string, prompt?: string, resolution?: string, cwd?: string }} options
 */
export async function downloadGeneratedImages(
  page,
  images,
  { output, prompt = '', resolution = 'max', cwd = process.cwd() } = {},
) {
  const total = images.length;
  const results = [];

  for (let idx = 0; idx < total; idx += 1) {
    const imageTarget = images[idx];
    const itemIndex = idx + 1;
    let downloaded = null;

    const imgLocator = await locateImageElement(page, imageTarget.src);
    if (imgLocator) {
      await imgLocator.scrollIntoViewIfNeeded().catch(() => {});
      await imgLocator.hover().catch(() => {});
      await imgLocator.locator('xpath=..').hover().catch(() => {});
      await sleep(450);

      let download = null;
      const directDownloadBtn = await findDownloadButtonNearImage(page, imgLocator);

      try {
        if (directDownloadBtn) {
          logProgress(`Downloading image ${itemIndex}/${total} via Flow download button...`);
          const dlPromise = page.waitForEvent('download', { timeout: 6000 }).catch(() => null);
          await directDownloadBtn.click();
          download = await dlPromise;
        } else {
          // Open tile's More Options (⋮) menu -> hover/click "下载" -> choose resolution submenu
          const menuOpened = await openTileMoreMenu(page, imgLocator);
          if (menuOpened) {
            const dlMenuItem = page
              .locator('[role="menu"] button, [role="menu"] [role="menuitem"], .mat-mdc-menu-panel button')
              .filter({ hasText: DOWNLOAD_BUTTON_RE })
              .first();
            if (await dlMenuItem.isVisible().catch(() => false)) {
              logProgress(`Downloading image ${itemIndex}/${total} via Flow tile menu...`);
              await dlMenuItem.hover();
              await sleep(450);

              // Check if resolution submenu (e.g. 1K 原始尺寸, 2K, 4K) opened
              const candidatePatterns =
                resolution === '4k'
                  ? [
                      RESOLUTION_OPTION_MAP['4k'],
                      RESOLUTION_OPTION_MAP['2k'],
                      /原始尺寸|original/i,
                      RESOLUTION_OPTION_MAP['1k'],
                    ]
                  : resolution === '2k'
                    ? [
                        RESOLUTION_OPTION_MAP['2k'],
                        /原始尺寸|original/i,
                        RESOLUTION_OPTION_MAP['1k'],
                      ]
                    : resolution === '1k'
                      ? [RESOLUTION_OPTION_MAP['1k'], /原始尺寸|original/i]
                      : [
                          /原始尺寸|original/i,
                          RESOLUTION_OPTION_MAP['2k'],
                          RESOLUTION_OPTION_MAP['1k'],
                          RESOLUTION_OPTION_MAP.max,
                        ];
              const menuLocator = page.locator(
                '[role="menu"] button, [role="menu"] [role="menuitem"], .mat-mdc-menu-panel button',
              );

              let clickedSub = false;
              let warnedDisabled = false;
              for (const pat of candidatePatterns) {
                const resOptions = menuLocator.filter({ hasText: pat });
                const optCount = await resOptions.count().catch(() => 0);
                for (let j = 0; j < optCount; j += 1) {
                  const opt = resOptions.nth(j);
                  if (!(await opt.isVisible().catch(() => false))) continue;
                  if (!(await opt.isEnabled().catch(() => false))) {
                    if (!warnedDisabled && (resolution === '4k' || resolution === '2k')) {
                      logProgress(`Requested ${resolution.toUpperCase()} download option is disabled; falling back to available resolution...`, { important: true });
                      warnedDisabled = true;
                    }
                    continue;
                  }
                  const subDlPromise = page.waitForEvent('download', { timeout: 30000 }).catch(() => null);
                  await opt.click();
                  download = await subDlPromise;
                  clickedSub = true;
                  break;
                }
                if (clickedSub) break;
              }

              if (!clickedSub) {
                const directMenuDl = page.waitForEvent('download', { timeout: 6000 }).catch(() => null);
                await dlMenuItem.click().catch(() => {});
                download = await directMenuDl;
              }
            }
          }
        }

        if (!download) {
          await sleep(350);
          const resRe = RESOLUTION_OPTION_MAP[resolution] || RESOLUTION_OPTION_MAP.max;
          const resOptions = page
            .locator('[role="menuitem"], [role="option"], button, a')
            .filter({ hasText: resRe });
          const optCount = await resOptions.count().catch(() => 0);

          for (let j = 0; j < optCount; j += 1) {
            const opt = resOptions.nth(j);
            if (!(await opt.isVisible().catch(() => false))) continue;
            if (!(await opt.isEnabled().catch(() => false))) continue;
            const subDlPromise = page.waitForEvent('download', { timeout: 25000 }).catch(() => null);
            await opt.click();
            download = await subDlPromise;
            break;
          }
        }

        if (download) {
          const tmpPath = path.join(
            os.tmpdir(),
            `flow-dl-${Date.now()}-${Math.random().toString(16).slice(2)}.bin`,
          );
          await download.saveAs(tmpPath);
          const buffer = fs.readFileSync(tmpPath);
          fs.rmSync(tmpPath, { force: true });

          const saved = finalizeOutputFile({
            outputArg: output,
            prompt,
            buffer,
            index: itemIndex,
            total,
            cwd,
          });
          downloaded = {
            outputPath: saved.finalPath,
            fileSizeBytes: saved.fileSizeBytes,
            ext: saved.ext,
            downloadMethod: 'download_button',
            suggestedFilename: download.suggestedFilename(),
          };
        }
      } catch (err) {
        logProgress(`Flow download button attempt failed (${err.message}); using image src fallback...`, { important: true });
      } finally {
        await closeAnyMenu(page);
      }
    }

    if (!downloaded) {
      logProgress(`Fetching image ${itemIndex}/${total} from authenticated browser context...`);
      const base64Data = await page.evaluate(async (src) => {
        const res = await fetch(src, { credentials: 'include' });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} fetching generated image`);
        }
        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        const chunkSize = 0x8000;
        for (let i = 0; i < bytes.length; i += chunkSize) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
        }
        return btoa(binary);
      }, imageTarget.src);

      const buffer = Buffer.from(base64Data, 'base64');
      const saved = finalizeOutputFile({
        outputArg: output,
        prompt,
        buffer,
        index: itemIndex,
        total,
        cwd,
      });
      downloaded = {
        outputPath: saved.finalPath,
        fileSizeBytes: saved.fileSizeBytes,
        ext: saved.ext,
        downloadMethod: 'image_src_fallback',
        suggestedFilename: null,
      };
    }

    results.push(downloaded);
  }

  return results;
}

/**
 * Best-effort deletion of the current Flow Project when requested via `close --delete-project`.
 * @param {import('playwright-core').Page} page
 */
export async function deleteCurrentProject(page) {
  try {
    await closeAnyMenu(page);
    if ((await page.locator('.cdk-overlay-backdrop').count().catch(() => 0)) > 0) {
      await page.keyboard.press('Escape').catch(() => {});
      await sleep(300);
    }
    let menuTrigger = null;
    const menuDeadline = Date.now() + 5000;
    while (Date.now() < menuDeadline) {
      menuTrigger = await firstVisibleLocator(page, PROJECT_MENU_SELECTORS);
      if (menuTrigger) break;
      await sleep(300);
    }
    if (!menuTrigger) {
      return { deleted: false, reason: 'project_menu_not_found' };
    }
    await menuTrigger.locator.click();
    await sleep(400);

    const menuItems = page.locator(
      '[role="menu"] button, [role="menu"] [role="menuitem"], .mat-mdc-menu-panel button, [role="menuitem"]',
    );
    const count = await menuItems.count().catch(() => 0);
    let clickedDelete = false;
    for (let i = 0; i < count; i += 1) {
      const item = menuItems.nth(i);
      if (!(await item.isVisible().catch(() => false))) continue;
      const txt = ((await item.innerText().catch(() => '')) || '').trim().replace(/\s+/g, ' ');
      if (!txt || DELETE_PROJECT_SKIP_RE.test(txt)) continue;
      if (DELETE_PROJECT_RE.test(txt)) {
        await item.click();
        clickedDelete = true;
        break;
      }
    }
    if (!clickedDelete) {
      await page.keyboard.press('Escape').catch(() => {});
      return { deleted: false, reason: 'delete_option_not_found' };
    }

    await sleep(450);
    const confirmBtn = page
      .locator('[role="dialog"] button, [role="alertdialog"] button')
      .filter({ hasText: /delete|confirm|ok|删除|确认|确定/i });
    const cCount = await confirmBtn.count().catch(() => 0);
    for (let i = 0; i < cCount; i += 1) {
      if (await confirmBtn.nth(i).isVisible().catch(() => false)) {
        await confirmBtn.nth(i).click();
        await sleep(1000);
        return { deleted: true, reason: 'confirmed' };
      }
    }
    return { deleted: true, reason: 'clicked_without_confirm_dialog' };
  } catch (err) {
    return { deleted: false, reason: err.message };
  }
}

/**
 * Inspect live Google Flow DOM selectors for diagnostics and selector calibration.
 * @param {import('playwright-core').Page} page
 * @param {{ config: any, projectUrl?: string | null, openNewProject?: boolean, tryImageMode?: boolean, screenshotPath?: string | null }} options
 */
export async function diagnoseFlowPage(
  page,
  {
    config,
    projectUrl = null,
    openNewProject = false,
    tryImageMode = false,
    screenshotPath = null,
    verbose = false,
  },
) {
  const targetUrl = projectUrl || config.flowUrl;
  if (!FLOW_HOST_RE.test(page.url()) || projectUrl) {
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await sleep(2500);
  }

  const auth = await detectAuthOrChallenge(page);
  const credits = await detectCreditsOrQuotaBlock(page);

  let workspaceAttempt = null;
  if (!auth.blocked && !credits.blocked && openNewProject) {
    try {
      workspaceAttempt = await ensureProjectWorkspace(page, config, { projectUrl });
    } catch (err) {
      workspaceAttempt = { errorCode: err.code || 'ERROR', errorMessage: err.message };
    }
  }

  let imageModeAttempt = null;
  if (!auth.blocked && !credits.blocked && tryImageMode) {
    try {
      await ensureDirectComposerBar(page);
      imageModeAttempt = await ensureImageModeLocked(page);
    } catch (err) {
      imageModeAttempt = { active: false, errorCode: err.code || 'ERROR', errorMessage: err.message };
    }
  }

  const imageModeStatus = await verifyImageModeActive(page);

  const domReport = await page.evaluate(
    ({
      newProjSelectors,
      modeSelectors,
      settingsSelectors,
      aspectPickerSelectors,
      outputCountSelectors,
      refSelectors,
      composerSelectors,
      generateSelectors,
      imageSelectors,
      downloadSelectors,
      isVerbose,
    }) => {
      const inspectSelectors = (sels) => {
        const mapped = sels.map((sel) => {
          let els = [];
          try {
            els = Array.from(document.querySelectorAll(sel));
          } catch {
            return { selector: sel, total: 0, visible: 0, sampleLabels: [] };
          }
          const visible = els.filter((el) => {
            const st = window.getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0;
          });
          return {
            selector: sel,
            total: els.length,
            visible: visible.length,
            sampleLabels: visible.slice(0, 3).map((el) =>
              (el.getAttribute('aria-label') || el.innerText || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 80),
            ),
          };
        });
        return isVerbose ? mapped : mapped.filter((m) => m.visible > 0);
      };

      const visibleButtonsSample = isVerbose
        ? Array.from(
            document.querySelectorAll('button, [role="button"], [role="tab"], [role="radio"], [role="combobox"], a[aria-label]'),
          )
            .filter((el) => {
              const st = window.getComputedStyle(el);
              const r = el.getBoundingClientRect();
              return st.display !== 'none' && st.visibility !== 'hidden' && r.width > 0 && r.height > 0;
            })
            .slice(0, 80)
            .map((el) => ({
              tag: el.tagName.toLowerCase(),
              role: el.getAttribute('role') || null,
              ariaLabel: el.getAttribute('aria-label') || null,
              ariaSelected: el.getAttribute('aria-selected') || null,
              ariaPressed: el.getAttribute('aria-pressed') || null,
              ariaChecked: el.getAttribute('aria-checked') || null,
              dataTestId: el.getAttribute('data-testid') || el.getAttribute('data-test-id') || null,
              text: (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 60),
            }))
        : undefined;

      return {
        url: window.location.href,
        title: document.title,
        newProjectButtons: inspectSelectors(newProjSelectors),
        modeControls: inspectSelectors(modeSelectors),
        settingsButtons: inspectSelectors(settingsSelectors),
        aspectPickers: inspectSelectors(aspectPickerSelectors),
        outputCountControls: inspectSelectors(outputCountSelectors),
        referenceTriggers: inspectSelectors(refSelectors),
        composers: inspectSelectors(composerSelectors),
        generateButtons: inspectSelectors(generateSelectors),
        generatedImages: inspectSelectors(imageSelectors),
        downloadButtons: inspectSelectors(downloadSelectors),
        ...(visibleButtonsSample ? { visibleButtonsSample } : {}),
      };
    },
    {
      newProjSelectors: NEW_PROJECT_SELECTORS,
      modeSelectors: MODE_TAB_SELECTORS,
      settingsSelectors: SETTINGS_BUTTON_SELECTORS,
      aspectPickerSelectors: ASPECT_PICKER_SELECTORS,
      outputCountSelectors: OUTPUT_COUNT_SELECTORS,
      refSelectors: ADD_REFERENCE_SELECTORS,
      composerSelectors: COMPOSER_SELECTORS,
      generateSelectors: GENERATE_BUTTON_SELECTORS,
      imageSelectors: GENERATED_IMAGE_SELECTORS,
      downloadSelectors: DOWNLOAD_BUTTON_SELECTORS,
      isVerbose: Boolean(verbose),
    },
  );

  let savedScreenshot = null;
  if (screenshotPath) {
    const absShot = path.resolve(screenshotPath);
    fs.mkdirSync(path.dirname(absShot), { recursive: true });
    await page.screenshot({ path: absShot, fullPage: false });
    savedScreenshot = absShot;
  }

  return {
    auth,
    credits,
    workspaceAttempt,
    imageModeStatus,
    imageModeAttempt,
    screenshotPath: savedScreenshot,
    domReport,
  };
}
