import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  detectImageExtension,
  resolveConfig,
  resolveOutputPath,
  slugifyPrompt,
} from '../lib/config.mjs';
import { FlowWebError, prepareUploadFiles } from '../lib/flow.mjs';

test('resolveConfig respects CLI > env > default precedence with GOOGLE_FLOW_* vars', () => {
  const env = {
    LOCALAPPDATA: 'C:\\Users\\Test\\AppData\\Local',
    GOOGLE_FLOW_CDP_PORT: '9333',
    GOOGLE_FLOW_PROXY: 'http://127.0.0.1:7890',
    GOOGLE_FLOW_PROFILE_DIR: 'D:\\flow-profile',
    GOOGLE_FLOW_CHROME_PATH: 'D:\\Chrome\\chrome.exe',
    GOOGLE_FLOW_URL: 'https://flow.google',
  };

  const fromEnv = resolveConfig({}, env, () => true);
  assert.equal(fromEnv.port, 9333);
  assert.equal(fromEnv.cdpUrl, 'http://127.0.0.1:9333');
  assert.equal(fromEnv.proxy, 'http://127.0.0.1:7890');
  assert.equal(fromEnv.profileDir, 'D:\\flow-profile');
  assert.equal(fromEnv.chromePath, 'D:\\Chrome\\chrome.exe');
  assert.equal(fromEnv.flowUrl, 'https://flow.google');
  assert.equal(fromEnv.count, 1);
  assert.equal(fromEnv.resolution, 'max');
  assert.equal(fromEnv.displayMode, 'headed');
  assert.equal(fromEnv.timeoutMs, 120000);

  const fromCli = resolveConfig(
    {
      port: '9444',
      proxy: 'socks5://127.0.0.1:1080',
      'profile-dir': 'E:\\cli-flow-profile',
      url: 'https://labs.google/fx/tools/flow',
      count: '4',
      resolution: '2K',
      minimized: true,
      timeout: '90',
    },
    env,
    () => true,
  );
  assert.equal(fromCli.port, 9444);
  assert.equal(fromCli.cdpUrl, 'http://127.0.0.1:9444');
  assert.equal(fromCli.proxy, 'socks5://127.0.0.1:1080');
  assert.equal(fromCli.profileDir, 'E:\\cli-flow-profile');
  assert.equal(fromCli.flowUrl, 'https://labs.google/fx/tools/flow');
  assert.equal(fromCli.count, 4);
  assert.equal(fromCli.resolution, '2k');
  assert.equal(fromCli.displayMode, 'minimized');
  assert.equal(fromCli.timeoutMs, 90000);

  const defaults = resolveConfig({}, { LOCALAPPDATA: 'C:\\Local' }, () => false);
  assert.equal(defaults.port, 9222);
  assert.equal(defaults.cdpUrl, 'http://127.0.0.1:9222');
  assert.equal(defaults.proxy, null);
  assert.equal(defaults.flowUrl, 'https://labs.google/fx/tools/flow');
  assert.equal(defaults.count, 1);
  assert.equal(defaults.resolution, 'max');
  assert.equal(defaults.sessionFile, path.join('C:\\Local', 'google-flow-image-cli', 'session.json'));
});

test('resolveConfig validates count (1..4), resolution, thinking, verbose, port, and timeout', () => {
  const cfg = resolveConfig({ headless: true, minimized: true, thinking: 'med', verbose: true }, {}, () => false);
  assert.equal(cfg.displayMode, 'headless');
  assert.equal(cfg.thinking, 'medium');
  assert.equal(cfg.verbose, true);

  assert.equal(resolveConfig({ thinking: 'LOW' }, {}, () => false).thinking, 'low');
  assert.equal(resolveConfig({ thinking: 'high' }, {}, () => false).thinking, 'high');
  assert.equal(resolveConfig({}, {}, () => false).thinking, null);
  assert.equal(resolveConfig({}, {}, () => false).verbose, false);

  assert.throws(() => resolveConfig({ thinking: 'ultra' }, {}, () => false), /Invalid --thinking/);
  assert.throws(() => resolveConfig({ count: '0' }, {}, () => false), /Invalid --count/);
  assert.throws(() => resolveConfig({ count: '5' }, {}, () => false), /Invalid --count/);
  assert.throws(() => resolveConfig({ count: 'abc' }, {}, () => false), /Invalid --count/);
  assert.throws(() => resolveConfig({ resolution: '8k' }, {}, () => false), /Invalid --resolution/);
  assert.throws(() => resolveConfig({ port: '99999' }, {}, () => false), /Invalid CDP port/);
  assert.throws(() => resolveConfig({ timeout: '0' }, {}, () => false), /Invalid timeout/);
});

test('resolveOutputPath handles single and multi-image outputs, dirs, and CJK prompts', () => {
  const fixedNow = new Date(2026, 10, 20, 16, 5, 9);
  const cwd = path.resolve('C:\\workspace');

  // Single image default
  const single = resolveOutputPath({
    prompt: 'A cozy cat sleeping in sun',
    ext: '.png',
    cwd,
    now: fixedNow,
  });
  assert.equal(
    single,
    path.join(cwd, 'generated_images', '20261120_160509_a-cozy-cat-sleeping-in-sun.png'),
  );

  // Batch output adds _1, _2 before extension
  const batch2 = resolveOutputPath({
    output: 'custom/hero.png',
    prompt: 'Hero',
    ext: '.png',
    index: 2,
    total: 4,
    cwd,
    now: fixedNow,
  });
  assert.equal(batch2, path.join(cwd, 'custom', 'hero_2.png'));

  const batchDefault = resolveOutputPath({
    prompt: '一只橘猫',
    ext: '.jpg',
    index: 3,
    total: 3,
    cwd,
    now: fixedNow,
  });
  assert.equal(slugifyPrompt('一只橘猫'), 'image');
  assert.equal(batchDefault, path.join(cwd, 'generated_images', '20261120_160509_image_3.jpg'));

  // Trailing slash directory
  const trailingDir = resolveOutputPath({
    output: 'out_dir/',
    prompt: 'Neon City',
    ext: '.webp',
    cwd,
    now: fixedNow,
  });
  assert.equal(trailingDir, path.join(cwd, 'out_dir', '20261120_160509_neon-city.webp'));

  // Existing directory on disk
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gfi-out-'));
  try {
    const existingDirOut = resolveOutputPath({
      output: tmpDir,
      prompt: 'Robot',
      ext: '.png',
      cwd,
      now: fixedNow,
    });
    assert.equal(existingDirOut, path.join(tmpDir, '20261120_160509_robot.png'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // File without extension gets detected ext appended
  const noExtFile = resolveOutputPath({
    output: 'custom/poster',
    prompt: 'Poster',
    ext: '.png',
    cwd,
    now: fixedNow,
  });
  assert.equal(noExtFile, path.join(cwd, 'custom', 'poster.png'));
});

test('detectImageExtension verifies PNG, JPEG, WEBP magic bytes and rejects HTML/invalid payloads', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert.equal(detectImageExtension(png), '.png');

  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(detectImageExtension(jpg), '.jpg');

  const webp = Buffer.concat([
    Buffer.from('RIFF'),
    Buffer.from([0, 0, 0, 0]),
    Buffer.from('WEBP'),
    Buffer.from('VP8 '),
  ]);
  assert.equal(detectImageExtension(webp), '.webp');

  const html = Buffer.from('<!DOCTYPE html><html><body>Login</body></html>');
  assert.equal(detectImageExtension(html), null);
  assert.equal(detectImageExtension(Buffer.alloc(4)), null);
});

test('prepareUploadFiles preserves unique basenames and stages duplicate basenames with content hash prefix', () => {
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'gfi-ref-a-'));
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'gfi-ref-b-'));
  try {
    const fileA = path.join(dirA, 'ref.jpg');
    const fileB = path.join(dirB, 'ref.jpg');
    const fileC = path.join(dirA, 'unique.png');
    fs.writeFileSync(fileA, 'image-content-alpha');
    fs.writeFileSync(fileB, 'image-content-beta');
    fs.writeFileSync(fileC, 'image-content-gamma');

    const prepared = prepareUploadFiles([fileA, fileB, fileC]);
    assert.equal(prepared.assetNames.length, 3);
    assert.notEqual(prepared.assetNames[0], prepared.assetNames[1]);
    assert.match(prepared.assetNames[0], /^[0-9a-f]{6}_ref\.jpg$/);
    assert.match(prepared.assetNames[1], /^[0-9a-f]{6}_ref\.jpg$/);
    assert.equal(prepared.assetNames[2], 'unique.png');
    assert.equal(prepared.uploadPaths[2], fileC);

    const stagedPathA = prepared.uploadPaths[0];
    assert.equal(fs.existsSync(stagedPathA), true);
    prepared.cleanup();
    assert.equal(fs.existsSync(stagedPathA), false);
  } finally {
    fs.rmSync(dirA, { recursive: true, force: true });
    fs.rmSync(dirB, { recursive: true, force: true });
  }
});

test('FlowWebError maps fine-grained generation and policy error codes to exit code 5', () => {
  for (const code of [
    'POLICY_OR_SAFETY_BLOCKED',
    'GENERATION_FAILED',
    'SUBMISSION_NOT_TRIGGERED',
    'GENERATION_TIMEOUT',
    'NO_IMAGE_GENERATED',
    'DOWNLOAD_FAILED',
  ]) {
    const err = new FlowWebError(code, `Test ${code}`);
    assert.equal(err.exitCode, 5, `${code} should map to exitCode 5`);
  }
});
