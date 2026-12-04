import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatRelease, footerView } from '../assets/js/app-footer.js';
test('footer displays actual deployed build and handles unavailable release',()=>{
 assert.equal(formatRelease({version:'1.0.1',revision:'abcdef0123456789abcdef0123456789abcdef01'}),'v1.0.1 · build abcdef0');
 assert.equal(formatRelease({version:'1.0.1',revision:'local'}),'v1.0.1 · local');
 assert.equal(formatRelease(null),'Versão indisponível');
 assert.match(footerView(),/data-pix-copy hidden/);
 assert.match(footerView(),/Colaboração via Pix em breve/);
 const pkg=JSON.parse(readFileSync(new URL('../package.json',import.meta.url)));
 const lock=JSON.parse(readFileSync(new URL('../package-lock.json',import.meta.url)));
 assert.equal(pkg.version,lock.version);assert.equal(pkg.version,lock.packages[''].version);
});
