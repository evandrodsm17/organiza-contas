// Format v1. This module is intentionally independent of network and DOM.
export const KDF_ITERATIONS=600000;
export const MAX_ITEMS=300;
const enc=new TextEncoder(), dec=new TextDecoder('utf-8',{fatal:true});
const cryptoApi=()=>globalThis.crypto;
const random=n=>cryptoApi().getRandomValues(new Uint8Array(n));
export function encode64(bytes) {
  let binary='';
  for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
export function decode64(text,min,max=min) {
  if(typeof text!=='string'||text.length>Math.ceil(max*4/3)||!/^[A-Za-z0-9_-]+$/.test(text)) throw Error('Formato inválido.');
  const result=Uint8Array.from(atob(text.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  if(result.length<min||result.length>max||encode64(result)!==text) throw Error('Formato inválido.');
  return result;
}
function exact(value,keys){return value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));}
export function validateEnvelope(value) {
  if(!exact(value,['format','vaultId','revision','kdf','master','recovery','data'])||value.format!==1||
    typeof value.vaultId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value.vaultId)||
    !Number.isSafeInteger(value.revision)||value.revision<1||value.revision>=Number.MAX_SAFE_INTEGER||
    !exact(value.kdf,['algorithm','iterations','salt'])||value.kdf.algorithm!=='PBKDF2-SHA256'||value.kdf.iterations!==KDF_ITERATIONS) throw Error('Formato de cofre desconhecido.');
  decode64(value.kdf.salt,16);
  for(const [name,p] of [['master',value.master],['recovery',value.recovery],['data',value.data]]) {
    if(!exact(p,['iv','ciphertext']))throw Error('Formato inválido.');
    decode64(p.iv,12);decode64(p.ciphertext,name==='data'?18:48,name==='data'?256*1024:48);
  }
  if(new Set([value.master.iv,value.recovery.iv,value.data.iv]).size!==3)throw Error('Formato inválido.');
  return value;
}
function aad(uid,vaultId,purpose,revision) {return enc.encode(JSON.stringify(['organiza-senhas',1,uid,vaultId,purpose,revision??null]));}
const aes=raw=>cryptoApi().subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
function kdf(){return {algorithm:'PBKDF2-SHA256',iterations:KDF_ITERATIONS,salt:encode64(random(16))};}
export function validateMaster(password){
  if(typeof password!=='string'||Array.from(password).length<16||password.length>1024||!password.trim())throw Error('Use uma frase-senha exclusiva com pelo menos 16 caracteres.');
}
async function derive(password,config){
  if(typeof password!=='string'||password.length>1024||!password.length)throw Error('Senha mestra inválida.');
  const raw=enc.encode(password);
  try{
    const material=await cryptoApi().subtle.importKey('raw',raw,'PBKDF2',false,['deriveKey']);
    return await cryptoApi().subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:decode64(config.salt,16),iterations:config.iterations},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  }finally{raw.fill(0);}
}
async function seal(key,bytes,context){
  const iv=random(12);
  const ciphertext=new Uint8Array(await cryptoApi().subtle.encrypt({name:'AES-GCM',iv,additionalData:context,tagLength:128},key,bytes));
  return {iv:encode64(iv),ciphertext:encode64(ciphertext)};
}
async function open(key,packet,context,max){
  return new Uint8Array(await cryptoApi().subtle.decrypt({name:'AES-GCM',iv:decode64(packet.iv,12),additionalData:context,tagLength:128},key,decode64(packet.ciphertext,18,max)));
}
export const CATEGORIES=['Pessoal','Trabalho','Redes sociais','Compras','Serviços','Outros'];
export function validateItems(items){
  const fields={id:36,title:120,username:256,password:2048,website:512,notes:2000,category:40,updatedAt:40};
  if(!Array.isArray(items)||items.length>MAX_ITEMS)throw Error('Limite de itens do cofre atingido.');
  const ids=new Set();
  for(const i of items){
    if(!exact(i,[...Object.keys(fields),'favorite'])||typeof i.favorite!=='boolean'||Object.entries(fields).some(([key,max])=>typeof i[key]!=='string'||i[key].length>max)||
      !i.title.trim()||!i.password||!CATEGORIES.includes(i.category)||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(i.updatedAt)||
      !/^[a-f0-9-]{36}$/.test(i.id)||ids.has(i.id))throw Error('Item de cofre inválido.');
    ids.add(i.id);
  }
  return items;
}
async function sealItems(key,uid,id,revision,items){
  validateItems(items);
  const plain=enc.encode(JSON.stringify(items));
  try{
    if(plain.length>256*1024-16)throw Error('Limite de tamanho do cofre atingido.');
    return await seal(key,plain,aad(uid,id,'data',revision));
  }finally{plain.fill(0);}
}
async function openItems(key,uid,envelope){
  const plain=await open(key,envelope.data,aad(uid,envelope.vaultId,'data',envelope.revision),256*1024);
  try{return validateItems(JSON.parse(dec.decode(plain)));}finally{plain.fill(0);}
}
export async function createVault(uid,password) {
  validateMaster(password);
  const vaultId=cryptoApi().randomUUID(), config=kdf(), raw=random(32), recoveryRaw=random(32);
  try{
    const key=await aes(raw), masterKey=await derive(password,config), recoveryKey=await aes(recoveryRaw);
    const envelope={format:1,vaultId,revision:1,kdf:config,master:await seal(masterKey,raw,aad(uid,vaultId,'master')),recovery:await seal(recoveryKey,raw,aad(uid,vaultId,'recovery')),data:await sealItems(key,uid,vaultId,1,[])};
    return {envelope,key,items:[],recoveryCode:encode64(recoveryRaw)};
  }finally{raw.fill(0);recoveryRaw.fill(0);}
}
export async function unlockVault(uid,envelope,password){
  validateEnvelope(envelope);
  const masterKey=await derive(password,envelope.kdf);
  const raw=await open(masterKey,envelope.master,aad(uid,envelope.vaultId,'master'),48);
  try{const key=await aes(raw);return {key,items:await openItems(key,uid,envelope)};}finally{raw.fill(0);}
}
export async function recoverVault(uid,envelope,code,password){
  validateEnvelope(envelope);validateMaster(password);
  const recoveryRaw=decode64(code.trim(),32);
  let raw;
  try{
    const recoveryKey=await aes(recoveryRaw);
    raw=await open(recoveryKey,envelope.recovery,aad(uid,envelope.vaultId,'recovery'),48);
    const key=await aes(raw),items=await openItems(key,uid,envelope),config=kdf(),masterKey=await derive(password,config);
    const revision=envelope.revision+1;
    return {key,items,envelope:{...envelope,revision,kdf:config,master:await seal(masterKey,raw,aad(uid,envelope.vaultId,'master')),data:await sealItems(key,uid,envelope.vaultId,revision,items)}};
  }finally{recoveryRaw.fill(0);raw?.fill(0);}
}
export async function saveVault(uid,envelope,key,items){
  const revision=envelope.revision+1;
  return {...envelope,revision,data:await sealItems(key,uid,envelope.vaultId,revision,items)};
}
function uniform(n){const limit=256-256%n;let b;do{b=random(1)[0];}while(b>=limit);return b%n;}
export function generatePassword(length=24,symbols=true){
  if(!Number.isInteger(length)||length<16||length>64)throw Error('Escolha de 16 a 64 caracteres.');
  const sets=['ABCDEFGHJKLMNPQRSTUVWXYZ','abcdefghijkmnopqrstuvwxyz','23456789',...(symbols?['!@#$%&*+-_=?']:[])];
  const alphabet=sets.join(''), chars=sets.map(s=>s[uniform(s.length)]);
  while(chars.length<length)chars.push(alphabet[uniform(alphabet.length)]);
  for(let i=chars.length-1;i>0;i--){const j=uniform(i+1);[chars[i],chars[j]]=[chars[j],chars[i]];}
  return chars.join('');
}
