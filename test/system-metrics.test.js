'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const { createSystemMetricsSampler } = require('../system-metrics');

test('samples CPU, memory and aggregate network rates from deltas', () => {
  let now = 1000;
  let cpu = { idle: 800, total: 1000 };
  let mem = { total: 1000, free: 400 };
  let net = { rx: 1000, tx: 2000 };
  const sampler = createSystemMetricsSampler({
    now: () => now,
    readCpu: () => cpu,
    readMemory: () => mem,
    readNetwork: () => net,
  });

  assert.deepEqual(sampler.sample(), {
    cpuPercent: 0,
    memoryPercent: 60,
    memoryUsedBytes: 600,
    memoryTotalBytes: 1000,
    rxBps: 0,
    txBps: 0,
    rxTotalBytes: 1000,
    txTotalBytes: 2000,
  });

  now = 3000;
  cpu = { idle: 900, total: 1300 };
  mem = { total: 1000, free: 250 };
  net = { rx: 5000, tx: 8000 };
  assert.deepEqual(sampler.sample(), {
    cpuPercent: 66.7,
    memoryPercent: 75,
    memoryUsedBytes: 750,
    memoryTotalBytes: 1000,
    rxBps: 2000,
    txBps: 3000,
    rxTotalBytes: 5000,
    txTotalBytes: 8000,
  });
});

test('clamps resets and invalid system readings to safe public values', () => {
  let step = 0;
  const sampler = createSystemMetricsSampler({
    now: () => step++ * 1000,
    readCpu: () => step < 2 ? { idle: 10, total: 20 } : { idle: 1, total: 2 },
    readMemory: () => ({ total: -1, free: Number.NaN }),
    readNetwork: () => step < 2 ? { rx: 100, tx: 100 } : { rx: 1, tx: 1 },
  });
  sampler.sample();
  const got = sampler.sample();
  assert.equal(got.cpuPercent >= 0 && got.cpuPercent <= 100, true);
  assert.equal(got.memoryPercent, 0);
  assert.equal(got.memoryUsedBytes, 0);
  assert.equal(got.rxBps, 0);
  assert.equal(got.txBps, 0);
  assert.equal(got.rxTotalBytes >= 0, true);
  assert.equal(got.txTotalBytes >= 0, true);
  assert.deepEqual(Object.keys(got).sort(), ['cpuPercent','memoryPercent','memoryTotalBytes','memoryUsedBytes','rxBps','txBps','rxTotalBytes','txTotalBytes'].sort());
});
