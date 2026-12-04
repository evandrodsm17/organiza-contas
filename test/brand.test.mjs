import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const read=path=>readFileSync(new URL('../'+path,import.meta.url));
test('original approved brand images are intact',()=>{
 for(const [name,expected] of [['oc-mark.webp','35ac7031e9e1bdd4c42f2303d0b119fcf8a0b4d5'],['oc-mascot.webp','9c2318b34e737e2a4dc86db710fffef9dc26f4d7']]){
  const b=read('assets/icons/'+name);assert.equal(b.subarray(0,4).toString(),'RIFF');assert.equal(b.subarray(8,12).toString(),'WEBP');
  assert.equal(createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex'),expected);
 }
 assert.match(read('index.html').toString(),/rel="icon"[^>]+oc-mark\.webp/);
 const app=read('assets/js/app.js').toString();assert.match(app,/brand-logo" src="\/assets\/icons\/oc-mark\.webp/);assert.match(app,/oc-auth-mascot/);assert.match(app,/oc-finance-mascot/);
 assert.match(read('assets/js/onboarding.js').toString(),/oc-mascot\.webp/);
});
