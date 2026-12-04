import { createHash } from 'node:crypto';
import { fail } from './domain.mjs';

export const categories=['Alimentos','Bebidas','Higiene pessoal','Limpeza','Hortifruti','Carnes e pescados','Laticínios e ovos','Pet','Outros'];
const norm=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().replace(/\s+/g,' ');
export function normalizeGtin(raw){
 const s=String(raw??'').trim();
 if(!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(s)||/^0+$/.test(s))return '';
 let total=0;for(let i=s.length-2,w=3;i>=0;i--,w=w===3?1:3)total+=Number(s[i])*w;
 return (10-total%10)%10===Number(s.at(-1))?s.padStart(14,'0'):'';
}
export function guessCategory(name){
 const s=norm(name);
 const rules=[
 ['Pet',/\b(racao|areia sanitaria|petisco pet)\b/],
 ['Higiene pessoal',/\b(sabonete|shampoo|xampu|condicionador|desodorante|creme dental|papel higienico|absorvente|fralda)\b/],
 ['Limpeza',/\b(detergente|desinfetante|sabao|amaciante|agua sanitaria|esponja|multiuso|limpador|alvejante)\b/],
 ['Bebidas',/\b(refrigerante|suco|cerveja|vinho|agua mineral|energetico|cha pronto)\b/],
 ['Laticínios e ovos',/\b(leite|queijo|iogurte|manteiga|requeijao|ovos?|creme de leite)\b/],
 ['Carnes e pescados',/\b(frango|carne|bife|peixe|linguica|file|patinho|alcatra|sardinha|tilapia)\b/],
 ['Hortifruti',/\b(banana|maca|tomate|cebola|batata|cenoura|alface|laranja|mamao|abacaxi|manga|limao|uva)\b/],
 ['Alimentos',/\b(arroz|feijao|cafe|acucar|farinha|macarrao|biscoito|oleo|sal|pao|aveia|milho|molho|chocolate|massa)\b/]
 ];
 return rules.find(([,re])=>re.test(s))?.[0]||'Outros';
}
export function initCatalog(db){
 db.exec("CREATE TABLE IF NOT EXISTS purchase_product_categories (management_id TEXT NOT NULL REFERENCES managements(id) ON DELETE CASCADE, product_id TEXT NOT NULL, category TEXT NOT NULL, PRIMARY KEY(management_id,product_id))");
}
export function buildCatalog(purchases, overrides={}){
 const groups=new Map();
 for(const p of purchases){
  for(const item of p.items||[]){
   const unit=String(item.unit||'UN').toUpperCase(),gtin=normalizeGtin(item.gtin);
   const id=createHash('sha256').update(JSON.stringify([gtin?'gtin':'name',gtin||norm(item.name),unit])).digest('hex');
   if(!groups.has(id))groups.set(id,{id,gtin,unit,name:item.name,aliases:new Set(),observations:[],purchases:new Set()});
   const g=groups.get(id),quantity=Number(item.quantity),unitPrice=Number(item.unitPrice);
   if(!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(unitPrice)||unitPrice<0)continue;
   const discount=Number(item.discount)||0,net=Math.max(0,Math.round(quantity*unitPrice*100)-Math.round(discount*100))/100;
   g.aliases.add(item.name);g.purchases.add(p.id);
   g.observations.push({date:p.date,createdAt:p.createdAt||'',store:p.store,cnpj:p.cnpj||'',quantity,unitPrice,net,paidUnit:net/quantity,name:item.name});
  }
 }
 const catalog=[];
 for(const g of groups.values()){
  const obs=g.observations;if(!obs.length)continue;
  obs.sort((a,b)=>b.date.localeCompare(a.date)||b.createdAt.localeCompare(a.createdAt));
  const latest=obs[0],quantity=obs.reduce((s,o)=>s+o.quantity,0),spent=obs.reduce((s,o)=>s+o.net,0);
  const stores=new Map(),months=new Map();
  let low=Infinity,high=-Infinity;
  for(const o of obs){
   low=Math.min(low,o.paidUnit);high=Math.max(high,o.paidUnit);
   const sk=o.cnpj?'cnpj:'+o.cnpj:'name:'+norm(o.store);
   if(!stores.has(sk))stores.set(sk,{store:o.store,cnpj:o.cnpj,date:o.date,latest:o.paidUnit,lowest:o.paidUnit,count:0});
   const st=stores.get(sk);st.lowest=Math.min(st.lowest,o.paidUnit);st.count++;
   const month=o.date.slice(0,7);if(!months.has(month))months.set(month,{month,quantity:0,spent:0});const m=months.get(month);m.quantity+=o.quantity;m.spent+=o.net;
  }
  catalog.push({id:g.id,gtin:g.gtin,unit:g.unit,name:latest.name,aliases:[...g.aliases],category:overrides[g.id]||guessCategory(latest.name),categoryCustom:Boolean(overrides[g.id]),count:g.purchases.size,observations:obs.length,quantity,spent,latest:latest.paidUnit,latestDate:latest.date,latestStore:latest.store,lowest:low,highest:high,average:spent/quantity,stores:[...stores.values()].sort((a,b)=>a.latest-b.latest),months:[...months.values()].sort((a,b)=>a.month.localeCompare(b.month)).map(m=>({month:m.month,price:m.spent/m.quantity})),history:obs.slice(0,100).map(({date,store,cnpj,quantity,paidUnit})=>({date,store,cnpj,quantity,price:paidUnit}))});
 }
 return catalog.sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name,'pt-BR'));
}
export async function catalogRoute({store,mid,user,method,parts,req,res,body,json,access}){
 const db=store.db;
 const overrides=Object.fromEntries(db.prepare('SELECT product_id,category FROM purchase_product_categories WHERE management_id=?').all(mid).map(r=>[r.product_id,r.category]));
 const purchases=db.prepare("SELECT id,data FROM purchases WHERE management_id=? ORDER BY json_extract(data,'$.date') DESC,id DESC LIMIT 501").all(mid);
 const catalog=buildCatalog(purchases.slice(0,500).map(r=>({...JSON.parse(r.data),id:r.id})),overrides);
 if(parts.length===5&&method==='GET'){
  const params=new URL(req.url,'http://localhost').searchParams,q=norm(params.get('q')||'').slice(0,180),cat=params.get('category')||'',page=Math.max(1,Math.min(10000,Number.parseInt(params.get('page')||'1',10)||1));
  const matching=catalog.filter(p=>(!cat||p.category===cat)&&(!q||p.aliases.some(a=>norm(a).includes(q))||p.gtin&&p.gtin.includes(q)));
  return json(res,{total:matching.length,all:catalog.length,receipts:Math.min(purchases.length,500),limited:purchases.length>500,categories,page,products:matching.slice((page-1)*30,page*30).map(({history,months,stores,aliases,...p})=>({...p,storeCount:stores.length}))});
 }
 if(parts.length===6){
  const id=parts[5],product=catalog.find(p=>p.id===id);if(!product)fail(404,'Produto não encontrado.');
  if(method==='GET')return json(res,product);
  if(method==='PATCH'){
   const data=await body(req);access(mid,user,'editor');
   if(data.category===null)db.prepare('DELETE FROM purchase_product_categories WHERE management_id=? AND product_id=?').run(mid,id);
   else {if(!categories.includes(data.category))fail(400,'Categoria inválida.');db.prepare('INSERT INTO purchase_product_categories VALUES (?,?,?) ON CONFLICT(management_id,product_id) DO UPDATE SET category=excluded.category').run(mid,id,data.category);}
   return json(res,{ok:true});
  }
 }
 fail(405,'Operação indisponível.');
}
