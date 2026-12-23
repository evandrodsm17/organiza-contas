import { initializeVault, vaultRoute } from './vault.mjs';
import { initializeAgenda, agendaRoute, sendAgendaReminders, removeAgendaDevice } from './agenda.mjs';
import appPackage from '../package.json' with { type: 'json' };
import { initializePurchases, purchasesRoute } from './purchases.mjs';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createPortableBackup, validateBackupPassphrase } from './portable-backup.mjs';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import webpush from 'web-push';
import { readFile, writeFile, unlink, mkdir } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore, hashPassword, verifyPassword } from './store.mjs';
import { fail, text, email, number, date, card, transaction, shiftDateByMonths } from './domain.mjs';
import { attachmentKey, encryptAttachment, decryptAttachment } from './attachment-crypto.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const digest = value => createHash('sha256').update(value).digest('hex');
const sessionAge = 7 * 24 * 3600;
const cookieValue = (req, name) => (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(`${name}=`))?.slice(name.length + 1);
const publicUser = user => ({ uid: user.id, email: user.email, displayName: user.name, mustChangePassword: user.mustChangePassword === true });
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

function managementAppearance(data) {
  const color = data.color === undefined ? '#3157D5' : data.color;
  const symbol = data.symbol === undefined ? 'wallet' : data.symbol;
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) fail(400, 'Cor do gerenciamento inválida.');
  if (!['wallet','home','users','credit-card','chart','calendar'].includes(symbol)) fail(400, 'Ícone do gerenciamento inválido.');
  return { color, symbol };
}
function customCategories(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, 'Categorias inválidas.');
  const result = {};
  for (const type of ['income','expense']) {
    const entries = data[type] ?? [];
    if (!Array.isArray(entries) || entries.length > 30) fail(400, 'Limite de 30 categorias personalizadas por tipo.');
    const names = entries.map(value => text(value, 60));
    const keys = names.map(value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
    if (new Set(keys).size !== keys.length) fail(400, 'Categorias duplicadas.');
    result[type] = names;
  }
  return result;
}

async function body(req, limit = 256 * 1024, raw = false) {
  let size = 0; const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail(413, 'Arquivo ou requisição muito grande.');
    chunks.push(chunk);
  }
  const buffer = Buffer.concat(chunks);
  if (raw) return buffer;
  if (!String(req.headers['content-type']).startsWith('application/json')) fail(415, 'Envie JSON.');
  try {
    const data = JSON.parse(buffer.toString());
    if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, 'JSON inválido.');
    return data;
  } catch { fail(400, 'JSON inválido.'); }
}

export async function createApp({ dataDir = process.env.DATA_DIR || './data', origin = process.env.APP_ORIGIN || 'http://localhost:3000', googleClientId = process.env.GOOGLE_CLIENT_ID, googleClientSecret = process.env.GOOGLE_CLIENT_SECRET, trustProxy = process.env.TRUST_PROXY === '1', attachmentEncryptionKey = process.env.ATTACHMENT_ENCRYPTION_KEY, vaultBeta = process.env.ORGANIZA_VAULT_BETA === '1' } = {}) {
  origin = new URL(origin).origin;
  if (process.env.NODE_ENV === 'production' && !origin.startsWith('https://')) throw new Error('APP_ORIGIN deve usar HTTPS em produção.');
  const secure = origin.startsWith('https://');
  const cookieName = secure ? '__Host-organiza' : 'organiza';
  const store = openStore(dataDir);
  initializePurchases(store.db);
  initializeAgenda(store.db);
  initializeVault(store.db);
  const encryptionKey = attachmentKey(attachmentEncryptionKey);
  const vapidPublicKey = process.env.WEB_PUSH_VAPID_PUBLIC_KEY || '';
  const vapidPrivateKey = process.env.WEB_PUSH_VAPID_PRIVATE_KEY || '';
  const pushReady = Boolean(vapidPublicKey && vapidPrivateKey);
  if (pushReady) webpush.setVapidDetails(`mailto:${process.env.WEB_PUSH_CONTACT || 'admin@localhost'}`, vapidPublicKey, vapidPrivateKey);
  const uploads = resolve(dataDir, 'uploads');
  await mkdir(uploads, { recursive: true });
  const attempts = new Map();
  let backupInProgress = false;
  const oauthStates = new Map();
  const json = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); };
  const cookie = (name, value, age) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
  const session = (req, res, user) => {
    const latest = store.user(user.id);
    if (!latest?.active) fail(401, 'Acesso desativado.');
    store.db.prepare('UPDATE users SET data=? WHERE id=?').run(JSON.stringify({ ...latest, lastLoginAt: new Date().toISOString() }), user.id);
    const old = cookieValue(req, cookieName);
    if (old) store.db.prepare('DELETE FROM sessions WHERE token=?').run(digest(old));
    store.db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());
    const token = randomBytes(32).toString('hex');
    store.db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(digest(token), user.id, Date.now() + sessionAge * 1000);
    res.setHeader('Set-Cookie', cookie(cookieName, token, sessionAge));
  };
  const authenticate = req => {
    const token = cookieValue(req, cookieName);
    const entry = token && store.db.prepare('SELECT user_id FROM sessions WHERE token=? AND expires>?').get(digest(token), Date.now());
    const user = entry && store.user(entry.user_id);
    if (!user?.active) fail(401, 'Sua sessão expirou ou seu acesso foi desativado.');
    return user;
  };
  const master = user => { if (user.role !== 'master') fail(403, 'Acesso exclusivo do master.'); };
  const accountManager = user => { if (user.role !== 'master' && user.canManageUsers !== true) fail(403, 'Sem permissão para gerir contas.'); };
  const manageable = (actor, target) => target && (actor.role === 'master' || (target.role === 'user' && target.canManageUsers !== true && target.createdBy === actor.id && target.id !== actor.id));

  const access = (mid, user, required = 'viewer') => {
    const item = store.management(mid);
    if (!item || !item.memberIds.includes(user.id)) fail(404, 'Gerenciamento não encontrado.');
    const role = item.memberRoles[user.id];
    if (required === 'owner' && item.ownerId !== user.id) fail(403, 'Apenas o proprietário pode fazer isso.');
    if (required === 'editor' && !['owner', 'editor'].includes(role)) fail(403, 'Este acesso permite somente leitura.');
    return item;
  };
  const runPushReminders = async () => {
    if (!pushReady) return;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.NOTIFICATION_TIME_ZONE || 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const difference = (due) => Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
    for (const management of store.managements()) {
      const config = management.pushNotifications;
      if (!config?.enabled) continue;
      const subscriptions = store.db.prepare('SELECT endpoint,subscription FROM push_subscriptions WHERE management_id=?').all(management.id);
      for (const transaction of store.records(management.id, 'transactions')) {
        if (transaction.type !== 'expense' || transaction.status === 'paid' || !transaction.dueDate) continue;
        const days = difference(transaction.dueDate);
        const kind = days === config.daysBefore ? 'due' : days === -config.daysOverdue ? 'overdue' : null;
        if (!kind) continue;
        const payload = JSON.stringify(kind === 'due' ? { title: 'Débito próximo do vencimento', body: `${transaction.description} vence em ${days === 0 ? 'hoje' : `${days} dia(s)`}.`, url: '/?view=calendar' } : { title: 'Débito vencido sem pagamento', body: `${transaction.description} venceu e continua pendente.`, url: '/?view=calendar' });
        await Promise.all(subscriptions.map(async row => {
          if (store.db.prepare('SELECT 1 FROM push_deliveries WHERE endpoint=? AND transaction_id=? AND kind=?').get(row.endpoint, transaction.id, kind)) return;
          try { await webpush.sendNotification(JSON.parse(row.subscription), payload, { TTL: 86400 }); store.db.prepare('INSERT OR IGNORE INTO push_deliveries VALUES (?,?,?,?)').run(row.endpoint, transaction.id, kind, Date.now()); }
          catch (error) { if (error.statusCode === 404 || error.statusCode === 410) store.db.prepare('DELETE FROM push_subscriptions WHERE endpoint=?').run(row.endpoint); else console.error('Falha ao enviar notificação push:', error.message); }
        }));
      }
    }
  };
  const rateLimit = req => {
    const now = Date.now();
    for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
    const ip = trustProxy ? (req.headers['x-forwarded-for'] || '').split(',').at(-1).trim() || req.socket.remoteAddress : req.socket.remoteAddress;
    const entry = attempts.get(ip) || { count: 0, until: now + 15 * 60 * 1000 };
    if (++entry.count > 30 || attempts.size > 10000) fail(429, 'Muitas tentativas. Aguarde 15 minutos.');
    attempts.set(ip, entry);
  };
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'no-store');
    try {
      const url = new URL(req.url, origin);
      const path = url.pathname;
      const parts = path.split('/').filter(Boolean);
      const method = req.method;
      if (path.startsWith('/api/') && !['GET', 'HEAD'].includes(method)) {
        if (req.headers.origin !== origin) fail(403, 'Origem da requisição inválida.');
        if (req.headers['x-organiza-request'] !== '1') fail(403, 'Requisição inválida.');
      }
      if (path === '/api/health' && method === 'GET') { store.db.prepare('SELECT 1').get(); return json(res, { ok: true, version: appPackage.version, revision: process.env.APP_REVISION || 'local' }); }
      if (path === '/api/auth/config' && method === 'GET') return json(res, { google: Boolean(googleClientId && googleClientSecret) });
      if (path === '/api/auth/login' && method === 'POST') {
        rateLimit(req);
        const data = await body(req);
        const entry = store.db.prepare('SELECT * FROM users WHERE email=?').get(email(data.email));
        const valid = await verifyPassword(data.password, entry?.password);
        const user = entry && store.user(entry.id);
        if (!valid || !entry?.password || !user?.active) fail(401, 'E-mail ou senha inválidos.');
        if (store.db.prepare('SELECT password FROM users WHERE id=?').get(user.id)?.password !== entry.password) fail(401, 'E-mail ou senha inválidos.');
        if (entry.password.startsWith('firebase:') && data.password.length >= 8 && data.password.length <= 256) {
          const upgraded = await hashPassword(data.password);
          store.db.prepare('UPDATE users SET password=? WHERE id=? AND password=?').run(upgraded,user.id,entry.password);
        }
        session(req, res, user); return json(res, publicUser(store.user(user.id)));
      }
      if (path === '/api/auth/me' && method === 'GET') {
        try { return json(res, publicUser(authenticate(req))); }
        catch (error) { if (error.status === 401) return json(res, null); throw error; }
      }
      if (path === '/api/auth/logout' && method === 'POST') {
        const token = cookieValue(req, cookieName);
        if (token) {
          const sessionRow = store.db.prepare('SELECT user_id FROM sessions WHERE token=?').get(digest(token));
          const deviceId = req.headers['x-organiza-agenda-device'];
          removeAgendaDevice(store.db,sessionRow?.user_id,deviceId);
          store.db.prepare('DELETE FROM sessions WHERE token=?').run(digest(token));
        }
        res.setHeader('Set-Cookie', cookie(cookieName, '', 0)); return json(res, { ok: true });
      }
      if (path === '/api/auth/google/start' && method === 'GET') {
        if (!googleClientId || !googleClientSecret) fail(503, 'Login Google não configurado. Use e-mail e senha.');
        rateLimit(req);
        for (const [key, state] of oauthStates) if (state.expires < Date.now()) oauthStates.delete(key);
        if (oauthStates.size > 1000) fail(429, 'Tente novamente em alguns minutos.');
        const state = randomBytes(32).toString('hex');
        const verifier = randomBytes(32).toString('base64url');
        oauthStates.set(state, { verifier, expires: Date.now() + 600000 });
        res.setHeader('Set-Cookie', cookie('organiza-oauth', state, 600));
        const params = new URLSearchParams({ client_id: googleClientId, redirect_uri: `${origin}/api/auth/google/callback`, response_type: 'code', scope: 'openid email profile', state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', prompt: 'select_account' });
        res.writeHead(302, { Location: `https://accounts.google.com/o/oauth2/v2/auth?${params}` }); return res.end();
      }
      if (path === '/api/auth/google/callback' && method === 'GET') {
        const state = url.searchParams.get('state');
        const flow = oauthStates.get(state);
        oauthStates.delete(state);
        if (!flow || flow.expires < Date.now() || cookieValue(req, 'organiza-oauth') !== state) fail(400, 'Login expirado. Volte e tente novamente.');
        const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ code: url.searchParams.get('code') || '', client_id: googleClientId, client_secret: googleClientSecret, redirect_uri: `${origin}/api/auth/google/callback`, grant_type: 'authorization_code', code_verifier: flow.verifier }), signal: AbortSignal.timeout(15000) });
        if (!response.ok) fail(401, 'O Google não autorizou o login.');
        const tokens = await response.json();
        const profileResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${tokens.access_token}` }, signal: AbortSignal.timeout(15000) });
        if (!profileResponse.ok) fail(401, 'Não foi possível validar sua conta Google.');
        const profile = await profileResponse.json();
        if (!profile.email_verified || !profile.sub) fail(401, 'E-mail Google não verificado.');
        let entry = store.db.prepare('SELECT * FROM users WHERE google_id=?').get(profile.sub);
        // Google is authoritative for Gmail/Workspace, not arbitrary third-party addresses.
        if (!entry && (profile.email?.endsWith('@gmail.com') || profile.hd)) {
          entry = store.db.prepare('SELECT * FROM users WHERE email=?').get(email(profile.email));
          if (entry?.google_id && entry.google_id !== profile.sub) fail(403, 'Conta Google não vinculada.');
        }
        if (!entry || !store.user(entry.id)?.active) fail(403, 'Conta não autorizada. Peça ao master para liberar seu acesso.');
        store.db.prepare('UPDATE users SET google_id=? WHERE id=?').run(profile.sub, entry.id);
        session(req, res, store.user(entry.id));
        res.writeHead(302, { Location: '/' }); return res.end();
      }
      if (path.startsWith('/api/')) {
        const user = authenticate(req);
        if (path === '/api/auth/change-password' && method === 'POST') {
          rateLimit(req);
          const data = await body(req);
          if (typeof data.password !== 'string' || data.password.length < 8 || data.password.length > 256) fail(400, 'A nova senha deve ter entre 8 e 256 caracteres.');
          const entry = store.db.prepare('SELECT password FROM users WHERE id=?').get(user.id);
          if (!entry?.password || !await verifyPassword(data.currentPassword, entry.password)) fail(400, 'Senha atual incorreta.');
          if (data.password === data.currentPassword) fail(400, 'Escolha uma senha diferente da atual.');
          const password = await hashPassword(data.password);
          const latest = authenticate(req);
          if (store.db.prepare('SELECT password FROM users WHERE id=?').get(user.id)?.password !== entry.password) fail(409, 'A senha foi alterada. Entre novamente.');
          store.atomic(() => {
            store.db.prepare('UPDATE users SET password=?, data=? WHERE id=?').run(password, JSON.stringify({ ...latest, mustChangePassword:false, passwordChangedAt:new Date().toISOString() }), user.id);
            store.db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
            session(req,res,latest);
          });
          return json(res, publicUser(store.user(user.id)));
        }
        if (user.mustChangePassword && path !== '/api/profile') fail(403, 'Altere sua senha temporária antes de continuar.');
        if (path === '/api/profile' && method === 'GET') return json(res, { ...user, vaultBetaEnabled: vaultBeta === true });
        if (parts[1] === 'vault') {
          if (!vaultBeta) fail(404, 'Recurso não encontrado.');
          return await vaultRoute({store,user,parts,method,req,res,body,json});
        }
        if (parts[1] === 'agenda') return await agendaRoute({store,user,parts,method,req,res,body,json,pushReady});
        if (path === '/api/admin/backup' && method === 'POST') {
          master(user);
          rateLimit(req);
          const data = await body(req, 8192);
          validateBackupPassphrase(data.passphrase);
          if (backupInProgress) fail(409, 'Já existe um backup em andamento.');
          backupInProgress = true;
          let backup;
          try {
            const activeMaster = authenticate(req);
            master(activeMaster);
            if (activeMaster.mustChangePassword) fail(403, 'Altere sua senha temporária antes de continuar.');
            backup = await createPortableBackup({db:store.db, uploads, encryptionKey, passphrase:data.passphrase});
            master(authenticate(req));
            if (res.destroyed) return;
            const stamp = new Date().toISOString().replace(/[:.]/g,'-');
            res.writeHead(200, {'Content-Type':'application/octet-stream','Content-Disposition':`attachment; filename="organiza-contas-${stamp}.ocbackup"`,'Content-Length':backup.size,'Cache-Control':'no-store'});
            await pipeline(createReadStream(backup.path),res);
          } finally {
            backupInProgress = false;
            backup?.cleanup();
          }
          return;
        }
        if (path === '/api/push/config' && method === 'GET') return json(res, { enabled: pushReady, publicKey: pushReady ? vapidPublicKey : '' });
        if (path === '/api/users') {
          accountManager(user);
          if (method === 'GET') return json(res, store.users().filter(target => manageable(user,target)));
          if (method === 'POST') {
            const data = await body(req);
            const id = randomUUID(); const address = email(data.email);
            const name = text(data.name, 100);
            if (typeof data.password !== 'string' || data.password.length < 8 || data.password.length > 256) fail(400, 'A senha deve ter entre 8 e 256 caracteres.');
            const password = await hashPassword(data.password);
            const actor = authenticate(req); accountManager(actor);
            if (actor.mustChangePassword) fail(403, 'Altere sua senha temporária.');
            if (actor.role !== 'master' && data.canManageUsers === true) fail(403, 'Somente o master pode delegar gestão de contas.');
            if (store.db.prepare('SELECT id FROM users WHERE email=?').get(address)) fail(409, 'E-mail já cadastrado.');
            const profile = { name, email: address, role: 'user', active: true, mustChangePassword: true, canCreateManagement: actor.role === 'master' ? data.canCreateManagement === true : true, canManageUsers: actor.role === 'master' && data.canManageUsers === true, createdAt: new Date().toISOString(), createdBy: actor.id };
            store.db.prepare('INSERT INTO users(id,email,password,data) VALUES (?,?,?,?)').run(id, address, password, JSON.stringify(profile));
            return json(res, { uid: id }, 201);
          }
        }
        if (parts[1] === 'users' && parts.length === 3 && method === 'PATCH') {
          accountManager(user);
          const data = await body(req);
          const actor = authenticate(req); accountManager(actor);
          if (actor.mustChangePassword) fail(403, 'Altere sua senha temporária.');
          const target = store.user(parts[2]); if (!manageable(actor,target)) fail(404, 'Usuário não encontrado.');
          if (actor.role !== 'master' && Object.keys(data).some(key => key !== 'name')) fail(403, 'Somente o master pode alterar e-mail, situação ou permissões.');
          if (target.role === 'master' && ('active' in data || 'canCreateManagement' in data || 'canManageUsers' in data)) fail(400, 'Não é permitido alterar permissões do master.');
          const next = { ...target };
          for (const key of Object.keys(data)) {
            if (['active','canCreateManagement','canManageUsers'].includes(key) && typeof data[key] === 'boolean') next[key] = data[key];
            else if (key === 'name') next.name = text(data.name,100);
            else if (key === 'email') next.email = email(data.email);
            else fail(400, 'Campo inválido.');
          }
          const changedEmail = next.email !== target.email;
          if (changedEmail && target.role === 'master') fail(400, 'O e-mail do master deve ser alterado por procedimento administrativo local.');
          if (changedEmail && store.db.prepare('SELECT id FROM users WHERE email=? AND id<>?').get(next.email,target.id)) fail(409, 'E-mail já cadastrado.');
          store.atomic(() => {
            if (changedEmail) store.db.prepare('UPDATE users SET email=?, google_id=NULL, data=? WHERE id=?').run(next.email,JSON.stringify(next),target.id);
            else store.db.prepare('UPDATE users SET data=? WHERE id=?').run(JSON.stringify(next),target.id);
            if (changedEmail || data.active === false) store.db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id);
          });
          return json(res,{ok:true});
        }
        if (parts[1] === 'users' && parts.length === 4 && method === 'POST' && ['reset-password','revoke-sessions'].includes(parts[3])) {
          master(user);
          const target = store.user(parts[2]); if (!target) fail(404,'Usuário não encontrado.');
          if (target.role === 'master') fail(400,'Use o procedimento local para o master.');
          if (parts[3] === 'revoke-sessions') {
            store.db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id);
            return json(res,{ok:true});
          }
          const temporaryPassword = randomBytes(18).toString('base64url');
          const password = await hashPassword(temporaryPassword);
          master(authenticate(req));
          const latest = store.user(target.id);
          if (!latest || latest.role === 'master') fail(400,'Usuário indisponível.');
          store.atomic(() => {
            store.db.prepare('UPDATE users SET password=?, data=? WHERE id=?').run(password,JSON.stringify({...latest,mustChangePassword:true,passwordResetAt:new Date().toISOString()}),target.id);
            store.db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id);
          });
          return json(res,{temporaryPassword});
        }
        if (path === '/api/managements') {
          if (method === 'GET') return json(res, store.managements().filter(m => m.memberIds.includes(user.id)).sort((a,b) => a.name.localeCompare(b.name, 'pt-BR')));
          if (method === 'POST') {
            if (user.role !== 'master' && !user.canCreateManagement) fail(403, 'Você não pode criar gerenciamentos.');
            const data = await body(req); const id = randomUUID(); const now = new Date().toISOString();
            store.putManagement(id, { name: text(data.name), description: text(data.description || '', 500, false), currency: 'BRL', appearance: managementAppearance(data.appearance || {}), customCategories: customCategories(data.customCategories || {}), ownerId: user.id, memberIds: [user.id], memberRoles: { [user.id]: 'owner' }, createdAt: now, updatedAt: now });
            return json(res, { id }, 201);
          }
        }
        if (parts[1] === 'managements' && parts[2]) {
          const mid = parts[2];
          const current = access(mid, user, method === 'GET' ? 'viewer' : 'editor');
          const now = new Date().toISOString();
          if (parts.length === 3 && method === 'DELETE') {
            access(mid, user, 'owner');
            const files = store.db.prepare('SELECT file FROM attachments WHERE management_id=?').all(mid);
            store.db.prepare('DELETE FROM managements WHERE id=?').run(mid);
            await Promise.all(files.map(f => unlink(resolve(uploads, f.file)).catch(() => {})));
            return json(res, { ok: true });
          }
          if (parts.length === 3 && method === 'PATCH') {
            const data = await body(req); const next = { ...current, updatedAt: now };
            if ('name' in data) next.name = text(data.name);
            if ('description' in data) next.description = text(data.description, 500, false);
            if ('appearance' in data) next.appearance = managementAppearance(data.appearance || {});
            if ('customCategories' in data) next.customCategories = customCategories(data.customCategories);
            store.putManagement(mid, next); return json(res, { ok: true });
          }
          if (parts[3] === 'purchases') return await purchasesRoute({store,mid,user,method,parts,req,res,body,json,access});
          if (parts[3] === 'goals' && parts.length <= 5) {
            const goals = Array.isArray(current.goals) ? current.goals.slice() : [];
            const goalId = parts[4];
            if (method === 'GET' && !goalId) return json(res, goals);
            if (method === 'POST' && !goalId || method === 'PATCH' && goalId) {
              const data = await body(req);
              // Re-read after awaiting the request body to avoid overwriting concurrent changes.
              const latest = access(mid, user, 'editor');
              const nextGoals = Array.isArray(latest.goals) ? latest.goals.slice() : [];
              const index = nextGoals.findIndex(goal => goal.id === goalId);
              if (goalId && index < 0) fail(404, 'Meta não encontrada.');
              if (!goalId && nextGoals.length >= 50) fail(400, 'Limite de 50 metas por gerenciamento.');
              const previous = goalId ? nextGoals[index] : {};
              const goal = { ...previous, id: goalId || randomUUID(), name: text(data.name ?? previous.name, 80),
                target: number(data.target ?? previous.target, 0.01), saved: number(data.saved ?? previous.saved ?? 0),
                deadline: date(data.deadline ?? previous.deadline ?? ''), updatedAt: now, createdAt: previous.createdAt || now };
              if (goalId) nextGoals[index] = goal; else nextGoals.push(goal);
              store.putManagement(mid, { ...latest, goals: nextGoals, updatedAt: now });
              return json(res, goal, goalId ? 200 : 201);
            }
            if (method === 'DELETE' && goalId) {
              if (!goals.some(goal => goal.id === goalId)) fail(404, 'Meta não encontrada.');
              store.putManagement(mid, { ...current, goals: goals.filter(goal => goal.id !== goalId), updatedAt: now });
              return json(res, { ok: true });
            }
          }
          if (parts[3] === 'share' && parts.length === 4 && method === 'POST') {
            access(mid, user, 'owner'); const data = await body(req);
            if (!['editor','viewer'].includes(data.role)) fail(400, 'Permissão inválida.');
            const target = store.db.prepare('SELECT id FROM users WHERE email=?').get(email(data.email));
            if (!target || !store.user(target.id)?.active) fail(404, 'Nenhum usuário ativo encontrado.');
            if (target.id === current.ownerId) fail(400, 'O proprietário mantém seu acesso.');
            current.memberIds = [...new Set([...current.memberIds, target.id])];
            current.memberRoles[target.id] = data.role; current.updatedAt = now;
            store.putManagement(mid, current); return json(res, { uid: target.id });
          }
          if (parts[3] === 'limit' && parts.length === 4 && method === 'PUT') {
            const data = await body(req);
            if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(data.month)) fail(400, 'Mês inválido.');
            const amount = number(data.amount);
            current.monthlyExpenseLimits ||= {};
            if (amount) current.monthlyExpenseLimits[data.month] = amount; else delete current.monthlyExpenseLimits[data.month];
            store.putManagement(mid, { ...current, updatedAt: now }); return json(res, { ok: true });
          }
          if (parts[3] === 'cash-planning' && parts.length === 4 && method === 'PUT') {
            const data = await body(req);
            if (![30,60,90].includes(Number(data.horizonDays))) fail(400, 'Horizonte inválido.');
            current.cashPlanning = { currentBalance: number(data.currentBalance, -1e12), minimumReserve: number(data.minimumReserve), horizonDays: Number(data.horizonDays), balanceDate: date(data.balanceDate, true) };
            store.putManagement(mid, { ...current, updatedAt: now }); return json(res, { ok: true });
          }
          if (parts[3] === 'push-settings' && parts.length === 4 && method === 'PUT') {
            const data = await body(req);
            if (typeof data.enabled !== 'boolean' || !Number.isInteger(data.daysBefore) || data.daysBefore < 0 || data.daysBefore > 30 || !Number.isInteger(data.daysOverdue) || data.daysOverdue < 1 || data.daysOverdue > 30) fail(400, 'Configuração de notificações inválida.');
            current.pushNotifications = { enabled: data.enabled, daysBefore: data.daysBefore, daysOverdue: data.daysOverdue };
            store.putManagement(mid, { ...current, updatedAt: now }); return json(res, { ok: true });
          }
          if (parts[3] === 'push-subscriptions' && parts.length === 4 && method === 'POST') {
            if (!pushReady) fail(503, 'Notificações push não estão configuradas no servidor.');
            const data = await body(req);
            if (typeof data?.endpoint !== 'string' || data.endpoint.length > 2048 || typeof data.keys?.p256dh !== 'string' || typeof data.keys?.auth !== 'string') fail(400, 'Assinatura de push inválida.');
            store.db.prepare('INSERT INTO push_subscriptions(endpoint,management_id,user_id,subscription,created_at) VALUES (?,?,?,?,?) ON CONFLICT(endpoint,management_id) DO UPDATE SET user_id=excluded.user_id,subscription=excluded.subscription,created_at=excluded.created_at').run(data.endpoint, mid, user.id, JSON.stringify(data), Date.now());
            return json(res, { ok: true });
          }
          if (parts[3] === 'attachments' && parts.length === 4 && method === 'POST') {
            const contentType = req.headers['content-type'];
            if (!['image/jpeg','image/png','image/webp','application/pdf'].includes(contentType)) fail(415, 'Envie JPG, PNG, WEBP ou PDF.');
            const buffer = await body(req, 10 * 1024 * 1024, true);
            const signatures = { 'image/jpeg': buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255, 'image/png': buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])), 'image/webp': buffer.subarray(0,4).toString() === 'RIFF' && buffer.subarray(8,12).toString() === 'WEBP', 'application/pdf': buffer.subarray(0,5).toString() === '%PDF-' };
            if (!signatures[contentType]) fail(400, 'O conteúdo não corresponde ao tipo de arquivo.');
            const name = text(decodeURIComponent(req.headers['x-file-name'] || 'comprovante'), 255);
            const id = randomUUID(); await writeFile(resolve(uploads, id), encryptAttachment(buffer, encryptionKey), { flag: 'wx', mode: 0o600 });
            try { store.db.prepare('INSERT INTO attachments VALUES (?,?,?,?,?)').run(id, mid, name, contentType, id); }
            catch (error) { await unlink(resolve(uploads, id)); throw error; }
            return json(res, { name, type: contentType, path: id, url: `/api/attachments/${id}` }, 201);
          }
          const kind = parts[3];
          if (['cards','transactions'].includes(kind)) {
            if (parts.length === 4 && method === 'GET') return json(res, store.records(mid, kind).sort((a,b) => String(kind === 'cards' ? a.name : a.dueDate).localeCompare(String(kind === 'cards' ? b.name : b.dueDate))));
            if (kind === 'transactions' && parts[4] === 'recurring' && method === 'POST') {
              const request = await body(req);
              const data = transaction(request.data, store, mid);
              const total = number(request.months, 2, 60);
              if (!Number.isInteger(total) || !['fixed','installment'].includes(request.recurrenceType)) fail(400, 'Recorrência inválida.');
              const groupId = randomUUID();
              store.atomic(() => {
                for (let i = 0; i < total; i++) store.putRecord(mid, kind, randomUUID(), { ...data, description: request.recurrenceType === 'installment' ? `${data.description} (${i + 1}/${total})` : data.description, dueDate: shiftDateByMonths(data.dueDate, i), plannedDate: shiftDateByMonths(data.plannedDate, i), status: i ? 'pending' : data.status, paidDate: i ? '' : data.paidDate, attachment: i ? null : data.attachment, recurrenceGroupId: groupId, recurrenceIndex: i + 1, recurrenceTotal: total, recurrenceType: request.recurrenceType, recurrenceBaseDescription: data.description, createdAt: now, updatedAt: now, createdBy: user.id, updatedBy: user.id });
              });
              return json(res, { count: total, groupId });
            }
            const id = parts[4];
            const existing = id && store.record(mid, kind, id);
            if (id && !existing) fail(404, 'Registro não encontrado.');
            if (kind === 'transactions' && parts[5] === 'series' && parts.length === 6 && ['PATCH','DELETE'].includes(method)) {
              const request = await body(req);
              if (!existing.recurrenceGroupId || !['all','future'].includes(request.scope)) fail(400, 'Série inválida.');
              const targets = store.records(mid, kind).filter(t => t.recurrenceGroupId === existing.recurrenceGroupId && (request.scope === 'all' || t.recurrenceIndex >= existing.recurrenceIndex));
              const data = method === 'PATCH' ? transaction(request.data, store, mid) : null;
              store.atomic(() => {
                for (const target of targets) {
                  if (method === 'DELETE') { store.db.prepare('DELETE FROM records WHERE id=?').run(target.id); continue; }
                  const offset = target.recurrenceIndex - existing.recurrenceIndex;
                  const payload = { ...target, ...data, recurrenceBaseDescription: data.description, description: target.recurrenceType === 'installment' ? `${data.description} (${target.recurrenceIndex}/${target.recurrenceTotal})` : data.description, updatedAt: now, updatedBy: user.id };
                  payload.dueDate = target.id === id || data.dueDate !== existing.dueDate ? shiftDateByMonths(data.dueDate, offset) : target.dueDate;
                  payload.plannedDate = target.id === id || data.plannedDate !== (existing.plannedDate || existing.dueDate || '') ? shiftDateByMonths(data.plannedDate, offset) : target.plannedDate || '';
                  if (target.id !== id) for (const key of ['status','paidDate','attachment']) payload[key] = target[key];
                  store.putRecord(mid, kind, target.id, payload);
                }
              });
              return json(res, { count: targets.length, attachmentPaths: method === 'DELETE' ? targets.map(t => t.attachment?.path).filter(Boolean) : [] });
            }
            if (parts.length === 5 && kind === 'transactions' && method === 'DELETE') {
              store.db.prepare('DELETE FROM records WHERE id=?').run(id); return json(res, { ok: true });
            }
            if ((parts.length === 4 && method === 'POST') || (parts.length === 5 && method === 'PATCH')) {
              const input = await body(req);
              const data = kind === 'cards' ? card({ ...existing, ...input }) : transaction({ ...existing, ...input }, store, mid);
              const recordId = id || randomUUID();
              store.putRecord(mid, kind, recordId, { ...existing, ...data, createdAt: existing?.createdAt || now, createdBy: existing?.createdBy || user.id, updatedAt: now, updatedBy: user.id });
              return json(res, { id: recordId }, id ? 200 : 201);
            }
          }
        }
        if (parts[1] === 'attachments' && parts.length === 3) {
          const entry = store.db.prepare('SELECT * FROM attachments WHERE id=?').get(parts[2]);
          if (!entry) fail(404, 'Comprovante não encontrado.');
          access(entry.management_id, user, method === 'DELETE' ? 'editor' : 'viewer');
          if (method === 'GET') {
            const buffer = decryptAttachment(await readFile(resolve(uploads, entry.file)), encryptionKey);
            res.writeHead(200, { 'Content-Type': entry.type, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(entry.name)}`, 'Content-Security-Policy': "sandbox; default-src 'none'" }); return res.end(buffer);
          }
          if (method === 'DELETE') {
            const referenced = store.records(entry.management_id, 'transactions').some(t => t.attachment?.path === entry.id);
            if (referenced) fail(409, 'Este comprovante ainda está em uso.');
            await unlink(resolve(uploads, entry.file)).catch(error => { if (error.code !== 'ENOENT') throw error; });
            store.db.prepare('DELETE FROM attachments WHERE id=?').run(entry.id); return json(res, { ok: true });
          }
        }
        fail(404, 'Recurso não encontrado.');
      }
      if (!['GET','HEAD'].includes(method)) fail(405, 'Método não permitido.');
      const relative = path === '/' ? 'index.html' : decodeURIComponent(path).slice(1);
      if (!['index.html','favicon.ico','site.webmanifest','push-sw.js'].includes(relative) && !/^assets\/(css|js|icons)\/[a-z0-9._-]+$/i.test(relative) && !/^assets\/images\/finance\/(wallet|calendar|cards|planning|expenses|budget|spaces|recurrences|goals|comparison|security|checklist)\.png$/.test(relative) && !/^assets\/img\/compras\/(importar|listas|produtos|comparador|insights|historico|carrinho)\.webp$/.test(relative) && relative !== 'assets/img/agenda/calendar.webp' && relative !== 'assets/js/vendor/jsQR.js' && relative !== 'assets/logo.png') fail(404, 'Arquivo não encontrado.');
      if (relative.includes('firebase-')) fail(404, 'Arquivo não encontrado.');
      const file = resolve(root, relative);
      if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) fail(404, 'Arquivo não encontrado.');
      const content = await readFile(file);
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
      res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' }); res.end(method === 'HEAD' ? undefined : content);
    } catch (error) {
      const status = error.status || (error.code === 'ENOENT' ? 404 : 500);
      if (status === 500) console.error('Request failed:', error.message);
      if (!res.headersSent) json(res, { error: status === 500 ? 'Não foi possível concluir a operação.' : error.message }, status);
      else res.end();
    }
  });
  server.requestTimeout = 30000;
  server.headersTimeout = 15000;
  let pushTask, agendaTask;
  const tickPush = () => {
    if (!pushTask) pushTask = runPushReminders().catch(error => console.error('Falha na rotina de push:', error.message)).finally(()=>{pushTask=null;});
  };
  const tickAgenda = () => {
    if (pushReady && !agendaTask) agendaTask = sendAgendaReminders(store.db,webpush.sendNotification.bind(webpush),new Date()).catch(error=>console.error('Falha na rotina de agenda:',error.message)).finally(()=>{agendaTask=null;});
  };
  const pushTimer = setInterval(tickPush, 15 * 60 * 1000);
  const agendaTimer = setInterval(tickAgenda, 60 * 1000);
  pushTimer.unref(); agendaTimer.unref(); tickPush(); tickAgenda();
  return { server, store, close: () => new Promise((resolveClose, reject) => { clearInterval(pushTimer); clearInterval(agendaTimer); server.close(async error => { await Promise.allSettled([pushTask,agendaTask]); store.db.close(); error ? reject(error) : resolveClose(); }); server.closeIdleConnections(); }) };
}

