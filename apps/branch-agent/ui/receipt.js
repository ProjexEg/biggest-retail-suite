window.RECEIPT=(function(){
const DEF={header:['BIGGEST'],showBranch:true,showAddress:true,showPhone:true,showCashier:true,showCustomer:true,showItemMeta:true,showUnitPrice:false,showTotal:true,showPayment:true,footer:['شكرًا لزيارتكم'],paper:576};
let TPL=null;let LOGO=null;let WIN=null;
function logoImg(){if(!LOGO){LOGO=new Promise(res=>{const im=new Image();im.onload=()=>res(im);im.onerror=()=>res(null);im.src='../assets/brand/logo-black.png';});}return LOGO;}
async function load(){try{const d=await window.branchConfig.request('/v1/receipt/template');if(d&&d.data&&d.data.template)TPL=d.data.template;if(d&&d.data&&d.data.returnWindowDays!=null)WIN=Number(d.data.returnWindowDays);}catch(e){}return TPL||DEF;}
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
for(const x of sale.lines){
  a({t:'item',x:x.name});
  // The same shape as the receipt the printer actually draws: quantity, charged price, line amount, and the discount
  // once at the bottom. This copy is not called anywhere; it is kept identical so it cannot mislead the next reader.
  if(compareAt(x)>0)a({t:'note',x:LB.beforeOffer+' '+fmt(compareAt(x))});
  const unit=chargedOf(x);
  a({t:'line',m:x.sku+' - '+x.size+' - '+x.color,q:'',p:Number(x.quantity)+' × '+fmt(unit-Number(x.discount_minor||0))+' = '+fmt((unit-Number(x.discount_minor||0))*Number(x.quantity))});
  // A cashier's discount on this line is named here, or the row's own arithmetic reads wrong on the paper.
  if(Number(x.discount_minor||0)>0)a({t:'note',x:'خصم '+fmt(x.discount_minor)});
}
// The block must add up: the discount is what is left between the list total and what the customer paid, so the
// offer and the cashier's own discount are both in it.
const sums=totalsOf(sale.lines);
const beforeTotal=Math.max(sums.before,Number(sale.total_minor||0));
const oneDiscount=Math.max(0,beforeTotal-Number(sale.total_minor||0));
if(oneDiscount>0){a({t:'row',k:LB.beforeDiscount,v:fmt(beforeTotal)});a({t:'row',k:LB.totalDiscount,v:'\u200E-'+fmt(oneDiscount)});}
a({t:'rule'});
if(t.showTotal!==false)a({t:'total',k:LB.total,v:fmt(sale.total_minor)});
if(t.showPayment!==false)for(const p of sale.payments)a({t:'row',k:(PM[p.method]||p.method),v:fmt(p.amount_minor)});
a({t:'rule',d:0});
for(const f of (t.footer||[])){const line=footerLine(f,t);if(line)a({t:'foot',x:line});}
return L;}
// An offer in this system is a price change, not a discount column: the price moved down and the price it used to be is
// kept beside it as the compare-at price. So the offer per unit is compare-at minus the list price, and the cashier's own
// discount is separate, already taken off the charged price.
const compareAt=line=>{const before=Number(line.compare_at_minor??line.compareAtMinor??0),list=Number(line.list_price_minor??line.listPriceMinor??0);return before>list?before:0;};
const listOf=line=>Number(line.list_price_minor??line.listPriceMinor??line.unit_price_minor??line.unitPriceMinor??0);
const chargedOf=line=>Number(line.unit_price_minor??line.unitPriceMinor??0);
const beforeUnit=line=>compareAt(line)||listOf(line);
const totalsOf=lines=>lines.reduce((sum,line)=>{const q=Number(line.quantity||0);return {before:sum.before+beforeUnit(line)*q,charged:sum.charged+chargedOf(line)*q};},{before:0,charged:0});
const HH={brand:50,branch:32,meta:24,row:30,item:32,note:24,line:28,rule:20,total:50,foot:28};
const isAr=s=>/[\u0600-\u06FF]/.test(String(s));
// The logo carries the wordmark, so a footer line that is nothing but the brand name is dropped: the paper says it once.
const brandOf=t=>String((t&&t.header&&t.header[0])||'BIGGEST').trim();
// A stored footer often reads "شكرًا لزيارتكم BIGGEST". The logo already says BIGGEST, so the name is taken out of the
// line rather than the line being dropped: the customer still reads the thank-you, once, without the wordmark twice.
const footerLine=(x,t)=>{const brand=brandOf(t);let v=String(x||'');if(brand)v=v.replace(new RegExp('(^|\\s)'+brand.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?=\\s|$)','gi'),' ');return v.replace(/\s{2,}/g,' ').trim();};
// A printed line can mix a Latin code with Arabic size and colour: «0011-02-L - L - كحلي». Inside a right-to-left run
// the bidi algorithm moves the code's last part to the front, so the roll read «L-0011-02». Each Latin run is wrapped as
// its own left-to-right island (LRI … PDI), which no neighbouring Arabic can reorder. The characters are invisible and
// do not print; they only tell the shaper where a code starts and ends.
// The run may carry the separators a code or a number uses (0011-02-L, 1,525, 2026-12-18), but never starts or ends
// with one, so a number stays one island and is not split around its comma.
const isolate=s=>String(s==null?'':s).replace(/[A-Za-z0-9](?:[A-Za-z0-9._\-\/:,]*[A-Za-z0-9])?/g,r=>'\u2066'+r+'\u2069');
function put(c,s,x,y){const t=isolate(s);c.direction=isAr(s)?'rtl':'ltr';c.fillText(t,x,y);}
function wrap(c,text,maxWidth){const words=String(text||'').split(/\s+/);const out=[];let line='';for(const w of words){const next=line?line+' '+w:w;if(c.measureText(next).width<=maxWidth||!line){line=next;}else{out.push(line);line=w;}}if(line)out.push(line);return out.length?out:[''];}
function draw(L,W,M){const measure=document.createElement('canvas').getContext('2d');measure.font='600 18px "Segoe UI",Tahoma,Arial';
const fitted=[];for(const o of L){if(o.t==='item'){for(const part of wrap(measure,o.x,W-2*M))fitted.push({t:'item',x:part});}else fitted.push(o);}
L=fitted;
const H=L.reduce((s,o)=>s+(o.h||HH[o.t]||0),0)+28;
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
 else if(o.t==='note'){c.textAlign='right';c.font='400 13px "Segoe UI",Tahoma,Arial';put(c,o.x,W-M,cy);}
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
// A receipt printed before the invoice was cancelled is the paper a shop argues over: it has to say so.
if(sale.status==='void'){a({t:'meta',x:'✖ '+LB.void});if(sale.voidReason)a({t:'meta',x:LB.voidWhy+': '+sale.voidReason});}
a({t:'rule'});
a({t:'row',k:LB.inv,v:sale.invoice_no,b:1});
a({t:'row',k:LB.date,v:new Date(sale.occurred_at).toLocaleString('ar-EG')});
if(t.showCashier&&b.cashier)a({t:'row',k:LB.cashier,v:b.cashier});
if(t.showCustomer&&sale.customer)a({t:'row',k:LB.customer,v:sale.customer.name});
a({t:'rule',d:0});
for(const x of sale.lines){
  a({t:'item',x:x.name});
  // An offer is said in plain words under the name: struck-through 9px text is unreadable on thermal paper.
  if(compareAt(x)>0)a({t:'note',x:LB.beforeOffer+' '+fmt(compareAt(x))});
  // The quantity, the price the piece was charged at and the line amount, so nobody multiplies a line total by the
  // quantity. The discount is not repeated under every item: it is one figure at the bottom, where it belongs.
  const unit=chargedOf(x);
  a({t:'line',m:x.sku+' - '+x.size+' - '+x.color,q:'',p:Number(x.quantity)+' × '+fmt(unit-Number(x.discount_minor||0))+' = '+fmt((unit-Number(x.discount_minor||0))*Number(x.quantity))});
  // A cashier's discount on this line is named here, or the row's own arithmetic reads wrong on the paper.
  if(Number(x.discount_minor||0)>0)a({t:'note',x:'خصم '+fmt(x.discount_minor)});
}
// One discount on the roll too: what the pieces cost before it, then the single figure the offer and the cashier's own
// discount make together. A sale with no discount prints no row, exactly as before.
const sums=totalsOf(sale.lines);
const mirrorBefore=Math.max(sums.before,Number(sale.total_minor||0));
const oneDiscount=Math.max(0,mirrorBefore-Number(sale.total_minor||0));
if(oneDiscount>0){a({t:'row',k:LB.beforeDiscount,v:fmt(mirrorBefore)});a({t:'row',k:LB.totalDiscount,v:'\u200E-'+fmt(oneDiscount)});}
a({t:'rule'});
if(t.showTotal!==false)a({t:'total',k:LB.total,v:fmt(sale.total_minor)});
if(t.showPayment!==false)for(const p of sale.payments)a({t:'row',k:(PM[p.method]||p.method),v:fmt(p.amount_minor)});
a({t:'rule',d:0});
for(const f of (t.footer||[])){const line=footerLine(f,t);if(line)a({t:'foot',x:line});}
// The return window the office set, printed from that one setting on the last line of the footer.
if(WIN!=null&&Number.isFinite(WIN))a({t:'foot',x:'الاستبدال والاسترجاع خلال '+WIN+' يومًا من الاستلام بالفاتورة'});
const d=draw(L,W,M);return pack(d.cv,W,d.H);}
LB.opened='فتح الوردية';LB.closed='إغلاق الوردية';LB.opening='رصيد الافتتاح';LB.cashSales='المبيعات النقدية';LB.expected='النقدية المتوقعة';LB.actual='النقدية الفعلية';LB.variance='الفرق';LB.reportTitle='تقرير إغلاق الوردية';LB.cashier='فتحها';LB.closedBy='أغلقها';LB.drop='توريد للخزنة';LB.payout='دفع لمورد';LB.topup='إضافة للدرج';LB.expense='مصروف';LB.customer='العميل';LB.copy='نسخة - إعادة طباعة';
LB.beforeDiscount='قبل الخصم';LB.totalDiscount='الخصم';LB.beforeOffer='قبل العرض';
LB.void='فاتورة ملغية';LB.voidWhy='سبب الإلغاء';LB.discount='خصم';LB.discounts='إجمالي الخصم';
LB.returnTitle='إيصال مرتجع';LB.returnNo='رقم المرتجع';LB.original='الفاتورة الأصلية';LB.reason='السبب';LB.refundTotal='إجمالي المبلغ المرتجع';LB.refundCash='نقدي';LB.refundCard='بطاقة';LB.takenBy='استلمه';

// A negative amount inside a right-to-left line loses its sign to the other side of the digits,
// so the signed amount is isolated as one left-to-right run.
function signed(v){const n=Number(v||0);const s=(n<0?'\u200E-':'')+fmt(Math.abs(n));return s;}
// A return is a document of its own: the customer walks out with it, and the shop keeps it against the
// invoice it belongs to.
async function renderReturn(ret,reprint,width){
  const t=await load();const W=(width===384?384:576);const M=W===384?20:36;
  const L=[];const a=o=>L.push(o);const b=ret.branch||{};
  // Same head as a sale receipt: the logo, not the brand name twice.
  const im=await logoImg();
  const useLogo=(t.showLogo!==false)&&!!im;
  if(useLogo)a({t:'logo',im:im,w:(W===384?110:150),h:(W===384?72:99)});
  (t.header||['BIGGEST']).forEach((h,i)=>{if(i===0&&useLogo)return;a({t:'brand',x:h});});
  if(t.showBranch!==false&&b.name&&b.name!=='BIGGEST')a({t:'branch',x:b.name});
  a({t:'meta',x:LB.returnTitle});
  if(reprint)a({t:'meta',x:LB.copy||''});
  a({t:'rule'});
  a({t:'row',k:LB.returnNo,v:ret.document_no||'',b:1});
  a({t:'row',k:LB.date,v:new Date(ret.created_at).toLocaleString('ar-EG')});
  if(ret.original)a({t:'row',k:LB.original,v:ret.original.invoiceNo||''});
  if(ret.cashier_name)a({t:'row',k:LB.takenBy,v:ret.cashier_name});
  if(ret.reason)a({t:'row',k:LB.reason,v:ret.reason});
  a({t:'rule',d:0});
  for(const x of ret.lines||[]){
    a({t:'item',x:x.name});
    a({t:'line',m:x.sku+' - '+x.size+' - '+x.color,q:'x '+x.quantity,p:fmt(Number(x.refund_minor||0))});
  }
  a({t:'rule'});
  a({t:'total',k:LB.refundTotal,v:fmt(Number(ret.refund?.totalMinor||0))});
  // How the money went back, in the customer's own terms: cash out of the drawer, or back to the card.
  if(Number(ret.refund?.cashMinor||0)>0)a({t:'row',k:LB.refundCash,v:fmt(Number(ret.refund.cashMinor))});
  if(Number(ret.refund?.cardMinor||0)>0)a({t:'row',k:LB.refundCard,v:fmt(Number(ret.refund.cardMinor))});
  a({t:'rule',d:0});
  for(const f of (t.footer||[])){const line=footerLine(f,t);if(line)a({t:'foot',x:line});}
  const d=draw(L,W,M);return pack(d.cv,W,d.H);
}

async function renderReport(rep,width){const t=await load();const W=(width===384?384:576);const M=W===384?20:36;
const L=[];const a=o=>L.push(o);const b=rep.branch||{};
// The same head as a sale receipt: the logo, and no brand name printed beside it.
const im=await logoImg();
const useLogo=(t.showLogo!==false)&&!!im;
if(useLogo)a({t:'logo',im:im,w:(W===384?110:150),h:(W===384?72:99)});
if(!useLogo)a({t:'brand',x:brandOf(t)});
a({t:'meta',x:LB.reportTitle});
if(b.name)a({t:'branch',x:b.name});
if(rep.cashier)a({t:'row',k:LB.cashier,v:String(rep.cashier)});
if(rep.closedBy&&rep.closedBy!==rep.cashier)a({t:'row',k:LB.closedBy,v:String(rep.closedBy)});
if(rep.openedAt)a({t:'row',k:LB.opened,v:new Date(rep.openedAt).toLocaleString('ar-EG')});
if(rep.closedAt)a({t:'row',k:LB.closed,v:new Date(rep.closedAt).toLocaleString('ar-EG')});
a({t:'rule'});
a({t:'row',k:LB.opening,v:fmt(rep.openingCashMinor)});
a({t:'row',k:LB.cashSales,v:fmt(rep.cashSalesMinor)});
a({t:'row',k:LB.expected,v:fmt(rep.expectedCashMinor)});
a({t:'row',k:LB.actual,v:fmt(rep.actualCashMinor)});
// Money that left or joined the drawer without a sale, line by line: the cashier signs the paper.
const mv=Array.isArray(rep.cashMovements)?rep.cashMovements:[];
for(const m of mv){const label=m.kind==='drop'?LB.drop:m.kind==='payout'?LB.payout:m.kind==='topup'?LB.topup:LB.expense;a({t:'row',k:label,v:fmt(m.amount_minor)})}
a({t:'rule'});
a({t:'total',k:LB.variance,v:signed(rep.varianceMinor)});
const d=draw(L,W,M);return pack(d.cv,W,d.H);}
return {render:render,renderReturn:renderReturn,renderReport:renderReport,load:load,defaults:DEF};
})();