const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date=s=>/^\d{4}-\d{2}-\d{2}$/.test(s||'')?s.split('-').reverse().join('/'):s;
const month=s=>s.slice(5,7)+'/'+s.slice(0,4);
const icon=(name)=>'<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+({box:'<path d="m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10M7.5 5l9 4"/>',search:'<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',back:'<path d="m14 6-6 6 6 6"/>',barcode:'<path d="M4 5v14M7 5v14m4-14v14m2-14v14m4-14v14m3-14v14"/>',chart:'<path d="M3 3v18h18M6 15l5-5 4 3 5-7"/>'}[name])+'</svg>';
export function catalogView(){return '<section class="ocp-panel occ-panel" id="ocp-catalog"><p>Carregando produtos...</p></section>';}
export function bindCatalog(mid,editable,hideAmounts){
 const root=document.getElementById('ocp-catalog');if(!root||!mid)return;
 const money=n=>hideAmounts?'••••':Number(n).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const base='/api/managements/'+encodeURIComponent(mid)+'/purchases/products';
 const request=async(path='',method='GET',data)=>{const r=await fetch(base+path,{method,credentials:'same-origin',headers:{'Content-Type':'application/json','X-Organiza-Request':'1'},...(data===undefined?{}:{body:JSON.stringify(data)})});const result=await r.json();if(!r.ok)throw Error(result.error||'Não foi possível carregar os produtos.');return result;};
 let page=1,category='',query='',categories=[],selected='',seq=0,timer;
 root.innerHTML=`<header class="occ-head"><span class="ocp-section-icon">${icon('box')}</span><div><h3>Central de Produtos</h3><p>Conheça o preço que você realmente pagou e compare seu histórico.</p></div><button type="button" class="ocp-button ocp-button-secondary" data-reload>Atualizar</button></header><div class="occ-filters"><label><span>Buscar produto ou código de barras</span><div class="occ-search">${icon('search')}<input data-query placeholder="Ex.: arroz, leite ou EAN" maxlength="180"></div></label><label>Categoria<select data-category><option value="">Todas as categorias</option></select></label></div><div class="occ-meta" aria-live="polite"></div><p class="ocl-status" role="status"></p><div class="occ-grid"></div><div class="occ-pages"><button type="button" class="ocp-button ocp-button-secondary" data-prev>Anterior</button><span></span><button type="button" class="ocp-button ocp-button-secondary" data-next>Próxima</button></div><div class="occ-detail" hidden></div>`;
 const q=s=>root.querySelector(s),status=t=>{q('.ocl-status').textContent=t;};
 function chart(months){
  if(hideAmounts)return '<p class="occ-hint">Exiba os valores para visualizar o gráfico.</p>';
  if(!months.length)return '<p class="occ-hint">Sem registros de preço.</p>';
  const points=months.slice(-12),min=Math.min(...points.map(m=>m.price)),max=Math.max(...points.map(m=>m.price)),span=max-min||Math.max(max*.15,1);
  const xy=points.map((m,i)=>[points.length===1?180:30+i*300/(points.length-1),105-(m.price-min)/span*75]);
  return `<svg class="occ-chart" viewBox="0 0 360 135" role="img" aria-label="Evolução do preço médio mensal, dados disponíveis abaixo"><path d="M25 105H335M25 67H335M25 30H335" stroke="currentColor" opacity=".12" fill="none"/><polyline points="${xy.map(p=>p.join(',')).join(' ')}" fill="none" stroke="var(--ocp-accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${xy.map(([x,y])=>`<circle cx="${x}" cy="${y}" r="4" fill="var(--ocp-accent)"/>`).join('')}<text x="30" y="128" font-size="10" fill="currentColor">${esc(month(points[0].month))}</text>${points.length>1?`<text x="330" y="128" font-size="10" text-anchor="end" fill="currentColor">${esc(month(points.at(-1).month))}</text>`:''}</svg><div class="occ-months">${points.map(m=>`<div><small>${esc(month(m.month))}</small><strong>${money(m.price)}</strong></div>`).join('')}</div>`;
 }
 function renderDetail(p){
  const detail=q('.occ-detail');detail.hidden=false;
  detail.innerHTML=`<div class="occ-detail-head"><button class="ocp-button ocp-button-secondary" type="button" data-back>${icon('back')} Voltar aos produtos</button><div><small>${esc(p.category)} · ${esc(p.unit)}</small><h3>${esc(p.name)}</h3><p>${p.gtin?'GTIN '+esc(p.gtin):'Sem código de barras válido · agrupamento por descrição e unidade'}</p></div></div>
  <div class="occ-metrics"><div><small>Último preço pago</small><strong>${money(p.latest)}</strong><span>${esc(date(p.latestDate))} · ${esc(p.latestStore)}</span></div><div><small>Menor preço histórico</small><strong>${money(p.lowest)}</strong></div><div><small>Preço médio ponderado</small><strong>${money(p.average)}</strong></div><div><small>Compras registradas</small><strong>${p.count}</strong><span>${money(p.spent)} no histórico</span></div></div>
  ${editable?`<form class="occ-category-form"><label>Categoria<select name="category">${categories.map(c=>`<option ${c===p.category?'selected':''}>${esc(c)}</option>`).join('')}</select></label><button class="ocp-button ocp-button-primary" type="submit">Salvar categoria</button><button class="ocp-link" type="button" data-auto>Usar categoria automática</button></form>`:''}
  <div class="occ-detail-block"><h4>Evolução mensal do preço pago</h4><p>Preço líquido por unidade, ponderado pela quantidade. Meses sem registros não são exibidos.</p>${chart(p.months)}</div>
  <div class="occ-detail-block"><h4>Comparativo por estabelecimento</h4><p>Ordenado pelo último preço registrado em cada loja. As datas podem ser diferentes; não são ofertas atuais.</p><div class="occ-table">${p.stores.map(s=>`<div class="occ-store"><div><strong>${esc(s.store)}</strong><small>${esc(date(s.date))} · ${s.count} registro(s)</small></div><div><small>Último preço</small><strong>${money(s.latest)}</strong></div><div><small>Menor histórico</small><strong>${money(s.lowest)}</strong></div></div>`).join('')}</div></div>
  <div class="occ-detail-block"><h4>Histórico de compras</h4><p>Até 100 registros mais recentes.</p><div class="occ-table">${p.history.map(h=>`<div class="occ-store"><div><strong>${esc(h.store)}</strong><small>${esc(date(h.date))}</small></div><span>${h.quantity} ${esc(p.unit)}</span><strong>${money(h.price)} / ${esc(p.unit)}</strong></div>`).join('')}</div></div>`;
  q('[data-back]').onclick=()=>{selected='';detail.hidden=true;q('.occ-grid').hidden=false;q('.occ-pages').hidden=false;load();};
  const form=q('.occ-category-form');
  if(form){const save=async(category)=>{const id=p.id;const buttons=form.querySelectorAll('button');buttons.forEach(b=>b.disabled=true);try{await request('/'+encodeURIComponent(id),'PATCH',{category});if(selected===id){await open(id);status('Categoria atualizada.');}}catch(e){status(e.message);}finally{buttons.forEach(b=>b.disabled=false);}};form.onsubmit=e=>{e.preventDefault();save(form.elements.category.value);};q('[data-auto]').onclick=()=>save(null);}
 }
 async function open(id){
  selected=id;const current=++seq;status('');try{const p=await request('/'+encodeURIComponent(id));if(current!==seq||!root.isConnected)return;q('.occ-grid').hidden=true;q('.occ-pages').hidden=true;renderDetail(p);}catch(e){if(current===seq){selected='';status(e.message);}}
 }
 async function load(){
  selected='';const current=++seq;status('');q('.occ-detail').hidden=true;q('.occ-grid').hidden=false;q('.occ-pages').hidden=false;
  try{const data=await request('?'+new URLSearchParams({q:query,category,page}));if(current!==seq||!root.isConnected)return;categories=data.categories;
   q('[data-category]').innerHTML='<option value="">Todas as categorias</option>'+categories.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');q('[data-category]').value=category;
   q('.occ-meta').textContent=data.total+' produto(s) encontrados · '+data.receipts+' compras analisadas'+(data.limited?' · últimas 500 compras':'');
   q('.occ-grid').innerHTML=data.products.map(p=>`<button class="occ-product" type="button" data-product="${esc(p.id)}"><div class="occ-product-top"><span class="ocp-section-icon">${icon(p.gtin?'barcode':'box')}</span><small>${esc(p.category)}</small></div><strong>${esc(p.name)}</strong><small>${p.gtin?esc(p.gtin):'Sem GTIN'} · ${esc(p.unit)}</small><div class="occ-price"><span><small>Último preço pago</small><b>${money(p.latest)}</b></span><span><small>Menor histórico</small><b>${money(p.lowest)}</b></span></div><div class="occ-product-foot"><small>${p.count} compra(s) · ${p.storeCount} loja(s)</small><span>Ver histórico ›</span></div></button>`).join('')||'<p class="occ-hint">Nenhum produto encontrado. Registre uma compra para alimentar seu catálogo.</p>';
   q('.occ-grid').querySelectorAll('[data-product]').forEach(b=>b.onclick=()=>open(b.dataset.product));
   const max=Math.max(1,Math.ceil(data.total/30));q('.occ-pages span').textContent='Página '+page+' de '+max;q('[data-prev]').disabled=page<=1;q('[data-next]').disabled=page>=max;
  }catch(e){if(current===seq)status(e.message);}
 }
 q('[data-query]').oninput=e=>{query=e.target.value;page=1;clearTimeout(timer);timer=setTimeout(load,250);};
 q('[data-category]').onchange=e=>{category=e.target.value;page=1;load();};
 q('[data-prev]').onclick=()=>{page=Math.max(1,page-1);load();};q('[data-next]').onclick=()=>{page++;load();};q('[data-reload]').onclick=()=>selected?open(selected):load();
 root.addEventListener('catalog-refresh',()=>selected?open(selected):load());
 load();
}
