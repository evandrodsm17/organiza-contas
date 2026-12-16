import { ApiService } from './api-service.js';

const categories=['Consulta médica','Exame','Retorno','Vacinação','Pessoal','Trabalho','Outros'];
const labels={pending:'Agendado',done:'Concluído',cancelled:'Cancelado'};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const art='<img src="/assets/img/agenda/calendar.webp" width="160" height="160" alt="" decoding="async">';
const todayKey=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const tomorrowKey=()=>new Date(Date.parse(todayKey()+'T00:00:00Z')+86400000).toISOString().slice(0,10);
const formatDate=d=>new Intl.DateTimeFormat('pt-BR',{timeZone:'UTC',weekday:'short',day:'numeric',month:'short',year:'numeric'}).format(new Date(d+'T12:00:00Z'));
const supported=()=>window.isSecureContext && 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
let uid=null, pushState='checking', pushJob=null, pushAction=false;
const messages={
 checking:['Verificando notificações…','Consultando a permissão e o registro deste dispositivo.'],
 enabled:['Notificações ativadas','Você será avisado no dia anterior, a partir das 8h (horário de Brasília).'],
 disabled:['Ative os lembretes','Permita notificações neste dispositivo para não esquecer os compromissos.'],
 denied:['Notificações bloqueadas','Libere as notificações nas configurações do navegador ou do sistema e volte para cá.'],
 unsupported:['Notificações indisponíveis','Use um navegador compatível em HTTPS. No iPhone/iPad, instale o PWA na Tela de Início.'],
 unconfigured:['Servidor sem configuração de notificações','Os compromissos estão salvos, mas os avisos dependem da configuração Web Push do servidor.'],
 error:['Não foi possível verificar as notificações','Confira sua conexão e tente novamente.']
};
export function resetAgendaSession(userId){
  uid=userId||null;pushState='checking';pushJob=null;pushAction=false;
}
function agendaNotice(){
 return '<div class="agenda-notice" data-agenda-notification aria-live="polite"></div>';
}
function paintNotifications(){
  for(const el of document.querySelectorAll('[data-agenda-notification]')){
    el.dataset.status=pushState;
    const [title,description]=messages[pushState];
    el.innerHTML='<span class="agenda-notice-icon" aria-hidden="true">🔔</span><div><strong>'+title+'</strong><p>'+description+'</p></div><div class="agenda-notice-actions">'+(
     pushState==='enabled'?'<button type="button" class="agenda-soft" data-agenda-push="off">Desativar neste aparelho</button>':
     pushState==='disabled'?'<button type="button" class="agenda-primary" data-agenda-push="on">Ativar notificações</button>':
     ['denied','error','unconfigured','unsupported'].includes(pushState)?'<button type="button" class="agenda-soft" data-agenda-push="check">Verificar novamente</button>':''
    )+'</div>';
    el.querySelectorAll('[data-agenda-push]').forEach(b=>{b.disabled=pushAction;b.onclick=()=>changePush(b.dataset.agendaPush);});
  }
}
export function verifyAgendaPush(){
  paintNotifications();
  if (!uid || pushAction) return Promise.resolve();
  if(pushJob) return pushJob;
  const session=uid;
  let job;
  job=Promise.resolve().then(async()=>{
    try{
      let next='disabled';
      if(!supported()) next='unsupported';
      else {
        const status=await ApiService.agendaPushStatus();
        if(session!==uid)return;
        if(!status.configured) next='unconfigured';
        else if(Notification.permission==='denied') {
          if(status.enabled) await ApiService.agendaPushDisable();
          next='denied';
        } else if(Notification.permission!=='granted'){
          if(status.enabled) await ApiService.agendaPushDisable();
        } else {
          const reg=await navigator.serviceWorker.getRegistration('/');
          const sub=await reg?.pushManager.getSubscription();
          if(status.enabled && sub?.endpoint===status.endpoint) next='enabled';
          else if(status.enabled && sub){await ApiService.agendaPushEnable(sub.toJSON());next='enabled';}
          else if(status.enabled) await ApiService.agendaPushDisable();
        }
      }
      if(session===uid)pushState=next;
    }catch{if(session===uid)pushState='error';}
    finally{if(pushJob===job)pushJob=null;if(session===uid)paintNotifications();}
  });
  pushJob=job;
  return job;
}
async function changePush(action){
 if(pushAction||!uid)return;
 if(action==='check')return verifyAgendaPush();
 const session=uid;pushAction=true;paintNotifications();
 try{
   if(action==='off'){await ApiService.agendaPushDisable();if(session===uid)pushState='disabled';}
   else {
     if(!supported())throw Error('Notificações indisponíveis.');
     // Ask while handling the explicit click, particularly important on iOS.
     const permission=await Notification.requestPermission();
     if(session!==uid)return;
     if(permission!=='granted'){pushState=permission==='denied'?'denied':'disabled';return;}
     const config=await ApiService.pushConfig();
     if(!config.enabled){pushState='unconfigured';return;}
     await navigator.serviceWorker.register('/push-sw.js');
     const registration=await navigator.serviceWorker.ready;
     const raw=config.publicKey.replace(/-/g,'+').replace(/_/g,'/');
     const key=Uint8Array.from(atob(raw.padEnd(Math.ceil(raw.length/4)*4,'=')),c=>c.charCodeAt(0));
     let subscription=await registration.pushManager.getSubscription();
     if(!subscription)subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
     if(session!==uid)return;
     await ApiService.agendaPushEnable(subscription.toJSON());
     if(session===uid)pushState='enabled';
   }
 }catch{if(session===uid)pushState='error';}
 finally{if(session===uid){pushAction=false;paintNotifications();}}
}

export function agendaView(){
 return `<section class="oc-agenda" id="agendaModule">
 <div class="agenda-hero"><div><h2>Organiza <span>Agenda</span></h2><p>Seus compromissos, consultas e exames em um só lugar.</p><button class="agenda-primary agenda-hero-button" type="button" data-agenda-new>+ Novo compromisso</button></div>${art}</div>
 ${agendaNotice()}
 <div class="agenda-stats" aria-label="Resumo de compromissos"><div><small>Hoje</small><b data-agenda-count="today">—</b></div><div><small>Amanhã</small><b data-agenda-count="tomorrow">—</b></div><div><small>Próximos</small><b data-agenda-count="upcoming">—</b></div></div>
 <section class="agenda-panel"><div class="agenda-panel-head"><div><h3>Meus compromissos</h3><p>Seus compromissos e os compartilhados com você.</p></div><button class="agenda-soft" type="button" data-agenda-refresh>Atualizar</button></div>
 <div class="agenda-month-nav"><button type="button" data-agenda-month="-1" aria-label="Mês anterior">‹</button><strong data-agenda-month-label></strong><button type="button" data-agenda-month="1" aria-label="Próximo mês">›</button><button type="button" class="agenda-soft" data-agenda-today>Hoje</button></div>
 <div class="agenda-calendar" data-agenda-calendar></div>
 <div class="agenda-filters"><label>Exibir<select data-agenda-filter><option value="upcoming">Próximos compromissos</option><option value="month">Todos deste mês</option><option value="day">Dia selecionado</option><option value="history">Histórico</option></select></label><label>Categoria<select data-agenda-category><option value="">Todas</option>${categories.map(c=>'<option>'+c+'</option>').join('')}</select></label><label>Origem<select data-agenda-origin><option value="all">Todos</option><option value="mine">Criados por mim</option><option value="shared">Compartilhados comigo</option></select></label></div>
 <div class="agenda-rows" data-agenda-rows aria-live="polite"><p>Carregando compromissos…</p></div></section>
 <dialog class="agenda-dialog" data-agenda-dialog><form data-agenda-form><header><h3 data-agenda-form-title>Novo compromisso</h3><button type="button" data-agenda-close aria-label="Fechar">×</button></header>
 <label>Título<input name="title" maxlength="120" required placeholder="Ex.: Consulta com cardiologista"></label>
 <label>Categoria<select name="category">${categories.map(c=>'<option>'+c+'</option>').join('')}</select></label>
 <div class="agenda-form-grid"><label>Data<input name="date" type="date" required></label><label>Horário (opcional)<input name="time" type="time"></label></div>
 <label>Local (opcional)<input name="location" maxlength="180" placeholder="Clínica, endereço ou local"></label>
 <label>Observações (opcional)<textarea name="notes" rows="3" maxlength="1000" placeholder="Documentos, preparo ou detalhes"></textarea></label>
 <label class="agenda-check"><input name="reminder" type="checkbox" checked> Avisar no dia anterior</label><label>Status<select name="status"><option value="pending">Agendado</option><option value="done">Concluído</option><option value="cancelled">Cancelado</option></select></label>
 <div class="agenda-share-create" data-agenda-create-share><label>Compartilhar com (opcional)<input name="shareEmail" type="email" maxlength="254" placeholder="email@exemplo.com" autocomplete="off"></label><small>Informe o e-mail cadastrado no Organiza Contas. A pessoa poderá consultar os detalhes, incluindo as observações.</small></div>
 <p data-agenda-form-error role="alert"></p><footer><button type="button" class="agenda-soft" data-agenda-close>Cancelar</button><button class="agenda-primary" type="submit">Salvar compromisso</button></footer></form></dialog>
 <dialog class="agenda-dialog" data-agenda-share-dialog><form data-agenda-share-form><header><h3>Compartilhar compromisso</h3><button type="button" data-agenda-share-close aria-label="Fechar">×</button></header>
 <p class="agenda-share-title" data-agenda-share-title></p>
 <label>E-mail do usuário<input name="email" type="email" maxlength="254" required placeholder="email@exemplo.com" autocomplete="off"></label>
 <small class="agenda-share-help">A pessoa verá o compromisso, incluindo local e observações, e poderá receber o lembrete. Somente você poderá editar ou excluir o agendamento.</small>
 <button type="submit" class="agenda-primary">Compartilhar</button>
 <div class="agenda-share-people"><h4>Pessoas com acesso</h4><div data-agenda-share-people></div></div>
 <p data-agenda-share-error role="alert"></p><footer><button type="button" class="agenda-soft" data-agenda-share-close>Fechar</button></footer></form></dialog></section>`;
}
export function agendaFilter(items,{filter='upcoming',month=todayKey().slice(0,7),day=todayKey(),category='',origin='all',today=todayKey()}={}){
 return items.filter(i=>(!category||i.category===category)&&(origin==='all'||(origin==='mine'?i.isOwner!==false:origin==='shared'&&i.isOwner===false))&&(filter==='month'?i.date.startsWith(month):filter==='day'?i.date===day:filter==='history'?i.date<today||i.status!=='pending':i.status==='pending'&&i.date>=today)).sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time));
}
export function agendaRow(i){
 return `<article class="agenda-row"><span class="agenda-date-tile"><b>${esc(i.date.slice(-2))}</b><small>${esc(new Intl.DateTimeFormat('pt-BR',{month:'short',timeZone:'UTC'}).format(new Date(i.date+'T12:00:00Z')))}</small></span><div class="agenda-row-copy"><span class="agenda-category">${esc(i.category)} · ${labels[i.status]}</span><h4>${esc(i.title)}</h4>${i.isOwner===false?'<span class="agenda-share-badge">Compartilhado por '+esc(i.sharedBy||'Usuário')+'</span>':i.sharedWith?.length?'<span class="agenda-share-badge">Compartilhado com '+i.sharedWith.length+' '+(i.sharedWith.length===1?'pessoa':'pessoas')+'</span>':''}<p>${esc(formatDate(i.date))}${i.time?' · '+esc(i.time):''}${i.location?' · '+esc(i.location):''}</p>${i.notes?'<p class="agenda-notes">'+esc(i.notes)+'</p>':''}<small>${i.reminder&&i.status==='pending'?'🔔 Lembrete um dia antes':''}</small></div><div class="agenda-row-actions">${i.isOwner!==false?`<button type="button" class="agenda-soft" data-agenda-share="${esc(i.id)}">Compartilhar</button><button type="button" class="agenda-soft" data-agenda-edit="${esc(i.id)}">Editar</button>${i.status==='pending'?'<button type="button" class="agenda-soft" data-agenda-done="'+esc(i.id)+'">Concluir</button>':''}<button type="button" class="agenda-danger" data-agenda-delete="${esc(i.id)}">Excluir</button>`:`<button type="button" class="agenda-soft" data-agenda-leave="${esc(i.id)}">Remover da minha agenda</button>`}</div></article>`;
}
export function bindAgenda(root,notify){
 const module=root.querySelector('#agendaModule');if(!module)return;
 const q=sel=>module.querySelector(sel),rows=q('[data-agenda-rows]'),dialog=q('[data-agenda-dialog]'),form=q('[data-agenda-form]'),shareDialog=q('[data-agenda-share-dialog]'),shareForm=q('[data-agenda-share-form]');
 let items=[],month=todayKey().slice(0,7),day=todayKey(),editing=null,sharing=null,sequence=0,lastData=null,shareBusy=false;
 const update=()=>{
  if(!module.isConnected)return;
  const today=todayKey(),tomorrow=tomorrowKey(),pending=items.filter(i=>i.status==='pending');
  for(const [k,n] of Object.entries({today:pending.filter(i=>i.date===today).length,tomorrow:pending.filter(i=>i.date===tomorrow).length,upcoming:pending.filter(i=>i.date>=today).length}))q('[data-agenda-count="'+k+'"]').textContent=n;
  q('[data-agenda-month-label]').textContent=new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month+'-01T12:00:00Z'));
  const [year,m]=month.split('-').map(Number),start=new Date(Date.UTC(year,m-1,1)).getUTCDay(),days=new Date(Date.UTC(year,m,0)).getUTCDate();
  const calendar=q('[data-agenda-calendar]');calendar.innerHTML=['D','S','T','Q','Q','S','S'].map(d=>'<span class="agenda-weekday">'+d+'</span>').join('')+'<span></span>'.repeat(start)+Array.from({length:days},(_,i)=>{
   const date=month+'-'+String(i+1).padStart(2,'0'),count=items.filter(v=>v.date===date&&v.status==='pending').length;
   return '<button type="button" data-agenda-day="'+date+'" aria-label="'+esc(formatDate(date))+'; '+count+' compromisso(s)" aria-pressed="'+(date===day)+'" class="'+(date===today?'is-today':'')+'">'+(i+1)+(count?'<i aria-hidden="true"></i>':'')+'</button>';
  }).join('');
  const list=agendaFilter(items,{filter:q('[data-agenda-filter]').value,month,day,category:q('[data-agenda-category]').value,origin:q('[data-agenda-origin]').value,today});
  rows.innerHTML=list.length?list.map(agendaRow).join(''):'<div class="agenda-empty">'+art+'<h4>Nenhum compromisso neste filtro</h4><p>Cadastre um compromisso ou selecione outro período.</p><button type="button" class="agenda-primary" data-agenda-new>+ Novo compromisso</button></div>';
 };
 const load=async(quiet=false)=>{const seq=++sequence;try{const result=await ApiService.agendaList();if(seq!==sequence||!module.isConnected)return;const serialized=JSON.stringify(result);if(quiet&&serialized===lastData)return;items=result;lastData=serialized;update();}catch(e){if(seq===sequence&&module.isConnected&&!quiet)rows.textContent='Não foi possível carregar a agenda: '+e.message;}};
 const paintMembers=members=>{
  q('[data-agenda-share-people]').innerHTML=members.length?members.map(m=>`<div class="agenda-share-person"><div><strong>${esc(m.name)}</strong><small>${esc(m.email)}</small></div><button type="button" class="agenda-danger" data-agenda-revoke="${esc(m.id)}">Remover</button></div>`).join(''):'<p>Ninguém além de você tem acesso.</p>';
 };
 const openShare=item=>{
  if(item.isOwner===false)return;
  sharing=item.id;shareForm.reset();q('[data-agenda-share-title]').textContent=item.title;
  q('[data-agenda-share-error]').textContent='';paintMembers(item.sharedWith||[]);shareDialog.showModal();
 };
 const shareAction=async action=>{
  if(shareBusy||!sharing)return;
  const id=sharing;shareBusy=true;q('[data-agenda-share-error]').textContent='';
  shareForm.querySelectorAll('button,input').forEach(el=>el.disabled=true);
  try{const result=await action(id);if(!module.isConnected)return;paintMembers(result.sharedWith);shareForm.elements.email.value='';notify('Compartilhamento atualizado.');await load();}
  catch(e){q('[data-agenda-share-error]').textContent=e.message;}
  finally{shareBusy=false;shareForm.querySelectorAll('button,input').forEach(el=>el.disabled=false);}
 };
 shareForm.onsubmit=e=>{e.preventDefault();const address=shareForm.elements.email.value.trim();return shareAction(id=>ApiService.agendaShare(id,address));};
 shareDialog.addEventListener('cancel',e=>{if(shareBusy)e.preventDefault();});
 const open=item=>{if(item?.isOwner===false)return;editing=item?.id||null;form.reset();q('[data-agenda-create-share]').hidden=!!editing;form.elements.shareEmail.disabled=!!editing;q('[data-agenda-form-title]').textContent=editing?'Editar compromisso':'Novo compromisso';q('[data-agenda-form-error]').textContent='';for(const field of ['title','category','date','time','location','notes','status'])if(item?.[field]!==undefined)form.elements[field].value=item[field];if(!item)form.elements.date.value=day;form.elements.reminder.checked=item?.reminder!==false;dialog.showModal();};
 module.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b)return;
  const d=b.dataset;
  if('agendaNew'in d)open();
  if('agendaClose'in d)dialog.close();
  if('agendaShareClose'in d&&!shareBusy)shareDialog.close();
  if(d.agendaShare){const item=items.find(i=>i.id===d.agendaShare);if(item)openShare(item);}
  if(d.agendaRevoke&&confirm('Remover o acesso desta pessoa?'))await shareAction(id=>ApiService.agendaRevoke(id,d.agendaRevoke));
  if(d.agendaLeave){if(!confirm('Remover apenas da sua agenda? O compromisso original será mantido.'))return;b.disabled=true;try{await ApiService.agendaLeave(d.agendaLeave);notify('Compromisso removido da sua agenda.');await load();}catch(e){notify(e.message,'danger');}finally{b.disabled=false;}}
  if('agendaRefresh'in d)await load();
  if('agendaMonth'in d){const [y,m]=month.split('-').map(Number);month=new Date(Date.UTC(y,m-1+Number(d.agendaMonth),1)).toISOString().slice(0,7);day=month+'-01';q('[data-agenda-filter]').value='month';update();}
  if('agendaToday'in d){day=todayKey();month=day.slice(0,7);q('[data-agenda-filter]').value='day';update();}
  if(d.agendaDay){day=d.agendaDay;q('[data-agenda-filter]').value='day';update();}
  if(d.agendaEdit){const item=items.find(i=>i.id===d.agendaEdit);if(item)open(item);}
  if(d.agendaDone||d.agendaDelete){if(d.agendaDelete&&!confirm('Excluir este compromisso?'))return;b.disabled=true;try{if(d.agendaDone)await ApiService.agendaSave({status:'done'},d.agendaDone);else await ApiService.agendaDelete(d.agendaDelete);notify(d.agendaDone?'Compromisso concluído.':'Compromisso excluído.');await load();}catch(e){notify(e.message,'danger');}finally{b.disabled=false;}}
 });
 for(const sel of ['[data-agenda-filter]','[data-agenda-category]','[data-agenda-origin]'])q(sel).onchange=update;
 form.onsubmit=async e=>{e.preventDefault();const button=form.querySelector('[type="submit"]');button.disabled=true;const data=Object.fromEntries(new FormData(form));data.reminder=form.elements.reminder.checked;if(data.shareEmail!==undefined)data.shareEmail=data.shareEmail.trim();try{await ApiService.agendaSave(data,editing);if(!module.isConnected)return;month=data.date.slice(0,7);day=data.date;q('[data-agenda-category]').value='';q('[data-agenda-origin]').value='all';q('[data-agenda-filter]').value='day';dialog.close();notify('Compromisso salvo!');await load();}catch(e){q('[data-agenda-form-error]').textContent=e.message;}finally{button.disabled=false;}};
 load();verifyAgendaPush();
 // Shared changes become visible without leaving the Agenda; avoid replacing active dialogs.
 const refreshTimer=setInterval(()=>{
  if(!module.isConnected){clearInterval(refreshTimer);return;}
  if(document.visibilityState==='visible'&&!dialog.open&&!shareDialog.open)load(true);
 },15000);
}
