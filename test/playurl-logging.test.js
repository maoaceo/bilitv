'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const source = fs.readFileSync(require.resolve('../server.js'), 'utf8');
const secret = 'SYNTHETIC_SECRET_NEVER_LOG';
const account = { id: 'abcdef123456', mid: 123456789, name: secret, cookie: 'SESSDATA=' + secret, biliJct: secret };
const first = { id: '111111111111', mid: 11111 };
function reply(code = 0, extra = {}) {
  return { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify({ code, message: secret, data: code === 0 ? { durl: [{ url: 'https://media.invalid/video' }] } : null, ...extra })), ms: 5 };
}
function fixture(outcomes, options = {}) {
  const logs = [], calls = [], MET = options.MET || {};
  const db = { qualityMode: options.qualityMode || '4k', accounts: [first, account], accRr: 0 };
  const sandbox = {
    Buffer, URL, URLSearchParams, crypto, APPSEC: 'test', UPSTREAM_PORT: 443, db, MET,
    metEnter4k() {}, metLeave4k() {}, metLat() {}, metResult() {},
    log: (type, message) => logs.push({ type, message }),
    safeProxyError: (e) => e.message,
    scrubIdentity: (s) => s,
    outboundBuffered: async (opt, body) => {
      calls.push({ opt, body });
      db.accRr++; // Rotation can move while this request is in flight.
      const outcome = outcomes.shift();
      assert.ok(outcome, 'unexpected upstream retry');
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(source.slice(source.indexOf('function serializeQuery('), source.indexOf('/* ---- 临时诊断')), sandbox);
  const res = { headersSent: false, writeHead(status, headers) { this.status = status; this.headers = headers; this.headersSent = true; }, end(body) { this.body = body; } };
  const ctx = { target: 'api.invalid', headers: { cookie: account.cookie }, fwdUrl: '/x/tv/playurl?qn=120&access_key=' + secret, pathStr: '/x/tv/playurl', st: { ok: 0 }, mode: 'full', acc: account, ...options.ctx };
  return { logs, calls, MET, db, res, ctx, run: () => sandbox.handlePlayurl({ method: 'GET' }, res, ctx) };
}
test('network exceptions log account per attempt even while downgrade aggregate is throttled', async () => {
  const MET = { lastDegradeLog: Date.now() };
  const f = fixture([Object.assign(new Error(secret), { code: 'ETIMEDOUT' }), reply(76372), reply()], { MET });
  await f.run();
  assert.equal(failures(f).length, 2);
  assert.match(failures(f)[0].message, /account=abcdef123456 uid=123456789 qn=120 network_error/);
  assert.match(failures(f)[1].message, /qn=80 HTTP=200 code=76372/);
  assert.equal(f.logs.filter((x) => x.message.startsWith('取流降档：')).length, 0);
  assert.equal(f.calls.length, 3);
  assert.equal(f.MET.degrade, 1);
  assert.equal(f.res.headers['x-relay-quality'], '720');
  assertPrivate(f);
});
test('unprobed account uses strictly numeric imported UID without logging cookie', async () => {
  const f = fixture([reply(76372), reply()], { ctx: { acc: { ...account, mid: undefined, dedeUserId: '987654321' } } });
  await f.run();
  assert.match(failures(f)[0].message, /account=abcdef123456 uid=987654321/);
  assertPrivate(f);
});
test('auto quality failure logs requested qn without changing its single attempt', async () => {
  const f = fixture([reply(76372)], { qualityMode: 'auto', ctx: { fwdUrl: '/x/tv/playurl?qn=116&access_key=' + secret } });
  await f.run();
  assert.match(failures(f)[0].message, /qn=116 HTTP=200 code=76372/);
  assert.equal(f.calls.length, 1);
  assert.equal(f.res.headers['x-relay-quality'], undefined);
  assertPrivate(f);
});
test('logs share a random correlation ID within a request, not across requests', async () => {
  const a = fixture([reply(76372), reply()]);
  const b = fixture([reply(76372), reply()]);
  await a.run(); await b.run();
  const ids = (f) => f.logs.map((x) => x.message.match(/request=([a-f0-9]{12})\b/)?.[1]);
  assert.ok(ids(a).every(Boolean), 'every failure and aggregate needs request ID');
  assert.equal(new Set(ids(a)).size, 1);
  assert.equal(new Set(ids(b)).size, 1);
  assert.notEqual(ids(a)[0], ids(b)[0]);
});
test('off mode ignores an accidentally populated ctx.acc for attribution', async () => {
  const f = fixture([reply(76372), reply()], { ctx: { mode: 'off' } });
  await f.run();
  for (const x of f.logs) {
    assert.match(x.message, /account=none uid=unknown/);
    assert.ok(!x.message.includes(account.id));
    assert.ok(!x.message.includes(first.id));
  }
  assertPrivate(f);
});
for (const mode of ['full', 'stealth', 'off']) {
  test(mode + ' success preserves response without failure/degrade logs or retries', async () => {
    const success = reply();
    const f = fixture([success], { ctx: { mode } });
    await f.run();
    assert.equal(f.calls.length, 1);
    assert.deepEqual(f.res.body, success.body);
    assert.equal(f.res.status, 200);
    assert.equal(f.res.headers['x-relay-quality'], '4k');
    assert.deepEqual(f.logs, []);
    assert.equal(f.ctx.st.ok, 1);
  });
}

test('missing account never falls back to the first pool account', async () => {
  const f = fixture([reply(76372), reply()], { ctx: { acc: null } });
  await f.run();
  assert.equal(f.logs.length, 2);
  for (const x of f.logs) assert.match(x.message, /account=none uid=unknown/);
  assertPrivate(f);
});

test('unsafe identity, upstream code, and requested quality cannot inject secrets into logs', async () => {
  const f = fixture([reply(secret)], { qualityMode: 'auto', ctx: { acc: { ...account, id: secret, mid: secret }, fwdUrl: '/x/tv/playurl?qn=' + secret } });
  await f.run();
  assert.equal(failures(f).length, 1);
  assert.match(failures(f)[0].message, /account=none uid=unknown qn=auto HTTP=200 invalid_response/);
  assertPrivate(f);
});

test('all rejected upstream attempts are logged and last response is returned unchanged', async () => {
  const last = reply(76372);
  const f = fixture([reply(76372), reply(76372), last]);
  await f.run();
  assert.equal(failures(f).length, 3);
  assert.deepEqual(f.res.body, last.body);
  assert.equal(f.res.status, 200);
  assertPrivate(f);
});

test('all network failures are attributed while preserving existing 502 response', async () => {
  const f = fixture([new Error('timeout'), new Error('timeout'), new Error('timeout')]);
  await f.run();
  assert.equal(failures(f).length, 3);
  for (const x of f.logs) assert.match(x.message, /account=abcdef123456 uid=123456789 qn=(120|80|64) network_error/);
  assert.equal(f.res.status, 502);
  assert.deepEqual(JSON.parse(f.res.body), { code: -502, message: 'relay error: timeout' });
  assertPrivate(f);
});

test('malformed HTTP failure is attributed without reflecting body', async () => {
  const bad = { status: 503, headers: { 'content-type': 'text/plain' }, body: Buffer.from(secret), ms: 1 };
  const f = fixture([bad], { qualityMode: 'auto' });
  await f.run();
  assert.match(failures(f)[0].message, /HTTP=503 invalid_response/);
  assert.deepEqual(f.res.body, bad.body);
  assert.equal(f.res.status, 503);
  assertPrivate(f);
});

function failures(f) { return f.logs.filter((x) => x.message.startsWith('取流失败：')); }
function assertPrivate(f) {
  const text = JSON.stringify(f.logs);
  assert.ok(!text.includes(secret), text);
  assert.doesNotMatch(text, /SESSDATA|access_key|biliJct|https?:\/\//);
}

test('each rejected quality logs actual request account and code; aggregate is attributed and private', async () => {
  const success = reply();
  const f = fixture([reply(76372), reply(-10403), success]);
  await f.run();
  assert.equal(failures(f).length, 2);
  for (const [i, entry] of failures(f).entries()) {
    assert.equal(entry.type, 'quality');
    assert.match(entry.message, /account=abcdef123456 uid=123456789/);
    assert.ok(entry.message.includes('qn=' + [120, 80][i]));
    assert.ok(entry.message.includes('code=' + [76372, -10403][i]));
    assert.ok(!entry.message.includes(first.id));
  }
  const aggregate = f.logs.find((x) => x.message.startsWith('取流降档：'));
  assert.match(aggregate.message, /120 → 64/);
  assert.match(aggregate.message, /account=abcdef123456 uid=123456789/);
  assertPrivate(f);
  assert.deepEqual(f.calls.map((x) => new URL('http://relay' + x.opt.path).searchParams.get('qn')), ['120', '80', '64']);
  assert.equal(f.res.status, 200);
  assert.deepEqual(f.res.body, success.body);
  assert.equal(f.res.headers['x-relay-quality'], '720');
  assert.equal(f.ctx.st.ok, 1);
  assert.equal(f.MET.degrade, 1);
});
