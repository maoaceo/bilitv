'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'status.html'), 'utf8');

test('status page uses the self-contained minimal template', () => {
  assert.match(html, /data-design="minimal-status"/);
  assert.doesNotMatch(html, /<(?:script|link)[^>]+(?:src|href)=["']https?:\/\//i);
  assert.match(html, /@media\s*\(max-width:\s*640px\)/);
  assert.match(html, /\.stats\s*\{grid-template-columns:repeat\(2,/);
  assert.match(html, /\.resources\s*\{[^}]*grid-template-columns:repeat\(2,/);
  assert.doesNotMatch(html, /@media\s*\(max-width:[^}]+grid-template-columns:\s*1fr/);
  for (const id of ['state','total','today','success','devices','blocked','blocknote','latency','p95','uptime','sysup','accstate','accsub','accvip','cpu','memory','memorymeta','download','upload','downloadtotal','uploadtotal','updated']) {
    assert.match(html, new RegExp(`id=["']${id}["']`), `missing #${id}`);
  }
  assert.match(html, /fetch\(['"]\/status-api/);
  assert.match(html, /setInterval\([^;]*2000\)/);
});

test('status page inline scripts parse successfully', () => {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  assert.equal(scripts.length, 1);
  assert.doesNotThrow(() => new vm.Script(scripts[0]));
});
