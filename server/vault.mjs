import { fail } from './domain.mjs';

const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
function bytes(value, min, max = min) {
  if (typeof value !== 'string' || value.length > Math.ceil(max * 4 / 3) || !/^[A-Za-z0-9_-]+$/.test(value)) return false;
  const buffer = Buffer.from(value, 'base64url');
  return buffer.length >= min && buffer.length <= max && buffer.toString('base64url') === value;
}
const packet = (value, min, max = min) => exact(value, ['iv', 'ciphertext']) && bytes(value.iv, 12) && bytes(value.ciphertext, min, max);
export function validateVault(value) {
  if (!exact(value, ['format','vaultId','revision','kdf','master','recovery','data']) ||
      value.format !== 1 || typeof value.vaultId !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value.vaultId) ||
      !Number.isSafeInteger(value.revision) || value.revision < 1 || value.revision >= Number.MAX_SAFE_INTEGER ||
      !exact(value.kdf, ['algorithm','iterations','salt']) || value.kdf.algorithm !== 'PBKDF2-SHA256' ||
      value.kdf.iterations !== 600000 || !bytes(value.kdf.salt, 16) ||
      !packet(value.master,48) || !packet(value.recovery,48) || !packet(value.data,18,256*1024) ||
      new Set([value.master.iv,value.recovery.iv,value.data.iv]).size !== 3)
    fail(400, 'Formato do cofre criptografado inválido.');
  return value;
}
export function initializeVault(db) {
  db.exec('CREATE TABLE IF NOT EXISTS password_vaults (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, revision INTEGER NOT NULL, envelope TEXT NOT NULL)');
}
export async function vaultRoute({store,user,parts,method,req,res,body,json}) {
  if (parts.length !== 2) fail(404, 'Recurso não encontrado.');
  const db=store.db, read=()=>db.prepare('SELECT revision,envelope FROM password_vaults WHERE user_id=?').get(user.id);
  if (method === 'GET') {
    const row=read();
    return json(res, row ? JSON.parse(row.envelope) : null);
  }
  if (!['POST','PUT'].includes(method)) fail(405,'Método não permitido.');
  const value=validateVault(await body(req, 360*1024));
  const row=read();
  if (method === 'POST') {
    if (row) fail(409,'Já existe um cofre. Bloqueie e abra novamente.');
    if (value.revision !== 1) fail(400,'Revisão inicial inválida.');
    db.prepare('INSERT INTO password_vaults VALUES (?,?,?)').run(user.id,value.revision,JSON.stringify(value));
    return json(res,{revision:value.revision},201);
  }
  if (!row || value.revision !== row.revision+1) fail(409,'O cofre mudou em outra sessão. Bloqueie e abra novamente.');
  const old=JSON.parse(row.envelope);
  if (old.vaultId !== value.vaultId || JSON.stringify(old.recovery) !== JSON.stringify(value.recovery)) fail(400,'Identidade do cofre inválida.');
  // Every new data revision must use a fresh IV; the master wrap may remain unchanged.
  if (value.data.iv===old.data.iv || (value.master.iv===old.master.iv && value.master.ciphertext!==old.master.ciphertext)) fail(400,'Nonce repetido.');
  const result=db.prepare('UPDATE password_vaults SET revision=?,envelope=? WHERE user_id=? AND revision=?').run(value.revision,JSON.stringify(value),user.id,row.revision);
  if(result.changes!==1) fail(409,'O cofre mudou em outra sessão.');
  return json(res,{revision:value.revision});
}
