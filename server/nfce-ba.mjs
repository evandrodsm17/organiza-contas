// Only the official Bahia production endpoint is eligible for server-side requests.
export const BA_PORTAL='https://nfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx';
export const BA_KEY_PORTAL='https://nfe.sefaz.ba.gov.br/servicos/nfce/Modulos/Geral/NFCEC_consulta_chave_acesso.aspx';
export function validKey(key){
 if(typeof key!=='string'||!/^\d{20}65\d{22}$/.test(key))return false;
 let sum=0,weight=2;for(let i=42;i>=0;i--){sum+=Number(key[i])*weight;weight=weight===9?2:weight+1;}
 const digit=11-sum%11;return Number(key[43])===(digit>=10?0:digit);
}
export function qrPayload(raw){
 if(typeof raw!=='string'||raw.length>2048)return null;
 try{const u=new URL(raw.trim());
 if(!['https:','http:'].includes(u.protocol)||u.hostname!=='nfe.sefaz.ba.gov.br'||u.port||u.username||u.password||u.pathname.toLowerCase()!=='/servicos/nfce/qrcode.aspx')return null;
 const p=u.searchParams.get('p')||'';const parts=p.split('|');
 if(!validKey(parts[0])||!parts[0].startsWith('29')||!['2','3'].includes(parts[1])||parts[2]!=='1'||!/^[0-9a-fA-F|]+$/.test(p)||parts.length>10)return null;
 return {key:parts[0],url:BA_PORTAL+'?'+new URLSearchParams({p})};
 }catch{return null;}
}
function decode(s){return s.replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|amp|lt|gt|quot|#39|#\d+);/g,v=>{const m={'&nbsp;':' ','&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'"};if(m[v])return m[v];const n=Number(v.slice(2,-1));return n>0&&n<=65535?String.fromCharCode(n):'';}).replace(/\s+/g,' ').trim();}
const num=s=>{const m=decode(s).match(/[\d.,]+/g)?.at(-1);if(!m)return NaN;return Number(m.includes(',')?m.replace(/\./g,'').replace(',','.'):m);};
function field(html,cls){const re=new RegExp('<([a-z][\\w]*)\\b[^>]*\\bclass\\s*=\\s*["\\x27][^"\\x27]*\\b'+cls+'\\b[^"\\x27]*["\\x27][^>]*>([\\s\\S]*?)</\\1\\s*>','i');return html.match(re)?.[2]||'';}
export function parsePublicReceipt(html,key){
 // Supported compact DANFE layout. Fail closed on unknown/incomplete pages.
 const rows=[...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)].map(m=>m[1]).filter(r=>field(r,'txtTit'));
 if(!rows.length||rows.length>300)return null;
 const items=rows.map(r=>({name:decode(field(r,'txtTit')),quantity:num(field(r,'Rqtd')),unit:decode(field(r,'RUN')).replace(/^Un(?:idade)?\.?\s*:\s*/i,''),unitPrice:num(field(r,'RvlUnit')),discount:0}));
 if(items.some(i=>!i.name||!i.unit||!Number.isFinite(i.quantity)||i.quantity<=0||!Number.isFinite(i.unitPrice)||i.unitPrice<0))return null;
 // Only return product data. Store, date, and total must be checked against the note.
 return {key,cnpj:key.slice(6,20),items};
}
export async function lookupBahia(raw,fetcher=fetch){
 const qr=qrPayload(raw);if(!qr)throw Object.assign(new Error('Informe o QR Code de produção da NFC-e da Bahia, completo e válido.'),{status:400});
 let response;
 try{response=await fetcher(qr.url,{redirect:'error',signal:AbortSignal.timeout(8000),headers:{Accept:'text/html,application/xhtml+xml'}});}catch{throw Object.assign(new Error('A SEFAZ não respondeu à consulta segura. Abra o portal ou importe o XML.'),{status:502});}
 if(!response.ok||!response.body||!/text\/html|application\/xhtml\+xml/i.test(response.headers.get('content-type')||''))throw Object.assign(new Error('Consulta indisponível. Utilize o portal ou XML.'),{status:422});
 const reader=response.body.getReader();let size=0;const chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1024*1024){await reader.cancel();throw Error('Limite de resposta');}chunks.push(Buffer.from(value));}}catch{throw Object.assign(new Error('Não foi possível ler a resposta da SEFAZ.'),{status:502});}
 const encoding=/iso-8859-1|windows-1252/i.test(response.headers.get('content-type')||'')?'windows-1252':'utf-8';
 const result=parsePublicReceipt(new TextDecoder(encoding).decode(Buffer.concat(chunks)),qr.key);
 if(!result)throw Object.assign(new Error('A página não apresentou produtos em formato reconhecido. Consulte o portal ou importe o XML.'),{status:422});
 return result;
}
