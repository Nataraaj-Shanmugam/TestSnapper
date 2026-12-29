/**
 * Stop with a save folder (bug 1 in tests/e2e/JOURNEYS.md): the popup moves the
 * recording to the folder while the review page opens it. Two real
 * FSStorageManagers share one storage, one folder and one set of locks, and
 * each case runs over many interleavings.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { installCompressionPolyfill } from '../helpers/compression-polyfill.js';
import { createFolder, createLocks, createStorageArea, createWait } from '../helpers/save-folder.js';
import { StorageManager } from '../../src/core/storage.js';
import { addPendingFlush, getPendingFlush } from '../../src/core/flush-utils.js';

const ID = '11111111-2222-3333-4444-555555555555';
const OTHER = '99999999-2222-3333-4444-555555555555';
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

beforeAll(installCompressionPolyfill);
afterEach(() => vi.unstubAllGlobals());

/** A finished recording waiting in chrome.storage, and a way to open pages on it. */
async function stopped(seed) {
  const folder = createFolder('.TestSnapper', createWait(seed + 1000));
  const area = createStorageArea(createWait(seed));
  vi.stubGlobal('chrome', {
    storage: { local: area },
    runtime: {},
    permissions: { contains: (q, done) => done(true) },
  });
  vi.stubGlobal('navigator', { locks: createLocks() });
  const worker = new StorageManager();
  for (const sessionId of [ID, OTHER]) {
    await worker.createSession({ sessionId, createdAt: '2026-12-29T10:00:00.000Z', author: '' });
    for (const n of [1, 2]) {
      await worker.addStep({ id: `${sessionId}-${n}`, sessionId, sequence: n, action: 'click', fieldName: `Step ${n}` });
    }
    await worker.addAsset({ id: `${sessionId}-shot`, sessionId, stepId: `${sessionId}-2`, type: 'screenshot', dataUrl: PNG });
    await addPendingFlush(sessionId);
  }
  /** A page with its own copy of the modules, as a real one has. */
  const page = async () => {
    vi.resetModules();
    const { FSStorageManager } = await import('../../src/core/fs-storage.js');
    const storage = new FSStorageManager();
    storage.fileSync._dirHandle = folder;
    return storage;
  };
  return { area, page };
}

const names = (steps) => steps.map((s) => s.fieldName);

describe('Stop with a save folder', { timeout: 60_000 }, () => {
  it('the review page gets the whole recording, whenever it asks', async () => {
    for (const seed of SEEDS) {
      const { page } = await stopped(seed);
      const pause = createWait(seed + 7);
      const flush = (await page()).flushSession(ID);
      for (let i = seed % 12; i > 0; i--) await pause();
      const review = await page();
      const session = await review.getSession(ID);
      expect(session, `session, order ${seed}`).toBeTruthy();
      expect(names(session.steps), `steps in the session, order ${seed}`).toEqual(['Step 1', 'Step 2']);
      expect(names(await review.getSteps(ID)), `steps, order ${seed}`).toEqual(['Step 1', 'Step 2']);
      expect(await review.getAllAssets(ID), `screenshots, order ${seed}`).toHaveLength(1);
      expect(await flush).toBe(true);
    }
  });

  it('an edit made while the recording moves is kept, on this session and on another one', async () => {
    for (const seed of SEEDS) {
      const { page } = await stopped(seed);
      const pause = createWait(seed + 7);
      const popup = await page();
      const flush = popup.flushSession(ID).then(() => popup.flushSession(OTHER));
      for (let i = seed % 12; i > 0; i--) await pause();
      const review = await page();
      const session = await review.getSession(ID);
      await Promise.all([
        review.updateStep({ ...session.steps[0], verdict: 'pass' }),
        review.updateSession({ ...session, author: 'Asha' }),
        review.updateStep({ id: `${OTHER}-2`, sessionId: OTHER, description: 'Changed' }),
      ]);
      await flush;
      const later = await page();
      const after = await later.getSession(ID);
      expect(after.steps[0].verdict, `verdict, order ${seed}`).toBe('pass');
      expect(after.author, `author, order ${seed}`).toBe('Asha');
      expect((await later.getSteps(OTHER))[1].description, `the other session, order ${seed}`).toBe('Changed');
      expect(await getPendingFlush()).toEqual([]);
    }
  });

  it('two pages moving the same recording move it once', async () => {
    const { page } = await stopped(1);
    const [a, b] = [await page(), await page()];
    const moved = await Promise.all([a.flushSession(ID), b.flushSession(ID)]);
    expect(moved.sort()).toEqual([false, true]);
    expect(names(await b.getSteps(ID))).toEqual(['Step 1', 'Step 2']);
  });

  it('a popup closed at any moment leaves a recording that opens, and the next popup finishes the move', async () => {
    for (let calls = 0; calls < 60; calls++) {
      const { area, page } = await stopped(calls + 1);
      const popup = await page();
      // "Closed" = its storage call after this many never returns, so nothing follows it.
      let left = calls;
      let closed;
      const closing = new Promise((r) => { closed = r; });
      const live = { get: area.get, set: area.set, remove: area.remove };
      for (const [k, fn] of Object.entries(live)) {
        area[k] = (...args) => { if (left-- > 0) return fn(...args); closed(); return new Promise(() => {}); };
      }
      await Promise.race([popup.flushSession(ID), closing]);
      Object.assign(area, live);
      navigator.locks.request = createLocks().request; // Chrome frees a closed page's lock
      const review = await page();
      const session = await review.getSession(ID);
      expect(names(session?.steps || []), `closed after ${calls} calls`).toEqual(['Step 1', 'Step 2']);
      const next = await page();
      await next.flushAllPending();
      expect(names(await next.getSteps(ID)), `moved after ${calls} calls`).toEqual(['Step 1', 'Step 2']);
      expect(await next.getAllAssets(ID)).toHaveLength(1);
    }
  });

  it('an edit goes to the copy that is read while a session is in both places', async () => {
    // Choosing a folder copies the sessions already recorded and leaves them pending.
    const { page } = await stopped(3);
    const popup = await page();
    const { steps, assets, ...session } = await popup.getSession(ID);
    await popup.fileSync.writeSession(session, steps, assets);
    const review = await page();
    await review.updateStep({ ...steps[0], description: 'Edited' });
    expect((await (await page()).getSteps(ID))[0].description).toBe('Edited');
    await (await page()).flushSession(ID);
    expect((await (await page()).getSteps(ID))[0].description).toBe('Edited');
  });

  it('a session an older version left listed as pending after moving it still opens', async () => {
    const { page } = await stopped(4);
    await (await page()).flushSession(ID);
    await addPendingFlush(ID);
    expect(names((await (await page()).getSession(ID)).steps)).toEqual(['Step 1', 'Step 2']);
    expect(await getPendingFlush()).toEqual([OTHER]);
  });
});

describe('The report details of a session in a save folder (bug 7)', () => {
  const DETAILS = {
    author: 'Asha', testCaseId: 'TC-142', buildVersion: '2.4.1', testEnvironment: 'Staging', ticketRef: 'QA-2281', incomplete: true,
  };

  it('are kept by the move, by edits afterwards and in a backup', async () => {
    const { page } = await stopped(6);
    const review = await page();
    await review.updateSession({ ...(await review.getSession(ID)), ...DETAILS });
    await (await page()).flushSession(ID);
    expect(await (await page()).getSession(ID)).toMatchObject(DETAILS);

    await review.updateSessionName(ID, 'Renamed');
    await review.updateStep({ id: `${ID}-1`, sessionId: ID, verdict: 'pass' });
    await review.deleteStep(`${ID}-2`, ID);
    await review.updateAllSteps(ID, await review.getSteps(ID));
    await review.updateSession({ sessionId: ID, ticketRef: 'QA-1' });
    const after = { ...DETAILS, ticketRef: 'QA-1', sessionName: 'Renamed', stepCount: 1 };
    expect(await (await page()).getSession(ID)).toMatchObject(after);
    expect((await (await page()).getAllSessions()).find((s) => s.sessionId === ID)).toMatchObject(after);

    const backup = await (await page()).exportAllData();
    expect(backup.sessions.find((s) => s.sessionId === ID)).toMatchObject(after);
    await (await page()).importData(backup);
    expect(await (await page()).getSession(ID)).toMatchObject(after);
  });

  it('can be cleared', async () => {
    const { page } = await stopped(7);
    await (await page()).flushSession(ID);
    const review = await page();
    await review.updateSession({ sessionId: ID, testCaseId: 'TC-142' });
    await review.updateSession({ sessionId: ID, testCaseId: '' });
    expect((await (await page()).getSession(ID)).testCaseId).toBe('');
  });

  it('a session saved without them by an older version opens, and takes them', async () => {
    const { page } = await stopped(8);
    await (await page()).flushSession(ID);
    // The fields 1.1.10 wrote, and no others.
    const old = await page();
    const root = await old.fileSync.getHandle();
    const dir = await old.fileSync._findSessionFolder(root, ID);
    const data = await old.fileSync._readFile(dir, 'session.json');
    const { sessionId, sessionName, createdAt, lastModified, env, stepCount, author, startTime, endTime } = data.session;
    data.session = { sessionId, sessionName, createdAt, lastModified, env, stepCount, author, startTime, endTime };
    await old.fileSync._writeFile(dir, 'session.json', JSON.stringify(data));

    const review = await page();
    const session = await review.getSession(ID);
    expect(names(session.steps)).toEqual(['Step 1', 'Step 2']);
    expect(await review.getAllAssets(ID)).toHaveLength(1);
    await review.updateSession({ ...session, testCaseId: 'TC-9' });
    expect(await (await page()).getSession(ID)).toMatchObject({ createdAt, testCaseId: 'TC-9' });
    expect(names(await (await page()).getSteps(ID))).toEqual(['Step 1', 'Step 2']);
  });
});

describe('Removing a field from a step (bug 2)', () => {
  for (const where of ['buffer', 'folder']) {
    it(`a field set to undefined is gone from the ${where}, and the others stay`, async () => {
      const { page } = await stopped(5);
      const review = await page();
      if (where === 'folder') await (await page()).flushSession(ID);
      const stepId = `${ID}-2`;
      await review.updateStep({ id: stepId, sessionId: ID, verdict: 'pass', needsName: true });
      expect((await (await page()).getSteps(ID))[1]).toMatchObject({ verdict: 'pass', needsName: true });
      await review.updateStep({ id: stepId, sessionId: ID, verdict: undefined });
      let [, step] = await (await page()).getSteps(ID);
      expect('verdict' in step).toBe(false);
      expect(step).toMatchObject({ needsName: true, fieldName: 'Step 2' });
      await review.batchUpdateSteps(ID, [{ id: stepId, needsName: undefined }]);
      [, step] = await (await page()).getSteps(ID);
      expect('needsName' in step).toBe(false);
      expect(await (await page()).getAllAssets(ID), 'the screenshot').toHaveLength(1);
    });
  }
});
