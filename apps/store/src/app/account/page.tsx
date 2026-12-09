'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { Search, PackageCheck } from 'lucide-react';
import { money } from '@/lib/catalog';

type OrderStatus = { orderNo: string; status: string; totalMinor: number; createdAt: string; reservedUntil?: string | null };
const labels: Record<string,string> = { pending:'في انتظار التأكيد', confirmed:'تم التأكيد', preparing:'قيد التجهيز', ready:'جاهز للشحن', shipped:'تم الشحن', delivered:'تم التسليم', cancelled:'ملغي' };
export default function AccountPage() {
  const [orderNo,setOrderNo]=useState(''); const [phone,setPhone]=useState(''); const [busy,setBusy]=useState(false); const [error,setError]=useState(''); const [result,setResult]=useState<OrderStatus|null>(null);
  async function track(event:FormEvent) { event.preventDefault(); setBusy(true); setError(''); setResult(null); const api=(process.env.NEXT_PUBLIC_API_URL||'').replace(/\/$/,''); if(!api){setError('خدمة متابعة الطلب غير متصلة حاليًا.');setBusy(false);return;} try { const response=await fetch(`${api}/v1/store/order-status`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({orderNo:orderNo.trim(),phone:phone.trim()})}); const data=await response.json().catch(()=>({})); if(!response.ok)throw new Error(data.message||'لم يتم العثور على طلب يطابق رقم الطلب ورقم الهاتف.'); setResult({orderNo:data.orderNo,status:data.status,totalMinor:Number(data.totalMinor),createdAt:data.createdAt,reservedUntil:data.reservedUntil}); } catch(reason){setError(reason instanceof Error?reason.message:'تعذر متابعة الطلب.');} finally{setBusy(false);} }
  return <main className="content-page account-page" dir="rtl"><div className="content-title"><span className="fashion-kicker">ORDER CARE</span><h1>متابعة طلبك</h1><p>يمكنك متابعة حالة الطلب باستخدام رقم الطلب ورقم الموبايل المسجل عند الشراء.</p></div><div className="account-track-card"><div className="account-track-intro"><PackageCheck size={32}/><h2>أين وصل طلبك؟</h2><p>لن تحتاج إلى إنشاء حساب. استخدم بيانات الطلب التي وصلتك بعد إتمام الشراء.</p></div><form onSubmit={track}><label>رقم الطلب<input required value={orderNo} onChange={e=>setOrderNo(e.target.value)} placeholder="WEB-YYMMDD-XXXXXX"/></label><label>رقم الموبايل<input required inputMode="tel" value={phone} onChange={e=>setPhone(e.target.value)} placeholder="رقم الهاتف المستخدم في الطلب"/></label><button className="fashion-button dark" disabled={busy}>{busy?'جارٍ البحث…':'متابعة الطلب'} <Search size={16}/></button></form>{error&&<div className="inline-error">{error}</div>}{result&&<div className="order-track-result"><small>رقم الطلب · {result.orderNo}</small><b>{labels[result.status]||result.status}</b><span>الإجمالي: {money(result.totalMinor)}</span><span>تاريخ الطلب: {new Date(result.createdAt).toLocaleString('ar-EG')}</span></div>}</div><p className="account-help">تحتاج إلى مساعدة؟ <Link href="/contact">تواصل مع خدمة العملاء</Link>.</p></main>;
}
