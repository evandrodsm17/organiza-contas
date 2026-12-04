import { validKey, inspectBahiaQr, BA_PORTAL, BA_KEY_PORTAL } from '../assets/js/nfce-qr.js';
export { validKey, BA_PORTAL, BA_KEY_PORTAL };
export function qrPayload(raw){const result=inspectBahiaQr(raw);return result.url?{key:result.key,url:result.url}:null;}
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
 const qr=inspectBahiaQr(raw);if(!qr.url)throw Object.assign(new Error(qr.error),{status:400});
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
