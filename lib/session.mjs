import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { formatTimestamp } from './config.mjs';

export const WINDOW_NAME_PREFIX = 'google-flow-image-cli:';

/**
 * Create a unique session identifier.
 * @param {Date} [now]
 * @returns {string}
 */
export function makeSessionId(now = new Date()) {
  const rand = crypto.randomBytes(3).toString('hex');
  return `s${formatTimestamp(now)}_${rand}`;
}

/**
 * Build the window.name tag used to locate a tracked browser tab across CLI runs.
 * @param {string} sessionId
 * @returns {string}
 */
export function makeWindowName(sessionId) {
  return `${WINDOW_NAME_PREFIX}${sessionId}`;
}

/**
 * Load the persisted session store cleanly, recovering safely from missing or corrupt files.
 * @param {string} sessionFile
 * @returns {{ activeSessionId: string | null, sessions: Record<string, any> }}
 */
export function loadSessionStore(sessionFile) {
  try {
    if (!fs.existsSync(sessionFile)) {
      return { activeSessionId: null, sessions: {} };
    }
    const raw = fs.readFileSync(sessionFile, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { activeSessionId: null, sessions: {} };
    }
    const sessions =
      parsed.sessions && typeof parsed.sessions === 'object' && !Array.isArray(parsed.sessions)
        ? parsed.sessions
        : {};
    const activeSessionId =
      typeof parsed.activeSessionId === 'string' && sessions[parsed.activeSessionId]
        ? parsed.activeSessionId
        : null;
    return { activeSessionId, sessions };
  } catch {
    return { activeSessionId: null, sessions: {} };
  }
}

/**
 * Persist the session store atomically.
 * @param {string} sessionFile
 * @param {{ activeSessionId: string | null, sessions: Record<string, any> }} store
 */
export function saveSessionStore(sessionFile, store) {
  const dir = path.dirname(sessionFile);
  fs.mkdirSync(dir, { recursive: true });
  const tmpFile = `${sessionFile}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, `${JSON.stringify(store, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpFile, sessionFile);
}

/**
 * Insert or update a session record and mark it as active.
 * @param {string} sessionFile
 * @param {Record<string, any>} record
 */
export function upsertSession(sessionFile, record) {
  if (!record || !record.sessionId) {
    throw new Error('Session record must include sessionId');
  }
  const store = loadSessionStore(sessionFile);
  const existing = store.sessions[record.sessionId] || {};
  const merged = {
    ...existing,
    ...record,
    updatedAt: record.updatedAt || new Date().toISOString(),
  };
  store.sessions[record.sessionId] = merged;
  store.activeSessionId = record.sessionId;
  saveSessionStore(sessionFile, store);
  return merged;
}

/**
 * Retrieve a session by ID, or the active session when sessionId is omitted.
 * @param {string} sessionFile
 * @param {string | null} [sessionId]
 */
export function getSession(sessionFile, sessionId = null) {
  const store = loadSessionStore(sessionFile);
  const targetId = sessionId || store.activeSessionId;
  if (!targetId) {
    return null;
  }
  return store.sessions[targetId] || null;
}

/**
 * Remove a session from the store and update activeSessionId to the latest remaining session.
 * @param {string} sessionFile
 * @param {string} sessionId
 */
export function removeSession(sessionFile, sessionId) {
  const store = loadSessionStore(sessionFile);
  const existed = Boolean(store.sessions[sessionId]);
  delete store.sessions[sessionId];

  if (store.activeSessionId === sessionId || !store.sessions[store.activeSessionId]) {
    const remaining = Object.values(store.sessions).sort((a, b) =>
      String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')),
    );
    store.activeSessionId = remaining.length > 0 ? remaining[0].sessionId : null;
  }

  saveSessionStore(sessionFile, store);
  return { removed: existed, activeSessionId: store.activeSessionId };
}

/**
 * List all tracked sessions sorted by most recently updated first.
 * @param {string} sessionFile
 */
export function listSessions(sessionFile) {
  const store = loadSessionStore(sessionFile);
  const sessions = Object.values(store.sessions).sort((a, b) =>
    String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')),
  );
  return { activeSessionId: store.activeSessionId, sessions };
}
