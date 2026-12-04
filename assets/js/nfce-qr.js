// Shared QR validation for browser and backend. No invented fiscal parameters.
export const BA_PORTAL='https://nfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx';
export const BA_KEY_PORTAL='https://nfe.sefaz.ba.gov.br/servicos/nfce/modulos/geral/NFCEC_consulta_chave_acesso.aspx';
const paths=new Set([new URL(BA_PORTAL).pathname.toLowerCase(),new URL(BA_KEY_PORTAL).pathname.toLowerCase()]);
export function validKey(key){
 if(typeof key!=='string'||!/^\d{20}65\d{22}$/.test(key))return false;
 let sum=0,weight=2;for(let i=42;i>=0;i--){sum+=Number(key[i])*weight;weight=weight===9?2:weight+1;}
 const digit=11-sum%11;return Number(key[43])===(digit>=10?0:digit);
}
export function inspectBahiaQr(raw){
 const s=String(raw??'').trim();let key='',parts=[],portal=BA_PORTAL,printedHttp=false;
 if(/^\d{44}$/.test(s))key=s;
 else{
  try{
   const u=new URL(s);
   if(s.length>2048||!['https:','http:'].includes(u.protocol)||u.hostname!=='nfe.sefaz.ba.gov.br'||u.port||u.username||u.password||!paths.has(u.pathname.toLowerCase()))return {key:'',error:'Endereço de consulta não reconhecido da SEFAZ-BA.'};
   printedHttp=u.protocol==='http:';
   portal=u.pathname.toLowerCase()===new URL(BA_KEY_PORTAL).pathname.toLowerCase()?BA_KEY_PORTAL:BA_PORTAL;
   if(u.searchParams.getAll('p').length!==1)return {key:'',error:'QR Code sem parâmetro de consulta válido.'};
   parts=(u.searchParams.get('p')||'').split('|');key=parts[0];
  }catch{return {key:'',error:'Informe o link completo do QR Code ou a chave de 44 dígitos.'};}
 }
 if(!validKey(key)||!key.startsWith('29'))return {key:'',error:'Chave NFC-e da Bahia inválida.'};
 const bad=error=>({key,error});
 if(parts.length<3||parts.some((p,i)=>i<3&&!p))return bad('Chave válida, mas QR Code incompleto. Escaneie novamente ou consulte pela chave no portal oficial.');
 const version=parts[1],environment=parts[2];
 if(environment!=='1')return bad('O QR Code não indica ambiente de produção.');
 const isOffline=key[34]==='9';
 const id=s=>/^\d{1,6}$/.test(s||''),hash=s=>/^[a-fA-F0-9]{40}$/.test(s||'');
 if(version==='2'){
  if(isOffline){
   if(parts.length!==8||!/^\d{2}$/.test(parts[3])||!/^\d+\.\d{2}$/.test(parts[4])||!/^[a-fA-F0-9]+$/.test(parts[5])||!id(parts[6])||!hash(parts[7]))return bad('QR Code versão 2 em contingência incompleto ou inválido. Consulte pela chave.');
  }else if(parts.length!==5||!id(parts[3])||!hash(parts[4]))return bad('QR Code versão 2 incompleto: faltam parâmetros válidos de identificação ou hash. Consulte pela chave.');
 }else if(version==='3'){
  if(isOffline)return bad('QR Code versão 3 em contingência ainda não suportado para importação automática. Consulte pela chave.');
  if(parts.length!==3)return bad('QR Code versão 3 inválido. Consulte pela chave.');
 }else return bad('Versão do QR Code não suportada. Consulte pela chave.');
 const url=portal+'?p='+parts.join('|');
 return {key,url,...(printedHttp?{httpUrl:url.replace(/^https:/,'http:')}:{})};
}
