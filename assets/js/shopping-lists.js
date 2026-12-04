import { basketView, bindBasket } from './basket-comparison.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function shoppingListsView(){return '<section class="ocp-panel ocp-lists" id="ocp-lists"><p>Carregando listas...</p></section>';}
export function listEstimate(items){
 const known=items.filter(i=>i.price!==null&&i.price!==undefined);
 return {total:known.reduce((s,i)=>s+Math.round(i.price*i.quantity*100),0)/100,checkedTotal:known.filter(i=>i.checked).reduce((s,i)=>s+Math.round(i.price*i.quantity*100),0)/100,missing:items.length-known.length,checked:items.filter(i=>i.checked).length};
}
export function bindShoppingLists(mid,editable,hideAmounts){
 const root=document.getElementById('ocp-lists');if(!root||!mid)return;
 const money=n=>hideAmounts?'••••':Number(n).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const base='/api/managements/'+encodeURIComponent(mid)+'/purchases/lists';
 const request=async(path='',method='GET',data)=>{const r=await fetch(base+path,{method,credentials:'same-origin',headers:{'Content-Type':'application/json','X-Organiza-Request':'1'},...(data===undefined?{}:{body:JSON.stringify(data)})});const result=await r.json();if(!r.ok)throw Error(result.error||'Não foi possível atualizar a lista.');return result;};
 let lists=[],suggestions=[],selected='',last='',running=false,pending=false,mutation=false,timer;
 const url=id=>'/'+encodeURIComponent(id);
 root.innerHTML=`<header class="ocl-head"><span class="ocp-section-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="5" width="15" height="16" rx="2"/><path d="M9 5V3h7v2M8 10l1 1 2-2m2 1h4M8 15l1 1 2-2m2 1h4"/></svg></span><div><h3>Listas de compras</h3><p>Planeje sua próxima ida ao mercado com os preços do seu histórico.</p></div></header>
 <div class="ocl-toolbar"><label>Minha lista<select data-list aria-label="Selecionar lista"></select></label>${editable?`<form class="ocl-create"><label>Nova lista<input name="name" required maxlength="100" placeholder="Ex.: Compras da semana"></label><label>Orçamento (R$)<input name="budget" type="number" min="0" max="1000000" step=".01" placeholder="Opcional"></label><button class="ocp-button ocp-button-primary" type="submit">+ Criar lista</button></form>`:''}</div>
 <p class="ocl-status" role="status" aria-live="polite"></p>
 <div class="ocl-active" hidden><div class="ocl-overview"></div>${editable?`<form class="ocl-budget"><label>Orçamento da lista (R$)<input name="budget" type="number" min="0" max="1000000" step=".01" placeholder="Sem limite"></label><button type="submit" class="ocp-button ocp-button-secondary">Atualizar orçamento</button><button type="button" class="ocp-link" data-delete-list>Excluir lista</button></form><form class="ocl-add"><label>Produto<input name="name" maxlength="180" required placeholder="Ex.: Arroz 1 kg" list="ocl-products"></label><datalist id="ocl-products"></datalist><label>Qtd.<input name="quantity" type="number" min=".000001" max="100000" step="any" required value="1"></label><label>Unidade<input name="unit" maxlength="12" required value="UN"></label><label>Preço estimado (R$)<input name="price" type="number" min="0" max="1000000" step=".01" placeholder="Opcional"></label><button class="ocp-button ocp-button-primary" type="submit">+ Adicionar</button></form><p class="ocl-hint">Use as sugestões para preencher o último preço registrado; ajuste se necessário.</p><div class="ocl-suggestions"></div>`:''}<div class="ocl-checklist"></div>${basketView()}</div><p class="ocl-empty">Crie ou selecione uma lista para começar.</p>`;
 const q=s=>root.querySelector(s);
 const status=t=>{q('.ocl-status').textContent=t;};
 const selection=q('[data-list]'),active=q('.ocl-active'),budgetForm=q('.ocl-budget'),addForm=q('.ocl-add');
 const setBasketList=bindBasket(q('[data-basket]'),mid,hideAmounts);
 function render(force=false){
  const l=lists.find(l=>l.id===selected);active.hidden=!l;q('.ocl-empty').hidden=!!l;
  setBasketList(l||null);
  if(!l)return;
  const e=listEstimate(l.items),percent=l.items.length?Math.round(e.checked/l.items.length*100):0;
  q('.ocl-overview').innerHTML=`<div class="ocl-metric"><small>Estimativa conhecida</small><strong>${money(e.total)}</strong><span>${e.missing?e.missing+' sem preço estimado':'Todos os itens com preço'}</span></div><div class="ocl-metric"><small>Orçamento</small><strong>${l.budget===null?'Sem limite':money(l.budget)}</strong><span>${l.budget===null?'Defina quanto deseja gastar':(e.total>l.budget?'Acima em '+money(e.total-l.budget):'Saldo estimado '+money(l.budget-e.total))+(e.missing?' · parcial':'')}</span></div><div class="ocl-metric"><small>No carrinho</small><strong>${e.checked}/${l.items.length}</strong><span>${money(e.checkedTotal)} em itens com preço</span><progress max="100" value="${percent}" aria-label="Progresso das compras"></progress></div>`;
  if(budgetForm&&(force||!budgetForm.contains(document.activeElement)))budgetForm.elements.budget.value=l.budget??'';
  q('.ocl-checklist').innerHTML=l.items.map(i=>`<div class="ocl-row ${i.checked?'is-checked':''}"><label class="ocl-check"><input type="checkbox" data-check="${esc(i.id)}" ${i.checked?'checked':''} ${editable?'':'disabled'}><span><strong>${esc(i.name)}</strong><small>${i.quantity} ${esc(i.unit)} · ${i.price===null?'Preço não informado':money(i.price)+' / '+esc(i.unit)}</small></span></label><strong>${i.price===null?'—':money(Math.round(i.price*i.quantity*100)/100)}</strong>${editable?`<button class="ocp-remove" type="button" data-remove="${esc(i.id)}" aria-label="Remover ${esc(i.name)}">×</button>`:''}</div>`).join('')||'<p class="ocl-hint">Nenhum produto. Adicione o primeiro item da lista.</p>';
  q('.ocl-checklist').querySelectorAll('[data-check]').forEach(b=>b.onchange=()=>{const id=b.dataset.check,checked=b.checked;b.disabled=true;mutate(url(l.id)+'/items'+url(id),'PATCH',{checked}).catch(()=>{b.checked=!checked;}).finally(()=>{b.disabled=false;});});
  q('.ocl-checklist').querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>mutate(url(l.id)+'/items'+url(b.dataset.remove),'DELETE').catch(()=>{}));
  if(addForm){
   q('#ocl-products').innerHTML=suggestions.map(s=>`<option value="${esc(s.name)}">${esc(s.unit)} · ${money(s.price)}</option>`).join('');
   const existing=new Set(l.items.map(i=>i.name.toLowerCase()+'|'+i.unit));
   const frequent=suggestions.filter(s=>!existing.has(s.name.toLowerCase()+'|'+s.unit)).slice(0,6);
   q('.ocl-suggestions').innerHTML=frequent.length?'<small>Produtos frequentes</small><div>'+frequent.map((s,i)=>`<button class="ocl-chip" type="button" data-suggestion="${i}">+ ${esc(s.name)} <span>${money(s.price)}</span></button>`).join('')+'</div>':'';
   q('.ocl-suggestions').querySelectorAll('[data-suggestion]').forEach(b=>b.onclick=()=>{const s=frequent[Number(b.dataset.suggestion)];addForm.elements.name.value=s.name;addForm.elements.unit.value=s.unit;addForm.elements.price.value=s.price;addForm.elements.quantity.focus();});
  }
 }
 async function refresh(force=false){
  if(!root.isConnected)return;if(running){pending=true;return;}running=true;clearTimeout(timer);
  try{const data=await request();if(!root.isConnected)return;const sig=JSON.stringify(data);if(force||sig!==last){last=sig;lists=data.lists;suggestions=data.suggestions;if(!lists.some(l=>l.id===selected))selected=lists[0]?.id||'';selection.innerHTML=lists.map(l=>`<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('')||'<option value="">Nenhuma lista</option>';selection.value=selected;render(force);}}catch(e){status(e.message);}finally{running=false;if(root.isConnected){const delay=pending?0:5000;pending=false;timer=setTimeout(refresh,delay);}}
 }
 async function mutate(path,method,data,after){if(mutation)throw Error('Aguarde a atualização atual.');mutation=true;status('');try{const result=await request(path,method,data);after?.(result);await refresh(true);return result;}catch(e){status(e.message);throw e;}finally{mutation=false;}}
 selection.onchange=()=>{selected=selection.value;render(true);};
 const create=q('.ocl-create');if(create)create.onsubmit=e=>{e.preventDefault();const b=create.querySelector('button');b.disabled=true;mutate('','POST',{name:create.elements.name.value,budget:create.elements.budget.value},r=>{selected=r.id;create.reset();}).catch(()=>{}).finally(()=>{b.disabled=false;});};
 if(budgetForm){budgetForm.onsubmit=e=>{e.preventDefault();mutate(url(selected),'PATCH',{budget:budgetForm.elements.budget.value}).catch(()=>{});};q('[data-delete-list]').onclick=()=>{if(confirm('Excluir a lista e seus produtos? O histórico de compras será mantido.'))mutate(url(selected),'DELETE').catch(()=>{});};}
 if(addForm){addForm.elements.name.onchange=()=>{const s=suggestions.find(s=>s.name.toLowerCase()===addForm.elements.name.value.trim().toLowerCase()&&s.unit===addForm.elements.unit.value.toUpperCase());if(s&&addForm.elements.price.value==='')addForm.elements.price.value=s.price;};addForm.onsubmit=e=>{e.preventDefault();const b=addForm.querySelector('button');b.disabled=true;mutate(url(selected)+'/items','POST',{name:addForm.elements.name.value,quantity:addForm.elements.quantity.value,unit:addForm.elements.unit.value,price:addForm.elements.price.value},()=>{addForm.reset();}).catch(()=>{}).finally(()=>{b.disabled=false;});};}
 refresh(true);
}
