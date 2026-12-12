window.RECEIPT=(function(){
const DEF={header:['BIGGEST'],showBranch:true,showAddress:true,showPhone:true,showCashier:true,showCustomer:true,showItemMeta:true,showUnitPrice:false,showTotal:true,showPayment:true,footer:['شكرًا لزيارتكم BIGGEST'],paper:576};
let TPL=null;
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
const HH={brand:46,branch:28,meta:22,row:28,item:30,line:26,rule:16,total:44,foot:26};
const isAr=s=>/[\u0600-\u06FF]/.test(String(s));
function put(c,s,x,y){c.direction=isAr(s)?'rtl':'ltr';c.fillText(s,x,y);}
function draw(L,W,M){const H=L.reduce((s,o)=>s+HH[o.t],0)+28;
const cv=document.createElement('canvas');cv.width=W;cv.height=H;const c=cv.getContext('2d');
c.fillStyle='#fff';c.fillRect(0,0,W,H);c.fillStyle='#000';c.direction='rtl';c.textBaseline='middle';
let y=18;
for(const o of L){const h=HH[o.t];const cy=y+h/2;
 if(o.t==='brand'){c.textAlign='center';c.font='700 30px "Segoe UI",Tahoma,Arial';put(c,o.x,W/2,cy);}
 else if(o.t==='branch'){c.textAlign='center';c.font='600 20px "Segoe UI",Tahoma,Arial';put(c,o.x,W/2,cy);}
 else if(o.t==='meta'){c.textAlign='center';c.font='400 15px "Segoe UI",Tahoma,Arial';put(c,o.x,W/2,cy);}
 else if(o.t==='row'){c.textAlign='right';c.font='400 16px "Segoe UI",Tahoma,Arial';put(c,o.k,W-M,cy);c.textAlign='left';c.font=(o.b?'700':'400')+' 16px "Segoe UI",Tahoma,Arial';put(c,o.v,M,cy);}
 else if(o.t==='item'){c.textAlign='right';c.font='700 18px "Segoe UI",Tahoma,Arial';put(c,o.x,W-M,cy);}
 else if(o.t==='line'){c.textAlign='right';c.font='400 14px "Segoe UI",Tahoma,Arial';put(c,o.m,W-M,cy);c.textAlign='left';c.font='400 14px "Segoe UI",Tahoma,Arial';put(c,o.q,M+96,cy);c.font='700 15px "Segoe UI",Tahoma,Arial';put(c,o.p,M,cy);}
 else if(o.t==='rule'){c.beginPath();if(o.d){c.setLineDash([4,4]);}else{c.setLineDash([]);}c.moveTo(M,y+6);c.lineTo(W-M,y+6);c.lineWidth=1;c.strokeStyle='#000';c.stroke();c.setLineDash([]);}
 else if(o.t==='total'){c.textAlign='right';c.font='700 20px "Segoe UI",Tahoma,Arial';put(c,o.k,W-M,cy);c.textAlign='left';c.font='700 24px "Segoe UI",Tahoma,Arial';put(c,o.v,M,cy);}
 else if(o.t==='foot'){c.textAlign='center';c.font='400 15px "Segoe UI",Tahoma,Arial';put(c,o.x,W/2,cy);}
 y+=h;}
return {cv,c,H};}
function pack(cv){const W=cv.width,H=cv.height;const img=cv.getContext('2d').getImageData(0,0,W,H).data;const bpr=W/8;const out=new Uint8Array(bpr*H);
for(let yy=0;yy<H;yy++)for(let xx=0;xx<W;xx++){const i=(yy*W+xx)*4;const lum=img[i]*0.299+img[i+1]*0.587+img[i+2]*0.114;if(lum<150)out[yy*bpr+(xx>>3)]|=0x80>>(xx&7);}
let bin='';const CH=0x8000;for(let i=0;i<out.length;i+=CH)bin+=String.fromCharCode.apply(null,out.subarray(i,i+CH));
return {width:W,height:H,data:btoa(bin)};}
async function render(sale,reprint){const t=await load();const W=(t.paper===384?384:576);const M=W===384?14:26;
const L=[];const a=o=>L.push(o);const b=sale.branch||{};
for(const h of (t.header||['BIGGEST']))a({t:'brand',x:h});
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
const d=draw(L,W,M);return pack(d.cv);}
LB.cashier='الكاشير';LB.customer='العميل';LB.copy='نسخة - إعادة طباعة';
return {render:render,load:load,defaults:DEF};
})();