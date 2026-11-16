'use strict';
/*
 * 系统级封禁：nftables 独立表（inet zakaban）
 *  - 命中集合的源 IP 在 input 链直接 drop，不经过 Node、不占连接
 *  - 只建自己的表和链，不碰 filter 表、不碰任何现有防火墙规则
 *  - 任何失败都吞掉（返回 false + err），绝不影响中转主流程
 *  - 服务重启后由 server.js 用 db.blockIp 回灌，不需要额外持久化文件
 */
const { execFileSync } = require('child_process');
const fs = require('fs');

const TABLE = 'zakaban';
const SET4 = 'v4';
const SET6 = 'v6';
const BINS = ['/usr/sbin/nft', '/usr/bin/nft', '/sbin/nft', '/usr/local/sbin/nft'];

let ready = false;
let lastErr = '';

function bin() {
  for (let i = 0; i < BINS.length; i++) {
    try { if (fs.existsSync(BINS[i])) return BINS[i]; } catch (e) {}
  }
  return '';
}
function available() { return !!bin(); }
function err() { return lastErr; }

/* 把一整段 nft 脚本喂进去（-f -），避免 shell 拼接 */
function run(script) {
  const b = bin();
  if (!b) { lastErr = 'nft 未安装'; return false; }
  try {
    execFileSync(b, ['-f', '-'], { input: script, timeout: 5000, stdio: ['pipe', 'pipe', 'pipe'] });
    lastErr = '';
    return true;
  } catch (e) {
    lastErr = String((e.stderr && e.stderr.toString()) || e.message || '')
      .replace(/\s+/g, ' ').trim().slice(0, 200);
    return false;
  }
}

function normIp(raw) {
  const ip = String(raw == null ? '' : raw).trim().replace(/^::ffff:/i, '');
  if (!ip || ip.length > 45) return '';
  if (!/^[0-9a-fA-F:.]+$/.test(ip)) return '';
  if (!/\d/.test(ip)) return '';
  return ip;
}

/* 建表/建集合/建链；表已存在就保留现有条目（重启不清空） */
function init() {
  if (!available()) { ready = false; return false; }
  let exists = false;
  try {
    execFileSync(bin(), ['list', 'table', 'inet', TABLE], { timeout: 4000, stdio: 'ignore' });
    exists = true;
  } catch (e) { exists = false; }
  if (exists && !ruleHasCounter()) {
    // 老版本建的链没有计数器：重建链（元素在 set 里，不受影响），窗口极短
    run('delete chain inet ' + TABLE + ' input\n');
    run([
      'add chain inet ' + TABLE + ' input { type filter hook input priority -10; policy accept; }',
      'add rule inet ' + TABLE + ' input ip saddr @' + SET4 + ' counter drop comment "zaka sysban v4"',
      'add rule inet ' + TABLE + ' input ip6 saddr @' + SET6 + ' counter drop comment "zaka sysban v6"',
    ].join('\n') + '\n');
  }
  if (!exists) {
    const script = [
      'add table inet ' + TABLE,
      'add set inet ' + TABLE + ' ' + SET4 + ' { type ipv4_addr; flags timeout; }',
      'add set inet ' + TABLE + ' ' + SET6 + ' { type ipv6_addr; flags timeout; }',
      'add chain inet ' + TABLE + ' input { type filter hook input priority -10; policy accept; }',
      'add rule inet ' + TABLE + ' input ip saddr @' + SET4 + ' counter drop comment "zaka sysban v4"',
      'add rule inet ' + TABLE + ' input ip6 saddr @' + SET6 + ' counter drop comment "zaka sysban v6"',
    ].join('\n') + '\n';
    if (!run(script)) { ready = false; return false; }
  }
  ready = true;
  return true;
}

function add(rawIp, ttlSec) {
  const ip = normIp(rawIp);
  if (!ip) return false;
  if (!ready && !init()) return false;
  const set = ip.indexOf(':') >= 0 ? SET6 : SET4;
  const t = Math.max(0, Math.floor(Number(ttlSec) || 0));
  const el = 'add element inet ' + TABLE + ' ' + set + ' { ' + ip + (t > 0 ? ' timeout ' + t + 's' : '') + ' }';
  if (run(el + '\n')) return true;
  // 已存在（File exists）：先删旧条目再加，顺便把 TTL 刷成新的
  run('delete element inet ' + TABLE + ' ' + set + ' { ' + ip + ' }\n');
  return run(el + '\n');
}

function del(rawIp) {
  const ip = normIp(rawIp);
  if (!ip) return false;
  if (!ready && !init()) return false;
  const set = ip.indexOf(':') >= 0 ? SET6 : SET4;
  return run('delete element inet ' + TABLE + ' ' + set + ' { ' + ip + ' }\n');
}

function listSet(set) {
  if (!available()) return [];
  try {
    const out = execFileSync(bin(), ['-j', 'list', 'set', 'inet', TABLE, set], { timeout: 4000 }).toString();
    const j = JSON.parse(out);
    const item = (j.nftables || []).find((x) => x && x.set);
    if (!item) return [];
    const els = item.set.elem || item.set.elements || [];
    return els.map((e) => {
      if (typeof e === 'string') return e;
      if (e && typeof e.val === 'string') return e.val;          // 老格式
      if (e && e.elem && typeof e.elem.val === 'string') return e.elem.val;  // nft 1.1 的 {elem:{val:..}}
      return '';
    }).filter(Boolean);
  } catch (e) {
    return [];
  }
}
function list() { return listSet(SET4).concat(listSet(SET6)); }
function count() { return list().length; }

function clear() {
  if (!available()) return false;
  const a = run('flush set inet ' + TABLE + ' ' + SET4 + '\n');
  const b = run('flush set inet ' + TABLE + ' ' + SET6 + '\n');
  return a || b;
}

/* 链上有两条带 counter 的 drop 规则：读出来就是内核到目前挡掉的包数 */
function ruleHasCounter() {
  try {
    const out = execFileSync(bin(), ['list', 'chain', 'inet', TABLE, 'input'], { timeout: 4000 }).toString();
    return /counter packets/.test(out);
  } catch (e) { return false; }
}
function hits() {
  try {
    const out = execFileSync(bin(), ['-j', 'list', 'chain', 'inet', TABLE, 'input'], { timeout: 4000 }).toString();
    const j = JSON.parse(out);
    const t = (j.nftables || []).find((x) => x && x.chain);
    let packets = 0, bytes = 0;
    ((t && t.chain.rules) || []).forEach((r) => (r.expr || []).forEach((e) => {
      if (e.counter) { packets += e.counter.packets || 0; bytes += e.counter.bytes || 0; }
    }));
    return { packets: packets, bytes: bytes };
  } catch (e) { return { packets: 0, bytes: 0 }; }
}

function status() {
  const tool = available();
  const n = (ready && tool) ? count() : 0;
  const h = (ready && tool) ? hits() : { packets: 0, bytes: 0 };
  return { tool: tool, ok: ready, count: n, hit: h.packets, bytes: h.bytes, err: lastErr, table: TABLE };
}

module.exports = { init, add, del, list, count, clear, status, hits, available, err, TABLE };
