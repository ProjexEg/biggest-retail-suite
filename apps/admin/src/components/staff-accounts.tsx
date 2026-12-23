'use client';

import { workerFetch } from '@/lib/authed-fetch';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { TablePager, usePager } from './table-pager';
import { fmtDateTime } from '@/lib/format';
import { readBack, UNCONFIRMED } from '@/lib/read-back';

/**
 * Account sign-in management: the email and the password of an account, and the custom role attached to it.
 * The email lives only in Supabase Auth, so both the list and the change go through the API Worker, which holds
 * the service key and enforces the rules: super admin for anyone, admin only for the roles below it, never an
 * admin touching another admin, and your own credentials only with your current password.
 */

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8787';
// The roles an account can hold today. Retired labels (accountant, cashier, branch_manager) are not offered or named:
// an account that still carries one shows its stored value, which is a data problem to fix, not a role to describe.
const ROLE_LABEL: Record<string, string> = {
  super_admin: 'سوبر أدمن', admin: 'مدير نظام', branch: 'فرع', stock_keeper: 'مسؤول مخزون',
  online_manager: 'مسؤول أونلاين', server_operator: 'مسؤول السيرفر المحلي',
};
const ERRORS: Record<string, string> = {
  SUPER_ADMIN_REQUIRED: 'هذا الحساب لا يعدّله إلا السوبر أدمن.',
  CURRENT_PASSWORD_REQUIRED: 'لتغيير بيانات دخولك اكتب كلمة المرور الحالية أولًا.',
  CURRENT_PASSWORD_INVALID: 'كلمة المرور الحالية غير صحيحة.',
  EMAIL_CONFIRM_MISMATCH: 'اكتب البريد الجديد مرتين متطابقتين.',
  ACCOUNT_ALREADY_EXISTS: 'هذا البريد مرتبط بحساب آخر بالفعل.',
  PASSWORD_TOO_WEAK: 'كلمة المرور ضعيفة. اختر كلمة أقوى.',
  CANNOT_CHANGE_OWN_ROLE: 'لا يمكنك تغيير دورك المخصص لنفسك. اطلب من سوبر أدمن.',
  ROLE_IN_USE: 'الدور مستخدم على حسابات؛ أزله عنهم أولًا.',
  FORBIDDEN: 'لا تملك صلاحية هذا الإجراء.',
  AUTH_REQUIRED: 'انتهت جلسة الدخول. سجّل الدخول من جديد.',
  INVALID_SESSION: 'انتهت جلسة الدخول. سجّل الدخول من جديد.',
  NOTHING_TO_CHANGE: 'لم يتم إدخال بريد أو كلمة مرور جديدة.',
  CANNOT_DELETE_SELF: 'لا يمكنك حذف حسابك أنت. اطلب من مدير آخر حذفه.',
  LOGIN_DELETE_FAILED: 'تعذر حذف بيانات الدخول، فالحساب ما زال يقدر يسجّل. أعد المحاولة.',
  PROFILE_DELETE_FAILED: 'الحساب مااتحذفش لأن ليه شغل مسجل في النظام. استخدم «إيقاف» بدل الحذف.',
  CANNOT_STOP_SELF: 'لا يمكنك إيقاف حسابك أنت. اطلب من مدير آخر إيقافه.',
  ACCOUNT_STATE_UNCONFIRMED: 'الحالة مااتغيرتش زي ما اتطلبت. راجع الصف قبل إعادة المحاولة.',
  ACCOUNT_STATE_FAILED: 'تعذر تغيير حالة الحساب.',
};
const explain = (code: string | undefined, fallback: string) => (code && ERRORS[code]) || fallback;
const when = (v: string | null) => fmtDateTime(v);

type Props = { db: any; profile: { id: string; company_id: string; role: string }; notify: (m: string) => void };

export default function StaffAccountsPanel({ db, profile, notify }: Props) {
  const [rows, setRows] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [query, setQuery] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<any | null>(null);
  const [form, setForm] = useState({ email: '', confirmEmail: '', password: '', currentPassword: '' });
  const [customRole, setCustomRole] = useState<string>('');
  useEffect(() => { setCustomRole(selected?.customRoleId || ''); }, [selected]);

  const load = useCallback(async () => {
    setErr('');
    let response: Response;
    try {
      response = await workerFetch(db, `${API}/v1/admin/staff/accounts`, { signal: AbortSignal.timeout(20_000) });
    } catch {
      setErr('تعذر الوصول إلى خدمة الحسابات. تحقق من الاتصال ثم أعد المحاولة.');
      return;
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) { setErr(explain(String(body.error || ''), body.message || 'تعذر تحميل الحسابات.')); return; }
    setRows(body.rows || []);
    const [roleRes, branchRes] = await Promise.all([
      db.from('roles').select('id,key,name_ar,active').eq('company_id', profile.company_id).eq('active', true).order('name_ar'),
      db.from('branches').select('id,name,active').eq('company_id', profile.company_id).order('name'),
    ]);
    setRoles(roleRes.data || []);
    setBranches(branchRes.data || []);
  }, [db, profile.company_id]);

  useEffect(() => { void load(); }, [load]);

  const branchName = (id: string | null) => branches.find((b) => b.id === id)?.name || '—';
  const roleName = (id: string | null) => roles.find((r) => r.id === id)?.name_ar || '—';
  const filtered = useMemo(() => rows.filter((r) => `${r.fullName} ${r.email || ''} ${ROLE_LABEL[r.role] || r.role}`.toLowerCase().includes(query.toLowerCase())), [rows, query]);

  async function post(payload: Record<string, unknown>, okMessage: string) {
    setBusy(true); setErr('');
    try {
      const response = await workerFetch(db, `${API}/v1/admin/staff/credentials`, {
        method: 'POST',
        signal: AbortSignal.timeout(20_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        // The toast used to blame the data for every failure, including a 401 from the worker, which is why a session
        // problem read as "check the form". The status decides the message now.
        const code = String(body.error || '');
        if (response.status === 401) { setErr('انتهت جلسة الدخول ولم يتم حفظ التغيير. سجّل الدخول من جديد ثم أعد المحاولة.'); return false; }
        if (response.status === 403) { setErr('حسابك لا يملك صلاحية تعديل بيانات الدخول. اطلب من مدير النظام منحك الصلاحية.'); return false; }
        if (response.status >= 500) { setErr(`تعذر حفظ التغيير بسبب خطأ في الخادم (${response.status}${code ? ` · ${code}` : ''}). لم يُحفظ أي تغيير — أعد المحاولة، ولو تكرر أبلغ مدير النظام.`); return false; }
        setErr(explain(code, body.message || 'تعذر تنفيذ التغيير.'));
        return false;
      }
      notify(body.passwordChanged && body.sessionsRevoked ? `${okMessage} — وتم إنهاء جلسات الحساب المفتوحة (${body.sessionsRevoked}).` : okMessage);
      setForm({ email: '', confirmEmail: '', password: '', currentPassword: '' });
      await load();
      return true;
    } finally { setBusy(false); }
  }

  async function saveCustomRole() {
    if (!selected) return;
    setBusy(true); setErr('');
    try {
      const { error } = await db.rpc('assign_custom_role', { p_user: selected.id, p_role: customRole || null });
      if (error) { setErr(explain(String(error.message || ''), 'تعذر تعيين الدور المخصص.')); return; }
      // The link is the row on the profile: the screen says the role changed only once the account carries it.
      const { row: linked, error: linkRead } = await readBack(db, 'profiles', { id: selected.id }, 'id,custom_role_id');
      if (linkRead) { setErr(UNCONFIRMED); return; }
      if (String(linked?.custom_role_id || '') !== String(customRole || '')) {
        setErr(customRole ? 'الدور المخصص ما اتربطش بالحساب. حدّث الصفحة وتحقق قبل إعادة المحاولة.' : 'الدور المخصص لسه مربوط بالحساب. حدّث الصفحة وتحقق قبل إعادة المحاولة.');
        return;
      }
      notify(customRole ? 'تم تعيين الدور المخصص' : 'تم إزالة الدور المخصص');
      setSelected({ ...selected, customRoleId: customRole || null });
      await load();
    } finally { setBusy(false); }
  }

  /**
   * Stop an account, or let it back in.
   *
   * Deleting is refused while the account owns anything — a device it registered, a sale, a shift — and until now the
   * only advice was to stop it somewhere that did not exist. This is that place: the account keeps its history, loses
   * every open session, and cannot sign in until it is turned back on. The row is read back before the screen says so.
   */
  async function toggleActive(row: any) {
    if (!row) return;
    const next = !(row.active === true);
    if (!next && !window.confirm(`إيقاف حساب «${row.fullName}»؟\n\nهيخرج من كل الأجهزة ومش هيقدر يسجّل دخول لحد ما ترجّعه. شغله وفواتيره بتفضل زي ما هي.`)) return;
    setBusy(true); setErr('');
    try {
      const response = await workerFetch(db, `${API}/v1/admin/staff/${row.id}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ active: next }), signal: AbortSignal.timeout(20_000),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { setErr(explain(String(body.error || ''), body.message || 'تعذر تغيير حالة الحساب.')); return; }
      notify(next ? 'تم تنشيط الحساب.' : `تم إيقاف الحساب${body.sessionsRevoked ? ` وإنهاء ${body.sessionsRevoked} جلسة مفتوحة` : ''}.`);
      if (selected?.id === row.id) setSelected({ ...selected, active: next });
      await load();
    } catch {
      setErr('تعذر الوصول إلى خدمة الحسابات. تحقق من الاتصال ثم أعد المحاولة.');
    } finally { setBusy(false); }
  }

  // Removing an account is the only way back from a mistake, so it says what it removes before it removes it, and it
  // never offers itself for your own account.
  async function removeAccount() {
    if (!selected) return;
    const ok = window.confirm(`حذف حساب «${selected.fullName}» نهائيًا؟\n\nهيتشال الدخول والصلاحيات، ومابقاش يقدر يسجّل دخول. الفواتير والحركات اللي عملها بتفضل في السجلات. العملية مالهاش رجوع.`);
    if (!ok) return;
    setBusy(true); setErr('');
    try {
      const response = await workerFetch(db, `${API}/v1/admin/staff/${selected.id}`, { method: 'DELETE', signal: AbortSignal.timeout(20_000) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { setErr(explain(String(body.error || ''), body.message || 'تعذر حذف الحساب.')); return; }
      notify('تم حذف الحساب.');
      setSelected(null);
      await load();
    } catch {
      setErr('تعذر الوصول إلى خدمة الحسابات. تحقق من الاتصال ثم أعد المحاولة.');
    } finally { setBusy(false); }
  }

  const isSelf = selected?.id === profile.id;
  // The accounts table pages like every other list in the console.
  const pager = usePager(filtered);

  return <>
    <section className="data-panel">
      <div className="panel-heading"><div><b>حسابات الدخول (البريد وكلمة المرور)</b><small>البريد وكلمة المرور يُداران من نظام الدخول مباشرة. تغيير كلمة المرور ينهي كل جلسات ذلك الحساب. لا يُعرض أي كلمة مرور هنا أبدًا.</small></div></div>
      {err && !selected && <div className="notice error" role="alert">{err}</div>}
      <label className="table-search" style={{ display: 'inline-flex', gap: 8, marginBottom: 12 }}>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ابحث بالاسم أو البريد…" />
      </label>
      <div className="table-scroll"><table className="pro-table">
        <thead><tr><th>الاسم</th><th>البريد</th><th>الدور</th><th>الفرع</th><th>دور مخصص</th><th>الحالة</th><th>آخر دخول</th><th /></tr></thead>
        <tbody>{filtered.length ? pager.slice.map((r) => <tr key={r.id}>
          <td>{r.fullName}</td>
          <td><span dir="ltr">{r.email || '—'}</span></td>
          <td>{ROLE_LABEL[r.role] || r.role}</td>
          <td>{branchName(r.branchId)}</td>
          <td>{roleName(r.customRoleId)}</td>
          <td>{r.active ? 'نشط' : 'موقوف'}</td>
          <td>{when(r.lastSignInAt)}</td>
          <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className="secondary-action" onClick={() => { setSelected(r); setErr(''); }}>إدارة الدخول</button>
            {r.id !== profile.id && <button className={r.active ? 'danger-action' : 'secondary-action'} disabled={busy} onClick={() => void toggleActive(r)}>{r.active ? 'إيقاف' : 'تنشيط'}</button>}
          </td>
        </tr>) : <tr><td colSpan={8}>لا توجد حسابات.</td></tr>}</tbody>
      </table></div>
      {filtered.length > 0 && <TablePager pager={pager} label="حساب"/>}
    </section>

    {selected && <section className="data-panel">
      <div className="panel-heading"><div><b>إدارة دخول: {selected.fullName}</b><small>{ROLE_LABEL[selected.role] || selected.role} · {selected.email || 'بلا بريد'} {isSelf ? '· هذا حسابك، ويلزم إدخال كلمة المرور الحالية' : ''}</small></div>
        <button className="secondary-action" onClick={() => setSelected(null)}>إغلاق</button></div>
      {err && <div className="notice error" role="alert">{err}</div>}
      <form className="form-grid stack-12" onSubmit={(event) => event.preventDefault()}>
        <input type="text" name="username" autoComplete="username" value={selected.email || ''} readOnly hidden />
        <label className="form-field"><span>البريد الإلكتروني الجديد</span><input dir="ltr" type="email" autoComplete="username" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder={selected.email || 'name@company.com'} /></label>
        {isSelf && <label className="form-field"><span>اكتب البريد الجديد مرة أخرى</span><input dir="ltr" type="email" autoComplete="username" value={form.confirmEmail} onChange={(e) => setForm({ ...form, confirmEmail: e.target.value })} /></label>}
        <div><button type="button" className="primary-action" disabled={busy || !form.email} onClick={() => void post({ userId: selected.id, email: form.email.trim(), confirmEmail: form.confirmEmail.trim() || undefined, currentPassword: form.currentPassword || undefined }, 'تم تحديث البريد')}>حفظ البريد</button></div>

        <label className="form-field"><span>كلمة مرور جديدة (١٠ أحرف على الأقل)</span><input dir="ltr" type="password" name="new-password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
        {isSelf && <label className="form-field"><span>كلمة المرور الحالية</span><input dir="ltr" type="password" name="current-password" autoComplete="current-password" value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} /></label>}
        <div><button type="button" className="primary-action" disabled={busy || form.password.length < 10} onClick={() => void post({ userId: selected.id, password: form.password, currentPassword: form.currentPassword || undefined }, 'تم تحديث كلمة المرور')}>حفظ كلمة المرور</button></div>

        <label className="form-field"><span>دور مخصص (يضيف صلاحيات فوق الدور الأساسي)</span>
          <select value={customRole} onChange={(e) => setCustomRole(e.target.value)} disabled={isSelf}>
            <option value="">بدون دور مخصص</option>
            {roles.map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
          </select>
        </label>
        <div><button type="button" className="secondary-action" disabled={busy || isSelf} onClick={() => void saveCustomRole()}>حفظ الدور المخصص</button>
          {isSelf && <small className="form-hint" style={{ marginInlineStart: 8 }}>لا يمكنك تعديل دورك المخصص بنفسك.</small>}</div>
        <div className="danger-zone">
          <div><b>حذف الحساب</b><small>يشيل الدخول والصلاحيات نهائيًا. الحركات والفواتير اللي عملها بتفضل زي ما هي.</small></div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {!isSelf && <button type="button" className="secondary-action" disabled={busy} onClick={() => void toggleActive(selected)}>{selected.active ? 'إيقاف الحساب' : 'تنشيط الحساب'}</button>}
            <button type="button" className="danger-action" disabled={busy || isSelf} onClick={() => void removeAccount()}>حذف الحساب</button>
          </div>
        </div>
      </form>
    </section>}
  </>;
}
