import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  getSession,
  listSessions,
  loadSessionStore,
  makeSessionId,
  makeWindowName,
  removeSession,
  upsertSession,
} from '../lib/session.mjs';

test('session store supports create, projectUrl persistence, lookup, list, remove, and corrupt recovery', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gfi-session-'));
  const sessionFile = path.join(tmpDir, 'session.json');

  try {
    assert.deepEqual(loadSessionStore(sessionFile), {
      activeSessionId: null,
      sessions: {},
    });
    assert.equal(getSession(sessionFile), null);

    const id1 = makeSessionId(new Date(2026, 10, 20, 16, 0, 0));
    assert.match(id1, /^s20261120_160000_[0-9a-f]{6}$/);
    assert.equal(makeWindowName(id1), `google-flow-image-cli:${id1}`);

    upsertSession(sessionFile, {
      sessionId: id1,
      windowName: makeWindowName(id1),
      projectUrl: 'https://labs.google/fx/tools/flow/project/proj-1',
      turn: 1,
      imageModeVerified: true,
      updatedAt: '2026-11-20T08:00:00.000Z',
    });

    const id2 = 's20261120_160500_abcdef';
    upsertSession(sessionFile, {
      sessionId: id2,
      windowName: makeWindowName(id2),
      projectUrl: 'https://labs.google/fx/tools/flow/project/proj-2',
      turn: 1,
      imageModeVerified: true,
      updatedAt: '2026-11-20T08:05:00.000Z',
    });

    assert.equal(getSession(sessionFile)?.sessionId, id2);
    assert.equal(getSession(sessionFile)?.projectUrl, 'https://labs.google/fx/tools/flow/project/proj-2');
    assert.equal(getSession(sessionFile, id1)?.sessionId, id1);

    const listed = listSessions(sessionFile);
    assert.equal(listed.activeSessionId, id2);
    assert.deepEqual(
      listed.sessions.map((s) => s.sessionId),
      [id2, id1],
    );

    const rem = removeSession(sessionFile, id2);
    assert.equal(rem.removed, true);
    assert.equal(rem.activeSessionId, id1);
    assert.equal(getSession(sessionFile)?.sessionId, id1);

    fs.writeFileSync(sessionFile, '{corrupt json', 'utf8');
    assert.deepEqual(loadSessionStore(sessionFile), {
      activeSessionId: null,
      sessions: {},
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
