'use client';

import { attendanceScope, scopeAttendancePeople, scopedAttendanceFilters } from '@/lib/attendance-scope';
import PromptModal from './prompt-modal';
import { withoutOnlineBranch } from '@/lib/branches';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Plus, Trash2, X } from 'lucide-react';
import ServerTable, { Col, FilterDef } from './data-table';
import { Field, Modal, Panel } from './dashboard-panels';
import { cairoToday, fmtDateTime, fmtDay, fmtTime } from '@/lib/format';
import { cairoStartOfDay } from '@/lib/table-utils';
import { readBack, MISSING_ROW, UNCONFIRMED } from '@/lib/read-back';

type Profile = { id: string; company_id: string; branch_id: string | null; full_name: string; role: string };
type Tab = 'leaves' | 'disputes' | 'holidays' | 'absences' | 'rules';

const dayFmt = (v: unknown) => fmtDay(v);
const when = (v: unknown) => fmtDateTime(v);
const dash = (v: unknown) => v == null || v === '' ? '—' : String(v);
const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

const ERR: [string, string][] = [
  ['FORBIDDEN_BRANCH', 'هذا السجل يتبع فرعًا آخر.'], ['FORBIDDEN', 'ليست لديك صلاحية لهذا الإجراء.'], ['LEAVE_OVERLAP', 'يوجد طلب إجازة/إذن متداخل لنفس الموظف.'], ['DATE_TOO_OLD', 'لا يمكن طلب إجازة لتاريخ أقدم من ٧ أيام. اطلب من المدير تسجيلها.'],
  ['ALREADY_DECIDED', 'تم البت في هذا الطلب مسبقًا.'], ['CANNOT_DECIDE_OWN_REQUEST', 'لا يمكنك البت في طلبك الشخصي.'], ['REASON_REQUIRED', 'السبب مطلوب (٥ أحرف على الأقل).'],
  ['POINTS_DELTA_REQUIRED', 'حدد تعديل النقاط عند قبول الاعتراض.'], ['DISPUTE_ALREADY_PENDING', 'يوجد اعتراض معلق على نفس السجل.'], ['DISPUTE_WINDOW_CLOSED', 'انتهت مهلة الاعتراض (٣٠ يومًا).'],
  ['HOLIDAY_ALREADY_EXISTS', 'العطلة مسجلة بالفعل لهذا التاريخ.'], ['INVALID_RANGE', 'المدى غير صالح: يجب أن ينتهي قبل اليوم وألا يزيد عن ٦٢ يومًا.'], ['RANGE_TOO_LARGE', 'المدى أكبر من ٦٢ يومًا.'],
  ['ALREADY_CLOCKED_IN', 'الشخص ده مسجل حضوره بالفعل النهارده — سجّل انصرافه أو صحّح السجل من الاعتراضات.'],
  ['NOT_CLOCKED_IN', 'الشخص ده ما سجّلش حضوره النهارده، فمفيش انصراف يتسجل. سجّل الحضور الأول.'],
  ['FUTURE_TIME_NOT_ALLOWED', 'الوقت اللي اخترته في المستقبل. اختار وقت عدّى.'],
  ['REASON_REQUIRED_FOR_MANUAL_TIME', 'التسجيل اليدوي محتاج سبب مكتوب.'],
  ['EMPLOYEE_HAS_NO_BRANCH', 'الموظف مش مربوط بفرع، والحضور بيتسجل على فرع. اربطه بفرع من شاشة الموظفين.'],
  ['INVALID_EMPLOYEE', 'الموظف المحدد غير موجود أو غير نشط.'],
  ['INVALID_EVENT', 'نوع الحركة غير معروف.'],
  ['INVALID_SCOPE_TARGET', 'الفرع أو الموظف المحدد غير صالح.'], ['INVALID_EFFECTIVE_RANGE', 'تاريخ نهاية السريان قبل البداية.'], ['MONTH_CLOSED', 'الشهر مغلق.'],
];
const msg = (m: string) => ERR.find(([k]) => m.includes(k))?.[1] || m;

const RULE_LABELS: Record<string, string> = { clock_in_on_time: 'حضور في الموعد', clock_in_early: 'حضور مبكر', clock_in_late: 'تأخير', clock_out_on_time: 'انصراف في الموعد', clock_out_overtime: 'انصراف متأخر (إضافي)', clock_out_early: 'انصراف مبكر', absence: 'غياب بدون عذر' };
const COLORS: Record<string, string> = { green: 'أخضر', blue: 'أزرق', red: 'أحمر', yellow: 'أصفر', orange: 'برتقالي', grey: 'رمادي' };
const ABS_KIND: Record<string, string> = { unexcused: 'غياب بدون عذر', excused_leave: 'إجازة معتمدة', holiday: 'عطلة رسمية' };

// The branch account's own day. It punches in and out for itself and for nobody else: there is no employee field
// here and none is sent, so the page cannot be edited into recording somebody else's day. Recording other people
// is the office's work and lives in the tabs below.
// The roles the database's record_attendance accepts (0145: super_admin, admin, branch, cashier), not a second list of
// our own. 'branch_manager' is the retired label 0146 makes unstorable, so it is not here. A role outside this list is
// told why rather than shown a button that cannot work.
const PUNCH_ROLES = ['super_admin', 'admin', 'branch', 'cashier'];
function SelfPunch({ db, profile, call, refresh }: { db: any; profile: Profile; call: Call; refresh: number }) {
  const [mine, setMine] = useState<{ in?: string; out?: string }>({});
  const [readError, setReadError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    (async () => {
      // The branch's day starts at Cairo midnight, whatever timezone the phone or the office laptop is set to.
      const { data, error: readError } = await db.from('attendance_events').select('event_type,occurred_at')
        .eq('employee_id', profile.id).in('event_type', ['clock_in', 'clock_out'])
        .gte('occurred_at', cairoStartOfDay(cairoToday())).order('occurred_at', { ascending: true });
      // A failed read is not a day with no punches: it would offer «تسجيل حضور» to someone already clocked in.
      if (readError) { setReadError(`تعذر قراءة حضورك اليوم (${readError.message}). حدّث الصفحة قبل ما تسجّل.`); return; }
      const rows = (data || []) as { event_type: string; occurred_at: string }[];
      setMine({
        in: rows.filter((r) => r.event_type === 'clock_in').pop()?.occurred_at,
        out: rows.filter((r) => r.event_type === 'clock_out').pop()?.occurred_at,
      });
    })();
  }, [db, profile.id, refresh]);
  // Attendance is branch-scoped by the schema itself (attendance_events.branch_id is NOT NULL), so an account with no
  // branch has nowhere to be recorded. Saying that here is the difference between a refusal a person can act on and a
  // button that fails.
  const noBranch = !profile.branch_id;
  const mayPunch = PUNCH_ROLES.includes(String(profile.role || ''));
  const punch = async (eventType: 'clock_in' | 'clock_out') => {
    setBusy(true);
    // A punch that left no event row is a day the office does not see: read the row the function returned.
    await call(eventType === 'clock_in' ? 'تم تسجيل حضورك.' : 'تم تسجيل انصرافك.', () => db.rpc('record_attendance', {
      p_employee: profile.id, p_event_type: eventType, p_occurred_at: new Date().toISOString(), p_clock_source: 'admin-web',
    }), undefined, async (id) => {
      if (!id) return MISSING_ROW;
      const { row, error } = await readBack(db, 'attendance_events', { id: String(id) }, 'id,event_type,employee_id');
      if (error) return UNCONFIRMED;
      if (!row) return 'حدث الحضور مش موجود بعد التسجيل. ' + MISSING_ROW;
      if (row.event_type !== eventType) return 'الحدث اتحفظ بنوع مختلف. حدّث الصفحة وتحقق من سجل اليوم.';
      return null;
    });
    setBusy(false);
  };
  const time = (iso?: string) => fmtTime(iso);
  // The day itself. A branch has one shift with a start and an end the admin sets, and a return cannot be rung until
  // that day is open — so the control lives here, beside the punch, now that the shifts page is the office's alone.
  const [day, setDay] = useState<{ id: string; opened_at: string } | null>(null);
  const [counting, setCounting] = useState(false);
  const [opening, setOpening] = useState(false);
  const [countError, setCountError] = useState('');
  useEffect(() => {
    if (!profile.branch_id) return;
    (async () => {
      const { data, error: shiftReadError } = await db.from('cash_shifts').select('id,opened_at').eq('branch_id', profile.branch_id).is('closed_at', null).limit(1);
      // Not knowing whether a shift is open is not the same as knowing it is closed: the screen would offer to open a
      // second drawer over a live one.
      if (shiftReadError) { setCountError(`تعذر قراءة وردية اليوم (${shiftReadError.message}). حدّث الصفحة قبل فتح وردية.`); return; }
      setDay(((data || [])[0] as any) || null);
    })();
  }, [db, profile.branch_id, refresh]);
  // The opening float is the drawer's starting cash, and it is part of the day's expected cash at close: a branch that
  // starts with 2,000 EGP of change and records 0 shows that 2,000 as a surplus at the end of the day. The number is
  // asked for (0 is one tap away), never assumed.
  const openDay = async (openingMinor: number) => {
    setBusy(true);
    await call('تم فتح يوم الفرع.', () => db.rpc('console_open_cash_shift', { p_branch: profile.branch_id, p_opening_cash_minor: openingMinor, p_cashier: null, p_device_id: 'admin-web' }), undefined, async (id) => {
      // The day is a cash shift row that has to be open on this branch: without it the till refuses a return.
      if (!id) return MISSING_ROW;
      const { row, error } = await readBack(db, 'cash_shifts', { id: String(id) }, 'id,branch_id,closed_at');
      if (error) return UNCONFIRMED;
      if (!row) return 'يوم الفرع مش مفتوح: مفيش وردية. ' + MISSING_ROW;
      if (row.closed_at) return 'الوردية اتقفلت بعد الفتح مباشرة. حدّث الصفحة وتحقق.';
      if (row.branch_id !== profile.branch_id) return 'الوردية اتفتحت على فرع تاني. حدّث الصفحة وتحقق.';
      return null;
    });
    setBusy(false);
  };
  // Closing the day is a cash count, not a switch: close_cash_shift records the counted amount and works out the
  // variance against the day's takings. This screen used to send a hard-coded zero, so every day a branch closed from
  // here reported a shortfall equal to the whole day's cash (a 4,040 EGP day read as -4,040). The amount is asked for,
  // and the dialog says what the number is used for.
  const closeDay = async (actualMinor: number) => {
    if (!day) return;
    setBusy(true);
    await call('تم إغلاق يوم الفرع.', () => db.rpc('close_cash_shift', { p_shift: day.id, p_actual_cash_minor: actualMinor }), undefined, async () => {
      // A closed day is a shift row with a closing time: read it, because a return rung after this needs it closed.
      const { row, error } = await readBack(db, 'cash_shifts', { id: day.id }, 'id,closed_at');
      if (error) return UNCONFIRMED;
      if (!row) return 'مفيش وردية على الفرع بعد الإغلاق. حدّث الصفحة وتحقق.';
      if (!row.closed_at) return 'الوردية لسه مفتوحة بعد طلب الإغلاق. حدّث الصفحة وتحقق.';
      return null;
    });
    setBusy(false);
  };
  return <div className="att-ops-top">
    {readError && <div className="inline-error" role="alert">{readError}</div>}
    {opening && <PromptModal
      title="فتح يوم الفرع"
      label="النقدية الافتتاحية في الدرج (ج.م)"
      hint="المبلغ اللي بيبدأ بيه الدرج النهاردة (فكة). بيتضاف للمتوقع وقت الإغلاق، فلو الدرج بيبدأ فاضي سيبها 0."
      confirmLabel="فتح اليوم"
      minLength={1}
      maxLength={12}
      initial="0"
      onCancel={() => { setOpening(false); setCountError(''); }}
      onSubmit={(value) => {
        const amount = Number(value.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/,/g, '.'));
        if (!Number.isFinite(amount) || amount < 0) { setCountError('اكتب مبلغًا صحيحًا بالأرقام، مثال: 0 أو 2000.'); return; }
        setOpening(false); setCountError('');
        void openDay(Math.round(amount * 100));
      }}
    />}
    {counting && <PromptModal
      title="إغلاق يوم الفرع"
      label="النقدية المعدودة في الدرج (ج.م)"
      hint="اكتب المبلغ الموجود في الدرج فعلًا. الفرق بينه وبين المتوقع بيتسجل كفرق في تقرير الوردية، فلو الدرج فاضي اكتب 0."
      confirmLabel="إغلاق اليوم"
      minLength={1}
      maxLength={12}
      onCancel={() => { setCounting(false); setCountError(''); }}
      onSubmit={(value) => {
        const amount = Number(value.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/,/g, '.'));
        if (!Number.isFinite(amount) || amount < 0) { setCountError('اكتب مبلغًا صحيحًا بالأرقام، مثال: 4040 أو 4040.50.'); return; }
        setCounting(false); setCountError('');
        void closeDay(Math.round(amount * 100));
      }}
    />}
    {countError && <div className="inline-error" role="alert">{countError}</div>}
    <section className="data-panel att-punch">
      <div className="panel-heading"><div><b>حضورك اليوم</b><small>تسجيل حضورك وانصرافك أنت فقط. تسجيل حضور بقية الموظفين من شاشة «الحضور والانصراف» بزر «إجراء جديد».</small></div></div>
      <div className="att-punch-body">
        <div className="att-punch-item"><span>الحضور</span><b dir="ltr">{time(mine.in)}</b></div>
        <div className="att-punch-item"><span>الانصراف</span><b dir="ltr">{time(mine.out)}</b></div>
        <div className="att-punch-actions">
          {!mayPunch ? <p className="form-hint">دورك الحالي مالوش تسجيل حضور من الشاشة دي.</p>
            : noBranch ? <p className="form-hint">حسابك غير مربوط بفرع، والحضور بيتسجل على فرع. اربطه بفرع من شاشة الموظفين.</p>
            : <>
              <button type="button" className="primary-action" disabled={busy || !!mine.in} onClick={() => void punch('clock_in')}>تسجيل الحضور</button>
              <button type="button" className="secondary-action" disabled={busy || !mine.in || !!mine.out} onClick={() => void punch('clock_out')}>تسجيل الانصراف</button>
            </>}
        </div>
      </div>
    </section>
    {profile.branch_id && <section className="data-panel att-day">
      <div className="panel-heading"><div><b>يوم الفرع</b><small>المرتجع النقدي لا يُسجَّل قبل فتح يوم الفرع. افتحه في بداية اليوم وأغلقه في نهايته.</small></div></div>
      <div className="att-punch-body">
        <div className="att-punch-item"><span>الحالة</span><b>{day ? `مفتوح منذ ${time(day.opened_at)}` : 'مغلق'}</b></div>
        {day
          ? <button type="button" className="primary-action" disabled={busy} onClick={() => setCounting(true)}>إغلاق اليوم</button>
          : <button type="button" className="primary-action" disabled={busy} onClick={() => setOpening(true)}>فتح اليوم</button>}
      </div>
    </section>}
  </div>
}

export default function AttendanceOpsPanel({ db, profile }: { db: any; profile: Profile }) {
  const isAdmin = ['super_admin', 'admin'].includes(profile.role);
  // The branch account reads attendance and nothing else: it may not generate absences, decide a leave or a dispute,
  // add a holiday or touch the point rules. Those stay with the office. (It still sees its own record.)
  const isManager = isAdmin;
  const tabs = useMemo(() => ([
    ['leaves', 'الإجازات والأذونات'], ['disputes', 'الاعتراضات'],
    ...(isAdmin ? [['holidays', 'العطلات الرسمية']] : []),
    ...(isManager ? [['absences', 'الغياب التلقائي']] : []),
    ...(isAdmin ? [['rules', 'قواعد النقاط المتقدمة']] : []),
  ] as [Tab, string][]), [isAdmin, isManager]);
  const [tab, setTab] = useState<Tab>('leaves');
  const [employees, setEmployees] = useState<{ id: string; full_name: string; branch_id: string | null }[]>([]);
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [flash, setFlash] = useState('');
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    (async () => {
      const scope=attendanceScope(profile);
      let people=db.from('profiles_directory').select('id,full_name,branch_id').eq('company_id',profile.company_id).eq('active',true).order('full_name');
      if(scope.branchId)people=people.eq('branch_id',scope.branchId);
      else if(!scope.admin)people=people.eq('id',profile.id);
      let branches=db.from('branches').select('id,name,code,kind').eq('company_id',profile.company_id).eq('active',true).order('name');
      if(!scope.admin)branches=branches.eq('id',scope.branchId || profile.branch_id || '00000000-0000-0000-0000-000000000000');
      try {
        const [e,b]=await Promise.all([people,branches]);
        if(e.error||b.error)throw e.error||b.error;
        setEmployees(scopeAttendancePeople(e.data||[],profile));setBranches(b.data||[]);
      } catch(reason) {console.error('[admin] attendance operations read failed',reason);setError('تعذر تحميل بيانات الحضور. أعد فتح الشاشة للمحاولة مرة أخرى.');}

    })();
  }, [db, profile.id, profile.company_id, profile.role, profile.branch_id]);

  // The refusal is reported twice on purpose: once in the panel's banner, and once to whoever asked, because a form
  // inside a modal covers that banner. A leave request refused for an overlapping date used to look like a button
  // that did nothing.
  // A screen that changes a row reads it back before it says «تم»: `verify` returns the sentence to show instead
  // when the row did not end up holding what was asked for.
  const call = useCallback(async (ok: string, fn: () => Promise<any>, onError?: (message: string) => void, verify?: (data: any) => Promise<string | null>) => {
    setError(''); setFlash('');
    const res = await fn();
    if (res?.error) { const message = msg(res.error.message); setError(message); onError?.(message); return false; }
    const problem = verify ? await verify(res?.data) : null;
    if (problem) { setError(problem); onError?.(problem); setRefresh((n) => n + 1); return false; }
    setFlash(ok); setRefresh((n) => n + 1); return res?.data ?? true;
  }, []);

  const empName = (id: string | null) => employees.find((e) => e.id === id)?.full_name || id || '—';
  const branchName = (id: string | null) => branches.find((b) => b.id === id)?.name || id || '—';
  // Holidays, absence generation and point rules are operational, so they offer the branches that have staff.
  const shopBranches = withoutOnlineBranch(branches as any[]);

  return (
    <>
      {PUNCH_ROLES.includes(profile.role) && <SelfPunch db={db} profile={profile} call={call} refresh={refresh} />}
      <div className="notif-tabs ops-tabs" role="tablist">{tabs.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => { setTab(k); setError(''); setFlash(''); }}>{label}</button>)}</div>
      {error && <div className="notice error" role="alert"><X size={16} />{error}<button onClick={() => setError('')}><X size={14} /></button></div>}
      {flash && <div className="notice success"><Check size={16} />{flash}</div>}
      {tab === 'leaves' && <Leaves db={db} profile={profile} employees={employees} isManager={isManager} call={call} refresh={refresh} />}
      {tab === 'disputes' && <Disputes db={db} profile={profile} isManager={isManager} call={call} refresh={refresh} />}
      {tab === 'holidays' && isAdmin && <Holidays db={db} profile={profile} branches={shopBranches} call={call} refresh={refresh} />}
      {tab === 'absences' && isManager && <Absences db={db} profile={profile} branches={shopBranches} isAdmin={isAdmin} call={call} refresh={refresh} />}
      {tab === 'rules' && isAdmin && <ScopedRules db={db} profile={profile} employees={employees} branches={shopBranches} empName={empName} branchName={branchName} call={call} refresh={refresh} />}
    </>
  );
}

type Call = (ok: string, fn: () => Promise<any>, onError?: (message: string) => void, verify?: (data: any) => Promise<string | null>) => Promise<any>;

/* ---------------------------------------------------------------- Leaves */
function Leaves({ db, profile, employees, isManager, call, refresh }: { db: any; profile: Profile; employees: any[]; isManager: boolean; call: Call; refresh: number }) {
  const [show, setShow] = useState(false);
  const [decide, setDecide] = useState<{ row: any; approve: boolean } | null>(null);
  const [reason, setReason] = useState('');
  const [issue, setIssue] = useState('');
  const [form, setForm] = useState({ employee: profile.id, kind: 'leave', from: todayIso(), to: todayIso(), start: '10:00', end: '12:00', reason: '' });
  const [bump, setBump] = useState(0);
  const base = scopedAttendanceFilters(profile);
  const columns: Col[] = [
    { key: 'emp', header: 'الموظف', render: (r) => <b>{dash(r.employee?.full_name)}</b>, exportValue: (r) => r.employee?.full_name },
    { key: 'kind', header: 'النوع', sort: 'kind', render: (r) => r.kind === 'leave' ? 'إجازة' : 'إذن', exportValue: (r) => r.kind },
    { key: 'when', header: 'الفترة', sort: 'date_from', render: (r) => r.kind === 'leave' ? `${dayFmt(r.date_from)} → ${dayFmt(r.date_to)}` : `${dayFmt(r.date_from)} · ${String(r.start_time).slice(0, 5)}–${String(r.end_time).slice(0, 5)}`, exportValue: (r) => r.date_from },
    { key: 'reason', header: 'السبب', render: (r) => r.reason, exportValue: (r) => r.reason },
    { key: 'status', header: 'الحالة', sort: 'status', render: (r) => <span className={`state ${r.status === 'approved' ? 'green' : r.status === 'rejected' ? 'red' : 'amber'}`}>{({ pending: 'بانتظار القرار', approved: 'معتمد', rejected: 'مرفوض', cancelled: 'ملغي' } as any)[r.status]}</span>, exportValue: (r) => r.status },
    // Eighteen leave requests have been waiting since 19 December with no decision. A request nobody answers is a
    // person who does not know whether they may stay home, so the age is on the row.
    { key: 'age', header: 'العمر', render: (r) => {
      if (r.status !== 'pending') return <span className="muted">—</span>;
      const at = Date.parse(String(r.created_at || ''));
      if (!Number.isFinite(at)) return <span className="muted">—</span>;
      const hours = Math.floor((Date.now() - at) / 3_600_000);
      return hours >= 48 ? <span className="state red">معلّق {Math.floor(hours / 24)} يوم</span> : <span className="muted">{hours} ساعة</span>;
    }, exportValue: (r) => String(r.created_at || '') },
    { key: 'dec', header: 'القرار', render: (r) => r.status === 'pending' ? (isManager && r.employee_id !== profile.id ? <span className="decision-actions"><button type="button" onClick={(e) => { e.stopPropagation(); setReason(''); setDecide({ row: r, approve: true }); }}><Check size={12} />اعتماد</button><button type="button" onClick={(e) => { e.stopPropagation(); setReason(''); setDecide({ row: r, approve: false }); }}><X size={12} />رفض</button></span> : '—') : dash(r.decision_reason) },
  ];
  const filters: FilterDef[] = [
    { key: 'status', label: 'الحالة', kind: 'select', column: 'status', options: [{ value: 'pending', label: 'بانتظار القرار' }, { value: 'approved', label: 'معتمد' }, { value: 'rejected', label: 'مرفوض' }] },
    { key: 'kind', label: 'النوع', kind: 'select', column: 'kind', options: [{ value: 'leave', label: 'إجازة' }, { value: 'permission', label: 'إذن' }] },
  ];
  return (
    <>
      <Panel title="الإجازات والأذونات" sub="الإجازة المعتمدة تُحتسب غيابًا بعذر بلا نقاط. الإذن المعتمد يُعفي التأخير أو الانصراف المبكر ضمن وقته فقط (للأحداث المسجلة بعد الاعتماد)." tools={<button type="button" className="primary-action compact" onClick={() => { setIssue(''); setShow(true); }}><Plus size={15} /> طلب جديد</button>}>
        <ServerTable db={db} table="attendance_leaves" select="id,employee_id,kind,date_from,date_to,start_time,end_time,status,reason,decision_reason,created_at,employee:profiles!attendance_leaves_employee_id_fkey(full_name)" base={base}
          columns={columns} filters={filters} defaultSort={{ column: 'date_from', asc: false }} refreshKey={refresh + bump} emptyTitle="لا توجد طلبات" emptyHint="أنشئ طلب إجازة أو إذن." />
      </Panel>
      {show && (
        <Modal title="طلب إجازة / إذن" onClose={() => setShow(false)}>
          <div className="form-grid">
            {isManager && <Field label="الموظف"><select value={form.employee} onChange={(e) => setForm((f) => ({ ...f, employee: e.target.value }))}>{employees.map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}</select></Field>}
            <Field label="النوع"><select value={form.kind} onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value }))}><option value="leave">إجازة (يوم أو أكثر)</option><option value="permission">إذن (ساعات داخل اليوم)</option></select></Field>
            <Field label={form.kind === 'leave' ? 'من' : 'التاريخ'}><input type="date" lang="ar-EG" dir="rtl" value={form.from} onChange={(e) => setForm((f) => ({ ...f, from: e.target.value, to: f.kind === 'permission' ? e.target.value : f.to }))} /></Field>
            {form.kind === 'leave' ? <Field label="إلى"><input type="date" lang="ar-EG" dir="rtl" min={form.from} value={form.to} onChange={(e) => setForm((f) => ({ ...f, to: e.target.value }))} /></Field> : <>
              <Field label="من الساعة"><input type="time" value={form.start} onChange={(e) => setForm((f) => ({ ...f, start: e.target.value }))} /></Field>
              <Field label="إلى الساعة"><input type="time" value={form.end} onChange={(e) => setForm((f) => ({ ...f, end: e.target.value }))} /></Field></>}
          </div>
          <Field label="السبب"><input value={form.reason} aria-invalid={!!issue} onChange={(e) => { setIssue(''); setForm((f) => ({ ...f, reason: e.target.value })); }} /></Field>
          {issue && <p className="inline-error" role="alert">{issue}</p>}
          <button type="button" className="primary-action" disabled={form.reason.trim().length < 3} onClick={async () => {
            setIssue('');
            const ok = await call('تم إرسال الطلب.', () => db.rpc('request_attendance_leave', { p_employee: isManager ? form.employee : profile.id, p_kind: form.kind, p_from: form.from, p_to: form.kind === 'permission' ? form.from : form.to, p_start: form.kind === 'permission' ? form.start : null, p_end: form.kind === 'permission' ? form.end : null, p_reason: form.reason.trim() }), setIssue);
            if (ok) { setShow(false); setBump((n) => n + 1); }
          }}>إرسال الطلب</button>
        </Modal>
      )}
      {decide && (
        <Modal title={decide.approve ? 'اعتماد الطلب' : 'رفض الطلب'} onClose={() => setDecide(null)}>
          <p className="form-hint">{dash(decide.row.employee?.full_name)} — {decide.row.reason}</p>
          <Field label={decide.approve ? 'ملاحظة' : 'سبب الرفض'}><input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          {issue && <p className="inline-error" role="alert">{issue}</p>}
          <button type="button" className="primary-action" disabled={!decide.approve && reason.trim().length < 3} onClick={async () => {
            setIssue('');
            const ok = await call(decide.approve ? 'تم اعتماد الطلب.' : 'تم رفض الطلب.', () => db.rpc('decide_attendance_leave', { p_id: decide.row.id, p_approve: decide.approve, p_reason: reason.trim() || null }), setIssue);
            if (ok) { setDecide(null); setBump((n) => n + 1); }
          }}>تأكيد</button>
        </Modal>
      )}
    </>
  );
}

/* -------------------------------------------------------------- Disputes */
function Disputes({ db, profile, isManager, call, refresh }: { db: any; profile: Profile; isManager: boolean; call: Call; refresh: number }) {
  const [show, setShow] = useState(false);
  const [events, setEvents] = useState<any[]>([]);
  const [form, setForm] = useState({ event: '', reason: '' });
  const [pickDay, setPickDay] = useState('');
  const [decide, setDecide] = useState<any>(null);
  const [dform, setDform] = useState({ accept: true, delta: '', reason: '' });
  const [bump, setBump] = useState(0);
  const base = scopedAttendanceFilters(profile);

  useEffect(() => {
    if (!show) return;
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    db.from('attendance_events').select('id,event_type,occurred_at,points,color').eq('employee_id', profile.id).in('event_type', ['clock_in', 'clock_out']).gte('occurred_at', since).order('occurred_at', { ascending: false }).limit(60).then((r: any) => setEvents(r.data || []));
  }, [db, show, profile.id]);

  const columns: Col[] = [
    { key: 'emp', header: 'الموظف', render: (r) => <b>{dash(r.employee?.full_name)}</b>, exportValue: (r) => r.employee?.full_name },
    { key: 'ev', header: 'السجل المعترَض عليه', render: (r) => r.attendance_events ? `${r.attendance_events.event_type === 'clock_in' ? 'حضور' : 'انصراف'} · ${when(r.attendance_events.occurred_at)} · ${Number(r.attendance_events.points)} نقطة` : '—' },
    { key: 'reason', header: 'سبب الاعتراض', render: (r) => r.reason, exportValue: (r) => r.reason },
    { key: 'status', header: 'الحالة', sort: 'status', render: (r) => <span className={`state ${r.status === 'accepted' ? 'green' : r.status === 'rejected' ? 'red' : 'amber'}`}>{({ pending: 'بانتظار القرار', accepted: 'مقبول', rejected: 'مرفوض' } as any)[r.status]}</span>, exportValue: (r) => r.status },
    { key: 'dec', header: 'القرار', render: (r) => r.status === 'pending' ? (isManager && r.employee_id !== profile.id ? <button type="button" className="table-action" onClick={(e) => { e.stopPropagation(); setDform({ accept: true, delta: '', reason: '' }); setDecide(r); }}>البت</button> : '—') : `${dash(r.decision_reason)}${r.points_delta ? ` (${Number(r.points_delta) > 0 ? '+' : ''}${Number(r.points_delta)})` : ''}` },
    { key: 'created', header: 'التاريخ', sort: 'created_at', render: (r) => when(r.created_at), exportValue: (r) => r.created_at },
  ];
  return (
    <>
      <Panel title="اعتراضات الحضور" sub="القبول يضيف تصحيحًا مستقلًا بالنقاط (السجل الأصلي لا يُمسح) مع سبب ومراجع." tools={<button type="button" className="primary-action compact" onClick={() => setShow(true)}><Plus size={15} /> اعتراض على سجلي</button>}>
        <ServerTable db={db} table="attendance_disputes" select="id,employee_id,reason,status,points_delta,decision_reason,created_at,employee:profiles!attendance_disputes_employee_id_fkey(full_name),attendance_events!attendance_disputes_event_id_fkey(event_type,occurred_at,points)"
          base={base} columns={columns} filters={[{ key: 'status', label: 'الحالة', kind: 'select', column: 'status', options: [{ value: 'pending', label: 'بانتظار القرار' }, { value: 'accepted', label: 'مقبول' }, { value: 'rejected', label: 'مرفوض' }] }]}
          defaultSort={{ column: 'created_at', asc: false }} refreshKey={refresh + bump} emptyTitle="لا توجد اعتراضات" />
      </Panel>
      {show && (
        <Modal title="اعتراض على سجل حضور" onClose={() => setShow(false)}>
          <p className="form-hint">اختر اليوم ثم اضغط على السجل الذي تريد الاعتراض عليه. تظهر آخر ٣٠ يومًا فقط.</p>
          <Field label="اليوم"><input type="date" lang="ar-EG" dir="rtl" value={pickDay} onChange={(e) => setPickDay(e.target.value)} /></Field>
          <div className="pick-list" role="listbox" aria-label="السجل المعترض عليه">
            {events.filter((e) => !pickDay || new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(e.occurred_at)) === pickDay).map((e) => (
              <button key={e.id} type="button" role="option" aria-selected={form.event === e.id} className={`pick-row ${form.event === e.id ? 'is-picked' : ''}`} onClick={() => setForm((f) => ({ ...f, event: e.id }))}>
                <span className={`state ${e.event_type === 'clock_in' ? 'green' : 'grey'}`}>{e.event_type === 'clock_in' ? 'حضور' : 'انصراف'}</span>
                <b>{when(e.occurred_at)}</b>
                <small>{Number(e.points)} نقطة</small>
                {form.event === e.id && <Check size={15} />}
              </button>
            ))}
            {!events.filter((e) => !pickDay || new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(e.occurred_at)) === pickDay).length && <p className="form-hint">لا توجد أحداث مسجلة في هذا اليوم.</p>}
          </div>
          <Field label="سبب الاعتراض"><textarea value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} /></Field>
          <button type="button" className="primary-action" disabled={!form.event || form.reason.trim().length < 5} onClick={async () => { const ok = await call('تم إرسال الاعتراض.', () => db.rpc('dispute_attendance', { p_event: form.event, p_reason: form.reason.trim() })); if (ok) { setShow(false); setForm({ event: '', reason: '' }); setBump((n) => n + 1); } }}>إرسال الاعتراض</button>
        </Modal>
      )}
      {decide && (
        <Modal title="البت في الاعتراض" onClose={() => setDecide(null)}>
          <p className="form-hint">{dash(decide.employee?.full_name)}: {decide.reason}</p>
          <div className="form-grid">
            <Field label="القرار"><select value={dform.accept ? 'accept' : 'reject'} onChange={(e) => setDform((f) => ({ ...f, accept: e.target.value === 'accept' }))}><option value="accept">قبول</option><option value="reject">رفض</option></select></Field>
            {dform.accept && <Field label="تعديل النقاط (+/−)"><input type="number" step="0.5" min="-50" max="50" value={dform.delta} onChange={(e) => setDform((f) => ({ ...f, delta: e.target.value }))} /></Field>}
          </div>
          <Field label="سبب القرار"><input value={dform.reason} onChange={(e) => setDform((f) => ({ ...f, reason: e.target.value }))} /></Field>
          <button type="button" className="primary-action" disabled={dform.reason.trim().length < 5 || (dform.accept && !Number(dform.delta))} onClick={async () => { const ok = await call('تم تسجيل القرار.', () => db.rpc('decide_attendance_dispute', { p_id: decide.id, p_accept: dform.accept, p_points_delta: dform.accept ? Number(dform.delta) : null, p_reason: dform.reason.trim() })); if (ok) { setDecide(null); setBump((n) => n + 1); } }}>تأكيد القرار</button>
        </Modal>
      )}
    </>
  );
}

/* -------------------------------------------------------------- Holidays */
function Holidays({ db, profile, branches, call, refresh }: { db: any; profile: Profile; branches: any[]; call: Call; refresh: number }) {
  const [form, setForm] = useState({ date: todayIso(), name: '', branch: '' });
  const [bump, setBump] = useState(0);
  const columns: Col[] = [
    { key: 'date', header: 'التاريخ', sort: 'holiday_date', render: (r) => <b>{dayFmt(r.holiday_date)}</b>, exportValue: (r) => r.holiday_date },
    { key: 'name', header: 'الاسم', sort: 'name', render: (r) => r.name, exportValue: (r) => r.name },
    { key: 'scope', header: 'النطاق', render: (r) => r.branches?.name || 'كل الفروع', exportValue: (r) => r.branches?.name || 'كل الفروع' },
    { key: 'del', header: '', render: (r) => <button type="button" className="table-action danger" onClick={async () => { if (window.confirm('حذف هذه العطلة؟ لن تتغير سجلات غياب سبق إنشاؤها.')) { await call('تم حذف العطلة.', () => db.rpc('delete_attendance_holiday', { p_id: r.id })); setBump((n) => n + 1); } }}><Trash2 size={12} /> حذف</button> },
  ];
  return (
    <Panel title="العطلات الرسمية" sub="تُستخدم عند توليد الغياب التلقائي: يوم العطلة يُسجَّل «عطلة رسمية» بلا نقاط.">
      <div className="inline-form wrap">
        <label className="srv-filter"><span>التاريخ</span><input type="date" lang="ar-EG" dir="rtl" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} /></label>
        <label className="srv-filter grow"><span>الاسم</span><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="مثال: عيد الفطر" /></label>
        <label className="srv-filter"><span>الفرع</span><select value={form.branch} onChange={(e) => setForm((f) => ({ ...f, branch: e.target.value }))}><option value="">كل الفروع</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        <button type="button" className="primary-action compact" disabled={form.name.trim().length < 2} onClick={async () => { const ok = await call('تمت إضافة العطلة، وهي ظاهرة في الجدول.', () => db.rpc('save_attendance_holiday', { p_date: form.date, p_name: form.name.trim(), p_branch: form.branch || null }), undefined, async (id) => {
            // The row that came back is the holiday the branch will actually get: a date that stored a different
            // name, or a save that left no row, is not an added holiday.
            const { row, error } = await readBack(db, 'attendance_holidays', { id: String(id ?? '') }, 'id,holiday_date,name');
            if (error) return UNCONFIRMED;
            if (!row) return 'العطلة مش موجودة بعد الحفظ. ' + MISSING_ROW;
            if (row.name !== form.name.trim()) return `العطلة اتحفظت باسم «${row.name}» مش «${form.name.trim()}». حدّث الصفحة وتحقق.`;
            if (String(row.holiday_date).slice(0, 10) !== form.date) return `العطلة اتحفظت بتاريخ ${row.holiday_date} مش ${form.date}. حدّث الصفحة وتحقق.`;
            return null;
          }); if (ok) { setForm((f) => ({ ...f, name: '' })); setBump((n) => n + 1); } }}><Plus size={15} /> إضافة</button>
      </div>
      <ServerTable db={db} table="attendance_holidays" select="id,holiday_date,name,branch_id,branches(name)" base={[['company_id', 'eq', profile.company_id]]} columns={columns}
        filters={[{ key: 'from', label: 'من', kind: 'date_from', column: 'holiday_date' }, { key: 'to', label: 'إلى', kind: 'date_to', column: 'holiday_date' }]}
        defaultSort={{ column: 'holiday_date', asc: false }} refreshKey={refresh + bump} emptyTitle="لا توجد عطلات مسجلة" />
    </Panel>
  );
}

/* -------------------------------------------------------------- Absences */
function Absences({ db, profile, branches, isAdmin, call, refresh }: { db: any; profile: Profile; branches: any[]; isAdmin: boolean; call: Call; refresh: number }) {
  const yesterday = addDays(todayIso(), -1);
  const [form, setForm] = useState({ from: addDays(yesterday, -6), to: yesterday, branch: '' });
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<number | null>(null);
  const [bump, setBump] = useState(0);
  const columns: Col[] = [
    { key: 'emp', header: 'الموظف', render: (r) => <b>{dash(r.employee?.full_name)}</b>, exportValue: (r) => r.employee?.full_name },
    { key: 'branch', header: 'الفرع', render: (r) => dash(r.branches?.name), exportValue: (r) => r.branches?.name },
    { key: 'date', header: 'التاريخ', sort: 'absence_date', render: (r) => dayFmt(r.absence_date), exportValue: (r) => r.absence_date },
    { key: 'kind', header: 'النوع', sort: 'kind', render: (r) => <span className={`state ${r.kind === 'unexcused' ? 'red' : 'grey'}`}>{ABS_KIND[r.kind] || r.kind}</span>, exportValue: (r) => ABS_KIND[r.kind] },
    { key: 'pts', header: 'النقاط', sort: 'points', render: (r) => <b className={Number(r.points) < 0 ? 'score-negative' : ''}>{Number(r.points)}</b>, exportValue: (r) => Number(r.points) },
    { key: 'reason', header: 'السبب', render: (r) => r.reason, exportValue: (r) => r.reason },
  ];
  return (
    <Panel title="الغياب التلقائي" sub="يُنشئ سجل غياب لكل يوم عمل مجدول لم يُسجَّل فيه حضور (بعد أول حضور للموظف). الأيام الموجودة مسبقًا لا تتكرر، والشهور المغلقة تُتخطى.">
      <div className="inline-form wrap">
        <label className="srv-filter"><span>من</span><input type="date" lang="ar-EG" dir="rtl" value={form.from} max={form.to} onChange={(e) => setForm((f) => ({ ...f, from: e.target.value }))} /></label>
        <label className="srv-filter"><span>إلى (حتى أمس)</span><input type="date" lang="ar-EG" dir="rtl" value={form.to} max={yesterday} min={form.from} onChange={(e) => setForm((f) => ({ ...f, to: e.target.value }))} /></label>
        {isAdmin && <label className="srv-filter"><span>الفرع</span><select value={form.branch} onChange={(e) => setForm((f) => ({ ...f, branch: e.target.value }))}><option value="">كل الفروع</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>}
        <button type="button" className="primary-action compact" disabled={busy} onClick={async () => {
          if (!window.confirm(`توليد سجلات الغياب من ${form.from} إلى ${form.to}؟ سيُسجَّل ذلك في سجل النشاط.`)) return;
          setBusy(true);
          const n = await call('تم توليد سجلات الغياب.', () => db.rpc('generate_attendance_absences', { p_from: form.from, p_to: form.to, p_branch: form.branch || null }));
          setBusy(false); if (n !== false) { setLast(Number(n)); setBump((x) => x + 1); }
        }}>{busy ? 'جارٍ التوليد…' : 'توليد الغياب للفترة'}</button>
        {last !== null && <span className="soft-tag">أُنشئ {last} سجل جديد</span>}
      </div>
      <ServerTable db={db} table="attendance_absences" select="id,absence_date,kind,points,reason,employee:profiles!attendance_absences_employee_id_fkey(full_name),branches(name)" base={scopedAttendanceFilters(profile)}
        columns={columns} filters={[{ key: 'kind', label: 'النوع', kind: 'select', column: 'kind', options: Object.entries(ABS_KIND).map(([value, label]) => ({ value, label })) }, { key: 'from', label: 'من', kind: 'date_from', column: 'absence_date' }, { key: 'to', label: 'إلى', kind: 'date_to', column: 'absence_date' }]}
        defaultSort={{ column: 'absence_date', asc: false }} refreshKey={refresh + bump} exportName="absences" canExport emptyTitle="لا توجد سجلات غياب" />
    </Panel>
  );
}

/* ---------------------------------------------------------- Scoped rules */
function ScopedRules({ db, profile, employees, branches, empName, branchName, call, refresh }: { db: any; profile: Profile; employees: any[]; branches: any[]; empName: (id: string | null) => string; branchName: (id: string | null) => string; call: Call; refresh: number }) {
  const [form, setForm] = useState({ key: 'clock_in_late', color: 'red', points: '-1', active: true, scope: 'company', target: '', from: '', to: '' });
  const [bump, setBump] = useState(0);
  const [rc, setRc] = useState({ from: addDays(todayIso(), -8), to: addDays(todayIso(), -1), reason: '' });
  const [report, setReport] = useState<any>(null);
  const columns: Col[] = [
    { key: 'rule', header: 'القاعدة', sort: 'rule_key', render: (r) => <b>{RULE_LABELS[r.rule_key] || r.rule_key}</b>, exportValue: (r) => RULE_LABELS[r.rule_key] },
    { key: 'color', header: 'اللون', render: (r) => COLORS[r.color] || r.color },
    { key: 'pts', header: 'النقاط', sort: 'points', render: (r) => <b className={Number(r.points) < 0 ? 'score-negative' : Number(r.points) > 0 ? 'score-positive' : ''}>{Number(r.points)}</b>, exportValue: (r) => Number(r.points) },
    { key: 'scope', header: 'النطاق', render: (r) => r.scope_kind === 'company' ? 'الشركة كلها' : r.scope_kind === 'branch' ? `فرع: ${branchName(r.scope_id)}` : `موظف: ${empName(r.scope_id)}` },
    { key: 'eff', header: 'سريان', render: (r) => `${r.effective_from ? dayFmt(r.effective_from) : 'من البداية'} → ${r.effective_to ? dayFmt(r.effective_to) : 'مفتوح'}` },
    { key: 'ver', header: 'الإصدار', sort: 'version', render: (r) => `v${r.version}` },
    { key: 'act', header: 'الحالة', sort: 'active', render: (r) => <span className={`state ${r.active ? 'green' : 'grey'}`}>{r.active ? 'مفعّلة' : 'معطّلة'}</span> },
  ];
  return (
    <>
      <Panel title="قواعد النقاط حسب النطاق والتاريخ" sub="الأكثر تخصيصًا يغلب (موظف ← فرع ← شركة)، وفي نفس النطاق يغلب أحدث إصدار. تغيير القاعدة يسري على الأحداث الجديدة فقط ولا يغيّر النتائج السابقة.">
        <div className="att-form-head"><b>إضافة إصدار جديد</b><small>اختر القاعدة والنقاط ثم النطاق الذي تسري عليه، ثم احفظ.</small></div>
        <div className="att-pad"><div className="form-grid att-rules-grid">
          <Field label="القاعدة"><select value={form.key} onChange={(e) => setForm((f) => ({ ...f, key: e.target.value }))}>{Object.entries(RULE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="اللون"><select value={form.color} onChange={(e) => setForm((f) => ({ ...f, color: e.target.value }))}>{Object.entries(COLORS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="النقاط"><input type="number" step="0.5" min="-50" max="50" value={form.points} onChange={(e) => setForm((f) => ({ ...f, points: e.target.value }))} /></Field>
          <Field label="النطاق"><select value={form.scope} onChange={(e) => setForm((f) => ({ ...f, scope: e.target.value, target: '' }))}><option value="company">الشركة كلها</option><option value="branch">فرع محدد</option><option value="employee">موظف محدد</option></select></Field>
          {form.scope === 'branch' && <Field label="الفرع"><select value={form.target} onChange={(e) => setForm((f) => ({ ...f, target: e.target.value }))}><option value="">اختر…</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>}
          {form.scope === 'employee' && <Field label="الموظف"><select value={form.target} onChange={(e) => setForm((f) => ({ ...f, target: e.target.value }))}><option value="">اختر…</option>{employees.map((e) => <option key={e.id} value={e.id}>{e.full_name}</option>)}</select></Field>}
          <Field label="يسري من"><input type="date" lang="ar-EG" dir="rtl" value={form.from} onChange={(e) => setForm((f) => ({ ...f, from: e.target.value }))} /></Field>
          <Field label="ينتهي في"><input type="date" lang="ar-EG" dir="rtl" min={form.from} value={form.to} onChange={(e) => setForm((f) => ({ ...f, to: e.target.value }))} /></Field>
          <Field label="الحالة"><select value={form.active ? '1' : '0'} onChange={(e) => setForm((f) => ({ ...f, active: e.target.value === '1' }))}><option value="1">مفعّلة</option><option value="0">معطّلة (تُلغي القاعدة في هذا النطاق)</option></select></Field>
        </div>
        <button type="button" className="primary-action compact" disabled={form.scope !== 'company' && !form.target} onClick={async () => {
          const ok = await call('تم حفظ إصدار جديد من القاعدة.', () => db.rpc('save_attendance_rule_scoped', { p_rule_key: form.key, p_color: form.color, p_points: Number(form.points), p_active: form.active, p_scope_kind: form.scope, p_scope_id: form.scope === 'company' ? null : form.target, p_effective_from: form.from || null, p_effective_to: form.to || null }), undefined, async (id) => {
            // save_attendance_rule_scoped answers with the VERSION it wrote, not a row id: reading by id found no
            // row and reported a failure over a rule that had in fact been saved. The version plus the key is the row.
            if (!id) return MISSING_ROW;
            const { row, error } = await readBack(db, 'attendance_point_rules', { rule_key: form.key, version: Number(id) }, 'rule_key,color,points,active,scope_kind,version');
            if (error) return UNCONFIRMED;
            if (!row) return 'إصدار القاعدة مش موجود بعد الحفظ. ' + MISSING_ROW;
            if (Number(row.points) !== Number(form.points)) return `الإصدار اتحفظ بـ ${row.points} نقطة مش ${form.points}. حدّث الصفحة وتحقق.`;
            if (String(row.color).toLowerCase() !== String(form.color).toLowerCase()) return `لون الإصدار اتحفظ «${row.color}» مش «${form.color}». حدّث الصفحة وتحقق.`;
            if (String(row.scope_kind) !== form.scope) return `نطاق الإصدار اتحفظ «${row.scope_kind}» مش «${form.scope}». حدّث الصفحة وتحقق.`;
            return null;
          });
          if (ok) setBump((n) => n + 1);
        }}>حفظ كإصدار جديد</button></div>
        <ServerTable db={db} table="attendance_point_rules" select="id,rule_key,color,points,active,version,scope_kind,scope_id,effective_from,effective_to" base={[['company_id', 'eq', profile.company_id]]} columns={columns}
          filters={[{ key: 'rule', label: 'القاعدة', kind: 'select', column: 'rule_key', options: Object.entries(RULE_LABELS).map(([value, label]) => ({ value, label })) }, { key: 'scope', label: 'النطاق', kind: 'select', column: 'scope_kind', options: [{ value: 'company', label: 'الشركة' }, { value: 'branch', label: 'فرع' }, { value: 'employee', label: 'موظف' }] }]}
          defaultSort={{ column: 'version', asc: false }} refreshKey={refresh + bump} emptyTitle="لا توجد قواعد" />
      </Panel>
      <Panel title="إعادة احتساب فترة سابقة" sub="إجراء صريح وموثّق: يقارن نقاط كل حدث بالقواعد الحالية ويضيف سجل تصحيح مستقلًا لكل فرق (القيم القديمة تبقى). الشهور المغلقة تُتخطى.">
        <div className="form-grid">
          <Field label="من"><input type="date" lang="ar-EG" dir="rtl" value={rc.from} max={rc.to} onChange={(e) => setRc((r) => ({ ...r, from: e.target.value }))} /></Field>
          <Field label="إلى (حتى أمس)"><input type="date" lang="ar-EG" dir="rtl" value={rc.to} min={rc.from} max={addDays(todayIso(), -1)} onChange={(e) => setRc((r) => ({ ...r, to: e.target.value }))} /></Field>
        </div>
        <Field label="سبب إعادة الاحتساب"><input value={rc.reason} onChange={(e) => setRc((r) => ({ ...r, reason: e.target.value }))} placeholder="مثال: تعديل قيمة التأخير بقرار الإدارة" /></Field>
        <button type="button" className="secondary-action" disabled={rc.reason.trim().length < 5} onClick={async () => {
          if (!window.confirm('سيُضاف سجل تصحيح لكل حدث تختلف نقاطه عن القواعد الحالية. هذا الإجراء يُسجَّل ولا يمكن التراجع عنه إلا بتصحيح جديد. متابعة؟')) return;
          const r = await call('تمت إعادة الاحتساب.', () => db.rpc('recalculate_attendance_period', { p_from: rc.from, p_to: rc.to, p_reason: rc.reason.trim() }));
          if (r && r !== true) setReport(r);
        }}>تنفيذ إعادة الاحتساب</button>
        {report && <p className="form-hint">فُحص {report.checked} حدثًا · أُضيف {report.corrections} تصحيحًا · تُخطي {report.skipped_closed_months} حدثًا في شهور مغلقة.</p>}
      </Panel>
    </>
  );
}
