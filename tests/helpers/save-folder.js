/**
 * What pages of the extension share, for tests that run two of them at once:
 * chrome.storage, a save folder and Web Locks, all in memory. Every storage and
 * file call takes a moment (`wait`), so the two really do interleave.
 */

/** navigator.locks for one origin: exclusive alone, shared together, first come first served. */
export function createLocks() {
  const held = [];
  const queue = [];
  const next = () => {
    while (queue.length) {
      const { mode } = queue[0];
      if (held.some((h) => h === 'exclusive' || mode === 'exclusive')) return;
      const { run } = queue.shift();
      held.push(mode);
      run();
    }
  };
  return {
    request(name, { mode = 'exclusive' }, fn) {
      return new Promise((resolve, reject) => {
        const run = () => Promise.resolve().then(fn).then(resolve, reject).finally(() => {
          held.splice(held.indexOf(mode), 1);
          next();
        });
        queue.push({ mode, run });
        next();
      });
    },
  };
}

/** A FileSystemDirectoryHandle with files, folders and nothing else. */
export function createFolder(name = '.TestSnapper', wait = async () => {}) {
  const files = new Map();
  const dirs = new Map();
  const missing = (n) => Object.assign(new Error(`Not found: ${n}`), { name: 'NotFoundError' });
  const file = (n) => ({
    kind: 'file',
    name: n,
    async getFile() {
      await wait();
      const content = files.get(n);
      return { text: async () => String(content), arrayBuffer: async () => new Uint8Array(content).buffer };
    },
    async createWritable() {
      await wait();
      let next = '';
      return { write: async (c) => { next = c; }, close: async () => { await wait(); files.set(n, next); } };
    },
  });
  return {
    kind: 'directory',
    name,
    queryPermission: async () => 'granted',
    async getFileHandle(n, { create = false } = {}) {
      await wait();
      if (!files.has(n)) { if (!create) throw missing(n); files.set(n, ''); }
      return file(n);
    },
    async getDirectoryHandle(n, { create = false } = {}) {
      await wait();
      if (!dirs.has(n)) { if (!create) throw missing(n); dirs.set(n, createFolder(n, wait)); }
      return dirs.get(n);
    },
    async removeEntry(n) { await wait(); if (!files.delete(n) && !dirs.delete(n)) throw missing(n); },
    async* entries() {
      for (const n of [...files.keys()]) yield [n, file(n)];
      for (const [n, d] of [...dirs]) yield [n, d];
    },
  };
}

/** chrome.storage.local that copies on the way in and out, as Chrome does. */
export function createStorageArea(wait = async () => {}) {
  const store = new Map();
  const copy = (v) => JSON.parse(JSON.stringify(v));
  return {
    store,
    async get(keys) {
      await wait();
      const list = keys == null ? [...store.keys()] : typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
      return Object.fromEntries(list.filter((k) => store.has(k)).map((k) => [k, copy(store.get(k))]));
    },
    async set(items) { await wait(); for (const [k, v] of Object.entries(items)) store.set(k, copy(v)); },
    async remove(keys) { await wait(); for (const k of [].concat(keys)) store.delete(k); },
    getBytesInUse: (keys, done) => done(0),
  };
}

/** Repeatable pauses of a few turns of the event loop. */
export function createWait(seed) {
  let x = seed * 2654435761 % 4294967296;
  return async () => {
    x = (x * 1664525 + 1013904223) % 4294967296;
    for (let i = Math.floor(x / 4294967296 * 4); i > 0; i--) await new Promise((r) => setImmediate(r));
  };
}
