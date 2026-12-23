import { ApiService } from './api-service.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=n=>(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const units=['UN','KG','L','PCT','CX','FD'];
const roundQty=n=>Math.round(n*1000)/1000;
export function gtinCode(raw){
  const s=String(raw??'').trim();if(!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(s)||/^0+$/.test(s))return '';
  let sum=0;for(let i=s.length-2,w=3;i>=0;i--,w=w===3?1:3)sum+=Number(s[i])*w;
  return (10-sum%10)%10===Number(s.at(-1))?s.padStart(14,'0'):'';
}
export function cents(value){
  if(value===null||value===undefined||String(value).trim()==='')return null;
  const raw=String(value).trim().replace(/^R\$\s*/i,'');
  const n=Number(raw.includes(',')?raw.replace(/\./g,'').replace(',','.'):raw);
  if(!Number.isFinite(n)||n<0||n>100000)return null;
  return Math.round(n*100);
}
export const cartTotal=items=>items.reduce((sum,item)=>sum+Math.round(item.quantity*item.priceCents),0);
export function normalizeCartItem(value){
  if(!value||typeof value.name!=='string'||!value.name.trim()||value.name.trim().length>180)return null;
  const quantity=roundQty(Number(value.quantity)),price=value.priceCents;
  if(!(quantity>0&&quantity<=10000)||!Number.isSafeInteger(price)||price<0||price>10000000)return null;
  return {id:typeof value.id==='string'&&/^[a-z0-9-]{1,64}$/i.test(value.id)?value.id:crypto.randomUUID(),name:value.name.trim(),barcode:String(value.barcode||'').trim().slice(0,14),unit:units.includes(value.unit)?value.unit:'UN',quantity,priceCents:price,source:['varejo','etiqueta','historico','manual'].includes(value.source)?value.source:'manual'};
}
export function addCartItem(items,next){
  const item=normalizeCartItem(next);if(!item)throw Error('Confira nome, preço e quantidade.');
  // Only merge an exact known GTIN at the same price and sale unit. Otherwise retain separate rows.
  const code=gtinCode(item.barcode);
  const index=code?items.findIndex(i=>gtinCode(i.barcode)===code&&i.unit===item.unit&&i.priceCents===item.priceCents):-1;
  if(index<0){if(items.length>=300)throw Error('Limite de 300 itens distintos.');return [...items,item];}
  const quantity=roundQty(items[index].quantity+item.quantity);
  if(quantity>10000)throw Error('Quantidade máxima atingida.');
  return items.map((i,k)=>k===index?{...i,quantity}:i);
}
export function liveCartView(){
  return '<section data-oc-page="carrinho" class="occart" hidden><div class="occart-summary"><div><small>Total estimado do carrinho</small><strong data-cart-total>R$ 0,00</strong><span data-cart-count>0 produtos</span></div><label>Orçamento (opcional)<input data-cart-budget type="number" min="0" max="100000" step="0.01" inputmode="decimal" placeholder="R$ 0,00"><span data-cart-balance></span></label></div><section class="ocp-panel occart-add"><header><span class="ocp-section-icon">🛒</span><div><h3>Adicionar produto</h3><p>Enquadre a etiqueta inteira, incluindo a descrição, o varejo e o código.</p></div></header><div class="occart-scan-actions"><button type="button" class="ocp-button ocp-button-primary" data-cart-camera>Escanear etiqueta</button><label class="ocp-button ocp-button-secondary occart-file">Ler foto da etiqueta<input data-cart-photo type="file" accept="image/*" capture="environment"></label></div><div class="occart-camera" data-cart-preview hidden><p class="occart-guide-hint">Mantenha a etiqueta inteira dentro da moldura, com a descrição, o preço e o código de barras nítidos.</p><div class="occart-video"><video playsinline muted aria-label="Imagem da câmera"></video><div class="occart-guide" data-cart-guide aria-hidden="true"><i></i><i></i><i></i><i></i></div></div><p class="occart-guide-note">Somente a área da moldura será lida. Você pode usar o celular em pé ou deitado.</p><div class="occart-scan-actions occart-camera-actions"><button type="button" class="ocp-button ocp-button-primary" data-cart-capture disabled>Capturar etiqueta</button><button type="button" class="ocp-button ocp-button-secondary" data-cart-torch hidden>Lanterna</button><button type="button" class="ocp-button ocp-button-secondary" data-cart-close-camera>Fechar</button></div></div><p data-cart-reading role="status" aria-live="polite" class="occart-reading"></p><form data-cart-form autocomplete="off"><div class="occart-code"><label>Código de barras (opcional)<input name="barcode" inputmode="numeric" maxlength="14" placeholder="Escaneie ou digite"></label><button type="button" data-cart-lookup class="ocp-button ocp-button-secondary">Buscar produto</button></div><label>Descrição<input name="name" required maxlength="180" placeholder="Nome do produto"></label><div class="occart-fields"><label>Preço unitário de varejo (R$)<input name="price" type="number" min="0" max="100000" step="0.01" inputmode="decimal" required placeholder="0,00"></label><label>Quantidade<input name="quantity" type="number" min="0.001" max="10000" step="0.001" inputmode="decimal" required value="1"></label><label>Unidade<select name="unit">'+units.map(u=>'<option>'+u+'</option>').join('')+'</select></label></div><small data-cart-source class="occart-source">Confira o preço de varejo da etiqueta.</small><div class="occart-scan-actions"><button class="ocp-button ocp-button-primary" type="submit">Adicionar ao carrinho</button><button class="ocp-button ocp-button-secondary" type="button" data-cart-add-next>Adicionar e escanear próximo</button></div></form></section><section class="ocp-panel occart-items"><header><div><h3>Itens no carrinho</h3><p>Ajuste quantidades e valores a qualquer momento.</p></div><button type="button" data-cart-clear class="ocp-button ocp-button-secondary">Esvaziar</button></header><div data-cart-items></div><p class="occart-foot">Estimativa: confirme o valor no caixa. Nenhuma despesa ou nota é registrada automaticamente. O carrinho fica salvo neste dispositivo.</p></section></section>';
}
function storageKey(mid){const uid=ApiService.currentUserId?.();return uid?'organiza-live-cart:'+encodeURIComponent(uid)+':'+encodeURIComponent(mid):null;}
function readDraft(key){
  try{if(!key)return {items:[],budget:null};const value=JSON.parse(localStorage.getItem(key)||'null');
    return {items:Array.isArray(value?.items)?value.items.slice(0,300).map(normalizeCartItem).filter(Boolean):[],budget:Number.isSafeInteger(value?.budget)&&value.budget>=0&&value.budget<=10000000?value.budget:null};
  }catch{return {items:[],budget:null};}
}
async function request(mid,path,options={}){
  const response=await fetch('/api/managements/'+encodeURIComponent(mid)+'/purchases/'+path,{...options,credentials:'same-origin',headers:{'X-Organiza-Request':'1',...(options.headers||{})}});
  const result=await response.json();if(!response.ok)throw Error(result.error||'Não foi possível consultar.');return result;
}
// Map the visible guide back to source pixels for a centered, object-fit:cover
// video. Recompute at capture time because rotation can change either size.
export function guideCrop(sourceWidth,sourceHeight,view,guide){
  if(![sourceWidth,sourceHeight,view?.left,view?.top,view?.width,view?.height,guide?.left,guide?.top,guide?.width,guide?.height].every(Number.isFinite)||sourceWidth<=0||sourceHeight<=0||view.width<=0||view.height<=0||guide.width<=0||guide.height<=0)throw Error('Aguarde a imagem da câmera ficar pronta.');
  const scale=Math.max(view.width/sourceWidth,view.height/sourceHeight);
  const imageLeft=view.left+(view.width-sourceWidth*scale)/2,imageTop=view.top+(view.height-sourceHeight*scale)/2;
  const left=Math.max(view.left,guide.left),top=Math.max(view.top,guide.top),right=Math.min(view.left+view.width,guide.left+guide.width),bottom=Math.min(view.top+view.height,guide.top+guide.height);
  if(right<=left||bottom<=top)throw Error('A moldura da etiqueta não está disponível.');
  const clamp=(n,max)=>Math.max(0,Math.min(max,n));
  const x=clamp(Math.floor((left-imageLeft)/scale),sourceWidth),y=clamp(Math.floor((top-imageTop)/scale),sourceHeight);
  const x2=clamp(Math.ceil((right-imageLeft)/scale),sourceWidth),y2=clamp(Math.ceil((bottom-imageTop)/scale),sourceHeight);
  if(x2<=x||y2<=y)throw Error('A moldura da etiqueta não está disponível.');
  return {x,y,width:x2-x,height:y2-y};
}
export function canvasImage(source,region=null){
  const width=source.videoWidth||source.naturalWidth||source.width,height=source.videoHeight||source.naturalHeight||source.height;
  if(!width||!height)throw Error('A imagem ainda não está pronta.');
  if(width*height>80_000_000)throw Error('Imagem muito grande.');
  const crop=region||{x:0,y:0,width,height};
  if(![crop.x,crop.y,crop.width,crop.height].every(Number.isFinite)||crop.x<0||crop.y<0||crop.width<=0||crop.height<=0||crop.x+crop.width>width||crop.y+crop.height>height)throw Error('Não foi possível recortar a etiqueta.');
  // Crop BEFORE scaling so the label keeps all the original camera pixels.
  const ratio=Math.min(1,2000/Math.max(crop.width,crop.height)),canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(crop.width*ratio));canvas.height=Math.max(1,Math.round(crop.height*ratio));
  canvas.getContext('2d').drawImage(source,crop.x,crop.y,crop.width,crop.height,0,0,canvas.width,canvas.height);
  return canvas;
}
async function photoCanvas(file){
  if(!file||file.size>30*1024*1024)throw Error('Escolha uma foto de até 30 MB.');
  if(typeof createImageBitmap==='function'){
    const bitmap=await createImageBitmap(file);try{return canvasImage(bitmap);}finally{bitmap.close();}
  }
  const url=URL.createObjectURL(file);try{const img=new Image();img.src=url;await img.decode();return canvasImage(img);}finally{URL.revokeObjectURL(url);}
}
async function nativeBarcode(canvas){
  try{
    if(!globalThis.BarcodeDetector)return '';
    const supported=await BarcodeDetector.getSupportedFormats(),formats=['ean_13','ean_8','upc_a','itf','code_128'].filter(f=>supported.includes(f));
    if(!formats.length)return '';
    const codes=[...new Set((await new BarcodeDetector({formats}).detect(canvas)).map(i=>i.rawValue).filter(gtinCode))];
    return codes.length===1?codes[0]:'';
  }catch{return '';}
}
export function bindLiveCart(root,mid,hideAmounts=false){
  const section=root.querySelector('[data-oc-page="carrinho"]');if(!section)return {stop(){}};
  const q=s=>section.querySelector(s),form=q('[data-cart-form]'),controls=form.elements,video=q('video'),preview=q('[data-cart-preview]'),guide=q('[data-cart-guide]'),capture=q('[data-cart-capture]'),torch=q('[data-cart-torch]'),readStatus=q('[data-cart-reading]'),sourceLabel=q('[data-cart-source]'),list=q('[data-cart-items]'),budgetInput=q('[data-cart-budget]');
  const key=storageKey(mid);let {items,budget}=readDraft(key),stream=null,epoch=0,controller=null,busy=false,source='manual',observer=null,visibleHandler=null,pageHandler=null,flash=false;
  const display=n=>hideAmounts?'••••':money(n);
  const active=()=>section.isConnected&&!section.hidden&&!document.hidden;
  const status=message=>{readStatus.textContent=message;};
  function save(){
    try{if(key)localStorage.setItem(key,JSON.stringify({items,budget}));}catch{status('Não foi possível salvar o rascunho neste dispositivo.');}
  }
  const sourceText=s=>({varejo:'Varejo lido na etiqueta — confira antes de adicionar.',etiqueta:'Preço sugerido pela foto — confira se é o varejo.',historico:'Preço anterior do seu histórico; pode estar desatualizado.',manual:'Preço informado manualmente.'}[s]||'Confira o preço de varejo.');
  function updateSummary(){
    const total=cartTotal(items);q('[data-cart-total]').textContent=display(total);
    q('[data-cart-count]').textContent=items.length+' '+(items.length===1?'produto':'produtos');
    const balance=q('[data-cart-balance]');balance.textContent=budget===null?'':(budget>=total?'Disponível: ':'Acima em: ')+display(Math.abs(budget-total));balance.classList.toggle('over',budget!==null&&total>budget);
  }
  function render(){
    list.innerHTML=items.length?items.map(i=>'<article class="occart-row" data-cart-id="'+esc(i.id)+'"><div class="occart-row-info"><strong>'+esc(i.name)+'</strong><small>'+esc(i.barcode||'Sem código')+' · '+esc(i.unit)+' · '+esc(i.source==='historico'?'Preço histórico':i.source==='varejo'?'Varejo':i.source==='etiqueta'?'Etiqueta':'Manual')+'</small></div><div class="occart-qty"><button type="button" data-cart-minus aria-label="Diminuir quantidade">−</button><input data-cart-qty type="number" min="0.001" max="10000" step="0.001" inputmode="decimal" aria-label="Quantidade de '+esc(i.name)+'" value="'+i.quantity+'"><button type="button" data-cart-plus aria-label="Aumentar quantidade">+</button></div><label class="occart-row-price">Valor unitário (R$)<input data-cart-price type="number" min="0" max="100000" step="0.01" inputmode="decimal" value="'+(hideAmounts?'':(i.priceCents/100).toFixed(2))+'" placeholder="'+(hideAmounts?'••••':'')+'"></label><strong data-cart-row-total>'+display(Math.round(i.quantity*i.priceCents))+'</strong><button type="button" data-cart-remove aria-label="Remover '+esc(i.name)+'">×</button></article>').join(''):'<div class="occart-empty">Seu carrinho está vazio. Leia a primeira etiqueta para começar.</div>';
    updateSummary();
  }
  function resetForm(){form.reset();controls.quantity.value='1';controls.unit.value='UN';source='manual';sourceLabel.textContent='Confira o preço de varejo da etiqueta.';status('');}
  function stopCamera(){
    capture.disabled=true;
    if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null;preview.hidden=true;torch.hidden=true;flash=false;torch.textContent='Lanterna';
    if(observer)observer.disconnect();observer=null;
    if(visibleHandler)document.removeEventListener('visibilitychange',visibleHandler);if(pageHandler)window.removeEventListener('pagehide',pageHandler);visibleHandler=pageHandler=null;
  }
  function stop(){epoch++;controller?.abort();controller=null;busy=false;stopCamera();setBusy(false);}
  function setBusy(value){busy=value;q('[data-cart-camera]').disabled=value;q('[data-cart-photo]').disabled=value;q('[data-cart-lookup]').disabled=value;q('[data-cart-add-next]').disabled=value;form.querySelector('button[type=submit]').disabled=value;for(const control of form.querySelectorAll('input,select'))control.disabled=value;}
  function updateCapture(){capture.disabled=!(stream&&active()&&video.readyState>=2&&video.videoWidth&&video.videoHeight);}
  video.addEventListener('loadeddata',updateCapture);video.addEventListener('playing',updateCapture);video.addEventListener('resize',updateCapture);video.addEventListener('emptied',updateCapture);
  async function startCamera(){
    if(busy||!active())return;stopCamera();const token=++epoch;status('Abrindo a câmera…');
    if(!navigator.mediaDevices?.getUserMedia){status('Câmera indisponível. Use "Ler foto da etiqueta" ou digite os dados.');return;}
    try{
      const incoming=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}}});
      if(token!==epoch||!active()){incoming.getTracks().forEach(t=>t.stop());return;}
      stream=incoming;video.srcObject=stream;preview.hidden=false;await video.play();
      if(token!==epoch){incoming.getTracks().forEach(t=>t.stop());return;}if(!active()){stopCamera();return;}
      const track=stream.getVideoTracks()[0],caps=track?.getCapabilities?.()||{};
      torch.hidden=!caps.torch;
      if(Array.isArray(caps.focusMode)&&caps.focusMode.includes('continuous'))track.applyConstraints({advanced:[{focusMode:'continuous'}]}).catch(()=>{});
      document.addEventListener('visibilitychange',visibleHandler=()=>{if(document.hidden)stop();});window.addEventListener('pagehide',pageHandler=stop);
      observer=new MutationObserver(()=>{if(!active())stop();});observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden']});
      updateCapture();status('Enquadre toda a etiqueta na moldura e aguarde o foco.');
    }catch{if(token===epoch){stopCamera();status('Não foi possível abrir a câmera. Use uma foto ou digite os dados.');}}
  }
  async function lookup(code,signal,fill=true){
    if(!gtinCode(code))throw Error('Código não reconhecido como GTIN. Você pode cadastrar manualmente.');
    const product=await request(mid,'cart-product?gtin='+encodeURIComponent(code),{signal});
    if(fill&&product){controls.name.value=product.name;controls.unit.value=units.includes(product.unit)?product.unit:'UN';controls.price.value=product.price.toFixed(2);source='historico';sourceLabel.textContent='Preço histórico: '+product.store+' · '+product.date.split('-').reverse().join('/')+'. Confira o valor atual.';}
    return product;
  }
  async function processCanvas(canvas){
    if(busy||!active())return;
    stopCamera();const token=++epoch;controller=new AbortController();const signal=controller.signal;setBusy(true);resetForm();status('Lendo o código e conferindo o preço da etiqueta…');
    let code='';
    try{
      code=await nativeBarcode(canvas);if(token!==epoch||!active())return;if(code)controls.barcode.value=code;
      const encode=quality=>new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Não foi possível preparar a foto.')),'image/jpeg',quality));
      let blob=await encode(.88);if(blob.size>2*1024*1024)blob=await encode(.70);
      if(token!==epoch||!active())return;
      const result=await request(mid,'cart-label',{method:'POST',headers:{'Content-Type':'image/jpeg','X-Organiza-Request':'1'},body:blob,signal});
      if(token!==epoch||!active())return;
      // Prefer checksum-validated decoded barcode; otherwise a checksum-validated printed code.
      if(!code&&result.barcode&&gtinCode(result.barcode))code=result.barcode;
      controls.barcode.value=code;controls.name.value=result.name||'';controls.price.value=result.price===null?'':Number(result.price).toFixed(2);source=result.priceSource||'manual';
      let historical=null;
      if(code){try{historical=await lookup(code,signal,false);}catch{}if(token!==epoch||!active())return;}
      if(historical){
        if(!controls.name.value)controls.name.value=historical.name;
        if(result.price===null&&!result.priceUncertain){controls.price.value=historical.price.toFixed(2);source='historico';}
        if(units.includes(historical.unit))controls.unit.value=historical.unit;
      }
      sourceLabel.textContent=source==='historico'&&historical?'Preço histórico: '+historical.store+' · '+historical.date.split('-').reverse().join('/')+'. Confira o preço atual.':sourceText(source);
      if(result.priceUncertain)sourceLabel.textContent='Preço não confirmado pela leitura. Informe o valor atual da etiqueta.';
      status(result.priceUncertain?'Não consegui validar o preço de varejo. Confira a etiqueta e digite o valor ou tente outra foto.':result.price===null?(result.hasWholesale?'Varejo não identificado. Digite o preço atual de varejo.':'Confira ou informe o preço da etiqueta.'):'Etiqueta lida. Confira descrição, preço e quantidade.');
    }catch(error){
      if(token===epoch&&active()){status(error.message||'Leitura indisponível. Preencha manualmente.');if(code)try{const product=await lookup(code,signal,false);if(product&&token===epoch&&active()){controls.name.value=product.name;controls.price.value=product.price.toFixed(2);source='historico';sourceLabel.textContent=sourceText(source);}}catch{}}
    }finally{if(token===epoch){controller=null;setBusy(false);}}
  }
  async function add(next=false){
    if(busy||!form.reportValidity())return;
    const price=cents(controls.price.value);if(price===null){status('Informe um preço válido.');return;}
    try{items=addCartItem(items,{name:controls.name.value,barcode:controls.barcode.value,quantity:controls.quantity.value,unit:controls.unit.value,priceCents:price,source});save();render();resetForm();status('Produto adicionado ao carrinho.');if(next)await startCamera();else controls.barcode.focus();}
    catch(e){status(e.message);}
  }
  q('[data-cart-camera]').onclick=startCamera;
  q('[data-cart-close-camera]').onclick=()=>{stop();status('Câmera fechada.');};
  torch.onclick=async()=>{try{const track=stream?.getVideoTracks()[0];if(!track)return;await track.applyConstraints({advanced:[{torch:!flash}]});flash=!flash;torch.textContent=flash?'Desligar lanterna':'Lanterna';}catch{status('Lanterna indisponível neste dispositivo.');}};
  capture.onclick=()=>{try{if(!stream||video.readyState<2)throw Error('Aguarde a imagem da câmera ficar pronta.');const region=guideCrop(video.videoWidth,video.videoHeight,video.getBoundingClientRect(),guide.getBoundingClientRect());processCanvas(canvasImage(video,region));}catch(e){status(e.message);}};
  q('[data-cart-photo]').onchange=async e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;const token=++epoch;stopCamera();try{const canvas=await photoCanvas(file);if(epoch===token&&active())await processCanvas(canvas);}catch(err){if(epoch===token&&active())status(err.message||'Não foi possível abrir a foto.');}};
  q('[data-cart-lookup]').onclick=async()=>{if(busy)return;const code=controls.barcode.value.trim();if(!code){status('Informe o código de barras.');return;}const token=++epoch;controller=new AbortController();setBusy(true);try{const p=await lookup(code,controller.signal,false);if(epoch!==token||!active())return;if(!p){status('Produto ainda não consta no seu histórico. Leia a etiqueta ou digite a descrição e o preço.');return;}controls.name.value=p.name;controls.unit.value=units.includes(p.unit)?p.unit:'UN';controls.price.value=p.price.toFixed(2);source='historico';sourceLabel.textContent='Preço histórico: '+p.store+' · '+p.date.split('-').reverse().join('/')+'. Confira o preço atual.';status('Produto encontrado no seu histórico.');}catch(e){if(epoch===token&&active())status(e.message);}finally{if(epoch===token){controller=null;setBusy(false);}}};
  controls.price.addEventListener('input',()=>{source='manual';sourceLabel.textContent=sourceText(source);});
  form.onsubmit=e=>{e.preventDefault();add(false);};q('[data-cart-add-next]').onclick=()=>add(true);
  budgetInput.value=budget===null?'':(budget/100).toFixed(2);
  budgetInput.onchange=()=>{budget=cents(budgetInput.value);save();updateSummary();};
  list.addEventListener('click',e=>{const row=e.target.closest('[data-cart-id]');if(!row)return;const i=items.find(x=>x.id===row.dataset.cartId);if(!i)return;
    if(e.target.closest('[data-cart-remove]'))items=items.filter(x=>x!==i);
    else if(e.target.closest('[data-cart-plus],[data-cart-minus]')){const step=(i.unit==='KG'||i.unit==='L')?0.1:1,dir=e.target.closest('[data-cart-plus]')?1:-1;i.quantity=Math.max(.001,Math.min(10000,roundQty(i.quantity+dir*step)));}
    else return;save();render();
  });
  list.addEventListener('change',e=>{const row=e.target.closest('[data-cart-id]');if(!row)return;const i=items.find(x=>x.id===row.dataset.cartId);if(!i)return;
    if(e.target.matches('[data-cart-qty]')){const qty=roundQty(Number(e.target.value));if(qty>0&&qty<=10000)i.quantity=qty;}
    if(e.target.matches('[data-cart-price]')){const p=cents(e.target.value);if(p!==null){i.priceCents=p;i.source='manual';}}
    save();render();
  });
  q('[data-cart-clear]').onclick=()=>{if(items.length&&confirm('Esvaziar o carrinho atual?')){items=[];save();render();status('Carrinho esvaziado.');}};
  render();return {stop};
}
