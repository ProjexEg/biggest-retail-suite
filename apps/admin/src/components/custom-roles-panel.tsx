'use client';

/**
 * Custom roles: a named permission set an admin creates ("مسؤول الأونلاين"), gives permissions to,
 * assigns to an account, and deletes when nobody needs it.
 *
 * Why its own screen: the same block used to live inside the permissions matrix, so an admin had to know
 * it was buried there. Everything it calls already existed in the database (create, set permissions,
 * assign, delete) - this screen is the door.
 *
 * Two rules the database enforces and the screen explains instead of hiding:
 *  - an admin can only grant a permission he holds himself (the list is filtered to those);
 *  - a role that is still assigned to somebody cannot be deleted (the screen says who holds it).
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { groupedPermissions, permissionInfo, permissionLabel } from '@/lib/permission-labels';
import { ShieldCheck, Trash2, UserPlus, X } from 'lucide-react';
import { readBack, UNCONFIRMED } from '@/lib/read-back';

type Profile = { id: string; company_id: string; full_name?: string; role: string };
type Role = { id: string; key: string; name_ar: string; branch_scoped: boolean; active: boolean; created_at?: string };
type Staff = { id: string; full_name: string; role: string; custom_role_id: string | null; active: boolean };

export default function CustomRolesPanel({ db, profile, notify }: { db: any; profile: Profile; notify: (message: string) => void }) {
  const [roles, setRoles] = useState<Role[]>([]);
  const [sets, setSets] = useState<Record<string, string[]>>({});
  const [staff, setStaff] = useState<Staff[]>([]);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [grantable, setGrantable] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ key: '', name: '', branchScoped: false });
  const [picked, setPicked] = useState<string[]>([]);
  const [assignFor, setAssignFor] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError('');
    const [rolesRes, setsRes, staffRes, permsRes, mineRes] = await Promise.all([
      db.from('roles').select('id,key,name_ar,branch_scoped,active,created_at').eq('company_id', profile.company_id).order('created_at', { ascending: false }),
      db.from('role_permission_sets').select('role_id,permission,allowed'),
      db.from('profiles_admin').select('id,full_name,role,custom_role_id,active').eq('company_id', profile.company_id).order('full_name'),
      db.from('role_permissions').select('permission'),
      db.rpc('caller_permissions'),
    ]);
    if (rolesRes.error) { setError(rolesRes.error.message || 'تعذر تحميل الأدوار.'); return; }
    setRoles(rolesRes.data || []);
    const map: Record<string, string[]> = {};
    for (const row of setsRes.data || []) if (row.allowed) (map[row.role_id] = [...(map[row.role_id] || []), String(row.permission)]);
    setSets(map);
    setStaff(staffRes.data || []);
    const all = [...new Set<string>((permsRes.data || []).map((r: any) => String(r.permission)))].sort();
    setPermissions(all);
    const mine: string[] = Array.isArray(mineRes.data) ? mineRes.data.map(String) : [];
    setGrantable(profile.role === 'super_admin' ? all : all.filter((p) => mine.includes(p)));
  }, [db, profile.company_id, profile.role]);

  useEffect(() => { void load(); }, [load]);

  // `verify` reads the row back and returns the sentence to show instead of «تم» when it does not hold what was
  // asked for: a role whose permissions were not written is a role that does nothing.
  const run = async (work: () => Promise<any>, ok: string, verify?: (data: any) => Promise<string | null>) => {
    setBusy(true); setError('');
    try {
      const res = await work();
      if (res?.error) throw new Error(res.error.message || 'تعذر تنفيذ العملية.');
      const problem = verify ? await verify(res?.data) : null;
      if (problem) throw new Error(problem);
      notify(ok);
      await load();
      return true;
    } catch (e: any) {
      setError(friendly(e?.message));
      return false;
    } finally { setBusy(false); }
  };

  const reset = () => { setForm({ key: '', name: '', branchScoped: false }); setPicked([]); setEditing(null); };

  const save = async () => {
    const key = form.key.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const name = form.name.trim();
    if (key.length < 3 || name.length < 3) { setError('اكتب اسمًا للدور ومفتاحًا من ٣ أحرف على الأقل.'); return; }
    if (!picked.length) { setError('اختر صلاحية واحدة على الأقل.'); return; }
    const ok = await run(
      () => editing
        ? db.rpc('set_custom_role_permissions', { p_role: editing, p_permissions: picked })
        : db.rpc('create_custom_role', { p_key: key, p_name_ar: name, p_branch_scoped: form.branchScoped, p_permissions: picked }),
      editing ? 'تم تحديث صلاحيات الدور.' : 'تم إنشاء الدور.',
      async (data) => {
        // The permission set is the whole point of a custom role: read it back and count it against what was picked.
        const roleId = editing || (typeof data === 'string' ? data : null);
        if (!roleId) return 'الدور اتعمل لكن مش عارف أتحقق من صلاحياته. حدّث الصفحة وتحقق من الجدول.';
        let query = db.from('role_permission_sets').select('permission').eq('role_id', roleId).eq('allowed', true);
        const { data: stored, error: readError } = await query;
        if (readError) return UNCONFIRMED;
        const saved = (stored || []).map((row: any) => String(row.permission));
        const missing = picked.filter((permission) => !saved.includes(permission));
        if (missing.length) return `الصلاحيات ما اتحفظتش كلها: ${missing.length} من ${picked.length} مش موجودة في الدور. حدّث الصفحة وتحقق.`;
        return null;
      });
    if (ok) reset();
  };

  const holders = useMemo(() => {
    const map: Record<string, Staff[]> = {};
    for (const person of staff) if (person.custom_role_id) (map[person.custom_role_id] = [...(map[person.custom_role_id] || []), person]);
    return map;
  }, [staff]);

  const assign = async (userId: string, roleId: string | null) => {
    // The link is the row on the profile: assign_custom_role answering without an error is not the assignment, and a
    // screen that says «تم الإسناد» over an account that still carries the old role sends the admin away believing it.
    const ok = await run(() => db.rpc('assign_custom_role', { p_user: userId, p_role: roleId }), roleId ? 'تم إسناد الدور.' : 'تم إلغاء إسناد الدور.', async () => {
      const { row: linked, error } = await readBack(db, 'profiles', { id: userId }, 'id,custom_role_id');
      if (error) return UNCONFIRMED;
      if (String(linked?.custom_role_id || '') !== String(roleId || '')) return roleId ? 'الدور ما اتربطش بالحساب. حدّث الصفحة وتحقق قبل إعادة المحاولة.' : 'الدور لسه مربوط بالحساب. حدّث الصفحة وتحقق قبل إعادة المحاولة.';
      return null;
    });
    if (ok) setAssignFor(null);
  };

  return <div className="data-panel custom-roles-panel">
    <div className="panel-heading">
      <div>
        <b>الأدوار المخصصة</b>
        <small>دور باسم تختاره ومجموعة صلاحيات تحددها، يُسند لحساب فوق دوره الأساسي. الدور المخصص يضيف صلاحيات ولا يوسّع نطاق الفرع.</small>
      </div>
    </div>

    {error && <div className="notice error" role="alert">{error}<button type="button" onClick={() => setError('')} aria-label="إغلاق"><X size={14} /></button></div>}

    <div className="table-scroll">
      <table className="pro-table">
        <thead><tr><th>الدور</th><th>المفتاح</th><th>النطاق</th><th>الصلاحيات</th><th>الحالة</th><th>مُسند إلى</th><th /></tr></thead>
        <tbody>
          {roles.length === 0 && <tr><td colSpan={7}>لا توجد أدوار مخصصة بعد. أنشئ أول دور من النموذج أدناه.</td></tr>}
          {roles.map((role) => <tr key={role.id}>
            <td data-label="الدور"><b>{role.name_ar}</b></td>
            <td data-label="المفتاح"><span dir="ltr" className="code-text">{role.key}</span></td>
            <td data-label="النطاق">{role.branch_scoped ? 'مقيّد بفرع' : 'على مستوى الشركة'}</td>
            <td data-label="الصلاحيات">{(sets[role.id] || []).length}</td>
            <td data-label="الحالة">{role.active ? 'نشط' : 'موقوف'}</td>
            <td data-label="مُسند إلى">{(holders[role.id] || []).map((p) => p.full_name).join('، ') || '—'}</td>
            <td data-label="">
              <div className="row-actions">
                <button type="button" className="secondary-action" disabled={busy} onClick={() => { setEditing(role.id); setPicked(sets[role.id] || []); setForm({ key: role.key, name: role.name_ar, branchScoped: !!role.branch_scoped }); }}>تعديل الصلاحيات</button>
                <button type="button" className="table-action danger" disabled={busy || (holders[role.id] || []).length > 0}
                  title={(holders[role.id] || []).length > 0 ? 'الدور مُسند إلى حساب — ألغِ الإسناد أولًا' : undefined}
                  onClick={() => { if (window.confirm(`حذف الدور «${role.name_ar}»؟`)) void run(() => db.rpc('delete_custom_role', { p_role: role.id }), 'تم حذف الدور.'); }}>
                  <Trash2 size={12} /> حذف
                </button>
              </div>
            </td>
          </tr>)}
        </tbody>
      </table>
    </div>

    <form className="form-grid custom-role-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <label className="form-field"><span>اسم الدور (كما يظهر للمستخدم)</span>
        <input required value={form.name} disabled={!!editing} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="مسؤول الأونلاين" /></label>
      <label className="form-field"><span>المفتاح (حروف إنجليزية)</span>
        <input required value={form.key} disabled={!!editing} onChange={(e) => setForm({ ...form, key: e.target.value })} placeholder="online_manager_custom" dir="ltr" /></label>
      <label className="form-field"><span>النطاق</span>
        <select value={form.branchScoped ? '1' : '0'} disabled={!!editing} onChange={(e) => setForm({ ...form, branchScoped: e.target.value === '1' })}>
          <option value="0">على مستوى الشركة</option>
          <option value="1">مقيّد بفرع صاحبه</option>
        </select></label>
      <div className="form-field permissions-picker">
        <span>الصلاحيات{grantable.length < permissions.length ? ' (المتاح لك فقط)' : ''}</span>
        <div className="permission-list">
          {groupedPermissions(grantable).map(({ group, keys }) => <fieldset key={group}>
            <legend>{group}</legend>
            {keys.map((permission) => <label key={permission} className="permission-item">
              <input type="checkbox" checked={picked.includes(permission)} onChange={() => setPicked((cur) => cur.includes(permission) ? cur.filter((p) => p !== permission) : [...cur, permission])} />
              <span><b>{permissionLabel(permission)}</b><small>{permissionInfo(permission).meaning}</small></span>
            </label>)}
          </fieldset>)}
          {grantable.length === 0 && <small className="form-hint">لا تمتلك صلاحيات تسمح لك بإنشاء دور.</small>}
        </div>
      </div>
      <div className="form-actions">
        <button type="submit" className="primary-action" disabled={busy}>{editing ? 'حفظ الصلاحيات' : 'إنشاء الدور'} <ShieldCheck size={15} /></button>
        {editing && <button type="button" className="secondary-action" onClick={reset}>إلغاء التعديل</button>}
      </div>
    </form>

    <div className="panel-heading sub"><div><b>إسناد الأدوار للحسابات</b><small>الحساب يحتفظ بدوره الأساسي؛ الدور المخصص يضيف صلاحيات فوقه.</small></div></div>
    <div className="table-scroll">
      <table className="pro-table">
        <thead><tr><th>الحساب</th><th>الدور الأساسي</th><th>الدور المخصص</th><th /></tr></thead>
        <tbody>
          {staff.map((person) => <tr key={person.id}>
            <td data-label="الحساب">{person.full_name}{!person.active && <small className="muted"> (موقوف)</small>}</td>
            <td data-label="الدور الأساسي">{person.role}</td>
            <td data-label="الدور المخصص">{roles.find((r) => r.id === person.custom_role_id)?.name_ar || '—'}</td>
            <td data-label="">
              {assignFor === person.id
                ? <select autoFocus defaultValue={person.custom_role_id || ''} disabled={busy}
                    onChange={(e) => void assign(person.id, e.target.value || null)}
                    onBlur={() => setAssignFor(null)}>
                    <option value="">بدون دور مخصص</option>
                    {roles.filter((r) => r.active).map((r) => <option key={r.id} value={r.id}>{r.name_ar}</option>)}
                  </select>
                : <button type="button" className="secondary-action" disabled={busy || person.id === profile.id || roles.length === 0}
                    title={person.id === profile.id ? 'لا يمكنك تغيير دورك أنت' : undefined}
                    onClick={() => setAssignFor(person.id)}><UserPlus size={13} /> إسناد</button>}
            </td>
          </tr>)}
        </tbody>
      </table>
    </div>
  </div>;
}

/** Database refusals arrive as codes; the person reading the screen gets a sentence instead. */
function friendly(message?: string) {
  const code = String(message || '');
  if (code.includes('ROLE_IN_USE')) return 'الدور مُسند إلى حساب — ألغِ الإسناد ثم احذفه.';
  if (code.includes('ROLE_NOT_FOUND')) return 'الدور غير موجود أو موقوف.';
  if (code.includes('INVALID_ROLE_KEY')) return 'المفتاح يجب أن يبدأ بحرف إنجليزي ويحتوي حروفًا وأرقامًا وشرطة سفلية فقط.';
  if (code.includes('INVALID_ROLE_NAME')) return 'اسم الدور قصير جدًا.';
  if (code.includes('EMPTY_PERMISSION_SET')) return 'اختر صلاحية واحدة على الأقل.';
  if (code.includes('CANNOT_CHANGE_OWN_ROLE')) return 'لا يمكنك تغيير دورك أنت.';
  if (code.includes('FORBIDDEN') || code.includes('PERMISSION')) return 'لا تملك صلاحية هذا الإجراء.';
  if (code.includes('STAFF_NOT_FOUND')) return 'الحساب غير موجود.';
  return code || 'تعذر تنفيذ العملية.';
}
