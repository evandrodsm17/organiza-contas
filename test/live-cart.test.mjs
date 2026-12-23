import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {cartTotal,addCartItem,normalizeCartItem,cents,gtinCode,liveCartView,guideCrop,canvasImage} from '../assets/js/live-cart.js';
import {parseLabelTsv,confirmedPrice,jpegSize,lookupCartProduct,cartLabelRoute} from '../server/cart-label.mjs';

const header='level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext';
const word=(block,left,top,width,height,text,number=1,confidence=95)=>[5,1,block,1,1,number,left,top,width,height,confidence,text].join('\t');
const label=(...rows)=>[header,...rows].join('\n');

test('label OCR prefers the retail column; wholesale and pack totals are not the default',()=>{
 const t=label(word(1,50,25,450,32,'ARROZ CAMIL 5KG'),word(2,50,80,100,25,'Varejo'),word(3,410,80,100,25,'Atacado'),word(4,70,140,135,55,'12,49'),word(5,460,140,130,55,'9,99'),word(6,520,220,120,35,'59,94'),word(7,490,260,140,20,'FD C/ 6,00 UN.'),word(8,40,220,200,20,'17896006711251'));
 const result=parseLabelTsv(t);assert.equal(result.name,'ARROZ CAMIL 5KG');assert.equal(result.price,12.49);assert.equal(result.priceSource,'varejo');assert.equal(result.barcode,'17896006711251');
 assert.equal(parseLabelTsv(label(word(1,410,80,100,25,'Atacado'),word(2,460,140,130,55,'9,99'))).price,null);
 assert.equal(parseLabelTsv(label(word(1,50,80,100,25,'Varejo'),word(2,410,80,100,25,'Atacado'),word(3,460,140,130,55,'9,99'))).price,null);
 assert.equal(parseLabelTsv(label(word(1,40,40,120,35,'8,90'))).price,8.9);
 assert.equal(parseLabelTsv(label(word(1,40,40,120,35,'8,90'),word(2,300,40,100,35,'9,99'))).price,null);
 assert.equal(parseLabelTsv(label(word(1,40,40,120,35,'Fardo'),word(1,180,40,120,35,'59,94',2))).price,null);
});
test('currency glyph OCR errors must not become a speculative price',()=>{
 const headerRows=[word(1,23,111,89,52,'ARROZ TESTE 5KG'),word(2,74,145,46,16,'Varejo'),word(3,357,148,52,13,'Alacado')];
 // Coordinates and confidence model the reduced-resolution error: the
 // printed R$ symbol gets merged with 12,49 as 812,49.
 const initial=word(4,73,169,141,41,'812,49',1,55);
 const malformed=word(4,73,169,141,41,'"812,49',1,29);
 const wholesale=word(5,391,165,78,40,'9,99');
 for(const row of [initial,malformed]){
  const result=parseLabelTsv(label(...headerRows,row,wholesale));
  assert.equal(result.price,null);assert.equal(result.hasWholesale,true);
 }
 assert.equal(parseLabelTsv(label(...headerRows,wholesale)).price,null);
 const bad={value:812.49,confidence:55};
 const gray={value:12.49,confidence:37,currency:true};
 const binary={value:12.49,confidence:75,currency:true};
 assert.equal(confirmedPrice(bad,gray,binary),12.49);
 assert.equal(confirmedPrice(bad,gray,{...binary,value:812.49}),null);
 assert.equal(confirmedPrice(bad,gray,null),null);
 assert.equal(confirmedPrice(bad,{value:812.49,confidence:61},{value:812.49,confidence:65}),null);
 assert.equal(confirmedPrice({...bad,confidence:96},gray,binary),null);
 // A legitimate three-digit price must not lose its first digit.
 assert.equal(confirmedPrice({...bad,confidence:96},{value:812.49,confidence:90,currency:true},{value:812.49,confidence:91,currency:true}),812.49);
});
test('cart keeps integer cents, weights, quantities and merges same barcodes only at same sale price',()=>{
 const item={name:'Arroz fictício',barcode:'17896006711251',priceCents:1249,quantity:2,unit:'UN',source:'varejo'};
 let items=addCartItem([],item);items=addCartItem(items,{...item,quantity:1});
 assert.equal(items.length,1);assert.equal(items[0].quantity,3);assert.equal(cartTotal(items),3747);
 items=addCartItem(items,{...item,priceCents:999,quantity:2});assert.equal(items.length,2);assert.equal(cartTotal(items),5745);
 items=addCartItem(items,{name:'Tomate',unit:'KG',priceCents:759,quantity:.375});assert.equal(cartTotal(items),6030);
 assert.equal(cents('12,49'),1249);assert.equal(cents(''),null);assert.equal(cents('-1'),null);assert.equal(gtinCode('17696006711251'),'');assert.equal(normalizeCartItem({...item,priceCents:null}),null);
 assert.match(liveCartView(),/data-cart-capture/);assert.match(liveCartView(),/data-cart-add-next/);
});
test('horizontal guide maps to the same source pixels in landscape and portrait cover previews',()=>{
 const view={left:12,top:30,width:400,height:200},guide={left:32,top:58,width:360,height:144};
 assert.deepEqual(guideCrop(1600,800,view,guide),{x:80,y:112,width:1440,height:576});
 assert.deepEqual(guideCrop(800,1600,view,guide),{x:40,y:656,width:720,height:288});
 // Wide camera viewed through a narrower preview crops equally on the left and right.
 assert.deepEqual(guideCrop(2000,800,view,guide),{x:280,y:112,width:1440,height:576});
 const rotated={left:5,top:20,width:280,height:157.5};
 const bounds=guideCrop(1080,1920,rotated,{left:19,top:42.05,width:252,height:113.4});
 assert.ok(bounds.width>=970&&bounds.width<=974);assert.ok(bounds.height>=437&&bounds.height<=440);
 assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=1080&&bounds.y+bounds.height<=1920);
 assert.throws(()=>guideCrop(0,0,view,guide),/Aguarde/);
 assert.throws(()=>guideCrop(1600,800,view,{left:999,top:999,width:10,height:10}),/moldura/);
 assert.match(liveCartView(),/data-cart-guide/);assert.match(liveCartView(),/data-cart-capture disabled/);
});
test('camera canvas draws the selected source region before resizing; photo input keeps the full frame',()=>{
 const original=globalThis.document,draws=[];
 globalThis.document={createElement(tag){assert.equal(tag,'canvas');return {getContext(kind){assert.equal(kind,'2d');return {drawImage(...args){draws.push(args);}};}};}};
 const camera={videoWidth:4000,videoHeight:3000};
 try{
  const region={x:420,y:900,width:3200,height:1400};
  const frame=canvasImage(camera,region);
  assert.equal(frame.width,2000);assert.equal(frame.height,875);
  assert.deepEqual(draws[0],[camera,420,900,3200,1400,0,0,2000,875]);
  const photo={width:1200,height:1800};
  const full=canvasImage(photo);
  assert.equal(full.width,1200);assert.equal(full.height,1800);
  assert.deepEqual(draws[1],[photo,0,0,1200,1800,0,0,1200,1800]);
  assert.throws(()=>canvasImage(camera,{x:3999,y:0,width:300,height:200}),/recortar/);
 }finally{if(original===undefined)delete globalThis.document;else globalThis.document=original;}
});
test('only valid bounded JPEG data accepted; authorization required before OCR',async()=>{
 const oversized=Buffer.from([255,216,255,192,0,11,8,9,0,9,0,3,1,17,0,255,217]);
 assert.throws(()=>jpegSize(oversized),{status:400});
 assert.throws(()=>jpegSize(Buffer.from('not an image')),{status:400});
 const jpeg=Buffer.from([255,216,255,192,0,11,8,0,64,0,128,3,1,17,0,255,217]);assert.deepEqual(jpegSize(jpeg),{width:128,height:64});
 await assert.rejects(cartLabelRoute({mid:'a',user:{id:'u'},parts:['api','managements','a','purchases','cart-label'],method:'POST',access:()=>{throw Object.assign(Error('forbidden'),{status:403});},body:()=>assert.fail('body should not be read')}),{status:403});
});
test('barcode lookup is exact and returns only the current management historical price',()=>{
 const db=new DatabaseSync(':memory:');try{
 db.exec('CREATE TABLE purchases(id TEXT,management_id TEXT,data TEXT)');
 const receipt={date:'2026-12-20',store:'Mercado teste',items:[{name:'Arroz',gtin:'7896006711254',unit:'UN',quantity:2,unitPrice:12.49,discount:0}]};
 db.prepare('INSERT INTO purchases VALUES (?,?,?)').run('a','mid-1',JSON.stringify(receipt));
 assert.deepEqual(lookupCartProduct(db,'mid-1','7896006711254'),{name:'Arroz',unit:'UN',price:12.49,date:'2026-12-20',store:'Mercado teste'});
 assert.equal(lookupCartProduct(db,'mid-2','7896006711254'),null);
 assert.equal(lookupCartProduct(db,'mid-1','17896006711251'),null);
 }finally{db.close();}
});

import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {readCartLabel} from '../server/cart-label.mjs';
function hasTool(name){try{execFileSync(name,['--version'],{stdio:'ignore',timeout:1000});return true;}catch{return false;}}
test('real OCR on a synthetic retail/wholesale label and barcode when ZBar is available',{skip:!hasTool('tesseract')||!hasTool('convert')},async()=>{
 const result=await readCartLabel(await readFile(new URL('./fixtures/cart-label.jpg',import.meta.url)));
 assert.match(result.name,/ARROZ TESTE 5KG/i);assert.equal(result.price,12.49);assert.equal(result.priceSource,'varejo');assert.equal(result.priceUncertain,false);
 if(hasTool('zbarimg')){assert.equal(result.barcode,'7896006711254');assert.equal(result.barcodeSource,'scanner');}
});

test('compressed label is never replaced by a wholesale or implausibly merged price',{skip:!hasTool('tesseract')||!hasTool('convert')},async()=>{
 const fixture=await readFile(new URL('./fixtures/cart-label.jpg',import.meta.url));
 const jpeg=execFileSync('convert',['jpeg:-','-resize','640x','-quality','70','jpeg:-'],{input:fixture,timeout:4000});
 const result=await readCartLabel(jpeg);
 assert.ok(result.price===12.49||result.price===null,JSON.stringify(result));
 assert.equal(result.priceUncertain,result.price===null);
});

test('guided capture of a label preserves its name and retail price in both camera orientations',{skip:!hasTool('tesseract')||!hasTool('convert')},async()=>{
 const fixture=await readFile(new URL('./fixtures/cart-label.jpg',import.meta.url));
 const view={left:0,top:0,width:360,height:202.5},guide={left:18,top:28.35,width:324,height:145.8};
 for(const [w,h] of [[1920,1080],[1080,1920]]){
  const crop=guideCrop(w,h,view,guide);
  // The real label is centered in a noisy, much larger camera image.
  const image=execFileSync('convert',['-size',`${w}x${h}`,'xc:#4b5057','(', 'jpeg:-','-resize',`${Math.floor(crop.width*.94)}x${Math.floor(crop.height*.94)}`,')','-gravity','center','-composite','+gravity','-crop',`${crop.width}x${crop.height}+${crop.x}+${crop.y}`,'+repage','-quality','88','jpeg:-'],{input:fixture,timeout:5000});
  const result=await readCartLabel(image);
  assert.match(result.name,/ARROZ TESTE 5KG/i);
  assert.equal(result.price,12.49,JSON.stringify({w,h,result}));
  if(hasTool('zbarimg'))assert.equal(result.barcode,'7896006711254');
 }
});
