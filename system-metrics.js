'use strict';
const fs = require('fs');
const os = require('os');

function finite(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}
function round1(value) { return Math.round(finite(value) * 10) / 10; }

function readCpu() {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus() || []) {
    const t = cpu && cpu.times ? cpu.times : {};
    idle += finite(t.idle);
    total += finite(t.user) + finite(t.nice) + finite(t.sys) + finite(t.idle) + finite(t.irq);
  }
  return { idle, total };
}
function readMemory() {
  return { total: finite(os.totalmem()), free: finite(os.freemem()) };
}
function readNetwork() {
  let rx = 0;
  let tx = 0;
  try {
    const lines = fs.readFileSync('/proc/net/dev', 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const name = line.slice(0, i).trim();
      if (!name || name === 'lo') continue;
      const fields = line.slice(i + 1).trim().split(/\s+/).map(Number);
      if (fields.length < 9) continue;
      rx += Math.max(0, finite(fields[0]));
      tx += Math.max(0, finite(fields[8]));
    }
  } catch (_) {}
  return { rx, tx };
}

function createSystemMetricsSampler(deps) {
  const d = deps || {};
  const now = d.now || Date.now;
  const getCpu = d.readCpu || readCpu;
  const getMemory = d.readMemory || readMemory;
  const getNetwork = d.readNetwork || readNetwork;
  let previous = null;

  function sample() {
    const at = finite(now());
    const cpu = getCpu() || {};
    const memory = getMemory() || {};
    const network = getNetwork() || {};
    const total = Math.max(0, finite(memory.total));
    const free = total ? Math.min(total, Math.max(0, finite(memory.free))) : 0;
    const used = Math.max(0, total - free);
    let cpuPercent = 0;
    let rxBps = 0;
    let txBps = 0;

    if (previous) {
      const totalDelta = finite(cpu.total) - previous.cpuTotal;
      const idleDelta = finite(cpu.idle) - previous.cpuIdle;
      if (totalDelta > 0 && idleDelta >= 0) cpuPercent = Math.min(100, Math.max(0, (1 - idleDelta / totalDelta) * 100));
      const seconds = (at - previous.at) / 1000;
      const rxDelta = finite(network.rx) - previous.rx;
      const txDelta = finite(network.tx) - previous.tx;
      if (seconds > 0 && rxDelta >= 0) rxBps = rxDelta / seconds;
      if (seconds > 0 && txDelta >= 0) txBps = txDelta / seconds;
    }

    previous = {
      at,
      cpuIdle: finite(cpu.idle), cpuTotal: finite(cpu.total),
      rx: Math.max(0, finite(network.rx)), tx: Math.max(0, finite(network.tx)),
    };
    return {
      cpuPercent: round1(cpuPercent),
      memoryPercent: total ? round1(used / total * 100) : 0,
      memoryUsedBytes: Math.round(used),
      memoryTotalBytes: Math.round(total),
      rxBps: Math.round(Math.max(0, rxBps)),
      txBps: Math.round(Math.max(0, txBps)),
      rxTotalBytes: Math.round(Math.max(0, finite(network.rx))),
      txTotalBytes: Math.round(Math.max(0, finite(network.tx))),
    };
  }
  return { sample };
}

module.exports = { createSystemMetricsSampler, readCpu, readMemory, readNetwork };
