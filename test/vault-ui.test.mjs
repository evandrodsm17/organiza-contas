import test from 'node:test';
import assert from 'node:assert/strict';
import {ApiService} from '../assets/js/api-service.js';
import {bindVault,resetVaultSession} from '../assets/js/vault.js';
import {createVault,unlockVault} from '../assets/js/vault-crypto.js';

// Small DOM harness for the actual vault controller, not browser password-manager
// emulation. EventTarget dispatch reproduces the window/visibility lifecycle.
class Element extends EventTarget {
  constructor(tag){super();this.tagName=tag.toUpperCase();this.children=[];this.dataset={};this.attributes={};this.value='';this.type='';this.textContent='';this.parent=null;this.connected=false;}
  get isConnected(){return this.connected||Boolean(this.parent?.isConnected);}
  append(...children){for(const child of children){child.parent=this;this.children.push(child);}}
  replaceChildren(){for(const child of this.children)child.parent=null;this.children=[];}
  setAttribute(key,value){this.attributes[key]=String(value);}
  reportValidity(){return !this.required||Boolean(this.value);}
  matches(selector){
    if(selector.startsWith('[data-')){
      const key=selector.slice(6,-1).replace(/-([a-z])/g,(_,c)=>c.toUpperCase());
      return Object.hasOwn(this.dataset,key);
    }
    return this.tagName===selector.toUpperCase();
  }
  querySelectorAll(selectors){
    const matches=selectors.split(',');
    return this.children.flatMap(c=>[...(matches.some(s=>c.matches(s))?[c]:[]),...c.querySelectorAll(selectors)]);
  }
  querySelector(selectors){return this.querySelectorAll(selectors)[0]||null;}
}
function textButton(root,label){const el=root.querySelectorAll('button').find(b=>b.textContent===label);assert.ok(el,'Missing button: '+label);return el;}
function field(root,label){const el=root.querySelectorAll('label').find(l=>l.children[0]?.textContent===label);assert.ok(el,'Missing field: '+label);return el.children[1];}

test('vault editor survives browser chrome blur while tab hiding, pagehide and idle still lock',async t=>{
  const uid='ui-test',master='frase mestra fictícia exclusiva';
  let {envelope}=await createVault(uid,master);
  const root=new Element('main');root.connected=true;
  const content=new Element('section');content.dataset.vaultContent='';root.append(content);
  const document=new EventTarget();document.visibilityState='visible';document.createElement=tag=>new Element(tag);
  const window=new EventTarget();
  for(const [name,value] of Object.entries({document,window,isSecureContext:true})){
    const descriptor=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{configurable:true,writable:true,value});
    t.after(()=>{if(descriptor)Object.defineProperty(globalThis,name,descriptor);else delete globalThis[name];});
  }
  // Clear the session before global browser fixtures are restored.
  t.mock.timers.enable({apis:['setTimeout']});
  t.mock.method(ApiService,'vaultGet',async()=>envelope);
  t.mock.method(ApiService,'vaultSave',async next=>{envelope=next;return {ok:true};});
  const unlock=async()=>{
    await textButton(content,'Abrir cofre').onclick();
    assert.equal(content.querySelectorAll('form').length,0,'no native login submission');
    const secret=field(content,'Senha mestra');secret.value=master;
    await textButton(content,'Desbloquear').onclick();
    assert.equal(secret.value,'','master input is cleared');
    assert.ok(textButton(content,'+ Novo acesso'));
  };
  try{
    bindVault(root,uid,()=>{});
    await unlock();
    textButton(content,'+ Novo acesso').onclick();
    assert.equal(content.querySelectorAll('form').length,0,'editor is not a native login form');
    const title=field(content,'Nome do acesso'),password=field(content,'Senha');
    title.value='Acesso fake';password.value='senha fictícia de cadastro';
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('focus'));
    assert.equal(field(content,'Nome do acesso'),title);
    assert.equal(title.value,'Acesso fake');assert.equal(password.value,'senha fictícia de cadastro');
    await textButton(content,'Salvar acesso').onclick();
    const saved=await unlockVault(uid,envelope,master);
    assert.equal(saved.items.length,1);assert.equal(saved.items[0].password,'senha fictícia de cadastro');
    textButton(content,'+ Novo acesso').onclick();
    const draft=field(content,'Senha');draft.value='não salvo';
    document.visibilityState='hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    assert.ok(textButton(content,'Abrir cofre'));assert.equal(draft.value,'');
    document.visibilityState='visible';
    await unlock();
    window.dispatchEvent(new Event('pagehide'));
    assert.ok(textButton(content,'Abrir cofre'));
    await unlock();
    t.mock.timers.tick(120000);
    assert.ok(textButton(content,'Abrir cofre'));
  }finally{resetVaultSession();}
});
