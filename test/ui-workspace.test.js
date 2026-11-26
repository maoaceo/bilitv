'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'../public',name),'utf8');
test('admin provides ten independent views with matching navigation',()=>{
 const html=read('index.html');
 for(const route of ['overview','devices','authorization','accounts','playback','proxy','security','blocks','logs','system']){
  assert.ok(html.includes('id="view-'+route+'"'),route);
  assert.ok(html.includes('data-route="'+route+'"'),route);
 }
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(ids.length,new Set(ids).size);
 assert.ok(!html.includes('fonts.googleapis.com'));
});
test('authorization page preserves keypad, device status, polling and App return',()=>{
 const html=read('auth.html');
 for(const id of ['code','pad','go','refresh','backApp','stateTitle','devBox','selfBox'])assert.ok(html.includes('id="'+id+'"'));
 assert.equal([...html.matchAll(/<button\b[^>]*\bdata-k="/g)].length,12);
 assert.ok(html.includes('/auth-api/self'));assert.ok(html.includes('/auth-api/status'));assert.ok(html.includes('zakagate://ok'));
 assert.ok(html.includes('aria-live="polite"'));
 assert.ok(!html.includes('user-scalable=no'));
 for(const [,script] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g))new vm.Script(script);
});
