import { liveCartView, bindLiveCart } from './live-cart.js';
import { parseReceiptText } from './receipt-danfe.js';
import { scannerView, bindReceiptScanner, scanReceiptPhoto } from './receipt-scanner.js';
import { inspectBahiaQr, BA_KEY_PORTAL } from './nfce-qr.js';
import { purchaseNavigation, purchaseHome, bindPurchaseNavigation } from './purchase-navigation.js';
import { insightsView, bindInsights } from './consumption-insights.js';
import { catalogView, bindCatalog } from './product-catalog.js';
import { shoppingListsView, bindShoppingLists } from './shopping-lists.js';

const purchaseIcons = {
 receipt:'<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
 scan:'<path d="M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4M4 12h16"/>',
 file:'<path d="M14 3H6v18h12V7zM14 3v5h5M9 13h6m-6 4h6"/>',
 external:'<path d="M13 5h6v6m0-6-9 9M10 5H5v14h14v-5"/>',
 store:'<path d="M3 10l2-6h14l2 6M4 10v10h16V10M9 20v-6h6v6M3 10h18"/>',
 cart:'<path d="M3 4h2l3 11h11l2-8H6m3 12h.01m8 0h.01"/><circle cx="9" cy="19" r="1"/><circle cx="17" cy="19" r="1"/>',
 wallet:'<rect x="3" y="5" width="18" height="15" rx="3"/><path d="M21 10h-6a3 3 0 0 0 0 6h6m-5-3h.01"/>',
 plus:'<path d="M12 5v14M5 12h14"/>',
 trash:'<path d="M4 7h16M9 7V4h6v3m3 0-1 14H7L6 7m4 4v6m4-6v6"/>',
 check:'<path d="m5 12 4 4L19 6"/>',
 chevron:'<path d="m6 9 6 6 6-6"/>',
 info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
 bag:'<path d="M5 8h14l1 13H4L5 8zM9 9V6a3 3 0 0 1 6 0v3"/>'
};
const ocIcon = name => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+purchaseIcons[name]+'</svg>';

const money = n => Number(n).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const esc = s => String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const keyFrom = raw => { const s=String(raw).trim(); if(/^\d{44}$/.test(s)) return s; try { const u=new URL(s); const p=u.searchParams.get('p')||''; return /^\d{44}(?:\||$)/.test(p)?p.slice(0,44):''; }catch{return '';} };
const localDate = () => new Date().toLocaleDateString('en-CA',{timeZone:'America/Bahia'});
async function request(mid,method='GET',data,id=''){
 const r=await fetch('/api/managements/'+encodeURIComponent(mid)+'/purchases'+(id?'/'+encodeURIComponent(id):''),{method,credentials:'same-origin',headers:{'X-Organiza-Request':'1','Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})});
 const result=await r.json(); if(!r.ok)throw Error(result.error||'Falha na operação.');return result;
}
export function purchasesView(){return '<section id="purchases-module" class="oc-purchases"><p>Carregando compras...</p></section>';}
export function bindPurchases(mid,editable,hideAmounts=false,notify=()=>{}){
 const root=document.getElementById('purchases-module'); if(!root)return;
 if(!mid){root.textContent='Selecione um gerenciamento para acessar suas compras.';return;}
 let items=[],source='manual',saved=[],scanner=null;
 const price=n=>hideAmounts?'••••':money(n);
 root.innerHTML=`${purchaseNavigation(editable)}<p role="status" class="ocp-status"></p>${purchaseHome(editable)}${editable?liveCartView():''}<div data-oc-page="insights" hidden>${insightsView()}</div><div data-oc-page="listas comparador" hidden>${shoppingListsView()}</div>
 ${editable?`<details class="ocp-panel ocp-new" data-oc-page="importar" hidden><summary class="ocp-new-head"><span class="ocp-section-icon">${ocIcon('receipt')}</span><span class="ocp-heading"><strong>Nova compra</strong><small>Importe uma nota fiscal ou adicione seus produtos manualmente.</small></span><span class="ocp-expand">${ocIcon('chevron')}</span></summary>
<form class="ocp-form">
<section class="ocp-step ocp-import"><div class="ocp-step-head"><span class="ocp-step-number">01</span><div><h3>Importar nota fiscal</h3><p>Escolha a forma mais prática de registrar sua compra.</p></div><span class="ocp-optional">Opcional</span></div>
<div class="ocp-import-grid"><div class="ocp-method ocp-method-qr"><div class="ocp-method-title"><span class="ocp-method-icon">${ocIcon('scan')}</span><div><strong>QR Code da nota</strong><small>Consulta NFC-e da Bahia</small></div></div><label>QR Code ou chave NFC-e<input name="key" maxlength="2048" placeholder="Cole o link ou a chave de 44 dígitos"></label><div class="ocp-actions"><button type="button" class="ocp-button ocp-button-secondary" data-scan aria-expanded="false">${ocIcon('scan')} Escanear QR Code</button><button type="button" class="ocp-button ocp-button-primary" data-lookup>${ocIcon('receipt')} Importar pelo QR Code</button></div><label class="ocp-button ocp-button-secondary ocp-qr-photo">${ocIcon('file')} Ler QR de uma foto<input type="file" name="qrphoto" accept="image/*"></label><button type="button" class="ocp-link" data-consult>${ocIcon('external')} Abrir portal SEFAZ-BA</button><div class="ocp-http-alternative" data-http-alternative hidden><strong>Consulta alternativa pelo endereço da nota</strong><p>A conexão HTTP não é criptografada. A chave e os dados da nota podem ser interceptados ou alterados durante a consulta. Use somente se concordar e confira os valores no portal antes de salvar.</p><button type="button" class="ocp-button ocp-button-secondary" data-http-lookup>Autorizar consulta via HTTP</button><button type="button" class="ocp-link" data-http-open>Abrir endereço original no navegador (HTTP)</button></div><details class="ocp-portal-copy"><summary>Importar texto copiado da SEFAZ</summary><p>Se a consulta automática falhar, abra a nota no portal, selecione e copie o texto da página e cole aqui. Não é necessário digitar produto por produto.</p><label>Texto da nota<textarea data-portal-text rows="5" maxlength="300000" placeholder="Cole o texto da nota exibida pela SEFAZ"></textarea></label><button type="button" class="ocp-button ocp-button-secondary" data-portal-import>Importar dados copiados</button></details>${scannerView()}<label class="ocp-button ocp-button-secondary ocp-qr-photo">${ocIcon('scan')} Fotografar nota com câmera do celular<input type="file" name="qrcapture" accept="image/*" capture="environment"></label><div data-qr-diagnostic hidden><label>Conteúdo do QR identificado (somente leitura)<textarea data-qr-raw readonly rows="3"></textarea></label><button type="button" class="ocp-button ocp-button-secondary" data-copy-qr>Copiar conteúdo</button></div></div>
<div class="ocp-method ocp-method-xml"><div class="ocp-method-title"><span class="ocp-method-icon">${ocIcon('file')}</span><div><strong>Arquivo XML</strong><small>Preencha os dados automaticamente</small></div></div><label class="ocp-upload">${ocIcon('file')}<strong>Selecionar arquivo XML</strong><small class="ocp-file-name">NFC-e · até 2 MB</small><input type="file" accept=".xml,text/xml,application/xml" name="xml"></label></div></div><div class="ocp-tip">${ocIcon('info')}<span>Se a consulta pelo QR Code não funcionar, importe o XML ou preencha os dados abaixo. Revise os valores antes de salvar.</span></div><p class="ocp-import-status ocp-form-status" role="status" aria-live="polite"></p></section>
<section class="ocp-step"><div class="ocp-step-head"><span class="ocp-step-number">02</span><div><h3>Dados da compra</h3><p>Identifique o estabelecimento e o valor da nota.</p></div></div><div class="ocp-fields"><label>Estabelecimento<input required name="store" maxlength="160" placeholder="Ex.: Meu supermercado"></label><label><span>CNPJ <span class="ocp-label-extra">(opcional)</span></span><input name="cnpj" maxlength="18" placeholder="00.000.000/0000-00"></label><label>Data da compra<input required type="date" name="date" value="${localDate()}"></label><label>Total da nota (R$)<input required name="total" type="number" min="0.01" step="0.01" placeholder="0,00"></label></div></section>
<section class="ocp-step"><div class="ocp-step-head"><span class="ocp-step-number">03</span><div><h3>Produtos da compra</h3><p>Adicione ou revise os itens da nota.</p></div><span class="ocp-count" aria-live="polite">0 itens</span></div><div class="ocp-items"></div><button type="button" class="ocp-button ocp-add" data-add>${ocIcon('plus')} Adicionar produto</button><div class="ocp-subtotal"><span>Subtotal dos produtos <small>Com descontos informados</small></span><strong data-subtotal>R$ 0,00</strong></div><p class="ocp-difference" role="status" hidden></p></section>
<section class="ocp-step ocp-finish"><label class="ocp-finance"><span class="ocp-section-icon">${ocIcon('wallet')}</span><span class="ocp-finance-text"><strong>Registrar também no financeiro</strong><small>Cria uma despesa paga no Organiza Contas. Não marque se a despesa já foi lançada.</small></span><input type="checkbox" name="expense"><span class="ocp-switch" aria-hidden="true"></span></label><div class="ocp-submit"><span><small>Valor da nota</small><strong data-note-total>R$ 0,00</strong></span><button class="ocp-button ocp-button-primary" type="submit">${ocIcon('check')} Salvar compra</button></div><p class="ocp-form-status" role="status" aria-live="polite"></p></section></form></details>`:''}<section class="ocp-panel ocn-history-panel" data-oc-page="historico" hidden><header class="ocn-history-head"><span class="ocp-section-icon">${ocIcon('receipt')}</span><div><h3>Histórico de compras</h3><p>Veja os detalhes das notas e despesas registradas.</p></div></header><div class="ocp-history"></div></section><div data-oc-page="produtos" hidden>${catalogView()}</div>`;
 const status=(t,where='import')=>{const target=where==='global'?root.querySelector('.ocp-status'):root.querySelector(where==='save'?'.ocp-finish .ocp-form-status':'.ocp-import-status')||root.querySelector('.ocp-status');target.textContent=t;};
 const scanStatus=(message,type='danger')=>{if(!root.isConnected)return;status(message);if(message)notify(message,type);};
 bindShoppingLists(mid,editable,hideAmounts);
 bindCatalog(mid,editable,hideAmounts);
 bindInsights(mid,hideAmounts);
 const form=root.querySelector('.ocp-form');
 const cart=bindLiveCart(root,mid,hideAmounts);
 const navigation=bindPurchaseNavigation(root,editable,(id,previous)=>{if(previous==='importar'&&id!=='importar')stop();if(previous==='carrinho'&&id!=='carrinho')cart.stop();});
 function stop(){scanner?.stop();}
 function add(i={}){const row=document.createElement('div');row.className='ocp-item';row.innerHTML=`<label>Produto<input data-name required maxlength="180" value="${esc(i.name)}"></label><label>Qtd.<input data-qty type="number" min="0.000001" step="any" required value="${esc(i.quantity??1)}"></label><label>Un.<input data-unit maxlength="12" value="${esc(i.unit||'UN')}"></label><label>Preço unitário<input data-price type="number" min="0" step="any" required value="${esc(i.unitPrice??'')}"></label><label>Desconto<input data-discount type="number" min="0" step="0.01" value="${esc(i.discount??0)}"></label><div class="ocp-row-total"><small>Total</small><strong data-row-total>—</strong></div><button type="button" class="ocp-remove" aria-label="Remover produto" title="Remover produto">${ocIcon('trash')}</button><details class="occ-item-gtin"><summary>${ocIcon('scan')} Código de barras (opcional)</summary><label>GTIN / EAN<input data-gtin inputmode="numeric" maxlength="14" pattern="[0-9]{8}|[0-9]{12}|[0-9]{13}|[0-9]{14}" placeholder="Código da embalagem" value="${esc(/^\d{8,14}$/.test(i.gtin||'')?i.gtin:'')}"></label></details>`;row.dataset.code=i.code||'';row.dataset.gtin=i.gtin||'';row.querySelector('button').onclick=()=>{row.remove();updateSummary();};root.querySelector('.ocp-items').append(row);updateSummary();}
 function updateSummary(){
 if(!form)return;const rows=[...root.querySelectorAll('.ocp-item')];let total=0;
 for(const row of rows){const qty=Number(row.querySelector('[data-qty]').value)||0,unit=Number(row.querySelector('[data-price]').value)||0,discount=Number(row.querySelector('[data-discount]').value)||0;const cents=Math.round(qty*unit*100)-Math.round(discount*100);total+=cents;row.querySelector('[data-row-total]').textContent=price(cents/100);}
 root.querySelector('.ocp-count').textContent=rows.length+' '+(rows.length===1?'item':'itens');
 root.querySelector('[data-subtotal]').textContent=price(total/100);
 const note=Number(form.elements.total.value)||0;root.querySelector('[data-note-total]').textContent=price(note);
 const diff=root.querySelector('.ocp-difference');const delta=Math.round(note*100)-total;diff.hidden=!form.elements.total.value||delta===0;diff.textContent='Diferença entre nota e produtos: '+price(delta/100)+'. Confira descontos, taxas e arredondamentos.';
 }
 async function load(){try{saved=await request(mid);if(!root.isConnected)return;const month=localDate().slice(0,7);const recent=saved.filter(p=>p.date.startsWith(month));root.querySelector('.ocp-stats').innerHTML=`<div><small>Compras do mês</small><strong>${recent.length}</strong></div><div><small>Gastos do mês</small><strong>${price(recent.reduce((s,p)=>s+p.total,0))}</strong></div><div><small>Produtos registrados no mês</small><strong>${recent.reduce((s,p)=>s+p.items.length,0)}</strong></div>`;root.querySelector('.ocp-history').innerHTML=saved.map(p=>`<details><summary>${esc(p.store)} · ${esc(p.date)} · ${price(p.total)}</summary>${p.items.map(i=>`<div class="ocp-line"><span>${esc(i.name)} · ${i.quantity} ${esc(i.unit)} × ${price(i.unitPrice)}</span><b>${price(i.total)}</b></div>`).join('')}<small>${p.transactionId?'Despesa financeira criada.':''}</small>${editable?`<button type="button" class="btn" data-delete="${esc(p.id)}">Excluir compra</button>`:''}</details>`).join('')||'<p>Nenhuma compra registrada.</p>';root.querySelectorAll('[data-delete]').forEach(b=>b.onclick=async()=>{if(!confirm('Excluir compra? A despesa financeira, se criada, será mantida.'))return;try{await request(mid,'DELETE',null,b.dataset.delete);await load();}catch(e){status(e.message,'global');}});root.querySelector('#ocp-catalog')?.dispatchEvent(new Event('catalog-refresh'));root.querySelector('#ocp-insights')?.dispatchEvent(new Event('insights-refresh'));}catch(e){status(e.message,'global');}}

 if(form){
 add();form.addEventListener('input',updateSummary);form.querySelector('[data-add]').onclick=()=>{add();root.querySelector('.ocp-item:last-child [data-name]')?.focus();};
 form.querySelector('[data-consult]').onclick=()=>{const raw=form.elements.key.value.trim(),info=inspectBahiaQr(raw);if(!info.key){scanStatus(info.error,'warning');return;}window.open(info.url||BA_KEY_PORTAL,'_blank','noopener,noreferrer');if(info.url)scanStatus('Consulta aberta. Confira os dados da nota no portal.','info');else{status('QR incompleto. Consulte pela chave de 44 dígitos no portal. Chave: '+info.key);notify('QR incompleto. Consulte pela chave no portal.','warning');}};
 function fillReceipt(result){
  form.elements.cnpj.value=result.cnpj;
  form.elements.store.value=result.store||'';
  form.elements.total.value=result.total??'';
  form.elements.date.value=result.date||'';
  root.querySelector('.ocp-items').replaceChildren();
  result.items.forEach(add);source='qr';updateSummary();
  const missing=[!result.store?'estabelecimento':'',!result.date?'data':'',!result.total?'valor total':''].filter(Boolean);
  const message=result.items.length+' produtos importados. '+(missing.length?'Informe '+missing.join(', ')+'. ':'')+(result.reviewTotals?'Confira diferenças de arredondamento ou descontos nos itens. ':'Revise os dados antes de salvar.');
  scanStatus(message,result.reviewTotals?'warning':'success');
 }
 const lookupButton=form.querySelector('[data-lookup]'),httpButton=form.querySelector('[data-http-lookup]'),httpPanel=form.querySelector('[data-http-alternative]');
 let httpFailedKey='';
 function clearHttp(){httpFailedKey='';httpPanel.hidden=true;}
 form.elements.key.addEventListener('input',clearHttp);
 async function importQr(allowHttp=false){
  const raw=form.elements.key.value.trim(),info=inspectBahiaQr(raw);
  if(!info.url){clearHttp();scanStatus(info.error,'warning');return;}
  if(allowHttp&&(!info.httpUrl||httpFailedKey!==raw))return;
  if(allowHttp&&!confirm('Autoriza enviar esta chave de acesso à SEFAZ via HTTP, sem criptografia? Os dados podem ser interceptados ou alterados. Confira a nota antes de salvar.'))return;
  if(lookupButton.disabled)return;
  lookupButton.disabled=httpButton.disabled=true;clearHttp();
  scanStatus(allowHttp?'Consultando endereço HTTP oficial…':'Consultando a SEFAZ-BA por HTTPS…','info');
  try{
   const result=await request(mid,'POST',{qr:raw,allowHttp},'lookup');
   if(!root.isConnected||form.elements.key.value.trim()!==raw)return;
   fillReceipt(result);
   if(result.transport==='http-opt-in')scanStatus('Nota importada via HTTP. Confira todos os dados e valores no portal antes de salvar.','warning');
  }catch(e){
   if(!root.isConnected||form.elements.key.value.trim()!==raw)return;
   form.querySelector('.ocp-portal-copy').open=true;
   if(info.httpUrl){httpFailedKey=raw;httpPanel.hidden=false;}
   scanStatus(e.message,'danger');
  }finally{lookupButton.disabled=httpButton.disabled=false;}
 }
 lookupButton.onclick=()=>importQr(false);
 httpButton.onclick=()=>importQr(true);
 form.querySelector('[data-http-open]').onclick=()=>{const raw=form.elements.key.value.trim(),info=inspectBahiaQr(raw);if(httpFailedKey!==raw||!info.httpUrl)return;if(confirm('Abrir o endereço HTTP original da nota no navegador? A conexão pode não ser criptografada.'))window.open(info.httpUrl,'_blank','noopener,noreferrer');};

 form.querySelector('[data-portal-import]').onclick=()=>{const info=inspectBahiaQr(form.elements.key.value);if(!info.key){scanStatus('Informe primeiro a chave da nota fiscal.','warning');return;}const result=parseReceiptText(form.querySelector('[data-portal-text]').value,info.key);if(!result){scanStatus('Não foi possível identificar todos os itens. Copie o texto completo da nota, incluindo o CNPJ, os produtos e o total.','danger');return;}fillReceipt(result);form.querySelector('[data-portal-text]').value='';form.querySelector('.ocp-portal-copy').open=false;};

 const acceptScan=({raw,info})=>{
  const diagnostic=root.querySelector('[data-qr-diagnostic]');diagnostic.hidden=false;root.querySelector('[data-qr-raw]').value=raw.slice(0,2048);
  if(info.key){form.elements.key.value=raw;clearHttp();}
  scanStatus(info.error?'QR Code identificado. '+info.error:'QR Code identificado! Clique em Importar pelo QR Code.',info.error?'warning':'success');
 }; 
 root.querySelector('[data-copy-qr]').onclick=async()=>{try{await navigator.clipboard.writeText(root.querySelector('[data-qr-raw]').value);scanStatus('Conteúdo do QR copiado.','success');}catch{scanStatus('Selecione e copie o conteúdo do QR manualmente.','warning');}};
 scanner=bindReceiptScanner(root,{onResult:acceptScan,onStatus:scanStatus,isActive:()=>navigation.current==='importar'&&!!root.querySelector('.ocp-new')?.open});
 let photoSession=0;
 const photoHandler=async e=>{const input=e.currentTarget,file=input.files[0];if(!file)return;const session=++photoSession;stop();scanStatus('Analisando a foto da nota fiscal…','info');try{const active=()=>root.isConnected&&session===photoSession&&navigation.current==='importar';const found=await scanReceiptPhoto(file,{isActive:active,onProgress:(done,total)=>{if(active())status('Procurando QR na foto: '+Math.round(done/total*100)+'%');}});if(!active())return;if(!found)throw Error('Não encontrei um QR Code legível. Você pode fotografar a nota inteira; procure manter o código nítido, sem reflexos e com as bordas visíveis.');acceptScan(found);}catch(e){if(session===photoSession&&root.isConnected&&navigation.current==='importar')scanStatus(e.message,'danger');}finally{input.value='';}};
 form.elements.qrphoto.onchange=photoHandler;form.elements.qrcapture.onchange=photoHandler;
  form.elements.xml.onchange=async()=>{try{const file=form.elements.xml.files[0];if(!file)return;root.querySelector('.ocp-file-name').textContent=file.name;if(file.size>2*1024*1024)throw Error('XML muito grande.');const xml=new DOMParser().parseFromString(await file.text(),'application/xml');if(xml.querySelector('parsererror'))throw Error('XML inválido.');const inf=xml.getElementsByTagNameNS('*','infNFe')[0];if(!inf)throw Error('XML da nota não encontrado.');const find=(node,tag)=>node?.getElementsByTagNameNS('*',tag)[0];const val=(node,tag)=>find(node,tag)?.textContent||'';const emit=find(inf,'emit'),ide=find(inf,'ide');const key=(inf.getAttribute('Id')||'').replace(/^NFe/,'');if(val(ide,'mod')!=='65'||!/^\d{44}$/.test(key))throw Error('Arquivo não é uma NFC-e válida.');const rows=[...inf.getElementsByTagNameNS('*','det')].map(d=>{const p=find(d,'prod');return {name:val(p,'xProd'),quantity:val(p,'qCom'),unit:val(p,'uCom'),unitPrice:val(p,'vUnCom'),discount:val(p,'vDesc')||0,code:val(p,'cProd'),gtin:val(p,'cEAN')};});if(!rows.length||rows.length>300)throw Error('Quantidade de itens inválida.');form.elements.key.value=key;form.elements.store.value=val(emit,'xNome');form.elements.cnpj.value=val(emit,'CNPJ');form.elements.date.value=val(ide,'dhEmi').slice(0,10);form.elements.total.value=val(find(inf,'ICMSTot'),'vNF');root.querySelector('.ocp-items').replaceChildren();rows.forEach(add);updateSummary();source='xml';status('XML lido. Revise os dados antes de salvar.');}catch(e){status(e.message);}};
 form.onsubmit=async e=>{e.preventDefault();const button=form.querySelector('[type=submit]');button.disabled=true;try{const raw=form.elements.key.value.trim();const key=keyFrom(raw);if(raw&&!key)throw Error('QR Code ou chave inválida.');items=[...root.querySelectorAll('.ocp-item')].map(r=>({name:r.querySelector('[data-name]').value,quantity:r.querySelector('[data-qty]').value,unit:r.querySelector('[data-unit]').value,unitPrice:r.querySelector('[data-price]').value,discount:r.querySelector('[data-discount]').value||0,code:r.dataset.code,gtin:r.querySelector('[data-gtin]')?.value||''}));await request(mid,'POST',{key,store:form.elements.store.value,cnpj:form.elements.cnpj.value.replace(/\D/g,''),date:form.elements.date.value,total:form.elements.total.value,items,source,createExpense:form.elements.expense.checked});stop();form.reset();clearHttp();root.querySelector('[data-qr-diagnostic]').hidden=true;root.querySelector('[data-qr-raw]').value='';root.querySelector('.ocp-file-name').textContent='NFC-e · até 2 MB';form.elements.date.value=localDate();source='manual';root.querySelector('.ocp-items').replaceChildren();add();status('','import');status('Compra registrada.','save');await load();}catch(e){status(e.message,'save');}finally{button.disabled=false;}};
 }
 load();
}

