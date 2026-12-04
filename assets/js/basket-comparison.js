const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date=s=>/^\d{4}-\d{2}-\d{2}$/.test(s||'')?s.split('-').reverse().join('/'):s||'—';
const icon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18M7 16v-4m5 4V7m5 9v-7"/></svg>';
const reasons={ambiguous:'Mais de um produto corresponde ao nome',not_found:'Produto não identificado no histórico',no_store_price:'Sem preço nesta loja',stale:'Preço fora do período'};
export function basketView(){return '<section class="ocb-panel" data-basket></section>';}
export function bindBasket(root,mid,hideAmounts=false){
 if(!root)return ()=>{};
 const money=n=>hideAmounts?'••••':Number(n).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 let list=null,signature='',sequence=0;
 root.innerHTML=`<header class="ocb-head"><span class="ocp-section-icon">${icon}</span><div><h4>Comparador inteligente de cestas</h4><p>Descubra onde a sua lista pode sair mais barata com base nas notas registradas.</p></div></header>
 <div class="ocb-controls"><label>Idade máxima dos preços<select data-days><option value="30">30 dias</option><option value="60" selected>60 dias</option><option value="90">90 dias</option><option value="180">180 dias</option></select></label><label class="ocb-check"><input type="checkbox" data-remaining><span>Somente itens pendentes</span></label><button class="ocp-button ocp-button-primary" type="button" data-compare>${icon} Comparar supermercados</button></div>
 <p class="ocb-note">Estimativas históricas, não ofertas ou estoque em tempo real. A comparação exige a mesma unidade de medida e não inclui deslocamento.</p><p class="ocb-status" role="status" aria-live="polite"></p><div class="ocb-results"></div>`;
 const q=s=>root.querySelector(s),button=q('[data-compare]'),result=q('.ocb-results'),status=t=>{q('.ocb-status').textContent=t;};
 function reset(message=''){sequence++;result.replaceChildren();status(message);button.disabled=!list?.items?.length;button.innerHTML=icon+' Comparar supermercados';}
 function render(data){
  const complete=data.stores.filter(s=>s.complete),partial=data.stores.filter(s=>!s.complete);
  const storeCard=s=>`<details class="ocb-store ${s.complete?'is-complete':''}"><summary><div class="ocb-store-title"><strong>${esc(s.store)}</strong><small>${s.complete?'Cesta completa':'Cobertura parcial'} · ${s.covered}/${data.totalItems} itens com preço recente</small></div><div class="ocb-store-price"><small>${s.complete?'Total estimado':'Subtotal parcial'}</small><strong>${s.total===null?'—':money(s.total)}</strong></div></summary><div class="ocb-coverage"><progress max="${data.totalItems||1}" value="${s.covered}" aria-label="Cobertura de produtos"></progress><small>${s.oldest?'Preços de '+esc(date(s.oldest))+' a '+esc(date(s.newest)):'Nenhum preço recente'}${s.stale?' · '+s.stale+' desatualizado(s)':''}</small></div><div class="ocb-details">${s.details.map(i=>`<div class="ocb-item"><div><strong>${esc(i.name)}</strong><small>${i.quantity} ${esc(i.unit)}${i.date?' · '+esc(date(i.date)):''}</small></div><div>${i.reason?`<span class="ocb-missing">${esc(reasons[i.reason]||'Sem preço')}</span>`:`<strong>${money(i.subtotal)}</strong><small>${money(i.unitPrice)} / ${esc(i.unit)}</small>`}</div></div>`).join('')}</div></details>`;
  if(!data.totalItems){result.innerHTML='<p class="ocb-note">Não há itens para comparar neste filtro.</p>';return;}
  const best=data.cheapest,split=data.split;
  const splitDelta=best&&split?Math.round((best.total-split.total)*100)/100:null;
  result.innerHTML=`<div class="ocb-caption">${data.totalItems} itens na cesta · ${data.matched} identificados no catálogo · ${data.receipts} compras analisadas · preços desde ${esc(date(data.cutoff))}${data.limited?' · limite de 500 compras recentes':''}</div>
  ${best?`<div class="ocb-winner"><div><small>${data.completeCount>1?'Menor estimativa entre cestas completas':'Única cesta completa encontrada'}</small><strong>${esc(best.store)}</strong><span>${data.completeCount} estabelecimento(s) com todos os itens precificados</span></div><div><small>Total estimado</small><strong>${money(best.total)}</strong>${data.savings!==null?`<span>Diferença de ${money(data.savings)} para a cesta completa mais cara</span>`:''}${!data.remaining&&data.list.budget!==null?`<span>${best.total>data.list.budget?'Acima do orçamento em '+money(best.total-data.list.budget):'Saldo do orçamento: '+money(data.list.budget-best.total)}</span>`:''}</div></div>`:'<div class="ocb-warning"><strong>Ainda não há uma cesta completa com preços recentes.</strong><p>Os subtotais parciais não são comparados como se fossem o total da compra.</p></div>'}
  ${complete.length?`<h5>Cestas completas</h5><div class="ocb-stores">${complete.map(storeCard).join('')}</div>`:''}
  ${partial.length?`<h5>Mercados com dados parciais</h5><p class="ocb-note">Ordenados por quantidade de itens com preço, não pelo subtotal.</p><div class="ocb-stores">${partial.map(storeCard).join('')}</div>`:''}
  ${!data.stores.length?'<p class="ocb-note">Nenhum estabelecimento encontrado para os produtos desta lista.</p>':''}
  ${data.storeCount>data.stores.length?`<p class="ocb-note">Exibindo ${data.stores.length} de ${data.storeCount} estabelecimentos. Os indicadores consideram todos os resultados analisados.</p>`:''}
  ${data.unmatched.length?`<div class="ocb-warning"><strong>Itens que precisam de identificação</strong><div class="ocb-details">${data.unmatched.map(i=>`<div class="ocb-item"><strong>${esc(i.name)} · ${esc(i.unit)}</strong><span>${esc(reasons[i.reason]||'Sem histórico')}</span></div>`).join('')}</div><p>Use a descrição exata do catálogo ou um GTIN/EAN válido e a mesma unidade.</p></div>`:''}
  ${split?`<details class="ocb-split"><summary><div><strong>Menor preço por item</strong><small>Menor preço recente por item · ${split.stores} estabelecimento(s)</small></div><strong>${money(split.total)}</strong></summary><p class="ocb-note">${splitDelta!==null?'Economia potencial de '+money(splitDelta)+' frente à menor cesta completa. ':''}Não inclui transporte, tempo de viagem ou disponibilidade. Avalie se vale a pena.</p><div class="ocb-details">${split.items.map(i=>`<div class="ocb-item"><div><strong>${esc(i.name)}</strong><small>${esc(i.store)} · ${esc(date(i.date))}</small></div><strong>${money(i.subtotal)}</strong></div>`).join('')}</div></details>`:''}`;
 }
 button.onclick=async()=>{
  if(!list?.items?.length)return;
  const current=++sequence,id=list.id;button.disabled=true;button.textContent='Comparando...';result.replaceChildren();status('Analisando preços registrados...');
  try{const params=new URLSearchParams({days:q('[data-days]').value,remaining:q('[data-remaining]').checked?'1':'0'});const r=await fetch('/api/managements/'+encodeURIComponent(mid)+'/purchases/lists/'+encodeURIComponent(id)+'/compare?'+params,{credentials:'same-origin',headers:{'X-Organiza-Request':'1'}});const data=await r.json();if(current!==sequence||!root.isConnected)return;if(!r.ok)throw Error(data.error||'Não foi possível comparar a cesta.');render(data);status('');}
  catch(e){if(current===sequence)status(e.message);}
  finally{if(current===sequence){button.disabled=false;button.innerHTML=icon+' Comparar supermercados';}}
 };
 q('[data-days]').onchange=()=>reset('Compare novamente para aplicar o período.');
 q('[data-remaining]').onchange=()=>reset('Compare novamente para aplicar o filtro.');
 button.disabled=true;
 return next=>{const nextSignature=next?JSON.stringify([next.id,next.budget,next.items.map(i=>[i.id,i.name,i.unit,i.quantity,i.checked])]):'';list=next;if(signature!==nextSignature){signature=nextSignature;reset('');}};
}
