'use strict';

function finiteNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/*
 * 账号 Cookie 健康度（给公开状态页用）
 * 只输出数量和状态，绝不带出账号名、mid、cookie 片段。
 *  - error：池子空 / 全部失效 → 解析功能实际不可用
 *  - warn ：部分账号失效 → 还能解析，但冗余没了
 *  - ok   ：全部有效
 */
function buildAccountHealth(state) {
  const list = Array.isArray(state.accounts) ? state.accounts.filter((a) => a && a.cookie) : [];
  const total = list.length;
  const alive = list.filter((a) => a.valid !== false);
  const valid = alive.length;
  const invalid = total - valid;
  const vip = alive.filter((a) => a.vip).length;
  const lastCheckAt = list.reduce((max, a) => Math.max(max, finiteNumber(a.lastCheck)), 0);
  /* 会员到期：优先看还有效的号，全失效时也把池子里最晚的到期日显示出来 */
  const dueSource = alive.length ? alive : list;
  const vipDueAt = dueSource.reduce((max, a) => Math.max(max, finiteNumber(a.vipDue)), 0);
  const vipLeftDays = vipDueAt ? Math.floor((vipDueAt - Date.now()) / 86400000) : 0;
  let status = 'ok';
  let message = 'Cookie 有效';
  if (!total) {
    status = 'error';
    message = '账号池为空，解析不可用';
  } else if (!valid) {
    status = 'error';
    message = 'Cookie 已失效，解析异常';
  } else if (invalid > 0) {
    status = 'warn';
    message = invalid + ' 个账号 Cookie 失效';
  } else if (!lastCheckAt) {
    message = '等待首次检测';
  }
  return { total, valid, invalid, vip, lastCheckAt, vipDueAt, vipLeftDays, status, message };
}

/*
 * 已封禁设备统计（给公开状态页用）
 * 口径：设备状态为 deny（管理员停用/自动封禁），或设备标识命中黑名单。
 * 只输出数量，不带出设备码 / MAC / IP，公开页不泄露标识。
 */
function countBlocked(state) {
  const devs = Array.isArray(state.devices) ? state.devices.filter((d) => d && !d.orphan) : [];
  const blk = state.blockDev && typeof state.blockDev === 'object' ? state.blockDev : {};
  const macKey = (v) => {
    const s = String(v || '').toLowerCase().replace(/[^0-9a-f]/g, '');
    return s.length >= 12 && s.length <= 40 ? s : '';
  };
  const didKey = (v) => {
    const s = String(v || '').toLowerCase().replace(/[^0-9a-z_-]/g, '');
    return s.length >= 6 && s.length <= 64 ? s : '';
  };
  const seen = new Set();
  let blocked = 0;
  let auto = 0;
  let manual = 0;
  devs.forEach((d) => {
    const macs = [d.mac].concat(d.macs || []).filter(Boolean).map(macKey).filter(Boolean);
    const dids = [d.did].concat(d.dids || []).filter(Boolean).map(didKey).filter(Boolean);
    const inBlock = macs.some((v) => blk['mac|' + v]) || dids.some((v) => blk['did|' + v]);
    if (d.status !== 'deny' && !inBlock) return;
    const id = String(d.id || d.mac || d.did || '');
    if (id) {
      if (seen.has(id)) return;
      seen.add(id);
    }
    blocked += 1;
    if (d.autoBlk) auto += 1;
    else manual += 1;
  });
  const ips = state.blockIp && typeof state.blockIp === 'object' ? Object.keys(state.blockIp).length : 0;
  return { blocked, auto, manual, ips, keys: Object.keys(blk).length };
}

function buildPublicStatus(db, metrics, systemUptimeSec, systemMetrics) {
  const state = db || {};
  const met = metrics || {};
  const sys = systemMetrics || {};
  const system = {
    cpuPercent: Math.min(100, Math.max(0, finiteNumber(sys.cpuPercent))),
    memoryPercent: Math.min(100, Math.max(0, finiteNumber(sys.memoryPercent))),
    memoryUsedBytes: Math.max(0, finiteNumber(sys.memoryUsedBytes)),
    memoryTotalBytes: Math.max(0, finiteNumber(sys.memoryTotalBytes)),
    rxBps: Math.max(0, finiteNumber(sys.rxBps)),
    txBps: Math.max(0, finiteNumber(sys.txBps)),
    rxTotalBytes: Math.max(0, finiteNumber(sys.rxTotalBytes)),
    txTotalBytes: Math.max(0, finiteNumber(sys.txTotalBytes)),
  };
  const stats = state.stats && typeof state.stats === 'object' ? state.stats : {};
  const days = Object.values(stats);
  const totalRequests = days.reduce((sum, row) => sum + Math.max(0, finiteNumber(row && row.req)), 0);
  const todayRequests = Math.max(0, finiteNumber(met.dayOk) + finiteNumber(met.dayFail));
  const todaySuccess = Math.max(0, finiteNumber(met.dayOk));
  const account = buildAccountHealth(state);
  const blockedInfo = countBlocked(state);
  return {
    ok: true,
    service: account.status === 'error' ? 'degraded' : 'online',
    totalRequests,
    todayRequests,
    todaySuccess,
    successRate: todayRequests ? Math.round((todaySuccess / todayRequests) * 1000) / 10 : 100,
    authorizedDevices: Array.isArray(state.devices) ? state.devices.filter((d) => d && !d.orphan && d.status === 'ok').length : 0,
    blockedDevices: blockedInfo.blocked,
    blockedAuto: blockedInfo.auto,
    blockedManual: blockedInfo.manual,
    blockedIps: blockedInfo.ips,
    upstreamLatencyMs: Math.max(0, finiteNumber(met.avgMs)),
    upstreamP95Ms: Math.max(0, finiteNumber(met.p95Ms)),
    processUptimeSec: Math.max(0, Math.floor(finiteNumber(met.uptime))),
    systemUptimeSec: Math.max(0, Math.floor(finiteNumber(systemUptimeSec))),
    system,
    lastSuccessAt: Math.max(0, finiteNumber(state.lastOk)),
    parseStatus: account.status,
    account,
    updatedAt: Date.now(),
  };
}

module.exports = { buildPublicStatus, buildAccountHealth };
