'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const sysban = require('../sysban');

test('rejects malformed and shell-like IP values before invoking nft', () => {
  for (const value of ['', 'not-an-ip', '1.2.3.4;flush ruleset', '1.2.3.4\nflush ruleset', '../1.2.3.4']) {
    assert.equal(sysban.add(value, 60), false);
    assert.equal(sysban.del(value), false);
  }
});

test('reports a privacy-safe bounded status object without changing firewall state', () => {
  const status = sysban.status();
  assert.equal(typeof status.tool, 'boolean');
  assert.equal(typeof status.ok, 'boolean');
  assert.equal(Number.isInteger(status.count), true);
  assert.equal(Number.isFinite(status.hit), true);
  assert.equal(Number.isFinite(status.bytes), true);
  assert.equal(status.table, 'zakaban');
  assert.equal(typeof status.err, 'string');
});
