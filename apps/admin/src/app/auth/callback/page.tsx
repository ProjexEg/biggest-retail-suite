'use client';

import { FormEvent, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getSupabase } from '@/lib/supabase';

export default function AuthCallbackPage() {
  const router = useRouter();
  const [status, setStatus] = useState('جارٍ التحقق من رابط استعادة كلمة المرور…');
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    async function verify() {
      const supabase = getSupabase();
      if (!supabase) { setError('إعداد الاتصال بقاعدة البيانات غير مكتمل.'); return; }
      const params = new URLSearchParams(window.location.search);
      const tokenHash = params.get('token_hash');
      const type = params.get('type');
      const code = params.get('code');
      if (tokenHash && (type === 'recovery' || type === 'email')) {
        const { error: verifyError } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
        if (verifyError) { if (active) setError('الرابط غير صالح أو انتهت صلاحيته. اطلب رابط تحقق جديدًا.'); return; }
        if (!active) return;
        // Password recovery requires the user to choose a replacement password.
        if (type === 'recovery') {
          setReady(true);
          setStatus('تم التحقق. أنشئ كلمة مرور لحسابك.');
        } else {
          router.replace('/');
        }
        return;
      }
      if (code) {
        const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
        if (exchangeError) { if (active) setError('تعذر إكمال تسجيل الدخول من الرابط.'); return; }
        if (active) router.replace('/');
        return;
      }
      const { data } = await supabase.auth.getSession();
      if (active && data.session) router.replace('/');
      else if (active) setError('لا يحتوي الرابط على بيانات تحقق صالحة.');
    }
    void verify().catch(() => { if (active) setError('حدث خطأ أثناء التحقق من الرابط.'); });
    return () => { active = false; };
  }, [router]);

  async function savePassword(event: FormEvent) {
    event.preventDefault();
    if (password.length < 10) { setError('كلمة المرور يجب أن تكون 10 أحرف على الأقل.'); return; }
    if (password !== confirm) { setError('كلمتا المرور غير متطابقتين.'); return; }
    const supabase = getSupabase();
    if (!supabase) return;
    setSaving(true); setError('');
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (updateError) { setError('تعذر حفظ كلمة المرور. أعد المحاولة.'); return; }
    router.replace('/');
  }

  return <main dir="rtl" style={{minHeight:'100vh',display:'grid',placeItems:'center',padding:24,background:'#f4f5f0',fontFamily:'Arial,sans-serif'}}>
    <section style={{width:'min(100%,460px)',background:'#fff',border:'1px solid #e4e9e1',borderRadius:20,padding:32,boxShadow:'0 20px 70px #1b332010'}}>
      <div style={{fontSize:11,fontWeight:800,letterSpacing:2,color:'#47745b'}}>BIGGEST · SECURE ACCESS</div>
      <h1 style={{fontSize:25,margin:'16px 0 8px',color:'#17271e'}}>إعداد كلمة مرور جديدة</h1>
      <p style={{fontSize:13,lineHeight:1.9,color:'#6f7b70'}}>{status}</p>
      {ready && <form onSubmit={savePassword} style={{display:'grid',gap:14,marginTop:22}}>
        <label style={{display:'grid',gap:7,fontSize:12,color:'#334439'}}>كلمة مرور جديدة<input type="password" autoComplete="new-password" minLength={10} required value={password} onChange={e=>setPassword(e.target.value)} style={{padding:13,border:'1px solid #dce4dc',borderRadius:10,outlineColor:'#47745b'}}/></label>
        <label style={{display:'grid',gap:7,fontSize:12,color:'#334439'}}>تأكيد كلمة المرور<input type="password" autoComplete="new-password" minLength={10} required value={confirm} onChange={e=>setConfirm(e.target.value)} style={{padding:13,border:'1px solid #dce4dc',borderRadius:10,outlineColor:'#47745b'}}/></label>
        <button disabled={saving} style={{border:0,borderRadius:10,padding:14,background:'#1c4c39',color:'#fff',fontWeight:700,cursor:'pointer'}}>{saving?'جارٍ الحفظ…':'حفظ كلمة المرور'}</button>
      </form>}
      {error && <p role="alert" style={{fontSize:12,color:'#a83d36',background:'#fff1ef',padding:12,borderRadius:9,marginTop:18}}>{error}</p>}
    </section>
  </main>;
}
