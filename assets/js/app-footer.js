// Shared footer: semantic release from package.json, exact deployed build from health.
export function formatRelease(info){
 if(!info||typeof info.version!=='string'||!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(info.version))return 'Versão indisponível';
 const revision=typeof info.revision==='string'?info.revision:'';
 return 'v'+info.version+(/^[a-f0-9]{40}$/i.test(revision)?' · build '+revision.slice(0,7):revision==='local'?' · local':revision==='bootstrap'?' · inicial':'');
}
// Enable only after a real public donation key has been supplied and approved.
const supportPix='';
let release=null,loading=null;
export function footerView(){
 return '<footer class="oc-app-footer"><div class="oc-footer-brand"><img src="/assets/icons/oc-mark.webp" width="30" height="30" alt=""><div><strong>Organiza Contas</strong><small>Seu dinheiro, organizado.</small></div></div><div class="oc-footer-support"><span class="oc-footer-heart" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/></svg></span><div><strong>Apoie este projeto</strong><small data-support-note>Colaboração via Pix em breve.</small></div><button type="button" class="oc-footer-copy" data-pix-copy hidden>Copiar chave Pix</button></div><div class="oc-footer-release"><small>Versão atual</small><span data-app-release aria-live="polite">Consultando versão…</span></div></footer>';
}
export function bindFooter(root=document){
 const footer=root.querySelector('.oc-app-footer');if(!footer)return;
 const target=footer.querySelector('[data-app-release]'),copy=footer.querySelector('[data-pix-copy]');
 if(supportPix){copy.hidden=false;footer.querySelector('[data-support-note]').textContent='Contribuição voluntária via Pix.';copy.onclick=async()=>{try{await navigator.clipboard.writeText(supportPix);footer.querySelector('[data-support-note]').textContent='Chave copiada. Confira o destinatário antes de transferir.';}catch{footer.querySelector('[data-support-note]').textContent='Não foi possível copiar a chave.';}};}
 if(release){target.textContent=formatRelease(release);return;}
 if(!loading)loading=fetch('/api/health',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(8000)}).then(async r=>{if(!r.ok)throw Error('health unavailable');const data=await r.json();if(!data.ok||formatRelease(data)==='Versão indisponível')throw Error('missing release');release=data;return data;}).catch(()=>null).finally(()=>{loading=null;});
 loading.then(data=>{if(target.isConnected)target.textContent=formatRelease(data);});
}
