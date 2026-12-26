#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import {
  bringWindowToFront,
  connectOrLaunchBrowser,
  createTab,
  disconnectBrowser,
  findTrackedPage,
  isCdpReady,
  tagPage,
} from '../lib/browser.mjs';
import { formatTimestamp, resolveConfig } from '../lib/config.mjs';
import {
  EXIT_CODES,
  FlowWebError,
  assertAuthenticated,
  assertCreditsOk,
  attachReferenceImages,
  configureGenerationSettings,
  deleteCurrentProject,
  diagnoseFlowPage,
  dismissOverlayBackdrops,
  downloadGeneratedImages,
  ensureImageModeLocked,
  ensureProjectWorkspace,
  reattachUploadedAssetsFromPicker,
  setVerboseLogging,
  snapshotProjectImages,
  submitPrompt,
  tryAddLatestImageToPrompt,
  waitForGeneratedImages,
  waitForLogin,
} from '../lib/flow.mjs';
import { composePrompt } from '../lib/prompt.mjs';
import {
  getSession,
  listSessions,
  makeSessionId,
  makeWindowName,
  removeSession,
  upsertSession,
} from '../lib/session.mjs';

const HELP_TEXT = `google-flow-image-cli — Google Flow image CLI (Image mode locked)

Usage: google-flow-image-cli <cmd> [options]

Commands:
  browser-daemon | stop-browser | login | generate | followup (edit) | close | status | diagnose

Options:
  -p, --prompt <text>      Prompt text (required for generate / followup)
  -o, --output <path>      Output path or dir (default: ./generated_images/)
      --aspect <ratio>     16:9, 9:16, 1:1, 4:3, 3:4, 3:2, 2:3, 5:4, 4:5, 21:9, 4:1, 1:4, 8:1, 1:8
      --style <text>       Visual style hint
      --model <name>       nb3 (nano-banana-3), nb2.1, nb2-lite, imagen-4
      --strict-model       Fail if requested model not found in UI
      --thinking <level>   Thinking level: low, medium, high
      --count <1..4>       Candidate count (default: 1)
      --resolution <res>   max, 1k, 2k, 4k (default: max; sets NB3 native 1K/2K + download)
      --ref <path>         Reference image path (repeatable)
      --no-prev-ref        followup: drop previous turn image ref
      --project-url <url>  generate/diagnose: open existing Flow Project URL
      --delete-project     close: delete Flow Project too
      --save-meta          Write <name>.meta.json next to image
  -s, --session <id>       Target session ID
      --all                close/status: target/list all sessions
      --open-project       diagnose: enter/create project
      --try-image-mode     diagnose: attempt Image mode lock
      --screenshot <path>  diagnose: save screenshot
      --url/--port/--cdp-url/--proxy/--profile-dir/--chrome-path/--minimized/--headless
      --keep-open-on-error Keep tab open on generate failure
      --timeout <sec>      Timeout in seconds (default: 120; login: 300)
  -v, --verbose            Pretty-print full JSON & progress logs
  -h, --help               Show help
`;

let cliVerbose = false;

function emitJson(payload, verbose = cliVerbose) {
  process.stdout.write(`${verbose ? JSON.stringify(payload, null, 2) : JSON.stringify(payload)}\n`);
}

function writeMetaFile(outputPath, metadata) {
  const ext = path.extname(outputPath);
  const base = ext ? outputPath.slice(0, -ext.length) : outputPath;
  const metaPath = `${base}.meta.json`;
  fs.mkdirSync(path.dirname(metaPath), { recursive: true });
  fs.writeFileSync(metaPath, `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
  return metaPath;
}

function validateRefs(refs) {
  if (!refs || refs.length === 0) return [];
  return refs.map((p) => {
    const abs = path.resolve(p);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      throw new FlowWebError('INVALID_INPUT', `Reference image does not exist: ${p}`);
    }
    return abs;
  });
}

async function captureErrorScreenshot(page, code = 'error', cwd = process.cwd()) {
  if (!page || page.isClosed()) {
    return null;
  }
  try {
    const safeCode = String(code || 'error')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_');
    const filename = `error_${formatTimestamp(new Date())}_${safeCode}.png`;
    const fullPath = path.resolve(cwd, 'generated_images', filename);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    await page.screenshot({ path: fullPath, fullPage: false });
    return fullPath;
  } catch {
    return null;
  }
}

async function enrichErrorWithPageDiagnostics(page, err) {
  if (!page || page.isClosed()) {
    return err;
  }
  const code = err instanceof FlowWebError ? err.code : 'UNEXPECTED_ERROR';
  const errorScreenshotPath = await captureErrorScreenshot(page, code);
  const pageUrl = page.url();
  if (err instanceof FlowWebError) {
    err.details = {
      ...(err.details || {}),
      ...(errorScreenshotPath ? { errorScreenshotPath } : {}),
      ...(pageUrl ? { pageUrl } : {}),
    };
    return err;
  }
  const wrapped = new FlowWebError('UNEXPECTED_ERROR', err?.message || String(err), {
    ...(errorScreenshotPath ? { errorScreenshotPath } : {}),
    ...(pageUrl ? { pageUrl } : {}),
  });
  return wrapped;
}

async function submitAndWaitWithRetry({
  page,
  finalPrompt,
  expectedCount,
  timeoutMs,
  uploadedAssetNames = [],
  fallbackRefPaths = [],
  useNativeLatestOnRetry = false,
}) {
  const beforeState = await snapshotProjectImages(page);
  try {
    await submitPrompt(page, finalPrompt, beforeState);
    return await waitForGeneratedImages(page, beforeState, {
      expectedCount,
      timeoutMs,
    });
  } catch (err) {
    const isRetryable =
      err instanceof FlowWebError &&
      (err.code === 'GENERATION_FAILED' || err.code === 'SUBMISSION_NOT_TRIGGERED');
    if (!isRetryable) {
      throw err;
    }

    process.stderr.write(
      `[google-flow-image-cli] Transient failure (${err.code}: ${err.message}); retrying once in the same Flow Project...\n`,
    );

    await dismissOverlayBackdrops(page, 2500).catch(() => {});
    if (useNativeLatestOnRetry) {
      await tryAddLatestImageToPrompt(page).catch(() => {});
    }
    if (uploadedAssetNames.length > 0 || fallbackRefPaths.length > 0) {
      await reattachUploadedAssetsFromPicker(page, uploadedAssetNames, fallbackRefPaths);
    }

    const retryBeforeState = await snapshotProjectImages(page);
    await submitPrompt(page, finalPrompt, retryBeforeState);
    return await waitForGeneratedImages(page, retryBeforeState, {
      expectedCount,
      timeoutMs,
    });
  }
}

async function handleBrowserDaemon(values) {
  const config = resolveConfig(values);
  const { browser, launchedByUs, pid } = await connectOrLaunchBrowser(config, {
    initialUrl: config.flowUrl,
  });

  try {
    let targetPage = null;
    for (const ctx of browser.contexts()) {
      for (const p of ctx.pages()) {
        if (!p.isClosed() && /(labs\.google|flow\.google)/i.test(p.url())) {
          targetPage = p;
          break;
        }
      }
      if (targetPage) break;
    }

    if (!targetPage) {
      const firstPage = browser.contexts()[0]?.pages()?.[0];
      targetPage = firstPage && !firstPage.isClosed() ? firstPage : await createTab(browser);
      await targetPage.goto(config.flowUrl, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    }

    if (config.displayMode === 'headed' && targetPage) {
      await bringWindowToFront(targetPage);
    }
  } finally {
    await disconnectBrowser(browser);
  }

  emitJson(
    config.verbose
      ? {
          ok: true,
          command: 'browser-daemon',
          cdpUrl: config.cdpUrl,
          profileDir: config.profileDir,
          launchedByUs,
          pid,
        }
      : {
          ok: true,
          cdpUrl: config.cdpUrl,
          launchedByUs,
          pid,
        },
  );

  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  while (!stopping) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    if (stopping) break;
    const status = await isCdpReady(config.cdpUrl, 1500);
    if (!status.ready) {
      process.stderr.write(`[google-flow-image-cli] Chrome CDP at ${config.cdpUrl} stopped; browser-daemon exiting.\n`);
      break;
    }
  }
}

async function handleStopBrowser(values) {
  const config = resolveConfig(values);
  const initial = await isCdpReady(config.cdpUrl, 1500);
  if (!initial.ready) {
    emitJson(
      config.verbose
        ? {
            ok: true,
            command: 'stop-browser',
            stopped: false,
            reason: 'not_running',
            cdpUrl: config.cdpUrl,
          }
        : {
            ok: true,
            stopped: false,
            reason: 'not_running',
          },
    );
    return;
  }

  let browser = null;
  try {
    browser = await chromium.connectOverCDP(config.cdpUrl);
    const client = await browser.newBrowserCDPSession();
    await client.send('Browser.close').catch(() => {});
  } catch {
    // Chrome closing may sever WebSocket immediately
  } finally {
    await disconnectBrowser(browser);
  }

  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const check = await isCdpReady(config.cdpUrl, 1000);
    if (!check.ready) {
      emitJson(
        config.verbose
          ? {
              ok: true,
              command: 'stop-browser',
              stopped: true,
              cdpUrl: config.cdpUrl,
            }
          : {
              ok: true,
              stopped: true,
            },
      );
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  throw new FlowWebError(
    'UNEXPECTED_ERROR',
    `Sent Browser.close to ${config.cdpUrl}, but CDP remained reachable after 8s.`,
    { cdpUrl: config.cdpUrl },
  );
}

async function handleLogin(values) {
  const config = resolveConfig({
    ...values,
    timeout: values.timeout ?? 300,
  });

  const { browser, launchedByUs, pid } = await connectOrLaunchBrowser(config, {
    initialUrl: config.flowUrl,
  });
  try {
    let page = null;
    for (const ctx of browser.contexts()) {
      for (const p of ctx.pages()) {
        if (!p.isClosed() && /(labs\.google|flow\.google)/i.test(p.url())) {
          page = p;
          break;
        }
      }
      if (page) break;
    }
    if (!page) {
      page = await createTab(browser);
    }
    if (config.displayMode === 'headed') {
      await bringWindowToFront(page);
    }
    const result = await waitForLogin(page, config, config.timeoutMs);
    emitJson({
      ok: true,
      command: 'login',
      authenticated: result.authenticated,
      url: result.url,
      cdpUrl: config.cdpUrl,
      profileDir: config.profileDir,
      launchedByUs,
      pid,
    });
  } finally {
    await disconnectBrowser(browser);
  }
}

async function handleGenerate(values) {
  const rawPrompt = String(values.prompt ?? '').trim();
  if (!rawPrompt) {
    throw new FlowWebError('INVALID_INPUT', 'Missing required --prompt for generate.');
  }
  const refs = validateRefs(values.ref);
  const config = resolveConfig(values);

  const sessionId = makeSessionId();
  const windowName = makeWindowName(sessionId);

  const { browser, launchedByUs } = await connectOrLaunchBrowser(config, {
    initialUrl: config.flowUrl,
  });
  let page = null;

  try {
    page = await createTab(browser, windowName);
    if (config.displayMode === 'headed') {
      await bringWindowToFront(page);
    }

    const ws = await ensureProjectWorkspace(page, config, {
      projectUrl: values['project-url'] || null,
    });
    await tagPage(page, windowName);

    const settingsResult = await configureGenerationSettings(page, {
      model: values.model || null,
      aspect: values.aspect || null,
      count: config.count,
      resolution: config.resolution,
      thinking: config.thinking,
      strictModel: Boolean(values['strict-model']),
    });
    const modeCheck = settingsResult.imageModeCheck;

    let uploadedAssetNames = [];
    if (refs.length > 0) {
      const attached = await attachReferenceImages(page, refs);
      uploadedAssetNames = attached.uploadedAssetNames || refs.map((p) => path.basename(p));
    }

    const finalPrompt = composePrompt({
      prompt: rawPrompt,
      aspect: values.aspect,
      style: values.style,
      includeAspectInPrompt: Boolean(values.aspect && !settingsResult.aspectAppliedInUi),
    });

    const generatedImages = await submitAndWaitWithRetry({
      page,
      finalPrompt,
      expectedCount: config.count,
      timeoutMs: config.timeoutMs,
      uploadedAssetNames,
      fallbackRefPaths: refs,
      useNativeLatestOnRetry: false,
    });

    const downloads = await downloadGeneratedImages(page, generatedImages, {
      output: values.output,
      prompt: rawPrompt,
      resolution: config.resolution,
      cwd: process.cwd(),
    });

    const nowIso = new Date().toISOString();
    const projectUrl = page.url() || ws.projectUrl;
    const outputPaths = downloads.map((d) => d.outputPath);

    const turnRecord = {
      turn: 1,
      prompt: rawPrompt,
      sentPrompt: finalPrompt,
      aspect: values.aspect || null,
      style: values.style || null,
      count: config.count,
      resolution: config.resolution,
      refs,
      outputs: downloads,
      timestamp: nowIso,
    };

    upsertSession(config.sessionFile, {
      sessionId,
      windowName,
      cdpUrl: config.cdpUrl,
      projectUrl,
      turn: 1,
      imageModeVerified: true,
      imageModeEvidence: modeCheck.evidence,
      model: values.model ? settingsResult.selectedModelLabel || values.model : null,
      aspect: values.aspect || null,
      thinking: config.thinking,
      count: config.count,
      lastOutputPath: outputPaths[0],
      lastOutputPaths: outputPaths,
      createdAt: nowIso,
      updatedAt: nowIso,
      history: [turnRecord],
    });

    let metadataPath = null;
    if (values['save-meta']) {
      metadataPath = writeMetaFile(outputPaths[0], {
        sessionId,
        turn: 1,
        projectUrl,
        imageModeVerified: true,
        imageModeEvidence: modeCheck.evidence,
        settings: settingsResult,
        ...turnRecord,
      });
    }

    if (config.verbose) {
      emitJson({
        ok: true,
        command: 'generate',
        sessionId,
        turn: 1,
        projectUrl,
        createdNewProject: ws.createdNew,
        imageModeVerified: true,
        imageModeEvidence: modeCheck.evidence,
        outputPath: outputPaths[0],
        outputs: downloads,
        metadataPath,
        settings: settingsResult,
        promptSent: finalPrompt,
        launchedByUs,
      });
    } else {
      emitJson({
        ok: true,
        sessionId,
        turn: 1,
        imageModeVerified: true,
        model: settingsResult.selectedModelLabel,
        aspectApplied: settingsResult.aspectAppliedInUi,
        ...(settingsResult.genResolution ? { genResolution: settingsResult.genResolution } : {}),
        outputPath: outputPaths[0],
        ...(outputPaths.length > 1 ? { outputs: outputPaths } : {}),
        ...(metadataPath ? { metadataPath } : {}),
        projectUrl,
      });
    }
  } catch (err) {
    const enrichedErr = await enrichErrorWithPageDiagnostics(page, err);
    if (page && !page.isClosed() && !values['keep-open-on-error']) {
      await page.close().catch(() => {});
    }
    throw enrichedErr;
  } finally {
    await disconnectBrowser(browser);
  }
}

async function handleFollowup(values) {
  const rawPrompt = String(values.prompt ?? '').trim();
  if (!rawPrompt) {
    throw new FlowWebError('INVALID_INPUT', 'Missing required --prompt for followup.');
  }
  const explicitRefs = validateRefs(values.ref);
  const config = resolveConfig(values);

  const session = getSession(config.sessionFile, values.session || null);
  if (!session) {
    throw new FlowWebError(
      'SESSION_NOT_FOUND',
      values.session
        ? `Session "${values.session}" was not found. Run generate to start a new Flow Project.`
        : 'No active Flow session found. Run generate to start a new Flow Project.',
    );
  }

  const targetCdpUrl =
    values['cdp-url'] || values.port ? config.cdpUrl : session.cdpUrl || config.cdpUrl;
  const { browser } = await connectOrLaunchBrowser(
    { ...config, cdpUrl: targetCdpUrl },
    { initialUrl: session.projectUrl || config.flowUrl },
  );

  let page = null;
  try {
    page = await findTrackedPage(browser, session.windowName);
    let reopenedFromProjectUrl = false;

    if (!page) {
      if (!session.projectUrl) {
        removeSession(config.sessionFile, session.sessionId);
        throw new FlowWebError(
          'SESSION_NOT_FOUND',
          `Tracked tab for session "${session.sessionId}" was closed and no projectUrl was recorded.`,
          { sessionId: session.sessionId, lastOutputPath: session.lastOutputPath || null },
        );
      }
      page = await createTab(browser, session.windowName);
      await ensureProjectWorkspace(page, config, { projectUrl: session.projectUrl });
      await tagPage(page, session.windowName);
      reopenedFromProjectUrl = true;
    }

    if (config.displayMode === 'headed') {
      await bringWindowToFront(page);
    }

    await assertAuthenticated(page);
    await assertCreditsOk(page);

    const effectiveCount = values.count ? config.count : session.count || 1;
    const effectiveAspect = values.aspect ?? session.aspect ?? null;
    const effectiveModel = values.model ?? session.model ?? null;
    const effectiveThinking = config.thinking ?? session.thinking ?? null;

    const settingsResult = await configureGenerationSettings(page, {
      model: effectiveModel,
      aspect: effectiveAspect,
      count: effectiveCount,
      resolution: config.resolution,
      thinking: effectiveThinking,
      strictModel: Boolean(values['strict-model']),
    });
    const modeCheck = settingsResult.imageModeCheck;

    // Reference carryover strategy: native "Add to prompt" first, fallback to uploading lastOutputPath
    let prevRefMethod = 'skipped_no_prev_ref';
    const extraRefsToUpload = [...explicitRefs];

    if (!values['no-prev-ref']) {
      const nativeAdd = !reopenedFromProjectUrl
        ? await tryAddLatestImageToPrompt(page)
        : { usedNative: false };
      if (nativeAdd.usedNative) {
        prevRefMethod = 'native_add_to_prompt';
      } else if (session.lastOutputPath && fs.existsSync(session.lastOutputPath)) {
        extraRefsToUpload.unshift(session.lastOutputPath);
        prevRefMethod = 'uploaded_last_output';
      } else {
        prevRefMethod = 'unavailable';
      }
    }

    let uploadedAssetNames = [];
    if (extraRefsToUpload.length > 0) {
      const attached = await attachReferenceImages(page, extraRefsToUpload);
      uploadedAssetNames =
        attached.uploadedAssetNames || extraRefsToUpload.map((p) => path.basename(p));
    }

    const finalPrompt = composePrompt({
      prompt: rawPrompt,
      aspect: effectiveAspect,
      style: values.style,
      includeAspectInPrompt: Boolean(effectiveAspect && !settingsResult.aspectAppliedInUi),
    });

    const generatedImages = await submitAndWaitWithRetry({
      page,
      finalPrompt,
      expectedCount: effectiveCount,
      timeoutMs: config.timeoutMs,
      uploadedAssetNames,
      fallbackRefPaths: extraRefsToUpload,
      useNativeLatestOnRetry: prevRefMethod === 'native_add_to_prompt',
    });

    const downloads = await downloadGeneratedImages(page, generatedImages, {
      output: values.output,
      prompt: rawPrompt,
      resolution: config.resolution,
      cwd: process.cwd(),
    });

    const nextTurn = Number(session.turn || 1) + 1;
    const nowIso = new Date().toISOString();
    const projectUrl = page.url() || session.projectUrl;
    const outputPaths = downloads.map((d) => d.outputPath);

    const turnRecord = {
      turn: nextTurn,
      prompt: rawPrompt,
      sentPrompt: finalPrompt,
      aspect: effectiveAspect,
      style: values.style || null,
      count: effectiveCount,
      resolution: config.resolution,
      prevRefMethod,
      refs: extraRefsToUpload,
      outputs: downloads,
      timestamp: nowIso,
    };

    const history = Array.isArray(session.history) ? [...session.history, turnRecord] : [turnRecord];
    upsertSession(config.sessionFile, {
      ...session,
      projectUrl,
      turn: nextTurn,
      model: values.model ? settingsResult.selectedModelLabel || values.model : session.model || null,
      aspect: effectiveAspect,
      thinking: effectiveThinking,
      count: effectiveCount,
      lastOutputPath: outputPaths[0],
      lastOutputPaths: outputPaths,
      updatedAt: nowIso,
      history,
    });

    let metadataPath = null;
    if (values['save-meta']) {
      metadataPath = writeMetaFile(outputPaths[0], {
        sessionId: session.sessionId,
        turn: nextTurn,
        projectUrl,
        imageModeVerified: true,
        imageModeEvidence: modeCheck.evidence,
        settings: settingsResult,
        ...turnRecord,
      });
    }

    if (config.verbose) {
      emitJson({
        ok: true,
        command: 'followup',
        sessionId: session.sessionId,
        turn: nextTurn,
        projectUrl,
        reopenedFromProjectUrl,
        prevRefMethod,
        imageModeVerified: true,
        imageModeEvidence: modeCheck.evidence,
        outputPath: outputPaths[0],
        outputs: downloads,
        metadataPath,
        settings: settingsResult,
        promptSent: finalPrompt,
      });
    } else {
      emitJson({
        ok: true,
        sessionId: session.sessionId,
        turn: nextTurn,
        imageModeVerified: true,
        model: settingsResult.selectedModelLabel,
        aspectApplied: settingsResult.aspectAppliedInUi,
        ...(settingsResult.genResolution ? { genResolution: settingsResult.genResolution } : {}),
        prevRefMethod,
        outputPath: outputPaths[0],
        ...(outputPaths.length > 1 ? { outputs: outputPaths } : {}),
        ...(metadataPath ? { metadataPath } : {}),
        projectUrl,
      });
    }
  } catch (err) {
    throw await enrichErrorWithPageDiagnostics(page, err);
  } finally {
    await disconnectBrowser(browser);
  }
}

async function handleClose(values) {
  const config = resolveConfig(values);
  const { activeSessionId, sessions } = listSessions(config.sessionFile);
  const deleteProject = Boolean(values['delete-project']);

  let targets = [];
  if (values.all) {
    targets = sessions;
  } else if (values.session) {
    const found = getSession(config.sessionFile, values.session);
    if (found) targets = [found];
  } else if (activeSessionId) {
    const found = getSession(config.sessionFile, activeSessionId);
    if (found) targets = [found];
  }

  const closedSessions = [];
  if (targets.length > 0) {
    const cdpUrls = new Set(targets.map((s) => s.cdpUrl || config.cdpUrl));
    const browsers = new Map();
    try {
      for (const url of cdpUrls) {
        const status = await isCdpReady(url);
        if (status.ready) {
          browsers.set(url, await chromium.connectOverCDP(url));
        }
      }

      for (const s of targets) {
        let tabClosed = false;
        let projectDeleteResult = { deleted: false, reason: 'kept_by_default' };

        const browser = browsers.get(s.cdpUrl || config.cdpUrl);
        if (browser) {
          let page = await findTrackedPage(browser, s.windowName);
          if (!page && deleteProject && s.projectUrl) {
            page = await createTab(browser, s.windowName);
            await page.goto(s.projectUrl, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => {});
          }
          if (page && !page.isClosed()) {
            if (deleteProject) {
              projectDeleteResult = await deleteCurrentProject(page);
            }
            await page.close().catch(() => {});
            tabClosed = true;
          }
        } else if (deleteProject) {
          projectDeleteResult = { deleted: false, reason: 'cdp_not_running' };
        }

        removeSession(config.sessionFile, s.sessionId);
        closedSessions.push({
          sessionId: s.sessionId,
          projectUrl: s.projectUrl || null,
          tabClosed,
          projectDeleted: projectDeleteResult.deleted,
          projectDeleteReason: projectDeleteResult.reason,
        });
      }
    } finally {
      for (const b of browsers.values()) {
        await disconnectBrowser(b);
      }
    }
  }

  if (config.verbose) {
    emitJson({
      ok: true,
      command: 'close',
      closedCount: closedSessions.length,
      closedSessions,
    });
  } else {
    emitJson({
      ok: true,
      closedCount: closedSessions.length,
      closed: closedSessions.map((c) => ({
        id: c.sessionId,
        tabClosed: c.tabClosed,
        deleted: c.projectDeleted,
        ...(c.projectDeleted || !deleteProject ? {} : { reason: c.projectDeleteReason }),
      })),
    });
  }
}

async function handleStatus(values) {
  const config = resolveConfig(values);
  const cdp = await isCdpReady(config.cdpUrl);
  const { activeSessionId, sessions } = listSessions(config.sessionFile);
  const showAll = Boolean(values.all || config.verbose || values.session);

  let browser = null;
  const enriched = [];
  try {
    if (cdp.ready) {
      browser = await chromium.connectOverCDP(config.cdpUrl);
    }

    const targetSessions = showAll
      ? sessions.filter((s) => !values.session || s.sessionId === values.session)
      : sessions.filter((s) => s.sessionId === activeSessionId);

    for (const s of targetSessions) {
      let tabAlive = false;
      let url = null;
      if (browser) {
        const page = await findTrackedPage(browser, s.windowName);
        if (page && !page.isClosed()) {
          tabAlive = true;
          url = page.url();
        }
      }
      enriched.push({
        sessionId: s.sessionId,
        active: s.sessionId === activeSessionId,
        turn: s.turn,
        projectUrl: s.projectUrl || null,
        imageModeVerified: Boolean(s.imageModeVerified),
        tabAlive,
        url,
        lastOutputPath: s.lastOutputPath || null,
        updatedAt: s.updatedAt || null,
      });
    }
  } finally {
    await disconnectBrowser(browser);
  }

  if (showAll) {
    emitJson({
      ok: true,
      command: 'status',
      cdpUrl: config.cdpUrl,
      cdpReachable: cdp.ready,
      flowUrl: config.flowUrl,
      profileDir: config.profileDir,
      sessionFile: config.sessionFile,
      activeSessionId,
      sessions: enriched,
    });
  } else {
    const active = enriched[0] || null;
    emitJson({
      ok: true,
      cdpReachable: cdp.ready,
      activeSessionId,
      sessionCount: sessions.length,
      ...(active
        ? {
            active: {
              sessionId: active.sessionId,
              turn: active.turn,
              tabAlive: active.tabAlive,
              projectUrl: active.projectUrl,
              lastOutputPath: active.lastOutputPath,
            },
          }
        : {}),
    });
  }
}

async function handleDiagnose(values) {
  const config = resolveConfig(values);
  const { browser, launchedByUs } = await connectOrLaunchBrowser(config, {
    initialUrl: config.flowUrl,
  });
  let tempTab = null;

  try {
    let page = null;
    if (values.session) {
      const session = getSession(config.sessionFile, values.session);
      if (!session) {
        throw new FlowWebError('SESSION_NOT_FOUND', `Session "${values.session}" not found.`);
      }
      page = await findTrackedPage(browser, session.windowName);
    }

    if (!page) {
      tempTab = await createTab(browser);
      page = tempTab;
    }

    if (config.displayMode === 'headed') {
      await bringWindowToFront(page);
    }

    const report = await diagnoseFlowPage(page, {
      config,
      projectUrl: values['project-url'] || null,
      openNewProject: Boolean(values['open-project']),
      tryImageMode: Boolean(values['try-image-mode']),
      screenshotPath: values.screenshot || null,
      verbose: config.verbose,
    });

    emitJson({
      ok: true,
      command: 'diagnose',
      cdpUrl: config.cdpUrl,
      launchedByUs,
      ...report,
    });
  } finally {
    if (tempTab && !tempTab.isClosed()) {
      await tempTab.close().catch(() => {});
    }
    await disconnectBrowser(browser);
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      prompt: { type: 'string', short: 'p' },
      output: { type: 'string', short: 'o' },
      aspect: { type: 'string' },
      style: { type: 'string' },
      model: { type: 'string' },
      'strict-model': { type: 'boolean', default: false },
      thinking: { type: 'string' },
      count: { type: 'string' },
      resolution: { type: 'string' },
      ref: { type: 'string', multiple: true },
      'no-prev-ref': { type: 'boolean', default: false },
      'project-url': { type: 'string' },
      'delete-project': { type: 'boolean', default: false },
      'save-meta': { type: 'boolean', default: false },
      session: { type: 'string', short: 's' },
      all: { type: 'boolean', default: false },
      'open-project': { type: 'boolean', default: false },
      'try-image-mode': { type: 'boolean', default: false },
      screenshot: { type: 'string' },
      url: { type: 'string' },
      port: { type: 'string' },
      'cdp-url': { type: 'string' },
      proxy: { type: 'string' },
      'profile-dir': { type: 'string' },
      'chrome-path': { type: 'string' },
      minimized: { type: 'boolean', default: false },
      headless: { type: 'boolean', default: false },
      'keep-open-on-error': { type: 'boolean', default: false },
      timeout: { type: 'string' },
      verbose: { type: 'boolean', short: 'v', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  cliVerbose = Boolean(values.verbose);
  setVerboseLogging(cliVerbose);

  if (values.help || positionals.length === 0) {
    process.stdout.write(HELP_TEXT);
    process.exit(EXIT_CODES.OK);
  }

  const command = positionals[0].toLowerCase();

  switch (command) {
    case 'browser-daemon':
      await handleBrowserDaemon(values);
      break;
    case 'stop-browser':
      await handleStopBrowser(values);
      break;
    case 'login':
      await handleLogin(values);
      break;
    case 'generate':
      await handleGenerate(values);
      break;
    case 'followup':
    case 'edit':
      await handleFollowup(values);
      break;
    case 'close':
      await handleClose(values);
      break;
    case 'status':
      await handleStatus(values);
      break;
    case 'diagnose':
      await handleDiagnose(values);
      break;
    default:
      throw new FlowWebError('INVALID_INPUT', `Unknown command "${command}". Run with --help for usage.`);
  }
}

main().catch((err) => {
  const isKnown = err instanceof FlowWebError;
  const code = isKnown ? err.code : 'UNEXPECTED_ERROR';
  const exitCode = isKnown ? err.exitCode : EXIT_CODES.GENERAL_ERROR;
  const details = isKnown ? err.details : {};
  emitJson({
    ok: false,
    code,
    error: err?.message || String(err),
    ...(Object.keys(details).length > 0 ? { details } : {}),
  });
  process.exit(exitCode);
});
