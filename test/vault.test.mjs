import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server/app.mjs';
import {hashPassword} from '../server/store.mjs';
import {validateVault} from '../server/vault.mjs';
import {createVault,unlockVault,recoverVault,saveVault,generatePassword,validateEnvelope} from '../assets/js/vault-crypto.js';

const password='uma frase mestra de teste longa';
const nextPassword='outra frase mestra de teste longa';
const fixture={id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',title:'Site fictício',username:'teste@example.invalid',password:'senha-ficticia-secreta',website:'https://example.invalid',notes:'nota reservada',category:'Pessoal',updatedAt:'2026-12-17T12:00:00.000Z',favorite:true};

test('vault encryption, authenticated metadata, master and offline recovery',async()=>{
  const initial=await createVault('alice',password);
  assert.equal(initial.key.extractable,false);
  assert.deepEqual(validateVault(initial.envelope),initial.envelope);
  assert.deepEqual(validateEnvelope(initial.envelope),initial.envelope);
  const envelope=await saveVault('alice',initial.envelope,initial.key,[fixture]);
  const encoded=JSON.stringify(envelope);
  for(const value of [fixture.title,fixture.username,fixture.password,fixture.notes,fixture.website,password,initial.recoveryCode])assert.ok(!encoded.includes(value));
  assert.notEqual(envelope.data.iv,initial.envelope.data.iv);
  assert.deepEqual((await unlockVault('alice',envelope,password)).items,[fixture]);
  await assert.rejects(unlockVault('alice',envelope,'errada'));
  await assert.rejects(unlockVault('bob',envelope,password));
  await assert.rejects(unlockVault('alice',{...envelope,revision:envelope.revision+1},password));
  const changed=structuredClone(envelope);
  changed.data.ciphertext=(changed.data.ciphertext[0]==='A'?'B':'A')+changed.data.ciphertext.slice(1);
  await assert.rejects(unlockVault('alice',changed,password));
  await assert.rejects(recoverVault('alice',envelope,'A'.repeat(43),nextPassword));
  const recovered=await recoverVault('alice',envelope,initial.recoveryCode,nextPassword);
  assert.deepEqual(recovered.items,[fixture]);
  assert.notEqual(recovered.envelope.kdf.salt,envelope.kdf.salt);
  assert.notEqual(recovered.envelope.master.iv,envelope.master.iv);
  assert.deepEqual(recovered.envelope.recovery,envelope.recovery);
  await assert.rejects(unlockVault('alice',recovered.envelope,password));
  assert.deepEqual((await unlockVault('alice',recovered.envelope,nextPassword)).items,[fixture]);
  await assert.rejects(createVault('alice','curta'));
});
test('password generator uses allowed lengths and character classes; envelope rejects plaintext and invalid parameters',async()=>{
  for(let i=0;i<30;i++){
    const p=generatePassword(24);assert.equal(p.length,24);assert.match(p,/[A-Z]/);assert.match(p,/[a-z]/);assert.match(p,/[0-9]/);assert.match(p,/[^A-Za-z0-9]/);
    assert.match(generatePassword(16,false),/^[A-Za-z0-9]{16}$/);
  }
  assert.throws(()=>generatePassword(2));
  const {envelope}=await createVault('alice',password);
  for(const bad of [{...envelope,plaintext:'not allowed'},{...envelope,kdf:{...envelope.kdf,iterations:1}},{...envelope,data:{...envelope.data,iv:'bad'}},{...envelope,revision:0},{...envelope,master:{...envelope.master,iv:envelope.data.iv}}]){
    assert.throws(()=>validateVault(bad),{status:400});assert.throws(()=>validateEnvelope(bad));
  }
});
async function setup(t,vaultBeta){
  const directory=await mkdtemp(join(tmpdir(),'organiza-vault-'));
  const app=await createApp({dataDir:directory,origin:'http://localhost:3000',attachmentEncryptionKey:Buffer.alloc(32,7).toString('base64'),vaultBeta});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+app.server.address().port,hash=await hashPassword('login-pass-12345'),cookies={};
  for(const uid of ['alice','bob','admin'])app.store.db.prepare('INSERT INTO users(id,email,password,data) VALUES (?,?,?,?)').run(uid,uid+'@example.com',hash,JSON.stringify({name:uid,email:uid+'@example.com',role:uid==='admin'?'master':'user',active:true}));
  async function call(actor,path,method='GET',data,headers={}){
    const r=await fetch(base+path,{method,headers:{Origin:'http://localhost:3000','X-Organiza-Request':'1',Cookie:cookies[actor]||'','Content-Type':'application/json',...headers},body:data===undefined?undefined:JSON.stringify(data)});
    if(r.headers.get('set-cookie'))cookies[actor]=r.headers.get('set-cookie').split(';')[0];
    return {status:r.status,data:await r.json(),cache:r.headers.get('cache-control')};
  }
  for(const uid of ['alice','bob','admin'])assert.equal((await call(uid,'/api/auth/login','POST',{email:uid+'@example.com',password:'login-pass-12345'})).status,200);
  return {app,call,base};
}
test('vault API is opt-in, isolated even from master, rejects cross-origin, stale writes and invalid envelopes',async t=>{
  const {app,call,base}=await setup(t,true);
  for(const path of ['/assets/js/vault.js','/assets/js/vault-crypto.js','/assets/css/vault.css','/assets/icons/organiza-vault.webp']) assert.equal((await fetch(base+path)).status,200);
  assert.equal((await call('none','/api/vault')).status,401);
  assert.equal((await call('alice','/api/profile')).data.vaultBetaEnabled,true);
  assert.deepEqual((await call('alice','/api/vault')).data,null);
  const initial=await createVault('alice',password);
  assert.equal((await call('alice','/api/vault','POST',{...initial.envelope,password:'secret'})).status,400);
  assert.equal((await call('alice','/api/vault','POST',initial.envelope,{Origin:'https://wrong.example'})).status,403);
  assert.equal((await call('alice','/api/vault','POST',initial.envelope)).status,201);
  assert.equal((await call('alice','/api/vault','POST',initial.envelope)).status,409);
  const updated=await saveVault('alice',initial.envelope,initial.key,[fixture]);
  assert.equal((await call('alice','/api/vault','PUT',updated)).status,200);
  assert.equal((await call('alice','/api/vault','PUT',updated)).status,409);
  assert.equal((await call('alice','/api/vault','PUT',{...updated,revision:updated.revision+1})).status,400);
  const got=await call('alice','/api/vault');assert.equal(got.cache,'no-store');
  assert.deepEqual(got.data,updated);
  for(const user of ['bob','admin']){
    assert.equal((await call(user,'/api/vault')).data,null);
    assert.equal((await call(user,'/api/vault','PUT',updated)).status,409);
    assert.equal((await call(user,'/api/vault/alice')).status,404);
  }
  const persisted=app.store.db.prepare('SELECT * FROM password_vaults').get();
  assert.equal(persisted.user_id,'alice');
  for(const value of [fixture.title,fixture.password,fixture.username,fixture.notes,password,initial.recoveryCode])assert.ok(!persisted.envelope.includes(value));
  const recovered=await recoverVault('alice',updated,initial.recoveryCode,nextPassword);
  assert.equal((await call('alice','/api/vault','PUT',recovered.envelope)).status,200);
  assert.deepEqual((await unlockVault('alice',(await call('alice','/api/vault')).data,nextPassword)).items,[fixture]);
  assert.equal((await call('alice','/api/vault','DELETE')).status,405);
  assert.equal((await call('alice','/api/auth/logout','POST',{})).status,200);
  assert.equal((await call('alice','/api/vault')).status,401);
});
test('vault beta is hidden and API disabled when explicitly off',async t=>{
  const {call}=await setup(t,false);
  assert.equal((await call('alice','/api/profile')).data.vaultBetaEnabled,false);
  assert.equal((await call('alice','/api/vault')).status,404);
});

test('vault beta follows the runtime environment without an explicit createApp option', async t=>{
  const previous=process.env.ORGANIZA_VAULT_BETA;
  t.after(()=>{if(previous===undefined)delete process.env.ORGANIZA_VAULT_BETA;else process.env.ORGANIZA_VAULT_BETA=previous;});
  process.env.ORGANIZA_VAULT_BETA='1';
  const enabled=await setup(t,undefined);
  assert.equal((await enabled.call('alice','/api/profile')).data.vaultBetaEnabled,true);
  assert.deepEqual((await enabled.call('alice','/api/vault')).data,null);
  process.env.ORGANIZA_VAULT_BETA='0';
  const disabled=await setup(t,undefined);
  assert.equal((await disabled.call('alice','/api/profile')).data.vaultBetaEnabled,false);
  assert.equal((await disabled.call('alice','/api/vault')).status,404);
});
