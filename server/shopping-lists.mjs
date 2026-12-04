import { basketRoute } from './basket-comparison.mjs';
import { randomUUID } from 'node:crypto';
import { fail, text } from './domain.mjs';

export function initShoppingLists(db) {
 db.exec(`CREATE TABLE IF NOT EXISTS shopping_lists (
 id TEXT PRIMARY KEY, management_id TEXT NOT NULL REFERENCES managements(id) ON DELETE CASCADE,
 name TEXT NOT NULL, budget_cents INTEGER, created_at TEXT NOT NULL
 );
 CREATE INDEX IF NOT EXISTS shopping_lists_management ON shopping_lists(management_id);
 CREATE TABLE IF NOT EXISTS shopping_list_items (
 id TEXT PRIMARY KEY, list_id TEXT NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
 name TEXT NOT NULL, quantity REAL NOT NULL, unit TEXT NOT NULL, price_cents INTEGER,
 checked INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
 );
 CREATE INDEX IF NOT EXISTS shopping_items_list ON shopping_list_items(list_id);`);
}
function amount(value,max=1000000){
 if(value===null||value===undefined||value==='')return null;
 if(!['string','number'].includes(typeof value)||String(value).trim()===''||!Number.isFinite(Number(value))||Number(value)<0||Number(value)>max)fail(400,'Valor inválido.');
 return Math.round(Number(value)*100);
}
export function validateListItem(input){
 if(!input||typeof input!=='object')fail(400,'Produto inválido.');
 const quantity=Number(input.quantity);
 if(!['number','string'].includes(typeof input.quantity)||!Number.isFinite(quantity)||quantity<=0||quantity>100000)fail(400,'Quantidade inválida.');
 return {name:text(input.name,180),quantity,unit:text(input.unit||'UN',12).toUpperCase(),price_cents:amount(input.price),checked:input.checked===true?1:0};
}
const key=(name,unit)=>name.trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ')+'|'+unit.toUpperCase();
export function suggestionsFrom(purchases){
 const map=new Map();
 for(const p of purchases){
  const seen=new Set();
  for(const i of p.items||[]){
   const k=key(i.name,i.unit);let row=map.get(k);
   if(!row){row={name:i.name,unit:i.unit,price:i.unitPrice,date:p.date,store:p.store,count:0};map.set(k,row);}
   if(p.date>row.date){Object.assign(row,{name:i.name,unit:i.unit,price:i.unitPrice,date:p.date,store:p.store});}
   if(!seen.has(k)){row.count++;seen.add(k);}
  }
 }
 return [...map.values()].sort((a,b)=>b.count-a.count||b.date.localeCompare(a.date)).slice(0,200);
}
export async function shoppingListsRoute({store,mid,user,method,parts,req,res,body,json,access}){
 const db=store.db, listId=parts[5], itemId=parts[7], now=new Date().toISOString();
 if(parts.length===5&&method==='GET'){
  const lists=db.prepare('SELECT * FROM shopping_lists WHERE management_id=? ORDER BY created_at DESC').all(mid);
  const items=db.prepare('SELECT i.* FROM shopping_list_items i JOIN shopping_lists l ON l.id=i.list_id WHERE l.management_id=? ORDER BY i.created_at,i.id').all(mid);
  const grouped=new Map();for(const i of items){if(!grouped.has(i.list_id))grouped.set(i.list_id,[]);grouped.get(i.list_id).push({...i,price:i.price_cents===null?null:i.price_cents/100,checked:Boolean(i.checked)});}
  const purchases=db.prepare("SELECT data FROM purchases WHERE management_id=? ORDER BY json_extract(data,'$.date') DESC LIMIT 500").all(mid).map(r=>JSON.parse(r.data));
  return json(res,{lists:lists.map(l=>({...l,budget:l.budget_cents===null?null:l.budget_cents/100,items:grouped.get(l.id)||[]})),suggestions:suggestionsFrom(purchases)});
 }
 if(parts.length===5&&method==='POST'){
  const data=await body(req);access(mid,user,'editor');
  const name=text(data.name,100),budget=amount(data.budget),id=randomUUID();
  if(db.prepare('SELECT count(*) AS n FROM shopping_lists WHERE management_id=?').get(mid).n>=100)fail(400,'Limite de 100 listas atingido.');
  db.prepare('INSERT INTO shopping_lists VALUES (?,?,?,?,?)').run(id,mid,name,budget,now);
  return json(res,{id},201);
 }
 if(!listId)fail(405,'Operação indisponível.');
 if(parts.length===7&&parts[6]==='compare'&&method==='GET'){access(mid,user,'viewer');return basketRoute({store,mid,listId,req,res,json});}
 const getList=()=>{const l=db.prepare('SELECT * FROM shopping_lists WHERE id=? AND management_id=?').get(listId,mid);if(!l)fail(404,'Lista não encontrada.');return l;};
 if(parts.length===6&&method==='DELETE'){getList();db.prepare('DELETE FROM shopping_lists WHERE id=? AND management_id=?').run(listId,mid);return json(res,{ok:true});}
 if(parts.length===6&&method==='PATCH'){
  const d=await body(req);access(mid,user,'editor');const l=getList();
  db.prepare('UPDATE shopping_lists SET name=?,budget_cents=? WHERE id=? AND management_id=?').run('name'in d?text(d.name,100):l.name,'budget'in d?amount(d.budget):l.budget_cents,listId,mid);return json(res,{ok:true});
 }
 if(parts[6]!=='items')fail(405,'Operação indisponível.');
 if(parts.length===7&&method==='POST'){
  const d=await body(req);access(mid,user,'editor');getList();const i=validateListItem(d),id=randomUUID();
  if(db.prepare('SELECT count(*) AS n FROM shopping_list_items WHERE list_id=?').get(listId).n>=300)fail(400,'Limite de 300 produtos por lista.');
  db.prepare('INSERT INTO shopping_list_items VALUES (?,?,?,?,?,?,?,?)').run(id,listId,i.name,i.quantity,i.unit,i.price_cents,i.checked,now);return json(res,{id},201);
 }
 if(parts.length===8&&method==='PATCH'){
  const d=await body(req);access(mid,user,'editor');getList();
  const old=db.prepare('SELECT * FROM shopping_list_items WHERE id=? AND list_id=?').get(itemId,listId);if(!old)fail(404,'Produto não encontrado.');
  const i=validateListItem({name:old.name,quantity:old.quantity,unit:old.unit,price:old.price_cents===null?null:old.price_cents/100,checked:Boolean(old.checked),...d});
  db.prepare('UPDATE shopping_list_items SET name=?,quantity=?,unit=?,price_cents=?,checked=? WHERE id=? AND list_id=?').run(i.name,i.quantity,i.unit,i.price_cents,i.checked,itemId,listId);return json(res,{ok:true});
 }
 if(parts.length===8&&method==='DELETE'){getList();if(!db.prepare('DELETE FROM shopping_list_items WHERE id=? AND list_id=?').run(itemId,listId).changes)fail(404,'Produto não encontrado.');return json(res,{ok:true});}
 fail(405,'Operação indisponível.');
}
