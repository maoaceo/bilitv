'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPublicStatus, buildAccountHealth } = require('../status-metrics');

test('builds a privacy-safe public status summary', () => {
  const db = {
    stats: { '2026-11-14': { req: 12, ok: 10 }, '2026-11-15': { req: 8, ok: 7 } },
    devices: [{ id: 'secret', ip: '1.2.3.4', status: 'ok' }, { id: 'pending', status: 'pending' }],
    accounts: [{ name: 'private', cookie: 'SESSDATA=secret', valid: true }],
    lastOk: 12345,
  };
  const got = buildPublicStatus(db, { avgMs: 88, p95Ms: 130, dayOk: 7, dayFail: 1, uptime: 99 }, 110);
  assert.deepEqual(got, {
    ok: true,
    service: 'online',
    totalRequests: 20,
    todayRequests: 8,
    todaySuccess: 7,
    successRate: 87.5,
    authorizedDevices: 1,
    upstreamLatencyMs: 88,
    upstreamP95Ms: 130,
    processUptimeSec: 99,
    systemUptimeSec: 110,
    lastSuccessAt: 12345,
    parseStatus: 'ok',
    account: {
      total: 1,
      valid: 1,
      invalid: 0,
      vip: 0,
      lastCheckAt: 0,
      vipDueAt: 0,
      vipLeftDays: 0,
      status: 'ok',
      message: '等待首次检测',
    },
    updatedAt: got.updatedAt,
  });
  const text = JSON.stringify(got);
  for (const secret of ['secret', '1.2.3.4', 'private', 'SESSDATA']) assert.equal(text.includes(secret), false);
});

test('marks parsing degraded when every account cookie is invalid', () => {
  const db = {
    accounts: [
      { name: 'hidden', cookie: 'SESSDATA=secret', valid: false, lastCheck: 1234 },
    ],
  };
  const health = buildAccountHealth(db);
  assert.deepEqual(health, {
    total: 1,
    valid: 0,
    invalid: 1,
    vip: 0,
    lastCheckAt: 1234,
    vipDueAt: 0,
    vipLeftDays: 0,
    status: 'error',
    message: 'Cookie 已失效，解析异常',
  });
  const status = buildPublicStatus(db, {}, 0);
  assert.equal(status.service, 'degraded');
  assert.equal(status.parseStatus, 'error');
  assert.equal(JSON.stringify(status).includes('secret'), false);
});
