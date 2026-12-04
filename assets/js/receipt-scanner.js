import { inspectBahiaQr } from './nfce-qr.js';

const svg=(p)=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+p+'</svg>';
const torchIcon=svg('<path d="M9 3h6v4l-2 3v10h-2V10L9 7zM9 7h6M4 3l2 2m12 0 2-2"/>');
const focusIcon=svg('<path d="M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4"/><circle cx="12" cy="12" r="3"/>');
export function scannerView(){return '<div class="oc-scanner" data-scanner hidden><div class="oc-scan-preview"><video playsinline muted></video><div class="oc-scan-guide" aria-hidden="true"><i></i><i></i><i></i><i></i></div></div><p data-scan-hint role="status">Centralize o QR Code e mantenha a nota firme.</p><div class="oc-scan-tools"><button type="button" class="ocp-button ocp-button-secondary" data-torch hidden aria-pressed="false">'+torchIcon+' Lanterna</button><button type="button" class="ocp-button ocp-button-secondary" data-focus hidden>'+focusIcon+' Focar</button><label data-zoom-wrap hidden>Zoom <output data-zoom-value></output><input data-zoom type="range" aria-label="Zoom da câmera"></label><button type="button" class="ocp-button ocp-button-secondary" data-stop>Fechar câmera</button></div><small data-capability-note></small></div>';}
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
async function nativeDetector(){
 try{const D=globalThis.BarcodeDetector;if(!D)return null;if(D.getSupportedFormats&&!(await D.getSupportedFormats()).includes('qr_code'))return null;return new D({formats:['qr_code']});}catch{return null;}
}
function canvasCodes(source,w,h,canvas,decoder,crop=false){
 if(!decoder||!w||!h)return [];
 const size=crop?Math.min(w,h)*0.76:0;
 const sw=crop?Math.round(size):w,sh=crop?Math.round(size):h,sx=crop?Math.round((w-sw)/2):0,sy=crop?Math.round((h-sh)/2):0;
 const ratio=Math.min(1,1000/Math.max(sw,sh));canvas.width=Math.max(1,Math.round(sw*ratio));canvas.height=Math.max(1,Math.round(sh*ratio));
 const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)return [];
 ctx.drawImage(source,sx,sy,sw,sh,0,0,canvas.width,canvas.height);
 const data=ctx.getImageData(0,0,canvas.width,canvas.height);const code=decoder(data.data,data.width,data.height,{inversionAttempts:'attemptBoth'});
 return code?[code.data]:[];
}
export async function scanReceiptPhoto(file){
 if(!file||file.size>15*1024*1024)throw Error('Selecione uma imagem de até 15 MB.');
 if(file.type&&!file.type.startsWith('image/'))throw Error('Selecione uma imagem.');
 let bitmap=null,source=null;
 try{
  if(typeof createImageBitmap==='function'){try{bitmap=await createImageBitmap(file);source=bitmap;}catch{}}
  if(!source){const dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('Não foi possível ler a imagem.'));reader.readAsDataURL(file);});source=new Image();source.src=dataUrl;await source.decode();}
  const detector=await nativeDetector();
  if(detector){try{const found=pickReceipt(await detector.detect(source));if(found)return found;}catch{}}
  const decoder=await fallbackDecoder(),canvas=document.createElement('canvas'),w=source.width||source.naturalWidth,h=source.height||source.naturalHeight;
  return pickReceipt(canvasCodes(source,w,h,canvas,decoder))||pickReceipt(canvasCodes(source,w,h,canvas,decoder,true));
 }finally{bitmap?.close();}
}
export function bindReceiptScanner(root,{onResult,onStatus,isActive}){
 const panel=root.querySelector('[data-scanner]');if(!panel)return {stop(){}};
 const q=s=>panel.querySelector(s),video=q('video'),hint=q('[data-scan-hint]'),startBtn=root.querySelector('[data-scan]'),torch=q('[data-torch]'),focus=q('[data-focus]'),zoom=q('[data-zoom]'),zoomWrap=q('[data-zoom-wrap]'),note=q('[data-capability-note]');
 let stream=null,track=null,token=0,timer=0,starting=false,observer=null,settings={},queue=Promise.resolve();
 const canvas=document.createElement('canvas');
 function stop(){
  token++;clearTimeout(timer);timer=0;starting=false;observer?.disconnect();observer=null;
  document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',stop);
  stream?.getTracks().forEach(t=>t.stop());stream=null;track=null;video.srcObject=null;panel.hidden=true;
  startBtn.disabled=false;startBtn.setAttribute('aria-expanded','false');startBtn.textContent='Escanear QR Code';
  torch.hidden=true;focus.hidden=true;zoomWrap.hidden=true;torch.setAttribute('aria-pressed','false');settings={};queue=Promise.resolve();
 }
 function visibility(){if(document.hidden)stop();}
 function apply(patch){
  const t=track,session=token;if(!t)return Promise.resolve(false);
  queue=queue.catch(()=>{}).then(async()=>{if(session!==token||t!==track)return false;const next={...settings,...patch};
   try{await t.applyConstraints({advanced:[next]});if(session!==token)return false;settings=next;return true;}catch{return false;}
  });return queue;
 }
 async function start(){
  if(starting||stream){stop();return;}
  if(!navigator.mediaDevices?.getUserMedia){onStatus('Câmera indisponível. Use HTTPS, autorize a câmera ou envie uma foto.');return;}
  const session=++token;starting=true;panel.hidden=false;startBtn.setAttribute('aria-expanded','true');startBtn.textContent='Cancelar escaneamento';hint.textContent='Abrindo câmera traseira...';note.textContent='';
  document.addEventListener('visibilitychange',visibility);window.addEventListener('pagehide',stop);
  observer=new MutationObserver(()=>{if(!root.isConnected||!isActive())stop();});observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','open']});
  try{
   const detector=await nativeDetector();let decoder=null;
   const decoding=fallbackDecoder().then(d=>decoder=d).catch(()=>null);
   let incoming;try{incoming=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080},zoom:true}});}
   catch(e){if(e.name==='NotAllowedError'||e.name==='NotReadableError'||session!==token)throw e;incoming=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'}}});}
   if(session!==token||!root.isConnected||!isActive()){incoming.getTracks().forEach(t=>t.stop());return;}
   stream=incoming;track=stream.getVideoTracks()[0];video.srcObject=stream;await video.play();if(session!==token)return;
   track.addEventListener('ended',()=>{if(session===token){stop();onStatus('A câmera foi desconectada. Abra o leitor novamente.');}});
   const opts=cameraOptions(track.getCapabilities?.()||{});torch.hidden=!opts.torch;focus.hidden=!opts.focus;zoomWrap.hidden=!opts.zoom;
   if(opts.zoom){zoom.min=opts.zoom.min;zoom.max=opts.zoom.max;zoom.step=opts.zoom.step;zoom.value=track.getSettings?.().zoom??opts.zoom.min;q('[data-zoom-value]').textContent=Number(zoom.value).toFixed(1)+'×';}
   if(opts.focus==='continuous')await apply({focusMode:'continuous'});
   if(session!==token)return;
   torch.onclick=async()=>{const enabled=torch.getAttribute('aria-pressed')!=='true';if(await apply({torch:enabled})){const actual=track?.getSettings?.().torch;torch.setAttribute('aria-pressed',String(typeof actual==='boolean'?actual:enabled));hint.textContent=enabled?'Lanterna solicitada. Evite reflexos no papel.':'Centralize o QR Code na moldura.';}else hint.textContent='Não foi possível alterar a lanterna neste aparelho.';};
   focus.onclick=async()=>{if(opts.focus==='continuous'){if(Array.isArray(track?.getCapabilities?.().focusMode)&&track.getCapabilities().focusMode.includes('single-shot'))await apply({focusMode:'single-shot'});await apply({focusMode:'continuous'});}else await apply({focusMode:'single-shot'});if(session===token)hint.textContent='Aproxime ou afaste um pouco a nota e aguarde o foco.';};
   zoom.oninput=()=>{q('[data-zoom-value]').textContent=Number(zoom.value).toFixed(1)+'×';};zoom.onchange=async()=>{if(!await apply({zoom:Number(zoom.value)}))hint.textContent='Zoom não disponível nesta câmera.';};
   note.textContent=opts.torch||opts.focus||opts.zoom?'Controles disponíveis conforme a câmera.':'A câmera não disponibilizou controles de lanterna, foco ou zoom.';
   starting=false;hint.textContent='Centralize o QR Code. Mantenha a nota firme e evite reflexos.';
   if(!detector&&!await decoding){stop();onStatus('Não foi possível carregar o leitor QR. Tente novamente ou importe XML.');return;}
   let attempts=0;
   async function tick(){
    if(session!==token||!isActive()||!root.isConnected){if(session===token)stop();return;}
    let found=null;
    if(video.readyState>=2&&video.videoWidth){
     if(detector){try{found=pickReceipt(await detector.detect(video));}catch{}}
     if(session!==token)return;
     if(!found&&decoder){try{found=pickReceipt(canvasCodes(video,video.videoWidth,video.videoHeight,canvas,decoder,attempts%2===0));}catch{}}
     if(found){stop();onResult(found);return;}
     attempts++;if(attempts===20)hint.textContent='Ainda procurando. Aumente a iluminação, ajuste a distância ou experimente o zoom.';
    }
    if(session===token)timer=setTimeout(tick,240);
   }
   tick();
  }catch(e){if(session!==token)return;stop();onStatus(e.name==='NotAllowedError'?'Permissão de câmera negada. Autorize nas configurações do navegador.':e.name==='NotReadableError'?'A câmera está em uso ou indisponível. Feche outros aplicativos.':'Não foi possível abrir a câmera. Tente a foto do QR Code.');}
 }
 startBtn.onclick=start;q('[data-stop]').onclick=stop;video.onclick=()=>{if(!focus.hidden)focus.click();};
 return {stop};
}
