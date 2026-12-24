'use client';

import { cairoNextDay, cairoStartOfDay, fetchAllPages, safeSearch } from '../lib/table-utils';
import ServerTable, { type Col, type FilterDef } from './data-table';
import { Table } from './dashboard-panels';
import { PermissionGrantsTable, AttendanceEventsTable } from './server-panels';
import StaffAccountsPanel from './staff-accounts';
import DeviceSettingsPanel from './device-settings-panel';
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { scopeAttendancePeople } from '@/lib/attendance-scope';
import { PERMISSION_GROUPS, groupedPermissions, permissionInfo, permissionLabel } from '@/lib/permission-labels';
import { INVENTORY_MODES, inventoryMode } from '@/lib/inventory-modes';
import { cairoToday, fmtDateTime, fmtTime } from '@/lib/format';
import { readBack, MISSING_ROW, UNCONFIRMED } from '@/lib/read-back';
import { Check } from 'lucide-react';

/** Devices created by the demo seed (supabase/seed/demo.sql); they never check in from a real branch. */
const DEMO_DEVICE_IDS = ['POS-DCAI','POS-DALX','POS-DTNT','POS2-DCAI','POS2-DALX','POS2-DTNT','OLDPC-DCAI','WAREHOUSE-1'];

/**
 * Governance panels: approvals, role/permission matrix, sensitive-action levels, staff, attendance administration,
 * governed settings registry, feature switches and device registration.
 * Every action goes through a SECURITY DEFINER RPC (supabase/migrations 0021/0022); the UI never writes tables directly.
 */

type Db = any;
type Profile = { id: string; company_id: string; branch_id: string | null; full_name: string; role: string };
type Props = { db: Db; profile: Profile; notify: (m: string) => void };

// The roles the app offers. The database type still carries retired labels (cashier, accountant, branch_manager)
// so old rows can be read, but nothing offers them: no column here, no option in the staff form, no nav entry.
const ROLES = ['super_admin', 'admin', 'branch', 'stock_keeper', 'online_manager', 'server_operator'] as const;
const ROLE_LABEL: Record<string, string> = {
  // The stored values are old names; what a user reads is the current model: no "branch manager", a branch user.
  super_admin: 'سوبر أدمن', admin: 'مدير نظام', branch: 'فرع', stock_keeper: 'مسؤول مخزون', accountant: 'محاسب', cashier: 'كاشير', online_manager: 'مسؤول أونلاين', server_operator: 'مسؤول السيرفر المحلي',
};
const LEVEL_LABEL: Record<string, string> = { free: 'بدون موافقة إضافية', grant_required: 'بعد موافقة مؤقتة', super_admin: 'للسوبر أدمن فقط' };
const COLORS: Record<string, string> = { green: 'أخضر', blue: 'أزرق', red: 'أحمر', yellow: 'أصفر', orange: 'برتقالي', grey: 'رمادي' };
const COLOR_HEX: Record<string, string> = { green: '#16a34a', blue: '#2563eb', red: '#dc2626', yellow: '#ca8a04', orange: '#ea580c', grey: '#6b7280' };
const RULE_LABEL: Record<string, string> = {
  clock_in_on_time: 'حضور في الموعد', clock_in_early: 'حضور مبكر', clock_in_late: 'حضور متأخر',
  clock_out_on_time: 'انصراف في الموعد', clock_out_overtime: 'انصراف بعد الموعد (إضافي)', clock_out_early: 'انصراف مبكر', absence: 'غياب',
};
const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

const ERRORS: Record<string, string> = {
  FORBIDDEN: 'ليست لديك صلاحية لهذه العملية.',
  SUPER_ADMIN_REQUIRED: 'هذه العملية للسوبر أدمن فقط.',
  GRANT_REQUIRED: 'هذه العملية الحساسة تحتاج تصريحًا من السوبر أدمن. أرسل طلب تصريح من تبويب الموافقات ثم أعد المحاولة.',
  INVALID_GRACE: 'مدة السماح يجب أن تكون بين 0 و180 دقيقة.',
  INVALID_NAME: 'الاسم قصير جدًا.',
  INVALID_POINTS: 'النقاط يجب أن تكون بين -50 و50.',
  LAST_SUPER_ADMIN: 'لا يمكن إزالة آخر سوبر أدمن في النظام.',
  MONTH_CLOSED: 'هذا الشهر مغلق؛ التعديلات تسجل كتصحيحات.',
  // Permissions matrix and custom roles: the database answers in codes, and the admin should read why.
  UNKNOWN_PERMISSION: 'اسم الصلاحية غير معروف للنظام. اخترها من القائمة بدل كتابتها.',
  EMPTY_PERMISSION_SET: 'اختر صلاحية واحدة على الأقل قبل الحفظ.',
  SUPER_ADMIN_IS_FIXED: 'صلاحيات السوبر أدمن ثابتة ولا تُعدّل من المصفوفة.',
  ROLE_NOT_FOUND: 'هذا الدور غير موجود في الشركة.',
  ROLE_KEY_EXISTS: 'تعذر إنشاء الدور. أعد المحاولة.',
  INVALID_ROLE_KEY: 'تعذر تجهيز الدور الجديد. أعد إنشاءه باسم واضح.',
  INVALID_ROLE_NAME: 'اسم الدور قصير جدًا.',
  ROLE_IN_USE: 'الدور مسند لحسابات. أزله عنها أولًا.',
  INVALID_LEVEL: 'مستوى العملية غير معروف.',
  UNKNOWN_ACTION: 'هذه العملية غير مسجّلة في العمليات الحساسة.',
  // Approvals inbox.
  REQUEST_ALREADY_OPEN: 'لديك طلب مفتوح لنفس الصلاحية. انتظر قراره أو استخدم التصريح الحالي أولًا.',
  REQUEST_NOT_PENDING: 'هذا الطلب لم يعد معلّقًا؛ تم البتّ فيه بالفعل.',
  INVALID_GRANT: 'مدة التصريح يجب أن تكون بين دقيقة و1440 دقيقة، وعدد الاستخدامات بين 1 و10.',
  INVALID_PERMISSION_REQUEST: 'اكتب سببًا واضحًا (8 أحرف على الأقل) واختر العملية.',
  UNKNOWN_SENSITIVE_ACTION: 'هذه العملية غير موجودة في قائمة العمليات الحساسة.',
  CANNOT_DECIDE_OWN_REQUEST: 'لا يمكنك البتّ في طلبك أنت. اطلب من سوبر أدمن آخر.',
  ALREADY_DECIDED: 'تم البتّ في هذا الطلب بالفعل.',
  // Settings registry.
  SETTING_OUT_OF_RANGE: 'القيمة خارج الحدود المسموحة لهذا الإعداد.',
  INVALID_SETTING_VALUE: 'نوع القيمة لا يطابق نوع الإعداد (رقم/نعم-لا/نص).',
  UNKNOWN_SETTING: 'هذا المفتاح غير معروف للنظام.',
};

// Which code path actually reads each setting. Read from the live database and the five apps: no function, worker or
// screen outside this table reads any of these keys, so the screen says so instead of implying the value is in force.
// Which code path reads each setting. The list lives in one JSON file that this screen and the generated page in
// docs/SETTINGS-CATALOGUE.md both read (scripts/settings-catalogue.mjs), because the two drifting apart is how a screen
// ends up telling an admin that a working switch does nothing.
import SETTING_CONSUMERS from '../lib/settings-consumers.json';
const CONSUMERS: Record<string, { consumer: string; state: string }> = Object.fromEntries(
  (SETTING_CONSUMERS as { key: string; consumer: string; state: string }[]).map((row) => [row.key, row]),
);
const STATE_LABEL: Record<string, string> = { wired: 'مقروء', till: 'بيوصل للتِل', removed: 'مُزال' };
// A key this file has never heard of is "not documented", not "nothing reads it": the screen may not assert an absence
// it has not checked.
function consumerFor(key: string): { text: string; state: string } {
  const row = CONSUMERS[key];
  if (!row) return { text: 'مش موثّق في كتالوج الإعدادات — راجعه قبل ما تعتمد عليه.', state: 'unknown' };
  return { text: row.consumer, state: STATE_LABEL[row.state] || row.state };
}
function explain(e: unknown): string {
  const msg = e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as any).message) : String(e);
  for (const key of Object.keys(ERRORS)) if (msg.includes(key)) return ERRORS[key];
  if (['اختر صلاحية واحدة على الأقل.', 'اكتب اسمًا للدور من ٣ أحرف على الأقل.'].includes(msg)) return msg;
  console.error('[governance] action failed', e);
  return 'تعذر تنفيذ العملية. أعد المحاولة، وإذا تكرر الخطأ تواصل مع مدير النظام.';
}

function PermissionMeaning({ code }: { code: string }) {
  const info = permissionInfo(code);
  return <div className="permission-meaning"><b>{permissionLabel(code)}</b><span>{info.meaning}</span>{info.sensitive && <span className="permission-sensitive"><strong>حساسة:</strong> {info.sensitive}</span>}</div>;
}

function Box({ title, sub, tools, children }: { title: string; sub?: string; tools?: ReactNode; children: ReactNode }) {
  return <section className="data-panel"><div className="panel-heading"><div><b>{title}</b>{sub && <small>{sub}</small>}</div>{tools}</div>{children}</section>;
}
function Grid({ headers, rows, empty = 'لا توجد بيانات' }: { headers: string[]; rows: ReactNode[][]; empty?: string }) {
  return <div className="table-scroll"><table className="pro-table"><thead><tr>{headers.map((h) => <th key={h}>{h}</th>)}</tr></thead>
    <tbody>{rows.length ? rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>) : <tr><td colSpan={headers.length}>{empty}</td></tr>}</tbody></table></div>;
}
function useAction(notify: (m: string) => void) {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  // The row after the call decides what the screen says. `verify` reads it back and returns the sentence to show
  // instead of «تم» when it does not hold what was asked for; a screen that changes something passes one.
  const run = useCallback(async (fn: () => Promise<any>, ok: string, after?: () => void | Promise<void>, verify?: (data: any) => Promise<string | null>) => {
    setBusy(true); setErr('');
    try {
      const res = await fn();
      if (res?.error) throw res.error;
      const problem = verify ? await verify(res?.data) : null;
      if (problem) throw new Error(problem);
      notify(ok);
      if (after) await after();
    } catch (e) { setErr(explain(e)); } finally { setBusy(false); }
  }, [notify]);
  return { err, busy, run, setErr };
}
const ErrorLine = ({ text }: { text: string }) => text ? <div className="notice error" role="alert">{text}</div> : null;
function Tabs({ tabs, value, onChange }: { tabs: [string, string][]; value: string; onChange: (v: string) => void }) {
  return <div className="tab-row row-8-wrap" role="tablist">
    {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={value === k} className={value === k ? "primary-action" : "secondary-action"} onClick={() => onChange(k)}>{l}</button>)}
  </div>;
}
const fdate = (v: unknown) => fmtDateTime(v);

/* ============================== Approvals + roles + sensitive levels ============================== */
export function ApprovalsPanel({ db, profile, notify }: Props) {
  const [tab, setTab] = useState('inbox');
  const isSuper = profile.role === 'super_admin';
  return <>
    <Tabs value={tab} onChange={setTab} tabs={[['inbox', 'الطلبات المعلّقة'], ['roles', 'مصفوفة الصلاحيات'], ['levels', 'قواعد الموافقة']]} />
    {tab === 'inbox' && <Inbox db={db} profile={profile} notify={notify} />}
    {tab === 'roles' && <Roles db={db} profile={profile} isSuper={isSuper} notify={notify} />}
    {tab === 'levels' && <Levels db={db} isSuper={isSuper} notify={notify} />}
  </>;
}

function Inbox({ db, profile, notify }: Props) {
  const firstLoad = useRef(true);
  const [rows, setRows] = useState<any[]>([]);
  const [form, setForm] = useState({ permission: '', scope: '', reason: '' });
  const [mins, setMins] = useState('30');
  const [uses, setUses] = useState('1');
  const [requestable, setRequestable] = useState<string[]>([]);
  useEffect(() => { void db.from('sensitive_actions').select('action_key').eq('company_id', profile.company_id).eq('level', 'grant_required').then(({ data, error }: any) => {
    if (error) { console.error('[approvals] cannot load approval types', error); return; }
    setRequestable((data || []).map((r: any) => String(r.action_key)));
  }); }, [db, profile.company_id]);
  const { err, busy, run } = useAction(notify);
  const isSuper = profile.role === 'super_admin';
  const load = useCallback(async () => {
    try {
      const pendingRows = await fetchAllPages<any>((from, to) => db.from('permission_grants').select('id,permission,scope,status,reason,remaining_uses,expires_at,created_at,requested_by').eq('company_id', profile.company_id).eq('status', 'pending').order('created_at', { ascending: false }).order('id').range(from, to));
      setRows(pendingRows);
      if (firstLoad.current) { firstLoad.current = false; return; }
      setTick((n) => n + 1);
    } catch (e: any) { console.error('[permissions] pending requests read failed', e); notify('تعذر تحميل الطلبات. أعد فتح التبويب للمحاولة مرة أخرى.'); }
  }, [db, profile.company_id]);
  useEffect(() => { void load(); }, [load]);
  const [tick, setTick] = useState(0);
  const pending = rows.filter((r) => r.status === 'pending');
  // A decision is reported from the row it leaves behind. The buttons used to say «تمت الموافقة» over whatever the
  // call returned, and the grant was re-read only as a list refresh - so a decision that changed nothing looked done.
  const decide = (id: string, approve: boolean) => {
    const minutes = approve ? Math.max(1, Number(mins) || 30) : 1;
    const useCount = approve ? Math.max(1, Number(uses) || 1) : 1;
    return run(async () => {
      const res = await db.rpc('decide_permission', { p_grant: id, p_approve: approve, p_minutes: minutes, p_uses: useCount });
      if (res?.error) return res;
      const { data, error: readError } = await db.from('permission_grants').select('status,remaining_uses,expires_at').eq('id', id).maybeSingle();
      // A read that failed is not a row that is missing: telling the person «لم أجد الطلب» over a database error sends
      // them to check a record that is there.
      if (readError) throw new Error(`تعذر قراءة الطلب بعد القرار (${readError.message}). حدّث الصفحة وتحقق قبل ما تعيد المحاولة.`);
      const want = approve ? 'approved' : 'rejected';
      if (!data) throw new Error('لم أجد الطلب بعد القرار. حدّث الصفحة وتحقق من سجل التصاريح.');
      if (data.status !== want) throw new Error(`الطلب ما زال «${data.status}» ولم يتغيّر. حدّث الصفحة وتحقق من سجل التصاريح.`);
      return { data: null };
    }, approve ? `تمت الموافقة على التصريح لمدة ${minutes} دقيقة، بعدد ${useCount} استخدام.` : 'تم رفض الطلب، والصف يقول «مرفوض».', load);
  };
  return <>
    {isSuper && <Box title={`طلبات بانتظار القرار (${pending.length})`} sub="الموافقة تنشئ تصريحًا لمدة واستخدامات محددة، ثم ينتهي تلقائيًا.">
      <div className="form-grid" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <label className="form-field"><span>مدة التصريح (دقيقة)</span><input type="number" min={1} max={1440} value={mins} onChange={(e) => setMins(e.target.value)} /></label>
        <label className="form-field"><span>عدد الاستخدامات</span><input type="number" min={1} max={20} value={uses} onChange={(e) => setUses(e.target.value)} /></label>
      </div>
      <Grid headers={['الصلاحية', 'النطاق', 'السبب', 'تاريخ الطلب', 'قرار']} empty="لا توجد طلبات معلقة"
        rows={pending.map((r) => [<PermissionMeaning key={`${r.id}-p`} code={r.permission} />, r.scope, r.reason, fdate(r.created_at), <span key={r.id} style={{ display: 'flex', gap: 6 }}>
          <button className="primary-action" disabled={busy} onClick={() => decide(r.id, true)}>موافقة</button>
          <button className="secondary-action" disabled={busy} onClick={() => decide(r.id, false)}>رفض</button></span>])} />
    </Box>}
    <Box title="طلب تصريح جديد" sub="للعمليات التي يحددها السوبر أدمن كـ «تتطلب تصريحًا».">
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void run(() => db.rpc('request_permission', { p_permission: form.permission.trim(), p_scope: form.scope.trim(), p_reason: form.reason.trim() }), 'تم إرسال الطلب، وهو في قائمة اللي مستني قرار', async () => { setForm({ permission: '', scope: '', reason: '' }); await load(); }, async (id) => {
        // The request has to be in the list the super admin reads, in the state «مستني».
        const { row, error } = await readBack(db, 'permission_grants', { id: String(id ?? '') }, 'id,status,permission');
        if (error) return UNCONFIRMED;
        if (!row) return 'الطلب مش موجود بعد الإرسال. ' + MISSING_ROW;
        if (row.status !== 'pending') return `الطلب اتحفظ بحالة «${row.status}» مش «مستني». حدّث الصفحة وتحقق.`;
        return null;
      }); }}>
        <label className="form-field"><span>العملية المطلوب تصريحها</span><select required value={form.permission} onChange={(e) => setForm({ ...form, permission: e.target.value })}><option value="">اختر العملية</option>{groupedPermissions(requestable).map(({group,keys}) => <optgroup key={group} label={group}>{keys.map(key => <option key={key} value={key}>{permissionLabel(key)}</option>)}</optgroup>)}</select></label>
        <label className="form-field"><span>النطاق</span><input required value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })} /></label>
        <label className="form-field"><span>السبب</span><input required minLength={5} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
        <button className="primary-action" disabled={busy}>إرسال الطلب</button>
      </form>
      <ErrorLine text={err} />
    </Box>
    <Box title="سجل التصاريح">
      <PermissionGrantsTable db={db} companyId={profile.company_id} refreshKey={tick} canDecide={false} onDecision={() => undefined} onRevoke={(id) => void run(async () => {
        // A revoke that matched no row returns no error, so the list used to refresh silently over a grant that was
        // still open. The row says whether it ended.
        const res = await db.rpc('revoke_permission_grant', { p_grant: id });
        if (res?.error) return res;
        const { data, error: readError } = await db.from('permission_grants').select('status,revoked_at').eq('id', id).maybeSingle();
        if (readError) throw new Error(`تعذر قراءة الصلاحية بعد الإلغاء (${readError.message}). حدّث الصفحة وتحقق.`);
        if (!data) throw new Error('لم أجد الصلاحية بعد الإلغاء. حدّث الصفحة وتحقق من سجل التصاريح.');
        if (data.status !== 'expired' || !data.revoked_at) throw new Error('الصلاحية ما زالت مفتوحة بعد طلب الإلغاء. حدّث الصفحة وتحقق من سجل التصاريح.');
        return { data: null };
      }, 'تم إلغاء الصلاحية فورًا، وسُجّل من ألغاها ووقتها.', load)} />
    </Box>
  </>;
}

function Roles({ db, profile, isSuper, notify }: { db: Db; profile: { company_id: string }; isSuper: boolean; notify: (m: string) => void }) {
  const [rows, setRows] = useState<any[]>([]);
  const [mine, setMine] = useState<string[]>([]);
  const { err, busy, run } = useAction(notify);
  const load = useCallback(async () => { try { setRows(await fetchAllPages<any>((from, to) => db.from('role_permissions').select('role,permission,allowed').order('role').order('permission').range(from, to))); } catch (e: any) { console.error('[permissions] matrix read failed', e); notify('تعذر تحميل الصلاحيات. أعد فتح التبويب للمحاولة مرة أخرى.'); } }, [db, notify]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void db.rpc('caller_permissions').then(({ data }: any) => setMine(Array.isArray(data) ? data : [])); }, [db]);
  const perms: string[] = [...new Set<string>(rows.map((r) => String(r.permission)))].sort();
  const allowed = (role: string, perm: string) => rows.find((r) => r.role === role && r.permission === perm)?.allowed === true;
  // A click on a cell used to give nothing back but a toast elsewhere on the page, so a clerk could not tell a slow
  // write from a dead click. Every cell now carries its own state: saving, saved, or not saved.
  const [cell, setCell] = useState<Record<string, { value: boolean; state: 'saving' | 'saved' | 'failed' }>>({});
  const cellKey = (role: string, perm: string) => `${role}::${perm}`;
  const setOne = (role: string, perm: string, next: boolean) => { void (async () => {
    const k = cellKey(role, perm);
    setCell((c) => ({ ...c, [k]: { value: next, state: 'saving' } }));
    try {
      const { error } = await db.rpc('set_role_permission', { p_role: role, p_permission: perm, p_allowed: next });
      if (error) throw error;
      // The cell reports the stored value, not the click: reload first, then read the matrix back. A cell that says
      // «محفوظة» while the table still holds the old answer is the same lie as a save button that never saved.
      await load();
      const { data: stored, error: readError } = await db.from('role_permissions').select('allowed').eq('role', role).eq('permission', perm).maybeSingle();
      if (readError) throw readError;
      if (!stored) throw new Error('لم أجد خلية الصلاحية بعد الحفظ. حدّث الصفحة وتحقق من المصفوفة.');
      if (stored.allowed !== next) throw new Error(`الخلية ما زالت «${stored.allowed ? 'مسموح' : 'ممنوع'}» ولم تتغير. حدّث الصفحة وتحقق من المصفوفة.`);
      setCell((c) => ({ ...c, [k]: { value: next, state: 'saved' } }));
      notify('تم تحديث الصلاحية، والخلية المحفوظة مطابقة لما اخترته');
    } catch (e: any) {
      setCell((c) => ({ ...c, [k]: { value: !next, state: 'failed' } }));
      notify(explain(e));
    }
  })(); };
  // A grantor may only switch on what he holds himself; the database refuses anything else anyway.
  const canGrant = (perm: string) => isSuper || mine.includes(perm);
  // The super admin column exists only for a super admin: an admin neither sees it nor edits it.
  const roles = isSuper ? [...ROLES] : ROLES.filter((r) => r !== 'super_admin');
  const [viewRole,setViewRole] = useState<string>(isSuper ? 'admin' : 'online_manager');
  // Opens on one department instead of every permission at once: the filter is the way to walk the list, and the
  // department headings inside the table stay as the second marker of where you are.
  const [viewGroup,setViewGroup] = useState<string>(PERMISSION_GROUPS[0] || '');
  const columns = viewRole ? roles.filter(role=>role===viewRole) : roles;
  const groups = groupedPermissions(perms).filter(item=>!viewGroup || item.group===viewGroup);
  return <Box title="الصلاحيات حسب الدور" sub={isSuper ? 'علامة الصح معناها إن الدور يقدر يعمل اللي مكتوب في السطر. أي تغيير بيتحفظ فورًا ويتسجل في سجل النشاط.' : 'يمكنك تعديل صلاحيات أي دور عدا «مدير نظام». لا تستطيع منح صلاحية لا تمتلكها أنت.'}>
    <ErrorLine text={err} />
    <div className="permission-filters">
      <label className="form-field"><span>اعرض صلاحيات</span><select value={viewRole} onChange={e=>setViewRole(e.target.value)}>{roles.map(role=><option value={role} key={role}>{ROLE_LABEL[role]}</option>)}<option value="">كل الأدوار معًا</option></select></label>
      <label className="form-field"><span>نوع الشغل</span><select value={viewGroup} onChange={e=>setViewGroup(e.target.value)}><option value="">كل الأقسام</option>{PERMISSION_GROUPS.map(group=><option key={group}>{group}</option>)}</select></label>
    </div>
    <div className="table-scroll"><table className="pro-table perm-table"><thead><tr><th>الصلاحية</th>{columns.map((r) => <th key={r}>{ROLE_LABEL[r]}</th>)}</tr></thead>
      <tbody>{groups.length ? groups.map(({group,keys}) => <Fragment key={group}><tr className="permission-group"><th scope="rowgroup" colSpan={columns.length + 1}>{group}</th></tr>{keys.map(p => <tr key={p}><td><PermissionMeaning code={p} /></td>{columns.map((role) => {
        const on = allowed(role, p); const state = cell[cellKey(role, p)]; const shown = state ? state.value : on;
        const locked = role === 'super_admin' || (!isSuper && role === 'admin') || busy || (!shown && !canGrant(p));
        return <td key={role} data-label={ROLE_LABEL[role]}><input type="checkbox" aria-label={`${ROLE_LABEL[role]}: ${permissionLabel(p)}`} checked={shown} disabled={locked || state?.state === 'saving'}
          title={!shown && !canGrant(p) && !isSuper ? 'لا تمتلك هذه الصلاحية، فلا يمكنك منحها' : undefined}
          onChange={() => setOne(role, p, !shown)} />
          {state && <small className={`cell-state ${state.state}`} role="status">{state.state === 'saving' ? 'جارٍ الحفظ…' : state.state === 'saved' ? 'محفوظة' : 'لم تُحفظ'}</small>}</td>;
      })}</tr>)}</Fragment>) : <tr><td colSpan={columns.length + 1}>لا توجد صلاحيات لعرضها.</td></tr>}</tbody></table></div>
  </Box>;
}


function Levels({ db, isSuper, notify }: { db: Db; isSuper: boolean; notify: (m: string) => void }) {
  const [rows, setRows] = useState<any[]>([]);
  const { err, busy, run } = useAction(notify);
  const load = useCallback(async () => { const r = await db.from('sensitive_actions').select('action_key,level,description').order('action_key'); setRows(r.data || []); }, [db]);
  useEffect(() => { void load(); }, [load]);
  return <Box title="مستوى كل عملية حساسة" sub="حر: يعمل المدير مباشرة · يتطلب تصريحًا: موافقة لمرة واحدة · سوبر أدمن: لا يستطيع المدير إطلاقًا.">
    <ErrorLine text={err} />
    <Grid headers={['العملية ومعناها', 'الموافقة المطلوبة']} rows={rows.map((r) => [<PermissionMeaning key="k" code={r.action_key} />,
      <select key="l" value={r.level} disabled={!isSuper || busy} onChange={(e) => run(() => db.rpc('set_sensitive_action_level', { p_action: r.action_key, p_level: e.target.value }), 'تم تغيير المستوى', load)}>
        {Object.entries(LEVEL_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>])} />
  </Box>;
}

/* ============================== Staff + attendance administration ============================== */
export function TeamAdminPanel({ db, profile, notify }: Props) {
  // Absence and correction were one tab with three unrelated tools stacked on top of each other. They are two
  // different jobs — one records a day, the other fixes points on an existing event — so each gets its own tab,
  // and closing a month sits with the monthly report where the month is chosen.
  const [tab, setTab] = useState('staff');
  return <>
    <Tabs value={tab} onChange={setTab} tabs={[['staff', 'الموظفون والأدوار'], ['accounts', 'حسابات الدخول'], ['schedules', 'المواعيد والورديات'], ['absence', 'تسجيل غياب'], ['correction', 'تصحيح النقاط'], ['report', 'تقرير الحضور الشهري']]} />
    {tab === 'staff' && <Staff db={db} profile={profile} notify={notify} />}
    {tab === 'accounts' && <StaffAccountsPanel db={db} profile={profile} notify={notify} />}
    {tab === 'schedules' && <Schedules db={db} profile={profile} notify={notify} />}
    {tab === 'absence' && <Absence db={db} profile={profile} notify={notify} />}
    {tab === 'correction' && <Correction db={db} profile={profile} notify={notify} />}
    {tab === 'report' && <><MonthReport db={db} profile={profile} notify={notify} /><CloseMonth db={db} notify={notify} /></>}
  </>;
}

function Staff({ db, profile, notify }: Props) {
  const firstLoad = useRef(true);
  const [branches, setBranches] = useState<any[]>([]);
  const [edit, setEdit] = useState<any | null>(null);
  const [tick, setTick] = useState(0);
  const { err, busy, run } = useAction(notify);
  const load = useCallback(async () => {
    try { setBranches(await fetchAllPages<any>((from, to) => db.from('branches').select('id,name').eq('company_id', profile.company_id).eq('active', true).order('name').order('id').range(from, to))); } catch (e: any) { notify(e.message || 'تعذر تحميل الفروع'); }
    // Bumping the table's refresh key on the first load asked for the same 25 rows a second time: the table had just
    // loaded them itself. The bump only means something after a save.
    if (firstLoad.current) { firstLoad.current = false; return; }
    setTick((n) => n + 1);
  }, [db, profile.company_id, notify]);
  useEffect(() => { void load(); }, [load]);
  const bn = (id: string | null) => branches.find((b) => b.id === id)?.name || '—';
  return <Box title="الموظفون" sub="تغيير الدور أو الفرع أو إيقاف الحساب عملية حساسة تخضع لمستوى الحوكمة.">
    <ErrorLine text={err} />
    <ServerTable db={db} table="profiles" select="id,full_name,role,branch_id,active" base={profile.role === 'super_admin' ? [['company_id', 'eq', profile.company_id]] : [['company_id', 'eq', profile.company_id], ['role', 'neq', 'super_admin']]} refreshKey={tick}
      searchColumns={['full_name']} searchPlaceholder="اسم الموظف…" defaultSort={{ column: 'full_name', asc: true }} exportName="staff" canExport emptyTitle="لا يوجد موظفون"
      columns={[
        { key: 'n', header: 'الاسم', sort: 'full_name', render: (r: any) => r.full_name, exportValue: (r: any) => r.full_name },
        { key: 'r', header: 'الدور', sort: 'role', render: (r: any) => ROLE_LABEL[r.role] || r.role, exportValue: (r: any) => ROLE_LABEL[r.role] || r.role },
        { key: 'b', header: 'الفرع', render: (r: any) => bn(r.branch_id), exportValue: (r: any) => bn(r.branch_id) },
        { key: 's', header: 'الحالة', sort: 'active', render: (r: any) => (r.active ? 'نشط' : 'موقوف'), exportValue: (r: any) => (r.active ? 'نشط' : 'موقوف') },
        { key: 'a', header: '', render: (r: any) => <button className="secondary-action" onClick={() => setEdit({ ...r })}>تعديل</button> },
      ] as Col[]}
      filters={[
        { key: 'role', label: 'الدور', kind: 'select', column: 'role', options: ROLES.map((r: string) => ({ value: r, label: ROLE_LABEL[r] || r })) },
        { key: 'branch', label: 'الفرع', kind: 'select', column: 'branch_id', options: branches.map((x) => ({ value: x.id, label: x.name })) },
        { key: 'st', label: 'الحالة', kind: 'select', column: 'active', options: [{ value: 'true', label: 'نشط' }, { value: 'false', label: 'موقوف' }], apply: (q: any, v: string) => q.eq('active', v === 'true') },
      ] as FilterDef[]} />
    {edit && <div className="form-grid" style={{ marginTop: 16, display: 'grid', gap: 12 }}>
      <label className="form-field"><span>الاسم</span><input value={edit.full_name} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} /></label>
      <label className="form-field"><span>الدور</span><select value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></label>
      <label className="form-field"><span>الفرع</span><select value={edit.branch_id || ''} onChange={(e) => setEdit({ ...edit, branch_id: e.target.value || null })}><option value="">بدون فرع</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      <label className="form-field"><span><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> الحساب نشط</span></label>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="primary-action" disabled={busy} onClick={() => run(() => db.rpc('update_staff_profile', { p_user: edit.id, p_full_name: edit.full_name.trim(), p_role: edit.role, p_branch: edit.branch_id, p_active: edit.active }), 'تم حفظ بيانات الموظف', async () => { setEdit(null); await load(); })}>حفظ</button>
        <button className="secondary-action" onClick={() => setEdit(null)}>إلغاء</button>
      </div>
    </div>}
  </Box>;
}

function Schedules({ db, profile, notify }: { db: Db; profile: Profile; notify: (m: string) => void }) {
  // Same one rule as attendance: a branch account works inside its own branch and never sees a company-wide
  // «كل الفروع» option; admins keep the whole company. The branch list and the staff list are both scoped here.
  const isAdmin = ['super_admin', 'admin'].includes(profile.role);
  const [shifts, setShifts] = useState<any[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [staff, setStaff] = useState<any[]>([]);
  const [f, setF] = useState({ id: '', branch: '', name: '', start: '09:00', end: '17:00', grace: '10', early: '10', active: true });
  const [emp, setEmp] = useState('');
  const [days, setDays] = useState<Record<number, { off: boolean; schedule: string }>>({});
  // Opening an employee used to show seven empty days even when the week was already saved, so pressing «حفظ الجدول»
  // without touching anything erased it. The saved week is loaded first, and the form says when there is none yet.
  const [weekLoaded, setWeekLoaded] = useState(false);
  useEffect(() => {
    if (!emp) { setDays({}); setWeekLoaded(false); return; }
    let alive = true;
    setWeekLoaded(false);
    void db.from('employee_weekly_schedule').select('weekday,off_day,schedule_id').eq('employee_id', emp).then((r: any) => {
      if (!alive) return;
      const next: Record<number, { off: boolean; schedule: string }> = {};
      for (const row of r.data || []) next[Number(row.weekday)] = { off: !!row.off_day, schedule: row.schedule_id || '' };
      setDays(next); setWeekLoaded(true);
    });
    return () => { alive = false; };
  }, [db, emp]);
  const { err, busy, run } = useAction(notify);
  const load = useCallback(async () => {
    const all = <T,>(table: string, cols: string, order: string, filter?: (q: any) => any) => fetchAllPages<T>((from, to) => { let q = db.from(table).select(cols); if (filter) q = filter(q); return q.order(order).order('id').range(from, to); });
    let s: any[]; let b: any[]; let p: any[];
    try { [s, b, p] = await Promise.all([all<any>('attendance_schedules', 'id,branch_id,name,start_time,end_time,grace_minutes,early_leave_grace_minutes,active', 'name'), all<any>('branches', 'id,name', 'name'), all<any>('profiles', 'id,full_name,branch_id', 'full_name', (q) => { const active=q.eq('active',true).eq('company_id',profile.company_id);return isAdmin?active:profile.role==='branch'?active.eq('branch_id',profile.branch_id||'00000000-0000-0000-0000-000000000000'):active.eq('id',profile.id); })]); }
    catch (e: any) { notify(e.message || 'تعذر تحميل المواعيد'); return; }
    const visibleBranches = isAdmin ? b : b.filter((x: any) => x.id === profile.branch_id);
    const visibleStaff = scopeAttendancePeople(p,profile);
    setShifts(isAdmin ? s : s.filter((x: any) => x.branch_id === profile.branch_id)); setBranches(visibleBranches); setStaff(visibleStaff);
  }, [db, profile.id, profile.company_id, profile.branch_id, profile.role, isAdmin, notify]);
  useEffect(() => { void load(); }, [load]);
  const saveShift = () => run(() => db.rpc('save_shift_template', { p_id: f.id || null, p_branch: f.branch || null, p_name: f.name.trim(), p_start: f.start, p_end: f.end, p_grace: Number(f.grace), p_early_grace: Number(f.early), p_active: f.active }), 'تم حفظ الوردية', async () => { setF({ ...f, id: '', name: '' }); await load(); }, async (id) => {
    // The saved template is the answer, not the call: a name that came back different, or a row that is not there,
    // means the shift the person thinks they saved is not the shift the branch will run.
    if (!id) return MISSING_ROW;
    const { row, error } = await readBack(db, 'attendance_schedules', { id: String(id) }, 'id,name,start_time,end_time,active');
    if (error) return UNCONFIRMED;
    if (!row) return 'الوردية مش موجودة بعد الحفظ. ' + MISSING_ROW;
    if (row.name !== f.name.trim()) return `الوردية اتحفظت باسم «${row.name}» مش «${f.name.trim()}». حدّث الصفحة وتحقق.`;
    if (String(row.start_time).slice(0, 5) !== f.start || String(row.end_time).slice(0, 5) !== f.end) return `مواعيد الوردية اتحفظت ${String(row.start_time).slice(0, 5)}–${String(row.end_time).slice(0, 5)} مش ${f.start}–${f.end}. حدّث الصفحة وتحقق.`;
    return null;
  });
  const saveSchedule = () => run(() => db.rpc('set_employee_schedule', { p_employee: emp, p_days: DAYS.map((_, i) => ({ weekday: i, off_day: days[i]?.off ?? false, schedule_id: days[i]?.off ? null : (days[i]?.schedule || null) })) }), 'تم حفظ جدول الموظف');
  return <>
    <Box title="قوالب الورديات" sub="موعد الحضور والانصراف ومدة السماح لكل فرع.">
      <ErrorLine text={err} />
      <Grid headers={['الوردية', 'الفرع', 'من', 'إلى', 'سماح حضور', 'سماح انصراف', 'الحالة', '']} rows={shifts.map((s) => [s.name, branches.find((b) => b.id === s.branch_id)?.name || 'كل الفروع', String(s.start_time).slice(0, 5), String(s.end_time).slice(0, 5), `${s.grace_minutes} د`, `${s.early_leave_grace_minutes} د`, s.active ? 'نشطة' : 'موقوفة',
        <button key={s.id} className="secondary-action" onClick={() => setF({ id: s.id, branch: s.branch_id || '', name: s.name, start: String(s.start_time).slice(0, 5), end: String(s.end_time).slice(0, 5), grace: String(s.grace_minutes), early: String(s.early_leave_grace_minutes), active: s.active })}>تعديل</button>])} />
      {/* save_shift_template refuses anyone who is not a super admin or an admin, and the screen used to offer the form
          to a branch account whose grant opened this screen: it showed its own branch in a disabled picker, kept an empty
          branch in the form, and failed on save. The form is offered only to the accounts the database accepts. */}
      {!isAdmin && <p className="form-hint">إنشاء قوالب الورديات وتعديلها للسوبر أدمن ومدير النظام. الورديات المعروضة هنا هي ورديات فرعك.</p>}
      {isAdmin && <div className="form-grid" style={{ marginTop: 16, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))' }}>
        <label className="form-field"><span>الاسم</span><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="form-field"><span>الفرع</span><select value={isAdmin ? f.branch : (profile.branch_id || '')} disabled={!isAdmin} onChange={(e) => setF({ ...f, branch: e.target.value })}>{isAdmin && <option value="">كل الفروع</option>}{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        <label className="form-field"><span>بداية</span><input type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></label>
        <label className="form-field"><span>نهاية</span><input type="time" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></label>
        <label className="form-field"><span>سماح الحضور (د)</span><input type="number" min={0} max={180} value={f.grace} onChange={(e) => setF({ ...f, grace: e.target.value })} /></label>
        <label className="form-field"><span>سماح الانصراف (د)</span><input type="number" min={0} max={180} value={f.early} onChange={(e) => setF({ ...f, early: e.target.value })} /></label>
        <label className="form-field"><span><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> نشطة</span></label>
        <button className="primary-action" disabled={busy || f.name.trim().length < 2} onClick={saveShift}>{f.id ? 'تحديث الوردية' : 'إضافة وردية'}</button>
      </div>}
    </Box>
    <Box title="الجدول الأسبوعي للموظف" sub="اختر وردية لكل يوم أو حدده كإجازة.">
      <label className="form-field"><span>الموظف</span><select value={emp} onChange={(e) => setEmp(e.target.value)}><option value="">اختر…</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></label>
      {emp && <><p className="form-hint">{weekLoaded ? 'هذا هو الأسبوع المحفوظ حاليًا. عدّل الأيام التي تحتاج تغييرًا ثم اضغط «حفظ الجدول».' : 'جارٍ تحميل الأسبوع المحفوظ…'}</p><Grid headers={['اليوم', 'إجازة', 'الوردية']} rows={DAYS.map((d, i) => [d,
        <input key="o" type="checkbox" checked={days[i]?.off ?? false} onChange={(e) => setDays({ ...days, [i]: { off: e.target.checked, schedule: days[i]?.schedule || '' } })} />,
        <select key="s" disabled={days[i]?.off} value={days[i]?.schedule || ''} onChange={(e) => setDays({ ...days, [i]: { off: false, schedule: e.target.value } })}><option value="">—</option>{shifts.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>])} />
        <button className="primary-action mt-12" disabled={busy} onClick={saveSchedule}>حفظ الجدول</button></>}
    </Box>
  </>;
}

function Rules({ db, notify }: { db: Db; notify: (m: string) => void }) {
  const [rows, setRows] = useState<any[]>([]);
  const { err, busy, run } = useAction(notify);
  const load = useCallback(async () => {
    const all = await fetchAllPages<any>((from, to) => db.from('attendance_point_rules').select('id,rule_key,color,points,active,version').order('version', { ascending: false }).order('id').range(from, to));
    const latest = new Map<string, any>();
    for (const x of all) if (!latest.has(x.rule_key)) latest.set(x.rule_key, x);
    setRows(Object.keys(RULE_LABEL).map((k) => latest.get(k) || { rule_key: k, color: 'grey', points: 0, active: true, version: 0 }));
  }, [db]);
  useEffect(() => { void load(); }, [load]);
  const upd = (k: string, patch: any) => setRows(rows.map((r) => r.rule_key === k ? { ...r, ...patch } : r));
  return <Box title="قواعد الألوان والنقاط" sub="تُحفظ كل نسخة كتاريخ؛ المطبق دائمًا آخر نسخة. التعديل لا يغير الأحداث القديمة.">
    <ErrorLine text={err} />
    <Grid headers={['القاعدة', 'اللون', 'النقاط', 'مفعلة', '']} rows={rows.map((r) => [RULE_LABEL[r.rule_key],
      <span key="c" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><i style={{ width: 12, height: 12, borderRadius: 6, background: COLOR_HEX[r.color], display: 'inline-block' }} />
        <select value={r.color} onChange={(e) => upd(r.rule_key, { color: e.target.value })}>{Object.entries(COLORS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></span>,
      <input key="p" type="number" step="0.5" min={-50} max={50} value={r.points} onChange={(e) => upd(r.rule_key, { points: e.target.value })} className="w-90" />,
      <input key="a" type="checkbox" checked={r.active} onChange={(e) => upd(r.rule_key, { active: e.target.checked })} />,
      <button key="s" className="primary-action" disabled={busy} onClick={() => run(() => db.rpc('save_attendance_rule', { p_rule_key: r.rule_key, p_color: r.color, p_points: Number(r.points), p_active: r.active }), 'تم حفظ القاعدة', load, async () => {
        // A rule is versioned, so the row to read is the newest one for this key: the screen has to say the points
        // and the colour that are now in force, not the ones that were typed.
        const { row, error } = await readBack(db, 'attendance_point_rules', { rule_key: r.rule_key }, 'rule_key,color,points,active,version', { column: 'version', ascending: false });
        if (error) return UNCONFIRMED;
        if (!row) return 'القاعدة مش موجودة بعد الحفظ. ' + MISSING_ROW;
        if (Number(row.points) !== Number(r.points)) return `القاعدة اتحفظت بـ ${row.points} نقطة مش ${r.points}. حدّث الصفحة وتحقق.`;
        if (String(row.color).toLowerCase() !== String(r.color).toLowerCase()) return `لون القاعدة اتحفظ «${row.color}» مش «${r.color}». حدّث الصفحة وتحقق.`;
        return null;
      })}>حفظ</button>])} />
  </Box>;
}

const EVENT_KIND: Record<string, string> = { clock_in: 'حضور', clock_out: 'انصراف', correction: 'تصحيح' };
/** Finds an attendance event by employee name and/or Cairo day — searched in the database, so any event of any date is reachable. */
function EventPicker({ db, companyId, value, onChange }: { db: Db; companyId: string; value: string; onChange: (id: string) => void }) {
  const [name, setName] = useState('');
  const [day, setDay] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const req = useRef(0);
  const PAGE = 25;
  const fetchPage = useCallback(async (from: number) => {
    let q = db.from('attendance_events').select('id,event_type,occurred_at,points,profiles:profiles!attendance_events_employee_id_fkey!inner(full_name)').eq('company_id', companyId);
    const term = safeSearch(name);
    if (term) q = q.ilike('profiles.full_name', `%${term}%`);
    if (day) q = q.gte('occurred_at', cairoStartOfDay(day)).lt('occurred_at', cairoNextDay(day));
    const r = await q.order('occurred_at', { ascending: false }).order('id').range(from, from + PAGE);
    if (r.error) throw new Error(r.error.message);
    return r.data || [];
  }, [db, companyId, name, day]);
  useEffect(() => {
    const id = ++req.current; setBusy(true); setError('');
    const t = window.setTimeout(() => { fetchPage(0).then((d) => { if (id === req.current) { setRows(d.slice(0, PAGE)); setMore(d.length > PAGE); } }).catch((e) => { if (id === req.current) setError(e.message); }).finally(() => { if (id === req.current) setBusy(false); }); }, 300);
    return () => window.clearTimeout(t);
  }, [fetchPage]);
  const loadMore = async () => { const id = ++req.current; setBusy(true); try { const d = await fetchPage(rows.length); if (id === req.current) { setRows((p) => [...p, ...d.slice(0, PAGE)]); setMore(d.length > PAGE); } } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  return <div className="att-picker">
    <div className="att-picker-search">
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="اسم الموظف…" aria-label="اسم الموظف" />
      <input type="date" lang="ar-EG" dir="rtl" value={day} onChange={(e) => setDay(e.target.value)} aria-label="تاريخ الحدث" />
    </div>
    <div className="pick-list" role="listbox" aria-label="الحدث">
      {rows.map((e) => <button key={e.id} type="button" role="option" aria-selected={value === e.id} className={`pick-row ${value === e.id ? 'is-picked' : ''}`} onClick={() => onChange(e.id)}>
        <span className={`state ${e.event_type === 'clock_in' ? 'green' : 'grey'}`}>{EVENT_KIND[e.event_type] || e.event_type}</span>
        <b>{e.profiles?.full_name}</b>
        <small>{fdate(e.occurred_at)} · {e.points} نقطة</small>
        {value === e.id && <Check size={15} />}
      </button>)}
      {busy && !rows.length && <p className="form-hint">جارٍ البحث…</p>}
      {!busy && !rows.length && <p className="form-hint">لا توجد أحداث مطابقة. جرّب اسمًا آخر أو امسح التاريخ.</p>}
    </div>
    {error && <small role="alert" className="inline-error">{error}</small>}
    {more && <button type="button" className="secondary-action att-more" disabled={busy} onClick={() => void loadMore()}>تحميل المزيد</button>}
  </div>;
}

function Absence({ db, profile, notify }: Props) {
  const [staff, setStaff] = useState<any[]>([]);
  const [a, setA] = useState({ emp: '', date: cairoToday(), kind: 'unexcused', reason: '' });
  const { err, busy, run } = useAction(notify);
  useEffect(() => {
    void (async () => {
      try { setStaff(await fetchAllPages<any>((from, to) => db.from('profiles_directory').select('id,full_name').eq('company_id', profile.company_id).eq('active', true).order('full_name').order('id').range(from, to))); } catch (e: any) { notify(e.message || 'تعذر تحميل الموظفين'); }
    })();
  }, [db, profile.company_id]);
  return <>
    <ErrorLine text={err} />
    <Box title="تسجيل غياب" sub="الغياب سجل مستقل بنقاطه حسب قاعدة «غياب».">
      <div className="att-pad">
        <div className="form-grid">
          <label className="form-field"><span>الموظف</span><select value={a.emp} onChange={(e) => setA({ ...a, emp: e.target.value })}><option value="">اختر…</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></label>
          <label className="form-field"><span>التاريخ</span><input type="date" lang="ar-EG" dir="rtl" value={a.date} onChange={(e) => setA({ ...a, date: e.target.value })} /></label>
          <label className="form-field"><span>النوع</span><select value={a.kind} onChange={(e) => setA({ ...a, kind: e.target.value })}><option value="unexcused">بدون عذر</option><option value="excused">بعذر</option></select></label>
          <label className="form-field"><span>السبب</span><input value={a.reason} onChange={(e) => setA({ ...a, reason: e.target.value })} /></label>
        </div>
        <p className="form-hint">سجّل غياب يوم واحد هنا. الغياب التلقائي لفترة كاملة من شاشة «الحضور والإجازات» ← «الغياب التلقائي».</p>
        <button className="primary-action" disabled={busy || !a.emp || a.reason.trim().length < 3} onClick={() => run(() => db.rpc('mark_absence', { p_employee: a.emp, p_date: a.date, p_kind: a.kind, p_reason: a.reason.trim() }), 'تم تسجيل الغياب')}>تسجيل</button>
      </div>
    </Box>
  </>;
}

function Correction({ db, profile, notify }: Props) {
  const [c, setC] = useState({ event: '', delta: '0', reason: '' });
  const { err, busy, run } = useAction(notify);
  return <>
    <ErrorLine text={err} />
    <Box title="تصحيح نقاط حدث" sub="الأحداث لا تُعدل ولا تُحذف؛ التصحيح يضاف كفرق نقاط مع سبب، ويتطلب تصريحًا إن كان الشهر مغلقًا.">
      <div className="att-pad">
        <label className="form-field"><span>الحدث</span><EventPicker db={db} companyId={profile.company_id} value={c.event} onChange={(id) => setC({ ...c, event: id })} /></label>
        <div className="form-grid">
          <label className="form-field"><span>فرق النقاط</span><input type="number" step="0.5" value={c.delta} onChange={(e) => setC({ ...c, delta: e.target.value })} /></label>
          <label className="form-field"><span>السبب</span><input value={c.reason} onChange={(e) => setC({ ...c, reason: e.target.value })} /></label>
        </div>
        <p className="form-hint">ابحث باسم الموظف أو بتاريخ الحدث، ثم اختر الحدث من القائمة. الفرق يضاف فوق نقاط الحدث الأصلية، ويظهر في سجل النشاط باسمك.</p>
        <button className="primary-action" disabled={busy || !c.event || c.reason.trim().length < 3} onClick={() => run(() => db.rpc('correct_attendance', { p_event: c.event, p_points_delta: Number(c.delta), p_reason: c.reason.trim() }), 'تم تسجيل التصحيح')}>تطبيق</button>
      </div>
    </Box>
  </>;
}

function CloseMonth({ db, notify }: { db: Db; notify: (m: string) => void }) {
  const [m, setM] = useState({ year: String(new Date().getFullYear()), month: String(new Date().getMonth() + 1) });
  const { err, busy, run } = useAction(notify);
  return <Box title="إغلاق شهر" sub="بعد الإغلاق تُسجَّل أي إضافات لاحقة على أنها «بعد الإغلاق» دون تغيير أرقام الشهر.">
    <ErrorLine text={err} />
    <div className="att-pad att-close-month">
      <label className="form-field"><span>السنة</span><input type="number" value={m.year} onChange={(e) => setM({ ...m, year: e.target.value })} /></label>
      <label className="form-field"><span>الشهر</span><input type="number" min={1} max={12} value={m.month} onChange={(e) => setM({ ...m, month: e.target.value })} /></label>
      <button className="primary-action" disabled={busy} onClick={() => { if (window.confirm('إغلاق الشهر لا يمكن التراجع عنه. متابعة؟')) void run(() => db.rpc('close_attendance_month', { p_year: Number(m.year), p_month: Number(m.month) }), 'تم إغلاق الشهر، والشهر مقفول في السجل', undefined, async () => {
        const { row, error } = await readBack(db, 'attendance_month_closures', { year: Number(m.year), month: Number(m.month) }, 'year,month,closed_at');
        if (error) return UNCONFIRMED;
        if (!row) return 'الشهر مش مقفول: مفيش صف إغلاق. أعد المحاولة، وإن تكرر الأمر راجع صلاحيتك.';
        return null;
      }); }}>إغلاق الشهر</button>
    </div>
  </Box>;
}

function MonthReport({ db, profile, notify }: Props) {
  const now = new Date();
  const [q, setQ] = useState({ year: String(now.getFullYear()), month: String(now.getMonth() + 1), branch: '', cumulative: false });
  const [branches, setBranches] = useState<any[]>([]);
  const [rows, setRows] = useState<any[]>([]);
  const { err, busy, run } = useAction(notify);
  useEffect(() => { void db.from('branches').select('id,name').eq('company_id', profile.company_id).eq('active', true).then((r: any) => setBranches(r.data || [])); }, [db, profile.company_id]);
  const go = () => run(async () => {
    const r = await db.rpc('attendance_month_report', { p_year: Number(q.year), p_month: Number(q.month), p_branch: q.branch || null, p_cumulative: q.cumulative });
    if (!r.error) setRows(r.data || []);
    return r;
  }, 'تم تحميل التقرير');
  return <Box title="تقرير الحضور" sub="شهري أو تراكمي حتى نهاية الشهر المحدد. مدير الفرع يرى فرعه فقط.">
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'end', marginBottom: 12 }}>
      <label className="form-field"><span>السنة</span><input type="number" value={q.year} onChange={(e) => setQ({ ...q, year: e.target.value })} /></label>
      <label className="form-field"><span>الشهر</span><input type="number" min={1} max={12} value={q.month} onChange={(e) => setQ({ ...q, month: e.target.value })} /></label>
      <label className="form-field"><span>الفرع</span><select value={q.branch} onChange={(e) => setQ({ ...q, branch: e.target.value })}><option value="">الكل</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      <label className="form-field"><span><input type="checkbox" checked={q.cumulative} onChange={(e) => setQ({ ...q, cumulative: e.target.checked })} /> تراكمي</span></label>
      <button className="primary-action" disabled={busy} onClick={go}>عرض التقرير</button>
    </div>
    <ErrorLine text={err} />
    <div className="att-report-legend">
      <span><i style={{ background: COLOR_HEX.green }} />أخضر: حضور أو انصراف في الموعد</span>
      <span><i style={{ background: COLOR_HEX.blue }} />أزرق: تبكير أو انصراف إضافي</span>
      <span><i style={{ background: COLOR_HEX.red }} />أحمر: تأخير أو انصراف مبكر</span>
      <span><i style={{ background: COLOR_HEX.grey }} />غياب: أيام مسجلة غيابًا</span>
    </div>
    <Grid headers={['الموظف', 'أحداث خضراء', 'أحداث زرقاء', 'أحداث حمراء', 'غياب', 'النقاط', 'بعد الإغلاق']}
      rows={rows.map((r) => [r.full_name, <b key="g" style={{ color: COLOR_HEX.green }}>{r.green_count}</b>, <b key="b" style={{ color: COLOR_HEX.blue }}>{r.blue_count}</b>, <b key="r" style={{ color: COLOR_HEX.red }}>{r.red_count}</b>, r.absence_count, Number(r.points).toFixed(1), r.after_close_count])}
      empty="اختر السنة والشهر ثم اضغط «عرض التقرير»." />
    <p className="att-report-note">«بعد الإغلاق» = أحداث سُجّلت بعد إغلاق الشهر؛ تُحسب في النقاط ولا تغيّر أرقام الشهر المغلق. الألوان هي ألوان قواعد النقاط نفسها.</p>
  </Box>;
}

/* ============================== System: settings registry, inventory policy, switches, devices ============================== */
export function SystemAdminPanel({ db, profile, notify }: Props) {
  const [tab, setTab] = useState('settings');
  return <>
    <Tabs value={tab} onChange={setTab} tabs={[['settings', 'سجل الإعدادات'], ['inventory', 'سياسة مخزون المتجر'], ['flags', 'مفاتيح التشغيل والطوارئ'], ['branch-program', 'برنامج الفرع'], ['devices', 'أجهزة الفروع'], ...(profile.role === 'super_admin' ? [['images', 'حجم الصور'] as [string,string]] : [])]} />
    {tab === 'images' && profile.role === 'super_admin' && <CatalogUploadLimit db={db}/>}
    {tab === 'settings' && <SettingsRegistry db={db} notify={notify} />}
    {tab === 'inventory' && <InventoryPolicy db={db} profile={profile} notify={notify} />}
    {tab === 'flags' && <Flags db={db} isSuper={profile.role === 'super_admin'} notify={notify} />}
    {tab === 'branch-program' && <BranchProgramAccess db={db} profile={profile} notify={notify} />}
    {tab === 'devices' && <><Devices db={db} profile={profile} notify={notify} /><DeviceSettingsPanel db={db} /></>}
  </>;
}

function CatalogUploadLimit({ db }: { db: Db }) {
  const [saved, setSaved] = useState<number | null>(null);
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const act = useCallback(async (next?: number) => {
    setPending(true); setNotice(null);
    try {
      const { data, error } = await db.rpc('catalog_upload_limit_for_super_admin', next === undefined ? {} : { p_limit: next });
      if (error) throw error;
      if (!Number.isInteger(data) || data < 1 || data > 10) throw new Error('INVALID_STORED_IMAGE_LIMIT');
      setSaved(data); setInput(String(data));
      if (next !== undefined) setNotice({ kind: 'success', text: 'تم حفظ حد حجم الصورة. الحد الجديد يسري على الصور اللي هتترفع من دلوقتي.' });
    } catch (error) {
      console.error('[catalog] upload setting failed', { operation: next === undefined ? 'read' : 'save', error });
      setNotice({ kind: 'error', text: next === undefined ? 'تعذر تحميل الحد الحالي. اضغط إعادة المحاولة.' : 'لم يظهر تأكيد الحفظ. تحقق من الحد الحالي قبل المحاولة مرة أخرى.' });
    } finally { setPending(false); }
  }, [db]);
  useEffect(() => { void act(); }, [act]);
  const mib = Number(input);
  const valid = Number.isInteger(mib) && mib >= 1 && mib <= 10;
  return <Box title="أكبر حجم لصورة واحدة" sub="الحد يشمل صور المنتجات والصور اللي ترفعها للمتجر. تغيير الحد لا يحذف الصور الموجودة.">
    {notice && <p className={'notice ' + notice.kind} role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.text}</p>}
    <form className="form-grid" onSubmit={e => { e.preventDefault(); if (valid && mib !== saved && !pending && saved !== null) void act(mib); }}>
      <label className="form-field"><span>الحد بالميجابايت (من 1 إلى 10)</span><input value={input} type="number" inputMode="numeric" min="1" max="10" step="1" disabled={pending || saved === null} onChange={e => setInput(e.target.value)} required /></label>
      <div className="model-row-actions"><button type="submit" className="primary-action" disabled={pending || saved === null || !valid || mib === saved}>{pending ? 'جارٍ التحميل…' : 'حفظ حد حجم الصورة'}</button>
      {notice?.kind === 'error' && <button type="button" className="secondary-action" disabled={pending} onClick={() => void act()}>إعادة المحاولة</button>}</div>
    </form>
  </Box>;
}

function SettingsRegistry({ db, notify }: { db: Db; notify: (m: string) => void }) {
  const [defs, setDefs] = useState<any[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  // What the office had when this screen loaded, so the confirmation can name the value that was replaced rather
  // than just saying "saved"; and which rows this session actually wrote, so a save that landed on the wrong row
  // is visible on that row instead of only in a banner that clears itself after four seconds.
  const [loaded, setLoaded] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<Record<string, string>>({});
  const { err, busy, run } = useAction(notify);
  const load = useCallback(async () => {
    const d = await db.from('setting_definitions').select('key,label,value_type,min_value,max_value,default_value').order('key');
    const list = d.data || [];
    // One read for every stored value, newest version first, instead of one rpc per key: eleven keys were eleven
    // round trips for a table that shows them all at once.
    const v = await db.from('settings_versions').select('key,value,version').order('version', { ascending: false });
    const latest = new Map<string, any>();
    for (const row of v.data || []) if (!latest.has(row.key)) latest.set(row.key, row.value);
    const out: Record<string, string> = {};
    for (const x of list) {
      const raw = latest.has(x.key) ? latest.get(x.key) : x.default_value;
      out[x.key] = typeof raw === 'string' ? raw : JSON.stringify(raw);
    }
    setDefs(list); setValues(out); setLoaded(out);
  }, [db]);
  useEffect(() => { void load(); }, [load]);
  function parse(def: any, raw: string): unknown {
    const text = raw.trim();
    if (def.value_type === 'number') { const n = Number(text); if (!Number.isFinite(n)) throw new Error('قيمة رقمية غير صحيحة'); return n; }
    if (def.value_type === 'boolean') return text === 'true';
    if (def.value_type === 'text') { try { const v = JSON.parse(text); return typeof v === 'string' ? v : text; } catch { return text; } }
    return JSON.parse(text);
  }
  return <Box title="الإعدادات المحكومة" sub="كل إعداد له حدود دنيا وعليا ونسخة مسجلة في السجل.">
    <ErrorLine text={err} />
    <div className="subtle-note block" role="status">كل مفتاح هنا بيقول مين بيقراه فعلًا، والحالة جنبه:
      «مقروء» يعني فيه دالة أو تقرير في السحابة بيقراه، «بيوصل للتِل» يعني القيمة بتوصل للكاشير عبر change feed وبتتفرض هناك،
      «مُزال» يعني المفتاح اتشال. لو مفتاح مكتوب «مش موثّق» يبقى محتاج يتسجل في كتالوج الإعدادات قبل ما تعتمد عليه.</div>
    <Grid headers={['الإعداد', 'النوع', 'الحدود', 'القيمة', 'يُقرأ بواسطة', 'الحالة', '']} rows={defs.map((d) => [<span key="l">{d.label}<br /><small dir="ltr">{d.key}</small></span>, d.value_type, d.min_value != null || d.max_value != null ? <span key="b" dir="ltr">{`${d.min_value ?? '—'} → ${d.max_value ?? '—'}`}</span> : '—',
      d.value_type === 'boolean'
        ? <select key="v" value={values[d.key] === 'true' ? 'true' : 'false'} onChange={(e) => setValues({ ...values, [d.key]: e.target.value })}><option value="true">مفعل</option><option value="false">متوقف</option></select>
        : <input key="v" dir="ltr" value={values[d.key] ?? ''} onChange={(e) => setValues({ ...values, [d.key]: e.target.value })} />,
      <small key="a" style={{ color: CONSUMERS[d.key]?.state === 'removed' ? '#8a938b' : CONSUMERS[d.key] ? '#426b50' : '#b42318', whiteSpace: 'normal', maxWidth: 280, display: 'inline-block' }}>{consumerFor(d.key).text}</small>,
      <span key="b" className={`state ${CONSUMERS[d.key]?.state === 'wired' ? 'green' : CONSUMERS[d.key]?.state === 'till' ? 'amber' : 'grey'}`}>{consumerFor(d.key).state}</span>,
      <span key="s" style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
        <button className="primary-action" disabled={busy} onClick={() => {
          const key = d.key;
          const before = loaded[key];
          const after = values[key] ?? '';
          void run(async () => { const v = parse(d, after); return db.rpc('set_setting', { p_key: key, p_value: v }); },
            'تم حفظ ' + key + ': من ' + (before === undefined ? '—' : before) + ' إلى ' + after,
            async () => { setSaved((m) => ({ ...m, [key]: new Date().toISOString() })); await load(); });
        }}>حفظ</button>
        {saved[d.key] && <small role="status" className="subtle-note" style={{ whiteSpace: 'nowrap' }}>آخر حفظ {fmtTime(saved[d.key])}</small>}
      </span>])} empty="لا توجد إعدادات معرفة." />
  </Box>;
}

function InventoryPolicy({ db, profile, notify }: Props) {
  const [locs, setLocs] = useState<any[]>([]);
  const [p, setP] = useState({ mode: '1', included: [] as string[], safety: '0', hide: true, preorder: false });
  const { err, busy, run } = useAction(notify);
  useEffect(() => {
    void (async () => {
      const [l, s] = await Promise.all([db.from('locations').select('id,name,kind').eq('company_id', profile.company_id).eq('active', true).order('name'), db.from('inventory_policy').select('mode,included_locations,safety_stock,hide_unavailable,allow_preorder').eq('company_id', profile.company_id).maybeSingle()]);
      setLocs(l.data || []);
      if (s.data) setP({ mode: String(s.data.mode ?? 1), included: s.data.included_locations || [], safety: String(s.data.safety_stock ?? 0), hide: s.data.hide_unavailable ?? true, preorder: s.data.allow_preorder ?? false });
    })();
  }, [db, profile.company_id]);
  const toggle = (id: string) => setP({ ...p, included: p.mode === '4' ? [id] : p.included.includes(id) ? p.included.filter((x) => x !== id) : [...p.included, id] });
  return <Box title="سياسة المخزون المعروض في المتجر" sub="اختر المواقع التي يُحسب منها الرصيد المتاح للمتجر، وحد الأمان، وسلوك نفاد المقاس. التغيير يتبع مستوى الحوكمة.">
    <ErrorLine text={err} />
    <div className="form-grid stack-12">
      <label className="form-field"><span>وضع الحساب</span><select value={p.mode} onChange={(e) => setP({ ...p, mode: e.target.value })}>{INVENTORY_MODES.map((option) => <option key={option.mode} value={String(option.mode)}>{option.label}</option>)}</select></label>
      <p className="form-hint">{inventoryMode(p.mode)?.note || ''}</p>
      {(p.mode === '2' || p.mode === '4') && <fieldset><legend>المواقع المشمولة</legend>{locs.map((l) => <label key={l.id} className="block"><input type="checkbox" checked={p.included.includes(l.id)} onChange={() => toggle(l.id)} /> {l.name}</label>)}</fieldset>}
      <label className="form-field"><span>مخزون الأمان (قطع تُخصم من المعروض)</span><input type="number" min={0} max={100} value={p.safety} onChange={(e) => setP({ ...p, safety: e.target.value })} /></label>
      <label className="form-field"><span><input type="checkbox" checked={p.hide} onChange={(e) => setP({ ...p, hide: e.target.checked })} /> إخفاء المقاسات النافدة</span></label>
      <label className="form-field"><span><input type="checkbox" checked={p.preorder} onChange={(e) => setP({ ...p, preorder: e.target.checked })} /> السماح بالطلب المسبق</span></label>
      <button className="primary-action" disabled={busy} onClick={() => run(() => db.rpc('set_inventory_policy', { p_mode: Number(p.mode), p_included: p.mode === '2' || p.mode === '4' ? p.included : [], p_safety: Number(p.safety), p_hide: p.hide, p_preorder: p.preorder }), 'تم حفظ سياسة المخزون، والصف المحفوظ مطابق لما اخترته', undefined, async () => {
        // The policy is one row per company: the screen reports the mode that is now in the row, because the mode is
        // what decides which stock the shop shows.
        const { row, error } = await readBack(db, 'inventory_policy', { company_id: profile.company_id }, 'mode,safety_stock,hide_unavailable,allow_preorder');
        if (error) return UNCONFIRMED;
        if (!row) return 'سياسة المخزون مش محفوظة: مفيش صف للشركة. أعد المحاولة، وإن تكرر الأمر راجع صلاحيتك.';
        if (Number(row.mode) !== Number(p.mode)) return `وضع الحساب اتحفظ ${row.mode} مش ${p.mode}. حدّث الصفحة وتحقق.`;
        if (Number(row.safety_stock) !== Number(p.safety)) return `مخزون الأمان اتحفظ ${row.safety_stock} مش ${p.safety}. حدّث الصفحة وتحقق.`;
        return null;
      })}>حفظ السياسة</button>
    </div>
  </Box>;
}

function BranchProgramAccess({ db, profile, notify }: Props) {
  // The till turns away an account that belongs to another branch. This is the one switch that relaxes that, for a
  // trial: it opens the program to any active account in this company, and it is meant to be closed again.
  const isSuper = profile.role === 'super_admin';
  const [open, setOpen] = useState<boolean | null>(null);
  // Until the migration that adds the setting is applied, the table is not there: the switch reads as closed and says
  // so, instead of spinning on "جارٍ القراءة" and letting a super admin think the screen is broken.
  const [missing, setMissing] = useState(false);
  const { err, busy, run } = useAction(notify);
  const load = useCallback(async () => {
    const r = await db.from('branch_program_settings').select('allow_any_account').eq('company_id', profile.company_id).maybeSingle();
    setMissing(Boolean(r.error));
    setOpen(r.error ? false : r.data?.allow_any_account === true);
  }, [db, profile.company_id]);
  useEffect(() => { void load(); }, [load]);
  return <Box title="السماح بأي حساب على برنامج الفرع" sub="افتحه وقت التجربة عشان تقدر تدخل بأي حساب نشط في الشركة على برنامج الفرع، واقفله بعدها. الافتراضي مقفول.">
    <ErrorLine text={err} />
    {open === null ? <p className="muted">جارٍ القراءة…</p> : <>
      {missing && <div className="notice" role="status">الإعداد ده لسه مش متفعّل على قاعدة البيانات (migration 0220 لسه ما اتطبّقتش). لحد ما تتطبّق، برنامج الفرع بيقبل حسابات الفرع بس.</div>}
      {open && <div className="inline-error" role="alert" style={{ marginBottom: 12 }}>الوضع <b>مفتوح</b> الآن: أي حساب نشط في الشركة يقدر يدخل برنامج الفرع. اقفله بعد التجربة.</div>}
      <div className="form-grid stack-12">
        <label className="form-field"><span><input type="checkbox" checked={open} disabled={!isSuper || busy || missing} onChange={(e) => run(() => db.rpc('set_branch_program_any_account', { p_allow: e.target.checked }), e.target.checked ? 'تم فتح الوضع: أي حساب نشط في الشركة يقدر يدخل برنامج الفرع' : 'تم القفل: حسابات الفرع بس', load, async () => {
        // An open door has to be seen open: the switch reads the stored flag, not the click, before it says it moved.
        const { row, error } = await readBack(db, 'branch_program_settings', { company_id: profile.company_id }, 'allow_any_account');
        if (error) return UNCONFIRMED;
        if (!row) return 'الإعداد مش محفوظ: مفيش صف للشركة. راجع إن migration 0220 اتطبّقت.';
        if (row.allow_any_account !== e.target.checked) return `الإعداد ما اتغيّرش: الصف لسه بيقول ${row.allow_any_account ? 'مفتوح' : 'مقفول'}. حدّث الصفحة وتحقق.`;
        return null;
      })} /> السماح بأي حساب على برنامج الفرع</span></label>
        <p className="form-hint">{isSuper ? 'الحسابات الموقوفة مرفوضة دايمًا. الفحص بيحصل وقت الدخول، فالجلسات المفتوحة لازم تخرج وتدخل تاني بعد التغيير.' : 'التعديل للسوبر أدمن فقط.'}</p>
      </div>
    </>}
  </Box>;
}

function Flags({ db, isSuper, notify }: { db: Db; isSuper: boolean; notify: (m: string) => void }) {
  const [rows, setRows] = useState<any[]>([]);
  const { err, busy, run } = useAction(notify);
  const load = useCallback(async () => { const r = await db.from('feature_flags').select('key,enabled,version,updated_at').order('key'); setRows(r.data || []); }, [db]);
  useEffect(() => { void load(); }, [load]);
  return <Box title="مفاتيح التشغيل" sub={isSuper ? 'إيقاف أي ميزة فورًا عند الطوارئ. كل تغيير يُسجل.' : 'عرض فقط — التعديل للسوبر أدمن.'}>
    <ErrorLine text={err} />
    <Grid headers={['المفتاح', 'الحالة', 'النسخة', 'آخر تحديث', '']} rows={rows.map((r) => [<span dir="ltr" key="k">{r.key}</span>, r.enabled ? 'مفعل' : 'متوقف', r.version, fdate(r.updated_at),
      <button key="t" className="secondary-action" disabled={!isSuper || busy} onClick={() => run(() => db.rpc('set_feature_flag', { p_key: r.key, p_enabled: !r.enabled }), 'تم تغيير المفتاح', load)}>{r.enabled ? 'إيقاف' : 'تفعيل'}</button>])} empty="لا توجد مفاتيح." />
  </Box>;
}

async function sha256Hex(value: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function Devices({ db, profile, notify }: Props) {
  const [branches, setBranches] = useState<any[]>([]);
  const [f, setF] = useState({ deviceId: '', branch: '' });
  const [issued, setIssued] = useState('');
  const [tick, setTick] = useState(0);
  // A registered device is not a reporting device. «نشط» here only means the row is enabled and may sync; whether it
  // has ever told the office what settings it holds is a second fact, and the settings screen reads it as zero while
  // this one showed two active tills. Both screens now answer the same question the same way.
  const [reported, setReported] = useState<Record<string, string>>({});
  const { err, busy, run } = useAction(notify);
  const load = useCallback(async () => {
    try { setBranches(await fetchAllPages<any>((from, to) => db.from('branches').select('id,name').eq('company_id', profile.company_id).eq('active', true).order('name').order('id').range(from, to))); } catch (e: any) { notify(e.message || 'تعذر تحميل الفروع'); }
    const beats = await db.from('device_heartbeats').select('device_id,received_at');
    if (!beats.error) setReported(Object.fromEntries((beats.data || []).map((row: any) => [String(row.device_id), String(row.received_at || '')])));
    setTick((n) => n + 1);
  }, [db, profile.company_id, notify]);
  useEffect(() => { void load(); }, [load]);
  const register = () => run(async () => {
    const token = randomToken();
    const res = await db.rpc('register_sync_device', { p_device_id: f.deviceId.trim(), p_branch: f.branch, p_token_hash: await sha256Hex(token) });
    if (!res.error) setIssued(token);
    return res;
  }, 'تم تسجيل الجهاز', load, async () => {
    // The token is shown once, so the row has to be there and active before the screen hands it over.
    // The base table is closed to the console (0222 revoked select on sync_devices and granted the safe view), so the
    // read-back has to ask the view: asking the table failed every time, and the screen told the person to re-register
    // a device that had in fact been registered, next to the token it had just issued.
    const { row, error } = await readBack(db, 'sync_devices_safe', { id: f.deviceId.trim() }, 'id,branch_id,active');
    if (error) return UNCONFIRMED;
    if (!row) return 'الجهاز مش موجود بعد التسجيل. أعد المحاولة، والرمز اللي ظهر مش صالح.';
    if (row.active === false) return 'الجهاز اتسجل موقوف. حدّث الصفحة وتحقق قبل ما تدّي الرمز لأحد.';
    if (row.branch_id !== f.branch) return 'الجهاز اتسجل على فرع تاني. حدّث الصفحة وتحقق قبل ما تدّي الرمز لأحد.';
    return null;
  });
  const activeCount = Object.keys(reported).length;
  return <Box title="أجهزة الفروع (المزامنة)" sub="الرمز السري يظهر مرة واحدة فقط ويُخزن في القاعدة كبصمة SHA-256؛ لا يمكن استرجاعه لاحقًا. الأجهزة المعلّمة «بيانات تجريبية» أنشأها العرض التجريبي ولم تتصل من فرع حقيقي.">
    <ErrorLine text={err} />
    <p className="form-hint" role="status">«نشط» معناها الجهاز مسجّل ومسموح له يزامن، مش إنه بيبلّغ. الأجهزة اللي بعتت بلاغ إعدادات: <b>{activeCount}</b>. جهاز «مفيش بلاغ» مسجّل وساكت — شغّله أو حدّث برنامج الفرع عنده، وشاشة «ما يعرفه كل جهاز» هتفضل تقول صفر لحد ما يبعت.</p>
    <ServerTable db={db} table="sync_devices_safe" select="id,branch_id,last_cursor,last_seen_at,active" base={[['company_id', 'eq', profile.company_id]]}
      refreshKey={tick} exportName="sync-devices" canExport emptyTitle="لا توجد أجهزة مسجلة." searchColumns={['id']} searchPlaceholder="معرف الجهاز…" defaultSort={{ column: 'last_seen_at', asc: false }}
      columns={[
        { key: 'id', header: 'الجهاز', sort: 'id', render: (r: any) => <span dir="ltr">{r.id}{DEMO_DEVICE_IDS.includes(r.id) && <span className="state demo" title="جهاز من بيانات العرض التجريبية، لم يسجل من فرع حقيقي">بيانات تجريبية</span>}</span>, exportValue: (r: any) => r.id },
        { key: 'branch', header: 'الفرع', render: (r: any) => branches.find((x) => x.id === r.branch_id)?.name || '—', exportValue: (r: any) => branches.find((x) => x.id === r.branch_id)?.name },
        { key: 'seen', header: 'آخر مزامنة', sort: 'last_seen_at', render: (r: any) => fdate(r.last_seen_at), exportValue: (r: any) => r.last_seen_at },
        { key: 'cur', header: 'المؤشر', sort: 'last_cursor', render: (r: any) => r.last_cursor ?? 0, exportValue: (r: any) => r.last_cursor },
        { key: 'st', header: 'الحالة', sort: 'active', render: (r: any) => (r.active ? 'نشط' : 'ملغى'), exportValue: (r: any) => (r.active ? 'نشط' : 'ملغى') },
        { key: 'beat', header: 'بلاغ الإعدادات', render: (r: any) => reported[String(r.id)]
          ? <span className="state green" title={fdate(reported[String(r.id)])}>بلّغ {fdate(reported[String(r.id)])}</span>
          : <span className="state red" title="الجهاز مسجّل ونشط، لكنه مبعش بلاغ إعدادات ولا مرة: الشاشة اللي تحت بتقرأ صفر">مفيش بلاغ</span>,
          exportValue: (r: any) => reported[String(r.id)] || 'مفيش بلاغ' },
        { key: 'act', header: '', render: (r: any) => r.active ? <button className="secondary-action" disabled={busy} onClick={() => { if (window.confirm('سيتوقف هذا الجهاز عن المزامنة فورًا. متابعة؟')) void run(() => db.rpc('revoke_sync_device', { p_device_id: r.id }), 'تم إلغاء الجهاز', load); }}>إلغاء</button> : null },
      ] as Col[]}
      filters={[
        { key: 'branch', label: 'الفرع', kind: 'select', column: 'branch_id', options: branches.map((x) => ({ value: x.id, label: x.name })) },
        { key: 'st', label: 'الحالة', kind: 'select', column: 'active', options: [{ value: 'true', label: 'نشط' }, { value: 'false', label: 'ملغى' }], apply: (q: any, v: string) => q.eq('active', v === 'true') },
        { key: 'from', label: 'آخر مزامنة من', kind: 'date_from', column: 'last_seen_at' }, { key: 'to', label: 'آخر مزامنة إلى', kind: 'date_to', column: 'last_seen_at' },
      ] as FilterDef[]} />
    <div className="form-grid" style={{ marginTop: 16, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))' }}>
      <label className="form-field"><span>معرف الجهاز</span><input dir="ltr" value={f.deviceId} onChange={(e) => setF({ ...f, deviceId: e.target.value })} placeholder="pos-cairo-01" /></label>
      <label className="form-field"><span>الفرع</span><select value={f.branch} onChange={(e) => setF({ ...f, branch: e.target.value })}><option value="">اختر…</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      <button className="primary-action" disabled={busy || !f.branch || f.deviceId.trim().length < 3} onClick={register}>تسجيل جهاز جديد</button>
    </div>
    {issued && <div className="notice success" role="status"><b>الرمز السري للجهاز (انسخه الآن):</b><br /><code dir="ltr" style={{ wordBreak: 'break-all' }}>{issued}</code><br /><button className="secondary-action" onClick={() => setIssued('')}>أخفِ الرمز</button></div>}
  </Box>;
}
