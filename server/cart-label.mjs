import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fail } from './domain.mjs';
import { normalizeGtin, buildCatalog } from './product-catalog.mjs';
const run=promisify(execFile);
const imageLimits=['-limit','thread','1','-limit','memory','64MiB','-limit','map','128MiB','-limit','disk','0','-limit','time','4'];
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

// OCR confidence is not a guarantee. Keep coordinates and the raw token for
// a second, independent reading of the actual price instead of "fixing" digits.
function parseWords(tsv){
  const groups=new Map();
  for(const row of String(tsv||'').split(/\r?\n/).slice(1)){
    const c=row.split('\t');if(c[0]!=='5'||c.length<12)continue;
    const text=c.slice(11).join('\t').trim(),left=Number(c[6]),top=Number(c[7]),width=Number(c[8]),height=Number(c[9]);
    if(!text||![left,top,width,height].every(Number.isFinite)||width<=0||height<=0)continue;
    const key=c.slice(1,5).join(':');
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push({text,left,top,width,height,confidence:Math.max(0,Number(c[10])||0)});
  }
  return [...groups.values()].map(words=>{
    words.sort((a,b)=>a.left-b.left);
    const text=words.map(w=>w.text).join(' '),left=Math.min(...words.map(w=>w.left)),top=Math.min(...words.map(w=>w.top)),right=Math.max(...words.map(w=>w.left+w.width)),bottom=Math.max(...words.map(w=>w.top+w.height));
    return {text,words,left,top,right,bottom,x:(left+right)/2,y:(top+bottom)/2,height:bottom-top};
  });
}
const currencyPrefix=/^(?:R\$|Rs|\$)\s*/i;
function priceValue(raw){
  const w=raw.replace(currencyPrefix,'');
  // Decimal comma or a single decimal point misread by OCR. Never infer
  // cents from an integer or a barcode, nor delete a leading numeric digit.
  if(!/^(?:\d{1,5}(?:\.\d{3})*,\d{2}|\d{1,5}\.\d{2})$/.test(w))return null;
  const value=Number(w.includes(',')?w.replace(/\./g,'').replace(',','.'):w);
  return value>0&&value<=100000?value:null;
}
function anchorKind(text){
  const t=normalized(text).replace(/[^a-z]/g,'');
  if(t==='varejo')return 'retail';
  // Common OCR substitution: "Alacado" and "Atacaclo". A damaged
  // wholesale marker must not cause the wholesale price to become retail.
  if(/^(?:atacado|alacado|atacaclo|atacadc|atacaco)$/.test(t))return 'wholesale';
  return '';
}
function analyzeLabelTsv(tsv){
  const lines=parseWords(tsv),words=lines.flatMap(l=>l.words);
  const anchors=[];
  for(const line of lines)for(const word of line.words){
    const kind=anchorKind(word.text);
    if(kind)anchors.push({kind,x:word.left+word.width/2,y:word.top+word.height/2,height:word.height});
  }
  const prices=[];
  for(const l of lines){
    if(/\b(fd\s*c\s*\/|fardo\s*c\s*\/|cx\s*c\s*\/|leve\s*\+|pague)\b/i.test(normalized(l.text)))continue;
    for(const word of l.words){
      const value=priceValue(word.text);
      // Even a malformed currency/price token can locate the crop, but it
      // must never itself populate the field (e.g. OCR yields '"812,49').
      if(value===null&&!/^\W*\d{1,5}(?:\.\d{3})*[, .]\d{2}$/.test(word.text))continue;
      if(/\b(?:fd|fardo|cx|caixa|kit|quantidade|qtd)\b/i.test(normalized(l.text)))continue;
      let left=word.left,top=word.top,right=word.left+word.width,bottom=word.top+word.height;
      // Capture a separate currency symbol as well; Tesseract can put it
      // in another line/block despite its visual proximity to the number.
      const token=words.filter(w=>w!==word&&/^(?:R\$|Rs|\$|8s)$/i.test(w.text)&&w.left+w.width<=left&&left-w.left<word.height*2.0&&Math.abs(w.top+w.height/2-(word.top+word.height/2))<word.height*.45)
        .sort((a,b)=>b.left-a.left)[0];
      if(token){left=token.left;top=Math.min(top,token.top);bottom=Math.max(bottom,token.top+token.height);}
      const price={value,x:word.left+word.width/2,y:word.top+word.height/2,height:word.height,confidence:word.confidence,left,top,right,bottom};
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
    const ranked=retail.flatMap(a=>prices.filter(p=>associated(p,a)&&p.y<=a.y+Math.max(a.height,p.height)*4&&Math.abs(a.x-p.x)<=Math.max(a.height,p.height)*5).map(p=>({p,score:distance(a,p)}))).sort((a,b)=>a.score-b.score);
    if(ranked.length){
      const first=ranked[0],second=ranked.find(item=>item.p!==first.p);
      // Nearby competing prices within the same retail area are ambiguous.
      if(!second||second.p.value===first.p.value||second.score-first.score>Math.max(first.p.height,second.p.height)*.5){candidate=first.p;priceSource='varejo';}
    }
  }else if(!wholesale.length){
    if(prices.length===1){candidate=prices[0];priceSource='etiqueta';}
  }
  // Prefer a substantial product-name line above the price markers, not the barcode or promotion text.
  const anchorTop=anchors.length?Math.min(...anchors.map(a=>a.y)):Infinity;
  const description=lines.filter(l=>l.y<anchorTop&&l.text.length>=4&&/[\p{L}]{3}/u.test(l.text)&&!/(?:\b(?:varejo|atacado|preco|oferta|promocao|pague|leve|validade|codigo|fardo)\b|R\$)/i.test(normalized(l.text))&&!/^\d+[\d\s/.-]*$/.test(l.text))
    .sort((a,b)=>(b.text.length+b.height*0.3)-(a.text.length+a.height*0.3))[0]?.text.slice(0,180)||'';
  const codes=[...new Set(lines.flatMap(l=>(l.text.match(/(?<!\d)(?:\d{14}|\d{13}|\d{12}|\d{8})(?!\d)/g)||[]).filter(normalizeGtin)))];
  return {result:{name:description,price:null,priceSource:'',barcode:codes.length===1?codes[0]:'',hasWholesale:wholesale.length>0},candidate,priceSource};
}
export function parseLabelTsv(tsv){
  const {result,candidate,priceSource}=analyzeLabelTsv(tsv);
  // This pure layout parser is not responsible for confirming an OCR price.
  // Return only unambiguous high-confidence initial suggestions.
  if(candidate?.value!=null&&candidate.confidence>=70){result.price=candidate.value;result.priceSource=priceSource;}
  return result;
}
function focusedPrice(tsv){
  const words=parseWords(tsv).flatMap(l=>l.words);
  const currency=words.some(w=>/^(?:R\$|Rs|\$|8s|®\$|°\$)$/i.test(w.text)||currencyPrefix.test(w.text));
  const matches=words.map(w=>({value:priceValue(w.text),confidence:w.confidence,currency})).filter(w=>w.value!==null);
  if(matches.length!==1)return null;
  return matches[0];
}
export function confirmedPrice(initial,gray,binary){
  // Agree on the isolated price across two different preprocessing methods.
  // If the original was very confident but disagrees, abstain rather than
  // silently replacing a potentially legitimate three-digit price.
  if(!gray||!binary||gray.value!==binary.value||Math.max(gray.confidence,binary.confidence)<45)return null;
  if(initial?.value!=null&&initial.confidence>=85&&initial.value!==gray.value)return null;
  // A low-confidence result without a separate currency sign needs stronger
  // agreement, not merely the repeated misrecognition of a merged glyph.
  if((initial?.confidence??0)<70&&!gray.currency&&!binary.currency&&Math.min(gray.confidence,binary.confidence)<75)return null;
  return gray.value;
}
async function verifyPrice(file,dir,bounds,candidate,options){
  // Geometry comes only from bounded OCR boxes, never from request strings.
  const padX=Math.max(2,Math.round(candidate.height*.17)),padY=Math.max(2,Math.round(candidate.height*.09));
  const left=Math.max(0,candidate.left-padX),top=Math.max(0,candidate.top-padY);
  const right=Math.min(bounds.width,candidate.right+padX),bottom=Math.min(bounds.height,candidate.bottom+padY);
  if(right<=left||bottom<=top||right-left<8||bottom-top<8)return null;
  const geometry=`${right-left}x${bottom-top}+${left}+${top}`;
  const cropped=join(dir,'price.png'),binary=join(dir,'price-binary.png');
  // The JPEG is validated and is stored in a private per-request folder.
  // Use explicit formats and bounded output, and never invoke a shell.
  try{
    const focusOptions={...options,timeout:4000};
    await run('convert',[...imageLimits,'JPEG:'+file,'-crop',geometry,'+repage','-colorspace','gray','-contrast-stretch','1%x1%','-resize','600x400','-bordercolor','white','-border','20','PNG:'+cropped],focusOptions);
    await run('convert',[...imageLimits,'PNG:'+cropped,'-threshold','55%','PNG:'+binary],focusOptions);
    const passes=await Promise.allSettled([cropped,binary].map(image=>run('tesseract',[image,'stdout','-l','eng','--psm','7','tsv'],focusOptions)));
    if(passes.some(pass=>pass.status!=='fulfilled'))return null;
    return confirmedPrice(candidate,...passes.map(pass=>focusedPrice(pass.value.stdout)));
  }catch{return null;}
}

export async function readCartLabel(data){
  const bounds=jpegSize(data);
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
    const analysis=analyzeLabelTsv(ocr.status==='fulfilled'?ocr.value.stdout:'');
    let {result,candidate,priceSource}=analysis;
    // A dark shelf surrounding a bright label can make sparse page OCR
    // overlook the whole text region. Try a high-contrast copy only when
    // neither name nor price location could be found, preserving geometry.
    // Do not use the fallback to override an existing or ambiguous price,
    // and require an explicit retail marker before suggesting its value.
    if(ocr.status==='fulfilled'&&!result.name&&!candidate){
      try{
        const threshold=join(dir,'label-contrast.png'),fallbackOptions={...options,timeout:4000};
        await run('convert',[...imageLimits,'JPEG:'+file,'-colorspace','gray','-contrast-stretch','1%x1%','-threshold','60%','PNG:'+threshold],fallbackOptions);
        const fallback=analyzeLabelTsv((await run('tesseract',[threshold,'stdout','-l','por+eng','--psm','11','tsv'],fallbackOptions)).stdout);
        if(fallback.result.name){
          result.name=fallback.result.name;result.hasWholesale||=fallback.result.hasWholesale;
          if(!result.barcode)result.barcode=fallback.result.barcode;
          else if(fallback.result.barcode&&fallback.result.barcode!==result.barcode)result.barcode='';
          if(fallback.priceSource==='varejo'){candidate=fallback.candidate;priceSource='varejo';}
        }
      }catch{/* Retain the original reading; no speculative price. */}
    }
    if(candidate){
      const price=await verifyPrice(file,dir,bounds,candidate,options);
      if(price!==null){result.price=price;result.priceSource=priceSource;}
    }
    result.priceUncertain=ocr.status==='fulfilled'&&result.price===null;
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
