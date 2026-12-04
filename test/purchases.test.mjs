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
const qr='https://nfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx?p='+key+'|2|1|1|abcdef';
const html='<table><tr><td><span class="txtTit">Arroz &amp; feijão</span><span class="Rqtd">Qtd.: 2,000</span><span class="RUN">UN: UN</span><span class="RvlUnit">Vl. Unit.: 5,50</span></td></tr></table>';
test('accept valid NFC-e key and reject untrusted or test QR',()=>{assert.equal(key.length,44);assert.ok(validKey(key));assert.equal(validatePurchase({...sample(),key}).key,key);assert.ok(qrPayload(qr));assert.equal(qrPayload(qr.replace('nfe.sefaz.ba.gov.br','example.com')),null);assert.equal(qrPayload(qr.replace('|2|1|','|2|2|')),null);assert.equal(validKey(key.slice(0,-1)+((Number(key.at(-1))+1)%10)),false);});
test('parse compact DANFE and reject unrecognized pages',()=>{const p=parsePublicReceipt(html,key);assert.deepEqual(p.items,[{name:'Arroz & feijão',quantity:2,unit:'UN',unitPrice:5.5,discount:0}]);assert.equal(parsePublicReceipt('<html>captcha</html>',key),null);});
test('lookup uses fixed HTTPS destination and refuses redirects',async()=>{let calls=0;const result=await lookupBahia(qr,async(url,options)=>{calls++;assert.equal(new URL(url).hostname,'nfe.sefaz.ba.gov.br');assert.equal(options.redirect,'error');return new Response(html,{headers:{'content-type':'text/html'}});});assert.equal(result.items.length,1);await assert.rejects(lookupBahia('https://example.com',async()=>{calls++;}),{status:400});assert.equal(calls,1);});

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
