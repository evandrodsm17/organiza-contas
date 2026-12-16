import { randomUUID } from 'node:crypto';
import { date, text, fail } from './domain.mjs';

export const agendaCategories = ['Consulta médica','Exame','Retorno','Vacinação','Pessoal','Trabalho','Outros'];
export const agendaStatuses = ['pending','done','cancelled'];
export function initializeAgenda(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agenda_appointments (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      appointment_date TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data))
    );
    CREATE INDEX IF NOT EXISTS agenda_user_date ON agenda_appointments(user_id, appointment_date);
    CREATE INDEX IF NOT EXISTS agenda_date ON agenda_appointments(appointment_date);
    CREATE TABLE IF NOT EXISTS agenda_push_devices (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_id TEXT NOT NULL, endpoint TEXT UNIQUE NOT NULL,
      subscription TEXT NOT NULL CHECK(json_valid(subscription)),
      PRIMARY KEY(user_id, device_id)
    );
    CREATE TABLE IF NOT EXISTS agenda_push_deliveries (
      appointment_id TEXT NOT NULL REFERENCES agenda_appointments(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL, appointment_date TEXT NOT NULL, delivered_at INTEGER NOT NULL,
      PRIMARY KEY(appointment_id, endpoint, appointment_date)
    );
  `);
}
export function validateAppointment(data) {
  if (!agendaCategories.includes(data.category)) fail(400, 'Categoria de compromisso inválida.');
  if (!agendaStatuses.includes(data.status ?? 'pending')) fail(400, 'Status inválido.');
  if (typeof (data.time ?? '') !== 'string' || (data.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(data.time))) fail(400, 'Horário inválido.');
  if (data.reminder !== undefined && typeof data.reminder !== 'boolean') fail(400, 'Lembrete inválido.');
  return {
    title: text(data.title, 120), category: data.category, date: date(data.date, true),
    time: data.time || '', location: text(data.location ?? '', 180, false),
    notes: text(data.notes ?? '', 1000, false), reminder: data.reminder !== false, status: data.status ?? 'pending'
  };
}
const decode = row => ({...JSON.parse(row.data), id:row.id});
// Restrict subscriptions to actual browser push services; never contact an arbitrary URL supplied by a client.
export function validateAgendaSubscription(data) {
  if (!data || typeof data.endpoint !== 'string' || data.endpoint.length > 2048) fail(400, 'Assinatura de push inválida.');
  let url;
  try { url = new URL(data.endpoint); } catch { fail(400, 'Endereço de push inválido.'); }
  const host = url.hostname;
  const allowed = host === 'fcm.googleapis.com' || host === 'android.googleapis.com'
    || host === 'updates.push.services.mozilla.com' || host.endsWith('.push.services.mozilla.com')
    || host === 'web.push.apple.com' || host.endsWith('.push.apple.com')
    || host === 'notify.windows.com' || host.endsWith('.notify.windows.com');
  if (!allowed || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) fail(400, 'Serviço de push não suportado.');
  const key = data.keys?.p256dh, auth = data.keys?.auth;
  if (typeof key !== 'string' || typeof auth !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(key) || !/^[A-Za-z0-9_-]+={0,2}$/.test(auth)
    || Buffer.from(key,'base64url').length !== 65 || Buffer.from(key,'base64url')[0] !== 4 || Buffer.from(auth,'base64url').length !== 16) fail(400, 'Chaves de push inválidas.');
  return {endpoint:url.href,keys:{p256dh:key,auth}};
}
const validDevice = id => typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id);
export function removeAgendaDevice(db, uid, deviceId) {
  if (uid && validDevice(deviceId)) db.prepare('DELETE FROM agenda_push_devices WHERE user_id=? AND device_id=?').run(uid, deviceId);
}
export async function agendaRoute({store, user, parts, method, req, res, body, json, pushReady}) {
  const db = store.db, uid = user.id;
  if (parts[2] === 'push' && parts.length === 4) {
    const device = parts[3];
    if (!validDevice(device)) fail(400, 'Aparelho inválido.');
    if (method === 'GET') {
      const row = db.prepare('SELECT endpoint FROM agenda_push_devices WHERE user_id=? AND device_id=?').get(uid,device);
      return json(res,{configured:pushReady,enabled:!!row,endpoint:row?.endpoint || null});
    }
    if (method === 'PUT') {
      if (!pushReady) fail(503, 'Notificações ainda não estão configuradas no servidor.');
      const subscription = validateAgendaSubscription(await body(req, 8192));
      store.atomic(() => {
        // A browser subscription can only be associated with one account at a time.
        db.prepare('DELETE FROM agenda_push_devices WHERE endpoint=? OR (user_id=? AND device_id=?)').run(subscription.endpoint,uid,device);
        db.prepare('INSERT INTO agenda_push_devices VALUES (?,?,?,?)').run(uid,device,subscription.endpoint,JSON.stringify(subscription));
      });
      return json(res,{enabled:true});
    }
    if (method === 'DELETE') { removeAgendaDevice(db,uid,device); return json(res,{enabled:false}); }
  }
  if (parts.length === 2) {
    if (method === 'GET') return json(res,db.prepare('SELECT id,data FROM agenda_appointments WHERE user_id=? ORDER BY appointment_date,id').all(uid).map(decode));
    if (method === 'POST') {
      const item = validateAppointment(await body(req,8192)), id = randomUUID();
      if (db.prepare('SELECT count(*) n FROM agenda_appointments WHERE user_id=?').get(uid).n >= 3000) fail(409,'Limite de compromissos atingido.');
      db.prepare('INSERT INTO agenda_appointments VALUES (?,?,?,?)').run(id,uid,item.date,JSON.stringify(item));
      return json(res,{...item,id},201);
    }
  }
  if (parts.length === 3) {
    const id = parts[2];
    const row = db.prepare('SELECT id,data FROM agenda_appointments WHERE user_id=? AND id=?').get(uid,id);
    if (!row) fail(404,'Compromisso não encontrado.');
    if (method === 'PATCH') {
      const data = await body(req,8192);
      const item = validateAppointment({...decode(row),...data});
      db.prepare('UPDATE agenda_appointments SET appointment_date=?,data=? WHERE id=? AND user_id=?').run(item.date,JSON.stringify(item),id,uid);
      return json(res,{...item,id});
    }
    if (method === 'DELETE') {
      db.prepare('DELETE FROM agenda_appointments WHERE id=? AND user_id=?').run(id,uid);
      return json(res,{ok:true});
    }
  }
  fail(404,'Recurso não encontrado.');
}
export function reminderWindow(now = new Date(), timeZone = 'America/Sao_Paulo') {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(now).map(p=>[p.type,p.value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const tomorrow = new Date(Date.parse(today+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  return {today,tomorrow,ready:Number(parts.hour)>=8,ttl:Math.max(1,86400-(Number(parts.hour)*3600+Number(parts.minute)*60+Number(parts.second)))};
}
export async function sendAgendaReminders(db, send, now = new Date(), timeZone = 'America/Sao_Paulo') {
  const {tomorrow,ready,ttl} = reminderWindow(now,timeZone);
  if (!ready) return 0;
  const rows = db.prepare(`
    SELECT a.id, a.user_id, a.data, p.endpoint, p.subscription
    FROM agenda_appointments a JOIN users u ON u.id=a.user_id
    JOIN agenda_push_devices p ON p.user_id=a.user_id
    WHERE a.appointment_date=? AND json_extract(a.data,'$.status')='pending'
      AND json_extract(a.data,'$.reminder')=1 AND json_extract(u.data,'$.active')=1
      AND NOT EXISTS(SELECT 1 FROM agenda_push_deliveries d WHERE d.appointment_id=a.id AND d.endpoint=p.endpoint AND d.appointment_date=a.appointment_date)
  `).all(tomorrow);
  let count=0;
  for (const row of rows) {
    // Recheck after earlier asynchronous sends (appointments or device settings may have changed).
    const current = db.prepare(`SELECT a.data FROM agenda_appointments a JOIN agenda_push_devices p ON a.user_id=p.user_id JOIN users u ON u.id=a.user_id WHERE a.id=? AND a.appointment_date=? AND p.endpoint=? AND p.user_id=? AND json_extract(u.data,'$.active')=1`).get(row.id,tomorrow,row.endpoint,row.user_id);
    if (!current) continue;
    const item=JSON.parse(current.data);
    if (item.status!=='pending' || !item.reminder) continue;
    const payload = JSON.stringify({title:'Organiza Agenda',body:'Você tem um compromisso amanhã. Abra a agenda para conferir.',url:'/?view=agenda',icon:'/assets/img/agenda/calendar.webp',tag:'agenda-'+row.id+'-'+tomorrow});
    try {
      await send(JSON.parse(row.subscription),payload,{TTL:ttl,urgency:'normal',timeout:10000});
      db.prepare('INSERT OR IGNORE INTO agenda_push_deliveries SELECT id,?,?,? FROM agenda_appointments WHERE id=?').run(row.endpoint,tomorrow,now.getTime(),row.id);
      count++;
    } catch (error) {
      if ([404,410].includes(error.statusCode)) db.prepare('DELETE FROM agenda_push_devices WHERE endpoint=? AND user_id=?').run(row.endpoint,row.user_id);
      else console.error('Falha ao enviar lembrete da agenda:',error.statusCode || 'push indisponível');
    }
  }
  return count;
}
