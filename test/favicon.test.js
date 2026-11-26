'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
for (const name of ['index.html', 'auth.html', 'status.html']) {
  test(name + ' embeds the shared self-contained TV favicon', () => {
    const html = fs.readFileSync(path.join(__dirname, '../public', name), 'utf8');
    const icon = (html.match(/<link\b[^>]*>/g) || []).find(tag => /\brel="icon"/.test(tag) && /\btype="image\/svg\+xml"/.test(tag));
    const match = icon && icon.match(/\bhref="data:image\/svg\+xml,([^"]+)"/);
    assert.ok(match, 'favicon must load without any external or authenticated endpoint');
    const svg = decodeURIComponent(match[1]);
    assert.match(svg, /^<svg /);
    assert.match(svg, /viewBox="0 0 64 64"/);
    assert.ok(!svg.includes('<script'));
  });
}
