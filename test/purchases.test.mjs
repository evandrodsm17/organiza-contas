import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePurchase } from '../server/purchases.mjs';
const sample=()=>({store:'Mercado',date:'2026-12-04',total:10,items:[{name:'Arroz',quantity:2,unitPrice:5}]});
test('purchase total and quantities',()=>{const result=validatePurchase(sample());assert.equal(result.itemsTotal,10);assert.equal(result.items[0].total,10);});
test('reject empty items, malformed key and excessive discounts',()=>{assert.throws(()=>validatePurchase({...sample(),items:[]}));assert.throws(()=>validatePurchase({...sample(),key:'123'}));assert.throws(()=>validatePurchase({...sample(),items:[{name:'Arroz',quantity:1,unitPrice:5,discount:6}]}));});
