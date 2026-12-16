import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import webpush from 'web-push';
import { createApp } from '../server/app.mjs';
import { hashPassword } from '../server/store.mjs';
import { initializeAgenda, validateAppointment, validateAgendaSubscription, reminderWindow, sendAgendaReminders } from '../server/agenda.mjs';
import { agendaView, agendaFilter } from '../assets/js/agenda.js';

const fixture={title:'Consulta',category:'Consulta médica',date:'2026-12-17',time:'09:30',location:'Clínica',notes:'Privado',reminder:true,status:'pending'};
const subscription={endpoint:'https://fcm.googleapis.com/fcm/send/example',keys:{p256dh:Buffer.concat([Buffer.from([4]),Buffer.alloc(64,3)]).toString('base64url'),auth:Buffer.alloc(16,1).toString('base64url')}};
const device='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

test('agenda validation and browser push destination restrictions',()=>{
 assert.deepEqual(validateAppointment(fixture),fixture);
 for(const partial of [{date:'2026-02-30'},{time:'24:30'},{category:'unknown'},{reminder:1},{title:'  '},{status:'x'}])assert.throws(()=>validateAppointment({...fixture,...partial}),{status:400});
 assert.equal(validateAgendaSubscription(subscription).endpoint,subscription.endpoint);
 for(const endpoint of ['http://fcm.googleapis.com/x','https://127.0.0.1/x','https://fcm.googleapis.com.evil.invalid/x','https://evil.invalid/x','https://fcm.googleapis.com:1234/x']) assert.throws(()=>validateAgendaSubscription({...subscription,endpoint}),{status:400});
});

test('reminders run the day before, from 08:00 Brasilia, deduplicate, preserve privacy, and skip inactive or cancelled',async()=>{
 const db=new DatabaseSync(':memory:');db.exec("PRAGMA foreign_keys=ON; CREATE TABLE users(id TEXT PRIMARY KEY,data TEXT); INSERT INTO users VALUES ('u','{\"active\":true}'),('inactive','{\"active\":false}');");initializeAgenda(db);
 try{
  const add=(id,uid,overrides={})=>{const item={...fixture,...overrides};db.prepare('INSERT INTO agenda_appointments VALUES (?,?,?,?)').run(id,uid,item.date,JSON.stringify(item));};
  add('a','u');add('b','u',{status:'cancelled'});add('c','u',{reminder:false});add('d','inactive');add('e','u',{date:'2026-12-18'});add('f','u',{status:'done'});
  db.prepare('INSERT INTO agenda_push_devices VALUES (?,?,?,?)').run('u',device,subscription.endpoint,JSON.stringify(subscription));
  db.prepare('INSERT INTO agenda_push_devices VALUES (?,?,?,?)').run('inactive',device,'https://fcm.googleapis.com/fcm/send/inactive',JSON.stringify({...subscription,endpoint:'https://fcm.googleapis.com/fcm/send/inactive'}));
  const calls=[];const send=async(sub,payload,options)=>calls.push({sub,data:JSON.parse(payload),options});
  assert.equal(reminderWindow(new Date('2026-12-16T10:59:00Z')).ready,false);
  assert.equal(await sendAgendaReminders(db,send,new Date('2026-12-16T10:59:00Z')),0);
  assert.equal(await sendAgendaReminders(db,send,new Date('2026-12-16T11:00:00Z')),1);
  assert.equal(calls[0].data.url,'/?view=agenda');assert.doesNotMatch(JSON.stringify(calls[0].data),/Clínica|Privado|Consulta|09:30/);
  assert.equal(await sendAgendaReminders(db,send,new Date('2026-12-16T12:00:00Z')),0);
  assert.equal(await sendAgendaReminders(db,send,new Date('2026-12-17T11:00:00Z')),1);
  // A failed delivery can retry; expired endpoint is removed.
  add('g','u',{date:'2026-12-18'});
  assert.equal(await sendAgendaReminders(db,async()=>{throw Object.assign(Error('gone'),{statusCode:410});},new Date('2026-12-17T11:01:00Z')),0);
  assert.equal(db.prepare("SELECT count(*) n FROM agenda_push_devices WHERE user_id='u'").get().n,0);
 }finally{db.close();}
});

test('agenda personal API, per-device opt-in, logout and static assets',async t=>{
 const keys=webpush.generateVAPIDKeys();
 process.env.WEB_PUSH_VAPID_PUBLIC_KEY=keys.publicKey;process.env.WEB_PUSH_VAPID_PRIVATE_KEY=keys.privateKey;
 const directory=await mkdtemp(join(tmpdir(),'organiza-agenda-'));
 const app=await createApp({dataDir:directory,origin:'http://localhost:3000',attachmentEncryptionKey:Buffer.alloc(32,7).toString('base64')});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});delete process.env.WEB_PUSH_VAPID_PUBLIC_KEY;delete process.env.WEB_PUSH_VAPID_PRIVATE_KEY;});
 const base='http://127.0.0.1:'+app.server.address().port,password=await hashPassword('agenda-password-123'),cookies={};
 for(const uid of ['alice','bob'])app.store.db.prepare('INSERT INTO users(id,email,password,data) VALUES (?,?,?,?)').run(uid,uid+'@example.com',password,JSON.stringify({name:uid,email:uid+'@example.com',role:'user',active:true}));
 async function call(actor,path,method='GET',data,headers={}){
  const r=await fetch(base+path,{method,headers:{Origin:'http://localhost:3000','X-Organiza-Request':'1',Cookie:cookies[actor]||'','Content-Type':'application/json',...headers},body:data===undefined?undefined:JSON.stringify(data)});
  if(r.headers.get('set-cookie'))cookies[actor]=r.headers.get('set-cookie').split(';')[0];
  return {status:r.status,data:await r.json()};
 }
 assert.equal((await call('none','/api/agenda')).status,401);
 for(const actor of ['alice','bob'])assert.equal((await call(actor,'/api/auth/login','POST',{email:actor+'@example.com',password:'agenda-password-123'})).status,200);
 const created=await call('alice','/api/agenda','POST',{...fixture,date:'2037-01-01',userId:'bob'});assert.equal(created.status,201);const id=created.data.id;
 assert.equal((await call('alice','/api/agenda')).data.length,1);assert.deepEqual((await call('bob','/api/agenda')).data,[]);
 assert.equal((await call('bob','/api/agenda/'+id,'PATCH',{title:'hack'})).status,404);
 assert.equal((await call('bob','/api/agenda/'+id,'DELETE')).status,404);
 assert.equal((await call('alice','/api/agenda/'+id,'PATCH',{status:'done'})).data.status,'done');
 assert.equal((await call('alice','/api/agenda','POST',fixture,{Origin:'https://evil.invalid'})).status,403);
 const push='/api/agenda/push/'+device;
 assert.equal((await call('alice',push)).data.enabled,false);
 assert.equal((await call('alice',push,'PUT',subscription)).data.enabled,true);
 assert.equal((await call('bob',push)).data.enabled,false);
 assert.equal((await call('bob',push,'PUT',subscription)).data.enabled,true);
 assert.equal((await call('alice',push)).data.enabled,false);
 assert.equal((await call('bob','/api/auth/logout','POST',{}, {'X-Organiza-Agenda-Device':device})).status,200);
 assert.equal(app.store.db.prepare('SELECT count(*) n FROM agenda_push_devices').get().n,0);
 assert.equal((await call('alice','/api/agenda/'+id,'DELETE')).status,200);
 assert.equal((await fetch(base+'/assets/img/agenda/calendar.webp')).status,200);
 assert.equal((await fetch(base+'/assets/css/agenda.css')).status,200);
 assert.equal((await fetch(base+'/assets/js/agenda.js')).status,200);
});
test('agenda views and filter include calendar, permission state, date and status',()=>{
 assert.match(agendaView(),/data-agenda-calendar/);assert.match(agendaView(),/data-agenda-notification/);assert.match(agendaView(),/name="reminder"/);
 assert.deepEqual(agendaFilter([fixture,{...fixture,status:'done'}],{today:'2026-12-16',month:'2026-12'}),[fixture]);
 assert.equal(agendaFilter([fixture],{filter:'day',day:'2026-12-16'}).length,0);
});

test('agenda navigation is next to compras and dashboard has no duplicate shortcut',async()=>{
 const app=await readFile(new URL('../assets/js/app.js',import.meta.url),'utf8');
 assert.match(app,/nav\("purchases", "wallet", "Compras"\)\}\$\{nav\("agenda", "bell", "Agenda", "organiza-agenda-nav"\)/);
 assert.doesNotMatch(app,/agendaShortcut/);
 assert.doesNotMatch(agendaView(),/agenda-shortcut|data-compact/);
 assert.match(agendaView(),/data-agenda-notification/);
});
