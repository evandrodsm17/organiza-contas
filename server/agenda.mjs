import { randomUUID } from 'node:crypto';
import { date, text, email, fail } from './domain.mjs';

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
    CREATE TABLE IF NOT EXISTS agenda_appointment_members (
      appointment_id TEXT NOT NULL REFERENCES agenda_appointments(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      shared_at INTEGER NOT NULL,
      PRIMARY KEY(appointment_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS agenda_members_user ON agenda_appointment_members(user_id, appointment_id);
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
const memberList = (db,id) => db.prepare(`
  SELECT u.id,u.email,COALESCE(json_extract(u.data,'$.name'),'Usuário') name
  FROM agenda_appointment_members m JOIN users u ON u.id=m.user_id
  WHERE m.appointment_id=? ORDER BY u.email
`).all(id);
function listAppointments(db,uid) {
  const members=new Map();
  for(const row of db.prepare(`
    SELECT m.appointment_id,u.id,u.email,COALESCE(json_extract(u.data,'$.name'),'Usuário') name
    FROM agenda_appointments a JOIN agenda_appointment_members m ON m.appointment_id=a.id
    JOIN users u ON u.id=m.user_id WHERE a.user_id=? ORDER BY u.email
  `).all(uid)){
    const {appointment_id,...member}=row;
    if(!members.has(appointment_id))members.set(appointment_id,[]);
    members.get(appointment_id).push(member);
  }
  return db.prepare(`
    WITH accessible AS (
      SELECT id FROM agenda_appointments WHERE user_id=?
      UNION SELECT appointment_id FROM agenda_appointment_members WHERE user_id=?
    )
    SELECT a.id,a.user_id,a.data,COALESCE(json_extract(u.data,'$.name'),'Usuário') owner_name
    FROM accessible JOIN agenda_appointments a ON a.id=accessible.id JOIN users u ON u.id=a.user_id
    WHERE a.user_id=? OR json_extract(u.data,'$.active')=1
    ORDER BY a.appointment_date,a.id
  `).all(uid,uid,uid).map(row=>row.user_id===uid?{
    ...decode(row),isOwner:true,sharedWith:members.get(row.id)||[]
  }:{...decode(row),isOwner:false,sharedBy:row.owner_name});
}
function addAppointmentMember(store,id,ownerId,address) {
  const db=store.db;
  const target=db.prepare('SELECT id FROM users WHERE email=?').get(email(address));
  if (!target || !store.user(target.id)?.active) fail(404,'Nenhum usuário ativo encontrado com esse e-mail.');
  if (target.id===ownerId) fail(400,'Você já tem acesso a este compromisso.');
  if (db.prepare('SELECT 1 FROM agenda_appointment_members WHERE appointment_id=? AND user_id=?').get(id,target.id)) return;
  if (db.prepare('SELECT count(*) n FROM agenda_appointment_members WHERE appointment_id=?').get(id).n>=20)
    fail(409,'Este compromisso atingiu o limite de 20 pessoas compartilhadas.');
  if (db.prepare('SELECT count(*) n FROM agenda_appointment_members WHERE user_id=?').get(target.id).n>=3000)
    fail(409,'Este usuário atingiu o limite de compromissos recebidos.');
  db.prepare('INSERT INTO agenda_appointment_members VALUES (?,?,?)').run(id,target.id,Date.now());
}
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
    if (method === 'GET') return json(res,listAppointments(db,uid));
    if (method === 'POST') {
      const data=await body(req,8192);
      const item=validateAppointment(data), id=randomUUID();
      store.atomic(()=>{
        if (db.prepare('SELECT count(*) n FROM agenda_appointments WHERE user_id=?').get(uid).n>=3000) fail(409,'Limite de compromissos atingido.');
        db.prepare('INSERT INTO agenda_appointments VALUES (?,?,?,?)').run(id,uid,item.date,JSON.stringify(item));
        if (data.shareEmail!==undefined && data.shareEmail!=='') addAppointmentMember(store,id,uid,data.shareEmail);
      });
      return json(res,{...item,id,isOwner:true,sharedWith:memberList(db,id)},201);
    }
  }
  if (parts[3]==='share' && (parts.length===4 || parts.length===5)) {
    const id=parts[2];
    if (!db.prepare('SELECT 1 FROM agenda_appointments WHERE id=? AND user_id=?').get(id,uid)) fail(404,'Compromisso não encontrado.');
    if (method==='POST' && parts.length===4) {
      const data=await body(req,8192);
      store.atomic(()=>{
        if (!db.prepare('SELECT 1 FROM agenda_appointments WHERE id=? AND user_id=?').get(id,uid)) fail(404,'Compromisso não encontrado.');
        addAppointmentMember(store,id,uid,data.email);
      });
      return json(res,{sharedWith:memberList(db,id)});
    }
    if (method==='DELETE' && parts.length===5) {
      db.prepare('DELETE FROM agenda_appointment_members WHERE appointment_id=? AND user_id=?').run(id,parts[4]);
      return json(res,{sharedWith:memberList(db,id)});
    }
  }
  if (parts[3]==='leave' && parts.length===4 && method==='DELETE') {
    const result=db.prepare('DELETE FROM agenda_appointment_members WHERE appointment_id=? AND user_id=?').run(parts[2],uid);
    if (!result.changes) fail(404,'Compromisso compartilhado não encontrado.');
    return json(res,{ok:true});
  }
  if (parts.length === 3) {
    const id = parts[2];
    const row = db.prepare('SELECT id,data FROM agenda_appointments WHERE user_id=? AND id=?').get(uid,id);
    if (!row) fail(404,'Compromisso não encontrado.');
    if (method === 'PATCH') {
      const data = await body(req,8192);
      const item = validateAppointment({...decode(row),...data});
      db.prepare('UPDATE agenda_appointments SET appointment_date=?,data=? WHERE id=? AND user_id=?').run(item.date,JSON.stringify(item),id,uid);
      return json(res,{...item,id,isOwner:true,sharedWith:memberList(db,id)});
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
    WITH due AS (
      SELECT a.id,a.user_id,a.appointment_date FROM agenda_appointments a JOIN users owner ON owner.id=a.user_id
      WHERE a.appointment_date=? AND json_extract(a.data,'$.status')='pending'
        AND json_extract(a.data,'$.reminder')=1 AND json_extract(owner.data,'$.active')=1
    ), targets AS (
      SELECT id,user_id,appointment_date FROM due
      UNION ALL
      SELECT due.id,m.user_id,due.appointment_date FROM due
      JOIN agenda_appointment_members m ON m.appointment_id=due.id AND m.user_id<>due.user_id
    )
    SELECT t.id,p.user_id,p.endpoint FROM targets t
    JOIN agenda_push_devices p ON p.user_id=t.user_id
    JOIN users recipient ON recipient.id=p.user_id
    WHERE json_extract(recipient.data,'$.active')=1
      AND NOT EXISTS(SELECT 1 FROM agenda_push_deliveries d WHERE d.appointment_id=t.id AND d.endpoint=p.endpoint AND d.appointment_date=t.appointment_date)
    ORDER BY t.id,p.user_id,p.endpoint
  `).all(tomorrow);
  let count=0;
  for (const row of rows) {
    // Recheck after earlier asynchronous sends (appointments or device settings may have changed).
    const current = db.prepare(`
      SELECT a.data,p.subscription FROM agenda_appointments a
      JOIN users owner ON owner.id=a.user_id
      JOIN agenda_push_devices p ON p.endpoint=? AND p.user_id=?
      JOIN users recipient ON recipient.id=p.user_id
      WHERE a.id=? AND a.appointment_date=?
        AND json_extract(owner.data,'$.active')=1 AND json_extract(recipient.data,'$.active')=1
        AND (a.user_id=p.user_id OR EXISTS (
          SELECT 1 FROM agenda_appointment_members m WHERE m.appointment_id=a.id AND m.user_id=p.user_id
        ))
        AND NOT EXISTS(SELECT 1 FROM agenda_push_deliveries d WHERE d.appointment_id=a.id AND d.endpoint=p.endpoint AND d.appointment_date=a.appointment_date)
    `).get(row.endpoint,row.user_id,row.id,tomorrow);
    if (!current) continue;
    const item=JSON.parse(current.data);
    if (item.status!=='pending' || !item.reminder) continue;
    const payload = JSON.stringify({title:'Organiza Agenda',body:'Você tem um compromisso amanhã. Abra a agenda para conferir.',url:'/?view=agenda',icon:'/assets/img/agenda/calendar.webp',tag:'agenda-'+row.id+'-'+tomorrow});
    try {
      await send(JSON.parse(current.subscription),payload,{TTL:ttl,urgency:'normal',timeout:10000});
      db.prepare('INSERT OR IGNORE INTO agenda_push_deliveries SELECT id,?,?,? FROM agenda_appointments WHERE id=?').run(row.endpoint,tomorrow,now.getTime(),row.id);
      count++;
    } catch (error) {
      if ([404,410].includes(error.statusCode)) db.prepare('DELETE FROM agenda_push_devices WHERE endpoint=? AND user_id=?').run(row.endpoint,row.user_id);
      else console.error('Falha ao enviar lembrete da agenda:',error.statusCode || 'push indisponível');
    }
  }
  return count;
}
