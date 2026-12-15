window.RECEIPT=(function(){
const DEF={header:['BIGGEST'],showBranch:true,showAddress:true,showPhone:true,showCashier:true,showCustomer:true,showItemMeta:true,showUnitPrice:false,showTotal:true,showPayment:true,footer:['شكرًا لزيارتكم BIGGEST'],paper:576};
let TPL=null;let LOGO=null;
function logoImg(){if(!LOGO){LOGO=new Promise(res=>{const im=new Image();im.onload=()=>res(im);im.onerror=()=>res(null);im.src='../assets/brand/logo-black.png';});}return LOGO;}
async function load(){try{const d=await window.branchConfig.request('/v1/receipt/template');if(d&&d.data&&d.data.template)TPL=d.data.template;}catch(e){}return TPL||DEF;}
const LB={inv:'رقم الفاتورة',date:'التاريخ',total:'الإجمالي'};
const PM={cash:'نقدي',card:'بطاقة'};
function lines(sale,t){const b=sale.branch||{};const L=[];const a=o=>L.push(o);
for(const h of (t.header||[]))a({t:'brand',x:h});
if(t.showBranch&&b.name)a({t:'branch',x:b.name});
if(t.showAddress&&b.address)a({t:'meta',x:b.address});
if(t.showPhone&&b.phone)a({t:'meta',x:b.phone});
a({t:'rule'});
a({t:'row',k:LB.inv,v:sale.invoice_no,b:1});
a({t:'row',k:LB.date,v:new Date(sale.occurred_at).toLocaleString('ar-EG')});
a({t:'rule',d:0});
for(const x of sale.lines){a({t:'item',x:x.name});a({t:'line',m:x.sku+' - '+x.size+' - '+x.color,q:'x '+x.quantity,p:fmt(x.quantity*x.unit_price_minor)});}
a({t:'rule'});
if(t.showTotal!==false)a({t:'total',k:LB.total,v:fmt(sale.total_minor)});
if(t.showPayment!==false)for(const p of sale.payments)a({t:'row',k:(PM[p.method]||p.method),v:fmt(p.amount_minor)});
a({t:'rule',d:0});
for(const f of (t.footer||[]))a({t:'foot',x:f});
return L;}
const HH={brand:50,branch:32,meta:24,row:30,item:32,line:28,rule:20,total:50,foot:28};
const isAr=s=>/[\u0600-\u06FF]/.test(String(s));
// A line that mixes Arabic and Latin used to be drawn as one plain string, and the browser reordered the letters of
// the Latin word inside it ("BIGGEST" printed as "BIGGETS"). Each Latin run is now wrapped in bidi isolates, which
// pins the run's letters and its position without changing the spacing around it.
const iso=s=>String(s).replace(/[A-Za-z0-9][A-Za-z0-9 ,.:+\/\-]*/g,m=>{const trail=/ $/.test(m)?' ':'';return '\u2066'+m.trimEnd()+'\u2069'+trail;});
function put(c,s,x,y){const str=String(s);const ar=isAr(str);c.direction=ar?'rtl':'ltr';c.fillText(ar?iso(str):str,x,y);}
function draw(L,W,M){const H=L.reduce((s,o)=>s+(o.h||HH[o.t]||0),0)+28;
const S=2;const cv=document.createElement('canvas');cv.width=W*S;cv.height=H*S;const c=cv.getContext('2d');c.scale(S,S);c.imageSmoothingEnabled=false;
c.fillStyle='#fff';c.fillRect(0,0,W,H);c.fillStyle='#000';c.direction='rtl';c.textBaseline='middle';
let y=18;
for(const o of L){const h=o.h||HH[o.t];const cy=Math.round(y+h/2);
 if(o.t==='logo'){const im=o.im;if(im){const w=o.w;const hh=Math.round(w*im.height/im.width);c.drawImage(im,Math.round((W-w)/2),y,w,hh);}}
 if(o.t==='brand'){c.textAlign='center';c.font='600 30px "Segoe UI",Tahoma,Arial';put(c,o.x,W/2,cy);}
 else if(o.t==='branch'){c.textAlign='center';c.font='600 20px "Segoe UI",Tahoma,Arial';put(c,o.x,W/2,cy);}
 else if(o.t==='meta'){c.textAlign='center';c.font='500 15px "Segoe UI",Tahoma,Arial';put(c,o.x,W/2,cy);}
 else if(o.t==='row'){c.textAlign='right';c.font='500 16px "Segoe UI",Tahoma,Arial';put(c,o.k,W-M,cy);c.textAlign='left';c.font=(o.b?'700':'400')+' 16px "Segoe UI",Tahoma,Arial';put(c,o.v,M,cy);}
 else if(o.t==='item'){c.textAlign='right';c.font='600 18px "Segoe UI",Tahoma,Arial';put(c,o.x,W-M,cy);}
 else if(o.t==='line'){c.textAlign='right';c.font='500 14px "Segoe UI",Tahoma,Arial';put(c,o.m,W-M,cy);c.textAlign='left';c.font='500 14px "Segoe UI",Tahoma,Arial';put(c,o.q,M+96,cy);c.font='600 15px "Segoe UI",Tahoma,Arial';put(c,o.p,M,cy);}
 else if(o.t==='rule'){c.beginPath();if(o.d){c.setLineDash([4,4]);}else{c.setLineDash([]);}c.moveTo(M,y+6);c.lineTo(W-M,y+6);c.lineWidth=1;c.strokeStyle='#000';c.stroke();c.setLineDash([]);}
 else if(o.t==='total'){c.textAlign='right';c.font='600 20px "Segoe UI",Tahoma,Arial';put(c,o.k,W-M,cy);c.textAlign='left';c.font='600 24px "Segoe UI",Tahoma,Arial';put(c,o.v,M,cy);}
 else if(o.t==='foot'){c.textAlign='center';c.font='500 15px "Segoe UI",Tahoma,Arial';put(c,o.x,W/2,cy);}
 y+=h;}
return {cv,c,H};}
function pack(cv,W,H){const img=cv.getContext('2d').getImageData(0,0,W*2,H*2).data;const bpr=W/8;const out=new Uint8Array(bpr*H);
const SW=W*2;for(let yy=0;yy<H;yy++)for(let xx=0;xx<W;xx++){let acc=0;for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){const i=((yy*2+dy)*SW+(xx*2+dx))*4;acc+=img[i]*0.299+img[i+1]*0.587+img[i+2]*0.114;}const lum=acc/4;if(lum<168)out[yy*bpr+(xx>>3)]|=0x80>>(xx&7);}
let bin='';const CH=0x8000;for(let i=0;i<out.length;i+=CH)bin+=String.fromCharCode.apply(null,out.subarray(i,i+CH));
return {width:W,height:H,data:btoa(bin)};}
async function render(sale,reprint,width){const t=await load();const W=(width===384?384:576);const M=W===384?20:36;
const L=[];const a=o=>L.push(o);const b=sale.branch||{};
const im=await logoImg();
const useLogo=(t.showLogo!==false)&&!!im;
if(useLogo)a({t:'logo',im:im,w:(W===384?110:150),h:(W===384?72:99)});
(t.header||['BIGGEST']).forEach((h,i)=>{if(i===0&&useLogo)return;a({t:'brand',x:h});});
if(t.showBranch!==false&&b.name&&b.name!=='BIGGEST')a({t:'branch',x:b.name});
if(t.showAddress!==false&&b.address)a({t:'meta',x:b.address});
if(t.showPhone!==false&&b.phone)a({t:'meta',x:b.phone});
if(reprint)a({t:'meta',x:LB.copy||''});
a({t:'rule'});
a({t:'row',k:LB.inv,v:sale.invoice_no,b:1});
a({t:'row',k:LB.date,v:new Date(sale.occurred_at).toLocaleString('ar-EG')});
if(t.showCashier&&b.cashier)a({t:'row',k:LB.cashier,v:b.cashier});
if(t.showCustomer&&sale.customer)a({t:'row',k:LB.customer,v:sale.customer.name});
a({t:'rule',d:0});
for(const x of sale.lines){a({t:'item',x:x.name});a({t:'line',m:x.sku+' - '+x.size+' - '+x.color,q:'x '+x.quantity,p:fmt(x.quantity*x.unit_price_minor)});}
a({t:'rule'});
if(t.showTotal!==false)a({t:'total',k:LB.total,v:fmt(sale.total_minor)});
if(t.showPayment!==false)for(const p of sale.payments)a({t:'row',k:(PM[p.method]||p.method),v:fmt(p.amount_minor)});
a({t:'rule',d:0});
for(const f of (t.footer||[]))a({t:'foot',x:f});
const d=draw(L,W,M);return pack(d.cv,W,d.H);}
LB.cashier='الكاشير';LB.customer='العميل';LB.copy='نسخة - إعادة طباعة';
// Shift report: printed when a shift closes, with the cash the till expected, the cash counted, and the difference.
async function renderShift(rep,width){const t=await load();const W=(width===384?384:576);const M=W===384?20:36;
 const L=[];const a=o=>L.push(o);const im=await logoImg();
 const useLogo=(t.showLogo!==false)&&!!im;
 if(useLogo)a({t:'logo',im:im,w:(W===384?110:150),h:(W===384?72:99)});
 (t.header||['BIGGEST']).forEach((h,i)=>{if(i===0&&useLogo)return;a({t:'brand',x:h});});
 a({t:'meta',x:'تقرير إغلاق الوردية'});
 a({t:'rule'});
 if(rep.cashier)a({t:'row',k:LB.cashier,v:rep.cashier});
 if(rep.openedAt)a({t:'row',k:'فتح الوردية',v:new Date(rep.openedAt).toLocaleString('ar-EG')});
 if(rep.closedAt)a({t:'row',k:'إغلاق الوردية',v:new Date(rep.closedAt).toLocaleString('ar-EG')});
 a({t:'rule'});
 a({t:'row',k:'رصيد الافتتاح',v:fmt(rep.opening)});
 a({t:'row',k:'المبيعات النقدية',v:fmt(Math.max(0,Number(rep.expected)-Number(rep.opening)))});
 a({t:'row',k:'النقدية المتوقعة',v:fmt(rep.expected)});
 a({t:'row',k:'النقدية الفعلية',v:fmt(rep.actual)});
 a({t:'rule'});
 a({t:'total',k:'الفرق',v:fmt(rep.variance)});
 a({t:'rule'});
 const d=draw(L,W,M);return pack(d.cv,W,d.H);}
return {render:render,renderShift:renderShift,load:load,defaults:DEF};
})();