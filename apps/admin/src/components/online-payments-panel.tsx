'use client';
/**
 * Where an online order's money goes.
 *
 * The database has decided this since migration 0105: `online_payment_settings` names the cashbox that receives an
 * online order's money and whether the recording is on. Nothing in any screen could set it, so the row was either
 * written by hand or never written at all — and an order marked paid never reached a cashbox. This is that screen.
 *
 * It says what it can actually prove. If the table or the function is not on this database yet, it says so instead of
 * offering a control that saves nothing.
 */
import { useCallback, useEffect, useState } from 'react';
import { friendlyDbError } from '@/lib/errors';
import { Save, Wallet } from 'lucide-react';
import { readBack, UNCONFIRMED } from '@/lib/read-back';

type Cashbox = { id: string; name: string; branch_id?: string | null };
type Props = { db: any; profile: { id: string; company_id: string; role: string } | null };

const missingRelation = (error: any) => {
  const code = String(error?.code || '');
  const message = String(error?.message || '');
  return code === '42P01' || code === 'PGRST205' || code === 'PGRST202' || /does not exist|schema cache|not find the (table|function)/i.test(message);
};

export function OnlinePaymentsPanel({ db, profile }: Props) {
  const [cashboxes, setCashboxes] = useState<Cashbox[]>([]);
  const [cashbox, setCashbox] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [note, setNote] = useState('');
  const [state, setState] = useState<'loading' | 'missing' | 'ready'>('loading');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  // set_online_payment_destination asks for finance.manage, so the screen asks the same question instead of deciding by
  // role: a custom role that holds the permission could not edit, and an admin without it was offered a form the
  // database would refuse.
  const [canEdit, setCanEdit] = useState(false);
  useEffect(() => {
    if (!db || !profile) return;
    if (profile.role === 'super_admin') { setCanEdit(true); return; }
    let alive = true;
    db.rpc('caller_permissions').then(({ data }: any) => {
      if (alive) setCanEdit(Array.isArray(data) && data.map(String).includes('finance.manage'));
    }).catch(() => { if (alive) setCanEdit(false); });
    return () => { alive = false; };
  }, [db, profile]);

  const load = useCallback(async () => {
    if (!db || !profile) return;
    setState('loading'); setError('');
    const [boxes, row] = await Promise.all([
      db.from('cashboxes').select('id,name,branch_id').eq('company_id', profile.company_id).eq('active', true).order('name'),
      db.from('online_payment_settings').select('cashbox_id,enabled,note').eq('company_id', profile.company_id).maybeSingle(),
    ]);
    setCashboxes(Array.isArray(boxes.data) ? boxes.data : []);
    if (row.error && missingRelation(row.error)) { setState('missing'); return; }
    if (row.error) { setError(friendlyDbError(row.error.message)); setState('ready'); return; }
    setCashbox(row.data?.cashbox_id || '');
    setEnabled(Boolean(row.data?.enabled));
    setNote(row.data?.note || '');
    setState('ready');
  }, [db, profile]);

  useEffect(() => { void load(); }, [load]);

  async function save() {
    if (!db || !profile) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const { error: failure } = await db.rpc('set_online_payment_destination', {
        p_cashbox: cashbox || null,
        p_enabled: enabled,
        p_note: note.trim() || null,
      });
      if (failure) throw failure;
      // The row is the answer: this screen decides where money lands, so it reads back the cashbox and the switch
      // before it says it saved them. A blank box is stored as null, which is the same «not set».
      const { row: stored, error: readError } = await readBack(db, 'online_payment_settings', { company_id: profile.company_id }, 'cashbox_id,enabled,note');
      if (readError) throw new Error(UNCONFIRMED);
      if (!stored) throw new Error('إعداد تحصيل الطلبات مش محفوظ: مفيش صف للشركة. أعد المحاولة، وإن تكرر الأمر راجع migration 0212.');
      if (Boolean(stored.enabled) !== enabled) throw new Error(`التحصيل ما اتغيّرش: الصف لسه بيقول ${stored.enabled ? 'مفعّل' : 'متوقف'}. حدّث الصفحة وتحقق.`);
      if ((stored.cashbox_id || '') !== (cashbox || '')) throw new Error('الخزينة ما اتغيّرتش: الصف محفوظ بخزينة تانية. حدّث الصفحة وتحقق.');
      setMessage(enabled && cashbox ? 'تم الحفظ، والصف المحفوظ يشير للخزينة دي. كل طلب أونلاين يتأكد دفعه بعد كده يتسجل فيها.' : 'تم الحفظ. التحصيل التلقائي متوقف لحد ما تختار خزينة وتفعّله.');
    } catch (reason: any) {
      setError(missingRelation(reason)
        ? 'قاعدة البيانات لسه ما فيهاش دالة الحفظ دي (migration 0212). الشاشة جاهزة، لكن الحفظ مش هينفع قبل تطبيق الترحيل.'
        : String(reason?.message || reason));
    } finally { setBusy(false); }
  }

  return <section className="data-panel">
    <div className="panel-heading"><div><b>فلوس الطلبات الأونلاين</b><small>الخزينة اللي بتستقبل فلوس طلبات الموقع لما يتأكد دفعها، وهل التحصيل يتسجل تلقائي.</small></div><span className={`soft-tag${enabled && cashbox ? '' : ' soft-tag-muted'}`}>{enabled && cashbox ? 'التحصيل شغال' : 'التحصيل متوقف'}</span></div>
    {state === 'loading' && <p className="form-hint">جارٍ تحميل إعداد التحصيل…</p>}
    {state === 'missing' && <div className="notice error">قاعدة البيانات لسه ما فيهاش جدول <b>online_payment_settings</b> (migration 0212). من غير الترحيل ده مفيش مكان لتحديد الخزينة، ومفيش حاجة هتتسجل. الشاشة هتفضل مقفولة لحد ما الترحيل يتطبق.</div>}
    {state === 'ready' && <>
      <div className="form-grid">
        <label>الخزينة اللي تستقبل الفلوس<select value={cashbox} disabled={busy || !canEdit} onChange={event => setCashbox(event.target.value)}><option value="">بدون تحديد</option>{cashboxes.map(box => <option key={box.id} value={box.id}>{box.name}</option>)}</select></label>
        <label className="template-check"><input type="checkbox" checked={enabled} disabled={busy || !canEdit} onChange={event => setEnabled(event.target.checked)}/> تسجيل التحصيل تلقائي في الخزينة</label>
        <label className="category-wide">ملاحظة داخلية<input value={note} maxLength={200} disabled={busy || !canEdit} onChange={event => setNote(event.target.value)} placeholder="مثال: تحصيل أونلاين — مراجعة أسبوعية"/></label>
      </div>
      <p className="form-hint">{cashboxes.length ? 'الطلبات المؤكدة الدفع بتتسجل حركة دخل في الخزينة دي، والاسترداد بيتسجل حركة خروج. كل طلب بيتسجل مرة واحدة.' : 'مفيش خزائن مفعّلة على الشركة. أنشئ خزينة من وحدة الخزائن الأول.'}</p>
      {!canEdit && <p className="form-hint">تعديل الخزينة محتاج صلاحية «إدارة الخزائن والمصروفات». اطلبها من مدير النظام.</p>}
      {error && <div className="inline-error">{error}</div>}
      {message && <div className="notice success">{message}</div>}
      <button type="button" className="primary-action" disabled={busy || !canEdit || (enabled && !cashbox)} onClick={() => void save()}><Save size={15}/>{busy ? 'جارٍ الحفظ…' : 'حفظ إعداد التحصيل'}<Wallet size={15}/></button>
    </>}
  </section>;
}
