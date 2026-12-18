'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { attendanceScope, scopeAttendancePeople } from '@/lib/attendance-scope';
import { cairoStartOfDay } from '@/lib/table-utils';
import { fmtTime, fmtTwoDigits } from '@/lib/format';

/**
 * Attendance board: who is in the branch right now, a live timer for every open shift,
 * the shift each person is on today, and their points this month.
 * Reads attendance_events (append-only), employee_weekly_schedule + attendance_schedules,
 * and attendance_month_report for the points column.
 */

type Profile = { id: string; company_id: string; branch_id: string | null; role: string; full_name?: string };
type Row = {
  id: string; full_name: string; branch_id: string | null;
  state: 'in' | 'out' | 'none';
  since: string | null;
  shift: { name: string; start: string; end: string } | null;
  points: number;
  green: number; blue: number; red: number; absences: number;
};

const AR = { format: (value: number) => fmtTwoDigits(value) };
const clock = (v: unknown) => fmtTime(v);
const hhmm = (v?: string | null) => v ? String(v).slice(0, 5) : '—';
const cairoDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const cairoWeekday = () => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', weekday: 'short' }).format(new Date()) === 'Sun' ? 0 : new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', weekday: 'short' }).format(new Date()) === 'Mon' ? 1 : new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', weekday: 'short' }).format(new Date()) === 'Tue' ? 2 : new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', weekday: 'short' }).format(new Date()) === 'Wed' ? 3 : new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', weekday: 'short' }).format(new Date()) === 'Thu' ? 4 : new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', weekday: 'short' }).format(new Date()) === 'Fri' ? 5 : 6);

function elapsed(from: string | null, nowMs: number) {
  if (!from) return '—';
  const ms = Math.max(0, nowMs - new Date(from).getTime());
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  return `${AR.format(h)}:${AR.format(m)}:${AR.format(s)}`;
}

export default function AttendanceBoard({ db, profile }: { db: any; profile: Profile }) {
  // One scoping rule for the whole attendance screen: admins see the company, a branch account sees its own
  // branch, and every other staff account (stock keeper, online manager) sees only itself. No selector, no «الكل».
  const isAdmin = ['super_admin', 'admin'].includes(profile.role);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [now, setNow] = useState(Date.now());
  const [tick, setTick] = useState(0);

  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(id); }, []);

  const load = useCallback(async () => {
    setErr('');
    const today = cairoDate();
    const start = cairoStartOfDay(today);
    const weekday = cairoWeekday();
    const scope=attendanceScope(profile);
    try {
      let peopleQuery=db.from('profiles').select('id,full_name,branch_id').eq('company_id',profile.company_id).eq('active',true);
      if(scope.branchId)peopleQuery=peopleQuery.eq('branch_id',scope.branchId);
      else if(!scope.admin)peopleQuery=peopleQuery.eq('id',profile.id);
      const people=await peopleQuery;
      if(people.error)throw people.error;
      const visiblePeople=scopeAttendancePeople<{id:string;full_name:string;branch_id:string|null}>(people.data || [],profile);
      if(!visiblePeople.length){setRows([]);return;}
      let reportQuery=db.rpc('attendance_month_report',{p_year:Number(today.slice(0,4)),p_month:Number(today.slice(5,7)),p_branch:scope.branchId,p_cumulative:false});
      let eventsQuery=db.from('attendance_events').select('employee_id,event_type,occurred_at').eq('company_id',profile.company_id).gte('occurred_at',start).order('occurred_at',{ascending:true}).limit(2000);
      if(scope.branchId) eventsQuery=eventsQuery.eq('branch_id',scope.branchId);
      else if(!scope.admin){eventsQuery=eventsQuery.eq('employee_id',profile.id);reportQuery=reportQuery.eq('employee_id',profile.id);}
      let scheduleQuery=db.from('employee_weekly_schedule').select('employee_id,off_day,attendance_schedules(name,start_time,end_time)').eq('weekday',weekday);
      if(!scope.admin)scheduleQuery=scheduleQuery.in('employee_id',visiblePeople.map(person=>person.id));
      const [report,events,schedule]=await Promise.all([reportQuery,eventsQuery,scheduleQuery]);
      if(report.error)throw report.error;
      if(events.error)throw events.error;
      if(schedule.error)throw schedule.error;
      const pts = new Map<string, any>((report.data || []).map((r: any) => [r.employee_id, r]));
      const last = new Map<string, any>();
      for (const e of events.data || []) last.set(e.employee_id, e);
      const shifts = new Map<string, any>();
      for (const s of schedule.data || []) if (!s.off_day && s.attendance_schedules) shifts.set(s.employee_id, s.attendance_schedules);
      const list: Row[] = visiblePeople.map((p: any) => {
        const ev = last.get(p.id);
        const r = pts.get(p.id) || {};
        const shift = shifts.get(p.id) || null;
        return {
          id: p.id, full_name: p.full_name, branch_id: p.branch_id,
          state: ev ? (ev.event_type === 'clock_in' ? 'in' : 'out') : 'none',
          since: ev ? ev.occurred_at : null,
          shift: shift ? { name: shift.name, start: shift.start_time, end: shift.end_time } : null,
          points: Number(r.points || 0), green: Number(r.green_count || 0), blue: Number(r.blue_count || 0), red: Number(r.red_count || 0), absences: Number(r.absence_count || 0),
        };
      });
      setRows(list);
    } catch (e: any) {
      console.error('[admin] attendance overview failed',e);setErr('تعذر تحميل بيانات الحضور. اضغط تحديث البيانات للمحاولة مرة أخرى.');setRows([]);
    } finally { setLoading(false); }
  }, [db, profile.id, profile.role, profile.company_id, profile.branch_id]);

  useEffect(() => { void load(); }, [load, tick]);

  const me = useMemo(() => rows.find((r) => r.id === profile.id), [rows, profile.id]);
  const inNow = rows.filter((r) => r.state === 'in').length;
  const ordered = useMemo(() => [...rows].sort((a, b) => (a.state === b.state ? a.full_name.localeCompare(b.full_name, 'ar') : a.state === 'in' ? -1 : b.state === 'in' ? 1 : a.state === 'none' ? 1 : -1)), [rows]);

  const stateChip = (s: Row['state']) => s === 'in'
    ? <span className="state green">داخل الوردية</span>
    : s === 'out' ? <span className="state grey">انصرف</span> : <span className="state amber">لم يسجّل</span>;

  return <div className="attendance-board">
    {err && <div className="notice error" role="alert">{err}</div>}

    <div className="attendance-summary">
      <div className="attendance-card attendance-me">
        <span className="eyebrow">حالتك الآن</span>
        {me ? <>
          <div className="attendance-me-row">{stateChip(me.state)}<b>{me.state === 'in' ? 'الوقت المنقضي' : 'آخر تسجيل'}</b></div>
          <div className="attendance-timer" dir="ltr">{me.state === 'in' ? elapsed(me.since, now) : clock(me.since)}</div>
          <div className="attendance-meta">
            <span>الشيفت اليوم: {me.shift ? `${me.shift.name} · ${hhmm(me.shift.start)} – ${hhmm(me.shift.end)}` : <>لا يوجد شيفت مجدول — <a href="#/team_admin" className="link-button">جدول الورديات</a></>}</span>
            <span>نقاط الشهر: <b>{me.points}</b></span>
          </div>
        </> : <p className="form-hint">لا يوجد سجل حضور لك في هذا الشهر.</p>}
      </div>
      <div className="attendance-card">
        <span className="eyebrow">الفريق اليوم</span>
        <div className="attendance-stats">
          <div><b>{inNow}</b><span>داخل الوردية</span></div>
          <div><b>{rows.filter((r) => r.state === 'out').length}</b><span>انصرف</span></div>
          <div><b>{rows.filter((r) => r.state === 'none').length}</b><span>لم يسجّل</span></div>
        </div>
        <button type="button" className="secondary-action" onClick={() => setTick((t) => t + 1)} disabled={loading}>{loading ? 'جارٍ التحديث…' : 'تحديث البيانات'}</button>
      </div>
    </div>

    <div className="attendance-grid">
      {ordered.map((r) => <div key={r.id} className={`attendance-person ${r.state === 'in' ? 'is-in' : ''}`}>
        <div className="attendance-person-head"><b>{r.full_name}</b>{stateChip(r.state)}</div>
        <div className="attendance-person-timer" dir="ltr">{r.state === 'in' ? elapsed(r.since, now) : clock(r.since)}</div>
        <div className="attendance-meta">
          <span>الشيفت: {r.shift ? `${hhmm(r.shift.start)} – ${hhmm(r.shift.end)}` : '—'}</span>
          <span>النقاط: <b>{r.points}</b></span>
        </div>
        <div className="attendance-dots">
          <span title="في الموعد" className="dot green">{r.green}</span>
          <span title="تبكير" className="dot blue">{r.blue}</span>
          <span title="تأخير" className="dot red">{r.red}</span>
          <span title="غياب" className="dot grey">{r.absences}</span>
        </div>
      </div>)}
      {!loading && !ordered.length && <p className="form-hint">لا يوجد موظفون نشطون في الشركة.</p>}
    </div>
  </div>;
}
