import { buildCatalog, normalizeGtin } from './product-catalog.mjs';
import { fail } from './domain.mjs';

export const comparisonWindows=[30,60,90,180];
const norm=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/\s+/g,' ');
const itemKey=(name,unit)=>JSON.stringify([norm(name),norm(unit)]);
const storeKey=s=>s.cnpj?'cnpj:'+s.cnpj:'name:'+norm(s.store);
const cents=(price,qty)=>Math.round(price*qty*100);
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bahia'}).format(new Date());

export function compareBasket(items,purchases,{days=60,asOf=today(),remaining=false}={}){
 if(!comparisonWindows.includes(days))fail(400,'Período de comparação inválido.');
 const cutoff=new Date(Date.parse(asOf+'T00:00:00Z')-(days-1)*86400000).toISOString().slice(0,10);
 const catalog=buildCatalog(purchases.filter(p=>p.date<=asOf));
 const aliases=new Map(),barcodes=new Map();
 const register=(map,key,p)=>{if(!map.has(key))map.set(key,new Map());map.get(key).set(p.id,p);};
 for(const p of catalog){
  for(const name of p.aliases)register(aliases,itemKey(name,p.unit),p);
  if(p.gtin)register(barcodes,itemKey(p.gtin,p.unit),p);
 }
 const rows=items.filter(i=>!remaining||!i.checked).map(i=>{
  const barcode=normalizeGtin(i.name);
  const matches=(barcode?barcodes:aliases).get(itemKey(barcode||i.name,i.unit));
  const product=matches?.size===1?[...matches.values()][0]:null;
  return {id:i.id,name:i.name,unit:i.unit,quantity:i.quantity,product,reason:matches?.size>1?'ambiguous':product?null:'not_found'};
 });
 const stores=new Map();
 for(const r of rows){
  if(!r.product)continue;
  for(const st of r.product.stores){
   const k=storeKey(st);
   if(!stores.has(k))stores.set(k,{key:k,store:st.store,cnpj:st.cnpj,prices:new Map(),date:st.date});
   const s=stores.get(k);if(st.date>s.date){s.date=st.date;s.store=st.store;}
   s.prices.set(r.id,st);
  }
 }
 const totalItems=rows.length;
 const results=[...stores.values()].map(s=>{
  let totalCents=0,covered=0,stale=0,oldest=null,newest=null;
  const details=rows.map(r=>{
   const st=s.prices.get(r.id);
   const reason=r.reason||(!st?'no_store_price':st.date<cutoff?'stale':null);
   if(reason){if(reason==='stale')stale++;return {id:r.id,name:r.name,unit:r.unit,quantity:r.quantity,reason,date:st?.date||null};}
   const subtotal=cents(st.latest,r.quantity);totalCents+=subtotal;covered++;
   if(!oldest||st.date<oldest)oldest=st.date;if(!newest||st.date>newest)newest=st.date;
   return {id:r.id,name:r.name,unit:r.unit,quantity:r.quantity,unitPrice:st.latest,subtotal:subtotal/100,date:st.date,reason:null};
  });
  return {key:s.key,store:s.store,cnpj:s.cnpj,covered,stale,complete:totalItems>0&&covered===totalItems,total:covered?totalCents/100:null,oldest,newest,details};
 }).filter(s=>s.covered>0||s.stale>0);
 results.sort((a,b)=>Number(b.complete)-Number(a.complete)||b.covered-a.covered||(a.complete&&b.complete?a.total-b.total:0)||a.store.localeCompare(b.store,'pt-BR')||a.key.localeCompare(b.key));
 const complete=results.filter(s=>s.complete);
 const cheapest=complete[0]||null,highest=complete.at(-1)||null;
 // The split estimate uses only eligible prices, never imputes missing values, and excludes travel costs.
 const bestRows=rows.map(r=>{
  let best=null;
  for(const st of r.product?.stores||[]){
   if(st.date<cutoff)continue;
   const subtotal=cents(st.latest,r.quantity);
   if(!best||subtotal<best.subtotalCents||(subtotal===best.subtotalCents&&st.date>best.date))best={store:st.store,key:storeKey(st),date:st.date,unitPrice:st.latest,subtotalCents:subtotal};
  }
  return best?{id:r.id,name:r.name,unit:r.unit,quantity:r.quantity,...best,subtotal:best.subtotalCents/100}:null;
 });
 const splitComplete=totalItems>0&&bestRows.every(Boolean);
 const split=splitComplete?{total:bestRows.reduce((s,r)=>s+r.subtotalCents,0)/100,stores:new Set(bestRows.map(r=>r.key)).size,items:bestRows.map(({subtotalCents,...r})=>r)}:null;
 return {asOf,cutoff,days,remaining,totalItems,matched:rows.filter(r=>r.product).length,unmatched:rows.filter(r=>!r.product).map(({product,...r})=>r),stores:results.slice(0,30),storeCount:results.length,completeCount:complete.length,cheapest:cheapest?{key:cheapest.key,store:cheapest.store,total:cheapest.total}:null,savings:complete.length>=2?Math.round((highest.total-cheapest.total)*100)/100:null,split};
}

export function basketRoute({store,mid,listId,req,res,json}){
 const db=store.db;
 const list=db.prepare('SELECT id,name,budget_cents FROM shopping_lists WHERE id=? AND management_id=?').get(listId,mid);
 if(!list)fail(404,'Lista não encontrada.');
 const params=new URL(req.url,'http://localhost').searchParams;
 const days=Number(params.get('days')||60),remaining=params.get('remaining')==='1';
 if(!comparisonWindows.includes(days))fail(400,'Período de comparação inválido.');
 const items=db.prepare('SELECT id,name,quantity,unit,checked FROM shopping_list_items WHERE list_id=? ORDER BY created_at,id').all(list.id);
 const records=db.prepare("SELECT id,data FROM purchases WHERE management_id=? ORDER BY json_extract(data,'$.date') DESC,id DESC LIMIT 501").all(mid);
 const result=compareBasket(items,records.slice(0,500).map(r=>({...JSON.parse(r.data),id:r.id})),{days,remaining});
 return json(res,{...result,list:{id:list.id,name:list.name,budget:list.budget_cents===null?null:list.budget_cents/100},receipts:Math.min(records.length,500),limited:records.length>500});
}
