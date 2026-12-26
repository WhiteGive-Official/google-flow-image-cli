import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { formatWindowsStartProcessArgs } from '../lib/browser.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LAUNCH_CMD_PATH = path.resolve(__dirname, '..', 'launch-chrome.cmd');

test('formatWindowsStartProcessArgs quotes whitespace and double quotes safely', () => {
  const input = [
    '--remote-debugging-port=9222',
    '--user-data-dir=C:\\Users\\Alice Smith\\AppData\\Local\\google-flow-image-cli\\chrome-profile',
    '--proxy-server=http://127.0.0.1:7890',
    '--custom-flag=hello "world"',
    '',
    'https://labs.google/fx/tools/flow',
  ];

  assert.deepEqual(formatWindowsStartProcessArgs(input), [
    '--remote-debugging-port=9222',
    '"--user-data-dir=C:\\Users\\Alice Smith\\AppData\\Local\\google-flow-image-cli\\chrome-profile"',
    '--proxy-server=http://127.0.0.1:7890',
    '"--custom-flag=hello \\"world\\""',
    '""',
    'https://labs.google/fx/tools/flow',
  ]);
});

test('launch-chrome.cmd uses Windows CRLF line endings without carets and passes cmd.exe dry-run', () => {
  const content = fs.readFileSync(LAUNCH_CMD_PATH, 'utf8');
  assert.ok(content.includes('\r\n'), 'launch-chrome.cmd must use CRLF line endings');
  assert.ok(!/[^\r]\n/.test(content) && !content.startsWith('\n'), 'launch-chrome.cmd must not contain bare LF');
  assert.ok(!content.includes('^'), 'launch-chrome.cmd must avoid fragile caret line continuations');

  if (process.platform === 'win32') {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gfi-cmd-dry-'));
    try {
      const res = spawnSync('cmd.exe', ['/c', LAUNCH_CMD_PATH], {
        env: {
          ...process.env,
          GOOGLE_FLOW_DRY_RUN: '1',
          GOOGLE_FLOW_PROFILE_DIR: tmpDir,
        },
        encoding: 'utf8',
      });
      assert.equal(res.status, 0, `cmd.exe dry-run failed: ${res.stderr || res.stdout}`);
      assert.match(res.stdout, /--remote-debugging-port=9222/);
      assert.match(res.stdout, /https:\/\/labs\.google\/fx\/tools\/flow/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});
