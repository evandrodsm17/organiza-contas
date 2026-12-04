// Pure DANFE parser shared by the browser (copied portal text) and server.
const entities={nbsp:' ',amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",aacute:'á',eacute:'é',iacute:'í',oacute:'ó',uacute:'ú',atilde:'ã',otilde:'õ',ccedil:'ç',Aacute:'Á',Eacute:'É',Iacute:'Í',Oacute:'Ó',Uacute:'Ú',Atilde:'Ã',Otilde:'Õ',Ccedil:'Ç'};
export function decodeHtml(s){
 return String(s||'').replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>/gi,' ').replace(/<[^>]*>/g,' ').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,(all,k)=>{if(k[0]==='#'){const n=k[1].toLowerCase()==='x'?parseInt(k.slice(2),16):Number(k.slice(1));return n>0&&n<=0x10ffff?String.fromCodePoint(n):'';}return entities[k]??all;}).replace(/\s+/g,' ').trim();
}
function pageText(html){
 return String(html||'').replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>/gi,' ').replace(/<(?:br\b[^>]*|\/(?:div|p|tr|h[1-6]|li|td|section|table|header)\s*)>/gi,'\n').split('\n').map(decodeHtml).filter(Boolean).join('\n');
}
const moneyPattern='\\d+(?:\\.\\d{3})*(?:,\\d+)?|\\d+(?:\\.\\d+)?';
function numeric(raw){const s=String(raw||'').trim();if(!/^\d+(?:[.,]\d+)*$/.test(s))return NaN;return Number(s.includes(',')?s.replace(/\./g,'').replace(',','.'):s);}
const numberToken='([0-9]+(?:[.,][0-9]+)*)';
function numberField(s,re){const m=s.match(re);return m?numeric(m[1]):NaN;}
const labelQty=/\b(?:Qtde|Qtd|Quantidade)\.?\s*:\s*/i;
const qtyRe=new RegExp(labelQty.source+numberToken,'i');
const unitRe=/\bUN(?:idade)?\.?\s*:\s*([^\s:]+(?: [^\s:]+)?)(?=\s+Vl\.?\s*Unit|\s*$)/i;
const priceRe=new RegExp('\\bVl\\.?\\s*Unit(?:ário)?\\.?\\s*:\\s*'+numberToken,'i');
const lineTotalRe=new RegExp('\\bVl\\.?\\s*Total\\s*:?\\s*(?:R\\$\\s*)?'+numberToken,'i');
const codeRe=/\(\s*C[oó]digo\s*:\s*([^)]+)\)/i;
function validItem(i){return i&&i.name&&i.name.length<=180&&i.code.length<=60&&i.unit&&i.unit.length<=12&&Number.isFinite(i.quantity)&&i.quantity>=0.000001&&i.quantity<=100000&&Number.isFinite(i.unitPrice)&&i.unitPrice>=0&&i.unitPrice<=1000000;}
function item(name,code,quantity,unit,unitPrice,reportedTotal){
 const result={name:name.trim(),code:code.trim(),quantity,unit:unit.trim(),unitPrice,discount:0};
 if(!validItem(result))return null;
 if(Number.isFinite(reportedTotal)&&reportedTotal>=0)result.reportedTotal=reportedTotal;
 return result;
}
function metadata(text,key){
 const lines=text.split('\n').map(s=>s.trim()).filter(Boolean);
 const cnpjMatch=text.match(/\bCNPJ\s*:\s*([\d./-]{14,18})/i);
 const cnpj=cnpjMatch?.[1].replace(/\D/g,'');
 if(cnpj&&cnpj!==key.slice(6,20))return null;
 const ix=lines.findIndex(s=>/\bCNPJ\s*:/i.test(s));
 const store=ix>0?lines[ix-1].trim():'';
 const total=numberField(text,new RegExp('Valor\\s+a\\s+pagar\\s*(?:R\\$)?\\s*:?\\s*'+numberToken,'i'));
 const count=numberField(text,new RegExp('Qtd\\.?\\s*total\\s*de\\s*itens\\s*:?\\s*'+numberToken,'i'));
 const dateMatch=text.match(/\bEmiss[aã]o\s*:\s*(\d{2})\/(\d{2})\/(\d{4})/i);
 const date=dateMatch?dateMatch[3]+'-'+dateMatch[2]+'-'+dateMatch[1]:'';
 return {key,cnpj:key.slice(6,20),...(store&&store.length<=160&&!/CNPJ|NFC-e|consulta/i.test(store)?{store}:{}),...(Number.isFinite(total)&&total>0?{total}:{}),...(date&&date.slice(2,4)+date.slice(5,7)===key.slice(2,6)?{date}:{}),count};
}
function finish(items,text,key){
 if(!items.length||items.length>300||items.some(i=>!i))return null;
 const meta=metadata(text,key);if(!meta||(Number.isFinite(meta.count)&&meta.count!==items.length))return null;
 const {count,...data}=meta;
 // Keep unit prices intact; never fabricate a discount from rounding or a gross/net difference.
 const hasReported=items.every(i=>Number.isFinite(i.reportedTotal));
 const lineDifference=items.some(i=>Number.isFinite(i.reportedTotal)&&Math.round(i.reportedTotal*100)!==Math.round(i.quantity*i.unitPrice*100));
 const reportedSubtotal=hasReported?items.reduce((n,i)=>n+Math.round(i.reportedTotal*100),0)/100:null;
 return {...data,items,reviewTotals:lineDifference||(hasReported&&Number.isFinite(data.total)&&Math.round(data.total*100)!==Math.round(reportedSubtotal*100))};
}
export function parseReceiptText(raw,key){
 if(typeof raw!=='string'||raw.length>300000||!/^\d{44}$/.test(key))return null;
 const text=raw.replace(/\r/g,'').replace(/\u00a0/g,' ').replace(/[ \t]+/g,' ');
 // Each public receipt product has a code and the three labelled fields.
 const matches=[...text.matchAll(/\(\s*C[oó]digo\s*:\s*([^)]+)\)/gi)];
 if(!matches.length||matches.length>300)return null;
 const items=[];
 for(let i=0;i<matches.length;i++){
  const m=matches[i],before=text.slice(0,m.index),lineStart=before.lastIndexOf('\n')+1;
  const name=before.slice(lineStart).trim()||before.trimEnd().split('\n').at(-1)||'';
  const after=text.slice(m.index+m[0].length,i+1<matches.length?matches[i+1].index:text.length);
  // Don't allow missing row fields to be borrowed from the following item.
  const quantity=numberField(after,qtyRe),unit=after.match(unitRe)?.[1]||'',unitPrice=numberField(after,priceRe),reportedTotal=numberField(after,lineTotalRe);
  items.push(item(name,m[1],quantity,unit,unitPrice,reportedTotal));
 }
 return finish(items,text,key);
}
function field(html,cls){
 const re=new RegExp('<([a-z][\\w]*)\\b[^>]*\\bclass\\s*=\\s*["\\x27][^"\\x27]*\\b'+cls+'\\b[^"\\x27]*["\\x27][^>]*>([\\s\\S]*?)</\\1\\s*>','i');
 return decodeHtml(html.match(re)?.[2]||'');
}
export function parseReceiptHtml(html,key){
 if(typeof html!=='string'||html.length>1100000||!/^\d{44}$/.test(key))return null;
 const text=pageText(html);
 const rows=[...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)].map(m=>m[1]).filter(r=>field(r,'txtTit'));
 if(rows.length&&rows.length<=300){
  const items=rows.map(r=>{
   const row=decodeHtml(r),name=field(r,'txtTit'),code=field(r,'RCod').match(codeRe)?.[1]||row.match(codeRe)?.[1]||'';
   const quantity=numberField(field(r,'Rqtd'),qtyRe),unit=field(r,'RUN').replace(/^Un(?:idade)?\.?\s*:\s*/i,''),unitPrice=numberField(field(r,'RvlUnit'),priceRe);
   const total=numberField(row,lineTotalRe);
   return item(name,code,quantity,unit,unitPrice,total);
  });
  const result=finish(items,text,key);if(result)return result;
 }
 return parseReceiptText(text,key);
}
