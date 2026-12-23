import { cartLabelRoute } from './cart-label.mjs';
import { insightsRoute } from './consumption-insights.mjs';
import { initCatalog, catalogRoute } from './product-catalog.mjs';
import { initShoppingLists, shoppingListsRoute } from './shopping-lists.mjs';
import { validKey, lookupBahia } from './nfce-ba.mjs';
import { randomUUID } from 'node:crypto';
import { fail, text, date, transaction } from './domain.mjs';

export function initializePurchases(db) {
  initShoppingLists(db);
  initCatalog(db);
  db.exec(`CREATE TABLE IF NOT EXISTS purchases (
    id TEXT PRIMARY KEY, management_id TEXT NOT NULL REFERENCES managements(id) ON DELETE CASCADE,
    access_key TEXT, data TEXT NOT NULL CHECK(json_valid(data)),
    UNIQUE(management_id, access_key)
  ); CREATE INDEX IF NOT EXISTS purchases_management ON purchases(management_id);`);
}
function decimal(value, min, max) {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') fail(400,'Valor inválido.');
  const n=Number(value);
  if (!Number.isFinite(n) || n<min || n>max) fail(400,'Valor inválido.');
  return n;
}
export function validatePurchase(input) {
  const key=text(input.key || '',44,false);
  if (key && !validKey(key)) fail(400,'Informe uma chave NFC-e de 44 dígitos (modelo 65).');
  const cnpj=text(input.cnpj || '',14,false);
  if(cnpj && !/^\d{14}$/.test(cnpj)) fail(400,'CNPJ inválido.');
  if(key && cnpj && key.slice(6,20)!==cnpj) fail(400,'CNPJ não corresponde à chave.');
  if(!Array.isArray(input.items)||!input.items.length||input.items.length>300) fail(400,'Informe de 1 a 300 produtos.');
  const items=input.items.map(i=>{
    if(!i || typeof i!=='object') fail(400,'Produto inválido.');
    const quantity=decimal(i.quantity,0.000001,100000);
    const unitPrice=decimal(i.unitPrice,0,1000000);
    const gross=Math.round(quantity*unitPrice*100);
    const discount=Math.round(decimal(i.discount ?? 0,0,100000000)*100);
    if(discount>gross) fail(400,'Desconto superior ao valor do produto.');
    return {name:text(i.name,180),code:text(i.code||'',60,false),gtin:text(i.gtin||'',14,false),unit:text(i.unit||'UN',12).toUpperCase(),quantity,unitPrice,discount:discount/100,total:(gross-discount)/100};
  });
  const total=Math.round(decimal(input.total,0.01,100000000)*100)/100;
  const itemsTotal=items.reduce((s,i)=>s+Math.round(i.total*100),0)/100;
  return {key,cnpj,store:text(input.store,160),date:date(input.date,true),total,itemsTotal,items,source:['xml','qr'].includes(input.source)?input.source:'manual'};
}
export async function purchasesRoute({store,mid,user,method,parts,req,res,body,json,access}) {
  const db=store.db;
  if(parts.length===5&&['cart-label','cart-product'].includes(parts[4]))return cartLabelRoute({store,mid,user,method,parts,req,res,body,json,access});
  if(parts.length===5 && parts[4]==='insights' && method==='GET'){access(mid,user,'viewer');return insightsRoute({store,mid,req,res,json});}
  if(parts[4]==='products') return catalogRoute({store,mid,user,method,parts,req,res,body,json,access});
  if(parts[4]==='lists') return shoppingListsRoute({store,mid,user,method,parts,req,res,body,json,access});
  if(parts.length===5 && parts[4]==='lookup' && method==='POST') {
    const input=await body(req);
    access(mid,user,'editor');
    return json(res,await lookupBahia(input.qr,fetch,{allowHttp:input.allowHttp===true}));
  }
  if(parts.length===4 && method==='GET') {
    return json(res,db.prepare('SELECT id,data FROM purchases WHERE management_id=? ORDER BY json_extract(data,\'$.date\') DESC, id DESC LIMIT 500').all(mid).map(r=>({...JSON.parse(r.data),id:r.id})));
  }
  if(parts.length===4 && method==='POST') {
    const input=await body(req);
    access(mid,user,'editor');
    const purchase=validatePurchase(input);
    const id=randomUUID(), now=new Date().toISOString();
    store.atomic(()=>{
      if(purchase.key && db.prepare('SELECT 1 FROM purchases WHERE management_id=? AND access_key=?').get(mid,purchase.key)) fail(409,'Esta nota já foi importada neste gerenciamento.');
      let transactionId='';
      if(input.createExpense===true){
        const data=transaction({type:'expense',status:'paid',description:'Compra - '+purchase.store.slice(0,145),category:'Supermercado',amount:purchase.total,dueDate:purchase.date,paidDate:purchase.date},store,mid);
        transactionId=randomUUID();
        store.putRecord(mid,'transactions',transactionId,{...data,createdAt:now,updatedAt:now,createdBy:user.id,updatedBy:user.id});
      }
      db.prepare('INSERT INTO purchases VALUES (?,?,?,?)').run(id,mid,purchase.key||null,JSON.stringify({...purchase,transactionId,createdAt:now,createdBy:user.id}));
    });
    return json(res,{id},201);
  }
  if(parts.length===5 && method==='DELETE'){
    const result=db.prepare('DELETE FROM purchases WHERE management_id=? AND id=?').run(mid,parts[4]);
    if(!result.changes) fail(404,'Compra não encontrada.');
    return json(res,{ok:true});
  }
  fail(405,'Operação não disponível.');
}
