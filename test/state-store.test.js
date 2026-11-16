'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { StateStore } = require('../state-store');

function tempPaths() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-state-'));
  return { dir, sqlite: path.join(dir, 'data.sqlite3'), legacy: path.join(dir, 'data.json') };
}

test('initializes only from defaults in a private WAL SQLite database, ignoring legacy JSON', () => {
  const p = tempPaths();
  const legacy = { devices: [{ id: 'tv1', status: 'ok' }], accounts: [{ id: 'a1', cookie: 'secret' }], blockIp: { '1.2.3.4': {} }, nested: { enabled: true } };
  fs.writeFileSync(p.legacy, JSON.stringify(legacy, null, 2), { mode: 0o600 });
  const store = new StateStore(p.sqlite, { shadowJsonPath: p.legacy });
  assert.deepEqual(store.load({ seq: 0 }, p.legacy), { seq: 0 });
  assert.equal(fs.readFileSync(p.sqlite).subarray(0, 15).toString(), 'SQLite format 3');
  assert.equal(fs.statSync(p.sqlite).mode & 0o777, 0o600);
  const db = new Database(p.sqlite, { readonly: true });
  assert.equal(db.pragma('journal_mode', { simple: true }), 'wal');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM app_state').get().n, 1);
  db.close();
  store.close(legacy);
});

test('SQLite is authoritative even if legacy JSON is stale', () => {
  const p = tempPaths();
  fs.writeFileSync(p.legacy, JSON.stringify({ seq: 1 }), { mode: 0o600 });
  let now = 1000;
  const store = new StateStore(p.sqlite, { shadowJsonPath: p.legacy, now: () => now, shadowIntervalMs: 60000 });
  assert.deepEqual(store.load({ seq: 1 }), { seq: 1 });
  now += 1000;
  store.save({ seq: 2 });
  fs.writeFileSync(p.legacy, JSON.stringify({ seq: 999 }), { mode: 0o600 });
  store.close();
  const reopened = new StateStore(p.sqlite, { shadowJsonPath: p.legacy });
  assert.deepEqual(reopened.load({}), { seq: 2 });
  reopened.close();
});

test('save and close never modify legacy JSON or create a shadow', () => {
  const p = tempPaths();
  let now = 0;
  fs.writeFileSync(p.legacy, JSON.stringify({ seq: 0 }, null, 2), { mode: 0o600 });
  const store = new StateStore(p.sqlite, { shadowJsonPath: p.legacy, now: () => now, shadowIntervalMs: 30000 });
  const state = store.load({});
  state.seq = 1;
  now = 1000;
  store.save(state);
  assert.equal(JSON.parse(fs.readFileSync(p.legacy)).seq, 0);
  store.close(state);
  assert.equal(JSON.parse(fs.readFileSync(p.legacy)).seq, 0);
  assert.equal(fs.statSync(p.legacy).mode & 0o777, 0o600);
  assert.equal(fs.existsSync(p.legacy + '.tmp'), false);
  fs.unlinkSync(p.legacy);
  const reopened = new StateStore(p.sqlite, { shadowJsonPath: p.legacy });
  reopened.load({});
  reopened.close({ seq: 2 });
  assert.equal(fs.existsSync(p.legacy), false);
});

test('keeps bounded history and skips duplicate state writes', () => {
  const p = tempPaths();
  let now = 0;
  const store = new StateStore(p.sqlite, { historyLimit: 3, historyIntervalMs: 0, now: () => ++now });
  store.load({ seq: 0 });
  for (let i = 1; i <= 5; i++) store.save({ seq: i });
  const before = store.history().map((x) => x.seq);
  assert.deepEqual(before, [4, 3, 2]);
  assert.equal(store.save({ seq: 5 }), false);
  assert.deepEqual(store.history().map((x) => x.seq), before);
  store.close();
});

test('checkpoints WAL and returns diagnostic metadata without state contents', () => {
  const p = tempPaths();
  const store = new StateStore(p.sqlite);
  store.load({ secret: 'must-not-leak' });
  const info = store.info();
  assert.equal(info.engine, 'sqlite');
  assert.equal(info.journalMode, 'wal');
  assert.equal(info.path, p.sqlite);
  assert.equal(JSON.stringify(info).includes('must-not-leak'), false);
  assert.doesNotThrow(() => store.checkpoint());
  store.close();
});
