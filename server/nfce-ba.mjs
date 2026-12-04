import { validKey, inspectBahiaQr, BA_PORTAL, BA_KEY_PORTAL } from '../assets/js/nfce-qr.js';
import { parseReceiptHtml } from '../assets/js/receipt-danfe.js';
export { validKey, BA_PORTAL, BA_KEY_PORTAL };
export function qrPayload(raw){const result=inspectBahiaQr(raw);return result.url?{key:result.key,url:result.url}:null;}
export function parsePublicReceipt(html,key){return parseReceiptHtml(html,key);}
const failure=(message,status=422)=>Object.assign(new Error(message),{status});
export function connectionReason(error){
 const code=error?.cause?.code||error?.code||error?.name;
 if(['CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','SELF_SIGNED_CERT_IN_CHAIN','DEPTH_ZERO_SELF_SIGNED_CERT','ERR_TLS_CERT_ALTNAME_INVALID','CERT_NOT_YET_VALID'].includes(code))return 'certificado TLS não validado';
 if(['ENOTFOUND','EAI_AGAIN'].includes(code))return 'falha de DNS';
 if(['UND_ERR_CONNECT_TIMEOUT','ETIMEDOUT','TimeoutError','AbortError'].includes(code))return 'tempo limite excedido';
 if(['ECONNREFUSED','ECONNRESET','EHOSTUNREACH','ENETUNREACH'].includes(code))return 'conexão indisponível';
 return 'falha de conexão';
}
export async function lookupBahia(raw,fetcher=fetch,{allowHttp=false}={}){
 const qr=inspectBahiaQr(raw);if(!qr.url)throw failure(qr.error,400);
 const expected=new URL(qr.url).searchParams.get('p');
 if(allowHttp===true&&!qr.httpUrl)throw failure('A alternativa HTTP só está disponível quando o QR original usa HTTP.',400);
 let url=allowHttp===true?qr.httpUrl:qr.url,response;
 const signal=AbortSignal.timeout(15000);
 for(let hop=0;hop<=2;hop++){
  try{response=await fetcher(url,{redirect:'manual',signal,headers:{Accept:'text/html,application/xhtml+xml','Accept-Language':'pt-BR,pt;q=0.9'}});}
  catch(error){const protocol=new URL(url).protocol==='https:'?'HTTPS':'HTTP';throw failure('Não foi possível conectar à SEFAZ por '+protocol+' ('+connectionReason(error)+'). '+(qr.httpUrl&&allowHttp!==true?'Você pode autorizar a consulta HTTP oficial ou colar os dados do portal.':'Abra a nota no portal e cole os dados.'),502);}
  if(![301,302,303,307,308].includes(response.status))break;
  const location=response.headers.get('location');
  let next;try{next=new URL(location||'',url);}catch{throw failure('Redirecionamento inválido da SEFAZ.');}
  const checked=inspectBahiaQr(next.href);
  if(hop===2||!location||next.protocol!=='https:'||!checked.url||new URL(checked.url).searchParams.get('p')!==expected){await response.body?.cancel();throw failure('A SEFAZ redirecionou para uma consulta não suportada. Abra a nota no portal e cole os dados.');}
  await response.body?.cancel();url=checked.url;
 }
 if(!response.ok||!response.body||!/text\/html|application\/xhtml\+xml/i.test(response.headers.get('content-type')||''))throw failure('A SEFAZ não retornou a nota em HTML (HTTP '+response.status+'). Abra o portal e cole os dados.');
 const reader=response.body.getReader();let size=0;const chunks=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1024*1024){await reader.cancel();throw Error('Limite de resposta');}chunks.push(Buffer.from(value));}}catch{throw failure('Não foi possível ler a resposta da SEFAZ.',502);}
 const bytes=Buffer.concat(chunks);
 const header=response.headers.get('content-type')||'';
 const declared=header+' '+bytes.subarray(0,2048).toString('latin1');
 const encoding=/iso-8859-1|windows-1252/i.test(declared)?'windows-1252':'utf-8';
 const result=parsePublicReceipt(new TextDecoder(encoding).decode(bytes),qr.key);
 if(!result)throw failure('A SEFAZ respondeu, mas os produtos não foram reconhecidos. Abra a nota no portal e cole os dados ou importe o XML.');
 return {...result,transport:allowHttp===true?'http-opt-in':'https'};
}
