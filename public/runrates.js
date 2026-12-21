// OPPO CZ runrates dashboard: reads the partners' weekly sell-out reports and the e-shop export in the browser,
// cleans them into one dataset, and publishes it through /api/runrates so everyone sees the same numbers.
"use strict";
{
/* ================= utilities ================= */
const $=s=>document.querySelector(s);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const xesc=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'');
const norm=s=>String(s??'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
const NB=' ';
const fmt=(n,d=0)=>n==null||!isFinite(n)?'–':Number(n).toLocaleString('en-US',{maximumFractionDigits:d,minimumFractionDigits:d}).replace(/,/g,NB);
const fmtK=n=>n==null||!isFinite(n)?'–':Math.abs(n)>=1e6?fmt(n/1e6,2)+'M':Math.abs(n)>=1e4?fmt(n/1e3,0)+'k':fmt(n);
const pct=(a,b)=>b?((a-b)/Math.abs(b)*100):null;
const num=v=>{if(v==null||v==='')return null;if(typeof v==='number')return isFinite(v)?v:null;const s=String(v).replace(/[\s  ]/g,'').replace(',','.');return /^-?\d*\.?\d+$/.test(s)?+s:null};
const eanOf=v=>{if(v==null)return'';if(typeof v==='number')return v>1e6?String(Math.round(v)):'';const s=String(v).trim().replace(/\.0+$/,'');return /^\d{8,14}$/.test(s)?s:''};
const uid=()=>Math.random().toString(36).slice(2,10);
const tick=()=>new Promise(r=>setTimeout(r,20));
const sum=a=>a.reduce((x,y)=>x+(y||0),0);
const load=(k,d)=>{try{const v=localStorage.getItem('oppo-rr-'+k);return v?JSON.parse(v):d}catch(e){return d}};
const store=(k,v)=>{try{localStorage.setItem('oppo-rr-'+k,JSON.stringify(v))}catch(e){}};
const toast=(m,ms=3200)=>{const t=$('#toast');t.textContent=m;t.style.display='block';clearTimeout(toast.h);toast.h=setTimeout(()=>t.style.display='none',ms)};
const status=m=>{const e=document.getElementById('pubMsg');if(e)e.textContent=m||''};

/* ---- ISO weeks: key = yy*100+ww (2648 = 2026 W48) ---- */
const isoWeek=d=>{const t=new Date(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate()));const day=t.getUTCDay()||7;t.setUTCDate(t.getUTCDate()+4-day);const y=t.getUTCFullYear();const w=Math.ceil(((t-Date.UTC(y,0,1))/864e5+1)/7);return (y%100)*100+w};
const wInYear=y=>isoWeek(new Date(y,11,28))%100;
const nextW=k=>{const y=Math.floor(k/100),w=k%100;return w>=wInYear(2000+y)?(y+1)*100+1:k+1};
const prevW=k=>{const y=Math.floor(k/100),w=k%100;return w>1?k-1:(y-1)*100+wInYear(2000+y-1)};
const backW=(k,n)=>{for(let i=0;i<n;i++)k=prevW(k);return k};
const wkMon=k=>{const y=2000+Math.floor(k/100),w=k%100;const j=new Date(Date.UTC(y,0,4));const d=j.getUTCDay()||7;return new Date(Date.UTC(y,0,4-d+1+(w-1)*7))};
const dd=d=>`${d.getUTCDate()}.${d.getUTCMonth()+1}.`;
const wkRangeS=k=>{const m=wkMon(k);const s=new Date(m.getTime()+6*864e5);return `${dd(m)}–${dd(s)}`};
const wkRange=k=>{const m=wkMon(k);const s=new Date(m.getTime()+6*864e5);return `${dd(m)}–${dd(s)}${s.getUTCFullYear()}`};
const wkCode=k=>`${Math.floor(k/100)}W${k%100}`;
const wkParse=s=>{const m=/^(\d{2})W(\d{1,2})$/i.exec(String(s??'').trim());return m?(+m[1])*100+(+m[2]):null};
let MAINY=26;
const wkL=k=>k==null?'–':(Math.floor(k/100)===MAINY?`W${k%100}`:`W${k%100}·${Math.floor(k/100)}`);
const weeksBetween=(a,b)=>{const r=[];if(a==null||b==null)return r;let k=a;let g=0;while(k<=b&&g++<400){r.push(k);k=nextW(k)}return r};
const localDay=v=>{if(v instanceof Date&&!isNaN(v))return new Date(new Date(v.getTime()+12*36e5).toDateString());if(typeof v==='number'&&v>20000&&v<80000){return new Date(Math.round((v-25569)*864e5)+12*36e5)}if(typeof v==='string'){let m=/^(\d{4})-(\d{2})-(\d{2})/.exec(v);if(m)return new Date(+m[1],+m[2]-1,+m[3]);m=/^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/.exec(v);if(m)return new Date(+m[3],+m[2]-1,+m[1])}return null};
const lastDoneWeek=()=>{const d=new Date();d.setDate(d.getDate()-7);return isoWeek(d)};
const mode=a=>{const c={};let b=null;for(const x of a){if(x==null)continue;c[x]=(c[x]||0)+1;if(b==null||c[x]>c[b])b=x}return b==null?null:+b};
const fileWeek=name=>{const m=/(?:^|[^a-z0-9])w(?:eek)?[ _-]?(\d{1,2})(?![0-9])/i.exec(name)||/20(\d{2})(\d{2})(?!\d)/.exec(name);if(!m)return null;if(m.length===3){const w=+m[2];return w>=1&&w<=53?(+m[1])*100+w:null}const w=+m[1];return w>=1&&w<=53?MAINY*100+w:null};

/* ================= partners & palette ================= */
// Fixed order = stacking order. Colours follow the partner everywhere (validated categorical set for dark surfaces).
// Brand-like colours, ordered so that neighbours in stacked charts never share a colour family
// (checked for colour-blind separation on the dark chart surface).
const PARTNERS=[
 {id:'IRD',kind:'dist',sheet:'IRD Source',color:'#8f9ba5'},{id:'Setos',kind:'dist',sheet:'Setos Source',color:'#5c6872'},
 {id:'Alza',kind:'retail',sheet:'Alza Source',color:'#39b457'},{id:'Mobil Pohotovost',kind:'retail',sheet:'MobilPohotovost Source',color:'#0089d0'},
 {id:'Orange',kind:'operator',sheet:'Orange',color:'#f05d00'},{id:'Fast',kind:'retail',sheet:'Fast Source',color:'#957ee5'},
 {id:'Hurá Mobil',kind:'retail',sheet:'Hurámobil Source',color:'#be9a11'},{id:'O2',kind:'operator',sheet:'O2 CZ',color:'#355cd4'},
 {id:'OPPO E-shop',kind:'d2c',sheet:'E-shop Source',color:'#d8488c'},{id:'iSpace',kind:'retail',sheet:'iSpace Source',color:'#00b3c2'}];
const PIDS=PARTNERS.map(p=>p.id);const PBY=Object.fromEntries(PARTNERS.map(p=>[p.id,p]));
const SOP=PARTNERS.filter(p=>p.kind!=='dist').map(p=>p.id);
const KINDL={dist:'Distributor',retail:'Retail',d2c:'D2C',operator:'Operator'};
const CATS=['Phone','Tablet','Watch','Audio','ACC'];
const P={ink:'#eef4f0',ink2:'#8a958f',fg2:'#c4ccc7',line:'rgba(255,255,255,.075)',line2:'rgba(255,255,255,.13)',surface:'#0b0f0d',accent:'#34e89e',
 seq:['#0f1a15','#0f3326','#115236','#16764b','#1f9d61','#34e89e','#a7f3d0']};
const pColor=id=>PBY[id]?PBY[id].color:P.ink2;
const STAT={crit:'#ff6b6b',good:'#34e89e',ser:'#ffa26b'};

/* ================= state ================= */
const DEF_SET={isp:'FAST, NetComp, Alza, Jswin',mp:'PROMO, zánovní, použitý, rozbal, bazar',hura:'BAZ, ROZ',dom:'oppo-aed1.cz, oppo.com',low:14,high:60};
const S={base:null,meta:null,draft:null,files:[],products:new Map(),facts:new Map(),orders:[],promos:[],ird:[],unm:[],excl:[],newModels:[],src:[],changes:[],
 aliases:{},set:{...DEF_SET},mappers:{},mpMap:{},f:{partners:new Set(),cats:new Set(),series:'',from:null,to:null,q:'',cmp:'prev',range:12,rrw:load('rrw',4)},tab:'overview',weeks:[],rr:{g:'model',s:'all'},batchWeek:null,manual:[]};
const NONE='__none__'; // in a filter set: nothing chosen (see toggleIn)
const draft=()=>S.draft||(S.draft={files:[],master:null,manual:[],aliases:{},mappers:{},settings:null,edits:[]});
const hasDraft=()=>!!S.draft&&(S.draft.files.length||S.draft.master||S.draft.manual.length||(S.draft.edits||[]).length||Object.keys(S.draft.aliases).length||Object.keys(S.draft.mappers).length||S.draft.settings);
S.man={p:'Orange',w:null,extra:{}};S.view=load('view','master');S.basic=new Map();S.dosv={c:'all',s:'name'};S.cmpv={g:'model',s:'all'};S.ms={w:4,g:'model'};S.prices={items:[],changes:[],fetchedAt:null};S.rrp=new Map();S.priceRows=[];
window.__rr=S;

/* ================= product matching ================= */
const CZ={cerny:'black',cerna:'black',cerne:'black',bily:'white',bila:'white',bile:'white',sedy:'grey',seda:'grey',sede:'grey',gray:'grey',modry:'blue',modra:'blue',modre:'blue',zeleny:'green',zelena:'green',oranzovy:'orange',oranzova:'orange',zlaty:'gold',zlata:'gold',stribrny:'silver',stribrna:'silver',fialovy:'purple',fialova:'purple',ruzovy:'pink',ruzova:'pink',hnedy:'brown',hneda:'brown',ciry:'clear',cira:'clear',transparent:'clear',cerveny:'red',cervena:'red',koralova:'coral',kryt:'case',pouzdro:'case',nabijecka:'charger',kabel:'cable',sluchatka:'earbuds',hodinky:'watch',tit:'titanium',titan:'titanium',umbra:'umber',can:'canyon',starl:'starlight',teleconverter:'teleconvertor',telecon:'teleconvertor',mag:'magnetic'};
const COLORW=new Set(['black','white','grey','blue','green','orange','gold','silver','purple','pink','brown','clear','red','coral']);
const STOP=new Set(['oppo','5g','4g','dual','sim','ds','the','with','bezdratova','bezdratove','bezdratovy','magnety','zabudovanymi','se','zadni','telefon','mobilni','smartphone','tws','and','nfc','mobil','mt','promo']);
const ACCW=new Set(['case','cover','charger','cable','adapter','kit','teleconvertor','lens','objektiv','supervooc','airvooc','vooc','aramid','quicksand','explorer','power','usb','type','protector','glass']);
function toks(s){
  let t=norm(s).replace(/(\d+)\s*gb\s*\+\s*(\d+)\s*gb/g,'$1gb $2gb').replace(/(\d+)\s*\+\s*(\d+)\s*(gb|g)\b/g,'$1gb $2gb').replace(/(\d+)\s*(?:gb|g)?\s*\/\s*(\d+)\s*(gb|g|tb)\b/g,'$1gb $2$3').replace(/(\d+)\s+(gb|tb)\b/g,'$1$2').replace(/(\d{2,4})g\b/g,'$1gb').replace(/\breno\s+(\d+)/g,'reno$1').replace(/\bpad\s+(\d+)/g,'pad$1').replace(/[^a-z0-9]+/g,' ');
  return t.split(' ').filter(Boolean).map(w=>CZ[w]||w).filter(w=>!STOP.has(w));
}
const SER=[[/\bfind x(\d+) pro max\b/,m=>`Find X${m[1]} Pro Max`],[/\bfind x(\d+) ultra\b/,m=>`Find X${m[1]} Ultra`],[/\bfind x(\d+) pro\b/,m=>`Find X${m[1]} Pro`],[/\bfind x(\d+)\b/,m=>`Find X${m[1]}`],[/\bfind n(\d+) flip\b/,m=>`Find N${m[1]} Flip`],[/\bfind n(\d+)\b/,m=>`Find N${m[1]}`],
 [/\breno(\d+) pro\b/,m=>`Reno${m[1]} Pro`],[/\breno(\d+) fs\b/,m=>`Reno${m[1]} FS`],[/\breno(\d+) f\b/,m=>`Reno${m[1]} F`],[/\breno(\d+)\b/,m=>`Reno${m[1]}`],[/\bpad(\d+) pro\b/,m=>`Pad ${m[1]} Pro`],[/\bpad(\d+)\b/,m=>`Pad ${m[1]}`],
 [/\bwatch (x\d+)\b/,m=>`Watch ${m[1].toUpperCase()}`],[/\bwatch s air\b/,()=>'Watch S Air'],[/\bwatch s\b/,()=>'Watch S'],[/\bwatch\b/,()=>'Watch'],[/\benco ([a-z]+\d*)( pro)?\b/,m=>`Enco ${m[1][0].toUpperCase()+m[1].slice(1)}${m[2]?' Pro':''}`],[/\ba(\d+) pro\b/,m=>`A${m[1]} Pro`],[/\ba(\d+)\b/,m=>`A${m[1]}`]];
function prep(name,typeHint){
  let s=toks(name);let j=' '+s.join(' ')+' ';
  if(/^ x\d/.test(j))j=' find'+j; else if(/^ 1\d (pro|fs|f) /.test(j)||/^ 1\d /.test(j))j=' reno'+j.trim().replace(/^(\d+)/,'$1')+' ';
  j=j.replace(/^ reno (\d+)/,' reno$1');
  let series='';for(const [re,f] of SER){const m=re.exec(j);if(m){series=f(m);break}}
  const tk=j.trim().split(' ');
  const storage=new Set(tk.filter(t=>/^\d+(gb|tb)$/.test(t)));
  const serT=new Set(toks(series).concat(series?['find']:[]));
  const rest=tk.filter(t=>!storage.has(t)&&!serT.has(t)&&t!=='find');
  let kind=typeHint;
  if(!kind){kind=tk.some(t=>ACCW.has(t))?'ACC':/\benco\b|earbuds|buds/.test(j)?'Audio':/\bwatch\b/.test(j)?'Watch':/\bpad\d/.test(j)?'Tablet':(storage.size||/find|reno|\ba\d/.test(j))?'Phone':'ACC'}
  return {series,storage,rest,kind};
}
const tokEq=(a,b)=>a===b||(a.length>=4&&b.length>=4&&(a.startsWith(b.slice(0,4))&&b.startsWith(a.slice(0,4))));
function matchName(name,opts={}){
  const key=norm(name);if(!key)return null;
  if(S.aliases[key])return {ean:S.aliases[key],score:1,alias:true};
  const q=prep(name);let best=null,second=null;
  for(const p of S.products.values()){
    if(!p.m||p.unmatched)continue;
    if(p.m.kind!==q.kind)continue;
    if(q.series&&p.m.series!==q.series)continue;
    if(!q.series&&p.m.series)continue;
    if(q.storage.size&&p.m.storage.size){const sub=[...q.storage].every(x=>p.m.storage.has(x))||[...p.m.storage].every(x=>q.storage.has(x));if(!sub)continue}
    const pr=p.m.rest;let m=0;for(const t of q.rest)if(pr.some(u=>tokEq(t,u)))m++;
    let sc=(m+.5)/(q.rest.length+.5)*.7+(m+.5)/(pr.length+.5)*.3;
    if(q.rest.some(t=>COLORW.has(t))&&pr.some(t=>COLORW.has(t))&&!q.rest.some(t=>COLORW.has(t)&&pr.includes(t)))sc-=.35;
    if(!best||sc>best.score){second=best;best={ean:p.ean,score:sc}}else if(!second||sc>second.score)second={ean:p.ean,score:sc};
  }
  if(!best||best.score<.5)return opts.suggest?{ean:null,suggest:best}:null;
  if(second&&second.score>best.score-.04&&best.score<.9)return opts.suggest?{ean:null,suggest:best}:null;
  return best;
}
function suggestions(name,n=5){
  const q=prep(name);const out=[];
  for(const p of S.products.values()){if(!p.m||p.unmatched)continue;const pr=p.m.rest;let m=0;for(const t of q.rest)if(pr.some(u=>tokEq(t,u)))m++;let sc=(p.m.series===q.series?1:0)+(p.m.kind===q.kind?.5:0)+m*.3;out.push([sc,p])}
  return out.sort((a,b)=>b[0]-a[0]).slice(0,n).map(x=>x[1]);
}
function guessType(name){return prep(name).kind}
function decorate(p){
  const disp=String(p.name||p.model||p.ean).replace(/^OPPO\s+/i,'').replace(/\s{2,}/g,' ').trim();
  p.display=disp;
  const m=prep(p.name||p.model||'',p.type);
  if(!m.series&&p.model){const m2=prep(p.model,p.type);if(m2.series){m.series=m2.series;}}
  p.m=m;p.series=p.type==='ACC'?(m.series?m.series+' accessories':'Charging & other ACC'):(m.series||'Other');
  const rom=[...m.storage].map(s=>parseInt(s)).filter(x=>x>=64).sort((a,b)=>b-a)[0];
  p.group=(p.type==='Phone'||p.type==='Tablet')&&rom?`${p.series} ${rom}GB`:p.series;
  p.hay=norm([disp,p.model,p.ean,p.series,p.type,p.name].join(' '));
  return p;
}
function ensureProduct(ean,name,partner){
  if(ean&&S.products.has(ean))return S.products.get(ean);
  if(ean&&!ean.startsWith('x:')){const p=decorate({ean,name,model:'',type:guessType(name),inMapping:false});S.products.set(ean,p);S.newModels.push({ean,name,partner});return p}
  const k=ean&&ean.startsWith('x:')?ean:'x:'+norm(name);if(S.products.has(k))return S.products.get(k);
  const p=decorate({ean:k,name,model:'',type:guessType(name),unmatched:true});S.products.set(k,p);return p;
}

/* ================= reading files ================= */
function decodeText(buf){let t;try{t=new TextDecoder('utf-8',{fatal:true}).decode(buf)}catch(e){t=new TextDecoder('windows-1250').decode(buf)}return t.replace(/^﻿/,'')}
function parseCSV(text){
  const first=text.split(/\r?\n/)[0]||'';const d=[';','\t',','].sort((a,b)=>first.split(b).length-first.split(a).length)[0];
  const rows=[];let row=[],cur='',q=false;
  for(let i=0;i<text.length;i++){const c=text[i];
    if(q){if(c==='"'){if(text[i+1]==='"'){cur+='"';i++}else q=false}else cur+=c}
    else if(c==='"')q=true;else if(c===d){row.push(cur);cur=''}else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cur);rows.push(row);row=[];cur=''}else cur+=c}
  if(cur||row.length){row.push(cur);rows.push(row)}
  return rows.filter(r=>r.some(c=>c!=='')).map(r=>r.map(c=>{const n=num(c);return n!=null&&!/^0\d/.test(c.trim())?n:c.trim()===''?null:c.trim()}));
}
const aoaOf=ws=>XLSX.utils.sheet_to_json(ws,{header:1,raw:true,defval:null,blankrows:true});
function hdrFind(aoa,spec,req=Object.keys(spec),scan=25){
  for(let r=0;r<Math.min(aoa.length,scan);r++){const row=(aoa[r]||[]).map(norm);const idx={};
    for(const [k,re] of Object.entries(spec)){const i=row.findIndex(c=>c&&re.test(c));if(i>=0)idx[k]=i}
    if(req.every(k=>idx[k]!=null))return {row:r,idx}}
  return null;
}
const H={
 eshop:{order:/^order number$/,item:/^item name$/,date:/^order date$/},
 promo:{ch:/^channel$/,prod:/^product$/,promo:/^promo rrp$/},
 ird:{model:/^model$/,ean:/^partno2$/,st:/^total sell-?out$/,stock:/^stock$/},
 hura:{code:/^product$/,desc:/^description$/,ean:/^ean$/,so:/^sellout$/,inv:/^onstock/},
 fast:{name:/^kratky text zbozi$/,so:/^prodej all/,inv:/^sklad all/,ean:/^ean$/},
 o2:{label:/^popisky radku$|^row labels$/,so:/^sales total$/,inv:/^stock total$/},
 orange:{sku:/^sku$/,wk:/^sum of \d{1,2}_\d{2}$/,inv:/^invent/},
 mp:{qty:/^quantity$/,price:/^price( with vat)?$/},
 alza:{ean:/^ean$/,so:/^so total$|^mnozstvi vydej$|^prodej( ks)?$|^sell-?out( total)?$/,inv:/^stock$|^mnozstvi skladem konec$|^sklad( ks)?$|^skladem$/},
 esstock:{name:/^nazev$/,ean:/^ean$/,stock:/^skladem \(ks\)$/},
};
const sig=aoa=>{const r=(aoa||[]).find(x=>x&&x.filter(v=>v!=null&&v!=='').length>=2)||[];return r.map(norm).filter(Boolean).join('|')};
function findAny(rec,spec,req){for(const [s,aoa] of Object.entries(rec.sheets)){const h=hdrFind(aoa,spec,req);if(h)return {sheet:s,aoa,...h}}return null}
function detect(rec){
  const names=Object.keys(rec.sheets).map(norm);
  if(names.includes('obrat')&&names.includes('sklad'))return {kind:'denni',label:'Setos stock + iSpace sales'};
  if(findAny(rec,H.eshop))return {kind:'eshop',label:'OPPO E-shop orders'};
  if(findAny(rec,H.promo))return {kind:'promo',label:'Promotion plan'};
  if(findAny(rec,H.ird))return {kind:'ird',label:'IRD stock & sell-through'};
  if(findAny(rec,H.hura))return {kind:'hura',label:'Hurá Mobil'};
  if(findAny(rec,H.fast))return {kind:'fast',label:'Fast'};
  if(findAny(rec,H.o2))return {kind:'o2',label:'O2 (operator pivot)'};
  if(findAny(rec,H.orange))return {kind:'orange',label:'Orange (supplier report)'};
  if(findAny(rec,H.mp))return {kind:'mp',label:'Mobil Pohotovost'};
  if(findAny(rec,H.esstock))return {kind:'esstock',label:'E-shop stock (Depoto)'};
  if(findAny(rec,H.alza,['ean','so']))return {kind:'alza',label:'Alza'};
  for(const [s,aoa] of Object.entries(rec.sheets)){const m=S.mappers[sig(aoa)];if(m)return {kind:'generic',label:`${m.partner} (saved column mapping)`,map:{...m,sheet:s}}}
  return {kind:'unknown',label:'Not recognised'};
}
async function ingest(file){
  const buf=await file.arrayBuffer();const name=file.name;
  if(/\.(csv|txt)$/i.test(name))return {id:uid(),name,size:file.size,sheets:{CSV:parseCSV(decodeText(buf))}};
  const book=XLSX.read(buf,{type:'array',bookSheets:true});
  if(book.SheetNames.includes('PSI Data')&&book.SheetNames.includes('Mapping')){status(`Reading ${name} (the runrates workbook, a few seconds)…`);await tick();draft().master=parseMaster(buf,name);return null}
  const wb=XLSX.read(buf,{type:'array',cellDates:true,cellFormula:false,cellHTML:false,cellText:false,dense:true});
  const sheets={};for(const s of wb.SheetNames){const ws=wb.Sheets[s];if(ws&&(ws['!ref']||ws['!data']))sheets[s]=aoaOf(ws).slice(0,20000).map(r=>(r||[]).slice(0,80))}
  return {id:uid(),name,size:file.size,sheets};
}

/* ================= the master workbook ================= */
const SRC={
 'IRD':{ean:/^partno2$|^ean$/,name:/^model$/,st:/^total sell-?out$/,inv:/^stock$/,si:/^delivery$/},
 'Setos':{ean:/^ean$/,name:/^popis$/,inv:/^inventory$/,st:/^so$/},
 'Alza':{ean:/^ean$/,name:/nazev/,so:/^so total$/,inv:/^stock$/},
 'iSpace':{ean:/^ean$/,name:/popiszb/,so:/^so$/},
 'Mobil Pohotovost':{name:/^model$/,inv:/^inv$/,so:/^so$/,type:/^type$/},
 'Hurá Mobil':{ean:/^ean$/,name:/^description$/,so:/^sellout$/,inv:/onstock/},
 'Fast':{ean:/^ean$/,name:/kratky text/,so:/^so$/,inv:/^inventory$/},
 'O2':{ean:/^ean$/,name:/^model$/,inv:/^inv$/,so:/^so$/},
 'Orange':{ean:/^ean$/,name:/^model$/,inv:/^inv$/,so:/^so$/},
 'OPPO E-shop':{ean:/^ean$/,name:/^model$/,so:/^so$/,rev:/revenue/,ord:/^orders$/}};
const NAMEPRI=['IRD','Alza','O2','Orange','Setos','OPPO E-shop','Fast','Mobil Pohotovost','Hurá Mobil','iSpace'];
function parseMaster(buf,name){
  const need=['Mapping','PSI Data',...PARTNERS.map(p=>p.sheet)];
  const book=XLSX.read(buf,{type:'array',bookSheets:true});
  const wb=XLSX.read(buf,{type:'array',sheets:need.filter(s=>book.SheetNames.includes(s)),cellDates:true,cellFormula:false,cellHTML:false,cellText:false,cellNF:false,dense:true});
  const M={name,buf,sheetNames:book.SheetNames,prod:new Map(),facts:new Map(),mpMap:{},names:{},psiEshop:new Set(),psiCols:{},psiRows:0,lastWeek:null,weeksBy:{}};
  const add=(p,w,ean,fld,v)=>{if(v==null||!ean)return;const k=p+'|'+w+'|'+ean;let f=M.facts.get(k);if(!f){f={p,w,ean};M.facts.set(k,f)}f[fld]=(f[fld]||0)+v};
  const map=aoaOf(wb.Sheets['Mapping']);
  for(const r of map.slice(1)){if(!r||!r[0])continue;const ean=eanOf(r[3]);if(!ean)continue;
    if(!M.prod.has(ean))M.prod.set(ean,{ean,model:String(r[2]||'').trim(),type:String(r[1]||'').trim()||'Phone',inMapping:true});
    if(r[9])M.mpMap[norm(r[9])]=ean}
  const psi=aoaOf(wb.Sheets['PSI Data']);M.psiRows=psi.length;
  const hdr=psi[0]||[];let y=null,pw=0;
  for(let c=6;c<hdr.length;c++){const m=/^W(\d{1,2})$/.exec(String(hdr[c]||'').trim());if(!m)continue;const w=+m[1];if(y==null)y=w>40?25:26;else if(w<pw)y++;pw=w;M.psiCols[c]=y*100+w}
  for(let i=5;i<psi.length;i++){const r=psi[i];if(!r||!r[2])continue;const p=String(r[2]).trim(),t=String(r[5]||'').trim(),ean=eanOf(r[62]);
    if(p==='OPPO E-shop'&&ean)M.psiEshop.add(ean);
    if(ean&&!M.prod.has(ean)&&r[4])M.prod.set(ean,{ean,model:String(r[4]).trim(),type:String(r[3]||'Phone').trim(),inMapping:true});
    const fld={SI:'si',INV:'inv',ST:'st',SO:'so'}[t];if(!fld||!ean||!PBY[p])continue;
    for(const [c,k] of Object.entries(M.psiCols)){if(k>=2623)continue;const v=num(r[c]);if(v)add(p,k,ean,fld,v)}}
  for(const P of PARTNERS){const ws=wb.Sheets[P.sheet];if(!ws)continue;const a=aoaOf(ws);const h=hdrFind(a,{...SRC[P.id],week:/^week$/},['name','week'],3);if(!h)continue;const ix=h.idx;
    for(const r of a.slice(h.row+1)){if(!r)continue;const w=wkParse(r[ix.week]);if(w==null)continue;if(w<2623&&P.id!=='OPPO E-shop')continue;
      const nm=String(r[ix.name]??'').trim();let ean=ix.ean!=null?eanOf(r[ix.ean]):'';
      if(!ean&&P.id==='Mobil Pohotovost')ean=M.mpMap[norm(nm)]||'';
      if(!ean&&nm)ean='?'+nm;
      if(!ean)continue;
      if(nm&&!ean.startsWith('?')){(M.names[ean]=M.names[ean]||{})[P.id]=M.names[ean][P.id]||nm}
      if(P.id==='Mobil Pohotovost'){const t=norm(r[ix.type]);if(t.startsWith('inv'))add(P.id,w,ean,'inv',num(r[ix.inv]));else add(P.id,w,ean,'so',num(r[ix.so]))}
      else for(const fld of ['si','st','so','inv','rev','ord'])if(ix[fld]!=null)add(P.id,w,ean,fld,num(r[ix[fld]]));
      M.weeksBy[P.id]=Math.max(M.weeksBy[P.id]||0,w)}}
  for(const [ean,nm] of Object.entries(M.names)){if(!M.prod.has(ean))M.prod.set(ean,{ean,model:'',type:'',inMapping:false})}
  for(const p of M.prod.values()){const n=M.names[p.ean]||{};const src=NAMEPRI.find(k=>n[k]&&/^oppo|^find|^reno/i.test(n[k]))||NAMEPRI.find(k=>n[k]);p.name=src?n[src]:(p.model?'OPPO '+p.model:p.ean);if(!p.type)p.type=guessType(p.name)}
  return M;
}

/* ================= parsers ================= */
const list=s=>String(s||'').split(',').map(x=>norm(x)).filter(Boolean);
const rowsAfter=(aoa,h)=>aoa.slice(h.row+1).filter(r=>r&&r.some(v=>v!=null&&v!==''));
function Res(partner,wk){return {partner,wk,facts:[],src:[],excl:[],unm:[],ird:[],weeks:new Set([wk])}}
function resolve(res,name,ean,partner){
  if(ean)return ean;
  const m=matchName(name);if(m)return m.ean;
  res.unm.push({name,partner});return 'x:'+norm(name);
}
function skipZero(res,e,name,p,vals){if(e.startsWith('x:')&&!Object.values(vals).some(v=>v)){res.unm=res.unm.filter(u=>u.name!==name);res.excl.push({partner:p,name,reason:'Unknown model with no sales and no stock',qty:0});return true}return false}
function fact(res,p,w,ean,name,vals){if(ean&&!ean.startsWith('x:')&&!S.products.has(ean)&&!Object.values(vals).some(v=>v)){res.excl.push({partner:p,name,reason:'Not in the mapping, no sales and no stock',qty:0});return}ensureProduct(ean,name,p);res.facts.push({p,w,ean,...vals})}
const KINDS={
 ird:{week(rec){const h=findAny(rec,{model:/^model$/,ean:/^partno2$/,qty:/^quantity sold$/,date:/^invoice date$/});if(!h)return fileWeek(rec.name);return mode(rowsAfter(h.aoa,h).map(r=>{const d=localDay(r[h.idx.date]);return d?isoWeek(d):null}))||fileWeek(rec.name)},
  parse(rec,wk){const res=Res('IRD',wk);const h=findAny(rec,{...H.ird,si:/^delivery$/},Object.keys(H.ird));const ix=h.idx;
   for(const r of rowsAfter(h.aoa,h)){const name=String(r[ix.model]??'').trim();const ean=eanOf(r[ix.ean]);if(!name&&!ean)continue;if(/^total|celkem/i.test(name))continue;
     const st=num(r[ix.st])||0,inv=num(r[ix.stock])||0,si=ix.si!=null?num(r[ix.si])||0:0;const e=resolve(res,name,ean,'IRD');
     fact(res,'IRD',wk,e,name,{st,inv,si});res.src.push({partner:'IRD',w:wk,scope:'all',row:[name,ean||null,st,inv,si]})}
   const s=findAny(rec,{model:/^model$/,ean:/^partno2$/,qty:/^quantity sold$/,to:/^soldto$/,date:/^invoice date$/,total:/^total price$/,unit:/^unit price$/},['model','qty','to']);
   if(s)for(const r of rowsAfter(s.aoa,s)){const d=localDay(r[s.idx.date]);res.ird.push({ean:eanOf(r[s.idx.ean]),name:String(r[s.idx.model]||''),qty:num(r[s.idx.qty])||0,to:String(r[s.idx.to]||'').trim()||'—',w:d?isoWeek(d):wk,total:num(r[s.idx.total])||0})}
   return res}},
 denni:{week(rec){const a=rec.sheets[Object.keys(rec.sheets).find(s=>norm(s)==='obrat')];const h=hdrFind(a,{date:/^datum$/,ks:/^ks$/});if(!h)return null;let mx=null;for(const r of rowsAfter(a,h)){const d=localDay(r[h.idx.date]);if(d&&(!mx||d>mx))mx=d}return mx?isoWeek(mx):null},
  parse(rec,wk){const res=Res('Setos',wk);const g=n=>rec.sheets[Object.keys(rec.sheets).find(s=>norm(s)===n)];
   const sk=g('sklad');const h=hdrFind(sk,{name:/^popis$/,ean:/^search description$|^ean$/,inv:/^celkovy pocet/,st:/^vydej poslednich 7/});
   if(h)for(const r of rowsAfter(sk,h)){const name=String(r[h.idx.name]??'').trim();const ean=eanOf(r[h.idx.ean]);if(!name&&!ean)continue;const inv=num(r[h.idx.inv])||0,st=num(r[h.idx.st])||0;const e=resolve(res,name,ean,'Setos');
     fact(res,'Setos',wk,e,name,{inv,st});res.src.push({partner:'Setos',w:wk,scope:'all',row:[name,ean||null,inv,st]})}
   const ob=g('obrat');const o=hdrFind(ob,{date:/^datum$/,cust:/^nazevzak$/,ean:/^ean$/,name:/^popiszb$/,ks:/^ks$/});const ex=list(S.set.isp);
   if(o)for(const r of rowsAfter(ob,o)){const d=localDay(r[o.idx.date]);if(!d||isoWeek(d)!==wk)continue;const name=String(r[o.idx.name]??'').trim(),ean=eanOf(r[o.idx.ean]),ks=num(r[o.idx.ks])||0,cust=String(r[o.idx.cust]||'');
     if(!ks){res.excl.push({partner:'iSpace',name,reason:'Zero quantity line',qty:0});continue}
     if(ex.some(x=>norm(cust).includes(x))){res.excl.push({partner:'iSpace',name,reason:`B2B customer: ${cust}`,qty:ks});continue}
     const e=resolve(res,name,ean,'iSpace');fact(res,'iSpace',wk,e,name,{so:ks});res.src.push({partner:'iSpace',w:wk,scope:'all',row:[ean||null,name,ks]})}
   return res}},
 mp:{week(rec){return fileWeek(rec.name)},
  type(rec){if(rec.mpType)return rec.mpType;const h=findAny(rec,H.mp);const t=norm((h.aoa[h.row]||[])[h.idx.price]);if(t.includes('vat'))return 'Sell-Out';if(/table/i.test(rec.name))return 'Sell-Out';return 'Inventory'},
  parse(rec,wk){const res=Res('Mobil Pohotovost',wk);const h=findAny(rec,H.mp);const type=KINDS.mp.type(rec);const ex=list(S.set.mp);const acc={};
   for(const r of rowsAfter(h.aoa,h)){const name=String(r.find((v,i)=>i!==h.idx.qty&&i!==h.idx.price&&typeof v==='string')||'').trim();const q=num(r[h.idx.qty]);if(!name||q==null)continue;if(/^grand total|^celkem|^total/i.test(name))continue;
     const hit=ex.find(x=>norm(name).includes(x));if(hit){res.excl.push({partner:'Mobil Pohotovost',name,reason:`Matches "${hit}" (promo / used item)`,qty:q});continue}
     acc[name]=(acc[name]||0)+q}
   for(const [name,q] of Object.entries(acc)){const e=resolve(res,name,S.mpMap[norm(name)]||'','Mobil Pohotovost');
     fact(res,'Mobil Pohotovost',wk,e,name,type==='Inventory'?{inv:q}:{so:q});res.src.push({partner:'Mobil Pohotovost',w:wk,scope:type,row:[name,type==='Inventory'?q:null,type==='Inventory'?null:q,type]})}
   res.scope=type;return res}},
 hura:{week(rec){return fileWeek(rec.name)},
  parse(rec,wk){const res=Res('Hurá Mobil',wk);const h=findAny(rec,H.hura);const ix=h.idx;const ends=String(S.set.hura||'').split(',').map(s=>s.trim().toUpperCase()).filter(Boolean);const g=new Map();
   for(const r of rowsAfter(h.aoa,h)){const code=String(r[ix.code]??'').trim(),name=String(r[ix.desc]??'').trim(),ean=eanOf(r[ix.ean]);const so=num(r[ix.so])||0,inv=num(r[ix.inv])||0;if(!code&&!name)continue;
     const end=ends.find(x=>new RegExp(x+'\\d*$').test(code.toUpperCase()));
     if(end){res.excl.push({partner:'Hurá Mobil',name:`${code} · ${name}`,reason:'Used / opened-box item',qty:inv});continue}
     if(!ean){res.excl.push({partner:'Hurá Mobil',name:`${code} · ${name}`,reason:'No EAN',qty:inv});continue}
     const o=g.get(ean)||{code,name,ean,so:0,inv:0};o.so+=so;o.inv=Math.max(o.inv,inv);g.set(ean,o)}
   for(const o of g.values()){fact(res,'Hurá Mobil',wk,o.ean,o.name,{so:o.so,inv:o.inv});res.src.push({partner:'Hurá Mobil',w:wk,scope:'all',row:[o.code,o.name,o.ean,o.so,o.inv]})}
   return res}},
 fast:{week(rec){const h=findAny(rec,H.fast);const hr=h.aoa[h.row];for(const c of hr){const m=/(\d{1,2})\.(\d{1,2})\.(\d{4})\s*-\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(String(c||''));if(m){const a=new Date(+m[3],+m[2]-1,+m[1]),b=new Date(+m[6],+m[5]-1,+m[4]);if((b-a)/864e5<=7)return isoWeek(a)}}return fileWeek(rec.name)},
  parse(rec,wk){const res=Res('Fast',wk);const h=findAny(rec,H.fast);const hr=h.aoa[h.row].map(c=>String(c||''));let so=h.idx.so;
   hr.forEach((c,i)=>{const m=/(\d{1,2})\.(\d{1,2})\.(\d{4})\s*-\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(c);if(m&&/prodej/i.test(c)){const a=new Date(+m[3],+m[2]-1,+m[1]),b=new Date(+m[6],+m[5]-1,+m[4]);if((b-a)/864e5<=7)so=i}});
   for(const r of rowsAfter(h.aoa,h)){const name=String(r[h.idx.name]??'').trim(),ean=eanOf(r[h.idx.ean]);if(!name&&!ean)continue;const s=num(r[so])||0,inv=num(r[h.idx.inv])||0;const e=resolve(res,name,ean,'Fast');
     fact(res,'Fast',wk,e,name,{so:s,inv});res.src.push({partner:'Fast',w:wk,scope:'all',row:[name,s,inv,ean?+ean:null]})}
   return res}},
 o2:{week(rec){return fileWeek(rec.name)},
  parse(rec,wk){const res=Res('O2',wk);const h=findAny(rec,H.o2);const rows=rowsAfter(h.aoa,h);const isCol=s=>{const t=toks(s);return t.length>0&&t.length<=2&&t.every(x=>COLORW.has(x))};
   let model=null;const items=[];
   rows.forEach((r,i)=>{const lab=String(r[h.idx.label]??'').trim();if(!lab||/celkov|grand total|^total/i.test(lab))return;
     if(isCol(lab)){if(model)items.push({name:model+' '+lab,r})}else{model=lab;const nx=rows[i+1];const nl=nx?String(nx[h.idx.label]??'').trim():'';if(!isCol(nl))items.push({name:lab,r})}});
   for(const it of items){const so=num(it.r[h.idx.so])||0,inv=num(it.r[h.idx.inv])||0;const e=resolve(res,it.name,'','O2');if(skipZero(res,e,it.name,'O2',{so,inv}))continue;const p=S.products.get(e);const nm=p&&!p.unmatched?p.name:it.name;
     fact(res,'O2',wk,e,nm,{so,inv});res.src.push({partner:'O2',w:wk,scope:'all',row:[e.startsWith('x:')?null:+e,nm,inv,so]})}
   return res}},
 orange:{weekCols(rec){const h=findAny(rec,H.orange);const out=[];(h.aoa[h.row]||[]).forEach((c,i)=>{const m=/sum of (\d{1,2})_(\d{2})/.exec(norm(c));if(m)out.push({i,k:(+m[2])*100+(+m[1])})});return {h,out}},
  week(rec){const {out}=KINDS.orange.weekCols(rec);return out.length?Math.max(...out.map(o=>o.k)):fileWeek(rec.name)},
  parse(rec,wk){const res=Res('Orange',wk);const {h,out}=KINDS.orange.weekCols(rec);const col=(out.find(o=>o.k===wk)||out.sort((a,b)=>b.k-a.k)[0]||{}).i;
   for(const r of rowsAfter(h.aoa,h)){const sku=String(r[h.idx.sku]??'').trim();if(!sku||/total/i.test(sku)||r.some(v=>/total$/i.test(String(v||''))))continue;const so=num(r[col])||0,inv=num(r[h.idx.inv])||0;const e=resolve(res,sku,'','Orange');if(skipZero(res,e,sku,'Orange',{so,inv}))continue;const p=S.products.get(e);const nm=p&&!p.unmatched?p.name:sku;
     fact(res,'Orange',wk,e,nm,{so,inv});res.src.push({partner:'Orange',w:wk,scope:'all',row:[e.startsWith('x:')?null:+e,nm,inv,so]})}
   return res}},
 alza:{week(rec){const h=findAny(rec,{...H.alza,start:/^zacatek$|^od$/},['ean','so','start']);if(h){const d=mode(rowsAfter(h.aoa,h).map(r=>{const x=localDay(r[h.idx.start]);return x?isoWeek(x):null}));if(d)return d}return fileWeek(rec.name)},
  parse(rec,wk){const res=Res('Alza',wk);const h=findAny(rec,{...H.alza,code:/produktove cislo|^kod/,name:/nazev/,name2:/^produkt$|^model/,cz:/^so cz$|^prodej cz$/,sk:/^so sk$|^prodej sk$/,hu:/^so hu$|^prodej hu$/},['ean','so']);const ix=h.idx;if(ix.name==null)ix.name=ix.name2;
   for(const r of rowsAfter(h.aoa,h)){const ean=eanOf(r[ix.ean]);const name=String(r[ix.name]??'').trim();if(!ean&&!name)continue;const so=num(r[ix.so])||0,inv=ix.inv!=null?num(r[ix.inv])||0:0;const e=resolve(res,name,ean,'Alza');
     fact(res,'Alza',wk,e,name,{so,inv});res.src.push({partner:'Alza',w:wk,scope:'all',row:[ix.code!=null?r[ix.code]:null,ean?+ean:null,name,so,inv,ix.cz!=null?num(r[ix.cz]):null,ix.sk!=null?num(r[ix.sk]):null,ix.hu!=null?num(r[ix.hu]):null]})}
   return res}},
 esstock:{week(rec){return fileWeek(rec.name)},
  parse(rec,wk){const res=Res('OPPO E-shop',wk);const h=findAny(rec,{...H.esstock,virt:/^virtualni produkt$/});const ix=h.idx;res.scope='Inventory';
   for(const r of rowsAfter(h.aoa,h)){if(ix.virt!=null&&/^ano|^yes/i.test(String(r[ix.virt]||'')))continue;const name=String(r[ix.name]??'').trim(),ean=eanOf(r[ix.ean]);if(!name&&!ean)continue;const inv=num(r[ix.stock])||0;
     const e=resolve(res,name,ean,'OPPO E-shop');if(skipZero(res,e,name,'OPPO E-shop',{inv}))continue;fact(res,'OPPO E-shop',wk,e,name,{inv})}
   res.src.push({partner:'OPPO E-shop',w:wk,scope:'Inventory'});return res}},
 eshop:{week(rec){const h=findAny(rec,H.eshop);return mode(rowsAfter(h.aoa,h).map(r=>{const d=localDay(r[h.idx.date]);return d?isoWeek(d):null}))},
  parse(rec){const h=findAny(rec,{...H.eshop,status:/^order status$/,pay:/^order payment method$/,paid:/^order paid$/,refund:/^order refunded$/,grand:/^order grand total$/,disc:/^order discount$/,mail:/^e-?mail$/,prov:/^province$/,sku:/^item sku$/,qty:/^item qty ordered$/,price:/^item price$/,itot:/^item discounted total$/,promo:/^promo code/,tag:/^order tag$/},['order','item','date']);const ix=h.idx;
   const res=Res('OPPO E-shop',null);res.weeks=new Set();const doms=list(S.set.dom);const byNo=new Map();let last=null;
   for(const r of rowsAfter(h.aoa,h)){let no=String(r[ix.order]??'').trim();if(!no&&last)no=last.no;if(!no)continue;
     let o=byNo.get(no);if(!o){const d=localDay(r[ix.date]);const mail=norm(r[ix.mail]);
       o={no,date:d?`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`:'',t:String(r[ix.date]||'').slice(11,16),w:d?isoWeek(d):null,status:String(r[ix.status]||''),pay:String(r[ix.pay]||'')||'—',paid:num(r[ix.paid])||0,refund:num(r[ix.refund])||0,grand:num(r[ix.grand])||0,disc:num(r[ix.disc])||0,prov:String(r[ix.prov]||'')||'—',promo:String(r[ix.promo]||''),tag:String(r[ix.tag]||''),internal:doms.some(dm=>mail.endsWith('@'+dm)||mail.endsWith('.'+dm)),items:[]};
       byNo.set(no,o)}
     last=o;const name=String(r[ix.item]??'').trim();if(!name)continue;o.items.push({name,sku:String(r[ix.sku]??''),qty:num(r[ix.qty])||1,price:num(r[ix.price])||0,total:num(r[ix.itot])||0})}
   for(const o of byNo.values()){
     const st=norm(o.status);let why='';
     if(/cancel|close|refund|unpaid|pending|await|fail/.test(st))why=o.status||'Not paid';else if(!(o.paid>0))why='Not paid';else if(o.refund>=o.paid&&o.refund>0)why='Refunded';else if(o.items.some(i=>/test/i.test(i.name)))why='Test order';else if(o.internal)why='Internal e-mail';
     o.valid=!why;o.why=why;delete o.internal;
     if(!o.valid||o.w==null)continue;res.weeks.add(o.w);
     const seen=new Set();for(const it of o.items){const k='es:'+norm(it.sku);let e=S.aliases[k]||null;if(!e){const m=matchName(it.name);e=m?m.ean:null}if(!e){res.unm.push({name:it.name,partner:'OPPO E-shop',sku:it.sku});e='x:'+norm(it.name)}it.ean=e;
       fact(res,'OPPO E-shop',o.w,e,it.name,{so:it.qty,rev:it.total,ord:seen.has(e)?0:1});seen.add(e)}}
   res.orders=[...byNo.values()];
   const agg=new Map();for(const f of res.facts){const k=f.w+'|'+f.ean;const a=agg.get(k)||{w:f.w,ean:f.ean,so:0,rev:0,ord:0};a.so+=f.so;a.rev+=f.rev;a.ord+=f.ord;agg.set(k,a)}
   for(const a of agg.values()){const p=S.products.get(a.ean);res.src.push({partner:'OPPO E-shop',w:a.w,scope:'Sell-Out',row:[a.ean.startsWith('x:')?null:+a.ean,p?p.name:a.ean.slice(2),a.so,Math.round(a.rev*100)/100,a.ord]})}
   return res}},
 generic:{week(rec){return fileWeek(rec.name)},
  parse(rec,wk){const m=rec.det.map;const P=m.partner;const res=Res(P,wk);const aoa=rec.sheets[m.sheet]||Object.values(rec.sheets)[0];const g=k=>m[k]!=null&&m[k]!==''?+m[k]:null;
   for(const r of aoa.slice(+m.row+1)){if(!r)continue;const name=String(r[g('name')]??'').trim(),ean=g('ean')!=null?eanOf(r[g('ean')]):'';if(!name&&!ean)continue;
     const v={};for(const k of ['so','inv','st','si'])if(g(k)!=null)v[k]=num(r[g(k)])||0;
     if(PBY[P].kind==='dist'&&v.so!=null&&v.st==null){v.st=v.so;delete v.so}
     const e=resolve(res,name,ean,P);fact(res,P,wk,e,name,v);
     const o={name,ean:ean||null,...v};
     if(P==='Mobil Pohotovost'){if(v.inv!=null)res.src.push({partner:P,w:wk,scope:'Inventory',row:[name,v.inv,null,'Inventory']});if(v.so!=null)res.src.push({partner:P,w:wk,scope:'Sell-Out',row:[name,null,v.so,'Sell-Out']})}
     else res.src.push({partner:P,w:wk,scope:'all',row:ROWFMT[P](o)})}
   return res}},
};
const ROWFMT={'IRD':o=>[o.name,o.ean,o.st??0,o.inv??0,o.si??0],'Setos':o=>[o.name,o.ean,o.inv??0,o.st??0],'Alza':o=>[null,o.ean?+o.ean:null,o.name,o.so??0,o.inv??0,null,null,null],'iSpace':o=>[o.ean,o.name,o.so??0],'Hurá Mobil':o=>[null,o.name,o.ean?+o.ean:null,o.so??0,o.inv??0],'Fast':o=>[o.name,o.so??0,o.inv??0,o.ean?+o.ean:null],'O2':o=>[o.ean?+o.ean:null,o.name,o.inv??0,o.so??0],'Orange':o=>[o.ean?+o.ean:null,o.name,o.inv??0,o.so??0],'OPPO E-shop':o=>[o.ean?+o.ean:null,o.name,o.so??0,null,null]};

function parsePromo(rec){
  const out=[];const h=findAny(rec,{ch:/^channel$/,prod:/^product$/,mem:/^memory$/,local:/^local rrp$/,promo:/^promo rrp$/,disc:/^discount$/,soa:/^soa$/,period:/^period$/,std:/^standard rrp$/},['ch','prod','promo']);
  const ranges=s=>{const r=[];const re=/(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})?\s*-\s*(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/g;let m;while((m=re.exec(String(s||''))))r.push([new Date(+(m[3]||m[6]),+m[2]-1,+m[1]),new Date(+m[6],+m[5]-1,+m[4])]);return r};
  for(const r of rowsAfter(h.aoa,h)){const ch=String(r[h.idx.ch]||'').trim(),prod=String(r[h.idx.prod]||'').trim();if(!ch||!prod)continue;const mem=String(r[h.idx.mem]||'').trim();
    const name=prod.replace(/^telecon\.?/i,'Hasselblad Teleconvertor Kit').replace(/\bx(\d+)/i,'Find X$1')+(mem&&mem!=='-'?' '+mem.replace('+','GB/')+'GB':'');
    const kind=/telecon/i.test(prod)?'ACC':/watch/i.test(prod)?'Watch':/^x\d$/i.test(prod)?'Audio':/pad/i.test(prod)?'Tablet':'Phone';
    const q=prep(name.replace(/^x(\d)$/i,'Enco X$1'),kind==='Audio'?'Audio':kind);
    const eans=[];for(const p of S.products.values()){if(!p.m||p.unmatched||p.type!==kind)continue;if(kind==='Audio'){if(!/enco x\d/i.test(p.display)||!p.display.toLowerCase().includes('enco '+prod.toLowerCase()))continue}else if(p.m.series!==q.series)continue;
      if(q.storage.size&&p.m.storage.size&&![...q.storage].every(x=>p.m.storage.has(x)))continue;if(kind==='ACC'&&!p.m.rest.includes('teleconvertor'))continue;eans.push(p.ean)}
    out.push({ch,prod:prod+(mem&&mem!=='-'?' '+mem:''),eans,std:num(r[h.idx.std]),local:num(r[h.idx.local]),promo:num(r[h.idx.promo]),disc:num(r[h.idx.disc]),soa:num(r[h.idx.soa]),period:String(r[h.idx.period]||''),ranges:ranges(r[h.idx.period]).map(([a,b])=>[a.getTime(),b.getTime()])})}
  return out;
}

/* ================= processing pipeline ================= */
// Current view = the published dataset (S.base) with the not-yet-published files (S.draft) applied on top.
function addFact(map,p,w,ean,src){const k=p+'|'+w+'|'+ean;let g=map.get(k);if(!g){g={p,w,ean};map.set(k,g)}for(const fl of ['si','st','so','inv','rev','ord'])if(src[fl]!=null)g[fl]=(g[fl]||0)+src[fl];return g}
/* ---------- fixing a partner's published data (Data tab, Report coverage) ----------
   Edits wait in the draft like new files and go out with Publish:
   move   p, from, to   a week's records to another week (the target week is replaced)
   drop   p, w          a week's records
   restore p, v, facts   every record of the partner as it was in an earlier published version */
const fromArr=a=>{const f={p:a[0],w:a[1],ean:a[2]};['si','st','so','inv','rev','ord'].forEach((k,i)=>{if(a[3+i]!=null)f[k]=a[3+i]});return f};
function applyEdits(facts,edits){const keys=new Set();
  for(const e of edits){
    if(e.kind==='move'){const moved=[];for(const [k,f] of facts)if(f.p===e.p&&(f.w===e.from||f.w===e.to)){facts.delete(k);if(f.w===e.from)moved.push(f)}
      for(const f of moved){f.w=e.to;facts.set(f.p+'|'+f.w+'|'+f.ean,f)}keys.add(e.p+'|'+e.from);keys.add(e.p+'|'+e.to);
      if(e.p==='IRD')S.ird=S.ird.filter(l=>l.w!==e.to).map(l=>l.w===e.from?{...l,w:e.to}:l)}
    else if(e.kind==='drop'){for(const [k,f] of facts)if(f.p===e.p&&f.w===e.w)facts.delete(k);keys.add(e.p+'|'+e.w);if(e.p==='IRD')S.ird=S.ird.filter(l=>l.w!==e.w)}
    else if(e.kind==='restore'){for(const [k,f] of facts)if(f.p===e.p){facts.delete(k);keys.add(f.p+'|'+f.w)}
      for(const a of e.facts){const f=fromArr(a);facts.set(f.p+'|'+f.w+'|'+f.ean,f);keys.add(f.p+'|'+f.w)}
      if(e.p==='IRD'&&e.ird)S.ird=e.ird.slice();if(e.p==='OPPO E-shop'&&e.orders)S.orders=e.orders.slice()}}
  return keys}
const editLabel=e=>e.kind==='move'?`${e.p}: ${wkL(e.from)} moved to ${wkL(e.to)}`:e.kind==='drop'?`${e.p}: ${wkL(e.w)} deleted`:`${e.p}: back to the version of ${new Date(e.at).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}${e.by?' by '+e.by:''}`;

// Weeks for a partner's report go in order. A week taken from the file name (Hurá Mobil, Mobil Pohotovost, O2,
// e-shop stock, saved mappings) is moved to the last finished week if it hasn't finished yet, and to the week
// after the partner's newest one if it would skip weeks; the week box on the file overrides both.
const NAME_KINDS={mp:'Mobil Pohotovost',hura:'Hurá Mobil',o2:'O2',esstock:'OPPO E-shop'};
function weekRules(r,lastOf){r.seq=null;r.warn=null;const k=r.det?.kind;if(!k||k==='eshop'||k==='promo')return;
  const p=NAME_KINDS[k]||(k==='generic'?r.det.map?.partner:null);const done=lastDoneWeek();const L=p?lastOf[p]:null;const nx=L?nextW(L):null;
  if(!r.week&&(NAME_KINDS[k]||k==='generic')){const was=r.wk;let w=was;const why=[];
    if(w>done){w=done;why.push(`${wkL(was)} isn't over yet`)}
    if(nx&&w>nx){w=nx;why.push(`${p}'s newest week is ${wkL(L)}`)}
    if(w!==was){r.wk=w;r.seq={was,why:why.join(', ')}}}
  if(r.wk>done)r.warn=`${wkL(r.wk)} isn't over yet`;else if(p&&nx&&r.wk>nx)r.warn=`skips ${wkL(nx)} for ${p} (newest: ${wkL(L)})`}

function process(){
  const B=S.base||{};const D=S.draft||{files:[],manual:[],aliases:{},mappers:{},settings:null,master:null,edits:[]};
  S.aliases={...(B.aliases||{}),...D.aliases};S.mappers={...(B.mappers||{}),...D.mappers};S.set=Object.assign({},DEF_SET,B.settings||{},D.settings||{});
  S.products=new Map();S.newModels=[];S.src=[];S.unm=[];S.changes=[];
  for(const p of B.products||[])S.products.set(p.ean,decorate({...p}));
  S.mpMap={...(B.mpMap||{})};
  const M=D.master;
  if(M){Object.assign(S.mpMap,M.mpMap);for(const p of M.prod.values()){const ex=S.products.get(p.ean)||{};S.products.set(p.ean,decorate({...ex,...p,unmatched:false}))}}
  let facts=new Map();
  for(const a of B.facts||[]){const f={p:a[0],w:a[1],ean:a[2]};['si','st','so','inv','rev','ord'].forEach((k,i)=>{if(a[3+i]!=null)f[k]=a[3+i]});facts.set(f.p+'|'+f.w+'|'+f.ean,f)}
  if(M){const pw=new Set();for(const f of M.facts.values())pw.add(f.p+'|'+f.w);for(const [k,f] of facts)if(pw.has(f.p+'|'+f.w))facts.delete(k);
    for(const f of M.facts.values()){let ean=f.ean;if(ean.startsWith('?')){const nm=ean.slice(1);const m=matchName(nm);ean=m?m.ean:'x:'+norm(nm);if(!m)ensureProduct(ean,nm,f.p)}addFact(facts,f.p,f.w,ean,f)}}
  const before=new Map([...facts].map(([k,f])=>[k,{...f}]));
  S.orders=[...(B.orders||[])];S.promos=[...(B.promos||[])];S.ird=[...(B.ird||[])];S.excl=D.files.length?[]:[...(B.excl||[])];
  const editKeys=applyEdits(facts,D.edits||[]);
  // each partner's newest week, for the week rules below
  const lastOf={};for(const f of facts.values())if(f.so!=null||f.st!=null||f.inv!=null)lastOf[f.p]=Math.max(lastOf[f.p]||0,f.w);
  S.files=D.files;const recs=S.files.filter(r=>!r.error);
  for(const r of recs){if(!r.det)r.det=detect(r);r.auto=null;const K=KINDS[r.det.kind];if(K&&K.week){try{r.auto=K.week(r)}catch(e){r.auto=null}}}
  const fromFiles=mode(recs.filter(r=>['ird','denni','fast','o2','orange','alza'].includes(r.det.kind)).map(r=>r.auto))||mode(recs.filter(r=>r.det.kind!=='eshop').map(r=>r.auto));
  S.batchWeek=fromFiles||lastDoneWeek();S.batchFrom=fromFiles?'files':'last';
  MAINY=Math.floor(S.batchWeek/100);
  const results=[];const newIrd=[];let newPromos=null;
  for(const r of recs){const K=KINDS[r.det.kind];r.res=null;if(!K)continue;
    r.wk=r.week||r.auto||S.batchWeek;r.assumed=!r.week&&!r.auto&&r.det.kind!=='eshop';weekRules(r,lastOf);
    try{const res=K.parse(r,r.wk);res.file=r.name;r.res={rows:res.facts.length,unm:res.unm.length,excl:res.excl.length,weeks:[...res.weeks].filter(Boolean).sort(),partner:res.partner,scope:res.scope};results.push(res);
      if(res.orders)for(const o of res.orders){const i=S.orders.findIndex(x=>x.no===o.no);if(i>=0)S.orders[i]=o;else S.orders.push(o)}
      if(res.ird)newIrd.push(...res.ird)}
    catch(e){console.error(e);r.res={error:String(e.message||e)}}}
  for(const r of recs.filter(r=>r.det.kind==='promo')){try{newPromos=(newPromos||[]).concat(parsePromo(r));r.res={rows:newPromos.length,unm:0,excl:0,weeks:[]}}catch(e){r.res={error:String(e.message||e)}}}
  if(newPromos)S.promos=newPromos;
  if(newIrd.length){const wks=new Set(newIrd.map(l=>l.w));S.ird=S.ird.filter(l=>!wks.has(l.w)).concat(newIrd)}
  // replace the partner-week blocks (or the stock / sell-out half for Mobil Pohotovost) that the new files supply
  const repl=new Set();for(const res of results)for(const s of res.src)repl.add(s.partner+'|'+s.w+'|'+s.scope);
  for(const res of results)for(const f of res.facts){if(f.p==='iSpace')repl.add(f.p+'|'+f.w+'|all');if(f.p==='OPPO E-shop'&&f.so!=null)repl.add(f.p+'|'+f.w+'|Sell-Out')}
  const sumU=(map,p,w)=>{let u=0,n=0,i=0;for(const f of map.values())if(f.p===p&&f.w===w){u+=(PBY[p].kind==='dist'?f.st:f.so)||0;i+=f.inv||0;n++}return {u,n,i}};
  const touchedManual=new Set(D.manual.map(m=>m.p+'|'+m.w));const fromFiles2=new Set([...repl].map(k=>k.split('|').slice(0,2).join('|')).concat([...touchedManual]));const touched=new Set([...fromFiles2,...editKeys]);
  const pre={};for(const k of touched){const [p,w]=k.split('|');pre[k]=sumU(before,p,+w)}
  for(const [k,f] of facts){if(repl.has(f.p+'|'+f.w+'|all')){facts.delete(k);continue}if(repl.has(f.p+'|'+f.w+'|Inventory'))delete f.inv;if(repl.has(f.p+'|'+f.w+'|Sell-Out')){delete f.so;delete f.rev;delete f.ord}}
  for(const res of results){for(const f of res.facts){if(f.w!=null)addFact(facts,f.p,f.w,f.ean,f)}S.src.push(...res.src);S.excl.push(...res.excl.map(x=>({...x,file:res.file})))}
  for(const m of D.manual){const k=m.p+'|'+m.w+'|'+m.ean;const g=facts.get(k)||{p:m.p,w:m.w,ean:m.ean};const dist=PBY[m.p].kind==='dist';if(m.so!=null){if(dist)g.st=m.so;else g.so=m.so}if(m.inv!=null)g.inv=m.inv;facts.set(k,g);}
  // pairings made in the dashboard re-key unpaired names, in history too
  const re=new Map();for(const f of facts.values()){let e=f.ean;if(e.startsWith('x:')){const p=S.products.get(e);const a=S.aliases[norm(p?p.name:e.slice(2))]||S.aliases[e.slice(2)];if(a&&S.products.has(a))e=a}addFact(re,f.p,f.w,e,f)}
  S.facts=re;
  for(const o of S.orders)for(const it of o.items||[])if(it.ean&&it.ean.startsWith('x:')){const a=S.aliases[norm(it.name)]||S.aliases['es:'+norm(it.sku)];if(a)it.ean=a}
  // weeks that only a fix touched are listed when something in them changed
  for(const k of touched){const [p,w]=k.split('|');const after=sumU(S.facts,p,+w);const b=pre[k];if(!fromFiles2.has(k)&&b.u===after.u&&b.i===after.i&&b.n===after.n)continue;S.changes.push({p,w:+w,before:b,after})}
  S.changes.sort((a,b)=>a.w-b.w||PIDS.indexOf(a.p)-PIDS.indexOf(b.p));
  const used=new Set();for(const f of S.facts.values())used.add(f.ean);for(const o of S.orders)for(const it of o.items||[])if(it.ean)used.add(it.ean);
  for(const [e,p] of S.products){if(p.unmatched&&!used.has(e))S.products.delete(e)}
  for(const p of S.products.values()){if(p.unmatched){const parts=new Set();for(const f of S.facts.values())if(f.ean===p.ean)parts.add(f.p);S.unm.push({name:p.name,partner:[...parts].join(', ')||'OPPO E-shop',ean:p.ean})}else if(p.inMapping===false)S.newModels.push({ean:p.ean,name:p.name,type:p.type})}
  const ws=new Set();for(const f of S.facts.values())ws.add(f.w);
  const sorted=[...ws].sort((a,b)=>a-b);S.weeks=sorted.length?weeksBetween(sorted[0],sorted[sorted.length-1]):[];
  if(sorted.length)MAINY=Math.floor(sorted[sorted.length-1]/100);
  S.wrep=new Map();for(const f of S.facts.values()){if(!(f.so||f.st||f.inv))continue;let x=S.wrep.get(f.w);if(!x)S.wrep.set(f.w,x=new Set());x.add(f.p)}
  // the default week is the newest one most partners have reported, so one early entry for the current week doesn't empty the dashboard
  const soW=[...new Set([...S.facts.values()].filter(f=>f.so&&SOP.includes(f.p)).map(f=>f.w))].sort((a,b)=>b-a);const maxRep=Math.max(0,...soW.slice(0,8).map(w=>S.wrep.get(w)?.size||0));
  const lastSo=soW.find(w=>(S.wrep.get(w)?.size||0)>=Math.max(1,Math.ceil(maxRep/2)))??sorted[sorted.length-1];S.lastSo=lastSo??null;
  if(S.f.to==null||!S.weeks.includes(S.f.to)||(hasDraft()&&S.f.autoTo))S.f.to=lastSo??null,S.f.autoTo=true;
  syncRange();
  computeRrp();buildBasic();
}
function snapshot(){
  return {v:1,savedAt:new Date().toISOString(),
    products:[...S.products.values()].map(p=>({ean:p.ean,name:p.name,model:p.model||'',type:p.type,inMapping:p.inMapping!==false&&!p.unmatched,unmatched:!!p.unmatched})),
    mpMap:S.mpMap,facts:[...S.facts.values()].map(f=>[f.p,f.w,f.ean,f.si??null,f.st??null,f.so??null,f.inv??null,f.rev!=null?Math.round(f.rev*100)/100:null,f.ord??null]),
    orders:S.orders,promos:S.promos,ird:S.ird,aliases:S.aliases,mappers:S.mappers,settings:{...((S.base&&S.base.settings)||{}),...((S.draft&&S.draft.settings)||{})},excl:S.excl.slice(0,500)};
}

/* ================= official prices (oppo.com/cz/store) ================= */
// The store lists one price per model (its base version). A web item and an EAN belong together when they
// are the same kind of product and share the same model tokens: numbers (x10, 12a, 80w), the model words
// (pro, max, ultra, fs, air, s…) and the accessory type (aramid, quicksand, teleconvertor…). Colours,
// storage and marketing words don't count. Bigger storage versions take the Standard RRP from the promotion plan.
const MODW=new Set(['pro','max','ultra','fs','f','air','s','flip','plus','lite','neo','mini']);
const ACCT=new Set(['aramid','quicksand','teleconvertor','explorer','transparent','adapter','charger','cable','cover']);
function priceSig(name){const t=toks(name);if(/^1\d$/.test(t[0]||''))t[0]='reno'+t[0];return new Set(t.filter(w=>(/\d/.test(w)&&!/^\d+(gb|tb|m)$/.test(w))||MODW.has(w)||ACCT.has(w)))}
const setEq=(a,b)=>a.size===b.size&&[...a].every(x=>b.has(x));
const romOf=p=>[...(p.m?.storage||[])].map(s=>parseInt(s)*(/tb$/.test(s)?1024:1)).filter(x=>x>=64).sort((a,b)=>b-a)[0]||null;
function computeRrp(){
  S.rrp=new Map();const items=S.prices?.items||[];
  const prods=[...S.products.values()].filter(p=>!p.unmatched&&p.m).map(p=>({p,sig:priceSig(p.name||p.model||'')}));
  const rows=items.map(it=>({...it,kind:prep(it.name).kind,sig:priceSig(it.name),eans:[],close:false,baseOnly:[]}));
  const taken=new Set();
  for(const r of rows)for(const x of prods)if(x.p.type===r.kind&&x.sig.size&&setEq(r.sig,x.sig)){r.eans.push(x.p.ean);taken.add(x.p.ean)}
  // second pass: a product named more loosely than the store ("Data Cable" for "Cable 8A") pairs with the one unused store item that covers it
  for(const x of prods){if(taken.has(x.p.ean)||!x.sig.size)continue;const c=rows.filter(r=>!r.eans.length&&r.kind===x.p.type&&[...x.sig].every(t=>r.sig.has(t)));if(c.length===1){c[0].eans.push(x.p.ean);c[0].close=true;taken.add(x.p.ean)}}
  for(const r of rows){const ps=r.eans.map(e=>S.products.get(e));const roms=ps.map(romOf).filter(Boolean);const base=roms.length?Math.min(...roms):null;
    for(const p of ps){const rom=romOf(p);if(base&&rom&&rom>base&&(p.type==='Phone'||p.type==='Tablet')){r.baseOnly.push(p.ean);continue}S.rrp.set(p.ean,{rrp:r.rrp,price:r.price,src:'oppo.com',name:r.name,url:r.url,promoCode:r.promoCode,soldOut:r.soldOut,close:r.close})}}
  // Standard RRP from the promotion plan for everything the store doesn't price (e.g. 512 GB versions)
  for(const pr of S.promos){if(pr.std==null)continue;for(const e of pr.eans){const o=S.rrp.get(e);if(!o)S.rrp.set(e,{rrp:pr.std,price:null,src:'promotion plan',name:pr.prod});else if(o.src==='oppo.com'&&o.rrp!==pr.std)o.plan=pr.std}}
  S.priceRows=rows;
}
const rrpOf=e=>S.rrp.get(e)?.rrp??null;
async function loadPrices(){try{const r=await fetch('/api/prices',{cache:'no-store'});if(r.ok)S.prices=await r.json()}catch(e){}}
// Read oppo.com in the background when the saved list is only the built-in one or the Monday refresh was missed.
async function autoPrices(){const P0=S.prices||{};const age=P0.fetchedAt?Date.now()-Date.parse(P0.fetchedAt):Infinity;const tried=P0.lastTryAt?Date.now()-Date.parse(P0.lastTryAt):Infinity;
  if(!(P0.seed||age>8*864e5)||tried<6*36e5||load('ptry',0)>Date.now()-36e5)return;store('ptry',Date.now());
  try{const r=await fetch('/api/prices',{method:'POST',headers:{'x-by':'automatic'}});const j=await r.json().catch(()=>({}));if(r.ok&&j.items?.length){S.prices=j;computeRrp();render()}else await loadPrices()}catch(e){}}
async function refreshPrices(){const b=$('#rrpBtn');b.disabled=true;b.textContent='Reading oppo.com…';
  try{const r=await fetch('/api/prices',{method:'POST',headers:{'x-by':encodeURIComponent($('#uName').value||load('name','')||'')}});const j=await r.json().catch(()=>({}));
    if(r.status===401){location.href='/login?next=/';return}
    if(!r.ok)throw new Error(j.error||('HTTP '+r.status));S.prices=j;computeRrp();render();toast(j.fresh?'Prices were read a moment ago, showing those.':`Read ${j.items.length} prices from oppo.com.`)}
  catch(e){toast(`Could not read oppo.com (${e.message||e}). The saved prices stay as they were.`,6000)}finally{b.disabled=false;b.textContent='Refresh now'}}

/* ================= analytics ================= */
let E={pset:new Set(),eset:new Set()};
function eligible(){
  const pset=S.f.partners.size?S.f.partners:new Set(PIDS);const q=toks(S.f.q).length?norm(S.f.q).split(' ').filter(Boolean):[];
  const eset=new Set();for(const p of S.products.values()){if(S.f.cats.size&&!S.f.cats.has(p.type))continue;if(S.f.series&&p.series!==S.f.series)continue;if(q.length&&!q.every(t=>p.hay.includes(t)))continue;eset.add(p.ean)}
  E={pset,eset};return E;
}
function each(fn){for(const f of S.facts.values())if(E.pset.has(f.p)&&E.eset.has(f.ean))fn(f)}
function weekly(field,keyFn){const m=new Map();each(f=>{const v=f[field];if(!v)return;const k=keyFn(f);let o=m.get(k);if(!o){o={};m.set(k,o)}o[f.w]=(o[f.w]||0)+v});return m}
function totals(w){const ws=Array.isArray(w)?w:[w];const set=new Set(ws);const last=Math.max(...ws);const t={so:0,st:0,si:0,invD:0,invR:0,rev:0,ord:0,rep:new Set()};each(f=>{if(!set.has(f.w))return;const k=PBY[f.p].kind;if(k!=='dist')t.so+=f.so||0;t.st+=f.st||0;if(k==='dist')t.si+=f.si||0;if(f.w===last){if(k==='dist')t.invD+=f.inv||0;else t.invR+=f.inv||0}if(f.p==='OPPO E-shop'){t.rev+=f.rev||0;t.ord+=f.ord||0}if(f.so||f.inv||f.st)t.rep.add(f.p)});return t}
// Master = every colour on its own row; Basic = colours of the same model, storage and type merged.
function buildBasic(){const groups=new Map();for(const p of S.products.values()){if(p.unmatched)continue;const rom=p.type==='Phone'||p.type==='Tablet'?romOf(p):null;const k=`${p.type}|${pwSig(p.name||p.model||p.display)}|${rom||''}`;if(!groups.has(k))groups.set(k,[]);groups.get(k).push(p)}
  S.basic=new Map();for(const [k,list] of groups){const name=list.length>1?commonWords(list.map(p=>p.display)):list[0].display;for(const p of list)S.basic.set(p.ean,{key:'b:'+k,name,n:list.length})}}
const basic=()=>S.view==='basic';
const gKey=ean=>basic()?(S.basic.get(ean)?.key||ean):ean;
const gName=p=>basic()?(S.basic.get(p.ean)?.name||p.display):p.display;
// Runrate = plain average weekly sell-out over the last N weeks up to the chosen week; N is chosen in the runrate box.
const RRW=[2,4,6,8,12];
const rrN=()=>Math.max(1,Math.min(26,+S.f.rrw||4));
const lastN=(w0,n=rrN(),skip=0)=>Array.from({length:n},(_,i)=>backW(w0,i+skip));
// The chosen period: S.f.span weeks ending with the chosen week (1 = just that week). Numbers are summed over it;
// stock is what partners reported in its last week.
const spanN=()=>Math.max(1,Math.min(26,+S.f.span||1));
const selW=()=>lastN(S.f.to,spanN());
const perL=(end,n=spanN())=>n>1?`${wkL(backW(end,n-1))}–${wkL(end)}`:wkL(end);
const perRange=(end,n=spanN())=>n>1?`${wkRange(backW(end,n-1)).split('–')[0]}–${wkRange(end).split('–')[1]||''}`:wkRange(end);
const wsRange=ws=>{const a=Math.min(...ws),b=Math.max(...ws);return a===b?wkRange(a):`${wkRange(a).split('–')[0]}–${wkRange(b).split('–')[1]||''}`};
function soRange(ws){const set=new Set(ws);let s=0;each(f=>{if(set.has(f.w)&&PBY[f.p].kind!=='dist')s+=f.so||0});return s}
function dos(stock,rr){return rr>0?stock/rr*7:(stock>0?Infinity:null)}
function dosTag(d){if(d==null)return '<span class="tag t-n">no stock</span>';if(d==='nr')return '<span class="tag t-n">stock not reported</span>';if(d===0)return '<span class="tag t-crit">Out of stock</span>';if(d===Infinity)return '<span class="tag t-ser">no sales</span>';if(d<S.set.low)return `<span class="tag t-crit">Low ${fmt(d)}d</span>`;if(d>S.set.high)return `<span class="tag t-ser">Over ${fmt(d)}d</span>`;return `<span class="tag t-good">${fmt(d)}d</span>`}
function rrRows(group){
  const w0=S.f.to;if(w0==null)return [];const N=rrN(),L=2*N;const W=[];let k=w0;for(let i=0;i<L;i++){W.unshift(k);k=prevW(k)}const Wi=Object.fromEntries(W.map((w,i)=>[w,i]));
  const rows=new Map();
  each(f=>{const i=Wi[f.w];if(i==null)return;const p=S.products.get(f.ean);if(!p)return;const key=group==='series'?p.series:group==='partner'?gKey(f.ean)+'|'+f.p:gKey(f.ean);
    let r=rows.get(key);if(!r){r={key,p,partner:group==='partner'?f.p:'',series:p.series,so:Array(L).fill(0),vs:Array(L).fill(0),invD:0,invR:0,si:0,st:0,nP:new Set()};rows.set(key,r)}
    const kd=PBY[f.p].kind;const u=kd!=='dist'?(f.so||0):group==='partner'?(f.st||0):0;r.so[i]+=u;const rp=rrpOf(f.ean);if(rp)r.vs[i]+=u*rp;
    if(i===L-1){if(kd==='dist')r.invD+=f.inv||0;else r.invR+=f.inv||0;r.si+=f.si||0;r.st+=f.st||0}
    if((f.so||f.inv)&&i===L-1)r.nP.add(f.p)});
  const out=[...rows.values()].map(r=>{const rr=sum(r.so.slice(N))/N,pr=sum(r.so.slice(0,N))/N,stock=r.invD+r.invR;const rrp=group==='series'?null:rrpOf(r.p.ean);const share=group==='partner'&&PBY[r.partner]?.kind!=='dist'?(()=>{let t=0;for(const x of rows.values())if(x.p.ean===r.p.ean&&PBY[x.partner]?.kind!=='dist')t+=sum(x.so.slice(N));return t?sum(r.so.slice(N))/t*100:null})():null;const val=sum(r.vs.slice(N))/N;return {...r,W,rr,pr,chg:pct(rr,pr),stock,dos:dos(stock,rr),wos:rr>0?stock/rr:null,last:r.so[L-1],name:group==='series'?r.series:gName(r.p),rrp,share,val:val||(rrp===null&&group!=='series'?null:val)}});
  return out;
}

/* ================= charts ================= */
const CH={};
function chart(id,opt,onClick){
  const el=document.getElementById(id);if(!el)return;let c=CH[id];
  if(c&&c.getDom()!==el){c.dispose();c=null}
  if(!c){el.innerHTML='';c=echarts.init(el,null,{renderer:'canvas'});CH[id]=c;new ResizeObserver(()=>c.resize()).observe(el)}
  c.off('click');if(onClick)c.on('click',onClick);
  c.setOption(Object.assign({textStyle:{fontFamily:'Inter, system-ui, sans-serif',color:P.ink2},animationDuration:400,
    tooltip:{backgroundColor:'rgba(14,19,17,.95)',borderColor:P.line2,borderWidth:1,textStyle:{color:P.ink,fontSize:12},confine:true,extraCssText:'border-radius:12px;box-shadow:0 18px 40px rgba(0,0,0,.45);backdrop-filter:blur(10px)'}},opt),true);
  return c;
}
const axisC=()=>({axisLine:{lineStyle:{color:P.line2}},axisTick:{show:false},axisLabel:{color:P.ink2,fontSize:11},splitLine:{lineStyle:{color:P.line}}});
function empty(id,msg){const c=CH[id];if(c){c.dispose();delete CH[id]}const el=document.getElementById(id);if(el)el.innerHTML=`<div class="empty">${esc(msg)}</div>`}
function hbar(id,items,{color,onClick,valFmt=fmt,tip,labW=190}={}){
  if(!items.length)return empty(id,'Nothing to show for this selection.');
  const el=document.getElementById(id);const it=[...items].reverse();const narrow=(el?.clientWidth||600)<440;
  chart(id,{grid:{left:4,right:items.some(x=>x.lab)?92:52,top:4,bottom:4,containLabel:true},xAxis:{type:'value',show:false},
   yAxis:{type:'category',data:it.map(x=>x.label),...axisC(),axisLine:{show:false},axisLabel:{color:P.fg2,fontSize:12,width:narrow?110:labW,overflow:'truncate'}},
   tooltip:{trigger:'item',formatter:p=>`<b>${esc(it[p.dataIndex].label)}</b><br>${esc(valFmt(it[p.dataIndex].value))}${tip?'<br><span style="color:'+P.ink2+'">'+esc(tip(it[p.dataIndex]))+'</span>':''}`},
   series:[{type:'bar',barMaxWidth:16,data:it.map(x=>({value:x.value,itemStyle:{color:x.color||color||P.accent,borderRadius:[0,4,4,0]}})),label:{show:true,position:'right',color:P.ink,fontSize:11,formatter:p=>it[p.dataIndex].lab??valFmt(p.value)}}]},
   p=>onClick&&onClick(it[p.dataIndex]));
}
const colL=n=>{let s='';n++;while(n>0){const m=(n-1)%26;s=String.fromCharCode(65+m)+s;n=Math.floor((n-1)/26)}return s};

/* ================= rendering ================= */
function render(){
  const has=S.facts.size>0;
  $('#loading').hidden=true;$('#fbar').hidden=!has||S.tab==='prices';$('#fbar2').hidden=!has||S.tab==='prices';
  if(!has&&S.tab!=='data')S.tab='data';
  document.querySelectorAll('.panel').forEach(p=>p.classList.toggle('on',p.id==='p-'+S.tab));
  document.querySelectorAll('#tabs a').forEach(a=>a.classList.toggle('on',a.dataset.t===S.tab));
  const hd=hasDraft();$('#banner').hidden=!hd;document.body.classList.toggle('has-banner',!!hd);
  if(hd){const wk=[...new Set(S.changes.map(c=>c.w))].sort((a,b)=>a-b).map(wkL);const n=S.draft.files.length+(S.draft.master?1:0);
    $('#bannerTxt').innerHTML=`<b>Preview.</b> ${n?`${n} file${n>1?'s':''}`:'Changes'} not published yet${wk.length?` · ${esc(wk.join(', '))}`:''}. Everyone else still sees the published data.`}
  renderFresh();
  if(has){syncRange();eligible();renderFilters()}
  ({overview:renderOverview,compare:renderCompare,runrates:renderRunrates,partners:renderPartners,eshop:renderEshop,promo:renderPromo,prices:renderPW,data:renderData})[S.tab]();
  layoutSticky();if(has)writeHash();
}
function renderFresh(){
  const m=S.meta;let t='No data published yet';
  if(S.storeError)t='Storage not connected';else if(m&&m.updatedAt){const d=new Date(m.updatedAt);t=`Data ${d.toLocaleDateString('en-GB',{day:'numeric',month:'short'})} ${d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})}`;$('#freshness').parentElement.title=`Published ${d.toLocaleString('en-GB')}${m.updatedBy?' by '+m.updatedBy:''}`}
  if(hasDraft())t='Preview, not published';
  $('#freshness').textContent=t;
}
function layoutSticky(){const tb=document.querySelector('.topbar').offsetHeight;const bn=$('#banner');bn.style.top=tb+'px';$('#fbar').style.top=(tb+(bn.hidden?0:bn.offsetHeight))+'px'}
const RANGES=[[8,'8 wk'],[12,'12 wk'],[26,'26 wk'],[0,'All']];
const TABS=['overview','compare','runrates','partners','eshop','promo','prices','data'];
function syncRange(){if(S.f.to==null||!S.weeks.length){S.f.from=null;return}const r=S.f.range;S.f.from=r?Math.max(backW(S.f.to,r-1),S.weeks[0]):S.weeks[0]}
function setWeek(w){if(w==null||!S.weeks.includes(w))return;S.f.to=w;S.f.autoTo=false;if(S.f.cmp==='wk:'+w)S.f.cmp='prev';render()}
function stepWeek(d){const i=S.weeks.indexOf(S.f.to);const j=i+d;if(i>=0&&j>=0&&j<S.weeks.length)setWeek(S.weeks[j])}
// what the chosen week is compared with: one week, or the average of the four weeks before
// What the chosen period is compared with: a period of the same length (the one before, 4 weeks earlier, last year,
// ending at any week) or the average of the 4 periods before. div = how many periods the weeks hold.
function cmpInfo(){const w0=S.f.to,n=spanN();let m=S.f.cmp||'prev';if(m==='wk:'+w0)m='prev';
  if(m==='avg4'){const ws=lastN(w0,4*n,n);const a=ws[ws.length-1],b=ws[0];return {mode:m,weeks:ws,avg:true,div:4,w:b,label:n>1?`the average of the 4 periods before (${wkL(a)}–${wkL(b)})`:`the average of ${wkL(a)}–${wkL(b)}`,short:n>1?'4-period avg':'4-wk avg',col:'Avg '+wkL(a)+'–'+wkL(b)}}
  let w=backW(w0,n);if(m==='4w')w=backW(w0,4);else if(m==='ly')w=w0-100;else if(m.startsWith('wk:'))w=+m.slice(3);
  return {mode:m,weeks:lastN(w,n),avg:false,div:1,w,label:perL(w,n),short:perL(w,n),col:perL(w,n)}}
function totalsC(ci){const t=totals(ci.weeks);if(ci.div>1)for(const k of ['so','st','si','rev','ord'])t[k]/=ci.div;return t}
const fmtC=(n,ci)=>fmt(n,ci.avg&&n%1?1:0);
function renderFilters(){
  const w0=S.f.to;const ws=[...S.weeks].reverse();const nP=PIDS.length;const has=w=>S.weeks.includes(w);
  {const n=spanN();const back=S.weeks.filter(w=>w<w0).slice(-25).reverse();
   $('#wFrom').innerHTML=`<option value="1"${n===1?' selected':''}>one week</option>`+back.map((w,i)=>`<option value="${i+2}"${n===i+2?' selected':''}>from ${wkL(w)} (${i+2} wk)</option>`).join('');$('#wFrom').classList.toggle('on',n>1)}
  $('#wSel').innerHTML=ws.map(w=>{const r=S.wrep?.get(w)?.size||0;return `<option value="${w}"${w===w0?' selected':''}>${wkL(w)} · ${wkRangeS(w)}${r?'':' · no reports'}</option>`}).join('');$('#wSel').title=`${wkRange(w0)}: ${S.wrep?.get(w0)?.size||0} of ${nP} partners reported`;
  $('#wPrev').disabled=!ws.length||w0===S.weeks[0];$('#wNext').disabled=!ws.length||w0===S.weeks[S.weeks.length-1];
  const n=spanN();const quick=n>1?[['prev',`the ${n} weeks before (${perL(backW(w0,n))})`,has(backW(w0,n))],['4w',`4 weeks earlier (${perL(backW(w0,4))})`,has(backW(w0,4))],['ly',`the same weeks last year (${perL(w0-100)})`,has(w0-100)],['avg4','the average of the 4 periods before',has(backW(w0,4*n-1))]]
    :[['prev',`the week before (${wkL(prevW(w0))})`,has(prevW(w0))],['4w',`4 weeks earlier (${wkL(backW(w0,4))})`,has(backW(w0,4))],['ly',`the same week last year (${wkL(w0-100)})`,has(w0-100)],['avg4','the average of the 4 weeks before',has(backW(w0,4))]];
  const cm=cmpInfo().mode;
  $('#cSel').innerHTML=`<optgroup label="Quick">${quick.map(([v,l,ok])=>`<option value="${v}"${cm===v?' selected':''}${ok?'':' disabled'}>${esc(l)}${ok?'':', no data'}</option>`).join('')}</optgroup><optgroup label="${n>1?'Period ending in any week':'Any week'}">${ws.filter(w=>w!==w0).map(w=>`<option value="wk:${w}"${cm==='wk:'+w?' selected':''}>${n>1?perL(w):wkL(w)+' · '+wkRangeS(w)}</option>`).join('')}</optgroup>`;
  const ser=[...new Set([...S.products.values()].filter(p=>!p.unmatched).map(p=>p.series))].sort();
  const all=[...S.products.values()].filter(p=>!p.unmatched).length;const shown=[...E.eset].filter(e=>!S.products.get(e)?.unmatched).length;
  const act=S.f.partners.size||S.f.cats.size||S.f.series||S.f.q;const allP=!S.f.partners.size,allC=!S.f.cats.size;
  $('#filters').innerHTML=`<div class="fgrp"><span>Partners</span><button class="fchip all${allP?' on':''}" data-pall="1" title="${allP?'Click to clear every partner, then pick the ones you want':'Show all partners'}">All</button>${PIDS.map(id=>`<button class="fchip${allP||S.f.partners.has(id)?' on':''}" data-p="${esc(id)}" title="${allP||S.f.partners.has(id)?'Click to hide this partner':'Click to show this partner again'}"><i style="background:${pColor(id)}"></i>${esc(id==='Mobil Pohotovost'?'Mobil Poh.':id)}</button>`).join('')}</div>
   <div class="fgrp"><span>Category</span><button class="fchip all${allC?' on':''}" data-call="1" title="${allC?'Click to clear every category, then pick the ones you want':'Show all categories'}">All</button>${CATS.map(c=>`<button class="fchip${allC||S.f.cats.has(c)?' on':''}" data-c="${c}" title="${allC||S.f.cats.has(c)?'Click to hide this category':'Click to show this category again'}">${c}</button>`).join('')}</div>
   <div class="fgrp"><span>Series</span><select class="sel" id="fSeries" aria-label="Series"><option value="">All series</option>${ser.map(x=>`<option${x===S.f.series?' selected':''}>${esc(x)}</option>`).join('')}</select></div>
   <div class="fgrp"><span>Detail</span><div class="seg sm" id="fView"><button data-view="master" class="${basic()?'':'on'}" title="Every colour on its own row">Master</button><button data-view="basic" class="${basic()?'on':''}" title="Colours of the same model and storage together">Basic</button></div></div>
   <div class="fgrp"><span>Charts</span><div class="seg sm" id="fRange">${RANGES.map(([v,l])=>`<button data-r="${v}" class="${S.f.range===v?'on':''}">${l}</button>`).join('')}</div></div>
   ${act?`<div class="fsum">${S.f.q?`<button class="fchip on" id="fQ" title="Remove the search">Search: “${esc(S.f.q)}” ✕</button>`:''}<span>Showing <b>${fmt(shown)}</b> of ${fmt(all)} products${S.f.partners.size?`, <b>${cnt(S.f.partners)}</b> of ${nP} partners`:''}${S.f.partners.has(NONE)||S.f.cats.has(NONE)?`. Pick a ${S.f.partners.has(NONE)?'partner':'category'} or click All.`:''}</span><button class="fchip" id="fReset">Reset filters</button></div>`:''}`;
  const bits=[...S.f.partners].map(x=>x===NONE?'no partners':x).concat([...S.f.cats].map(x=>x===NONE?'no categories':x),S.f.series?[S.f.series]:[],S.f.q?[`“${S.f.q}”`]:[]);
  $('#fAct').innerHTML=bits.length?`<span title="${esc(bits.join(', '))}">Filtered: <b>${esc(bits.length>3?bits.slice(0,2).join(', ')+' +'+(bits.length-2):bits.join(', '))}</b></span><button class="fchip" data-reset="1">Reset</button>`:'';
}
// the URL keeps the tab, week, comparison and filters, so a link opens exactly the same view
function stateHash(){const f=S.f;const q=new URLSearchParams();if(f.to!=null&&!f.autoTo)q.set('w',f.to);if(f.cmp&&f.cmp!=='prev')q.set('vs',f.cmp.replace('wk:',''));if(f.range!==12)q.set('r',f.range);if(rrN()!==4)q.set('rw',rrN());if(spanN()>1)q.set('n',spanN());if(basic())q.set('v','basic');
  if(f.partners.size)q.set('p',f.partners.has(NONE)?'none':[...f.partners].join(','));if(f.cats.size)q.set('c',f.cats.has(NONE)?'none':[...f.cats].join(','));if(f.series)q.set('s',f.series);if(f.q)q.set('q',f.q);const t=q.toString();return '#'+S.tab+(t?'?'+t:'')}
function writeHash(){const h=stateHash();if(decodeURIComponent(location.hash)!==decodeURIComponent(h))try{history.replaceState(null,'',h)}catch(e){}}
function readHash(){const [t,qs]=location.hash.slice(1).split('?');if(TABS.includes(t))S.tab=t;const q=new URLSearchParams(qs||'');const f=S.f;
  if(q.has('w')){f.to=+q.get('w');f.autoTo=false}else f.autoTo=true;
  const v=q.get('vs');f.cmp=v?(/^\d{4}$/.test(v)?'wk:'+v:v):'prev';f.range=q.has('r')?(+q.get('r')||0):12;f.span=q.has('n')?Math.max(1,Math.min(26,+q.get('n')||1)):1;if(q.has('rw'))f.rrw=Math.max(1,Math.min(26,+q.get('rw')||4));if(q.has('v'))S.view=q.get('v')==='basic'?'basic':'master';
  f.partners=q.get('p')==='none'?new Set([NONE]):new Set((q.get('p')||'').split(',').filter(x=>PIDS.includes(x)));f.cats=q.get('c')==='none'?new Set([NONE]):new Set((q.get('c')||'').split(',').filter(x=>CATS.includes(x)));f.series=q.get('s')||'';f.q=q.get('q')||''}
const delta=(c,label)=>c==null||!isFinite(c)?'':`<span class="${c>=0?'up':'down'}">${c>=0?'▲':'▼'} ${fmt(Math.abs(c))}%</span> ${label||''}`;
function kpi(label,val,note){return `<div class="kpi"><div class="k-label">${esc(label)}</div><div class="k-val">${val}</div><div class="k-note">${note||'&nbsp;'}</div></div>`}
function renderOverview(){
  const w0=S.f.to;if(w0==null)return;const ci=cmpInfo();const t0=totals(selW()),t1=totalsC(ci);const multi=spanN()>1;
  const N=rrN();const l4=lastN(w0),p4=lastN(w0,N,N);const rr=soRange(l4)/N,rrp=soRange(p4)/N;const stock=t0.invD+t0.invR;const d=dos(stock,rr);const ch=pct(t0.so,t1.so);
  $('#headline').innerHTML=`${fmt(t0.so)} units sold in <em>${esc(perL(w0))}</em>`;
  const rep=[...t0.rep].filter(p=>E.pset.has(p));const miss=PIDS.filter(p=>E.pset.has(p)&&!t0.rep.has(p));
  $('#lede').innerHTML=`${ch!=null?`<b>${ch>=0?'+':'−'}${fmt(Math.abs(ch))}%</b> on ${esc(ci.label)}. `:''}Channel stock of <b>${fmt(stock)}</b> units covers <b>${d===Infinity?'–':fmt(d)} days</b> at the current pace. ${rep.length} of ${E.pset.size} partners reported for ${esc(perRange(w0))}${multi?` (${spanN()} weeks summed; stock as of ${esc(wkL(w0))})`:''}${miss.length&&miss.length<5?`; missing ${esc(miss.join(', '))}`:''}.`;
  const first=l4[N-1];
  $('#bigWk').innerHTML=`${esc(N>1?`${wkL(first)}–${wkL(w0)}`:wkL(w0))} <span class="muted">· ${N} week${N>1?'s':''}</span>`;$('#bigNum').textContent=fmt(rr,rr<10?1:0);
  const per=`${wkRange(first).split('–')[0]}–${wkRange(w0).split('–')[1]||''}`;
  // the period: quick lengths plus "from" any earlier week; it always ends at the chosen week (top bar)
  $('#rrSeg').innerHTML=RRW.map(n=>`<button data-rw="${n}" class="${n===N?'on':''}">${n}</button>`).join('');
  const back=S.weeks.filter(w=>w<=w0).slice(-26).reverse();
  $('#rrFrom').innerHTML=back.map((w,i)=>`<option value="${i+1}"${i+1===N?' selected':''}>${esc(wkL(w))}</option>`).join('')+(N>back.length?`<option value="${N}" selected>${esc(wkL(first))}</option>`:'');
  $('#rrTo').textContent=wkL(w0);
  // the weeks it averages, as small bars, so the number can be checked at a glance
  const vals=[...l4].reverse().map(w=>({w,u:soRange([w])}));const mx=Math.max(1,...vals.map(v=>v.u));
  $('#rrBars').innerHTML=vals.map(v=>`<div class="rrb" title="${esc(wkL(v.w))} ${esc(wkRange(v.w))}: ${fmt(v.u)} units"><i style="height:${Math.max(3,Math.round(v.u/mx*34))}px"></i><b>${fmt(v.u)}</b><span>${esc(wkL(v.w))}</span></div>`).join('')+`<div class="rrb avg" title="Average"><i style="height:${Math.max(3,Math.round(rr/mx*34))}px"></i><b>${fmt(rr,rr<10?1:0)}</b><span>avg</span></div>`;
  $('#bigSub').innerHTML=`Average of ${esc(per)}: ${fmt(rr*N)} units in ${N} week${N>1?'s':''} ÷ ${N} = <b>${fmt(rr,rr<10?1:0)}</b> a week. ${delta(pct(rr,rrp),`vs ${fmt(rrp)} a week in the ${N} weeks before (${wkL(p4[N-1])}–${wkL(p4[0])})`)}`;
  const W=weeksBetween(S.f.from,S.f.to);const byP=weekly('so',f=>f.p);
  const tot=W.map(w=>sum(SOP.filter(p=>E.pset.has(p)).map(p=>(byP.get(p)||{})[w]||0)));
  chart('chSpark',{grid:{left:0,right:0,top:6,bottom:0},xAxis:{type:'category',show:false,data:W.map(wkL),boundaryGap:false},yAxis:{type:'value',show:false,min:0},tooltip:{trigger:'axis',formatter:ps=>`${esc(ps[0].name)}: <b>${fmt(ps[0].value)}</b>`},
    series:[{type:'line',data:tot,smooth:.3,symbol:'none',markArea:W.includes(w0)?{silent:true,itemStyle:{color:'rgba(52,232,158,.10)'},data:[[{xAxis:wkL(W.includes(first)?first:W[0])},{xAxis:wkL(w0)}]]}:undefined,lineStyle:{width:2.4,color:P.accent,shadowColor:'rgba(52,232,158,.5)',shadowBlur:12},areaStyle:{color:new echarts.graphic.LinearGradient(0,0,0,1,[{offset:0,color:'rgba(52,232,158,.32)'},{offset:1,color:'rgba(52,232,158,0)'}])}}]});
  const es=E.pset.has('OPPO E-shop');const selSet=new Set(selW());const esU=[...S.facts.values()].filter(f=>f.p==='OPPO E-shop'&&selSet.has(f.w)&&E.eset.has(f.ean)).reduce((a,f)=>a+(f.so||0),0);
  const sv=w=>{let v=0,u=0,c=0;each(f=>{if(f.w!==w||PBY[f.p].kind==='dist'||!f.so)return;u+=f.so;const rp=rrpOf(f.ean);if(rp){v+=f.so*rp;c+=f.so}});return {v,u,c}};const v0=selW().map(sv).reduce((a,x)=>({v:a.v+x.v,u:a.u+x.u,c:a.c+x.c}),{v:0,u:0,c:0}),v1=ci.weeks.map(sv).reduce((a,x)=>({v:a.v+x.v/ci.div}),{v:0});
  $('#kpis').innerHTML=kpi(multi?`Sell-out ${esc(perL(w0))}`:'Sell-out this week',fmt(t0.so),delta(ch,`vs ${fmtC(t1.so,ci)} in ${esc(ci.short)}`))+(v0.c?kpi('Sell-out value',fmtK(v0.v)+'\u00a0Kč',`${delta(pct(v0.v,v1.v),'vs '+esc(ci.short))} · at RRP, ${v0.c===v0.u?'all units priced':fmt(v0.c/v0.u*100)+'% of units priced'}`):'')+kpi('Channel stock',fmt(stock),`${fmt(t0.invD)} at distributors · ${fmt(t0.invR)} in retail`)+kpi('Days of stock',d===Infinity?'–':fmt(d),`stock ÷ ${rrN()}-week runrate`)+
    kpi('Distributor sell-through',fmt(t0.st),`${delta(pct(t0.st,t1.st),'vs '+esc(ci.short))} · IRD sell-in ${fmt(t0.si)}`)+(es&&(t0.rev||esU)?kpi('E-shop revenue',fmtK(t0.rev)+'\u00a0Kč',`${fmt(t0.ord)} orders · ${fmt(esU)} units`):'');
  const sers=SOP.filter(p=>E.pset.has(p)&&byP.has(p)).map(p=>({name:p,type:'bar',stack:'so',barMaxWidth:44,itemStyle:{color:pColor(p),borderColor:P.surface,borderWidth:1.5,borderRadius:0},emphasis:{focus:'series'},data:W.map(w=>byP.get(p)[w]||0)}));
  if(!sers.length)empty('chWeekly','No sell-out in this selection.');else{
    const band=(ws,c,l)=>{const inW=ws.filter(w=>W.includes(w));if(!inW.length)return [];const a=Math.min(...inW),b=Math.max(...inW);return [[{xAxis:wkL(a),itemStyle:{color:c,opacity:1},label:{show:true,position:'insideTop',color:l==='chosen'?P.accent:P.ink2,fontSize:10,formatter:l}},{xAxis:wkL(b)}]]};
    sers.push({name:'Total',type:'line',data:tot,symbol:'none',lineStyle:{opacity:0},markArea:{silent:true,data:[...band(selW(),'rgba(52,232,158,.13)','chosen'),...(ci.avg?[]:band(ci.weeks,'rgba(255,255,255,.07)','compared'))]},label:{show:true,position:'top',color:P.ink,fontSize:11,fontWeight:600,formatter:p=>p.value?fmt(p.value):''},tooltip:{show:false},silent:true});
    chart('chWeekly',{legend:{top:0,left:0,data:sers.filter(s=>s.name!=='Total').map(s=>s.name),textStyle:{color:P.fg2,fontSize:12},itemWidth:10,itemHeight:10,icon:'roundRect',inactiveColor:'#3a423e'},grid:{left:4,right:8,top:44,bottom:4,containLabel:true},
     xAxis:{type:'category',data:W.map(wkL),triggerEvent:true,...axisC(),axisLabel:{fontSize:11,color:v=>v===wkL(w0)?P.accent:(!ci.avg&&v===wkL(ci.w)?P.ink:P.ink2),fontWeight:600}},yAxis:{type:'value',...axisC()},
     tooltip:{trigger:'axis',axisPointer:{type:'shadow',shadowStyle:{color:'rgba(255,255,255,.04)'}},formatter:ps=>{const i=ps[0].dataIndex;const rows=ps.filter(p=>p.seriesName!=='Total'&&p.value).sort((a,b)=>b.value-a.value);return `<b>${esc(wkL(W[i]))}</b> <span style="color:${P.ink2}">${esc(wkRange(W[i]))}</span><br>`+rows.map(p=>`${p.marker}${esc(p.seriesName)}<span style="float:right;margin-left:18px"><b>${fmt(p.value)}</b> <span style="color:${P.ink2};display:inline-block;min-width:44px;text-align:right">(${tot[i]?fmt(p.value/tot[i]*100,p.value/tot[i]<0.1?1:0):0} %)</span></span>`).join('<br>')+`<br><span style="color:${P.ink2}">Total</span><b style="float:right">${fmt(tot[i])}</b>`}},series:sers},
     p=>{if(p.componentType==='xAxis'){const w=W[W.map(wkL).indexOf(p.value)];if(w)setWeek(w)}else if(p.seriesName&&p.seriesName!=='Total')togglePartner(p.seriesName,true)})}
  const s4=new Map();const set4=new Set(l4);each(f=>{if(!set4.has(f.w)||PBY[f.p].kind==='dist')return;const p=S.products.get(f.ean);if(p)s4.set(p.series,(s4.get(p.series)||0)+(f.so||0))});
  $('#subSeries').textContent=`Units in ${wkL(first)}–${wkL(w0)} (the runrate period). Click a series to filter it.`;
  hbar('chSeries',[...s4].filter(x=>x[1]).sort((a,b)=>b[1]-a[1]).slice(0,12).map(([label,value])=>({label,value,color:S.f.series===label?'#a7f3d0':P.accent})),{onClick:x=>{S.f.series=S.f.series===x.label?'':x.label;render()}});
  // one partner in focus: its stock by SKU (by model in the basic view), otherwise every partner's total
  {const one=S.f.partners.size===1&&!S.f.partners.has(NONE)?[...S.f.partners][0]:null;const box=document.getElementById('chStock').parentElement;const sizeTo=h=>{if(box.style.height!==h+'px'){box.style.height=h+'px';CH.chStock?.resize?.()}};
   $('#stockTools').hidden=!one;document.querySelectorAll('#stockView button').forEach(b=>b.classList.toggle('on',b.dataset.view===(basic()?'basic':'master')));
   if(one){const by=new Map();each(f=>{if(f.w!==w0||f.p!==one||!(f.inv>0))return;const k=gKey(f.ean);const x=by.get(k)||{ean:f.ean,value:0};x.value+=f.inv;by.set(k,x)});
     const items=[...by.values()].map(x=>{const p=S.products.get(x.ean);return {label:p?gName(p):x.ean,value:x.value,color:pColor(one),ean:x.ean}}).sort((a,b)=>b.value-a.value||a.label.localeCompare(b.label,'en',{numeric:true}));
     const tot=sum(items.map(x=>x.value));const unit=basic()?'model':'SKU';
     $('#stockHead').textContent=`Stock at ${one} by ${unit}`;
     $('#subStock').textContent=items.length?`${fmt(tot)} units on hand in ${wkL(w0)} across ${fmt(items.length)} ${unit}${items.length===1?'':'s'}. Click one for its details.`:`No stock reported by ${one} in ${wkL(w0)}.`;
     sizeTo(Math.max(360,items.length*26+16));
     hbar('chStock',items,{labW:300,onClick:x=>openDrawer(x.ean),tip:x=>`${tot?fmt(x.value/tot*100,x.value/tot<0.1?1:0):0} % of ${one}'s stock${basic()?'':' · EAN '+x.ean}`})}
   else{const sp=new Map();each(f=>{if(f.w===w0&&f.inv)sp.set(f.p,(sp.get(f.p)||0)+f.inv)});
     $('#stockHead').textContent='Channel stock by partner';
     $('#subStock').textContent=`Units on hand in ${wkL(w0)}. Click a partner to see its stock by ${basic()?'model':'SKU'}.`;
     sizeTo(360);
     hbar('chStock',[...sp].sort((a,b)=>b[1]-a[1]).map(([label,value])=>({label,value,color:pColor(label)})),{onClick:x=>togglePartner(x.label,true),tip:x=>KINDL[PBY[x.label].kind]})}}
  const TR={Phone:0,Tablet:1,Watch:2,Audio:3,ACC:4};const dv=S.dosv;
  document.querySelectorAll('#dosCat button').forEach(b=>b.classList.toggle('on',b.dataset.c===dv.c));document.querySelectorAll('#dosSort button').forEach(b=>b.classList.toggle('on',b.dataset.s===dv.s));
  const byName=(a,b)=>(TR[a.p.type]??5)-(TR[b.p.type]??5)||a.name.localeCompare(b.name,'en',{numeric:true,sensitivity:'base'});
  const dsort=r=>r.dos===Infinity?1e9:r.dos;
  const rows=rrRows('model').filter(r=>(r.stock>0||r.rr>0)&&(dv.c==='all'||r.p.type===dv.c)).sort(dv.s==='days'?(a,b)=>dsort(a)-dsort(b):byName);
  {const box=document.getElementById('chDos').parentElement;const h=Math.max(220,rows.length*24+16);if(box.style.height!==h+'px'){box.style.height=h+'px';CH.chDos?.resize?.()}}
  $('#subDos').innerHTML=`${fmt(rows.length)} ${basic()?'models':'products'} with stock or sales in ${esc(wkL(w0))}, stock ÷ ${rrN()}-week runrate. <span style="color:${STAT.crit}">■</span> under ${S.set.low} days <span style="color:${STAT.good}">■</span> healthy <span style="color:${STAT.ser}">■</span> over ${S.set.high} days or no sales.`;
  hbar('chDos',rows.map(r=>{const v=r.dos===Infinity?180:Math.min(r.dos,180);const st=r.dos===Infinity||r.dos>S.set.high?'ser':r.dos<S.set.low?'crit':'good';return {label:r.name,value:v,color:STAT[st],lab:r.dos===Infinity?'no sales':!r.stock?'out of stock':fmt(r.dos)+' days',ean:r.p.ean,r}}),{labW:300,valFmt:v=>fmt(v)+' days',tip:x=>`Stock ${fmt(x.r.stock)} · runrate ${fmt(x.r.rr,1)} a week`,onClick:x=>openDrawer(x.ean)});
  const hm=weekly('so',f=>PBY[f.p].kind==='dist'?null:f.ean);hm.delete(null);
  const top=[...hm].map(([e,o])=>[e,sum(W.map(w=>o[w]||0))]).filter(x=>x[1]>0).sort((a,b)=>b[1]-a[1]).slice(0,22);
  if(!top.length)empty('chHeat','No sell-out in this selection.');else{
    const el=$('#chHeat');const ys=top.map(x=>S.products.get(x[0])?.display||x[0]).reverse();const data=[];let mx=0;const eans=top.map(x=>x[0]).reverse();
    eans.forEach(e=>W.forEach(w=>{mx=Math.max(mx,hm.get(e)[w]||0)}));eans.forEach((e,yi)=>W.forEach((w,xi)=>{const v=hm.get(e)[w]||0;data.push({value:[xi,yi,v||'-'],label:{color:v>mx*.62?'#06110c':P.ink}})}));const narrow=el.clientWidth<520;
    chart('chHeat',{grid:{left:4,right:4,top:4,bottom:24,containLabel:true},xAxis:{type:'category',data:W.map(wkL),...axisC(),axisLine:{show:false}},yAxis:{type:'category',data:ys,...axisC(),axisLine:{show:false},axisLabel:{color:P.fg2,fontSize:11,width:narrow?100:170,overflow:'truncate'}},
     visualMap:{min:0,max:Math.max(mx,1),show:false,inRange:{color:P.seq}},tooltip:{formatter:p=>`${esc(ys[p.value[1]])}<br>${esc(wkL(W[p.value[0]]))}: <b>${p.value[2]==='-'?0:fmt(p.value[2])}</b>`},
     series:[{type:'heatmap',data,itemStyle:{borderColor:P.surface,borderWidth:2,borderRadius:4},label:{show:!narrow&&W.length<=14,fontSize:10,color:P.ink,formatter:p=>p.value[2]==='-'?'':p.value[2]}}]},p=>openDrawer(eans[p.value[1]]))}
}
// Chips work like ticks: All = every chip ticked; a click unticks (or ticks back) one. Nothing ticked means All again.
// Charts and search still focus on one partner (solo).
// A filter set: empty = everything shown, NONE = nothing shown (All clicked again), otherwise the ones shown.
function toggleIn(set,all,id){if(set.has(NONE)){set.clear();set.add(id);return}if(!set.size){for(const x of all)if(x!==id)set.add(x)}else{set.has(id)?set.delete(id):set.add(id)}if(set.size===all.length)set.clear();else if(!set.size)set.add(NONE)}
const allOrNone=set=>set.size?new Set():new Set([NONE]);
const cnt=set=>set.has(NONE)?0:set.size;
document.getElementById('stockBack')?.addEventListener('click',()=>{S.f.partners.clear();render()});
document.getElementById('stockView')?.addEventListener('click',e=>{const b=e.target.closest('[data-view]');if(!b||S.view===b.dataset.view)return;S.view=b.dataset.view;store('view',S.view);render()});
function togglePartner(id,solo){if(solo){if(S.f.partners.size===1&&S.f.partners.has(id))S.f.partners.clear();else S.f.partners=new Set([id])}else toggleIn(S.f.partners,PIDS,id);render()}
const spark=a=>{const mx=Math.max(1,...a);const pts=a.map((v,i)=>`${(i*76/(a.length-1)+2).toFixed(1)},${(20-v/mx*17).toFixed(1)}`).join(' ');return `<svg width="80" height="22" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${P.accent}" stroke-width="1.6"/></svg>`};
const TBL={};
function table(host,cols,rows,{key='def',sort,dir=-1,onRow,limit=150,foot}={}){
  const st=TBL[host]=TBL[host]&&TBL[host].key===key?TBL[host]:{key,sort:sort||cols.find(c=>c.num)?.k,dir,lim:limit};
  const c=cols.find(c=>c.k===st.sort);const val=(c,r)=>{let x=c.v?c.v(r):r[c.k];if(x===Infinity)x=1e12;if(x==null||x==='nr')x=-1e12;return x};
  const sorted=c?[...rows].sort((a,b)=>{const x=val(c,a),y=val(c,b);return (typeof x==='string'||typeof y==='string'?String(x).localeCompare(String(y)):x-y)*st.dir}):rows;
  const show=sorted.slice(0,st.lim);const el=document.getElementById(host);
  el.innerHTML=`<table class="tbl"><thead><tr>${cols.map(c=>`<th data-k="${c.k}" class="s ${c.num?'r':''}">${esc(c.l)}${st.sort===c.k?(st.dir<0?' ↓':' ↑'):''}</th>`).join('')}</tr></thead><tbody>${show.map((r,i)=>`<tr data-i="${i}"${onRow?' class="cl"':''}>${cols.map(c=>`<td class="${c.num?'r':''} ${c.cls||''}">${c.h?c.h(r):esc(r[c.k]??'')}</td>`).join('')}</tr>`).join('')}${foot?`<tr class="tot">${cols.map(c=>`<td class="${c.num?'r':''} ${c.cls||''}">${foot[c.k]??''}</td>`).join('')}</tr>`:''}</tbody></table>${sorted.length>st.lim?`<p class="more"><button class="btn sm" data-more>Show all ${fmt(sorted.length)} rows</button></p>`:''}${!rows.length?'<div class="empty">Nothing matches the current filters.</div>':''}`;
  el.querySelectorAll('th').forEach(th=>th.onclick=()=>{const k=th.dataset.k;if(st.sort===k)st.dir*=-1;else{st.sort=k;st.dir=cols.find(c=>c.k===k).num?-1:1}table(host,cols,rows,{key,onRow,foot})});
  if(onRow)el.querySelectorAll('tbody tr.cl').forEach(tr=>tr.onclick=()=>onRow(show[+tr.dataset.i]));
  const mb=el.querySelector('[data-more]');if(mb)mb.onclick=()=>{st.lim=1e9;table(host,cols,rows,{key,onRow,foot})};
  TBL[host].rows=sorted;
}
function renderCompare(){
  const w0=S.f.to;if(w0==null)return;const ci=cmpInfo();const A=perL(w0),B=ci.col;const n=ci.div;const aset=new Set(selW()),wB=ci.weeks[0];
  const g=S.cmpv.g;document.querySelectorAll('#cmpGroup button').forEach(b=>b.classList.toggle('on',b.dataset.g===g));document.querySelectorAll('#cmpShow button').forEach(b=>b.classList.toggle('on',b.dataset.s===S.cmpv.s));
  $('#cmpHead').innerHTML=`${esc(A)} <span class="muted" style="font-weight:400">vs</span> ${esc(ci.avg?(spanN()>1?'4-period average':'4-week average'):B)}`;
  $('#cmpSub').textContent=`${A} (${perRange(w0)}) against ${ci.label} (${wsRange(ci.weeks)})${spanN()>1?`, ${spanN()} weeks summed on each side; stock as of the last week`:''}. Change the week and what it is compared with at the top left. Sell-out for retail, operators and the e-shop; sell-through for IRD and Setos. All filters apply.`;
  const bset=new Set(ci.weeks);const t0=totals(selW()),t1=totalsC(ci);
  const val=ws=>{let v=0;each(f=>{if(!ws.has(f.w)||PBY[f.p].kind==='dist'||!f.so)return;const rp=rrpOf(f.ean);if(rp)v+=f.so*rp});return v};
  const v0=val(aset),v1=val(bset)/n;
  const k=(label,a,b,unit='')=>{const d=a-b;return kpi(label,(unit?fmtK(a)+' '+unit:fmt(a)),`<span class="dchg">${delta(pct(a,b))}</span> ${d>=0?'+':'−'}${unit?fmtK(Math.abs(d)):fmtC(Math.abs(d),ci)} vs ${unit?fmtK(b):fmtC(b,ci)} in ${esc(ci.short)}`)};
  $('#cmpKpis').innerHTML=k('Sell-out',t0.so,t1.so)+(v0||v1?k('Sell-out value at RRP',v0,v1,'Kč'):'')+k('Channel stock',t0.invD+t0.invR,t1.invD+t1.invR)+k('Distributor sell-through',t0.st,t1.st);
  // by partner
  const pr=new Map(PIDS.filter(id=>E.pset.has(id)).map(id=>[id,{id,a:0,b:0,ia:0,ib:0,rep:false,repB:false}]));
  each(f=>{const r=pr.get(f.p);if(!r)return;const u=PBY[f.p].kind==='dist'?(f.st||0):(f.so||0);if(aset.has(f.w)){r.a+=u;if(f.w===w0)r.ia+=f.inv||0;if(u||f.inv)r.rep=true}if(bset.has(f.w)){r.b+=u/n;if(f.w===wB)r.ib+=f.inv||0;if(u||f.inv)r.repB=true}});
  const prs=[...pr.values()].map(r=>({...r,d:r.a-r.b,dp:pct(r.a,r.b),di:r.ia-r.ib,dist:PBY[r.id].kind==='dist'}));{const tt={};for(const r of prs){const k=r.dist?'d':'s';tt[k+'a']=(tt[k+'a']||0)+r.a;tt[k+'b']=(tt[k+'b']||0)+r.b}for(const r of prs){const k=r.dist?'d':'s';r.sha=tt[k+'a']?r.a/tt[k+'a']*100:null;const shb=tt[k+'b']?r.b/tt[k+'b']*100:null;r.shd=r.sha!=null&&shb!=null?r.sha-shb:null}}
  $('#cmpPtSub').textContent=`Units in ${A} and ${ci.avg?(spanN()>1?'the 4-period average':'the 4-week average'):B}. Distributors show sell-through. Click a partner to focus on it.`;
  const dcell=(d,c)=>d===0||d==null?'<span class="muted">0</span>':`<span class="${d>0?'up':'down'}">${d>0?'+':'−'}${fmtC(Math.abs(d),ci)}</span>${c!=null&&isFinite(c)?` <span class="muted">${c>0?'+':'−'}${fmt(Math.abs(c))}%</span>`:''}`;
  table('cmpPt',[{k:'id',l:'Partner',cls:'nm',h:r=>`<span class="sw2" style="background:${pColor(r.id)}"></span><b>${esc(r.id)}</b>${!r.rep?'<small>no report in '+esc(A)+'</small>':''}`},{k:'a',l:A,num:1,h:r=>`<b>${fmt(r.a)}</b>`},{k:'b',l:ci.avg?'Avg':B,num:1,h:r=>r.repB?fmtC(r.b,ci):'<span class="muted">–</span>'},{k:'d',l:'Change',num:1,h:r=>dcell(r.d,r.dp)},{k:'sha',l:'Share',num:1,h:r=>shCell(r.sha,r.dist)},{k:'shd',l:'Share Δ',num:1,h:r=>ppCell(r.shd)},{k:'ia',l:'Stock '+A,num:1,h:r=>r.ia?fmt(r.ia):'<span class="muted">–</span>'},{k:'di',l:'Stock Δ',num:1,h:r=>r.ia||r.ib?dcell(r.di):'<span class="muted">–</span>'}],prs,
    {key:'cmpPt',sort:'a',onRow:r=>togglePartner(r.id,true),foot:(()=>{const so=prs.filter(r=>PBY[r.id].kind!=='dist');return {id:'<b>Sell-out total</b><small>retail, operators, e-shop</small>',a:`<b>${fmt(sum(so.map(r=>r.a)))}</b>`,b:fmtC(sum(so.map(r=>r.b)),ci),d:dcell(sum(so.map(r=>r.d)),pct(sum(so.map(r=>r.a)),sum(so.map(r=>r.b)))),ia:fmt(sum(prs.map(r=>r.ia))),di:dcell(sum(prs.map(r=>r.di)))}})()});
  // by product: sell-out (retail) plus distributor sell-through shown separately
  const rows=new Map();each(f=>{const p=S.products.get(f.ean);if(!p)return;const key=g==='series'?p.series:gKey(f.ean);let r=rows.get(key);if(!r)rows.set(key,r={key,p,name:g==='series'?p.series:gName(p),a:0,b:0,sta:0,stb:0,ia:0,ib:0,pa:new Set()});
    const dist=PBY[f.p].kind==='dist';if(aset.has(f.w)){if(dist)r.sta+=f.st||0;else{r.a+=f.so||0;if(f.so)r.pa.add(f.p)}if(f.w===w0)r.ia+=f.inv||0}if(bset.has(f.w)){if(dist)r.stb+=(f.st||0)/n;else r.b+=(f.so||0)/n;if(f.w===wB)r.ib+=f.inv||0}});
  let list=[...rows.values()].filter(r=>r.a||r.b||r.sta||r.stb||r.ia||r.ib).map(r=>({...r,d:r.a-r.b,dp:pct(r.a,r.b),dst:r.sta-r.stb,di:r.ia-r.ib}));
  const sh=S.cmpv.s;const cnt={up:list.filter(r=>r.d>0).length,down:list.filter(r=>r.d<0).length,new:list.filter(r=>r.a>0&&!r.b).length,gone:list.filter(r=>!r.a&&r.b>0).length};
  document.querySelectorAll('#cmpShow button').forEach(b=>{const c=cnt[b.dataset.s];b.textContent=({all:'All',up:'Up',down:'Down',new:'New',gone:'Stopped'})[b.dataset.s]+(c!=null?` ${c}`:'')});
  if(sh==='up')list=list.filter(r=>r.d>0);if(sh==='down')list=list.filter(r=>r.d<0);if(sh==='new')list=list.filter(r=>r.a>0&&!r.b);if(sh==='gone')list=list.filter(r=>!r.a&&r.b>0);
  $('#cmpCount').textContent=`${fmt(list.length)} ${g==='series'?'series':'products'} · New = sold in ${A} but not in ${ci.avg?'the average':B}; Stopped = the other way round`;
  table('cmpTable',[{k:'name',l:g==='series'?'Series':'Model',cls:'nm',h:r=>`<b>${esc(r.name)}</b>${g!=='series'?`<small>${esc(r.p.type)} · ${esc(r.p.ean)}${r.pa.size?' · sold by '+esc([...r.pa].join(', ')):''}</small>`:''}`},
    {k:'a',l:'Sell-out '+A,num:1,h:r=>`<b>${fmt(r.a)}</b>`},{k:'b',l:ci.avg?'Avg':B,num:1,h:r=>fmtC(r.b,ci)},{k:'d',l:'Change',num:1,h:r=>dcell(r.d,r.dp)},
    {k:'sta',l:'Sell-through '+A,num:1,h:r=>r.sta||r.stb?`${fmt(r.sta)} <span class="muted">(${r.dst>=0?'+':'−'}${fmtC(Math.abs(r.dst),ci)})</span>`:'<span class="muted">–</span>'},
    {k:'ia',l:'Stock '+A,num:1,h:r=>fmt(r.ia)},{k:'di',l:'Stock Δ',num:1,h:r=>dcell(r.di)}],list,
    {key:'cmp-'+g,sort:'d',onRow:r=>g==='series'?(S.f.series=r.name,S.cmpv.g='model',render()):openDrawer(r.p.ean)});
  // movers: the biggest rises and falls in sell-out, by model
  const mv=[...rows.values()].map(r=>({name:r.name,d:r.a-r.b,e:r.p.ean,ser:r.p.series})).filter(r=>r.d);const up=mv.filter(r=>r.d>0).sort((a,b)=>b.d-a.d).slice(0,8),dn=mv.filter(r=>r.d<0).sort((a,b)=>a.d-b.d).slice(0,8);
  const items=[...dn.reverse(),...up.reverse()];
  $('#cmpMvSub').textContent=`Change in sell-out units, ${A} vs ${ci.avg?'the 4-week average':B}. Up to 8 rises and 8 falls. Click a bar for the ${g==='series'?'series':'model'}.`;
  if(!items.length)empty('chMovers','No change in sell-out between these weeks.');else chart('chMovers',{grid:{left:4,right:40,top:6,height:Math.min(380,items.length*26),containLabel:true},xAxis:{type:'value',...axisC(),splitLine:{lineStyle:{color:P.line}}},yAxis:{type:'category',data:items.map(x=>x.name),...axisC(),axisLabel:{color:P.fg2,fontSize:11,width:220,overflow:'truncate'}},
    tooltip:{trigger:'item',formatter:p=>`<b>${esc(p.name)}</b><br>${p.value>0?'+':'−'}${fmtC(Math.abs(p.value),ci)} units vs ${esc(ci.short)}`},
    series:[{type:'bar',barMaxWidth:18,data:items.map(x=>({value:+x.d.toFixed(1),itemStyle:{color:x.d>0?STAT.good:STAT.crit,borderRadius:x.d>0?[0,4,4,0]:[4,0,0,4]}})),label:{show:true,position:'right',color:P.ink2,fontSize:11,formatter:p=>(p.value>0?'+':'−')+fmtC(Math.abs(p.value),ci)}}]},
    p=>{const x=items[p.dataIndex];if(!x)return;if(g==='series'){S.f.series=x.name;S.cmpv.g='model';render()}else openDrawer(x.e)});
}
function renderRunrates(){
  const w0=S.f.to;const g=S.rr.g;document.querySelectorAll('#rrGroup button').forEach(b=>b.classList.toggle('on',b.dataset.g===g));document.querySelectorAll('#rrShow button').forEach(b=>b.classList.toggle('on',b.dataset.s===S.rr.s));
  let rows=rrRows(g);const sh=S.rr.s;
  if(sh==='selling')rows=rows.filter(r=>r.rr>0);if(sh==='stock')rows=rows.filter(r=>r.stock>0);if(sh==='risk')rows=rows.filter(r=>r.dos!=null&&r.dos!==Infinity&&r.dos<S.set.low);
  if(g!=='partner')rows=rows.filter(r=>sum(r.so)||r.stock);
  const W=rows[0]?.W||[];$('#rrHead').textContent=`Runrates as of ${wkL(w0)}`;
  $('#rrSub').textContent=`Runrate = average weekly sell-out over the last ${rrN()} week${rrN()>1?'s':''}${W.length?` (${wkL(W[W.length/2])}–${wkL(W[W.length-1])})`:''}; change the period in the runrate box on Overview. Stock is what partners reported for ${wkL(w0)}; days of stock = stock ÷ runrate × 7. Value / wk = runrate at the official RRP in CZK incl. VAT (oppo.com, or the promotion plan where marked p).${g==='partner'?' Distributor rows show sell-through.':''}`;
  $('#rrCount').textContent=`${fmt(rows.length)} rows`;
  const cols=[{k:'name',l:g==='series'?'Series':'Model',cls:'nm',h:r=>`<b>${esc(r.name)}</b>${g!=='series'?`<small>${esc(r.p.type)} · ${esc(r.p.ean.startsWith('x:')?'unpaired name':r.p.ean)}</small>`:''}`}];
  if(g==='partner')cols.push({k:'partner',l:'Partner',h:r=>`<span class="sw2" style="background:${pColor(r.partner)}"></span>${esc(r.partner)}`},{k:'share',l:'Share of model',num:1,h:r=>shCell(r.share)});
  {const S0=W.length-Math.min(6,W.length/2);W.slice(S0).forEach((w,i)=>cols.push({k:'w'+i,l:wkL(w),num:1,v:r=>r.so[S0+i],h:r=>fmt(r.so[S0+i])}))}
  cols.push({k:'tr',l:`${2*rrN()} weeks`,h:r=>spark(r.so)},{k:'rr',l:'Runrate',num:1,h:r=>`<b>${fmt(r.rr,1)}</b>`});
  if(g!=='series')cols.push({k:'rrp',l:'RRP',num:1,h:r=>r.rrp==null?'<span class="muted" title="No official price found">–</span>':`${fmt(r.rrp)}${S.rrp.get(r.p.ean)?.src==='promotion plan'?'<sup class="muted" title="Standard RRP from the promotion plan"> p</sup>':''}`});
  cols.push({k:'val',l:'Value / wk',num:1,h:r=>r.val==null?'<span class="muted">–</span>':fmtK(r.val)},{k:'chg',l:`vs prev ${rrN()}w`,num:1,h:r=>r.chg==null?'–':`<span class="${r.chg>=0?'up':'down'}">${r.chg>=0?'+':'−'}${fmt(Math.abs(r.chg))}%</span>`},
   {k:'stock',l:'Stock',num:1,h:r=>fmt(r.stock)},{k:'invD',l:'Distrib.',num:1,h:r=>fmt(r.invD)},{k:'invR',l:'Retail',num:1,h:r=>fmt(r.invR)},{k:'dos',l:'Days',num:1,h:r=>dosTag(r.dos)});
  const tot={name:'<b>Total</b>',rr:`<b>${fmt(sum(rows.map(r=>r.rr)),1)}</b>`,val:fmtK(sum(rows.map(r=>r.val||0))),stock:fmt(sum(rows.map(r=>r.stock))),invD:fmt(sum(rows.map(r=>r.invD))),invR:fmt(sum(rows.map(r=>r.invR)))};W.slice(4).forEach((w,i)=>tot['w'+i]=fmt(sum(rows.map(r=>r.so[4+i]))));
  table('rrTable',cols,rows,{key:'rr-'+g,sort:'rr',onRow:r=>g==='series'?(S.f.series=r.series,S.rr.g='model',render()):openDrawer(r.p.ean),foot:tot});
}
const shCell=(v,dist)=>v==null?'<span class="muted">–</span>':`<span class="shbar" style="width:${Math.max(2,Math.round(v*0.5))}px"></span>${fmt(v,1)}%${dist?'<small class="muted" style="display:block">of sell-through</small>':''}`;
const ppCell=v=>v==null||Math.abs(v)<0.05?'<span class="muted">0</span>':`<span class="${v>0?'up':'down'}">${v>0?'+':'−'}${fmt(Math.abs(v),1)} pp</span>`;
// who sells what: each sell-out partner's share of every product's units
function renderShare(){
  const w0=S.f.to;const win=S.ms.w===1?selW():[0,1,2,3].map(i=>backW(w0,i));{const b=document.querySelector('#msWin [data-w="1"]');if(b)b.textContent=spanN()>1?'Chosen weeks':'Chosen week'}const ws=new Set(win);const g=S.ms.g;
  document.querySelectorAll('#msWin button').forEach(b=>b.classList.toggle('on',+b.dataset.w===S.ms.w));document.querySelectorAll('#msGroup button').forEach(b=>b.classList.toggle('on',b.dataset.g===g));
  const rows=new Map();const used=new Set();const tot={u:0,by:{}};
  each(f=>{if(!ws.has(f.w)||PBY[f.p].kind==='dist'||!f.so)return;const p=S.products.get(f.ean);if(!p)return;const key=g==='series'?p.series:gKey(f.ean);let r=rows.get(key);if(!r)rows.set(key,r={key,p,name:g==='series'?p.series:gName(p),u:0,by:{}});r.u+=f.so;r.by[f.p]=(r.by[f.p]||0)+f.so;used.add(f.p);tot.u+=f.so;tot.by[f.p]=(tot.by[f.p]||0)+f.so});
  const parts=SOP.filter(id=>used.has(id));
  $('#msSub').textContent=`Share of sell-out units, ${S.ms.w===1?wkL(w0):wkL(win[3])+'–'+wkL(w0)}. Retail, operators and the e-shop; distributors are left out because their units go on to these partners.`;
  const cell=(n,u)=>{if(!n)return '<span class="muted">–</span>';const v=n/u*100;return `<span class="shc" style="background:rgba(52,232,158,${(0.06+v/100*0.5).toFixed(2)})" title="${fmt(n)} of ${fmt(u)} units">${fmt(v,v<10?1:0)}%</span>`};
  const cols=[{k:'name',l:g==='series'?'Series':'Model',cls:'nm',h:r=>`<b>${esc(r.name)}</b>${g!=='series'?`<small>${esc(r.p.type)} · ${esc(r.p.ean)}</small>`:''}`},{k:'u',l:'Units',num:1,h:r=>`<b>${fmt(r.u)}</b>`},
    ...parts.map(id=>({k:'p:'+id,l:id==='Mobil Pohotovost'?'Mobil Poh.':id,num:1,v:r=>(r.by[id]||0)/r.u,h:r=>cell(r.by[id],r.u)}))];
  const foot={name:'<b>All products</b>',u:`<b>${fmt(tot.u)}</b>`};for(const id of parts)foot['p:'+id]=cell(tot.by[id],tot.u);
  table('msTable',cols,[...rows.values()],{key:'ms-'+g+parts.join(),sort:'u',onRow:r=>g==='series'?(S.f.series=r.name,S.ms.g='model',render()):openDrawer(r.p.ean),foot});
}
function renderPartners(){
  const w0=S.f.to,ci=cmpInfo();const N=rrN();const W8=[];let k=w0;for(let i=0;i<2*N;i++){W8.unshift(k);k=prevW(k)}
  const ag={};for(const id of PIDS)ag[id]={id,w:{},inv:0,last:null,skus:new Set()};const invRep=new Set();for(const f of S.facts.values())if(f.inv)invRep.add(f.p);
  each(f=>{const a=ag[f.p];const v=PBY[f.p].kind==='dist'?(f.st||0):(f.so||0);a.w[f.w]=(a.w[f.w]||0)+v;if(f.w===w0){a.inv+=f.inv||0;if(v>0)a.skus.add(f.ean)}if(v||f.inv)a.last=Math.max(a.last||0,f.w)});
  const rows=PIDS.filter(id=>E.pset.has(id)).map(id=>{const a=ag[id];const rr=sum(W8.slice(N).map(w=>a.w[w]||0))/N;return {...a,kind:KINDL[PBY[id].kind],so0:sum(selW().map(w=>a.w[w]||0)),so1:sum(ci.weeks.map(w=>a.w[w]||0))/ci.div,rr,dos:invRep.has(id)?dos(a.inv,rr):'nr',nsku:a.skus.size}});
  const L4=new Set(W8.slice(N)),CW=new Set(ci.weeks),SW=new Set(selW());const tot={so0:0,so4:0,soC:0,st0:0,st4:0,stC:0};
  for(const f of S.facts.values()){if(!E.eset.has(f.ean))continue;const d=PBY[f.p].kind==='dist';const u=d?(f.st||0):(f.so||0);const k=d?'st':'so';if(SW.has(f.w))tot[k+'0']+=u;if(L4.has(f.w))tot[k+'4']+=u;if(CW.has(f.w))tot[k+'C']+=u/ci.div}
  for(const r of rows){const d=PBY[r.id].kind==='dist';const k=d?'st':'so';const u4=sum(W8.slice(N).map(w=>r.w[w]||0));r.sh0=tot[k+'0']?r.so0/tot[k+'0']*100:null;r.sh4=tot[k+'4']?u4/tot[k+'4']*100:null;const shC=tot[k+'C']?r.so1/tot[k+'C']*100:null;r.shd=r.sh0!=null&&shC!=null?r.sh0-shC:null;r.dist=d}
  $('#ptHead').textContent=`Partners in ${wkL(w0)}`;
  table('ptTable',[{k:'id',l:'Partner',h:r=>`<span class="sw2" style="background:${pColor(r.id)}"></span><b>${esc(r.id)}</b>`},{k:'kind',l:'Type'},{k:'so0',l:perL(w0),num:1,h:r=>fmt(r.so0)},{k:'d',l:'vs '+ci.short,num:1,v:r=>pct(r.so0,r.so1),h:r=>{const c=pct(r.so0,r.so1);return c==null?'–':`<span class="${c>=0?'up':'down'}">${c>=0?'+':'−'}${fmt(Math.abs(c))}%</span>`}},{k:'sh0',l:'Share '+perL(w0),num:1,h:r=>shCell(r.sh0,r.dist)},{k:'shd',l:'Share vs '+ci.short,num:1,h:r=>ppCell(r.shd)},{k:'sh4',l:'Share 4 wk',num:1,h:r=>shCell(r.sh4,r.dist)},{k:'rr',l:'Runrate',num:1,h:r=>fmt(r.rr,1)},{k:'inv',l:'Stock',num:1,h:r=>r.dos==='nr'?'<span class="muted">–</span>':fmt(r.inv)},{k:'dos',l:'Days',num:1,v:r=>r.dos==='nr'?null:r.dos,h:r=>dosTag(r.dos)},{k:'nsku',l:'SKUs sold',num:1},{k:'last',l:'Last report',num:1,h:r=>r.last?wkL(r.last):'–'}],rows,{key:'pt',sort:'so0',onRow:r=>togglePartner(r.id,true)});
  const W=weeksBetween(S.f.from,S.f.to);
  const ds=['IRD','Setos'].filter(id=>E.pset.has(id)).map(id=>({name:id,type:'bar',stack:'st',barMaxWidth:40,itemStyle:{color:pColor(id),borderColor:P.surface,borderWidth:1.5},data:W.map(w=>ag[id].w[w]||0)}));
  if(!ds.length||!sum(ds.flatMap(s=>s.data)))empty('chDist','No distributor data in this selection.');else chart('chDist',{legend:{top:0,left:0,textStyle:{color:P.fg2},icon:'roundRect',itemWidth:10,itemHeight:10},grid:{left:4,right:8,top:36,bottom:4,containLabel:true},xAxis:{type:'category',data:W.map(wkL),...axisC()},yAxis:{type:'value',...axisC()},tooltip:{trigger:'axis',axisPointer:{type:'shadow',shadowStyle:{color:'rgba(255,255,255,.04)'}}},series:ds});
  renderShare();
  table('ptWeeks',[{k:'id',l:'Partner',h:r=>`<span class="sw2" style="background:${pColor(r.id)}"></span>${esc(r.id)}`},...W8.slice(2).map(w=>({k:'w'+w,l:wkL(w),num:1,v:r=>r.w[w]||0,h:r=>r.w[w]==null?'<span class="muted">–</span>':fmt(r.w[w])}))],rows.filter(r=>r.kind!=='Distributor'),{key:'ptw',sort:'w'+w0,onRow:r=>togglePartner(r.id,true)});
  const il=S.ird.filter(l=>E.eset.has(l.ean)&&l.w>=S.f.from&&l.w<=S.f.to);const byC=new Map();for(const l of il){const c=byC.get(l.to)||{to:l.to,qty:0,total:0,lines:0};c.qty+=l.qty;c.total+=l.total;c.lines++;byC.set(l.to,c)}
  $('#irdSub').textContent=il.length?`${fmt(il.length)} invoice lines in ${[...new Set(il.map(l=>wkL(l.w)))].join(', ')}. Values in CZK excl. VAT as invoiced.`:'From the SELL-OUT sheet of the IRD report. Nothing in the selected weeks yet.';
  table('irdTable',[{k:'to',l:'Customer'},{k:'qty',l:'Units',num:1,h:r=>fmt(r.qty)},{k:'total',l:'Value (CZK)',num:1,h:r=>fmt(r.total)},{k:'lines',l:'Lines',num:1}],[...byC.values()],{key:'ird',sort:'qty'});
}
function renderEshop(){
  const w0=S.f.to;const esf=[...S.facts.values()].filter(f=>f.p==='OPPO E-shop'&&E.eset.has(f.ean));
  const byW=new Map();for(const f of esf){const o=byW.get(f.w)||{so:0,rev:0,ord:0};o.so+=f.so||0;o.rev+=f.rev||0;o.ord+=f.ord||0;byW.set(f.w,o)}
  const ow=new Map();for(const o of S.orders)if(o.valid&&o.w!=null){const x=ow.get(o.w)||{n:0,disc:0,gross:0};x.n++;x.disc+=o.disc;x.gross+=o.grand+o.disc;ow.set(o.w,x)}
  const wks=[...byW.keys()].sort((a,b)=>a-b);const wE=byW.has(w0)?w0:(wks.filter(w=>w<=w0).pop()??wks.pop());
  if(wE==null){$('#esHead').textContent='E-shop';$('#esSub').textContent='Upload the weekly order export from Mars to see the e-shop.';$('#esKpis').innerHTML='';['chEsRev','chEsTop','chEsPay','chEsReg'].forEach(id=>empty(id,'No e-shop data yet.'));$('#esOrders').innerHTML='';return}
  const cur=byW.get(wE),pr=byW.get(prevW(wE))||{};const orders=ow.get(wE)?.n??cur.ord;const aov=orders?cur.rev/orders:null;const disc=ow.get(wE);
  $('#esHead').innerHTML=`${fmtK(cur.rev)}\u00a0Kč from ${fmt(orders)} orders in ${esc(wkL(wE))}`;$('#esSub').textContent=`${wkRange(wE)}${wE!==w0?` · the latest e-shop week up to ${wkL(w0)}`:''}. Test, internal, cancelled and unpaid orders are left out.`;
  const all=S.orders.filter(o=>o.w===wE);const exN=all.filter(o=>!o.valid).length;
  $('#esKpis').innerHTML=kpi('Revenue',fmtK(cur.rev)+'\u00a0Kč',delta(pct(cur.rev,pr.rev),'incl. VAT, after discounts'))+kpi('Orders',fmt(orders),delta(pct(orders,(ow.get(prevW(wE))?.n)??pr.ord),'paid, not cancelled'))+kpi('Units',fmt(cur.so),delta(pct(cur.so,pr.so)))+kpi('Average order',aov?fmt(aov)+'\u00a0Kč':'–','')+(disc?kpi('Discount rate',fmt(disc.disc/Math.max(1,disc.gross)*100,1)+'%',`${fmtK(disc.disc)} Kč off list prices`):'')+(all.length?kpi('Left out',fmt(exN),`of ${fmt(all.length)} orders that week`):'');
  const W=weeksBetween(S.f.from,S.f.to);
  chart('chEsRev',{grid:{left:4,right:8,top:16,bottom:4,containLabel:true},xAxis:{type:'category',data:W.map(wkL),...axisC()},yAxis:{type:'value',...axisC(),axisLabel:{color:P.ink2,fontSize:11,formatter:v=>fmtK(v)}},tooltip:{trigger:'axis',axisPointer:{type:'shadow',shadowStyle:{color:'rgba(255,255,255,.04)'}},formatter:ps=>{const w=W[ps[0].dataIndex];const o=byW.get(w)||{};return `<b>${esc(wkL(w))}</b><br>Revenue <b>${fmt(o.rev||0)} Kč</b><br>Units ${fmt(o.so||0)} · orders ${fmt((ow.get(w)?.n)??o.ord??0)}`}},
   series:[{type:'bar',barMaxWidth:34,data:W.map(w=>byW.get(w)?.rev||0),itemStyle:{color:pColor('OPPO E-shop'),borderRadius:[5,5,0,0]}}]});
  const Wset=new Set(W);const tp=new Map();for(const f of esf)if(Wset.has(f.w))tp.set(f.ean,(tp.get(f.ean)||0)+(f.so||0));
  hbar('chEsTop',[...tp].sort((a,b)=>b[1]-a[1]).slice(0,10).map(([e,v])=>({label:S.products.get(e)?.display||e,value:v,ean:e,color:pColor('OPPO E-shop')})),{onClick:x=>openDrawer(x.ean)});
  const vo=S.orders.filter(o=>o.valid&&Wset.has(o.w));const cnt=k=>{const m=new Map();for(const o of vo)m.set(o[k],(m.get(o[k])||0)+1);return [...m].sort((a,b)=>b[1]-a[1]).slice(0,10).map(([label,value])=>({label,value,color:pColor('OPPO E-shop')}))};
  hbar('chEsPay',cnt('pay'),{valFmt:v=>fmt(v)+(v===1?' order':' orders')});hbar('chEsReg',cnt('prov'),{valFmt:v=>fmt(v)+(v===1?' order':' orders')});
  const ql=norm(S.f.q);const os=S.orders.filter(o=>Wset.has(o.w)).filter(o=>!ql||norm(o.no).includes(ql)||o.items.some(i=>E.eset.has(i.ean)||norm(i.name).includes(ql)));
  $('#esCount').textContent=`${fmt(os.length)} orders in ${wkL(S.f.from)}–${wkL(S.f.to)}`;
  table('esOrders',[{k:'date',l:'Date',h:r=>esc(r.date)+' <span class="muted">'+esc(r.t)+'</span>'},{k:'no',l:'Order'},{k:'items',l:'Items',v:r=>r.items.map(i=>i.name).join(' '),h:r=>r.items.map(i=>`${esc(i.qty)}× ${esc(i.name)}`).join('<br>')},{k:'paid',l:'Paid (CZK)',num:1,h:r=>fmt(r.paid)},{k:'disc',l:'Discount',num:1,h:r=>fmt(r.disc)},{k:'pay',l:'Payment'},{k:'prov',l:'Province'},{k:'why',l:'Status',v:r=>r.valid?'':r.why,h:r=>r.valid?`<span class="tag t-good">${esc(r.status||'Paid')}</span>`:`<span class="tag t-n">${esc(r.why)}</span>`}],os,{key:'eso',sort:'date',dir:-1});
}
function renderPromo(){
  const w0=S.f.to;if(!S.promos.length){$('#prSub').textContent='Upload the promotion plan (OPPO_…_Promotion.xlsx) to see each promo against the four weeks before it.';$('#prTable').innerHTML='<div class="empty">No promotion plan loaded yet.</div>';return}
  $('#prSub').textContent=`Sell-out during each promo's weeks (up to ${wkL(w0)}) against the average of the four weeks before it started. SOA cost = promo-week units × SOA per unit. Whole weeks, so a promo that starts mid-week is approximate; the e-shop is not counted.`;
  const rows=S.promos.map(pr=>{const parts=pr.ch.startsWith('Alza')?['Alza']:SOP.filter(p=>p!=='OPPO E-shop'&&(pr.ch==='All'||p!=='Alza'));const eset=new Set(pr.eans);
    const wk=new Set();for(const [a,b] of pr.ranges){let k=isoWeek(new Date(a));const e=isoWeek(new Date(b));let g=0;while(k<=e&&g++<60){if(k<=w0)wk.add(k);k=nextW(k)}}
    const start=pr.ranges.length?isoWeek(new Date(pr.ranges[0][0])):null;const base=start?[1,2,3,4].map(i=>backW(start,i)):[];
    let u=0,b=0;for(const f of S.facts.values()){if(!eset.has(f.ean)||!parts.includes(f.p)||!E.pset.has(f.p))continue;if(wk.has(f.w))u+=f.so||0;if(base.includes(f.w))b+=f.so||0}
    const avg=wk.size?u/wk.size:null,bavg=b/4;return {...pr,weeks:wk.size,u,avg,bavg,up:avg!=null&&bavg?pct(avg,bavg):null,cost:pr.soa!=null?u*pr.soa:null,n:pr.eans.length}});
  const vis=rows.filter(r=>!S.f.series||r.eans.some(e=>S.products.get(e)?.series===S.f.series));
  table('prTable',[{k:'ch',l:'Channel'},{k:'prod',l:'Product',cls:'nm',h:r=>`<b>${esc(r.prod)}</b><small>${r.n} SKU${r.n===1?'':'s'} matched</small>`},{k:'local',l:'Local RRP',num:1,h:r=>fmt(r.local)},{k:'promo',l:'Promo RRP',num:1,h:r=>fmt(r.promo)},{k:'soa',l:'SOA / unit',num:1,h:r=>fmt(r.soa)},{k:'period',l:'Period'},{k:'weeks',l:'Weeks',num:1},{k:'u',l:'Units in promo',num:1,h:r=>fmt(r.u)},{k:'avg',l:'Per week',num:1,h:r=>fmt(r.avg,1)},{k:'bavg',l:'Before / wk',num:1,h:r=>fmt(r.bavg,1)},{k:'up',l:'Uplift',num:1,h:r=>r.up==null?'–':`<span class="${r.up>=0?'up':'down'}">${r.up>=0?'+':'−'}${fmt(Math.abs(r.up))}%</span>`},{k:'cost',l:'SOA cost (CZK)',num:1,h:r=>fmt(r.cost)}],vis,{key:'pr',sort:'u',onRow:r=>r.eans[0]&&openDrawer(r.eans[0])});
}

/* ================= data & uploads ================= */
function renderData(){
  renderPrices();
  const keyReq=!!S.meta?.uploadKeyRequired;$('#uKeyL').hidden=!keyReq;
  if(!$('#uName').value)$('#uName').value=load('name','');if(keyReq&&!$('#uKey').value)$('#uKey').value=load('ukey','');
  const tp=S.meta?.template;$('#tplNote').innerHTML=tp?`Download Excel gives <b>${esc(tp.name)}</b> (uploaded ${esc(new Date(tp.at).toLocaleDateString('en-GB',{day:'numeric',month:'short'}))} by ${esc(tp.by)}) with the newer weeks added to its Source sheets; PSI Data and the DOS sheets recalculate in Excel. Upload a newer workbook any time to change it.`:'Download Excel builds a workbook in the classic layout. Upload your Runrates workbook once and the download becomes that workbook, kept up to date.';
  $('#uplSub').textContent=S.storeError?S.storeError:!S.base?'Nothing is published yet. Start with the Runrates workbook (it brings the history and the product mapping) plus this week\'s reports.':'Your name goes into the update history. Files with a week that is already published replace that week.';
  const wsel=r=>{const opts=[...new Set([...S.weeks,r.wk,S.batchWeek,lastDoneWeek(),nextW(S.weeks[S.weeks.length-1]||S.batchWeek)].filter(Boolean))].sort((a,b)=>a-b);return `<select class="sel" data-w="${r.id}" aria-label="Week">${opts.map(w=>`<option value="${w}"${w===r.wk?' selected':''}>${wkL(w)}</option>`).join('')}</select>`};
  const D=S.draft;let html='';
  if(D?.master){const M=D.master;html+=`<div class="fcard"><div><div class="nm">${esc(M.name)}</div><div class="meta"><span class="tag t-good">Runrates workbook</span><span>${fmt(M.facts.size)} history records, ${fmt(M.prod.size)} products</span><span>replaces every partner-week it contains</span></div></div><div class="ctl"><button class="btn sm" data-rm="master">Remove</button></div></div>`}
  for(const r of S.files){const res=r.res||{};const k=r.det?.kind||'unknown';const err=r.error||res.error;
    html+=`<div class="fcard${err||k==='unknown'?' err':''}"><div><div class="nm">${esc(r.name)}</div><div class="meta">`+
     (err?`<span class="tag t-crit">Error</span><span>${esc(err)}</span>`:k==='unknown'?`<span class="tag t-crit">Not recognised</span><span>Map its columns once and the file is recognised from then on.</span>`:
     `<span class="tag t-good">${esc(r.det.label)}</span>`+(r.seq?`<span class="tag t-ser" title="${esc(r.seq.why)}">${esc(wkL(r.seq.was))} → ${esc(wkL(r.wk))}</span><span>${esc(r.seq.why)}, so it goes to ${esc(wkL(r.wk))}. Pick another week if that's wrong.</span>`:'')+(r.warn&&!r.seq?`<span class="tag t-crit">${esc(r.warn)}</span>`:'')+(k==='eshop'?`<span>weeks ${esc((res.weeks||[]).map(wkL).join(', ')||'–')}</span><span>${fmt(S.orders.filter(o=>o.valid&&(res.weeks||[]).includes(o.w)).length)} valid orders</span>`:k==='promo'?`<span>${fmt(S.promos.length)} promo lines</span>`:`<span>${fmt(res.rows)} rows</span>`)+(res.scope?`<span>${esc(res.scope==='Inventory'?'stock file':'sell-out file')}</span>`:'')+(res.unm?`<span class="tag t-ser">${res.unm} to pair</span>`:'')+(res.excl?`<span>${res.excl} left out</span>`:'')+(r.assumed?(S.batchFrom==='files'?'<span class="tag t-n">week taken from the other files</span>':'<span class="tag t-ser">no date in the file: set to last week</span>'):''))+
     `</div></div><div class="ctl">`+(k==='mp'?`<select class="sel" data-mt="${r.id}" aria-label="File type"><option${KINDS.mp.type(r)==='Inventory'?' selected':''}>Inventory</option><option${KINDS.mp.type(r)==='Sell-Out'?' selected':''}>Sell-Out</option></select>`:'')+(['eshop','promo','unknown'].includes(k)||err?'':wsel(r))+(k==='unknown'||k==='generic'?`<button class="btn sm" data-map="${r.id}">Map columns</button>`:'')+`<button class="btn sm" data-rm="${r.id}">Remove</button></div></div>`}
  for(const e of D?.edits||[])html+=`<div class="fcard"><div><div class="nm">${esc(editLabel(e))}</div><div class="meta"><span class="tag t-ser">Fix</span><span>${e.kind==='move'?`every record of ${esc(wkL(e.from))} goes to ${esc(wkL(e.to))}; what was in ${esc(wkL(e.to))} is replaced`:e.kind==='drop'?'every record of that week is removed':'all of the partner\'s weeks as they were then; other partners stay as they are'}</span></div></div><div class="ctl"><button class="btn sm" data-rme="${e.id}">Remove</button></div></div>`;
  for(const m of D?.manual||[])html+=`<div class="fcard"><div><div class="nm">Typed in: ${esc(m.p)} · ${esc(wkL(m.w))}</div><div class="meta"><span>${esc(m.name)}</span><span>sell-out ${fmt(m.so)}</span><span>stock ${fmt(m.inv)}</span></div></div><div class="ctl"><button class="btn sm" data-rmm="${m.id}">Remove</button></div></div>`;
  $('#fileList').innerHTML=html;
  const ch=hasDraft()?S.changes:[];
  $('#changes').innerHTML=ch.length?`<div class="changes"><b>What this update changes</b><ul>${ch.map(c=>`<li><span class="sw2" style="background:${pColor(c.p)}"></span>${esc(c.p)} ${esc(wkL(c.w))}: ${c.before.n?`${fmt(c.before.u)} → <b>${fmt(c.after.u)}</b> units`:`new week, <b>${fmt(c.after.u)}</b> units`}${PBY[c.p].kind==='dist'?' sell-through':''}${c.before.i!==c.after.i?` · stock ${c.before.n?fmt(c.before.i)+' → ':''}<b>${fmt(c.after.i)}</b>`:''} · ${fmt(c.after.n)} products</li>`).join('')}</ul></div>`:(hasDraft()&&(Object.keys(S.draft.aliases).length||S.draft.settings)?'<p class="note">Pairings or rule changes are ready to publish.</p>':'');
  $('#uplActions').hidden=!hasDraft();
  // coverage
  const last=S.weeks[S.weeks.length-1];if(last){const W=[];let k=last;for(let i=0;i<10;i++){W.unshift(k);k=prevW(k)}
    const has={};for(const f of S.facts.values()){const key=f.p+'|'+f.w;const h=has[key]||(has[key]={s:false,i:false});if(f.so!=null||f.st!=null)h.s=true;if(f.inv!=null)h.i=true}
    $('#covTable').innerHTML=`<table class="tbl cov"><thead><tr><th>Partner</th>${W.map(w=>`<th class="c">${esc(wkL(w))}</th>`).join('')}<th></th></tr></thead><tbody>${PIDS.map(id=>`<tr${S.fix===id?' class="fixon"':''}><td><span class="sw2" style="background:${pColor(id)}"></span>${esc(id)}</td>${W.map(w=>{const h=has[id+'|'+w];return `<td class="h">${!h?'<span class="m">–</span>':h.s&&h.i?'<div class="y" title="sales and stock">✓</div>':`<div class="p" title="${h.s?'sales only':'stock only'}">${h.s?'S':'I'}</div>`}</td>`}).join('')}<td class="r"><button class="btn sm ghost" data-fix="${esc(id)}" title="Move or delete a week, or go back to an earlier state">${S.fix===id?'Close':'Fix'}</button></td></tr>`).join('')}</tbody></table>${S.fix?fixPanel(S.fix):''}<p class="note">✓ sales and stock · S sales only · I stock only · – nothing. iSpace and the e-shop don't report stock.</p>`}else $('#covTable').innerHTML='<div class="empty">No weeks yet.</div>';
  const opts=[...S.products.values()].filter(p=>!p.unmatched).sort((a,b)=>a.display.localeCompare(b.display));
  $('#unmBox').hidden=!S.unm.length;
  $('#unmTable').innerHTML=`<table class="tbl"><thead><tr><th>Name in the report</th><th>Partner</th><th>Pair with</th></tr></thead><tbody>${S.unm.map((u,i)=>`<tr><td>${esc(u.name)}</td><td>${esc(u.partner)}</td><td><select class="sel" data-u="${i}" style="max-width:380px;min-height:36px"><option value="">Choose…</option>${suggestions(u.name).map(p=>`<option value="${esc(p.ean)}">${esc(p.display)}</option>`).join('')}<option disabled>──────────</option>${opts.map(p=>`<option value="${esc(p.ean)}">${esc(p.display)}</option>`).join('')}</select></td></tr>`).join('')}</tbody></table>`;
  $('#newBox').hidden=!S.newModels.length;
  $('#newTable').innerHTML=`<table class="tbl"><thead><tr><th>EAN</th><th>Name</th><th>Category</th></tr></thead><tbody>${S.newModels.map(n=>`<tr><td>${esc(n.ean)}</td><td>${esc(n.name)}</td><td>${esc(n.type)}</td></tr>`).join('')}</tbody></table>`;
  const hist=S.meta?.history||[];
  $('#histTable').innerHTML=hist.length?`<table class="tbl"><thead><tr><th>Published</th><th>By</th><th>What</th><th class="r">Size</th><th></th></tr></thead><tbody>${hist.map((h,i)=>`<tr><td style="white-space:nowrap">${esc(new Date(h.at).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}))}</td><td>${esc(h.by)}</td><td>${esc(h.summary||'')}</td><td class="r">${fmt(h.size/1024)} kB</td><td class="r">${i===0?'<span class="pill g">current</span>':`<button class="btn sm" data-restore="${esc(h.version)}">Restore</button>`}</td></tr>`).join('')}</tbody></table>`:'<div class="empty">Nothing published yet.</div>';
  $('#exSum').textContent=`Rows left out during cleaning (${S.excl.length})`;
  $('#exTable').innerHTML=S.excl.length?`<table class="tbl"><thead><tr><th>Partner</th><th>Item</th><th class="r">Qty</th><th>Why</th></tr></thead><tbody>${S.excl.map(x=>`<tr><td>${esc(x.partner)}</td><td>${esc(x.name)}</td><td class="r">${fmt(x.qty)}</td><td>${esc(x.reason)}</td></tr>`).join('')}</tbody></table>`:'<div class="empty">Nothing was left out.</div>';
  $('#prodList').innerHTML=opts.map(p=>`<option value="${esc(p.display)} · ${esc(p.ean)}">`).join('');
  renderManual();
  for(const [id,k] of [['sIsp','isp'],['sMp','mp'],['sHura','hura'],['sDom','dom'],['sLow','low'],['sHigh','high']])$('#'+id).value=S.set[k];
  $('#footL').textContent=S.base?.savedAt?`Dataset saved ${new Date(S.base.savedAt).toLocaleString('en-GB')} · ${fmt(S.facts.size)} records · ${fmt(S.products.size)} products`:'';
}

// the fix panel under Report coverage for one partner
function fixPanel(p){
  const ws=[...new Set([...S.facts.values()].filter(f=>f.p===p&&(f.so!=null||f.st!=null||f.inv!=null)).map(f=>f.w))].sort((a,b)=>b-a);
  const last=S.weeks[S.weeks.length-1];const tgt=[...new Set([...S.weeks.slice(-16),lastDoneWeek(),last&&nextW(last)].filter(Boolean))].sort((a,b)=>b-a);
  const from=S.fixFrom&&ws.includes(S.fixFrom)?S.fixFrom:ws[0];const to=S.fixTo||(from?prevW(from):null);
  const hist=(S.meta?.history||[]).slice(1);const eshop=p==='OPPO E-shop';
  const opt=(list,sel)=>list.map(w=>`<option value="${w}"${w===sel?' selected':''}>${esc(wkL(w))}${ws.includes(w)?'':' (empty)'}</option>`).join('');
  return `<div class="fixbox" id="fixBox"><h4><span class="sw2" style="background:${pColor(p)}"></span>${esc(p)}</h4>
   ${ws.length&&!eshop?`<div class="fixrow"><b>Move</b> everything in <select class="sel" id="fxFrom">${opt(ws,from)}</select> to <select class="sel" id="fxTo">${opt(tgt,to)}</select><button class="btn sm" id="fxMove">Move</button><span class="muted">What's in the target week now is replaced.</span></div>
   <div class="fixrow"><b>Delete</b> <select class="sel" id="fxDrop">${opt(ws,from)}</select><button class="btn sm" id="fxDel">Delete week</button></div>`:eshop?'<p class="muted">The e-shop\'s weeks come from the order dates, so they aren\'t moved; going back works.</p>':''}
   <div class="fixrow"><b>Undo</b> <button class="btn sm" id="fxUndo"${hist.length?'':' disabled'}>Back to before the last update of ${esc(p)}</button>${hist.length?`<span class="muted">or to</span><select class="sel" id="fxVer">${hist.map(h=>`<option value="${esc(h.version)}">${esc(new Date(h.at).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}))} · ${esc(h.by)} · ${esc((h.summary||'').slice(0,60))}</option>`).join('')}</select><button class="btn sm" id="fxRestore">Use this version</button>`:'<span class="muted">No earlier versions are kept yet.</span>'}</div>
   <p class="note" style="margin:8px 0 0">Only ${esc(p)} changes; other partners stay as they are. The fix goes into the update above: check "What this update changes" and publish.</p></div>`}
const VCACHE=new Map();
async function versionData(v){if(VCACHE.has(v))return VCACHE.get(v);const r=await fetch('/api/runrates?what=version&v='+encodeURIComponent(v),{credentials:'same-origin'});if(r.status!==200)throw new Error('That version is no longer stored.');const d=JSON.parse(await gunzip(await r.arrayBuffer()));VCACHE.set(v,d);return d}
const partOf=(d,p)=>({facts:(d.facts||[]).filter(a=>a[0]===p).sort((a,b)=>a[1]-b[1]||String(a[2]).localeCompare(String(b[2]))),ird:p==='IRD'?d.ird||[]:null,orders:p==='OPPO E-shop'?d.orders||[]:null});
const partSig=x=>JSON.stringify([x.facts,x.ird&&x.ird.length,x.orders&&x.orders.length]);
async function restorePartner(p,v){const h=(S.meta?.history||[]).find(x=>x.version===v);const d=await versionData(v);const x=partOf(d,p);
  const D=draft();D.edits=(D.edits||[]).filter(e=>!(e.kind==='restore'&&e.p===p));D.edits.push({id:'e'+Date.now(),kind:'restore',p,v,at:h?.at||d.savedAt,by:h?.by||'',...x});process();render();toast(`${p} goes back to the version of ${new Date(h?.at||d.savedAt).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}. Check the changes and publish.`,6000)}
// the newest earlier version in which the partner's data differs from what's published now
async function undoPartner(p){const hist=(S.meta?.history||[]).slice(1);if(!hist.length||!S.base)return toast('No earlier versions are kept yet.');
  const now=partSig(partOf(S.base,p));
  for(const h of hist.slice(0,12)){let d;try{d=await versionData(h.version)}catch(e){continue}if(partSig(partOf(d,p))!==now)return restorePartner(p,h.version)}
  toast(`${p} looks the same in the last ${Math.min(12,hist.length)} versions. Pick one in the list.`,6000)}
$('#covTable').onclick=async e=>{const b=e.target.closest('button');if(!b)return;
  if(b.dataset.fix){S.fix=S.fix===b.dataset.fix?null:b.dataset.fix;S.fixFrom=S.fixTo=null;renderData();return}
  const p=S.fix;if(!p)return;const D=draft();D.edits=D.edits||[];
  try{
    if(b.id==='fxMove'){const from=+$('#fxFrom').value,to=+$('#fxTo').value;if(from===to)return toast('Pick a different week to move to.');D.edits.push({id:'e'+Date.now(),kind:'move',p,from,to});process();render();toast(`${p}: ${wkL(from)} goes to ${wkL(to)}. Check the changes and publish.`,6000)}
    else if(b.id==='fxDel'){const w=+$('#fxDrop').value;D.edits.push({id:'e'+Date.now(),kind:'drop',p,w});process();render();toast(`${p}: ${wkL(w)} will be deleted. Check the changes and publish.`,6000)}
    else if(b.id==='fxUndo'){b.disabled=true;b.textContent='Looking through earlier versions…';await undoPartner(p)}
    else if(b.id==='fxRestore'){b.disabled=true;await restorePartner(p,$('#fxVer').value)}
  }catch(err){toast(String(err.message||err),6000);renderData()}};
$('#covTable').onchange=e=>{if(e.target.id==='fxFrom'){S.fixFrom=+e.target.value;S.fixTo=null;renderData()}else if(e.target.id==='fxTo')S.fixTo=+e.target.value};

function renderPrices(){
  const P0=S.prices||{};const at=P0.fetchedAt?new Date(P0.fetchedAt):null;const W8=S.f.to!=null?new Set([0,1,2,3,4,5,6,7].map(i=>backW(S.f.to,i))):new Set();
  const selling=new Set();for(const f of S.facts.values())if(W8.has(f.w)&&(f.so||f.st)&&!f.ean.startsWith('x:'))selling.add(f.ean);
  const miss=[...selling].filter(e=>!S.rrp.has(e)).map(e=>S.products.get(e)?.display||e);
  $('#rrpSub').innerHTML=(at?`Read from <a href="${esc(P0.source)}" target="_blank" rel="noopener">oppo.com/cz/store</a> on ${esc(at.toLocaleString('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}))}${P0.by?' ('+esc(P0.by)+')':''}. It refreshes by itself every morning.`:'Not read yet. Press Refresh now; after that it refreshes by itself every morning.')+
    (P0.seed?' These are the prices read on 8 Dec 2026; the page reads oppo.com again by itself.':'')+(P0.lastError?` <span class="tag t-ser">Last read failed</span> ${esc(new Date(P0.lastTryAt).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}))}: ${esc(P0.lastError)}. The prices above stay in use.`:'')+
    ` RRP is the crossed-out price, or the shown price when there's no discount. The store shows one price per model (the base version); bigger storage versions take the Standard RRP from the promotion plan.`+
    (selling.size?` <b>${fmt(selling.size-miss.length)} of ${fmt(selling.size)}</b> products sold in the last 8 weeks have an RRP${miss.length?`; missing: ${esc(miss.slice(0,8).join(', '))}${miss.length>8?' and '+(miss.length-8)+' more':''}`:''}.`:'');
  const rows=S.priceRows||[];
  if(!rows.length){$('#rrpTable').innerHTML='';$('#rrpChanges').innerHTML='';return}
  table('rrpTable',[{k:'name',l:'On oppo.com',cls:'nm',h:r=>`<b><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.name.replace(/^OPPO\s+/,''))}</a></b><small>${esc(r.kind)} · ${esc(r.code)}</small>`},
    {k:'price',l:'Price now',num:1,h:r=>fmt(r.price)},{k:'rrp',l:'RRP',num:1,h:r=>`<b>${fmt(r.rrp)}</b>`},{k:'off',l:'Off',num:1,v:r=>r.rrp?(r.rrp-r.price)/r.rrp:0,h:r=>r.price<r.rrp?`−${fmt((r.rrp-r.price)/r.rrp*100)}%`:'<span class="muted">–</span>'},
    {k:'note',l:'Note',v:r=>(r.promoCode||'')+(r.soldOut?'z':''),h:r=>[r.promoCode?`code ${esc(r.promoCode)}`:'',r.soldOut?'<span class="tag t-ser">sold out</span>':''].filter(Boolean).join(' ')||'<span class="muted">–</span>'},
    {k:'n',l:'Our products',v:r=>r.eans.length,h:r=>{if(!r.eans.length)return '<span class="muted">not in our data</span>';const pr=r.eans.filter(e=>!r.baseOnly.includes(e));const nm=e=>esc(S.products.get(e)?.display||e);const plan=r.baseOnly.filter(e=>S.rrp.has(e)).length;
      return `${pr.map(nm).join('<br>')}${r.close?'<br><span class="muted">(closest name, check it)</span>':''}${r.baseOnly.length?`<br><span class="muted">${r.baseOnly.length} bigger-storage version${r.baseOnly.length>1?'s':''}: ${plan===r.baseOnly.length?'RRP from the promotion plan':plan?plan+' priced from the promotion plan':'no RRP until the promotion plan is uploaded'}</span>`:''}`}}],rows,{key:'rrp',sort:'rrp'});
  const lab={rrp:'RRP',price:'price',new:'new on the store',gone:'gone from the store'};const ch=(P0.changes||[]).slice(0,12);
  $('#rrpChanges').innerHTML=ch.length?`<h4 style="margin:16px 0 6px;font-size:13px">Recent changes</h4><ul class="clist">${ch.map(c=>`<li><span class="muted">${esc(new Date(c.at).toLocaleDateString('en-GB',{day:'numeric',month:'short'}))}</span> ${esc(c.name.replace(/^OPPO\s+/,''))}: ${c.field==='new'||c.field==='gone'?esc(lab[c.field])+(c.from??c.to?` (${fmt(c.from??c.to)} Kč)`:''):`${lab[c.field]} ${fmt(c.from)} → <b>${fmt(c.to)}</b> Kč`}</li>`).join('')}</ul>`:'';
}
/* ================= price checker ================= */
// Prices and stock of our products at the partner e-shops next to the OPPO e-shop. The server reads the shops'
// product pages every morning (and on "Check now"); links to the pages are found from the shops' sitemaps,
// paired here by EAN or by name, or pasted by hand.
S.pw={st:null,err:'',open:null,cat:'all',q:'',tol:load('pwtol',0),only:false,busy:'',prog:'',paired:new Set()};
const PW_FALLBACK=[{id:'alza',name:'Alza',partner:'Alza',domain:'alza.cz'},{id:'mp',name:'Mobil Pohotovost',partner:'Mobil Pohotovost',domain:'mp.cz'},{id:'hura',name:'Hurá Mobil',partner:'Hurá Mobil',domain:'huramobil.cz'},{id:'ispace',name:'iSpace',partner:'iSpace',domain:'ispace.cz'},{id:'o2',name:'O2',partner:'O2',domain:'o2.cz'}];
const pwShops=()=>(S.pw.st?.shopList||PW_FALLBACK).filter(s=>s.id!=='oppo'&&s.id!=='zbozi'&&s.id!=='planeo');
const pwShop=id=>pwShops().find(s=>s.id===id)||{id,name:id,partner:'',domain:''};
const pwCol=s=>PBY[s.partner]?.color||P.ink2;
// model signature without storage, network (5G) and shop codes, so "Reno16 5G 8/512" and "OPPO Reno16 512+8GB CPH2791" match
const pwSig=n=>[...priceSig(String(n||'').replace(/\s+[|–—]\s+[^|–—]*$/,''))].filter(t=>!/^(\d+|[45]g|cph\d+)$/.test(t)).sort().join(' ');
const pwRom=n=>{const s=String(n||'');const p=s.match(/(\d+)\s*(?:GB)?\s*[/+]\s*(\d+)\s*(GB|TB)?/i);if(p){const v=Math.max(+p[1],+p[2]*(/tb/i.test(p[3]||'')?1024:1));if(v>=64)return v}
  const a=[...s.matchAll(/(\d+)\s*(GB|TB)\b/gi)].map(m=>+m[1]*(/tb/i.test(m[2])?1024:1)).filter(v=>v>=64);return a.length?Math.max(...a):null};
// "12GB/256GB" from any way shops write it (12/256 GB, 256+12GB, 12GB + 256GB)
const pwStor=n=>{const p=String(n||'').match(/(\d+)\s*(?:GB)?\s*[/+]\s*(\d+)\s*(GB|TB)/i);if(p){let a=+p[1],b=+p[2],u=p[3].toUpperCase();if(u==='GB'&&a>b)[a,b]=[b,a];return `${a}GB/${b}${u}`}const r=pwRom(n);return r?(r>=1024?r/1024+'TB':r+'GB'):''};
const pwXid=(sig,rom)=>'x-'+(String(sig||'')+(rom?' '+rom:'')).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,70);
const pwClean=n=>String(n||'').replace(/\s+[|–—]\s+[^|–—]*$/,'').replace(/^(smartphone|mobilní telefon|mobilni telefon|telefon)\s+/i,'').replace(/^oppo\s+/i,'').replace(/,\s*/g,' ').replace(/\s{2,}/g,' ').trim();
const AV={in:['in stock','t-good'],out:['out of stock','t-crit'],order:['to order','t-ser'],pre:['pre-order','t-ser']};
const avTag=a=>a&&AV[a]?`<span class="tag ${AV[a][1]}">${AV[a][0]}</span>`:'';
const dShort=t=>t?new Date(t).toLocaleDateString('en-GB',{day:'numeric',month:'short'}):'';
const dLong=t=>t?new Date(t).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
// a few crowns either way (24 989 vs 24 990) counts as the same price
const pwSame=(p,ref)=>Math.abs(p-ref)<=Math.max(1,ref*0.001);
const pctS=x=>(x>0?'+':'−')+fmt(Math.abs(x)*100,Math.abs(x)<0.1?1:0)+'%';
function commonWords(list){const ws=list.map(s=>s.split(' '));let n=ws[0].length;for(const w of ws){let i=0;while(i<n&&i<w.length&&w[i]===ws[0][i])i++;n=i}return ws[0].slice(0,Math.max(n,1)).join(' ')}

function pwRef(r){const st=S.pw.st||{};const fresh=t=>t&&Date.now()-Date.parse(t)<10*864e5;
  for(const e of r.eans){const v=st.eshop?.[e];if(v&&v.price!=null&&fresh(v.at))return {price:v.price,kind:'eshop',avail:v.avail}}
  for(const e of r.eans){const o=S.rrp.get(e);if(o&&o.src==='oppo.com'){const code=(o.url||'').match(/P\d{5,}/)?.[0];const L=code?st.latest?.['oppo|'+code]:null;return {price:L?.price??o.price,rrp:o.rrp,kind:'eshop',avail:L?.avail||(o.soldOut?'out':'in'),url:o.url,code,promo:o.promoCode}}}
  for(const e of r.eans){const o=S.rrp.get(e);if(o?.rrp!=null)return {price:o.rrp,kind:'rrp'}}
  for(const pr of S.promos||[])if(pr.std!=null&&pwSig(pr.prod)===r.sig&&(r.type==='Phone'||r.type==='Tablet'?pwRom(pr.prod)===r.rom:true))return {price:pr.std,kind:'rrp'};
  return null}
function pwCell(r,shop){const st=S.pw.st||{};const v=[];let none=false;
  for(const e of r.eans){const k=shop+'|'+e;const l=st.links?.[k];if(!l)continue;if(l.none){none=true;continue}const L=st.latest?.[k]||{};v.push({ean:e,key:k,url:l.url,src:l.src,...L,plain:L.price,price:L.promoPrice??L.price})}
  if(!v.length)return none?{none:true,v:[]}:null;
  const ok=v.filter(x=>x.price!=null&&!x.err);const inS=ok.filter(x=>x.avail==='in'||!x.avail);
  const best=[...(inS.length?inS:ok)].sort((a,b)=>a.price-b.price)[0]||null;
  const err=v.every(x=>x.err)?v[0].err:null;
  const stale=!best?[...v].filter(x=>x.price!=null).sort((a,b)=>a.price-b.price)[0]:null;
  return {v,price:(best||stale)?.price??null,plain:(best||stale)?.plain,promoCode:(best||stale)?.promoCode,url:(best||stale)?.url||v[0].url,avail:v.some(x=>x.avail==='in'&&!x.err)?'in':(best?v.filter(x=>!x.err):v).map(x=>x.avail).find(Boolean)||null,err,at:(best||stale)?.at||v.map(x=>x.at).filter(Boolean).sort().pop()}}
function pwRows(){
  if(!S.products.size)return [];const st=S.pw.st||{};const lastW=S.weeks[S.weeks.length-1];const from=lastW!=null?backW(lastW,11):Infinity;
  const act=new Set();for(const f of S.facts.values())if(f.w>=from&&(f.so||f.st||f.inv||f.si)&&!f.ean.startsWith('x:'))act.add(f.ean);
  for(const [e,o] of S.rrp)if(o.src==='oppo.com')act.add(e);
  for(const k of Object.keys(st.links||{}))act.add(k.split('|')[1]);
  const by=new Map();
  for(const e of act){const p=S.products.get(e);if(!p||p.unmatched||!/^\d{8,14}$/.test(e))continue;
    const rom=p.type==='Phone'||p.type==='Tablet'?romOf(p):null;const sig=pwSig(p.name||p.model||'');const key=`${sig}|${rom||''}|${p.type}`;
    if(!by.has(key))by.set(key,{key,sig,rom,type:p.type,series:p.series,eans:[],xs:[]});by.get(key).eans.push(e)}
  // versions we don't sell (other storage sizes, new models): from shop pages linked for them
  const addV=(id,name,xk)=>{const nm=pwClean(name);const sig=pwSig(nm);if(!sig)return;const type=guessType(nm);const rom=type==='Phone'||type==='Tablet'?pwRom(name):null;const key=`${sig}|${rom||''}|${type}`;
    let r=by.get(key);if(!r){r={key,sig,rom,type,series:'',eans:[],xs:[],virtual:true,src:name};by.set(key,r)}if(id&&!r.eans.includes(id))r.eans.push(id);if(xk)r.xs.push(xk)};
  for(const [k,l] of Object.entries(st.links||{})){const id=k.split('|')[1];if(S.products.has(id))continue;const nm=l.name||st.latest?.[k]?.name;if(nm)addV(id,nm,null)}
  const rows=[...by.values()];
  for(const r of rows){
    if(r.virtual){const base=rows.find(x=>!x.virtual&&x.sig===r.sig&&x.type===r.type);const stor=r.rom?pwStor(r.src):'';
      r.series=base?.series||'';r.name=base&&stor?base.name.replace(/\b\d+GB\/\d+(GB|TB)\b|\b\d+\s*(GB|TB)\b/i,stor):pwClean(r.src);if(base&&stor&&r.name===base.name)r.name=base.name+' '+stor;r.newId=pwXid(r.sig,r.rom)}
    else{r.eans.sort();r.name=r.eans.length>1?commonWords(r.eans.map(e=>S.products.get(e).display)):S.products.get(r.eans[0]).display}
    r.ref=pwRef(r);r.cells={};for(const s of pwShops())r.cells[s.id]=pwCell(r,s.id);r.eol=pwEol(r)}
  const TR={Phone:0,Tablet:1,Watch:2,Audio:3,ACC:4};return rows.sort((a,b)=>(TR[a.type]??5)-(TR[b.type]??5)||a.series.localeCompare(b.series)||a.name.localeCompare(b.name));
}
// IRD and Setos: the latest week each reported stock, and the units of a row's EANs in it
function pwDistWeeks(){const out={};for(const P0 of PARTNERS.filter(x=>x.kind==='dist')){let w=null;for(const f of S.facts.values())if(f.p===P0.id&&f.inv!=null&&(w==null||f.w>w))w=f.w;out[P0.id]=w}return out}
function pwDist(r,dw){const set=new Set(r.eans);return Object.entries(dw).map(([p,w])=>{if(w==null)return {p,n:null,w:null};let n=0;for(const f of S.facts.values())if(f.p===p&&f.w===w&&set.has(f.ean))n+=f.inv||0;return {p,n,w}})}
// End of life: whole model families (e.g. Reno15) or single products, hidden from the alerts and the table
const pwNorm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,'');
const pwFamL=r=>{const t=String(r.series||r.name||'').split(/\s+/);const i=t.findIndex(x=>/\d/.test(x));return t.slice(0,i<0?1:i+1).join(' ')};
const pwFam=r=>pwNorm(pwFamL(r));
function pwEol(r){for(const e of S.pw.st?.eol||[]){const [k,v]=[e.slice(0,e.indexOf(':')),e.slice(e.indexOf(':')+1)];
  if(k==='family'&&(pwNorm(r.series).startsWith(v)||pwNorm(r.name).startsWith(v)))return e;if(k==='row'&&r.key===v)return e}return null}
function pwAlerts(rows){const tol=+S.pw.tol||0;const diff=[],out=[];
  for(const r of rows){if(r.eol)continue;
    if(r.ref?.kind==='eshop'&&r.ref.avail&&r.ref.avail!=='in')out.push({r,s:{id:'oppo',name:'OPPO e-shop',partner:'OPPO E-shop'},avail:r.ref.avail,url:r.ref.url});
    for(const s of pwShops()){const c=r.cells[s.id];if(!c||c.none||c.err)continue;
      if(c.price!=null&&r.ref?.price){const d=c.price-r.ref.price;const pct=d/r.ref.price;if(!pwSame(c.price,r.ref.price)&&Math.abs(pct)*100>=tol)diff.push({r,s,c,d,pct})}
      if(c.avail&&c.avail!=='in')out.push({r,s,avail:c.avail,url:c.url,price:c.price})}}
  diff.sort((a,b)=>a.pct-b.pct);return {diff,out}}

async function pwPost(body){
  const r=await fetch('/api/pricewatch',{method:'POST',headers:{'content-type':'application/json','x-by':encodeURIComponent($('#uName').value||load('name','')||'')},body:JSON.stringify(body)});
  if(r.status===401){location.href='/login?next=/';throw new Error('signed out')}
  const j=await r.json().catch(()=>({}));
  if(r.status===409){if(j.links)S.pw.st=j;throw new Error(`a ${j.busy?.op==='discover'?'search':'check'} is already running, try again in a minute`)}
  if(!r.ok)throw new Error(j.error||('HTTP '+r.status));
  S.pw.st=j;return j}
async function loadPW(){try{const r=await fetch('/api/pricewatch',{cache:'no-store'});const j=await r.json().catch(()=>({}));if(r.ok){S.pw.st=j;S.pw.err=''}else S.pw.err=j.error||('HTTP '+r.status)}catch(e){S.pw.err='The price checker could not be loaded.'}
  if(S.pw.st){await pwSyncProducts().catch(()=>{});await pwAutoPair().catch(()=>{})}
  pwBadge();if(S.tab==='prices')renderPW();whSend()}
// SP: our own stock in Depoto (the warehouse page, B2C + B2B together), one reading per day.
// A week's SP stock = the last reading inside that week, otherwise the first one in the three days after it.
let spP=null;const spLoad=()=>spP||(spP=fetch('/api/warehouse?what=sp',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(j=>{S.sp=j&&Object.keys(j.snaps||{}).length?j:null;S.spW=new Map();return S.sp}).catch(()=>null));
const ymdU=d=>d.toISOString().slice(0,10);
function spWeek(w){if(!S.sp)return null;if(S.spW.has(w))return S.spW.get(w);const days=Object.keys(S.sp.snaps).sort();const m=wkMon(w).getTime(),D=n=>ymdU(new Date(m+n*864e5));
  let k=null;for(const d of days)if(d>=D(0)&&d<=D(6))k=d;if(!k)k=days.find(d=>d>=D(7)&&d<=D(9))||null;
  const r=k?{day:k,q:S.sp.snaps[k].q||{}}:null;S.spW.set(w,r);return r}
// SP units of these EANs in week w (null: no reading for that week)
const spAt=(eans,w)=>{const r=spWeek(w);if(!r)return null;let n=0;for(const e of eans)n+=r.q[e]||0;return {n,day:r.day}};

// The warehouse page values stock at these prices; it can't open the sales data itself, so we send them over.
// Same price as the Prices tab shows for the model (OPPO e-shop price, RRP only where the e-shop has none),
// for every EAN of that model, and for warehouse items we don't know by EAN, the same model found by name.
// Sent as soon as the data is loaded, again once the price checker has loaded, and before opening the warehouse.
let whW=null;const whItems=()=>whW||(whW=fetch('/api/warehouse',{cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null));
let whQ=Promise.resolve();const whSend=()=>(whQ=whQ.then(whPush).catch(()=>{}));
function whPrices(w){const rows=pwRows();const byEan=new Map(),byKey=new Map();
  for(const r of rows){if(!r.ref)continue;for(const e of r.eans)byEan.set(e,r);if(!byKey.has(r.key))byKey.set(r.key,r)}
  const val=(f,n)=>{const v=f&&(f.price??f.rrp);return v>0?{p:Math.round(v),k:f.kind==='rrp'?'rrp':'eshop',n:String(n||'').slice(0,60)}:null};
  const m={};for(const [e,r] of byEan){if(!/^\d{6,14}$/.test(e))continue;const v=val(r.ref,r.name);if(v)m[e]=v}
  for(const a of w?.accounts||[])for(const it of a.items||[]){const e=String(it.ean||'');if(!/^\d{6,14}$/.test(e)||m[e])continue;
    const p=S.products.get(e);let v=p&&!p.unmatched?val(pwRef({eans:[e]}),p.display):null;
    if(!v){const nm=String(it.name||'').replace(/(\S)\+(?=\S)/g,'$1 ');const type=guessType(nm);const rom=type==='Phone'||type==='Tablet'?pwRom(nm):null;
      const r=byKey.get(`${pwSig(nm)}|${rom||''}|${type}`);if(r)v=val(r.ref,r.name)}
    if(v)m[e]=v}
  return m}
async function whPush(){if(!S.products.size)return;const w=await whItems();const m=whPrices(w);if(!Object.keys(m).length)return;
  const h=hashStr(JSON.stringify(m));if(w&&w.pricesHash===h)return;
  const body=JSON.stringify({op:'prices',prices:m,hash:h});
  // keepalive: the request finishes even when the page is left right away (the Warehouse link)
  const r=await fetch('/api/warehouse',{method:'POST',keepalive:body.length<60000,headers:{'content-type':'application/json'},body});
  if(r.ok&&w)w.pricesHash=h}
const hashStr=s=>{let h=7;for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))|0;return (h>>>0).toString(36)};
// the server pairs shop pages to our products by EAN, so it gets the list of EANs we sell
async function pwSyncProducts(){const items=[...S.products.values()].filter(p=>/^\d{8,14}$/.test(p.ean)&&!p.unmatched).map(p=>({ean:p.ean,name:p.name||p.display}));
  // the products on the Prices tab are also looked up on the comparison site every day
  const rows=pwRows().filter(r=>!r.virtual);const watch=[...new Set(rows.flatMap(r=>r.eans))].sort();
  const h=hashStr(items.map(i=>i.ean).sort().join(',')+'|'+watch.join(','));if(!items.length||S.pw.st?.productsHash===h)return;await pwPost({op:'products',items,watch,hash:h})}
// pages without an EAN: pair by model, storage and type when exactly one of our products fits
function pwGuess(c,rows){const sig=pwSig(c.name),rom=pwRom(c.name),ty=guessType(String(c.name||'').replace(/\s+[|–—]\s+[^|–—]*$/,''));
  if(c.ean&&S.products.has(c.ean)){const r=rows.find(r=>r.eans.includes(c.ean));if(r)return {r,ean:c.ean}}
  const m=rows.filter(r=>sig&&r.sig===sig&&(!rom||!r.rom||rom===r.rom)&&(!ty||ty===r.type));
  if(!m.length&&rom&&rows.some(r=>!r.virtual&&r.sig===sig&&r.type===ty))return {fresh:true,ean:c.ean&&/^\d{8,14}$/.test(c.ean)?c.ean:pwXid(sig,rom),name:pwClean(c.name)};
  if(m.length!==1)return null;const r=m[0];if(!r.eans.length)return {r,ean:r.newId};
  const words=new Set(toks(c.name));const free=r.eans.filter(e=>!S.pw.st?.links?.[c.shop+'|'+e]);
  const byColour=e=>toks(S.products.get(e)?.display||'').filter(w=>!r.sig.split(' ').includes(w)&&words.has(w)&&!/\d/.test(w)).length;
  const pick=[...(free.length?free:r.eans)].sort((a,b)=>byColour(b)-byColour(a))[0];return {r,ean:pick}}
function pwCands(){const out=[];for(const [shop,list] of Object.entries(S.pw.st?.candidates||{}))for(const c of list||[])out.push({...c,shop});return out}
async function pwAutoPair(){const rows=pwRows();const items=[];
  for(const c of pwCands()){if(S.pw.paired.has(c.url))continue;S.pw.paired.add(c.url);const g=pwGuess(c,rows);if(g&&!S.pw.st.links?.[c.shop+'|'+g.ean])items.push({shop:c.shop,ean:g.ean,url:c.url,name:g.fresh||g.r?.virtual?pwClean(c.name):undefined,src:g.fresh?'new':undefined})}
  if(items.length)await pwPost({op:'links',items})}
function pwBadge(){const a=$('#tabs a[data-t="prices"]');if(!a)return;let n=0;if(S.pw.st&&S.products.size){const x=pwAlerts(pwRows());n=x.diff.length+x.out.length}
  a.innerHTML='Prices'+(n?`<span class="nbadge" title="${n} price differences or stock alerts">${n}</span>`:'')}

async function pwCheck(){if(S.pw.busy)return;S.pw.busy='check';S.pw.prog='Reading the OPPO e-shop and the shops…';pwHead();
  try{let j=await pwPost({op:'check'});let n=j.checked||0,k=1;while(j.left>0&&k<5){S.pw.prog=`Still reading… ${j.left} pages left`;pwHead();j=await pwPost({op:'check',continue:true});n+=j.checked||0;k++}
    await loadPrices();computeRrp();toast(`Checked ${n} shop page${n===1?'':'s'} and the OPPO e-shop.${j.left?` ${j.left} left for the next run.`:''}`)}
  catch(e){toast('The price check stopped: '+(e.message||e),6000)}finally{S.pw.busy='';S.pw.prog='';render();pwBadge()}}
async function pwFind(only){if(S.pw.busy)return;S.pw.busy='find';const ids=only?[only]:pwShops().map(s=>s.id);let found=0,added=0,cand=0;const blocked=[];
  try{await pwSyncProducts();
    for(const [i,id] of ids.entries()){S.pw.prog=`Looking for OPPO pages on ${pwShop(id).name}${ids.length>1?` (${i+1}/${ids.length})`:''}…`;pwHead();
      const j=await pwPost({op:'discover',shop:id});found+=j.found||0;added+=j.added||0;cand+=j.newCandidates||0;if(j.discStatus==='blocked')blocked.push(pwShop(id).name)}
    S.pw.paired.clear();await pwAutoPair();const left=pwCands().length;
    toast(`Found ${found} of our product page${found===1?'':'s'}${added?` (${added} new)`:''}.${left?` ${left} more to pair below.`:''}${blocked.length?` ${blocked.join(', ')} ${blocked.length>1?'refuse':'refuses'} automatic reading.`:''}`,7000)}
  catch(e){toast('Searching stopped: '+(e.message||e),6000)}finally{S.pw.busy='';S.pw.prog='';render();pwBadge()}}
async function pwLink(shop,ean,body,msg){if(S.pw.busy)return;S.pw.busy='link';pwHead();
  try{const j=await pwPost({op:'link',shop,ean,...body});const r=j.result;if(r?.used)toast(`Not paired: that page sells a used or unpacked piece (${r.used}). Only new products are compared.`,7000);else if(msg)toast(r?.err?`Saved, but the page couldn't be read: ${r.err}.`:r?.price!=null?`Saved. ${pwShop(shop).name}: ${fmt(r.price)} Kč${r.avail&&AV[r.avail]?', '+AV[r.avail][0]:''}.`:msg)}
  catch(e){toast(e.message||String(e),6000)}finally{S.pw.busy='';render();pwBadge()}}

// Start over: two clicks (the first one asks), then the shop's pages are found and read again from scratch
const pwArmed=id=>S.pw.arm?.id===id&&Date.now()-S.pw.arm.t<6000;
function pwArm(id){if(pwArmed(id)){S.pw.arm=null;return true}S.pw.arm={id,t:Date.now()};
  toast(`${id==='all'?'This forgets every shop\'s links':`This forgets ${pwShop(id).name}'s links`} (also the ones paired by hand), prices and price history, then finds the product pages and reads the prices again. Click "Sure?" to go ahead.`,6000);
  setTimeout(()=>{if(S.pw.arm?.id===id&&!pwArmed(id)){S.pw.arm=null;renderPW()}},6100);renderPW();return false}
async function pwReset(id){if(S.pw.busy)return;S.pw.busy='reset';S.pw.prog=id==='all'?'Starting every shop over…':`Starting ${pwShop(id).name} over…`;pwHead();
  try{const j=await pwPost({op:'reset',shop:id});S.pw.paired.clear();S.pw.open=null;toast(`Forgot ${fmt(j.removed||0)} link${j.removed===1?'':'s'}. Finding the pages again…`)}
  catch(e){toast('Starting over stopped: '+(e.message||e),6000);return}
  finally{S.pw.busy='';S.pw.prog='';render()}
  await pwFind(id==='all'?undefined:id);await pwCheck()}
function pwHead(){const b=S.pw.busy;const c=$('#pwCheck'),f=$('#pwFind'),x=$('#pwReset');if(!c)return;c.disabled=f.disabled=!!b;if(x){x.disabled=!!b;x.textContent=b==='reset'?'Starting over…':pwArmed('all')?'Sure? Click again':'Start over';x.classList.toggle('warn',pwArmed('all'))}c.textContent=b==='check'?'Checking…':'Check now';f.textContent=b==='find'?'Searching…':'Find product pages';$('#pwProg').textContent=S.pw.prog||''}
function renderPW(){
  pwHead();const st=S.pw.st;
  if(!st){$('#pwSub').textContent=S.pw.err||'Loading the price checker…';['pwShops','pwDiff','pwOut','pwTable','pwCand'].forEach(id=>$('#'+id).innerHTML='');return}
  const rows=pwRows();const al=pwAlerts(rows);const shops=pwShops();
  const nLinks=Object.values(st.links||{}).filter(l=>l.url).length;const shopAt=Object.entries(st.latest||{}).filter(([k])=>!k.startsWith('oppo|')).map(([,v])=>v.at).filter(Boolean).sort().pop();const oppoAt=Object.entries(st.latest||{}).filter(([k])=>k.startsWith('oppo|')).map(([,v])=>v.at).sort().pop()||S.prices?.fetchedAt;
  $('#pwSub').innerHTML=`Partner e-shop prices next to the OPPO e-shop. ${st.checkedAt?`Last full check ${esc(dLong(st.checkedAt))}`:shopAt?`Shop prices read ${esc(dLong(shopAt))}`:'Not checked yet'}; the full check runs by itself every morning. ${fmt(nLinks)} product page${nLinks===1?'':'s'} linked. A shop's price is the cheapest version in stock (colours usually cost the same). Alza's prices come from the shop sync on a Mac.`;
  // shop status
  const stat={ok:['reading fine','t-good'],blocked:['blocks reading','t-crit'],error:['pages failing','t-ser'],new:['nothing found yet','t-n']};
  $('#pwShops').innerHTML=`<div class="pws"><div class="t"><i style="background:${PBY['OPPO E-shop'].color}"></i><b>OPPO e-shop</b><span class="tag t-good">reference</span></div><small>${fmt((S.prices?.items||[]).length)} products from oppo.com/cz/store${oppoAt?' · read '+esc(dShort(oppoAt)):''}</small></div>`+
    shops.map(s=>{const x=st.shops?.[s.id]||{};const n=Object.entries(st.links||{}).filter(([k,l])=>k.startsWith(s.id+'|')&&l.url).length;const syncOk=x.via==='sync'&&Date.now()-Date.parse(x.syncAt||0)<3*864e5;const syncBad=syncOk&&!x.syncN;const [lab,cls]=x.via==='sync'?(syncBad?['Mac sync failing','t-crit']:syncOk?['read from a Mac','t-good']:['Mac sync late','t-ser']):stat[x.status||(n?'ok':'new')]||stat.new;
      return `<div class="pws"><div class="t"><i style="background:${pwCol(s)}"></i><b>${esc(s.name)}</b><span class="tag ${cls}">${lab}</span></div><small>${fmt(n)} page${n===1?'':'s'} linked${x.checkedAt?' · checked '+esc(dShort(x.checkedAt)):x.discAt?' · searched '+esc(dShort(x.discAt)):''}</small>${x.via==='sync'?`<small>${syncOk?'Ran':'Last ran'} on ${esc(dLong(x.syncAt))}${x.syncAgent?' ('+esc(x.syncAgent.replace(/^shop-sync on /,''))+')':''}: ${fmt(x.syncN||0)} price${x.syncN===1?'':'s'}${x.syncTried?` from ${fmt(x.syncTried)} product${x.syncTried===1?'':'s'}`:''}.${x.syncNote?' '+esc(x.syncNote):''}${!x.syncN&&x.syncOkAt?` Last prices read on ${esc(dLong(x.syncOkAt))} are shown.`:''}${syncOk?'':' Not run for over 3 days: is the Mac on in the morning, and is the job stuck? See the README.'}</small>`:x.status==='blocked'?`<small>${esc(s.domain)} turns away automatic reading from the server.</small>`:x.discNote&&!n?`<small>${esc(x.discNote)}</small>`:''}${st.usedN?.[s.id]?`<small>Skipping ${fmt(st.usedN[s.id])} used or unpacked page${st.usedN[s.id]===1?'':'s'}${x.usedRemoved?` (${fmt(x.usedRemoved)} were paired and got unpaired)`:''}; only new products are compared.</small>`:''}<div class="acts"><button class="btn sm ghost" data-disc="${s.id}" title="Look for OPPO product pages on ${esc(s.domain)}"${S.pw.busy?' disabled':''}>Find pages</button><button class="btn sm ghost${pwArmed(s.id)?' warn':''}" data-reset="${s.id}" title="Forget ${esc(s.name)}'s links (also the ones paired by hand), prices and history, then find its pages and read the prices again"${S.pw.busy?' disabled':''}>${pwArmed(s.id)?'Sure? Click again':'Start over'}</button></div></div>`}).join('');
  // alerts
  $('#pwTol').value=String(S.pw.tol);
  $('#pwDiffN').textContent=al.diff.length?`(${al.diff.length})`:'';$('#pwOutN').textContent=al.out.length?`(${al.out.length})`:'';
  const nm=r=>`<b>${esc(r.name)}</b>`;
  $('#pwDiff').innerHTML=al.diff.length?`<table class="tbl pwa"><thead><tr><th>Product</th><th>Shop</th><th class="r">Shop</th><th class="r">E-shop</th><th class="r">Diff</th></tr></thead><tbody>${al.diff.map(x=>`<tr class="cl" data-open="${esc(x.r.key)}"><td class="nm">${nm(x.r)}</td><td><i class="sw2" style="background:${pwCol(x.s)}"></i>${esc(x.s.name)}</td><td class="r"><a href="${esc(x.c.url)}" target="_blank" rel="noopener">${fmt(x.c.price)}</a>${x.c.promoCode?`<small class="code" title="${esc(x.c.plain?fmt(x.c.plain)+' Kč without the code':'')}"> code ${esc(x.c.promoCode)}</small>`:''}</td><td class="r">${fmt(x.r.ref.price)}${x.r.ref.kind==='rrp'?' <small class="muted">RRP</small>':''}${x.r.ref.promo?`<small class="code" title="${esc(x.r.ref.rrp?fmt(x.r.ref.rrp)+' Kč without the code':'')}"> code ${esc(x.r.ref.promo)}</small>`:''}${x.r.ref.promo&&x.r.ref.rrp&&pwSame(x.c.price,x.r.ref.rrp)?'<small class="muted"> = e-shop without code</small>':''}</td><td class="r"><span class="d ${x.d<0?'lo':'hi'}">${pctS(x.pct)}</span><small class="muted"> ${x.d<0?'−':'+'}${fmt(Math.abs(x.d))}</small></td></tr>`).join('')}</tbody></table>`
    :`<div class="empty">${rows.some(r=>shops.some(s=>r.cells[s.id]?.price!=null))?'Every linked shop matches the e-shop price'+(S.pw.tol?' within '+S.pw.tol+' %':'')+'.':'No shop prices yet. Find the product pages first.'}</div>`;
  const dw=pwDistWeeks();const distCell=r=>{if(r.virtual)return '<td class="r muted">–</td>';const d=pwDist(r,dw);return `<td class="r" title="${esc(d.map(x=>x.w!=null?`${x.p} stock in ${wkL(x.w)}`:`${x.p}: no stock report`).join(' · '))}">${d.map(x=>`${esc(x.p)} <b class="${x.n>0?'dok':'dno'}">${x.n==null?'–':fmt(x.n)}</b>`).join(' · ')}</td>`};
  $('#pwOut').innerHTML=al.out.length?`<table class="tbl pwa"><thead><tr><th>Product</th><th>Shop</th><th>Status</th><th class="r" title="Units in stock at the distributors (sell-through channels) in their latest report">Distributor stock</th></tr></thead><tbody>${al.out.map(x=>`<tr class="cl" data-open="${esc(x.r.key)}"><td class="nm">${nm(x.r)}</td><td><i class="sw2" style="background:${pwCol(x.s)}"></i>${x.url?`<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.s.name)}</a>`:esc(x.s.name)}</td><td>${avTag(x.avail)}</td>${distCell(x.r)}</tr>`).join('')}</tbody></table>`
    :'<div class="empty">Everything linked is in stock.</div>';
  // product × shop table
  const q=norm(S.pw.q);const cat=S.pw.cat;const alertKeys=new Set([...al.diff,...al.out].map(x=>x.r.key));
  const nEol=rows.filter(r=>r.eol).length;$('#pwEol').hidden=!nEol;$('#pwEol').textContent=`End of life (${nEol})`;$('#pwEol').classList.toggle('on',!!S.pw.eol);
  const vis=rows.filter(r=>(!!r.eol===!!S.pw.eol)&&(cat==='all'||r.type===cat)&&(!q||norm(r.name+' '+r.series+' '+r.eans.join(' ')).includes(q))&&(!S.pw.only||alertKeys.has(r.key)));
  document.querySelectorAll('#pwCat button').forEach(b=>b.classList.toggle('on',b.dataset.c===cat));$('#pwOnly').classList.toggle('on',S.pw.only);
  const cell=(r,s)=>{const c=r.cells[s.id];if(!c)return `<td class="c"><span class="muted add" title="Add the ${esc(s.name)} link">+</span></td>`;
    if(c.none&&c.price==null)return '<td class="c"><span class="muted">not sold</span></td>';
    if(c.price==null)return `<td class="c"><span class="tag t-ser" title="${esc(c.err||'no price on the page')}">no price</span></td>`;
    const d=r.ref?.price?(c.price-r.ref.price)/r.ref.price:null;
    const code=c.promoCode?` With code ${c.promoCode}${c.plain&&c.plain!==c.price?`; ${fmt(c.plain)} Kč without it`:''}.`:'';const gift=c.gift?` Gift: ${c.gift}.`:'';
    const tip=(c.err?'Last read failed: '+c.err+'. Showing the price from '+dShort(c.at)+'.':'Checked '+dLong(c.at))+code+gift;
    return `<td class="c${c.err?' stale':''}" title="${esc(tip)}">${fmt(c.price)}${d!=null?`<span class="d ${pwSame(c.price,r.ref.price)?'eq':d<0?'lo':'hi'}">${pwSame(c.price,r.ref.price)?'same':pctS(d)}</span>`:''}${c.avail&&c.avail!=='in'?`<span class="st">${AV[c.avail]?.[0]||''}</span>`:''}${c.promoCode?`<span class="st code">code ${esc(c.promoCode)}</span>`:''}${c.gift?'<span class="st muted">+ gift</span>':''}</td>`};
  const ref=r=>!r.ref?'<td class="c"><span class="muted">–</span></td>':`<td class="c">${r.ref.url?`<a href="${esc(r.ref.url)}" target="_blank" rel="noopener">${fmt(r.ref.price)}</a>`:fmt(r.ref.price)}${r.ref.kind==='rrp'?'<span class="st muted">RRP (plan)</span>':r.ref.promo?`<span class="st code" title="The e-shop price uses code ${esc(r.ref.promo)}${r.ref.rrp?'; '+fmt(r.ref.rrp)+' Kč without it':''}">code ${esc(r.ref.promo)}</span>${r.ref.rrp>r.ref.price?`<span class="st muted">${fmt(r.ref.rrp)} without</span>`:''}`:r.ref.rrp&&r.ref.rrp>r.ref.price?`<span class="st muted">RRP ${fmt(r.ref.rrp)}</span>`:''}${r.ref.avail&&r.ref.avail!=='in'?`<span class="st">${AV[r.ref.avail]?.[0]||''}</span>`:''}</td>`;
  const cols=2+shops.length;
  $('#pwTable').innerHTML=`<table class="tbl pwt"><thead><tr><th>Product</th><th class="r">OPPO e-shop</th>${shops.map(s=>`<th class="r"><i class="sw2" style="background:${pwCol(s)}"></i>${esc(s.name.replace(' (Fast)',''))}</th>`).join('')}</tr></thead><tbody>${vis.map(r=>`<tr class="cl${S.pw.open===r.key?' open':''}" data-open="${esc(r.key)}"><td class="nm"><b>${esc(r.name)}</b><small>${esc(r.type)} · ${r.virtual?'not in our data':`${r.eans.length} EAN${r.eans.length>1?'s':''}`}${r.eol?' · end of life':''}${alertKeys.has(r.key)?' · <span style="color:#ffb38a">alert</span>':''}</small></td>${ref(r)}${shops.map(s=>cell(r,s)).join('')}</tr>${S.pw.open===r.key?`<tr class="pwdet"><td colspan="${cols}">${pwDetail(r)}</td></tr>`:''}`).join('')}</tbody></table>${vis.length?'':'<div class="empty">Nothing matches.</div>'}`;
  if(S.pw.open){const r=vis.find(x=>x.key===S.pw.open);if(r)pwChart(r)}
  // found pages that need pairing
  const cands=pwCands();$('#pwCandBox').hidden=!cands.length;
  if(cands.length){const opts=rows.map(r=>`<option value="${esc(r.key)}">${esc(r.name)}</option>`).join('');
    $('#pwCand').innerHTML=`<table class="tbl"><thead><tr><th>Shop</th><th>Page</th><th class="r">Price</th><th>Our product</th><th></th></tr></thead><tbody>${cands.map((c,i)=>{const g=pwGuess(c,rows);return `<tr><td><i class="sw2" style="background:${pwCol(pwShop(c.shop))}"></i>${esc(pwShop(c.shop).name)}</td><td class="nm"><a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.name||c.url)}</a>${c.ean?`<small>EAN ${esc(c.ean)}</small>`:''}</td><td class="r">${fmt(c.price)}</td><td><select class="sel" data-ci="${i}"><option value="">Choose…</option>${opts}</select></td><td class="r" style="white-space:nowrap"><button class="btn sm" data-pair="${i}">Pair</button> <button class="btn sm ghost" data-track="${i}" title="Track this page as a product of its own">New product</button> <button class="btn sm ghost" data-dismiss="${i}">Not ours</button></td></tr>`}).join('')}</tbody></table>`;
    cands.forEach((c,i)=>{const g=pwGuess(c,rows);if(g?.r)$(`#pwCand select[data-ci="${i}"]`).value=g.r.key})}
  S.pw.view={rows,cands};
}
function pwDetail(r){const st=S.pw.st||{};
  const eds=pwShops().map(s=>{const c=r.cells[s.id];const ds=r.eans.map(e=>st.links?.[s.id+'|'+e]).filter(Boolean);const none=ds.some(l=>l.none);
    const vers=(c?.v||[]).map(v=>`<div class="pwv"><a href="${esc(v.url)}" target="_blank" rel="noopener" title="${esc(v.url)}">${esc(v.name||v.url.replace(/^https?:\/\//,''))}</a>${v.price!=null?`<b>${fmt(v.price)} Kč</b>`:''}${v.promoCode?`<span class="code">code ${esc(v.promoCode)}${v.plain&&v.plain!==v.price?`, ${fmt(v.plain)} Kč without`:''}</span>`:''}${avTag(v.avail)}${v.err?`<span class="tag t-ser" title="${esc(v.err)}">read failed</span>`:''}<small class="muted">${v.src==='manual'?'added by hand':v.src==='match'?'paired by name':v.src==='sync'?'read by the shop sync':'found automatically'}${v.at?' · '+esc(dShort(v.at)):''}</small><button class="btn sm ghost" data-rm="${esc(v.key)}" title="Unpair this page; it won't be paired again by itself">Remove</button><button class="btn sm ghost" data-used="${esc(v.key)}" title="This page sells a used, refurbished or unpacked piece: unpair it and skip it from now on">Used</button></div>`).join('');
    return `<div class="pwed"><div class="h"><i class="sw2" style="background:${pwCol(s)}"></i><b>${esc(s.name)}</b>${st.shops?.[s.id]?.status==='blocked'?'<span class="tag t-crit">blocks reading</span>':''}</div>${vers}
      ${none?`<div class="pwv"><span class="muted">Marked as not sold here.</span><button class="btn sm ghost" data-unnone="${esc(s.id)}">Undo</button></div>`:`<div class="pwadd"><input data-url="${esc(s.id)}" placeholder="${c?.v?.length?'Add another version: ':'Paste the product page from '}${esc(s.domain)}"><button class="btn sm" data-add="${esc(s.id)}">Save link</button>${c?.v?.length?'':`<button class="btn sm ghost" data-none="${esc(s.id)}">Not sold here</button>`}</div>`}</div>`}).join('');
  const fam=pwFam(r),famL=pwFamL(r);const eolBox=r.eol?`<div class="pwv" style="margin:0 0 10px"><span class="tag t-n">end of life</span><span class="muted">${r.eol.startsWith('family:')?`The whole ${esc(famL)} family is marked as end of life.`:'Marked as end of life.'}</span><button class="btn sm ghost" data-uneol="${esc(r.eol)}">Track again</button></div>`
    :`<div class="pwv" style="margin:0 0 10px"><span class="muted">No longer sold?</span><button class="btn sm ghost" data-eol="row:${esc(r.key)}">End of life: this product</button>${fam?`<button class="btn sm ghost" data-eol="family:${esc(fam)}">End of life: all ${esc(famL)}</button>`:''}</div>`;
  return `<div class="in"><div>${eolBox}${eds}</div><div><div class="chart" style="height:260px"><div class="ch" id="pwChart"></div></div><p class="note">Price at each shop since tracking started. ${r.virtual?'This version is not in our data; it was found on the shops.':'EANs: '+esc(r.eans.join(', '))+'.'}</p></div></div>`}
function pwChart(r){const st=S.pw.st||{};const today=new Date().toISOString().slice(0,10);const series=[];
  const line=(name,color,h)=>{if(!h?.length)return;const d=h.filter(x=>x[1]!=null).map(x=>[x[0],x[1]]);if(!d.length)return;d.push([today,d[d.length-1][1]]);series.push({name,type:'line',step:'end',showSymbol:false,data:d,lineStyle:{width:2,color},itemStyle:{color}})};
  if(r.ref?.code)line('OPPO e-shop',PBY['OPPO E-shop'].color,st.history?.['oppo|'+r.ref.code]);
  for(const s of pwShops()){const c=r.cells[s.id];const k=c?.v?.find(v=>v.price===c.price)?.key||c?.v?.[0]?.key;if(k)line(s.name,pwCol(s),st.history?.[k])}
  if(!series.length||series.every(x=>x.data[0][0]===today))return empty('pwChart','The price history fills in with the daily checks.');
  chart('pwChart',{grid:{left:8,right:16,top:34,bottom:8,containLabel:true},legend:{top:0,textStyle:{color:P.ink2,fontSize:11},icon:'roundRect',itemWidth:10,itemHeight:4},
    tooltip:{trigger:'axis',valueFormatter:v=>fmt(v)+' Kč'},xAxis:{type:'time',...axisC(),splitLine:{show:false}},yAxis:{type:'value',scale:true,...axisC(),axisLabel:{color:P.ink2,fontSize:11,formatter:v=>v>=1e4?fmt(v/1e3,v%1e3?1:0)+'k':fmt(v)}},series})}
(function wireDos(){$('#dosCat').onclick=e=>{const b=e.target.closest('[data-c]');if(b){S.dosv.c=b.dataset.c;render()}};$('#dosSort').onclick=e=>{const b=e.target.closest('[data-s]');if(b){S.dosv.s=b.dataset.s;render()}}})();
function setRrw(n){S.f.rrw=Math.max(1,Math.min(26,+n||4));store('rrw',S.f.rrw);render()}
(function wireRr(){$('#rrSeg').onclick=e=>{const b=e.target.closest('[data-rw]');if(b)setRrw(b.dataset.rw)};$('#rrFrom').onchange=e=>setRrw(e.target.value)})();
(function wirePW(){const panel=$('#p-prices');if(!panel)return;
  $('#pwCheck').onclick=pwCheck;$('#pwFind').onclick=()=>pwFind();$('#pwReset').onclick=()=>{if(pwArm('all'))pwReset('all')};
  $('#pwTol').onchange=e=>{S.pw.tol=+e.target.value;store('pwtol',S.pw.tol);renderPW();pwBadge()};
  $('#pwQ').oninput=e=>{S.pw.q=e.target.value;renderPW()};
  $('#pwCat').onclick=e=>{const b=e.target.closest('button');if(!b)return;S.pw.cat=b.dataset.c;renderPW()};
  $('#pwOnly').onclick=()=>{S.pw.only=!S.pw.only;renderPW()};
  $('#pwEol').onclick=()=>{S.pw.eol=!S.pw.eol;renderPW()};
  panel.addEventListener('click',e=>{const t=e.target;if(t.closest('a'))return;const r=S.pw.view?.rows||[];
    const b=t.closest('[data-disc],[data-reset],[data-add],[data-none],[data-unnone],[data-rm],[data-used],[data-pair],[data-dismiss],[data-track],[data-eol],[data-uneol]');
    if(b){const d=b.dataset;const row=r.find(x=>x.key===S.pw.open);
      if(d.eol||d.uneol){pwPost({op:'eol',key:d.eol||d.uneol,on:!!d.eol}).then(()=>{if(d.eol)S.pw.open=null;renderPW();pwBadge();toast(d.eol?'Marked as end of life; it no longer shows in the alerts.':'Tracked again.')}).catch(e=>toast(e.message));return}
      if(d.disc)return pwFind(d.disc);
      if(d.reset){if(pwArm(d.reset))pwReset(d.reset);return}
      if(d.used){const [shop,ean]=d.used.split('|');return pwLink(shop,ean,{url:'',used:true},'Unpaired. That page is skipped from now on.')}
      if(d.add&&row){const url=b.parentElement.querySelector('input').value.trim();if(!url)return toast('Paste the link to the product page first.');const free=row.eans.find(e=>!S.pw.st.links?.[d.add+'|'+e])||(row.virtual?row.newId:row.eans[0]);return pwLink(d.add,free,{url,name:row.virtual?row.name:undefined},'Saved.')}
      if(d.none&&row)return pwLink(d.none,row.eans[0]||row.newId,{none:true});
      if(d.unnone&&row){const e=row.eans.find(e=>S.pw.st.links?.[d.unnone+'|'+e]?.none);return pwLink(d.unnone,e,{url:''})}
      if(d.rm){const [shop,ean]=d.rm.split('|');return pwLink(shop,ean,{url:''})}
      const c=S.pw.view?.cands?.[+(d.pair??d.dismiss??d.track)];if(!c)return;
      if(d.track!=null){const id=c.ean&&/^\d{8,14}$/.test(c.ean)?c.ean:pwXid(pwSig(c.name)||pwClean(c.name),pwRom(c.name));return pwPost({op:'links',items:[{shop:c.shop,ean:id,url:c.url,name:pwClean(c.name),src:'new'}]}).then(()=>{toast('Added as its own product.');renderPW();pwBadge()}).catch(e=>toast(e.message))}
      if(d.pair!=null){const key=$(`#pwCand select[data-ci="${d.pair}"]`).value;const row2=r.find(x=>x.key===key);if(!row2)return toast('Choose which of our products this page sells.');const g=pwGuess(c,[row2]);return pwLink(c.shop,(g?.r&&g.ean)||row2.eans.find(e=>!S.pw.st.links?.[c.shop+'|'+e])||row2.eans[0]||row2.newId,{url:c.url,name:row2.virtual?row2.name:undefined},'Paired.')}
      if(d.dismiss!=null){pwPost({op:'dismiss',shop:c.shop,url:c.url}).then(renderPW).catch(e=>toast(e.message))}
      return}
    if(t.closest('input,select,button,.pwdet'))return;
    const tr=t.closest('[data-open]');if(tr){S.pw.open=S.pw.open===tr.dataset.open?null:tr.dataset.open;renderPW();if(S.pw.open)document.querySelector('#pwTable tr.open')?.scrollIntoView({block:'nearest'})}});
  panel.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('.pwadd input'))e.target.parentElement.querySelector('[data-add]').click()});
})();

function renderManual(){
  const M=S.man;const lastW=S.weeks[S.weeks.length-1];if(!M.w)M.w=hasDraft()?S.batchWeek:(lastW&&lastW>=lastDoneWeek()?lastW:lastDoneWeek());
  $('#mPartner').innerHTML=PIDS.map(p=>`<option${p===M.p?' selected':''}>${esc(p)}</option>`).join('');
  const ws=[...new Set([...S.weeks.slice(-10),M.w,S.batchWeek,lastDoneWeek(),nextW(lastDoneWeek())].filter(Boolean))].sort((a,b)=>a-b);
  $('#mWeek').innerHTML=ws.map(w=>`<option value="${w}"${w===M.w?' selected':''}>${wkL(w)} · ${wkRange(w)}</option>`).join('');
  const dist=PBY[M.p].kind==='dist';const from=backW(M.w,8);const seen=new Map();
  for(const f of S.facts.values()){if(f.p!==M.p||f.w>M.w||f.w<from)continue;const o=seen.get(f.ean)||{u:0,last:null};o.u+=(dist?f.st:f.so)||0;if(f.w<M.w&&(!o.last||f.w>o.last.w))o.last=f;seen.set(f.ean,o)}
  for(const e of M.extra[M.p]||[])if(!seen.has(e))seen.set(e,{u:-1,last:null});
  const rows=[...seen].filter(([e])=>S.products.has(e)).sort((a,b)=>b[1].u-a[1].u);
  const cur=(e,k)=>{const m=(S.draft?.manual||[]).find(x=>x.p===M.p&&x.w===M.w&&x.ean===e);if(m)return m[k];const f=S.facts.get(M.p+'|'+M.w+'|'+e);if(!f)return null;return k==='so'?(dist?f.st:f.so):f.inv};
  $('#manGrid').innerHTML=rows.length?`<table class="tbl"><thead><tr><th>Product</th><th>Last report</th><th class="r">Sell-out</th><th class="r">Stock</th></tr></thead><tbody>${rows.map(([e,o])=>{const p=S.products.get(e);const l=o.last;const so=cur(e,'so'),inv=cur(e,'inv');
    return `<tr data-e="${esc(e)}"><td class="nm"><b>${esc(p.display)}</b><small>${esc(e)}</small></td><td class="muted" style="white-space:nowrap">${l?`${esc(wkL(l.w))}: ${fmt((dist?l.st:l.so)||0)} sold · ${fmt(l.inv||0)} stock`:'–'}</td><td class="r"><input class="gin" data-k="so" type="number" inputmode="numeric" value="${so??''}" aria-label="Sell-out"></td><td class="r"><input class="gin" data-k="inv" type="number" inputmode="numeric" value="${inv??''}" aria-label="Stock"></td></tr>`}).join('')}</tbody></table>`:'<div class="empty" style="min-height:60px">No products reported by this partner in the last weeks. Add them below.</div>';
}
function showShot(file){const box=$('#shot');const u=URL.createObjectURL(file);box.innerHTML=`<img src="${u}" alt="Partner screenshot">`;$('#manBox').open=true}

/* ================= drawer ================= */
// Master: this colour. Basic: every colour of the same model and storage added together.
function openDrawer(ean){
  const p=S.products.get(ean);if(!p)return;S.dwEan=ean;
  const g=S.basic.get(ean);const eans=basic()&&g?[...S.basic].filter(([,x])=>x.key===g.key).map(([e])=>e):[ean];const eset=new Set(eans);
  document.querySelectorAll('#dwView button').forEach(b=>b.classList.toggle('on',b.dataset.view===(basic()?'basic':'master')));
  $('#dwTitle').textContent=basic()&&g?g.name:p.display;
  $('#dwMeta').textContent=basic()&&eans.length>1?`${p.type} · ${p.series} · ${eans.length} colours added together: ${eans.map(e=>S.products.get(e)?.display.replace(g.name,'').trim()||e).join(', ')}`
    :`${p.type} · ${p.series} · ${p.ean.startsWith('x:')?'unpaired name':'EAN '+p.ean}${p.model?' · '+p.model:''}${basic()?' · the only colour':''}`;
  const f=[...S.facts.values()].filter(x=>eset.has(x.ean));const W=S.weeks.filter(w=>w<=S.f.to).slice(-16);const w0=S.f.to;
  const so=(w,pp)=>sum(f.filter(x=>x.w===w&&(!pp||x.p===pp)&&PBY[x.p].kind!=='dist').map(x=>x.so));
  const rr=sum(lastN(w0).map(w=>so(w)))/rrN();const stock=sum(f.filter(x=>x.w===w0).map(x=>x.inv));
  const W6=W.slice(-6);const dCell=(st,r)=>{const d=dos(st,r);return d==null?'<span class="muted">–</span>':d===Infinity?'<span class="muted">no sales</span>':`<span style="color:${d<S.set.low?STAT.crit:d>S.set.high?STAT.ser:STAT.good}">${fmt(d)}</span>`};
  const promos=S.promos.filter(pr=>pr.eans.some(e=>eset.has(e)));const parts=PIDS.filter(id=>f.some(x=>x.p===id));const d=dos(stock,rr);const rrpE=eans.find(e=>S.rrp.has(e))||ean;
  $('#dwBody').innerHTML=`<div class="facts"><div><b>${fmt(so(w0))}</b><span>sell-out ${esc(wkL(w0))}</span></div><div><b>${fmt(rr,1)}</b><span>${rrN()}-week runrate</span></div><div><b>${fmt(stock)}</b><span>channel stock</span></div><div><b>${d==null?'–':d===Infinity?'no sales':fmt(d)}</b><span>days of stock</span></div></div>
   ${(()=>{const o=S.rrp.get(rrpE);if(!o)return '<p class="note" style="margin:-4px 0 14px">No official price found for this product.</p>';return `<p class="note" style="margin:-4px 0 14px">RRP <b>${fmt(o.rrp)} Kč</b>${o.src==='oppo.com'?` on <a href="${esc(o.url)}" target="_blank" rel="noopener">oppo.com</a>${o.price!=null&&o.price<o.rrp?`, selling there for ${fmt(o.price)} Kč${o.promoCode?' with code '+esc(o.promoCode):''}`:''}${o.soldOut?' (sold out there)':''}${o.plan?` · promotion plan says ${fmt(o.plan)} Kč`:''}`:' from the promotion plan (Standard RRP)'}${rr?` · a week at this pace is worth <b>${fmtK(rr*o.rrp)} Kč</b>`:''}</p>`})()}
   <h3>Weekly sell-out by partner</h3><div class="chart" style="height:250px"><div class="ch" id="chDw"></div></div>
   <h3>Channel stock</h3><div class="chart" style="height:170px"><div class="ch" id="chDw2"></div></div>
   <h3>By partner, last 6 weeks</h3><p class="note" style="margin:-4px 0 8px">Days of stock = the partner's stock ÷ its ${rrN()}-week runrate × 7 (distributors: sell-through). The total adds up the retail sell-out; its stock includes the distributors.</p><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Partner</th>${W6.map(w=>`<th class="r">${esc(wkL(w))}</th>`).join('')}<th class="r">Days of stock</th><th class="r">Stock</th></tr></thead><tbody>${parts.map(id=>{const dist=PBY[id].kind==='dist';const flow=w=>{const x=f.filter(y=>y.p===id&&y.w===w);return x.length?sum(x.map(y=>(dist?y.st:y.so)||0)):null};const st=sum(f.filter(x=>x.p===id&&x.w===w0).map(x=>x.inv||0));const prr=sum(lastN(w0).map(w=>flow(w)||0))/rrN();
     return `<tr><td><span class="sw2" style="background:${pColor(id)}"></span>${esc(id)}${dist?' <span class="muted">(sell-through)</span>':''}</td>${W6.map(w=>{const v=flow(w);return `<td class="r">${v==null?'<span class="muted">–</span>':fmt(v)}</td>`}).join('')}<td class="r">${dCell(st,prr)}</td><td class="r">${fmt(st)}</td></tr>`}).join('')}<tr class="tot"><td><b>Total</b> <span class="muted">(sell-out)</span></td>${W6.map(w=>`<td class="r"><b>${fmt(so(w))}</b></td>`).join('')}<td class="r"><b>${dCell(stock,rr)}</b></td><td class="r"><b>${fmt(stock)}</b></td></tr>${S.sp?(()=>{const x=spAt(eans,w0);
     return `<tr class="sp"><td><span class="sw2" style="background:${P.fg2}"></span>SP <span class="muted">(Depoto stock)</span></td>${W6.map(w=>{const v=spAt(eans,w);return `<td class="r muted" title="${v?'SP stock '+esc(v.day):'No warehouse reading for this week'}">${v?fmt(v.n):'–'}</td>`}).join('')}<td class="r"><span class="muted">–</span></td><td class="r" title="${x?'Reading of '+esc(x.day):'No warehouse reading for '+esc(wkL(w0))}">${x?fmt(x.n):'<span class="muted">–</span>'}</td></tr>`})():''}</tbody></table></div>${S.sp?`<p class="note" style="margin:6px 0 0">SP = our own stock in Depoto, B2C and B2B together, at the end of each week (weekly cells show stock, not sales). It's not part of the total.</p>`:''}
   ${promos.length?`<h3>Promotions</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Channel</th><th class="r">Local RRP</th><th class="r">Promo RRP</th><th class="r">SOA</th><th>Period</th></tr></thead><tbody>${promos.map(pr=>`<tr><td>${esc(pr.ch)}</td><td class="r">${fmt(pr.local)}</td><td class="r">${fmt(pr.promo)}</td><td class="r">${fmt(pr.soa)}</td><td>${esc(pr.period)}</td></tr>`).join('')}</tbody></table></div>`:''}`;
  $('#drawer').classList.add('on');$('#drawer').setAttribute('aria-hidden','false');
  requestAnimationFrame(()=>{const sp=SOP.filter(id=>f.some(x=>x.p===id&&x.so));
    if(sp.length)chart('chDw',{legend:{top:0,left:0,textStyle:{color:P.fg2,fontSize:11},itemWidth:9,itemHeight:9,icon:'roundRect'},grid:{left:4,right:6,top:32,bottom:4,containLabel:true},xAxis:{type:'category',data:W.map(wkL),...axisC()},yAxis:{type:'value',minInterval:1,...axisC()},tooltip:{trigger:'axis',axisPointer:{type:'shadow',shadowStyle:{color:'rgba(255,255,255,.04)'}}},series:sp.map(id=>({name:id,type:'bar',stack:'a',barMaxWidth:26,itemStyle:{color:pColor(id),borderColor:P.surface,borderWidth:1},data:W.map(w=>so(w,id))}))});else empty('chDw','No sell-out recorded.');
    const st=W.map(w=>sum(f.filter(x=>x.w===w).map(x=>x.inv)));
    if(sum(st))chart('chDw2',{grid:{left:4,right:6,top:8,bottom:4,containLabel:true},xAxis:{type:'category',data:W.map(wkL),...axisC()},yAxis:{type:'value',minInterval:1,...axisC()},tooltip:{trigger:'axis'},series:[{type:'line',data:st,symbolSize:6,smooth:.2,lineStyle:{width:2,color:P.accent},itemStyle:{color:P.accent},areaStyle:{color:'rgba(52,232,158,.10)'}}]});else empty('chDw2','No stock reported.')});
}
$('#dwView').onclick=e=>{const b=e.target.closest('[data-view]');if(!b)return;S.view=b.dataset.view;store('view',S.view);render();if(S.dwEan)openDrawer(S.dwEan)};
function closeDrawer(){$('#drawer').classList.remove('on');$('#drawer').setAttribute('aria-hidden','true')}

/* ================= search ================= */
let sugIdx=-1,sugItems=[];
function weekHits(raw){const q=norm(raw).replace(/^(week|tyden|tydnu|wk)\s*/,'');const out=[];
  let m=/^(\d{1,2})\.\s*(\d{1,2})\.?\s*(\d{4})?$/.exec(q);if(m){const y=m[3]?+m[3]:2000+MAINY;const d=new Date(y,+m[2]-1,+m[1]);const w=isoWeek(d);if(S.weeks.includes(w))out.push({w,why:`contains ${m[1]}.${m[2]}.`});else if(!m[3]){const w2=isoWeek(new Date(y-1,+m[2]-1,+m[1]));if(S.weeks.includes(w2))out.push({w:w2,why:`contains ${m[1]}.${m[2]}.${y-1}`})}return out}
  m=/^w?\s*(\d{1,2})(?:\s*[\/·.\- ]\s*(\d{2}|\d{4}))?$/.exec(q.replace(/^w\s+/,'w'));if(m){const n=+m[1],y=m[2]?(+m[2])%100:null;for(const w of [...S.weeks].reverse())if(w%100===n&&(y==null||Math.floor(w/100)===y))out.push({w,why:wkRange(w)})}
  m=/^(\d{2})w(\d{1,2})$/.exec(q);if(m){const w=(+m[1])*100+(+m[2]);if(S.weeks.includes(w))out.push({w,why:wkRange(w)})}
  return out}
function suggest(){
  const raw=$('#q').value.trim();const q=norm(raw);const box=$('#sugg');if(!q){box.style.display='none';sugItems=[];return}
  const t=q.split(' ');const prods=[];for(const p of S.products.values())if(!p.unmatched&&t.every(x=>p.hay.includes(x)))prods.push(p);
  const groups=[];const wk=weekHits(raw);
  let range=false;{const m=norm(raw).match(/^(?:26)?w?\s*(\d{1,2})\s*(?:-|–|to|az|do)\s*(?:26)?w?\s*(\d{1,2})$/);if(m){const y=Math.floor((S.f.to||S.weeks[S.weeks.length-1]||2600)/100)*100;let a=y+(+m[1]),b=y+(+m[2]);if(a>b)[a,b]=[b,a];
    if(S.weeks.includes(b)){const n=S.weeks.filter(w=>w>=a&&w<=b).length;if(n>1&&n<=26){range=true;groups.unshift(['Weeks',[{k:'wr',label:`Sum ${wkL(a)}–${wkL(b)}`,sub:`${n} weeks added together`,v:b,n}]])}}}}
  if(wk.length){const w0=S.f.to;groups.push(['Weeks',wk.slice(0,4).flatMap(({w,why},i)=>[{k:'w',label:`Show ${wkL(w)}`,sub:why,v:w},...(i===0&&w!==w0?[{k:'wc',label:`Compare ${wkL(w0)} with ${wkL(w)}`,sub:'opens Compare weeks',v:w}]:[])])])}
  const pts=PIDS.filter(id=>norm(id).includes(q)).map(id=>({k:'pt',label:id,sub:`show only ${id}`,v:id}));if(pts.length)groups.push(['Partners',pts]);
  const sers=[...new Set([...S.products.values()].map(p=>p.series))].filter(x=>norm(x).includes(q)).slice(0,4).map(x=>({k:'s',label:x,sub:'filter by this series',v:x}));if(sers.length)groups.push(['Series',sers]);
  if(prods.length)groups.push(['Products',prods.slice(0,7).map(p=>({k:'p',label:p.display,sub:`${p.type} · ${p.ean.startsWith('x:')?'unpaired':p.ean}`,v:p.ean}))]);
  const ord=S.orders.filter(o=>norm(o.no).includes(q)).slice(0,3).map(o=>({k:'o',label:o.no,sub:`e-shop order · ${o.date}`,v:o.no}));if(ord.length)groups.push(['E-shop orders',ord]);
  const head=range||(wk.length&&!prods.length)?[]:[{k:'all',label:`Filter every tab by “${raw}”`,sub:`${prods.length} product${prods.length===1?'':'s'} match`}];
  sugItems=[...head,...groups.flatMap(g=>g[1])];sugIdx=-1;let i=0;
  box.innerHTML=(head.length?`<button data-i="${i++}" role="option">${esc(head[0].label)}<small>${esc(head[0].sub)}</small></button>`:'')+groups.map(([h,items])=>`<div class="sh">${esc(h)}</div>`+items.map(s=>`<button data-i="${i++}" role="option">${esc(s.label)}<small>${esc(s.sub)}</small></button>`).join('')).join('')+(sugItems.length?'':'<div class="sh">Nothing found. Try a model (X10), an EAN, a partner, W45 or a date like 24.11.</div>');
  box.style.display='block';
}
function pick(i){const s=sugItems[i];if(!s)return;$('#sugg').style.display='none';
  if(s.k==='all'){S.f.q=$('#q').value.trim();render()}else if(s.k==='p')openDrawer(s.v);else if(s.k==='pt'){S.f.partners=new Set([s.v]);render()}else if(s.k==='s'){S.f.series=s.v;render()}
  else if(s.k==='wr'){S.f.span=s.n;setWeek(s.v)}else if(s.k==='w')setWeek(s.v);else if(s.k==='wc'){S.f.cmp='wk:'+s.v;setTab('compare')}else if(s.k==='o'){S.f.q=s.v;setTab('eshop')}
  if(s.k!=='all')$('#q').value=''}

/* ================= Excel in the classic runrates layout ================= */
// one Source-sheet row per partner, in the column order of the team's workbook
const SROW={'IRD':(f,n,e)=>[[n,e,f.st??0,f.inv??0,f.si??0]],'Setos':(f,n,e)=>[[n,e,f.inv??0,f.st??0]],'Alza':(f,n,e)=>[[null,e,n,f.so??0,f.inv??0,null,null,null]],'iSpace':(f,n,e)=>[[e,n,f.so??0]],'Mobil Pohotovost':(f,n)=>[...(f.inv!=null?[[n,f.inv,null,'Inventory']]:[]),...(f.so!=null?[[n,null,f.so,'Sell-Out']]:[])],'Hurá Mobil':(f,n,e)=>[[null,n,e,f.so??0,f.inv??0]],'Fast':(f,n,e)=>[[n,f.so??0,f.inv??0,e]],'O2':(f,n,e)=>[[e,n,f.inv??0,f.so??0]],'Orange':(f,n,e)=>[[e,n,f.inv??0,f.so??0]],'OPPO E-shop':(f,n,e)=>[[e,n,f.so??null,f.rev??null,f.ord??null,f.inv??null]]};
function loadScript(src,ready=()=>window.ExcelJS){return new Promise((res,rej)=>{if(ready())return res();const s=document.createElement('script');s.src=src;s.onload=res;s.onerror=()=>rej(new Error('Could not load '+src));document.head.appendChild(s)})}
function download(name,blob){const u=URL.createObjectURL(blob);const a=document.createElement('a');a.href=u;a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(u);a.remove()},4000)}
// The team's own Runrates workbook as the layout: the dashboard only adds the weeks it is missing to the
// partner Source sheets; PSI Data, DOS sheets and Mapping recalculate from them in Excel as before.
async function templateBytes(){
  if(S.draft?.master?.buf)return new Uint8Array(S.draft.master.buf);
  if(!S.meta?.template)return null;if(S.tplCache&&S.tplCache.at===S.meta.template.at)return S.tplCache.bytes;
  const r=await fetch('/api/runrates?what=template',{cache:'no-store'});if(r.status!==200)return null;
  const bytes=new Uint8Array(await r.arrayBuffer());S.tplCache={at:S.meta.template.at,bytes};return bytes}
async function buildFromTemplate(bytes){
  await loadScript('/vendor/fflate.min.js',()=>window.fflate);await loadScript('/xlsx-patch.js',()=>window.XlsxPatch);
  const X=XlsxPatch.open(bytes);const plan=[];const report={weeks:[],unknown:new Map()};const mpName={};
  const mapT=XlsxPatch.read(X,'Mapping');const known=new Set();if(mapT){const h=mapT.header.map(norm);const ip=h.indexOf('partner'),ie=h.indexOf('ean'),im=h.indexOf('mobil nazev');for(const r of mapT.rows){const pt=String(r[ip]||'').trim(),e=eanOf(r[ie]);known.add(pt+'|'+e);if(im>=0&&r[im]&&e)mpName[e]=String(r[im]).trim()}}
  const FLDS={dist:['st','inv','si'],other:['so','inv']};
  for(const P of PARTNERS){
    const T=XlsxPatch.read(X,P.sheet);if(!T||!SROW[P.id])continue;const hdr=T.header.map(norm);const wc=hdr.indexOf('week');if(wc<0)continue;
    const ix={};for(const [k,re] of Object.entries(SRC[P.id]||{})){const i=hdr.findIndex(c=>c&&re.test(c));if(i>=0)ix[k]=i}
    const keyOf=r=>{const nm=String(r[ix.name]??'').trim();let e=ix.ean!=null?eanOf(r[ix.ean]):'';if(!e&&P.id==='Mobil Pohotovost')e=S.mpMap[norm(nm)]||'';return {e,nm}};
    const tW=new Map(),nameBy={};
    for(const r of T.rows){const code=String(r[wc]??'').trim();if(!code)continue;const {e,nm}=keyOf(r);if(!e)continue;if(nm)nameBy[e]=nm;
      let m=tW.get(code);if(!m)tW.set(code,m=new Map());const o=m.get(e)||{};
      if(P.id==='Mobil Pohotovost'){if(norm(r[ix.type]).startsWith('inv'))o.inv=(o.inv||0)+(num(r[ix.inv])||0);else o.so=(o.so||0)+(num(r[ix.so])||0)}
      else for(const f of ['si','st','so','inv'])if(ix[f]!=null)o[f]=(o[f]||0)+(num(r[ix[f]])||0);m.set(e,o)}
    const dW=new Map();for(const f of S.facts.values()){if(f.p!==P.id||f.w<2623)continue;let m=dW.get(f.w);if(!m)dW.set(f.w,m=new Map());m.set(f.ean,f)}
    const flds=PBY[P.id].kind==='dist'?FLDS.dist:FLDS.other;const same=(a,b)=>flds.every(k=>Math.abs((a?.[k]||0)-(b?.[k]||0))<0.001);
    const replace=[],rows=[];
    for(const [w,m] of [...dW].sort((a,b)=>a[0]-b[0])){const code=wkCode(w);const t=tW.get(code);
      if(t){const keys=new Set([...m.keys(),...t.keys()].filter(e=>/^\d+$/.test(e)));if([...keys].every(e=>same(m.get(e),t.get(e))))continue;replace.push(code)}
      for(const f of m.values()){if(!flds.some(k=>f[k]))continue;const p=S.products.get(f.ean)||{};const real=/^\d+$/.test(f.ean);const e=real?(T.types[ix.ean]==='n'?Number(f.ean):f.ean):null;
        const nm=(P.id==='Mobil Pohotovost'&&mpName[f.ean])||nameBy[f.ean]||p.name||f.ean.replace(/^x:/,'');
        for(const row of SROW[P.id](f,nm,e))rows.push([...row.slice(0,T.header.length-1),code].map((v,i)=>i===wc?v:v));
        if(real&&!known.has(P.id+'|'+f.ean))report.unknown.set(P.id+'|'+f.ean,`${P.id}: ${p.display||nm}`)}
      report.weeks.push(`${P.id} ${wkL(w)}${t?' (replaced)':''}`)}
    if(replace.length||rows.length)plan.push({name:P.sheet,weekCol:wc,replace,rows})}
  // SP (our Depoto stock) in PSI Data: Partner SP, Type_1 W/H, one row per EAN, stock in the week columns.
  // W/H and not INV, so the DOS sheets (they add up INV rows) keep counting channel stock only.
  if(S.sp&&X.sheets['PSI Data']){const T=XlsxPatch.read(X,'PSI Data');const xml=X.text(X.sheets['PSI Data']);
    const pre={};for(const m of xml.matchAll(/"(\d\d)"&amp;([A-Z]+)\$1/g))pre[m[1]]=(pre[m[1]]||0)+1;const yy=Object.entries(pre).sort((a,b)=>b[1]-a[1])[0]?.[0];
    const colY={};for(const m of xml.matchAll(/"(\d\d)"&amp;([A-Z]+)\$1/g))colY[m[2]]??=m[1];
    const wcols=[];T.header.forEach((h,i)=>{const m=/^W(\d{1,2})$/.exec(String(h).trim());const y=colY[XlsxPatch.colLet(i)]||yy;if(m&&y)wcols.push([i,(+y)*100+(+m[1])])});
    const eanC=T.header.findIndex(h=>/^ean/i.test(String(h).trim()));
    if(wcols.length&&eanC>5){const info=new Map();for(const r of T.rows){const e=eanOf(r[eanC]);if(e&&r[4]&&!info.has(e))info.set(e,{type:r[3],model:r[4]})}
      const rows=[];const eans=new Set();for(const [,w] of wcols){const x=spWeek(w);if(x)for(const e of Object.keys(x.q))eans.add(e)}
      for(const e of eans){if(!S.products.has(e))continue;const p=S.products.get(e);const i=info.get(e)||{};const cells=[];cells[0]='CZ';cells[1]='Warehouse';cells[2]='SP';cells[3]=i.type||p.type||'';cells[4]=i.model||p.model||p.display;cells[5]='W/H';
        let any=false;for(const [c,w] of wcols){const x=spWeek(w);if(x&&e in x.q){cells[c]=x.q[e];any=true}}if(!any)continue;cells[eanC]=Number(e);rows.push({key:'SP|'+e,cells})}
      plan.push({name:'PSI Data',upsert:true,firstRow:6,keyOf:v=>String(v[2]??'').trim()==='SP'&&String(v[5]??'').trim()==='W/H'?'SP|'+eanOf(v[eanC]):null,rows});report.sp=rows.length}}
  const out=XlsxPatch.write(X,plan);
  return {blob:new Blob([out],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),report};
}
async function buildExcel(){
  await loadScript('/vendor/exceljs.min.js');
  const keep=S.f;S.f={...S.f,partners:new Set(),cats:new Set(),series:'',q:''};eligible();
  try{
  const wb=new ExcelJS.Workbook();wb.creator='OPPO CZ sales room';wb.created=new Date();wb.calcProperties.fullCalcOnLoad=true;
  const W=S.weeks;const NW=W.length;const C0=4;const wi=new Map(W.map((w,i)=>[w,i]));
  const MON=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
  const monL=k=>{const m=wkMon(k),e=new Date(m.getTime()+6*864e5);const a=MON[m.getUTCMonth()],b=MON[e.getUTCMonth()];return a===b?a:a+'/'+b};
  const fill=c=>({type:'pattern',pattern:'solid',fgColor:{argb:c}});const HEAD=fill('FF0A6B3D'),BLOCK=fill('FFE8EFEA'),WHITE={color:{argb:'FFFFFFFF'},bold:true};
  const agg=new Map();const A0=()=>({si:Array(NW).fill(0),inv:Array(NW).fill(0),so:Array(NW).fill(0),st:Array(NW).fill(0),wh:Array(NW).fill(0)});
  for(const f of S.facts.values()){const i=wi.get(f.w);if(i==null)continue;let a=agg.get(f.ean);if(!a){a=A0();agg.set(f.ean,a)}
    if(PBY[f.p].kind==='dist'){a.si[i]+=f.si||0;a.st[i]+=f.st||0}else a.so[i]+=f.so||0;a.inv[i]+=f.inv||0}
  // SP (our Depoto stock) goes in the W/H Stock rows
  const spE=new Map();W.forEach((w,i)=>{const r=spWeek(w);if(!r)return;for(const [e,n] of Object.entries(r.q)){if(!S.products.has(e))continue;let a=agg.get(e);if(!a){a=A0();agg.set(e,a)}a.wh[i]+=n;let v=spE.get(e);if(!v)spE.set(e,v=Array(NW).fill(null));v[i]=n}});
  const L=c=>colL(c-1);const lastCol=C0+NW-1;
  const dosVal=(stock,so,i)=>{const s=so.slice(Math.max(0,i-3),i+1);const avg=sum(s)/s.length;return avg?stock[i]/avg*7:0};
  const ROWS=['Sell In','Stock','Sell-Out','Dos','Sell Through','W/H Stock'];
  for(const cat of CATS){
    const ws=wb.addWorksheet('DOS '+cat,{views:[{state:'frozen',xSplit:3,ySplit:3,topLeftCell:L(Math.max(C0,lastCol-11))+'4',activeCell:'A1'}]});
    ws.getColumn(1).width=5;ws.getColumn(2).width=34;ws.getColumn(3).width=9;for(let c=C0;c<=lastCol;c++)ws.getColumn(c).width=7.5;
    ws.getCell(1,2).value='Week';ws.getCell(1,3).value='Total';ws.getCell(3,2).value='Date';
    W.forEach((w,i)=>{const c=C0+i;ws.getCell(1,c).value=`W${w%100}`;ws.getCell(2,c).value=monL(w);const m=wkMon(w);const d=ws.getCell(3,c);d.value=new Date(Date.UTC(m.getUTCFullYear(),m.getUTCMonth(),m.getUTCDate()));d.numFmt='d.m.'});
    for(let c=1;c<=lastCol;c++){const h=ws.getCell(1,c);h.fill=HEAD;h.font=WHITE;h.alignment={horizontal:'center'};ws.getCell(2,c).font={color:{argb:'FF5B615B'},size:9};ws.getCell(2,c).alignment={horizontal:'center'};ws.getCell(3,c).font={color:{argb:'FF5B615B'},size:9};ws.getCell(3,c).alignment={horizontal:'center'}}
    const models=new Map();for(const p of S.products.values()){if(p.type!==cat||!agg.has(p.ean))continue;const k=p.model||p.display;if(!models.has(k))models.set(k,[]);models.get(k).push(p.ean)}
    const first=12;let r=first;const tot=A0();
    for(const [m,eans] of models){
      const d=A0();for(const e of eans){const a=agg.get(e);for(const k of Object.keys(d))a[k].forEach((v,i)=>{d[k][i]+=v;tot[k][i]+=v})}
      ws.getCell(r,1).value='OM';ws.getCell(r,2).value=m;for(let c=1;c<=lastCol;c++){ws.getCell(r,c).fill=BLOCK;ws.getCell(r,c).font={bold:true}}
      const map={'Sell In':d.si,'Stock':d.inv,'Sell-Out':d.so,'Sell Through':d.st,'W/H Stock':d.wh};
      ROWS.forEach((lbl,j)=>{const rr=r+1+j;ws.getCell(rr,2).value=lbl;
        if(map[lbl])map[lbl].forEach((v,i)=>{if(v||lbl==='Sell-Out')ws.getCell(rr,C0+i).value=v});
        if(lbl==='Dos')W.forEach((_,i)=>{const c=C0+i;const cell=ws.getCell(rr,c);cell.value={formula:`IFERROR(${L(c)}${r+2}/AVERAGE(${L(Math.max(C0,c-3))}${r+3}:${L(c)}${r+3})*7,0)`,result:Math.round(dosVal(d.inv,d.so,i)*10)/10};cell.numFmt='0';cell.font={color:{argb:'FF5B615B'}}});
        if(['Sell In','Sell-Out','Sell Through'].includes(lbl))ws.getCell(rr,3).value={formula:`SUM(${L(C0)}${rr}:${L(lastCol)}${rr})`,result:sum(map[lbl])}});
      r+=8}
    const lastRow=Math.max(r-1,first);
    ws.getCell(4,1).value='OM';ws.getCell(4,2).value='OPPO Total';for(let c=1;c<=lastCol;c++){ws.getCell(4,c).fill=fill('FFD3E6DA');ws.getCell(4,c).font={bold:true}}
    const tmap={'Sell In':tot.si,'Stock':tot.inv,'Sell-Out':tot.so,'Sell Through':tot.st,'W/H Stock':tot.wh};
    ROWS.forEach((lbl,j)=>{const rr=5+j;ws.getCell(rr,2).value=lbl;ws.getCell(rr,2).font={bold:true};
      W.forEach((_,i)=>{const c=C0+i;const cell=ws.getCell(rr,c);if(lbl==='Dos'){cell.value={formula:`IFERROR(${L(c)}6/AVERAGE(${L(Math.max(C0,c-3))}7:${L(c)}7)*7,0)`,result:Math.round(dosVal(tot.inv,tot.so,i)*10)/10};cell.numFmt='0'}else cell.value={formula:`SUMIF($B$${first}:$B$${lastRow},"${lbl}",${L(c)}$${first}:${L(c)}$${lastRow})`,result:tmap[lbl][i]};cell.font={bold:true}});
      if(['Sell In','Sell-Out','Sell Through'].includes(lbl))ws.getCell(rr,3).value={formula:`SUM(${L(C0)}${rr}:${L(lastCol)}${rr})`,result:sum(tmap[lbl])}});
    for(let rr=5;rr<=lastRow;rr++)for(let c=3;c<=lastCol;c++){const cell=ws.getCell(rr,c);if(!cell.numFmt||cell.numFmt==='General')cell.numFmt='#,##0'}
  }
  // runrates table
  const w0=keep.to;const rr=rrRows('model').filter(r=>sum(r.so)||r.stock).sort((a,b)=>CATS.indexOf(a.p.type)-CATS.indexOf(b.p.type)||b.rr-a.rr);const RW=rr[0]?.W||[];
  const sheet=(name,title,sub,cols,rows,xs=0)=>{const ws=wb.addWorksheet(name,{views:[{state:'frozen',ySplit:4,xSplit:xs}]});ws.getCell('A1').value=title;ws.getCell('A1').font={bold:true,size:14};ws.getCell('A2').value=sub;ws.getCell('A2').font={color:{argb:'FF5B615B'}};
    const hr=ws.getRow(4);cols.forEach((c,i)=>{const cell=hr.getCell(i+1);cell.value=c.l;cell.fill=HEAD;cell.font=WHITE;cell.alignment={vertical:'middle',horizontal:c.num?'right':'left',wrapText:true};ws.getColumn(i+1).width=c.w||(c.num?10:18);if(c.fmt)ws.getColumn(i+1).numFmt=c.fmt});hr.height=30;
    rows.forEach((r,ri)=>{const row=ws.getRow(5+ri);cols.forEach((c,i)=>{let v=c.v(r);if(v===Infinity||(typeof v==='number'&&!isFinite(v)))v=null;row.getCell(i+1).value=v;if(c.fill){const f=c.fill(r);if(f)row.getCell(i+1).fill=fill(f)}})});
    ws.autoFilter={from:{row:4,column:1},to:{row:4+rows.length,column:cols.length}};return ws};
  const dfill=r=>r.dos==null?null:r.dos===Infinity||r.dos>S.set.high?'FFFDEADF':r.dos<S.set.low?'FFFDE3E3':'FFDFF4E3';
  sheet(`Runrates ${wkCode(w0)}`,`OPPO CZ runrates as of ${wkL(w0)} (${wkRange(w0)})`,`Runrate = average weekly sell-out ${wkL(RW[4])}-${wkL(RW[7])}. Stock = partner stock reported in ${wkL(w0)}. Days of stock = stock / runrate x 7.`,
   [{l:'Category',v:r=>r.p.type,w:10},{l:'Series',v:r=>r.series,w:18},{l:'Model',v:r=>r.p.display,w:46},{l:'EAN',v:r=>r.p.ean.startsWith('x:')?'':r.p.ean,w:15},...RW.map((w,i)=>({l:'SO '+wkL(w),num:1,v:r=>r.so[i]})),{l:'Runrate / wk',num:1,v:r=>Math.round(r.rr*10)/10,fmt:'0.0',w:11},{l:'vs prev 4 wks',num:1,v:r=>r.chg==null?null:r.chg/100,fmt:'0%',w:11},{l:'Channel stock',num:1,v:r=>r.stock,w:11},{l:'Distributor stock',num:1,v:r=>r.invD,w:11},{l:'Retail stock',num:1,v:r=>r.invR,w:11},{l:'Days of stock',num:1,v:r=>r.dos==null?null:Math.round(r.dos),fill:dfill,w:10}],rr,3);
  // PSI data
  const psi=wb.addWorksheet('PSI Data',{views:[{state:'frozen',xSplit:6,ySplit:5}]});
  ['Country','Type','Partner','Product type','Model','Type_1'].forEach((h,i)=>{const c=psi.getCell(5,i+1);c.value=h;c.fill=HEAD;c.font=WHITE});W.forEach((w,i)=>{const c=psi.getCell(1,7+i);c.value=`W${w%100}`;c.fill=HEAD;c.font=WHITE;psi.getCell(2,7+i).value=monL(w)});psi.getCell(5,7+NW).value='EAN';
  psi.getColumn(3).width=16;psi.getColumn(5).width=40;let pr=6;
  for(const pid of PIDS){const kind=PBY[pid].kind;const byE=new Map();for(const f of S.facts.values())if(f.p===pid&&wi.has(f.w)){let a=byE.get(f.ean);if(!a){a={si:Array(NW).fill(null),inv:Array(NW).fill(null),so:Array(NW).fill(null)};byE.set(f.ean,a)}const i=wi.get(f.w);if(f.si!=null)a.si[i]=f.si;if(f.inv!=null)a.inv[i]=f.inv;const s=kind==='dist'?f.st:f.so;if(s!=null)a.so[i]=s}
    for(const [ean,a] of byE){const p=S.products.get(ean)||{};const lab=[['SI',a.si],['INV',a.inv],[kind==='dist'?'ST':'SO',a.so],['DOS',a.inv.map((v,i)=>{const s=a.so.slice(Math.max(0,i-3),i+1).map(x=>x||0);const av=sum(s)/s.length;return v&&av?Math.round(v/av*7*10)/10:null})]];
      for(const [t,vals] of lab){const row=psi.getRow(pr++);row.values=['CZ',KINDL[kind],pid,p.type||'',p.model||p.display||ean,t,...vals.map(v=>v==null?null:v),ean.startsWith('x:')?null:ean]}}}
  for(const [ean,v] of spE){const p=S.products.get(ean)||{};psi.getRow(pr++).values=['CZ','Warehouse','SP',p.type||'',p.model||p.display||ean,'W/H',...v,ean]}
  psi.autoFilter={from:{row:5,column:1},to:{row:pr-1,column:6}};
  // weekly totals
  const T=W.filter(w=>w<=w0).map(w=>{const t=totals(w);const by={};each(f=>{if(f.w===w)by[f.p]=(by[f.p]||0)+(PBY[f.p].kind==='dist'?f.st||0:f.so||0)});return {w,t,by}});T.forEach((x,i)=>{x.rr=sum(T.slice(Math.max(0,i-3),i+1).map(y=>y.t.so))/4});
  sheet('Weekly totals','Weekly totals, all partners','Sell-out = retail, operators and e-shop. Sell-through = IRD + Setos to resellers.',[{l:'Week',v:x=>wkCode(x.w),w:9},{l:'Dates',v:x=>wkRange(x.w),w:18},...SOP.map(p=>({l:p,num:1,v:x=>x.by[p]||0,w:11})),{l:'Total sell-out',num:1,v:x=>x.t.so,w:11},{l:'IRD sell-through',num:1,v:x=>x.by.IRD||0,w:11},{l:'Setos sell-through',num:1,v:x=>x.by.Setos||0,w:11},{l:'IRD sell-in',num:1,v:x=>x.t.si,w:10},{l:'Distributor stock',num:1,v:x=>x.t.invD,w:11},{l:'Retail stock',num:1,v:x=>x.t.invR,w:11},{l:'Days of stock',num:1,v:x=>x.rr?Math.round((x.t.invD+x.t.invR)/x.rr*7):null,w:10}],T.slice().reverse(),2);
  // source sheets in each partner's own column layout
  const HDR={'IRD':['Model','PartNo2','Total sell-out','Stock','Delivery','Week'],'Setos':['Popis','EAN','Inventory','SO','Week'],'Alza':['Produktové číslo','EAN','Produkt - název','SO Total','Stock','SO CZ','SO SK','SO HU','Week'],'iSpace':['EAN','PopisZB','SO','Week'],'Mobil Pohotovost':['Model','INV','SO','Type','Week'],'Hurá Mobil':['Product','Description','EAN','Sellout','Onstock PHA','Week'],'Fast':['Krátky text zboží','SO','Inventory','EAN','Week'],'O2':['EAN','Model','INV','SO','Week'],'Orange':['EAN','Model','INV','SO','Week'],'OPPO E-shop':['EAN','Model','SO','Revenue CZK incl VAT','Orders','Stock','Week']};
  const ROW=SROW;
  for(const P2 of PARTNERS){const fs=[...S.facts.values()].filter(f=>f.p===P2.id&&f.w>=2623).sort((a,b)=>a.w-b.w);if(!fs.length)continue;const ws=wb.addWorksheet(P2.sheet.slice(0,31));ws.addRow(HDR[P2.id]);ws.getRow(1).eachCell(c=>{c.fill=HEAD;c.font=WHITE});
    for(const f of fs){const p=S.products.get(f.ean)||{};const e=f.ean.startsWith('x:')?null:f.ean;for(const row of ROW[P2.id](f,p.name||p.display||f.ean,e))ws.addRow([...row,wkCode(f.w)])}ws.columns.forEach((c,i)=>c.width=i===0||i===1||i===2?28:11);ws.views=[{state:'frozen',ySplit:1}]}
  // mapping + e-shop orders
  const mp=wb.addWorksheet('Mapping');mp.addRow(['Partner','Product type','Model','EAN','Name','RRP (CZK)','RRP source']);mp.getRow(1).eachCell(c=>{c.fill=HEAD;c.font=WHITE});const seen=new Set();
  for(const f of S.facts.values()){const k=f.p+'|'+f.ean;if(seen.has(k))continue;seen.add(k);const p=S.products.get(f.ean)||{};const o=S.rrp.get(f.ean);mp.addRow([f.p,p.type,p.model||'',f.ean.startsWith('x:')?'':f.ean,p.name||'',o?.rrp??null,o?o.src:''])}mp.columns.forEach((c,i)=>c.width=[16,10,30,15,50,11,16][i]);mp.getColumn(6).numFmt='#,##0';
  if(S.orders.length)sheet('E-shop orders','E-shop orders','No customer names, e-mails, phones or addresses. Orders marked "no" are not counted in sell-out.',[{l:'Date',v:o=>o.date,w:11},{l:'Week',v:o=>o.w?wkCode(o.w):'',w:8},{l:'Order',v:o=>o.no,w:24},{l:'Status',v:o=>o.status,w:11},{l:'Counted',v:o=>o.valid?'yes':'no: '+o.why,w:20},{l:'Items',v:o=>o.items.map(i=>`${i.qty}x ${i.name}`).join('; '),w:60},{l:'Paid CZK',num:1,v:o=>o.paid,w:11},{l:'Discount CZK',num:1,v:o=>o.disc,w:11},{l:'Payment',v:o=>o.pay,w:18},{l:'Province',v:o=>o.prov,w:18}],[...S.orders].sort((a,b)=>b.date.localeCompare(a.date)));
  const buf=await wb.xlsx.writeBuffer();return new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  }finally{S.f=keep;eligible()}
}

/* ================= server ================= */
const gzip=async s=>new Uint8Array(await new Response(new Blob([s]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
const gunzip=async b=>new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
async function loadBase(){
  S.storeError=null;
  const m=await fetch('/api/runrates?what=meta',{cache:'no-store',credentials:'same-origin'});
  if(m.status===401){location.href='/login?next=/';throw new Error('auth')}
  if(!m.ok){let e='The data could not be loaded.';try{e=(await m.json()).error||e}catch(x){}S.storeError=e;S.meta=null;S.base=null;return}
  S.meta=await m.json();
  if(!S.meta.version){S.base=null;return}
  const r=await fetch('/api/runrates',{cache:'no-store',credentials:'same-origin'});
  if(r.status===204){S.base=null;return}
  if(!r.ok)throw new Error('Data request failed ('+r.status+')');
  S.base=JSON.parse(await gunzip(await r.arrayBuffer()));
}
function summaryText(){
  const D=S.draft;if(!D)return '';const parts=[];
  const byW={};for(const c of S.changes){(byW[c.w]=byW[c.w]||[]).push(c.p==='Mobil Pohotovost'?'MP':c.p==='OPPO E-shop'?'e-shop':c.p)}
  for(const [w,ps] of Object.entries(byW))parts.push(`${wkL(+w)}: ${ps.join(', ')}`);
  if(D.master)parts.unshift('History from '+D.master.name);if(S.promos.length&&D.files.some(f=>f.det?.kind==='promo'))parts.push('promo plan');
  if(Object.keys(D.aliases).length)parts.push(`${Object.keys(D.aliases).length} pairing(s)`);if(D.settings)parts.push('cleaning rules');
  for(const e of D.edits||[])parts.unshift(editLabel(e));
  return parts.join(' · ').slice(0,580);
}
async function publish(){
  const by=$('#uName').value.trim();if(!by){setTab('data');$('#uName').focus();return toast('Fill in your name first')}
  const key=$('#uKey').value;if(S.meta?.uploadKeyRequired&&!key){setTab('data');$('#uKey').focus();return toast('Enter the upload password')}
  store('name',by);if(key)store('ukey',key);
  const btns=[$('#pubBtn'),$('#bnPublish')];btns.forEach(b=>b.disabled=true);$('#pubMsg').textContent='Publishing…';
  try{
    const snap=snapshot();const body=await gzip(JSON.stringify(snap));
    const res=await fetch('/api/runrates',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/octet-stream','x-base-version':S.meta?.version||'','x-by':encodeURIComponent(by),'x-upload-key':key,'x-summary':encodeURIComponent(summaryText())},body});
    if(res.status===409){await loadBase();process();render();toast('Someone published an update a moment ago. Their data is now under your files; check the preview and publish again.',7000);return}
    if(res.status===401){location.href='/login?next=/';return}
    const out=await res.json().catch(()=>({}));
    if(!res.ok){toast(out.error||('Publishing failed ('+res.status+')'),6000);return}
    S.meta=out;const mb=S.draft?.master?.buf,mn=S.draft?.master?.name;S.base=snap;S.draft=null;S.f.autoTo=true;process();render();toast('Published. Everyone now sees the new data.');
    if(mb){try{const t=await fetch('/api/runrates?op=template',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/octet-stream','x-by':encodeURIComponent(by),'x-name':encodeURIComponent(mn||'Runrates.xlsx'),'x-upload-key':key},body:mb});const j=await t.json().catch(()=>({}));if(t.ok){S.meta=j;S.tplCache=null;render()}else toast('Published, but the workbook could not be kept as the Excel layout: '+(j.error||t.status),8000)}catch(e){toast('Published, but the workbook could not be kept as the Excel layout.',8000)}}
  }catch(e){console.error(e);toast('Publishing failed: '+(e.message||e),6000)}
  finally{btns.forEach(b=>b.disabled=false);$('#pubMsg').textContent=''}
}
async function restore(v){
  const h=(S.meta?.history||[]).find(x=>x.version===v);if(!h)return;
  if(!confirm(`Make the version from ${new Date(h.at).toLocaleString('en-GB')} (${h.by}) current again? It is published as a new version, so this can be undone too.`))return;
  const by=$('#uName').value.trim()||load('name','');if(!by){setTab('data');$('#uName').focus();return toast('Fill in your name first')}
  const key=$('#uKey').value||load('ukey','');
  const res=await fetch('/api/runrates?op=restore&v='+encodeURIComponent(v),{method:'POST',credentials:'same-origin',headers:{'x-base-version':S.meta?.version||'','x-by':encodeURIComponent(by),'x-upload-key':key}});
  const out=await res.json().catch(()=>({}));
  if(!res.ok){toast(res.status===409?'Someone published in the meantime. Reload and try again.':(out.error||'Restore failed'),6000);return}
  await loadBase();S.draft=null;process();render();toast('Version restored')
}

/* ================= column mapper ================= */
function openMapper(rec){
  const sheets=Object.keys(rec.sheets);let sh=sheets[0];
  const draw=()=>{const a=rec.sheets[sh]||[];const hr=Math.max(0,a.findIndex(r=>r&&r.filter(v=>v!=null&&v!=='').length>=2));const hdr=(a[hr]||[]).map((v,i)=>[i,v==null?colL(i):String(v)]);
    const sel=(id,label,guess)=>`<label class="f">${label}<select id="${id}"><option value="">—</option>${hdr.map(([i,v])=>`<option value="${i}"${guess(norm(v))?' selected':''}>${esc(v)}</option>`).join('')}</select></label>`;
    $('#mapperIn').innerHTML=`<h2 style="font-family:var(--display);font-size:24px;margin:0 0 6px">Map columns · ${esc(rec.name)}</h2><p class="muted" style="margin:0 0 14px">Say what each column holds. It is remembered for every file with the same header row.</p>
     <div class="row2"><label class="f">Sheet<select id="mpSheet">${sheets.map(s=>`<option${s===sh?' selected':''}>${esc(s)}</option>`).join('')}</select></label><label class="f">Partner<select id="mpPartner">${PIDS.map(p=>`<option${/alza/i.test(rec.name)&&p==='Alza'?' selected':''}>${esc(p)}</option>`).join('')}</select></label>
     ${sel('mpEan','EAN column',v=>/ean|barcode|carovy kod/.test(v))}${sel('mpName','Product name column',v=>/nazev|name|model|popis|produkt|description/.test(v))}${sel('mpSo','Sell-out / sold units',v=>/\bso\b|sell|prodej|prodano|sold/.test(v))}${sel('mpInv','Stock units',v=>/stock|sklad|inv/.test(v))}</div>
     <p class="note">Header row ${hr+1}. First rows: ${esc(a.slice(hr+1,hr+3).map(r=>(r||[]).filter(v=>v!=null).slice(0,5).join(' | ')).join('  ·  '))}</p>
     <p style="display:flex;gap:8px;justify-content:flex-end;margin:16px 0 0"><button class="btn" id="mpCancel">Cancel</button><button class="btn pri" id="mpOk">Use this mapping</button></p>`;
    $('#mpSheet').onchange=e=>{sh=e.target.value;draw()};$('#mpCancel').onclick=()=>$('#mapper').classList.remove('on');
    $('#mpOk').onclick=()=>{const m={partner:$('#mpPartner').value,row:hr,ean:$('#mpEan').value,name:$('#mpName').value,so:$('#mpSo').value,inv:$('#mpInv').value};if(m.name===''&&m.ean==='')return toast('Pick at least the name or the EAN column');
      draft().mappers[sig(a)]=m;rec.det={kind:'generic',label:`${m.partner} (column mapping)`,map:{...m,sheet:sh}};$('#mapper').classList.remove('on');process();render()}};
  draw();$('#mapper').classList.add('on');
}

/* ================= events ================= */
function setTab(t){S.tab=t;render();if(!S.facts.size)try{history.replaceState(null,'','#'+t)}catch(e){}window.scrollTo({top:0})}
async function handleFiles(fl){let arr=[...fl];const img=arr.find(f=>/^image\//.test(f.type));if(img){setTab('data');showShot(img)}arr=arr.filter(f=>!/^image\//.test(f.type));if(!arr.length)return;setTab('data');
  for(const f of arr){$('#pubMsg').textContent=`Reading ${f.name}…`;$('#uplActions').hidden=false;await tick();try{const r=await ingest(f);if(r)draft().files.push(r)}catch(e){console.error(e);draft().files.push({id:uid(),name:f.name,error:String(e.message||e),sheets:{}})}}
  $('#pubMsg').textContent='';process();render();
  const un=S.files.filter(f=>f.det?.kind==='unknown').length;if(un||S.unm.length)toast(`${un?un+' file(s) not recognised. ':''}${S.unm.length?S.unm.length+' name(s) to pair. ':''}See below.`,5000);else toast('Files cleaned. Check the preview, then publish.')}
$('#drop').onclick=()=>$('#fileIn').click();$('#drop').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();$('#fileIn').click()}};
$('#fileIn').onchange=e=>{handleFiles(e.target.files);e.target.value=''};
document.addEventListener('dragover',e=>{e.preventDefault();$('#drop').classList.add('over')});
document.addEventListener('dragleave',e=>{if(!e.relatedTarget)$('#drop').classList.remove('over')});
document.addEventListener('drop',e=>{e.preventDefault();$('#drop').classList.remove('over');if(e.dataTransfer?.files?.length)handleFiles(e.dataTransfer.files)});
$('#tabs').onclick=e=>{const a=e.target.closest('a[data-t]');if(a){e.preventDefault();setTab(a.dataset.t)}};
$('#filters').onclick=e=>{const b=e.target.closest('button');if(!b)return;const d=b.dataset;if(d.view){S.view=d.view;store('view',S.view);render();return}if(d.p)togglePartner(d.p,false);else if(d.pall){S.f.partners=allOrNone(S.f.partners);render()}else if(d.call){S.f.cats=allOrNone(S.f.cats);render()}else if(d.c){toggleIn(S.f.cats,CATS,d.c);render()}else if(d.r!=null){S.f.range=+d.r;render()}else if(b.id==='fQ'){S.f.q='';render()}else if(b.id==='fReset'){S.f.partners.clear();S.f.cats.clear();S.f.series='';S.f.q='';$('#q').value='';render()}};
$('#filters').onchange=e=>{if(e.target.id==='fSeries'){S.f.series=e.target.value;render()}};
$('#wSel').onchange=e=>setWeek(+e.target.value);$('#wFrom').onchange=e=>{S.f.span=+e.target.value||1;render()};$('#wPrev').onclick=()=>stepWeek(-1);$('#wNext').onclick=()=>stepWeek(1);$('#cSel').onchange=e=>{S.f.cmp=e.target.value;render()};
$('#fAct').onclick=e=>{if(e.target.closest('[data-reset]')){S.f.partners.clear();S.f.cats.clear();S.f.series='';S.f.q='';$('#q').value='';render()}};
$('#linkBtn').onclick=async()=>{writeHash();try{await navigator.clipboard.writeText(location.href);toast('Link copied. It opens this tab with the same week, comparison and filters.')}catch(e){toast('Copy the address from the browser bar: it already holds this view.')}};
$('#msWin').onclick=e=>{const b=e.target.closest('button');if(b){S.ms.w=+b.dataset.w;render()}};$('#msGroup').onclick=e=>{const b=e.target.closest('button');if(b){S.ms.g=b.dataset.g;render()}};
$('#cmpGroup').onclick=e=>{const b=e.target.closest('button');if(b){S.cmpv.g=b.dataset.g;render()}};$('#cmpShow').onclick=e=>{const b=e.target.closest('button');if(b){S.cmpv.s=b.dataset.s;render()}};
$('#rrGroup').onclick=e=>{const b=e.target.closest('button');if(b){S.rr.g=b.dataset.g;renderRunrates()}};$('#rrShow').onclick=e=>{const b=e.target.closest('button');if(b){S.rr.s=b.dataset.s;renderRunrates()}};
$('#q').oninput=suggest;$('#q').onkeydown=e=>{const n=sugItems.length;if(e.key==='ArrowDown'){sugIdx=(sugIdx+1)%n;e.preventDefault()}else if(e.key==='ArrowUp'){sugIdx=(sugIdx-1+n)%n;e.preventDefault()}else if(e.key==='Enter'){pick(sugIdx<0?0:sugIdx);e.preventDefault()}else if(e.key==='Escape')$('#sugg').style.display='none';document.querySelectorAll('#sugg button').forEach((b,i)=>b.classList.toggle('on',i===sugIdx))};
$('#sugg').onclick=e=>{const b=e.target.closest('button');if(b)pick(+b.dataset.i)};
document.addEventListener('click',e=>{if(!e.target.closest('.search'))$('#sugg').style.display='none'});
document.addEventListener('keydown',e=>{const typing=/input|select|textarea/i.test(document.activeElement.tagName);if((e.key==='ArrowLeft'||e.key==='ArrowRight')&&!typing&&!e.altKey&&!e.metaKey&&!e.ctrlKey&&!e.shiftKey&&!$('#drawer').classList.contains('on')&&S.facts.size){e.preventDefault();stepWeek(e.key==='ArrowLeft'?-1:1);return}if(e.key==='/'&&!typing){e.preventDefault();$('#q').focus()}if(e.key==='Escape'){closeDrawer();$('#mapper').classList.remove('on')}});
$('#dwClose').onclick=closeDrawer;
$('#dlBtn').onclick=async()=>{const b=$('#dlBtn');b.disabled=true;const t=b.textContent;b.textContent='Building…';
  try{await spLoad();const tpl=await templateBytes();const name=`Runrates_OPPO_${wkCode(S.weeks[S.weeks.length-1]||S.f.to)}.xlsx`;
    if(tpl){const {blob,report}=await buildFromTemplate(tpl);download(name,blob);const unk=[...report.unknown.values()];
      toast((report.weeks.length?`Your workbook with ${report.weeks.length} partner-week${report.weeks.length>1?'s':''} added to the Source sheets. Excel recalculates it when it opens.${unk.length?` ${unk.length} product${unk.length>1?'s are':' is'} not in its Mapping yet (see Kontrola nových modelů there): ${unk.slice(0,4).join(', ')}${unk.length>4?'…':''}`:''}`:report.sp?'Your workbook already had every week.':'Your workbook already had every week; downloaded as it is.')+(report.sp?` SP stock written to PSI Data for ${report.sp} product${report.sp>1?'s':''}.`:''),unk.length?12000:5000)}
    else{const blob=await buildExcel();download(name,blob);toast('Built in the classic layout. Upload the Runrates workbook once more and the download will be your own workbook, updated.',8000)}}
  catch(e){console.error(e);toast('Could not build the Excel: '+(e.message||e),6000)}finally{b.disabled=false;b.textContent=t}};
$('#copyBtn').onclick=async()=>{const tt=TBL.rrTable;if(!tt)return;const W=rrRows(S.rr.g)[0]?.W||[];const lines=[['Model','Partner','Series','EAN',...W.map(w=>'SO '+wkL(w)),'Runrate','Stock','Distributor stock','Retail stock','Days of stock'].join('\t'),...tt.rows.map(r=>[r.name,r.partner,r.series,r.p.ean,...r.so,r.rr.toFixed(1),r.stock,r.invD,r.invR,r.dos==null||r.dos===Infinity?'':Math.round(r.dos)].join('\t'))].join('\n');try{await navigator.clipboard.writeText(lines);toast(`Copied ${tt.rows.length} rows`)}catch(e){toast('The browser blocked copying')}};
$('#fileList').onchange=e=>{const t=e.target;const r=S.files.find(f=>f.id===(t.dataset.w||t.dataset.mt));if(!r)return;if(t.dataset.w)r.week=+t.value;if(t.dataset.mt)r.mpType=t.value;process();render()};
$('#fileList').onclick=e=>{const b=e.target.closest('button');if(!b)return;const D=draft();if(b.dataset.rm){if(b.dataset.rm==='master')D.master=null;else D.files=D.files.filter(f=>f.id!==b.dataset.rm);process();render()}if(b.dataset.rmm){D.manual=D.manual.filter(m=>m.id!==b.dataset.rmm);process();render()}if(b.dataset.rme){D.edits=(D.edits||[]).filter(x=>x.id!==b.dataset.rme);process();render()}if(b.dataset.map){const r=S.files.find(f=>f.id===b.dataset.map);if(r)openMapper(r)}};
$('#unmTable').onchange=e=>{const t=e.target;if(!t.dataset.u||!t.value)return;const u=S.unm[+t.dataset.u];draft().aliases[norm(u.name)]=t.value;process();render();toast('Paired. Publish to save it for everyone.')};
$('#histTable').onclick=e=>{const b=e.target.closest('[data-restore]');if(b)restore(b.dataset.restore)};
$('#mPartner').onchange=e=>{S.man.p=e.target.value;renderManual()};$('#mWeek').onchange=e=>{S.man.w=+e.target.value;renderManual()};
$('#mAddProd').onclick=()=>{const v=$('#mProd').value;const ean=(/(\d{8,14})\s*$/.exec(v)||[])[1];if(!ean||!S.products.has(ean)){$('#mMsg').textContent='Pick a product from the list';return}(S.man.extra[S.man.p]=S.man.extra[S.man.p]||[]).push(ean);$('#mProd').value='';$('#mMsg').textContent='';renderManual()};
$('#mAdd').onclick=()=>{const M=S.man;const D=draft();let n=0;
  for(const tr of document.querySelectorAll('#manGrid tr[data-e]')){const e=tr.dataset.e;const so=num(tr.querySelector('[data-k=so]').value),inv=num(tr.querySelector('[data-k=inv]').value);
    const i=D.manual.findIndex(x=>x.p===M.p&&x.w===M.w&&x.ean===e);if(so==null&&inv==null){if(i>=0)D.manual.splice(i,1);continue}
    const f=S.facts.get(M.p+'|'+M.w+'|'+e);const dist=PBY[M.p].kind==='dist';const was=f?[(dist?f.st:f.so)??null,f.inv??null]:[null,null];if(i<0&&was[0]===so&&was[1]===inv)continue;
    const row={id:i>=0?D.manual[i].id:uid(),p:M.p,w:M.w,ean:e,name:S.products.get(e).name,so,inv};if(i>=0)D.manual[i]=row;else D.manual.push(row);n++}
  $('#mMsg').textContent=n?`${n} row${n>1?'s':''} added to the update. Publish to save.`:'Nothing changed.';process();render()};
document.addEventListener('paste',e=>{const it=[...(e.clipboardData?.items||[])].find(i=>i.type.startsWith('image/'));if(!it)return;if(!/input|textarea/i.test(document.activeElement.tagName)||document.activeElement.id==='shot'){e.preventDefault();setTab('data');showShot(it.getAsFile())}});
$('#sSave').onclick=()=>{draft().settings={isp:$('#sIsp').value,mp:$('#sMp').value,hura:$('#sHura').value,dom:$('#sDom').value,low:+$('#sLow').value||14,high:+$('#sHigh').value||60};process();render();toast('Rules applied to the preview. Publish to save them.')};
const discard=()=>{if(!confirm('Discard the files and changes that are not published yet?'))return;S.draft=null;process();render()};
$('#rrpBtn').onclick=refreshPrices;$('#pubBtn').onclick=publish;$('#bnPublish').onclick=publish;$('#discBtn').onclick=discard;$('#bnDiscard').onclick=discard;$('#bnReview').onclick=()=>setTab('data');
window.addEventListener('beforeunload',e=>{if(hasDraft()){e.preventDefault();e.returnValue=''}});
window.addEventListener('resize',layoutSticky);
window.addEventListener('hashchange',()=>{if(decodeURIComponent(location.hash)===decodeURIComponent(stateHash()))return;readHash();if(S.f.autoTo||!S.weeks.includes(S.f.to)){S.f.to=S.lastSo;S.f.autoTo=true}render()});
readHash();
window.__rrApi={process,render,buildExcel,rrRows,eligible,matchName,totals,snapshot};
(async()=>{const pp=loadPrices();whItems();spLoad().then(()=>{if(S.sp&&$('#drawer').classList.contains('on')&&S.dwEan)openDrawer(S.dwEan)});try{await loadBase()}catch(e){if(e.message==='auth')return;console.error(e);S.storeError='The data could not be loaded: '+(e.message||e)}await pp;process();render();autoPrices();whSend();loadPW()})();
// the Warehouse link sends the current prices first
document.querySelector('#tabs a.ext')?.addEventListener('click',e=>{if(e.metaKey||e.ctrlKey||e.shiftKey||e.button)return;e.preventDefault();const go=()=>{location.href='/warehouse'};Promise.race([whSend(),new Promise(r=>setTimeout(r,2500))]).then(go,go)});

}
