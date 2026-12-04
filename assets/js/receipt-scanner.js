import { inspectBahiaQr } from './nfce-qr.js';

const svg=(p)=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+p+'</svg>';
const torchIcon=svg('<path d="M9 3h6v4l-2 3v10h-2V10L9 7zM9 7h6M4 3l2 2m12 0 2-2"/>');
const focusIcon=svg('<path d="M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4"/><circle cx="12" cy="12" r="3"/>');
export function scannerView(){return '<div class="oc-scanner" data-scanner hidden><div class="oc-scan-preview"><video playsinline muted></video><div class="oc-scan-guide" aria-hidden="true"><i></i><i></i><i></i><i></i></div></div><p data-scan-hint role="status">Centralize o QR Code e mantenha a nota firme.</p><div class="oc-scan-tools"><button type="button" class="ocp-button ocp-button-secondary" data-torch hidden aria-pressed="false">'+torchIcon+' Lanterna</button><button type="button" class="ocp-button ocp-button-secondary" data-focus hidden>'+focusIcon+' Focar</button><label data-zoom-wrap hidden>Zoom <output data-zoom-value></output><input data-zoom type="range" aria-label="Zoom da câmera"></label><button type="button" class="ocp-button ocp-button-secondary" data-capture>Ler quadro atual</button><button type="button" class="ocp-button ocp-button-secondary" data-switch hidden>Trocar câmera</button><button type="button" class="ocp-button ocp-button-secondary" data-stop>Fechar câmera</button></div><small data-capability-note></small><small data-scan-diagnostics aria-live="off"></small></div>';}
export function decodedReceipt(codes){
 const raw=codes.map(c=>typeof c==='string'?c:c?.rawValue).find(s=>typeof s==='string'&&s.trim());
 if(!raw)return null;
 const valid=pickReceipt(codes);if(valid)return valid;
 return {raw,info:inspectBahiaQr(raw)};
}
export function pickReceipt(codes){
 const valid=codes.map(c=>typeof c==='string'?c:c?.rawValue).filter(s=>typeof s==='string').map(raw=>({raw,info:inspectBahiaQr(raw)})).filter(c=>c.info.key);
 return valid.find(c=>c.info.url)||valid[0]||null;
}
export function cameraOptions(caps={}){
 const modes=Array.isArray(caps.focusMode)?caps.focusMode:[];
 const z=caps.zoom;
 return {torch:caps.torch===true||(Array.isArray(caps.torch)&&caps.torch.includes(true)),focus:modes.includes('continuous')?'continuous':modes.includes('single-shot')?'single-shot':null,zoom:z&&Number.isFinite(z.min)&&Number.isFinite(z.max)&&z.max>z.min?{min:z.min,max:z.max,step:Number.isFinite(z.step)&&z.step>0?z.step:0.1}:null};
}
let decoderPromise;
async function fallbackDecoder(){
 if(typeof globalThis.jsQR==='function')return globalThis.jsQR;
 if(!decoderPromise)decoderPromise=import('./vendor/jsQR.js').then(()=>{if(typeof globalThis.jsQR!=='function')throw Error('Decodificador QR indisponível.');return globalThis.jsQR;}).catch(e=>{decoderPromise=null;throw e;});
 return decoderPromise;
}
async function detectWithDeadline(detector,source){
 let timer;try{return await Promise.race([detector.detect(source),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('native timeout')),1200);})]);}finally{clearTimeout(timer);}
}
async function nativeDetector(){
 try{const D=globalThis.BarcodeDetector;if(!D)return null;if(D.getSupportedFormats){let timer;try{const formats=await Promise.race([D.getSupportedFormats(),new Promise(resolve=>{timer=setTimeout(()=>resolve([]),1000);})]);if(!formats.includes('qr_code'))return null;}finally{clearTimeout(timer);}}return new D({formats:['qr_code']});}catch{return null;}
}
// Scan overlapping sections of the original photograph, not only its center.
export function photoRegions(w,h){
 if(!Number.isFinite(w)||!Number.isFinite(h)||w<=0||h<=0)return [];
 const result=[{x:0,y:0,w,h}],seen=new Set(['0,0,'+w+','+h]);
 for(const fraction of [0.65,0.38]){
  const size=Math.max(1,Math.round(Math.min(w,h)*fraction));
  const countX=Math.min(4,Math.max(1,Math.ceil((w-size)/(size*.65))+1));
  const countY=Math.min(8,Math.max(1,Math.ceil((h-size)/(size*.65))+1));
  // Transpose the limits for landscape photos to cover long receipts in either orientation.
  const nx=w>h?countY:countX,ny=w>h?countX:countY;
  const xs=Array.from({length:nx},(_,i)=>Math.round(nx===1?(w-size)/2:i*(w-size)/(nx-1)));
  const ys=Array.from({length:ny},(_,i)=>Math.round(ny===1?(h-size)/2:i*(h-size)/(ny-1)));
  for(const y of ys)for(const x of xs){const key=[x,y,size,size].join(',');if(!seen.has(key)){seen.add(key);result.push({x,y,w:size,h:size});}}
 }
 return result.slice(0,65);
}
export function canvasCodes(source,w,h,canvas,decoder,crop=false){
 if(!decoder||!w||!h)return [];
 const size=Math.round(Math.min(w,h)*0.85);
 const region=typeof crop==='object'?crop:crop?{x:Math.round((w-size)/2),y:Math.round((h-size)/2),w:size,h:size}:{x:0,y:0,w,h};
 const {x:sx,y:sy,w:sw,h:sh}=region;
 const ratio=Math.min(1,1800/Math.max(sw,sh));canvas.width=Math.max(1,Math.round(sw*ratio));canvas.height=Math.max(1,Math.round(sh*ratio));
 const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)return [];
 ctx.drawImage(source,sx,sy,sw,sh,0,0,canvas.width,canvas.height);
 const data=ctx.getImageData(0,0,canvas.width,canvas.height);const code=decoder(data.data,data.width,data.height,{inversionAttempts:'attemptBoth'});
 return code?[code.data]:[];
}
export async function scanPhotoRegions(source,w,h,canvas,decoder,{onProgress=()=>{},isActive=()=>true}={}){
 let observed=null;const regions=photoRegions(w,h);
 for(let i=0;i<regions.length;i++){
  if(!isActive())return null;
  const found=decodedReceipt(canvasCodes(source,w,h,canvas,decoder,regions[i]));
  if(found?.info.key)return found;
  if(found&&!observed)observed=found;
  onProgress(i+1,regions.length);
  // Let the browser paint the progress and remain responsive.
  if(i%2===0)await new Promise(resolve=>setTimeout(resolve,0));
 }
 return observed;
}
export async function scanReceiptPhoto(file,options={}){
 if(!file||file.size>15*1024*1024)throw Error('Selecione uma imagem de até 15 MB.');
 if(file.type&&!file.type.startsWith('image/'))throw Error('Selecione uma imagem.');
 let bitmap=null,source=null;
 try{
  if(typeof createImageBitmap==='function'){try{bitmap=await createImageBitmap(file);source=bitmap;}catch{}}
  if(!source){const dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('Não foi possível ler a imagem.'));reader.readAsDataURL(file);});source=new Image();source.src=dataUrl;await source.decode();}
  const detector=await nativeDetector();
  let observed=null;if(detector){try{observed=decodedReceipt(await detectWithDeadline(detector,source));if(observed?.info.key)return observed;}catch{}}
  let decoder;try{decoder=await fallbackDecoder();}catch(e){if(observed)return observed;throw e;}const canvas=document.createElement('canvas'),w=source.width||source.naturalWidth,h=source.height||source.naturalHeight;
  const found=await scanPhotoRegions(source,w,h,canvas,decoder,options);return found||observed;
 }finally{bitmap?.close();}
}
export function bindReceiptScanner(root,{onResult,onStatus,isActive}){
 const panel=root.querySelector('[data-scanner]');if(!panel)return {stop(){}};
 const q=s=>panel.querySelector(s),video=q('video'),hint=q('[data-scan-hint]'),startBtn=root.querySelector('[data-scan]'),torch=q('[data-torch]'),focus=q('[data-focus]'),zoom=q('[data-zoom]'),zoomWrap=q('[data-zoom-wrap]'),note=q('[data-capability-note]'),diagnostics=q('[data-scan-diagnostics]'),capture=q('[data-capture]'),switchBtn=q('[data-switch]');
 let stream=null,track=null,token=0,timer=0,starting=false,observer=null,settings={},queue=Promise.resolve();
 const canvas=document.createElement('canvas');let cameraIds=[],selectedCamera='',lastRead=null,decoder=null,detector=null,reading=false;
 function stop(){
  token++;clearTimeout(timer);timer=0;starting=false;observer?.disconnect();observer=null;
  document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',stop);
  stream?.getTracks().forEach(t=>t.stop());stream=null;track=null;video.srcObject=null;panel.hidden=true;
  startBtn.disabled=false;startBtn.setAttribute('aria-expanded','false');startBtn.textContent='Escanear QR Code';
  torch.hidden=true;focus.hidden=true;zoomWrap.hidden=true;torch.setAttribute('aria-pressed','false');settings={};queue=Promise.resolve();reading=false;switchBtn.hidden=true;capture.disabled=true;
 }
 function visibility(){if(document.hidden&&stream)stop();}
 function apply(patch){
  const t=track,session=token;if(!t)return Promise.resolve(false);
  queue=queue.catch(()=>{}).then(async()=>{if(session!==token||t!==track)return false;const next={...settings,...patch};
   try{const strict=Object.fromEntries(Object.entries(next).map(([key,value])=>[key,key==='pointsOfInterest'?value:{exact:value}]));await t.applyConstraints(strict);if(session!==token)return false;settings=next;return true;}catch{try{await t.applyConstraints({advanced:[next]});if(session!==token)return false;settings=next;return true;}catch{return false;}}
  });return queue;
 }
 async function start(){
  if(starting||stream){stop();return;}
  if(!navigator.mediaDevices?.getUserMedia){onStatus('Câmera indisponível. Use HTTPS, autorize a câmera ou envie uma foto.');return;}
  const session=++token;starting=true;lastRead=null;decoder=null;detector=null;reading=false;capture.disabled=true;diagnostics.textContent='';panel.hidden=false;startBtn.setAttribute('aria-expanded','true');startBtn.textContent='Cancelar escaneamento';hint.textContent='Abrindo câmera traseira...';note.textContent='';
  document.addEventListener('visibilitychange',visibility);window.addEventListener('pagehide',stop);
  observer=new MutationObserver(()=>{if(!root.isConnected||!isActive())stop();});observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','open']});
  try{
   const decoding=fallbackDecoder().then(d=>{if(session===token)decoder=d;return d;}).catch(()=>null);
   const native=nativeDetector().then(d=>{if(session===token)detector=d;return d;});
   let incoming;try{incoming=await navigator.mediaDevices.getUserMedia({audio:false,video:{...(selectedCamera?{deviceId:{exact:selectedCamera}}:{facingMode:{ideal:'environment'}}),width:{ideal:1280},height:{ideal:720}}});}
   catch(e){if(e.name==='NotAllowedError'||e.name==='NotReadableError'||session!==token)throw e;incoming=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'}}});}
   if(session!==token||!root.isConnected||!isActive()||document.hidden){if(session===token)stop();incoming.getTracks().forEach(t=>t.stop());return;}
   stream=incoming;track=stream.getVideoTracks()[0];video.srcObject=stream;await video.play();if(session!==token)return;
   track.addEventListener('ended',()=>{if(session===token){stop();onStatus('A câmera foi desconectada. Abra o leitor novamente.');}});
   try{const devices=await navigator.mediaDevices.enumerateDevices();cameraIds=devices.filter(d=>d.kind==='videoinput'&&d.deviceId).map(d=>d.deviceId);selectedCamera=track.getSettings?.().deviceId||selectedCamera;switchBtn.hidden=cameraIds.length<2;}catch{}if(session!==token)return;
   const opts=cameraOptions(track.getCapabilities?.()||{});torch.hidden=!opts.torch;focus.hidden=!opts.focus;zoomWrap.hidden=!opts.zoom;
   if(opts.zoom){zoom.min=opts.zoom.min;zoom.max=opts.zoom.max;zoom.step=opts.zoom.step;zoom.value=track.getSettings?.().zoom??opts.zoom.min;q('[data-zoom-value]').textContent=Number(zoom.value).toFixed(1)+'×';}
   if(opts.focus==='continuous')await apply({focusMode:'continuous'});else if(opts.focus==='single-shot')await apply({focusMode:'single-shot'});
   if(session!==token)return;
   torch.onclick=async()=>{const enabled=torch.getAttribute('aria-pressed')!=='true';if(await apply({torch:enabled})){const actual=track?.getSettings?.().torch;torch.setAttribute('aria-pressed',String(typeof actual==='boolean'?actual:enabled));hint.textContent=enabled?'Lanterna solicitada. Evite reflexos no papel.':'Centralize o QR Code na moldura.';}else{hint.textContent='Não foi possível alterar a lanterna neste aparelho.';onStatus(hint.textContent,'warning');}};
   async function refocus(point){
    if(session!==token)return;
    if(!opts.focus){onStatus('Esta câmera não oferece controle de foco ao navegador. Experimente trocar de câmera ou usar a fotografia.','warning');return;}
    hint.textContent='Solicitando foco à câmera…';
    const caps=track?.getCapabilities?.()||{};
    const modes=Array.isArray(caps.focusMode)?caps.focusMode:[];
    const target=point&&caps.pointsOfInterest?{pointsOfInterest:[point]}:{};
    let ok=false;
    if(modes.includes('single-shot')){
     ok=await apply({...target,focusMode:'single-shot'});
     // Allow the lens to settle before restoring continuous focus.
     await new Promise(resolve=>setTimeout(resolve,650));
     if(session!==token)return;
     if(modes.includes('continuous'))ok=(await apply({focusMode:'continuous'}))||ok;
    }else ok=await apply({...target,focusMode:opts.focus});
    if(session!==token)return;
    const actual=track?.getSettings?.().focusMode;
    hint.textContent=ok?'Foco solicitado. Mantenha a nota firme.':'Não foi possível ajustar o foco.';
    onStatus(ok?(actual?'Modo de foco: '+actual+'. Mantenha a nota firme.':'Foco solicitado; a câmera não informa a confirmação do ajuste.'):'Não foi possível ajustar o foco nesta câmera. Experimente trocar de câmera.',ok?'info':'warning');
   }
   focus.hidden=false;focus.onclick=()=>refocus();
   video.onclick=e=>{const rect=video.getBoundingClientRect();refocus({x:Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width)),y:Math.max(0,Math.min(1,(e.clientY-rect.top)/rect.height))});};
   zoom.oninput=()=>{q('[data-zoom-value]').textContent=Number(zoom.value).toFixed(1)+'×';};zoom.onchange=async()=>{if(!await apply({zoom:Number(zoom.value)})){hint.textContent='Zoom não disponível nesta câmera.';onStatus(hint.textContent,'warning');}};
   note.textContent=opts.torch||opts.focus||opts.zoom?'Controles disponíveis conforme a câmera.':'A câmera não disponibilizou controles de lanterna, foco ou zoom.';
   starting=false;hint.textContent='Centralize o QR Code. Mantenha a nota firme e evite reflexos.';
   await Promise.all([native,decoding]);if(session!==token)return;capture.disabled=false;
   if(!detector&&!decoder){stop();onStatus('Não foi possível carregar o leitor QR. Tente novamente ou importe XML.');return;}
   let attempts=0,manualRequested=false;
   async function readFrame(manual=false){
    if(reading||session!==token||video.readyState<2||!video.videoWidth)return false;
    reading=true;
    try{
     let results=[];
     if(detector){try{results=await detectWithDeadline(detector,video);}catch{detector=null;}}
     if(session!==token)return false;
     let found=decodedReceipt(results);
     if(!found?.info.key&&decoder){
      try{const local=decodedReceipt(canvasCodes(video,video.videoWidth,video.videoHeight,canvas,decoder,attempts%2===0));if(local?.info.key||!found)found=local||found;}catch{}
      if(manual&&!found?.info.key){try{const other=decodedReceipt(canvasCodes(video,video.videoWidth,video.videoHeight,canvas,decoder,attempts%2!==0));if(other?.info.key||!found)found=other||found;}catch{}}
     }
     if(session!==token)return false;
     attempts++;
     diagnostics.textContent=video.videoWidth+' × '+video.videoHeight+' · '+[detector?'Nativo':'',decoder?'jsQR':''].filter(Boolean).join(' + ')+' · '+attempts+' leituras';
     if(found?.info.key){stop();onResult(found);return true;}
     if(found){const fresh=lastRead?.raw!==found.raw;lastRead=found;if(fresh&&!manual)onStatus('QR identificado, mas não reconhecido como NFC-e da Bahia.','warning');hint.textContent='QR identificado, mas não reconhecido como NFC-e da Bahia. Posicione o código da nota ou toque em Ler quadro atual.';if(manual){stop();onResult(found);return true;}}
     else if(manual&&lastRead){const previous=lastRead;stop();onResult(previous);return true;}
     else if(manual||attempts%20===0){hint.textContent='Nenhum código lido. Ajuste a distância, a luz ou troque de câmera.';if(manual||attempts===20)onStatus(hint.textContent,'warning');}
     return false;
    }finally{if(session===token)reading=false;}
   }
   capture.onclick=()=>{manualRequested=true;hint.textContent='Analisando o próximo quadro…';};
   switchBtn.onclick=()=>{const next=cameraIds[(cameraIds.indexOf(selectedCamera)+1)%cameraIds.length];stop();selectedCamera=next;start();};
   async function tick(){
    if(session!==token||!isActive()||!root.isConnected){if(session===token)stop();return;}
    const manual=manualRequested;manualRequested=false;await readFrame(manual);
    if(session===token)timer=setTimeout(tick,200);
   }
   tick();
  }catch(e){if(session!==token)return;stop();onStatus(e.name==='NotAllowedError'?'Permissão de câmera negada. Autorize nas configurações do navegador.':e.name==='NotReadableError'?'A câmera está em uso ou indisponível. Feche outros aplicativos.':'Não foi possível abrir a câmera. Tente a foto do QR Code.');}
 }
 startBtn.onclick=start;q('[data-stop]').onclick=stop;
 return {stop};
}
