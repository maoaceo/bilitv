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
  const system = { cpuPercent: 12.5, memoryPercent: 62.5, memoryUsedBytes: 625, memoryTotalBytes: 1000, rxBps: 2048, txBps: 1024, rxTotalBytes: 987654, txTotalBytes: 123456 };
  const got = buildPublicStatus(db, { avgMs: 88, p95Ms: 130, dayOk: 7, dayFail: 1, uptime: 99 }, 110, system);
  assert.deepEqual(got, {
    ok: true,
    service: 'online',
    totalRequests: 20,
    todayRequests: 8,
    todaySuccess: 7,
    successRate: 87.5,
    authorizedDevices: 1,
    blockedDevices: 0,
    blockedAuto: 0,
    blockedManual: 0,
    blockedIps: 0,
    upstreamLatencyMs: 88,
    upstreamP95Ms: 130,
    processUptimeSec: 99,
    systemUptimeSec: 110,
    system,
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

test('counts blocked devices and IPs without exposing identifiers', () => {
  const status = buildPublicStatus({
    accounts: [{ cookie: 'SESSDATA=secret', valid: true }],
    blockIp: { '198.51.100.20': { note: 'hidden' } },
    blockDev: { 'mac|001122334455': { auto: true } },
    devices: [
      { id: 'auto-secret', status: 'deny', autoBlk: { at: 1 }, mac: '00:11:22:33:44:55' },
      { id: 'manual-secret', status: 'deny', did: 'device-secret' },
      { id: 'ok-secret', status: 'ok', did: 'allowed-device' },
    ],
  }, {}, 0);
  assert.equal(status.blockedDevices, 2);
  assert.equal(status.blockedAuto, 1);
  assert.equal(status.blockedManual, 1);
  assert.equal(status.blockedIps, 1);
  const text = JSON.stringify(status);
  for (const secret of ['198.51.100.20', '001122334455', 'auto-secret', 'manual-secret']) {
    assert.equal(text.includes(secret), false);
  }
});
