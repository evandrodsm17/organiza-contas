import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fail } from './domain.mjs';
import { normalizeGtin, buildCatalog } from './product-catalog.mjs';
const run=promisify(execFile);
const normalized=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export const MAX_LABEL_BYTES=2*1024*1024;
let processing=0;

// Accept a bounded JPEG from the browser's canvas; never pass arbitrary files to OCR.
export function jpegSize(data) {
  if(!Buffer.isBuffer(data)||data.length<12||data.length>MAX_LABEL_BYTES||data[0]!==0xff||data[1]!==0xd8)fail(400,'Envie uma imagem JPEG da etiqueta.');
  let i=2;
  while(i+4<=data.length){
    if(data[i++]!==0xff)break;
    while(data[i]===0xff)i++;
    const marker=data[i++];
    if(marker===0xda||marker===0xd9)break;
    if(marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;
    if(i+2>data.length)break;
    const length=data.readUInt16BE(i);
    if(length<2||i+length>data.length)break;
    if([0xc0,0xc1,0xc2].includes(marker)&&length>=8){
      const h=data.readUInt16BE(i+3),w=data.readUInt16BE(i+5),components=data[i+7];
      if(!w||!h||w>2200||h>2200||w*h>4_000_000||![1,3].includes(components)||data[i+2]!==8)fail(400,'Dimensões da foto inválidas. Enquadre apenas a etiqueta.');
      return {width:w,height:h};
    }
    i+=length;
  }
  fail(400,'Foto JPEG inválida.');
}

export function parseLabelTsv(tsv){
  const groups=new Map();
  for(const row of String(tsv||'').split(/\r?\n/).slice(1)){
    const c=row.split('\t');if(c[0]!=='5'||c.length<12)continue;
    const text=c.slice(11).join('\t').trim(),left=Number(c[6]),top=Number(c[7]),width=Number(c[8]),height=Number(c[9]);
    if(!text||![left,top,width,height].every(Number.isFinite)||width<=0||height<=0)continue;
    const key=c.slice(1,5).join(':');
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push({text,left,top,width,height});
  }
  const lines=[...groups.values()].map(words=>{
    words.sort((a,b)=>a.left-b.left);
    const text=words.map(w=>w.text).join(' '),left=Math.min(...words.map(w=>w.left)),top=Math.min(...words.map(w=>w.top)),right=Math.max(...words.map(w=>w.left+w.width)),bottom=Math.max(...words.map(w=>w.top+w.height));
    return {text,words,left,top,right,bottom,x:(left+right)/2,y:(top+bottom)/2,height:bottom-top};
  });
  const anchors=[];
  for(const line of lines)for(const word of line.words){
    const t=normalized(word.text);
    if(/\b(varejo|atacado)\b/.test(t))anchors.push({kind:t.includes('varejo')?'retail':'wholesale',x:word.left+word.width/2,y:word.top+word.height/2,height:word.height});
  }
  const prices=[];
  for(const l of lines){
    if(/\b(fd\s*c\s*\/|fardo\s*c\s*\/|cx\s*c\s*\/|leve\s*\+|pague)\b/i.test(normalized(l.text)))continue;
    for(const word of l.words){
      const w=word.text.replace(/^[Rr][\$s]\s*/,'').replace(/^[\$]/,'');
      if(!/^\d{1,5}(?:\.\d{3})*,\d{2}$/.test(w))continue;
      const value=Number(w.replace(/\./g,'').replace(',','.'));
      if(!(value>0&&value<=100000))continue;
      // Reject package quantities, measurements and explicit pack totals.
      if(/\b(?:fd|fardo|cx|caixa|kit|quantidade|qtd)\b/i.test(normalized(l.text)))continue;
      const price={value,x:word.left+word.width/2,y:word.top+word.height/2,height:word.height,currency:/\bR[\$s]/i.test(l.text)};
      prices.push(price);
    }
  }
  function distance(anchor,p){return Math.abs(anchor.x-p.x)+Math.max(0,p.y-anchor.y)*0.45;}
  function associated(p,a){
    if(p.y<a.y-Math.max(a.height,p.height)*0.45)return false;
    return !anchors.some(other=>other!==a&&distance(other,p)+Math.max(a.height,other.height)*0.5<distance(a,p));
  }
  const retail=anchors.filter(a=>a.kind==='retail');
  const wholesale=anchors.filter(a=>a.kind==='wholesale');
  let candidate=null,priceSource='';
  if(retail.length){
    const ranked=retail.flatMap(a=>prices.filter(p=>associated(p,a)).map(p=>({p,score:distance(a,p)}))).sort((a,b)=>a.score-b.score);
    if(ranked.length){candidate=ranked[0].p;priceSource='varejo';}
  }else if(!wholesale.length){
    const unique=[...new Set(prices.map(p=>p.value))];
    if(unique.length===1){candidate=prices.find(p=>p.value===unique[0]);priceSource='etiqueta';}
  }
  // Prefer a substantial product-name line above the price markers, not the barcode or promotion text.
  const anchorTop=anchors.length?Math.min(...anchors.map(a=>a.y)):Infinity;
  const description=lines.filter(l=>l.y<anchorTop&&l.text.length>=4&&/[\p{L}]{3}/u.test(l.text)&&!/(?:\b(?:varejo|atacado|preco|oferta|promocao|pague|leve|validade|codigo|fardo)\b|R\$)/i.test(normalized(l.text))&&!/^\d+[\d\s/.-]*$/.test(l.text))
    .sort((a,b)=>(b.text.length+b.height*0.3)-(a.text.length+a.height*0.3))[0]?.text.slice(0,180)||'';
  const codes=[...new Set(lines.flatMap(l=>(l.text.match(/(?<!\d)(?:\d{14}|\d{13}|\d{12}|\d{8})(?!\d)/g)||[]).filter(normalizeGtin)))];
  return {name:description,price:candidate?.value??null,priceSource,barcode:codes.length===1?codes[0]:'',hasWholesale:wholesale.length>0};
}

export async function readCartLabel(data){
  jpegSize(data);
  if(processing>=1)fail(429,'O leitor está ocupado. Tente novamente em alguns segundos.');
  processing++;
  let dir;
  try{
    dir=await mkdtemp(join(tmpdir(),'organiza-label-'));
    const file=join(dir,'label.jpg');await writeFile(file,data,{mode:0o600});
    const options={timeout:9000,maxBuffer:512*1024,env:{PATH:process.env.PATH||'/usr/bin:/bin',LANG:'C.UTF-8',OMP_THREAD_LIMIT:'1'}};
    const [ocr,barcode]=await Promise.allSettled([
      run('tesseract',[file,'stdout','-l','por+eng','--psm','11','tsv'],options).catch(e=>{
        // Local developer installations may only have English.
        if(e.code==='ENOENT'||e.killed)throw e;
        return run('tesseract',[file,'stdout','-l','eng','--psm','11','tsv'],options);
      }),
      run('zbarimg',['--quiet','--raw',file],options)
    ]);
    const result=ocr.status==='fulfilled'?parseLabelTsv(ocr.value.stdout):{name:'',price:null,priceSource:'',barcode:'',hasWholesale:false};
    if(barcode.status==='fulfilled'){
      const valid=[...new Set(barcode.value.stdout.split(/\r?\n/).map(s=>s.trim()).filter(normalizeGtin))];
      if(valid.length===1){result.barcode=valid[0];result.barcodeSource='scanner';}
      else if(valid.length>1){result.barcode='';result.barcodeSource='multiple';}
    }
    if(result.barcode&&!result.barcodeSource)result.barcodeSource='ocr';
    if(ocr.status==='rejected'&&barcode.status==='rejected')fail(503,'Não foi possível ler a etiqueta. Preencha os dados manualmente.');
    return result;
  }finally{if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{});processing--;}
}

export function lookupCartProduct(db,mid,raw){
  const gtin=normalizeGtin(raw);if(!gtin)fail(400,'Código de barras inválido ou não compatível com GTIN.');
  const rows=db.prepare("SELECT id,data FROM purchases WHERE management_id=? ORDER BY json_extract(data,'$.date') DESC,id DESC LIMIT 500").all(mid);
  const matches=buildCatalog(rows.map(r=>({...JSON.parse(r.data),id:r.id}))).filter(p=>p.gtin===gtin);
  // Different units may refer to different sale bases. Never infer a price in that case.
  if(matches.length!==1)return null;
  const {name,unit,latest,latestDate,latestStore}=matches[0];
  return {name,unit,price:Math.round(latest*100)/100,date:latestDate,store:latestStore};
}

export async function cartLabelRoute({store,mid,user,method,parts,req,res,body,json,access}){
  access(mid,user,'editor');
  if(method==='GET'&&parts[4]==='cart-product'){
    const code=new URL(req.url,'http://localhost').searchParams.get('gtin')||'';
    return json(res,lookupCartProduct(store.db,mid,code));
  }
  if(method==='POST'&&parts[4]==='cart-label'){
    if(String(req.headers['content-type']||'').split(';')[0]!=='image/jpeg')fail(415,'Envie uma foto JPEG.');
    const data=await body(req,MAX_LABEL_BYTES,true);
    return json(res,await readCartLabel(data));
  }
  fail(405,'Operação não disponível.');
}
