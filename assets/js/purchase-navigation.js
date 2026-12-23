const pages=[
 {id:'inicio',label:'Visão geral',short:'Início',icon:'home'},
 {id:'importar',label:'Nova compra',short:'Importar',icon:'scan',art:'importar',desc:'Escaneie sua nota fiscal, importe XML ou registre uma compra manualmente.',action:'Registrar compra',write:true},
 {id:'carrinho',label:'Carrinho em tempo real',short:'Carrinho',icon:'cart',art:'carrinho',desc:'Leia etiquetas de preço, adicione produtos e acompanhe o total antes do caixa.',action:'Começar compra',write:true},
 {id:'listas',label:'Listas de compras',short:'Listas',icon:'list',art:'listas',desc:'Monte listas compartilhadas, planeje seu orçamento e acompanhe o carrinho.',action:'Planejar compras'},
 {id:'produtos',label:'Meus produtos',short:'Produtos',icon:'box',art:'produtos',desc:'Consulte seu catálogo, histórico de preços e categorias dos produtos.',action:'Explorar catálogo'},
 {id:'comparador',label:'Comparador de cestas',short:'Comparar',icon:'compare',art:'comparador',desc:'Compare os preços registrados e encontre a melhor estimativa para sua lista.',action:'Comparar mercados'},
 {id:'historico',label:'Histórico de compras',short:'Histórico',icon:'receipt',art:'historico',desc:'Reveja suas notas, os produtos adquiridos e as despesas vinculadas.',action:'Consultar compras'},
 {id:'insights',label:'Inteligência de consumo',short:'Análises',icon:'chart',art:'insights',desc:'Entenda seus gastos, alertas de preços e previsões de reposição.',action:'Ver indicadores'}
];
const paths={cart:'<path d="M3 4h2l2.6 12h11l3-9H6M9 20h.01M18 20h.01"/><circle cx="9" cy="20" r="1"/><circle cx="18" cy="20" r="1"/>',home:'<path d="m3 10 9-7 9 7v10h-6v-6H9v6H3z"/>',scan:'<path d="M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4M4 12h16"/>',list:'<rect x="5" y="5" width="15" height="16" rx="2"/><path d="M9 5V3h7v2M8 10l1 1 2-2m2 1h4M8 15l1 1 2-2m2 1h4"/>',box:'<path d="m3 7 9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10"/>',compare:'<path d="M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4"/>',receipt:'<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3"/>',chart:'<path d="M3 3v18h18M6 15l5-5 4 3 5-7"/>',arrow:'<path d="M5 12h14m-6-6 6 6-6 6"/>',brand:'<path d="m3 10 2 10h14l2-10H3ZM7 10l5-7 5 7M9 14v3m6-3v3"/>'};
const svg=name=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+paths[name]+'</svg>';
const art=name=>`<img src="/assets/img/compras/${name}.webp" width="112" height="112" alt="" decoding="async" draggable="false">`;
export const purchaseSections=editable=>pages.filter(p=>editable||!p.write);
export function purchaseNavigation(editable){
 const nav=purchaseSections(editable);
 return `<div class="ocn-hero"><div class="ocn-brand"><span class="ocn-mark">${svg('brand')}</span><div><small>ECOSSISTEMA ORGANIZA</small><h2>Organiza <span>Compras</span></h2></div></div><div class="ocn-hero-copy"><h3>Compre melhor. Economize mais.</h3><p>Planejamento, preços e consumo em um só lugar.</p></div><div class="ocn-hero-art">${art('insights')}</div>${editable?`<button type="button" class="ocn-primary" data-oc-go="importar">${svg('scan')} Nova compra ${svg('arrow')}</button>`:''}</div>
 <nav class="ocn-nav" aria-label="Navegação do Organiza Compras">${nav.map(p=>`<button type="button" data-oc-go="${p.id}" ${p.id==='inicio'?'aria-current="page"':''}>${svg(p.icon)}<span>${p.short}</span></button>`).join('')}</nav>
 <div class="ocn-page-title" aria-live="polite"><h3>Visão geral</h3><p>Seu espaço para organizar as compras da casa.</p></div>`;
}
export function purchaseHome(editable){
 return `<section data-oc-page="inicio" class="ocn-home"><div class="ocp-stats"><div><small>Compras do mês</small><strong>—</strong></div><div><small>Gastos do mês</small><strong>—</strong></div><div><small>Produtos registrados no mês</small><strong>—</strong></div></div><div class="ocn-home-head"><div><h3>O que vamos organizar?</h3><p>Escolha uma das ferramentas abaixo.</p></div></div><div class="ocn-grid">${purchaseSections(editable).filter(p=>p.art).map(p=>`<button class="ocn-card" type="button" data-oc-go="${p.id}"><span class="ocn-card-art">${art(p.art)}</span><span class="ocn-card-copy"><strong>${p.label}</strong><span>${p.desc}</span><span class="ocn-card-action">${p.action} ${svg('arrow')}</span></span></button>`).join('')}</div></section>`;
}
export function bindPurchaseNavigation(root,editable,onChange=()=>{}){
 const nav=purchaseSections(editable);let current='inicio';
 function show(id,focus=false){
  if(!nav.some(p=>p.id===id))id='inicio';
  const previous=current;current=id;root.dataset.ocSection=id;
  for(const panel of root.querySelectorAll('[data-oc-page]'))panel.hidden=!panel.dataset.ocPage.split(' ').includes(id);
  root.querySelectorAll('.ocn-nav [data-oc-go]').forEach(b=>{if(b.dataset.ocGo===id)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  const page=nav.find(p=>p.id===id),title=root.querySelector('.ocn-page-title');
  title.querySelector('h3').textContent=page.label;title.querySelector('p').textContent=page.desc||'Seu espaço para organizar as compras da casa.';
  if(id==='importar'){const details=root.querySelector('.ocp-new');if(details)details.open=true;}
  onChange(id,previous);
  if(focus){title.tabIndex=-1;title.focus({preventScroll:true});title.scrollIntoView({block:'start',behavior:'auto'});}
 }
 root.addEventListener('click',e=>{const button=e.target.closest('[data-oc-go]');if(button&&root.contains(button))show(button.dataset.ocGo,true);});
 show('inicio');return {show,get current(){return current;}};
}

