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

function buildPublicStatus(db, metrics, systemUptimeSec) {
  const state = db || {};
  const met = metrics || {};
  const stats = state.stats && typeof state.stats === 'object' ? state.stats : {};
  const days = Object.values(stats);
  const totalRequests = days.reduce((sum, row) => sum + Math.max(0, finiteNumber(row && row.req)), 0);
  const todayRequests = Math.max(0, finiteNumber(met.dayOk) + finiteNumber(met.dayFail));
  const todaySuccess = Math.max(0, finiteNumber(met.dayOk));
  const account = buildAccountHealth(state);
  return {
    ok: true,
    service: account.status === 'error' ? 'degraded' : 'online',
    totalRequests,
    todayRequests,
    todaySuccess,
    successRate: todayRequests ? Math.round((todaySuccess / todayRequests) * 1000) / 10 : 100,
    authorizedDevices: Array.isArray(state.devices) ? state.devices.filter((d) => d && !d.orphan && d.status === 'ok').length : 0,
    upstreamLatencyMs: Math.max(0, finiteNumber(met.avgMs)),
    upstreamP95Ms: Math.max(0, finiteNumber(met.p95Ms)),
    processUptimeSec: Math.max(0, Math.floor(finiteNumber(met.uptime))),
    systemUptimeSec: Math.max(0, Math.floor(finiteNumber(systemUptimeSec))),
    lastSuccessAt: Math.max(0, finiteNumber(state.lastOk)),
    parseStatus: account.status,
    account,
    updatedAt: Date.now(),
  };
}

module.exports = { buildPublicStatus, buildAccountHealth };
