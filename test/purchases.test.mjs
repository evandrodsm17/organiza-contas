import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePurchase } from '../server/purchases.mjs';
const sample=()=>({store:'Mercado',date:'2026-12-04',total:10,items:[{name:'Arroz',quantity:2,unitPrice:5}]});
test('purchase total and quantities',()=>{const result=validatePurchase(sample());assert.equal(result.itemsTotal,10);assert.equal(result.items[0].total,10);});
test('reject empty items, malformed key and excessive discounts',()=>{assert.throws(()=>validatePurchase({...sample(),items:[]}));assert.throws(()=>validatePurchase({...sample(),key:'123'}));assert.throws(()=>validatePurchase({...sample(),items:[{name:'Arroz',quantity:1,unitPrice:5,discount:6}]}));});

import { validKey, qrPayload, parsePublicReceipt, lookupBahia } from '../server/nfce-ba.mjs';
const base='2926121234567800019965001000000001100000000';
let sum=0,w=2;for(let i=base.length-1;i>=0;i--){sum+=Number(base[i])*w;w=w===9?2:w+1;}
const digit=11-sum%11,key=base+String(digit>=10?0:digit);
const qr='https://nfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx?p='+key+'|2|1|1|'+'a'.repeat(40);
const html='<table><tr><td><span class="txtTit">Arroz &amp; feijão</span><span class="Rqtd">Qtd.: 2,000</span><span class="RUN">UN: UN</span><span class="RvlUnit">Vl. Unit.: 5,50</span></td></tr></table>';
test('accept valid NFC-e key and reject untrusted or test QR',()=>{assert.equal(key.length,44);assert.ok(validKey(key));assert.equal(validatePurchase({...sample(),key}).key,key);assert.ok(qrPayload(qr));assert.equal(qrPayload(qr.replace('nfe.sefaz.ba.gov.br','example.com')),null);assert.equal(qrPayload(qr.replace('|2|1|','|2|2|')),null);assert.equal(validKey(key.slice(0,-1)+((Number(key.at(-1))+1)%10)),false);});
test('parse compact DANFE and reject unrecognized pages',()=>{const p=parsePublicReceipt(html,key);assert.deepEqual(p.items,[{name:'Arroz & feijão',code:'',quantity:2,unit:'UN',unitPrice:5.5,discount:0}]);assert.equal(parsePublicReceipt('<html>captcha</html>',key),null);});
test('lookup uses fixed HTTPS destination and refuses redirects',async()=>{let calls=0;const result=await lookupBahia(qr,async(url,options)=>{calls++;assert.equal(new URL(url).hostname,'nfe.sefaz.ba.gov.br');assert.equal(options.redirect,'manual');return new Response(html,{headers:{'content-type':'text/html'}});});assert.equal(result.items.length,1);await assert.rejects(lookupBahia('https://example.com',async()=>{calls++;}),{status:400});assert.equal(calls,1);});

import { purchasesView, bindPurchases } from '../assets/js/purchases.js';
test('purchase frontend exports loadable module',()=>{assert.match(purchasesView(),/purchases-module/);assert.equal(typeof bindPurchases,'function');});

import { DatabaseSync } from 'node:sqlite';
import { initShoppingLists, validateListItem, suggestionsFrom, shoppingListsRoute } from '../server/shopping-lists.mjs';
import { listEstimate } from '../assets/js/shopping-lists.js';
test('shopping suggestions use most recent price and count distinct purchases',()=>{
 const data=[{date:'2026-10-01',store:'A',items:[{name:'Arroz',unit:'UN',unitPrice:5},{name:'Arroz',unit:'UN',unitPrice:5}]},{date:'2026-12-01',store:'B',items:[{name:'Arroz',unit:'UN',unitPrice:6}]}];
 assert.deepEqual(suggestionsFrom(data),[{name:'Arroz',unit:'UN',price:6,date:'2026-12-01',store:'B',count:2}]);
 assert.equal(validateListItem({name:'Arroz',quantity:2,price:''}).price_cents,null);
 assert.throws(()=>validateListItem({name:'Arroz',quantity:0,price:3}));
 assert.deepEqual(listEstimate([{quantity:2,price:3,checked:true},{quantity:1,price:null,checked:false}]),{total:6,checkedTotal:6,missing:1,checked:1});
});
test('shared shopping lists persist item-level updates and isolate managements',async()=>{
 const db=new DatabaseSync(':memory:');try{
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE managements(id TEXT PRIMARY KEY); INSERT INTO managements VALUES ('a'),('b'); CREATE TABLE purchases(management_id TEXT,data TEXT);");
 initShoppingLists(db);
 const route=(mid,method,tail=[],data={})=>shoppingListsRoute({store:{db},mid,user:{id:'u'},method,parts:['api','managements',mid,'purchases','lists',...tail],body:async()=>data,json:(_,v)=>v,access:()=>{}});
 const {id}=await route('a','POST',[],{name:'Semana',budget:80});
 const {id:item}=await route('a','POST',[id,'items'],{name:'Feijão',quantity:2,price:7.5});
 await route('a','PATCH',[id,'items',item],{checked:true});
 const result=await route('a','GET');
 assert.equal(result.lists[0].budget,80);assert.equal(result.lists[0].items[0].checked,true);assert.equal(result.lists[0].items[0].price,7.5);
 assert.equal((await route('b','GET')).lists.length,0);
 await assert.rejects(route('b','PATCH',[id,'items',item],{checked:false}),{status:404});
 await route('a','DELETE',[id]);assert.equal(db.prepare('SELECT count(*) AS n FROM shopping_list_items').get().n,0);
 }finally{db.close();}
});

import { normalizeGtin, guessCategory, initCatalog, buildCatalog, catalogRoute } from '../server/product-catalog.mjs';
import { catalogView, bindCatalog } from '../assets/js/product-catalog.js';
test('catalog uses valid GTIN and unit, computes net prices and keeps unverified names separate',()=>{
 const gtin='7891234567895';
 assert.equal(normalizeGtin(gtin),'07891234567895');assert.equal(normalizeGtin('SEM GTIN'),'');assert.equal(normalizeGtin('7891234567890'),'');
 assert.equal(guessCategory('Sabão em pó'),'Limpeza');assert.equal(guessCategory('Arroz 1 kg'),'Alimentos');
 const receipts=[{id:'p1',store:'A',cnpj:'11111111111111',date:'2026-11-01',items:[{name:'Arroz 1kg',gtin,unit:'UN',quantity:2,unitPrice:6,discount:2}]},{id:'p2',store:'B',cnpj:'22222222222222',date:'2026-12-01',items:[{name:'ARROZ T1 1 KG',gtin,unit:'UN',quantity:1,unitPrice:7,discount:0},{name:'Arroz 1kg',unit:'UN',quantity:1,unitPrice:8},{name:'Arroz 1kg',gtin,unit:'KG',quantity:1,unitPrice:9}]}];
 const catalog=buildCatalog(receipts);assert.equal(catalog.length,3);
 const p=catalog.find(p=>p.gtin&&p.unit==='UN');assert.equal(p.count,2);assert.equal(p.lowest,5);assert.equal(p.latest,7);assert.equal(p.average,17/3);assert.equal(p.stores.length,2);assert.equal(p.months.length,2);
 assert.equal(buildCatalog(receipts,{[p.id]:'Outros'}).find(x=>x.id===p.id).category,'Outros');
 assert.match(catalogView(),/ocp-catalog/);assert.equal(typeof bindCatalog,'function');
});
test('catalog category customization is scoped and searchable',async()=>{
 const db=new DatabaseSync(':memory:');try{
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE managements(id TEXT PRIMARY KEY); INSERT INTO managements VALUES ('a'),('b'); CREATE TABLE purchases(id TEXT,management_id TEXT,data TEXT);");
 initCatalog(db);
 const p={store:'Mercado',date:'2026-12-01',items:[{name:'Café 500g',unit:'UN',quantity:1,unitPrice:15}]};
 db.prepare('INSERT INTO purchases VALUES (?,?,?)').run('p1','a',JSON.stringify(p));
 db.prepare('INSERT INTO purchases VALUES (?,?,?)').run('p2','b',JSON.stringify(p));
 const route=(mid,method,tail=[],data={},query='')=>catalogRoute({store:{db},mid,user:{id:'u'},method,parts:['api','managements',mid,'purchases','products',...tail],req:{url:'/api/products'+query},body:async()=>data,json:(_,v)=>v,access:()=>{}});
 const first=await route('a','GET',[],{},'?q=cafe');assert.equal(first.total,1);const id=first.products[0].id;
 await route('a','PATCH',[id],{category:'Outros'});assert.equal((await route('a','GET',[id])).category,'Outros');assert.equal((await route('b','GET',[id])).category,'Alimentos');
 await route('a','PATCH',[id],{category:null});assert.equal((await route('a','GET',[id])).category,'Alimentos');
 await assert.rejects(route('a','PATCH',[id],{category:'inventada'}),{status:400});
 }finally{db.close();}
});

import { compareBasket, basketRoute } from '../server/basket-comparison.mjs';
import { basketView, bindBasket } from '../assets/js/basket-comparison.js';
const basketItems=[{id:'a',name:'Arroz 1kg',unit:'UN',quantity:2},{id:'b',name:'Feijão 1kg',unit:'UN',quantity:1,checked:true}];
const basketReceipt=(id,store,date,items,cnpj='')=>({id,store,date,cnpj,items:items.map(([name,unitPrice,discount=0,unit='UN',gtin=''])=>({name,unitPrice,quantity:1,discount,unit,gtin}))});
test('basket comparison never ranks incomplete baskets as cheaper',()=>{
 const receipts=[basketReceipt('p1','A','2026-12-01',[['Arroz 1kg',5],['Feijão 1kg',10]]),basketReceipt('p2','B','2026-12-01',[['Arroz 1kg',6],['Feijão 1kg',7]]),basketReceipt('p3','C','2026-12-01',[['Arroz 1kg',2]]),basketReceipt('p4','D','2026-09-01',[['Arroz 1kg',1],['Feijão 1kg',1]])];
 const r=compareBasket(basketItems,receipts,{asOf:'2026-12-04',days:60});
 assert.equal(r.completeCount,2);assert.deepEqual(r.cheapest,{key:'name:b',store:'B',total:19});
 assert.equal(r.savings,1);assert.equal(r.stores.find(x=>x.store==='C').total,4);assert.equal(r.stores.find(x=>x.store==='C').complete,false);
 assert.equal(r.stores.find(x=>x.store==='D').stale,2);assert.equal(r.split.total,11);
 const pending=compareBasket(basketItems,receipts,{asOf:'2026-12-04',days:60,remaining:true});assert.equal(pending.totalItems,1);assert.equal(pending.cheapest.store,'C');
 assert.match(basketView(),/data-basket/);assert.equal(typeof bindBasket,'function');
});
test('basket uses latest net price, rejects wrong unit, future and ambiguous matches',()=>{
 const receipts=[basketReceipt('a','X','2026-11-01',[['Arroz 1kg',1]]),basketReceipt('b','X','2026-12-01',[['Arroz 1kg',8,1]]),basketReceipt('c','X','2026-12-20',[['Arroz 1kg',.5]]),basketReceipt('d','Y','2026-12-01',[['Feijão 1kg',2,0,'KG']])];
 const r=compareBasket(basketItems,receipts,{asOf:'2026-12-04',days:60});assert.equal(r.cheapest,null);assert.equal(r.split,null);assert.equal(r.stores[0].total,14);assert.equal(r.unmatched[0].name,'Feijão 1kg');
 const ambiguous=compareBasket([basketItems[0]],[...receipts,basketReceipt('e','Z','2026-12-01',[['Arroz 1kg',4,0,'UN','7891234567895']])],{asOf:'2026-12-04'});assert.equal(ambiguous.unmatched[0].reason,'ambiguous');
 assert.throws(()=>compareBasket(basketItems,receipts,{days:99}),{status:400});
});
test('basket endpoint cannot read another management list or receipts',()=>{
 const db=new DatabaseSync(':memory:');try{
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE managements(id TEXT PRIMARY KEY); INSERT INTO managements VALUES ('a'),('b'); CREATE TABLE purchases(id TEXT,management_id TEXT,data TEXT);");initShoppingLists(db);
 db.prepare('INSERT INTO shopping_lists VALUES (?,?,?,?,?)').run('l','a','Semana',5000,'2026-12-01');
 db.prepare('INSERT INTO shopping_list_items VALUES (?,?,?,?,?,?,?,?)').run('i','l','Arroz 1kg',1,'UN',null,0,'2026-12-01');
 const current=new Date().toISOString().slice(0,10);
 db.prepare('INSERT INTO purchases VALUES (?,?,?)').run('p','b',JSON.stringify(basketReceipt('p','Outro mercado',current,[['Arroz 1kg',1]])));
 const route=mid=>basketRoute({store:{db},mid,listId:'l',req:{url:'/compare?days=60'},json:(_,v)=>v});
 assert.equal(route('a').receipts,0);assert.equal(route('a').cheapest,null);assert.throws(()=>route('b'),{status:404});
 }finally{db.close();}
});

import { buildInsights, insightsRoute } from '../server/consumption-insights.mjs';
import { insightsView, bindInsights } from '../assets/js/consumption-insights.js';
const insightReceipt=(id,store,date,items,total)=>({id,store,date,total,items:items.map(([name,quantity,unitPrice,discount=0,unit='UN'])=>({name,quantity,unitPrice,discount,unit}))});
test('insights separate spending changes from matched basket price variation and discounts',()=>{
 const purchases=[insightReceipt('1','A','2026-11-10',[['Arroz',2,5],['Café',1,20]],30),insightReceipt('2','B','2026-12-02',[['Arroz',3,6,3],['Leite',1,7]],23),insightReceipt('3','A','2026-12-03',[['Arroz',1,9]],9),insightReceipt('4','A','2026-12-31',[['Arroz',1,100]],100)];
 const r=buildInsights(purchases,{}, {month:'2026-12',asOf:'2026-12-04'});
 assert.equal(r.total,32);assert.equal(r.previousTotal,30);assert.equal(r.discounts,3);assert.equal(r.itemsTotal,31);assert.equal(r.unallocated,1);
 assert.equal(r.inflation.matched,1);assert.equal(r.inflation.coverage,33.33);assert.equal(r.inflation.change,20);
 assert.equal(r.potential.total,4);assert.equal(r.potential.count,1);assert.equal(r.alerts[0].change,80);assert.equal(r.monthly.length,6);assert.equal(r.partial,true);
});
test('replenishment requires regular dates and never relies on future purchases',()=>{
 const receipts=['2026-11-04','2026-11-14','2026-11-24','2026-12-14'].map((d,i)=>insightReceipt(String(i),'A',d,[['Leite',1,5]],5));
 const r=buildInsights(receipts,{}, {asOf:'2026-12-04'});assert.equal(r.replenishment[0].predicted,'2026-12-04');assert.equal(r.replenishment[0].observations,3);assert.equal(r.total,0);assert.equal(r.inflation.change,null);
 assert.throws(()=>buildInsights(receipts,{}, {month:'2027-01',asOf:'2026-12-04'}),{status:400});
 assert.match(insightsView(),/ocp-insights/);assert.equal(typeof bindInsights,'function');
});
test('insights query is isolated by management',()=>{
 const db=new DatabaseSync(':memory:');try{
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE managements(id TEXT PRIMARY KEY); INSERT INTO managements VALUES ('a'),('b'); CREATE TABLE purchases(id TEXT,management_id TEXT,data TEXT);");initCatalog(db);
 const current=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bahia'}).format(new Date());
 db.prepare('INSERT INTO purchases VALUES (?,?,?)').run('p','b',JSON.stringify(insightReceipt('p','Outro',current,[['Arroz',1,20]],20)));
 const route=mid=>insightsRoute({store:{db},mid,req:{url:'/insights'},json:(_,v)=>v});
 assert.equal(route('a').total,0);assert.equal(route('b').total,20);
 }finally{db.close();}
});

import { readFileSync } from 'node:fs';
import { purchaseHome, purchaseNavigation, purchaseSections, bindPurchaseNavigation } from '../assets/js/purchase-navigation.js';
test('purchase home exposes each feature and hides write-only shortcuts for viewers',()=>{
 const home=purchaseHome(true),nav=purchaseNavigation(true);
 assert.equal(purchaseSections(true).length,8);
 assert.equal(purchaseSections(false).length,6);
 for(const name of ['importar','carrinho','listas','produtos','comparador','insights','historico']){
  assert.ok(home.includes('/assets/img/compras/'+name+'.webp'));
  assert.ok(nav.includes('data-oc-go="'+name+'"'));
  const image=readFileSync(new URL('../assets/img/compras/'+name+'.webp',import.meta.url));
  assert.equal(image.subarray(0,4).toString(),'RIFF');
  assert.equal(image.subarray(8,12).toString(),'WEBP');
  assert.ok(image.length<10000);
 }
 assert.ok(!purchaseHome(false).includes('data-oc-go="importar"'));
 assert.ok(!purchaseHome(false).includes('data-oc-go="carrinho"'));
 assert.ok(!purchaseNavigation(false).includes('data-oc-go="importar"'));
 assert.equal(typeof bindPurchaseNavigation,'function');
});

import { inspectBahiaQr } from '../assets/js/nfce-qr.js';
test('incomplete Bahia QR is detected locally and never queried',async()=>{
 const legacy='http://nfe.sefaz.ba.gov.br/servicos/nfce/modulos/geral/NFCEC_consulta_chave_acesso.aspx?p=';
 const incomplete=legacy+key+'|2';
 assert.equal(inspectBahiaQr(incomplete).key,key);
 assert.match(inspectBahiaQr(incomplete).error,/incompleto/);
 assert.equal(qrPayload(incomplete),null);
 assert.equal(qrPayload(legacy+key+'|2|1|1|'+'a'.repeat(40)).key,key);
 assert.equal(qrPayload(legacy+key+'|3|1').key,key);
 assert.equal(qrPayload(legacy+key+'|2|1'),null);
 assert.equal(qrPayload(key),null);
 await assert.rejects(lookupBahia(incomplete,async()=>{assert.fail('incomplete QR must not trigger fetch');}),{status:400});
});

import { scannerView, cameraOptions, pickReceipt } from '../assets/js/receipt-scanner.js';
test('scanner detects supported camera controls and safely handles unsupported browsers',()=>{
 assert.deepEqual(cameraOptions({}),{torch:false,focus:null,zoom:null});
 assert.deepEqual(cameraOptions({torch:[false,true],focusMode:['single-shot','continuous'],zoom:{min:1,max:5,step:.1}}),{torch:true,focus:'continuous',zoom:{min:1,max:5,step:.1}});
 assert.equal(cameraOptions({torch:false,focusMode:['manual'],zoom:{min:1,max:1}}).zoom,null);
 assert.match(scannerView(),/data-torch/);assert.match(scannerView(),/data-focus/);assert.match(scannerView(),/data-zoom/);
});
test('scanner ignores unrelated codes and prefers a complete valid fiscal QR',()=>{
 const full='https://nfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx?p='+key+'|3|1';
 const truncated='https://nfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx?p='+key+'|2';
 assert.equal(pickReceipt([{rawValue:'https://example.com'}]),null);
 assert.equal(pickReceipt([{rawValue:truncated},{rawValue:full}]).raw,full);
 assert.equal(pickReceipt([truncated]).info.key,key);
 assert.match(pickReceipt([truncated]).info.error,/incompleto/);
});
test('local QR decoder loads without an external service',async()=>{
 const old=globalThis.self;globalThis.self=globalThis;
 try{await import('../assets/js/vendor/jsQR.js');assert.equal(typeof globalThis.jsQR,'function');assert.equal(globalThis.jsQR(new Uint8ClampedArray(80*80*4).fill(255),80,80),null);}
 finally{delete globalThis.jsQR;if(old===undefined)delete globalThis.self;else globalThis.self=old;}
});

import { decodedReceipt, canvasCodes } from '../assets/js/receipt-scanner.js';
test('decoded QR is reported separately from fiscal validation',()=>{
 assert.equal(decodedReceipt([]),null);
 const unknown=decodedReceipt([{rawValue:'https://example.com'}]);
 assert.equal(unknown.raw,'https://example.com');assert.equal(unknown.info.key,'');assert.ok(unknown.info.error);
 const invalid=decodedReceipt(['https://nfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx?p='+key+'|2']);
 assert.equal(invalid.info.key,key);assert.match(invalid.info.error,/incompleto/);
 assert.match(scannerView(),/data-capture/);assert.match(scannerView(),/data-switch/);
});
test('jsQR decodes a rendered synthetic NFC-e QR image with exact original content',async()=>{
 const old=globalThis.self;globalThis.self=globalThis;
 try{
  await import('../assets/js/vendor/jsQR.js?fixture');const decoder=globalThis.jsQR;
  const matrix=["000000000000000000000000000000000000000000000","000000000000000000000000000000000000000000000","000000000000000000000000000000000000000000000","000000000000000000000000000000000000000000000","000011111110111000011011001000000011111110000","000010000010100011100001011010101010000010000","000010111010010001111011001111101010111010000","000010111010100100110100001011110010111010000","000010111010010000001101000000011010111010000","000010000010011001111001101001101010000010000","000011111110101010101010101010101011111110000","000000000000111100001100100011111000000000000","000010110111000111110000010001000010010110000","000011001001001110110100010001100101010100000","000010110011001010001010110101110011011000000","000011100001101110001011001111001011011000000","000001011110111110010100001101010110111110000","000010110101010001010111001011111111110110000","000000111110101111100101000011000000101100000","000010101101100101111101110100111011100000000","000001110110000100000010100010101001011100000","000001010100011011100001001110001110010110000","000011110110010100100110000011111111001110000","000000001100111010111110100100101110110100000","000010000011111000011101111000111101100010000","000010010101010010001011110100001000010100000","000001100111001001101100100111001111000000000","000000010100110001011110001110111000111100000","000001010010011111011010010011011010101010000","000001111100111100100010110100010011110110000","000001001011111110100111010000001101101100000","000010001001011100110000011000010111100010000","000000010111001110100011011001001111101110000","000000000000110101110000100111011000101110000","000011111110100000110010110011101010101110000","000010000010101110011100000010011000100010000","000010111010010011101001101100001111110110000","000010111010100111111111010010011010100100000","000010111010110111010011010110111110110100000","000010000010011101010001000101110111101000000","000011111110101100000100001011000100111110000","000000000000000000000000000000000000000000000","000000000000000000000000000000000000000000000","000000000000000000000000000000000000000000000","000000000000000000000000000000000000000000000"];
  const scale=5,size=matrix.length*scale,rgba=new Uint8ClampedArray(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
   const value=matrix[Math.floor(y/scale)][Math.floor(x/scale)]==='1'?0:255;
   const p=(y*size+x)*4;rgba[p]=rgba[p+1]=rgba[p+2]=value;rgba[p+3]=255;
  }
  const canvas={getContext:()=>({drawImage(){},getImageData:()=>({data:rgba,width:size,height:size})})};
  const result=decodedReceipt(canvasCodes({},size,size,canvas,decoder));
  assert.equal(result.raw,'https://nfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx?p='+key+'|2');
  assert.equal(result.info.key,key);assert.match(result.info.error,/incompleto/);
 }finally{delete globalThis.jsQR;if(old===undefined)delete globalThis.self;else globalThis.self=old;}
});

import { photoRegions, scanPhotoRegions } from '../assets/js/receipt-scanner.js';
test('whole receipt search covers off-center QR in portrait and landscape',async()=>{
 for(const [w,h] of [[1200,2400],[2400,1200]]){
  const regions=photoRegions(w,h);
  assert.ok(regions.length>2&&regions.length<=65);
  assert.ok(regions.some(r=>r.x>0&&r.y>0&&r.x+r.w===w&&r.y+r.h===h));
  for(const r of regions)assert.ok(r.x>=0&&r.y>=0&&r.x+r.w<=w&&r.y+r.h<=h);
  const qrX=w-230,qrY=h-230;let matched=false;
  const canvas={getContext:()=>({drawImage(_,x,y,sw,sh){matched=sw<w&&sh<h&&x<=qrX&&y<=qrY&&x+sw>=qrX+180&&y+sh>=qrY+180;},getImageData:()=>({data:new Uint8ClampedArray(4),width:1,height:1})})};
  let progress=0;
  const found=await scanPhotoRegions({},w,h,canvas,()=>matched?{data:qr}:null,{onProgress:()=>progress++});
  assert.equal(found.raw,qr);assert.ok(progress>0);
 }
 assert.equal(await scanPhotoRegions({},1200,2400,{},()=>{assert.fail('cancelled scan must not decode');},{isActive:()=>false}),null);
});
test('purchase scanner reports status through global toast and keeps progress inline',()=>{
 const purchases=readFileSync(new URL('../assets/js/purchases.js',import.meta.url),'utf8');
 const app=readFileSync(new URL('../assets/js/app.js',import.meta.url),'utf8');
 assert.match(purchases,/onStatus:scanStatus/);assert.match(purchases,/notify\(message,type\)/);
 assert.match(app,/bindPurchases\(state.selected\?\.id, canEdit\(\), state.hideAmounts, toast\)/);
});

import { parseReceiptText, parseReceiptHtml } from '../assets/js/receipt-danfe.js';
import { BA_KEY_PORTAL } from '../assets/js/nfce-qr.js';
test('preserves the scanned Bahia legacy consultation endpoint and validates payload',()=>{
 const raw='http://nfe.sefaz.ba.gov.br/servicos/nfce/modulos/geral/NFCEC_consulta_chave_acesso.aspx?p='+key+'|2|1|1|'+'A'.repeat(40);
 const parsed=qrPayload(raw);
 assert.equal(new URL(parsed.url).pathname,new URL(BA_KEY_PORTAL).pathname);
 assert.equal(new URL(parsed.url).protocol,'https:');
 assert.equal(new URL(parsed.url).searchParams.get('p'),new URL(raw).searchParams.get('p'));
});
test('parses Bahia portal text with product codes, units and receipt metadata',()=>{
 const copied=['SUPERMERCADO TESTE LTDA','CNPJ: 12.345.678/0001-99','Endereço de teste','OVOS (Código: A123)','Qtde.:2 UN: BDJ6 Vl. Unit.: 12,9','Vl. Total 25,80','PÃO FRANCÊS (Código: B456)','Qtde.:0,35 UN: KG9 Vl. Unit.: 9,9','Vl. Total 3,46','Qtd. total de itens: 2','Valor a pagar R$: 29,26','Emissão: 04/12/2026'].join('\n');
 const parsed=parseReceiptText(copied,key);
 assert.equal(parsed.store,'SUPERMERCADO TESTE LTDA');
 assert.equal(parsed.total,29.26);assert.equal(parsed.date,'2026-12-04');assert.equal(parsed.items.length,2);
 assert.deepEqual(parsed.items[0],{name:'OVOS',code:'A123',quantity:2,unit:'BDJ6',unitPrice:12.9,discount:0,reportedTotal:25.8});
 assert.equal(parsed.items[1].quantity,0.35);
 assert.equal(parseReceiptText(copied.replace('total de itens: 2','total de itens: 3'),key),null);
 assert.equal(parseReceiptText(copied.replace('12.345.678/0001-99','99.999.999/0001-99'),key),null);
 const rendered='<div>SUPERMERCADO TESTE LTDA</div><div>CNPJ: 12.345.678/0001-99</div><table><tr><td><span class="txtTit">OVOS</span> (Código: A123)<br><span class="Rqtd">Qtde.:2</span> <span class="RUN">UN: BDJ6</span> <span class="RvlUnit">Vl. Unit.: 12,9</span></td><td>Vl. Total<br>25,80</td></tr></table><div>Qtd. total de itens: 1</div><div>Valor a pagar R$: 25,80</div>';
 const fromHtml=parseReceiptHtml(rendered,key);assert.equal(fromHtml.items[0].code,'A123');assert.equal(fromHtml.store,'SUPERMERCADO TESTE LTDA');assert.equal(fromHtml.total,25.8);
});
test('lookup follows only allowlisted HTTPS redirects with identical QR payload',async()=>{
 let calls=0;
 const payload=new URL(qr).searchParams.get('p');
 const result=await lookupBahia(qr,async(url)=>{
  calls++;
  if(calls===1)return new Response('',{status:302,headers:{location:BA_KEY_PORTAL+'?p='+payload}});
  assert.equal(new URL(url).pathname,new URL(BA_KEY_PORTAL).pathname);
  return new Response(html,{headers:{'content-type':'text/html'}});
 });assert.equal(calls,2);assert.equal(result.items.length,1);
 for(const location of ['https://example.com/?p='+payload,'http://nfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx?p='+payload,BA_KEY_PORTAL+'?p='+key+'|3|1']){
  let n=0;await assert.rejects(lookupBahia(qr,async()=>{n++;return new Response('',{status:302,headers:{location}});}),{status:422});assert.equal(n,1);
 }
});

import { connectionReason } from '../server/nfce-ba.mjs';
test('HTTP lookup requires explicit authorization and an original official HTTP QR',async()=>{
 const original='http://nfe.sefaz.ba.gov.br/servicos/nfce/modulos/geral/NFCEC_consulta_chave_acesso.aspx?p='+key+'|2|1|1|'+'A'.repeat(40);
 const visited=[];
 const response=async(url)=>{visited.push(new URL(url));return new Response(html,{headers:{'content-type':'text/html'}});};
 assert.equal((await lookupBahia(original,response)).transport,'https');
 assert.equal(visited[0].protocol,'https:');
 const alt=await lookupBahia(original,response,{allowHttp:true});
 assert.equal(alt.transport,'http-opt-in');assert.equal(alt.items.length,1);
 assert.equal(visited[1].protocol,'http:');assert.equal(visited[1].hostname,'nfe.sefaz.ba.gov.br');
 assert.equal(visited[1].searchParams.get('p'),new URL(original).searchParams.get('p'));
 await assert.rejects(lookupBahia(qr,response,{allowHttp:true}),{status:400});
 await assert.rejects(lookupBahia(original.replace('nfe.sefaz.ba.gov.br','example.com'),response,{allowHttp:true}),{status:400});
 assert.equal(visited.length,2);
});
test('lookup distinguishes TLS failures and never silently downgrades to HTTP',async()=>{
 const original=qr.replace('https:','http:');let calls=0;
 await assert.rejects(lookupBahia(original,async url=>{
  calls++;assert.equal(new URL(url).protocol,'https:');
  throw Object.assign(new TypeError('fetch failed'),{cause:{code:'UNABLE_TO_VERIFY_LEAF_SIGNATURE'}});
 }),{status:502,message:/HTTPS \(certificado TLS não validado\)/});
 assert.equal(calls,1);
 assert.equal(connectionReason({cause:{code:'ENOTFOUND'}}),'falha de DNS');
 assert.equal(connectionReason({name:'TimeoutError'}),'tempo limite excedido');
});

import { resolveReceiptRedirect } from '../server/nfce-ba.mjs';
test('official HTTP redirects are allowed only in authorized HTTP sessions',async()=>{
 const original=qr.replace('https:','http:'),payload=new URL(original).searchParams.get('p');
 const target=BA_KEY_PORTAL.replace('https:','http:')+'?AspxAutoDetectCookieSupport=1&p='+payload;
 assert.equal(resolveReceiptRedirect(original,target,payload,{allowHttp:true}).url,target);
 assert.ok(resolveReceiptRedirect(original,target,payload).error);
 assert.ok(resolveReceiptRedirect(qr,target,payload,{allowHttp:true}).error);
 assert.ok(resolveReceiptRedirect(original,target+'&other=1',payload,{allowHttp:true}).error);
 assert.ok(resolveReceiptRedirect(original,'https://example.com/?p='+payload,payload,{allowHttp:true}).error);
 let calls=0;
 const result=await lookupBahia(original,async url=>{
  if(++calls===1)return new Response('',{status:302,headers:{location:target}});
  assert.equal(url,target);
  return new Response(html,{headers:{'content-type':'text/html'}});
 },{allowHttp:true});
 assert.equal(calls,2);assert.equal(result.items.length,1);
});
test('redirect rejection does not expose the fiscal payload',async()=>{
 const original=qr.replace('https:','http:'),payload=new URL(original).searchParams.get('p');
 const path='/servicos/nfce/unknown.aspx';
 const checked=resolveReceiptRedirect(original,path+'?p='+payload,payload,{allowHttp:true});
 assert.match(checked.label,/unknown\.aspx/);assert.ok(!checked.label.includes(key));
 await assert.rejects(lookupBahia(original,async()=>new Response('',{status:302,headers:{location:path+'?p='+payload}}),{allowHttp:true}),e=>e.status===422&&e.message.includes('unknown.aspx')&&!e.message.includes(key));
});

