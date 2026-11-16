'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const Database = require('better-sqlite3');
const { StateStore } = require('../state-store');
const source = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-failure-'));
  const legacy = path.join(dir, 'data.json');
  fs.writeFileSync(legacy, 'legacy sentinel');
  const store = new StateStore(path.join(dir, 'data.sqlite3'), { shadowJsonPath: legacy });
  store.load({ seq: 0 });
  store.save({ seq: 1 });
  const history = store.history();
  // Fail after history insertion: the whole SQLite transaction must roll back.
  store.db.exec("CREATE TRIGGER reject_write BEFORE UPDATE ON app_state BEGIN SELECT RAISE(ABORT, 'injected disk failure'); END");
  const exits = [], logs = [], tasks = [];
  const context = vm.createContext({ stateStore: store, db: { seq: 2 }, console: { error: (s) => logs.push(s), log() {} }, process: { nextTick: (fn) => tasks.push(fn), exit: (code) => exits.push(code) }, Date, setTimeout: (fn) => { tasks.push(fn); return { unref() {} }; }, servers: [] });
  vm.runInContext(source.slice(source.indexOf('function saveDb()'), source.indexOf('function hashPass(')), context);
  t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { store, history, context, exits, logs, tasks, legacy };
}

async function runningServer(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-process-'));
  const root = path.join(__dirname, '..');
  for (const name of fs.readdirSync(root).filter((x) => x.endsWith('.js'))) fs.copyFileSync(path.join(root, name), path.join(dir, name));
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  const legacy = path.join(dir, 'data.json');
  fs.writeFileSync(legacy, 'DO NOT READ OR MODIFY', { mode: 0o644 });
  const sqlite = path.join(dir, 'data.sqlite3');
  const store = new StateStore(sqlite);
  store.load({ salt: 'test', passHash: 'test', selfCode: '123456', accounts: [], devices: [], sysBanOn: false });
  store.close();
  fs.writeFileSync(path.join(dir, 'preload.cjs'), `
    const http = require('http');
    const listen = http.Server.prototype.listen;
    http.Server.prototype.listen = function (...args) {
      this.once('listening', () => process.send({ port: this.address().port }));
      return listen.apply(this, args);
    };
  `);
  const child = spawn(process.execPath, ['--require', './preload.cjs', 'server.js'], { cwd: dir, env: { ...process.env, PORT: '0', PORT_MAP: '0:api', BIND: '127.0.0.1', STATE_DB: sqlite, LOG_DIR: path.join(dir, 'logs') }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  const address = once(child, 'message');
  let output = '';
  child.stdout.on('data', (b) => { output += b; });
  child.stderr.on('data', (b) => { output += b; });
  const exited = once(child, 'exit');
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server startup timeout: ' + output)), 5000);
    child.stdout.on('data', () => { if (output.includes('listening on')) { clearTimeout(timer); resolve(); } });
    child.once('exit', () => { clearTimeout(timer); reject(new Error('startup exit: ' + output)); });
  });
  const [message] = await address;
  return { child, exited, sqlite, legacy, port: message.port, output: () => output };
}

test('HTTP lazy-save failure exits real server without acknowledging mutation', { timeout: 10000 }, async (t) => {
  const f = await runningServer(t);
  const db = new Database(f.sqlite);
  const before = db.prepare('SELECT payload FROM app_state').get().payload;
  db.exec("CREATE TRIGGER reject_write BEFORE UPDATE ON app_state BEGIN SELECT RAISE(ABORT, 'runtime failure'); END");
  fs.unlinkSync(f.legacy);
  try {
    const res = await fetch(`http://127.0.0.1:${f.port}/auth-api/app?did=abc123456789abcd`);
    assert.equal(res.ok, false);
  } catch (e) { if (e instanceof assert.AssertionError) throw e; }
  const [code] = await f.exited;
  assert.equal(code, 1);
  assert.match(f.output(), /SQLite 保存失败.*runtime failure/);
  assert.equal(db.prepare('SELECT payload FROM app_state').get().payload, before);
  db.close();
  assert.equal(fs.existsSync(f.legacy), false);
});

test('shutdown persistence failure exits real server nonzero without modifying JSON', { timeout: 10000 }, async (t) => {
  const f = await runningServer(t);
  const db = new Database(f.sqlite);
  const before = db.prepare('SELECT payload FROM app_state').get().payload;
  db.exec("CREATE TRIGGER reject_write BEFORE UPDATE ON app_state BEGIN SELECT RAISE(ABORT, 'shutdown failure'); END");
  f.child.kill('SIGTERM');
  const [code] = await f.exited;
  assert.equal(code, 1);
  assert.match(f.output(), /close fail.*shutdown failure/);
  assert.equal(db.prepare('SELECT payload FROM app_state').get().payload, before);
  db.close();
  assert.equal(fs.readFileSync(f.legacy, 'utf8'), 'DO NOT READ OR MODIFY');
  assert.equal(fs.statSync(f.legacy).mode & 0o777, 0o644);
});

test('server saveDb exposes real SQLite failure, terminates, preserves committed state and JSON', (t) => {
  const f = fixture(t);
  assert.throws(() => vm.runInContext('saveDb()', f.context), /injected disk failure/);
  f.tasks.forEach((fn) => fn());
  assert.deepEqual(f.exits, [1]);
  assert.match(f.logs.join('\n'), /SQLite/);
  assert.deepEqual(f.store.load({}), { seq: 1 });
  assert.deepEqual(f.store.history(), f.history);
  assert.equal(fs.readFileSync(f.legacy, 'utf8'), 'legacy sentinel');
  fs.unlinkSync(f.legacy);
  assert.throws(() => vm.runInContext('saveDb()', f.context), /injected disk failure/);
  assert.equal(fs.existsSync(f.legacy), false);
});
