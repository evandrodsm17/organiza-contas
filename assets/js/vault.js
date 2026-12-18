import {ApiService} from './api-service.js';
import {CATEGORIES,createVault,unlockVault,recoverVault,saveVault,generatePassword,validateEnvelope} from './vault-crypto.js';

let dispose=()=>{};
export function resetVaultSession(){dispose();dispose=()=>{};}
export function vaultView(){
  return '<section class="oc-vault" id="vaultModule"><header class="vault-hero"><div><span class="vault-beta">BETA · TESTES</span><h2>Organiza <em>Senhas</em></h2><p>Seu cofre pessoal de acessos e credenciais.</p></div><img src="/assets/icons/organiza-vault.webp" alt="" width="160" height="160"></header><div class="vault-warning">Versão experimental. Use somente credenciais fictícias até a revisão de segurança.</div><div class="vault-panel" data-vault-content aria-live="polite">Carregando cofre…</div></section>';
}
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
const button=(label,action,cls='vault-soft')=>{const b=node('button',label,cls);b.type='button';b.onclick=action;return b;};
const input=(type,value='',max=1024)=>{
  const e=document.createElement('input');e.type=type;e.value=value;e.maxLength=max;e.autocomplete='off';e.spellcheck=false;e.autocapitalize='off';return e;
};
// A vault editor is not a site login form. Avoid native form submissions, which
// can trigger browser password managers; keep validation and keyboard submission.
function vaultForm(label){
  const form=node('div',undefined,'vault-form');
  form.dataset.vaultForm='';
  form.setAttribute('role','form');form.setAttribute('aria-label',label);
  return form;
}
function bindVaultForm(form,submit,action){
  submit.type='button';
  const activate=()=>{
    if(submit.disabled)return;
    for(const control of form.querySelectorAll('input,select,textarea'))if(!control.reportValidity())return;
    return action();
  };
  submit.onclick=activate;
  form.addEventListener('keydown',event=>{
    if(event.key==='Enter'&&!event.isComposing&&event.target.tagName==='INPUT'&&event.target.type!=='checkbox'){
      event.preventDefault();activate();
    }
  });
}
const field=(label,control)=>{const l=node('label',undefined,'vault-field');l.append(node('span',label),control);return l;};
const empty=(target)=>{for(const el of target.querySelectorAll('input,textarea'))el.value='';target.replaceChildren();};
const fixedMessage='Não foi possível desbloquear. Confira a senha ou chave de recuperação e a integridade do cofre.';
export function bindVault(root,uid,toast){
  resetVaultSession();
  const content=root.querySelector('[data-vault-content]'); if(!content)return;
  let envelope=null,key=null,items=[],timer=null,epoch=0,alive=true,busy=false,query='',category='',favoriteOnly=false;
  let listArea=null;
  const active=n=>alive&&epoch===n&&content.isConnected;
  const status=message=>{const target=content.querySelector('[data-vault-status]');if(target)target.textContent=message;};
  const resetTimer=()=>{clearTimeout(timer);timer=null;if(key||content.querySelector('[data-vault-form],[data-recovery-code]'))timer=setTimeout(()=>lock('Bloqueado por inatividade.'),120000);};
  function wipe(){epoch++;clearTimeout(timer);timer=null;key=null;items=[];busy=false;query='';category='';favoriteOnly=false;listArea=null;empty(content);}
  function lock(message='Cofre bloqueado.'){
    if(!alive)return;
    wipe();envelope=null;
    locked(message);
    // No background fetch or decrypted state after a lock.
  }
  const hide=()=>{if(document.visibilityState==='hidden')lock();};
  // Browser chrome (including password-save prompts) may blur the window without
  // hiding the page. That alone must not discard the current editor.
  const pageHide=()=>lock();
  const activity=()=>resetTimer();
  document.addEventListener('visibilitychange',hide);
  window.addEventListener('pagehide',pageHide);
  content.addEventListener('pointerdown',activity);content.addEventListener('keydown',activity);content.addEventListener('input',activity);
  dispose=()=>{alive=false;wipe();envelope=null;document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',pageHide);content.removeEventListener('pointerdown',activity);content.removeEventListener('keydown',activity);content.removeEventListener('input',activity);};
  function heading(title,subtitle){content.append(node('h3',title),node('p',subtitle,'vault-muted'));}
  function message(){const t=node('p','','vault-status');t.dataset.vaultStatus='';t.setAttribute('role','status');content.append(t);}
  function locked(reason=''){
    empty(content);heading('Cofre bloqueado','Abra seu cofre com a senha mestra exclusiva.');if(reason)content.append(node('p',reason,'vault-muted'));
    content.append(button('Abrir cofre',load,'vault-primary'));message();
  }
  async function load(){
    if(busy)return;busy=true;const n=epoch;status('Carregando…');
    try {
      const result=await ApiService.vaultGet();
      if(!active(n))return;
      envelope=result?validateEnvelope(result):null;
      showAuth(envelope?'unlock':'create');
    }catch{if(active(n))status('Não foi possível carregar o cofre. Tente novamente.');}
    finally{if(active(n))busy=false;}
  }
  function authForm(mode){
    const form=vaultForm('Acesso ao cofre');
    const secret=input('password');secret.required=true;secret.autocomplete=mode==='unlock'?'off':'new-password';
    const code=mode==='recover'?input('password','',60):null;
    if(code){code.required=true;form.append(field('Chave de recuperação',code));}
    form.append(field(mode==='unlock'?'Senha mestra':'Nova senha mestra',secret));
    const confirm=mode==='unlock'?null:input('password');if(confirm){confirm.required=true;confirm.autocomplete='new-password';form.append(field('Confirme a senha mestra',confirm));}
    const submit=node('button',mode==='unlock'?'Desbloquear':mode==='create'?'Criar cofre':'Redefinir senha mestra','vault-primary');form.append(submit);
    bindVaultForm(form,submit,async()=>{
      if(busy)return;
      if(confirm&&secret.value!==confirm.value){status('As senhas não coincidem.');return;}
      const password=secret.value,recovery=code?.value;secret.value='';if(confirm)confirm.value='';if(code)code.value='';
      busy=true;submit.disabled=true;const n=epoch;status('Processando criptografia…');
      try{
        if(mode==='create'){
          const result=await createVault(uid,password);if(!active(n))return;
          confirmRecovery(result);return;
        }
        if(mode==='recover'){
          const result=await recoverVault(uid,envelope,recovery,password);if(!active(n))return;
          await ApiService.vaultSave(result.envelope);if(!active(n))return;
          envelope=result.envelope;key=result.key;items=result.items;showList();toast('Senha mestra redefinida.');
        }else{
          const result=await unlockVault(uid,envelope,password);if(!active(n))return;
          key=result.key;items=result.items;showList();
        }
      }catch{if(active(n))status(mode==='create'?'Não foi possível criar. Use uma frase-senha exclusiva de pelo menos 16 caracteres.':fixedMessage);}
      finally{if(active(n)){busy=false;submit.disabled=false;}}
    });
    return form;
  }
  function showAuth(mode){
    empty(content);heading(mode==='create'?'Crie seu cofre':mode==='recover'?'Recuperação de acesso':'Desbloquear cofre',
      mode==='create'?'Crie uma frase-senha exclusiva com pelo menos 16 caracteres. Não use a senha de login.':mode==='recover'?'Use a chave guardada na criação do cofre e escolha uma nova senha mestra.':'A senha mestra não é enviada ao servidor.');
    content.append(authForm(mode),button('Bloquear',()=>lock(),'vault-soft'));message();
    if(mode==='unlock')content.append(button('Esqueci a senha mestra',()=>{if(!busy)showAuth('recover');}));
    if(mode==='recover')content.append(button('Voltar ao desbloqueio',()=>{if(!busy)showAuth('unlock');}));
    if(envelope)content.append(button('Exportar backup criptografado',()=>downloadBackup()));
    resetTimer();
  }
  function confirmRecovery(result){
    empty(content);heading('Guarde sua chave de recuperação','Ela é exibida somente agora. Sem a senha mestra e sem esta chave, não será possível recuperar o cofre.');
    const code=node('code',result.recoveryCode,'vault-recovery-code');code.dataset.recoveryCode='';
    const check=input('checkbox');const confirm=node('label',undefined,'vault-check');confirm.append(check,node('span','Guardei a chave de recuperação em um local seguro, separado do cofre.'));
    const save=button('Confirmar e criar cofre',async()=>{
      if(busy||!check.checked)return;busy=true;save.disabled=true;const n=epoch;
      try{await ApiService.vaultCreate(result.envelope);if(!active(n))return;envelope=result.envelope;key=result.key;items=result.items;result.recoveryCode='';showList();toast('Cofre de testes criado.');}
      catch{if(active(n)){status('Não foi possível salvar. Abra o cofre para verificar se foi criado.');save.disabled=false;}}
      finally{if(active(n))busy=false;}
    },'vault-primary');
    save.disabled=true;check.onchange=()=>save.disabled=!check.checked;
    content.append(code,confirm,save,button('Cancelar',()=>lock()),node('p','Anote a chave offline. Não compartilhe nem envie por mensagem.','vault-muted'));message();resetTimer();
  }
  function downloadBackup(){
    if(!envelope)return;
    const blob=new Blob([JSON.stringify({format:'organiza-senhas-beta',envelope})],{type:'application/json'});
    const url=URL.createObjectURL(blob),a=node('a');a.href=url;a.download='organiza-senhas-backup.json';
    a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    toast('Backup criptografado exportado. A restauração de arquivo ainda não está disponível nesta beta.');
  }
  async function copySecret(value){
    try{await navigator.clipboard.writeText(value);if(alive)toast('Copiado. A área de transferência pode manter o conteúdo; limpe após usar.');}
    catch{if(alive)toast('Não foi possível copiar neste dispositivo.','danger');}
  }
  async function persist(next){
    if(busy||!key)return;busy=true;const n=epoch;
    try{
      const updated=await saveVault(uid,envelope,key,next);if(!active(n))return;
      await ApiService.vaultSave(updated);if(!active(n))return;
      envelope=updated;items=next;showList();toast('Cofre atualizado.');
    }catch{if(active(n)){lock('Não foi possível gravar. Abra novamente para evitar sobrescrever alterações.');}}
    finally{if(active(n))busy=false;}
  }
  function results(){
    if(!listArea||!key)return;
    empty(listArea);
    const term=query.trim().toLocaleLowerCase('pt-BR');
    const filtered=items.filter(i=>(!favoriteOnly||i.favorite)&&(!category||i.category===category)&&(!term||[i.title,i.username,i.website,i.category].some(v=>v.toLocaleLowerCase('pt-BR').includes(term))))
      .sort((a,b)=>Number(b.favorite)-Number(a.favorite)||a.title.localeCompare(b.title,'pt-BR'));
    if(!filtered.length){listArea.append(node('p',items.length?'Nenhum resultado encontrado.':'Seu cofre está vazio. Adicione um acesso fictício para testar.','vault-empty'));return;}
    for(const item of filtered){
      const row=node('article',undefined,'vault-item'),mark=node('div','🔑','vault-item-mark'),details=node('div',undefined,'vault-item-details');
      details.append(node('strong',item.title),node('small',item.username||item.category),node('small',item.category+' · '+new Date(item.updatedAt).toLocaleDateString('pt-BR')));
      const actions=node('div',undefined,'vault-actions');
      const favorite=button(item.favorite?'★':'☆',()=>persist(items.map(i=>i.id===item.id?{...i,favorite:!i.favorite}:i)));
      favorite.setAttribute('aria-label',item.favorite?'Remover dos favoritos':'Favoritar');
      actions.append(favorite,button('Copiar',()=>copySecret(item.password)),button('Detalhes',()=>{if(!busy)edit(item);}));
      row.append(mark,details,actions);listArea.append(row);
    }
  }
  function showList(){
    empty(content);heading('Meu cofre',items.length+' '+(items.length===1?'acesso salvo':'acessos salvos')+' · bloqueio automático em 2 minutos');
    const toolbar=node('div',undefined,'vault-actions');const add=button('+ Novo acesso',()=>{if(!busy)edit();},'vault-primary');add.dataset.vaultNew='';
    toolbar.append(add,button('Bloquear',()=>lock()),button('Backup criptografado',downloadBackup));
    const filters=node('div',undefined,'vault-filters'),search=input('search',query,120);search.placeholder='Buscar acesso';search.setAttribute('aria-label','Buscar acesso');search.oninput=()=>{query=search.value;results();};
    const select=node('select');select.setAttribute('aria-label','Filtrar categoria');for(const label of ['Todas as categorias',...CATEGORIES]){const option=node('option',label);option.value=label=== 'Todas as categorias'?'':label;select.append(option);}select.value=category;select.onchange=()=>{category=select.value;results();};
    const fav=input('checkbox');fav.checked=favoriteOnly;fav.onchange=()=>{favoriteOnly=fav.checked;results();};const f=node('label',undefined,'vault-check');f.append(fav,node('span','Favoritos'));
    filters.append(search,select,f);listArea=node('div',undefined,'vault-list');content.append(toolbar,filters,listArea);results();resetTimer();
  }
  function edit(item){
    empty(content);heading(item?'Detalhes do acesso':'Novo acesso','Os campos são criptografados antes de serem enviados.');
    const form=vaultForm('Cadastro de credencial');
    const title=input('text',item?.title,120);title.required=true;
    const username=input('text',item?.username,256),password=input('password',item?.password,2048);password.required=true;password.autocomplete='new-password';
    const website=input('text',item?.website,512);website.placeholder='https://exemplo.com';
    const notes=node('textarea');notes.maxLength=2000;notes.value=item?.notes||'';notes.autocomplete='off';notes.spellcheck=false;
    const select=node('select');for(const value of CATEGORIES){const o=node('option',value);o.value=value;select.append(o);}select.value=item?.category||'Pessoal';
    const passActions=node('div',undefined,'vault-actions');
    const reveal=button('Mostrar',()=>{password.type=password.type==='password'?'text':'password';reveal.textContent=password.type==='password'?'Mostrar':'Ocultar';});
    const length=input('number','24');length.min=16;length.max=64;const symbols=input('checkbox');symbols.checked=true;
    const symbolLabel=node('label',undefined,'vault-check');symbolLabel.append(symbols,node('span','Símbolos'));
    passActions.append(reveal,button('Copiar senha',()=>copySecret(password.value)),field('Tamanho',length),symbolLabel,button('Gerar senha',()=>{try{password.value=generatePassword(Number(length.value),symbols.checked);status('Senha gerada. Salve para guardar.');}catch{status('Escolha de 16 a 64 caracteres.');}}));
    const save=node('button','Salvar acesso','vault-primary');
    form.append(field('Nome do acesso',title),field('Usuário ou e-mail',username),field('Senha',password),passActions,field('Site ou aplicativo',website),field('Categoria',select),field('Anotações',notes),save);
    bindVaultForm(form,save,()=>{if(busy)return;const next={id:item?.id||crypto.randomUUID(),title:title.value.trim(),username:username.value,password:password.value,website:website.value,notes:notes.value,category:select.value,updatedAt:new Date().toISOString(),favorite:item?.favorite||false};if(!next.title||!next.password){status('Informe o nome e a senha.');return;}save.disabled=true;return persist([...items.filter(i=>i.id!==next.id),next]);});
    content.append(form,button('Voltar',()=>{if(!busy)showList();}),button('Bloquear',()=>lock()));
    if(item){const remove=button('Excluir acesso',()=>{if(busy)return;remove.textContent='Confirmar exclusão';remove.onclick=()=>persist(items.filter(i=>i.id!==item.id));},'vault-danger');content.append(remove);}
    message();resetTimer();
  }
  if(!globalThis.isSecureContext||!globalThis.crypto?.subtle){empty(content);heading('Ambiente não suportado','Abra por HTTPS ou localhost em um navegador atualizado.');return;}
  locked();
}
