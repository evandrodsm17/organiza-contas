import { createHash } from 'node:crypto';
import { normalizeGtin, guessCategory } from './product-catalog.mjs';
import { fail } from './domain.mjs';
const norm=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().replace(/\s+/g,' ');
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bahia'}).format(new Date());
const dayNumber=d=>Date.parse(d+'T00:00:00Z')/86400000;
const addDays=(d,n)=>new Date((dayNumber(d)+n)*86400000).toISOString().slice(0,10);
const shiftMonth=(m,n)=>{const [y,mo]=m.split('-').map(Number);return new Date(Date.UTC(y,mo-1+n,1)).toISOString().slice(0,7);};
const round=n=>Math.round(n*100)/100;
const median=a=>{const v=[...a].sort((x,y)=>x-y);return v.length%2?v[(v.length-1)/2]:(v[v.length/2-1]+v[v.length/2])/2;};
const productKey=i=>{const gtin=normalizeGtin(i.gtin);return createHash('sha256').update(JSON.stringify([gtin?'gtin':'name',gtin||norm(i.name),String(i.unit||'UN').toUpperCase()])).digest('hex');};
const storeKey=p=>p.cnpj?'cnpj:'+p.cnpj:'name:'+norm(p.store);
export function buildInsights(purchases,overrides={},options={}){
 const asOf=options.asOf||today(),month=options.month||asOf.slice(0,7);
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||month>asOf.slice(0,7)||month<'2000-01')fail(400,'Mês inválido.');
 const previous=shiftMonth(month,-1),months=Array.from({length:6},(_,i)=>shiftMonth(month,i-5));
 const monthly=new Map(months.map(m=>[m,{month:m,cents:0,receipts:0}]));
 const cat=new Map(),groups=new Map(),selectedReceipts=new Set();let discountCents=0,itemsCents=0,selectedCents=0,previousCents=0;
 for(const p of purchases){
  if(p.date>asOf||p.date.slice(0,7)>month)continue;
  const m=p.date.slice(0,7),selected=m===month,prev=m===previous;
  const total=Math.round(Number(p.total)*100);
  if(monthly.has(m)){monthly.get(m).cents+=total;monthly.get(m).receipts++;}
  if(selected){selectedCents+=total;selectedReceipts.add(p.id);}
  if(prev)previousCents+=total;
  for(const i of p.items||[]){
   const quantity=Number(i.quantity),price=Number(i.unitPrice);
   if(!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(price)||price<0)continue;
   const discount=Math.max(0,Math.round((Number(i.discount)||0)*100)),net=Math.max(0,Math.round(quantity*price*100)-discount);
   const id=productKey(i);
   if(!groups.has(id))groups.set(id,{id,name:i.name,unit:String(i.unit||'UN').toUpperCase(),date:p.date,months:new Map(),dates:new Map(),stores:new Map(),receipts:new Set(),selectedQuantity:0,selectedCents:0});
   const g=groups.get(id);if(p.date>g.date){g.date=p.date;g.name=i.name;}
   const mo=g.months.get(m)||{quantity:0,cents:0};mo.quantity+=quantity;mo.cents+=net;g.months.set(m,mo);
   const d=g.dates.get(p.date)||{quantity:0,cents:0};d.quantity+=quantity;d.cents+=net;g.dates.set(p.date,d);
   const sk=storeKey(p),st=g.stores.get(sk);
   if(!st||p.date>st.date)g.stores.set(sk,{date:p.date,name:p.store,quantity,cents:net});
   else if(p.date===st.date){st.quantity+=quantity;st.cents+=net;}
   if(selected){g.selectedQuantity+=quantity;g.selectedCents+=net;g.receipts.add(p.id);itemsCents+=net;discountCents+=Math.min(discount,Math.round(quantity*price*100));}
  }
 }
 const periodEnd=month===asOf.slice(0,7)?asOf:addDays(shiftMonth(month,1)+'-01',-1);
 let baseline=0,reprice=0,matched=0,previousItemSpend=0,potentialCents=0,potentialCount=0;
 const top=[],alerts=[],replenishment=[];
 for(const g of groups.values()){
  const a=g.months.get(previous),b=g.months.get(month);
  if(a)previousItemSpend+=a.cents;
  if(a&&b&&a.cents>0){baseline+=a.cents;reprice+=a.quantity*(b.cents/b.quantity);matched++;}
  if(g.receipts.size){
   const category=overrides[g.id]||guessCategory(g.name);
   cat.set(category,(cat.get(category)||0)+g.selectedCents);
   top.push({id:g.id,name:g.name,unit:g.unit,quantity:g.selectedQuantity,spent:g.selectedCents/100,count:g.receipts.size,category});
  }
  const dates=[...g.dates.keys()].sort(),latest=dates.at(-1),prior=dates.at(-2);
  if(prior&&latest>=addDays(periodEnd,-59)){
   const l=g.dates.get(latest),p=g.dates.get(prior),latestPrice=l.cents/l.quantity/100,previousPrice=p.cents/p.quantity/100;
   if(previousPrice>0){const change=(latestPrice/previousPrice-1)*100;if(Math.abs(change)>=5)alerts.push({id:g.id,name:g.name,unit:g.unit,date:latest,previousDate:prior,latest:latestPrice,previous:previousPrice,change:round(change)});}
  }
  if(dates.length>=3){
   const intervals=dates.slice(1).map((d,i)=>dayNumber(d)-dayNumber(dates[i])).slice(-6),interval=median(intervals);
   if(interval>=2&&interval<=90&&intervals.every(n=>n>=interval*.5&&n<=interval*2)&&latest>=addDays(periodEnd,-180)){
    const predicted=addDays(latest,Math.round(interval)),daysUntil=dayNumber(predicted)-dayNumber(periodEnd);
    if(daysUntil>=-30&&daysUntil<=14)replenishment.push({id:g.id,name:g.name,unit:g.unit,lastDate:latest,predicted,daysUntil,interval:Math.round(interval),observations:intervals.length+1});
   }
  }
  if(b&&g.stores.size>1){
   const recent=[...g.stores.values()].filter(s=>s.date>=addDays(periodEnd,-59));
   if(recent.length>1){const best=Math.min(...recent.map(s=>s.cents/s.quantity));const difference=Math.max(0,Math.round(b.cents-b.quantity*best));if(difference>0){potentialCents+=difference;potentialCount++;}}
  }
 }
 return {month,previous,asOf,partial:month===asOf.slice(0,7),total:selectedCents/100,previousTotal:previousCents/100,receipts:selectedReceipts.size,itemsTotal:itemsCents/100,unallocated:(selectedCents-itemsCents)/100,discounts:discountCents/100,monthly:[...monthly.values()].map(({cents,...m})=>({...m,total:cents/100})),categories:[...cat].map(([category,cents])=>({category,total:cents/100})).sort((a,b)=>b.total-a.total),top:top.sort((a,b)=>b.count-a.count||b.spent-a.spent).slice(0,12),inflation:{change:matched&&baseline>0?round((reprice/baseline-1)*100):null,matched,coverage:previousItemSpend>0?round(baseline/previousItemSpend*100):null,baseline:baseline/100},alerts:alerts.sort((a,b)=>Math.abs(b.change)-Math.abs(a.change)).slice(0,12),replenishment:replenishment.sort((a,b)=>a.daysUntil-b.daysUntil).slice(0,12),potential:{total:potentialCents/100,count:potentialCount}};
}
export function insightsRoute({store,mid,req,res,json}){
 const db=store.db,asOf=today(),month=new URL(req.url,'http://localhost').searchParams.get('month')||asOf.slice(0,7);
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||month>asOf.slice(0,7)||month<'2000-01')fail(400,'Mês inválido.');
 const records=db.prepare("SELECT id,data FROM purchases WHERE management_id=? AND json_extract(data,'$.date')<=? ORDER BY json_extract(data,'$.date') DESC,id DESC LIMIT 501").all(mid,month===asOf.slice(0,7)?asOf:addDays(shiftMonth(month,1)+'-01',-1));
 const overrides=Object.fromEntries(db.prepare('SELECT product_id,category FROM purchase_product_categories WHERE management_id=?').all(mid).map(r=>[r.product_id,r.category]));
 const result=buildInsights(records.slice(0,500).map(r=>({...JSON.parse(r.data),id:r.id})),overrides,{month,asOf});
 return json(res,{...result,analyzed:Math.min(records.length,500),limited:records.length>500});
}
