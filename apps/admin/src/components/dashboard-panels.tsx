'use client';
import { PERMISSION_GROUPS, groupedPermissions, permissionInfo, permissionLabel, PERMISSION_LABELS } from '@/lib/permission-labels';

import { withoutOnlineBranch } from '@/lib/branches';
import { Fragment, useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import {BusyButton} from './busy-button';
import { TablePager, usePager } from './table-pager';
import VariantPicker, { BusyContext } from './variant-picker';
import { useContext } from 'react';
import {
  ArrowDownToLine, Boxes, Check, ChevronDown, Clock3, Plus, RefreshCw, ShieldCheck,
  Truck, Users, Wallet, X,
} from 'lucide-react';
import { cairoMinutesOfDay, fmtMoney, fmtDateTime } from '@/lib/format';
import { readBack, MISSING_ROW, UNCONFIRMED } from '@/lib/read-back';
import { canRenewGrant, renewReason } from '@/lib/permission-renew';
import { RETURN_REASONS } from '@/lib/return-reasons';

 type Setter<T> = Dispatch<SetStateAction<T>>;
 type LocationOption = { id: string; name: string; kind?: string };
 type VariantOption = { id: string; sku: string; size?: string; color_name?: string; models?: { name?: string; code?: string } | null };

const money = (minor: unknown) => fmtMoney(minor);
const date = (value: unknown) => fmtDateTime(value);
const text = (value: unknown, fallback = '—') => value == null || value === '' ? fallback : String(value);

export function Panel({ title, sub, tools, children }: { title: string; sub?: string; tools?: ReactNode; children: ReactNode }) {
  return <section className="data-panel"><div className="panel-heading"><div><b>{title}</b>{sub && <small>{sub}</small>}</div>{tools}</div>{children}</section>;
}
export function Table({ headers, rows, details, empty = 'لا توجد بيانات مسجلة حتى الآن' }: { headers: string[]; rows: ReactNode[][]; details?: (ReactNode | null)[]; empty?: string }) {
  const loading = useContext(BusyContext);
  const [openRow, setOpenRow] = useState<number | null>(null);
  // A panel with 300 rows is paged like every other list: 25 by default, and the pager sits under the table.
  const pager = usePager(rows);
  const visible = pager.slice;
  const offset = (pager.page - 1) * pager.size;
  useEffect(() => { setOpenRow(null); }, [pager.page, pager.size]);
  return <><div className="table-scroll"><table className="pro-table"><thead><tr>{details && <th className="srv-expand" aria-label="تفاصيل" />}{headers.map((header) => <th key={header}>{header}</th>)}</tr></thead><tbody>{rows.length ? visible.map((row, rowIndex) => {
    const hasDetail = !!details && !!details[offset + rowIndex];
    const open = openRow === rowIndex;
    return <Fragment key={rowIndex}>
      <tr>{details && <td className="srv-expand">{hasDetail && <button type="button" className={open ? 'open' : ''} aria-expanded={open} aria-label={open ? 'إخفاء التفاصيل' : 'عرض التفاصيل'} onClick={() => setOpenRow(open ? null : rowIndex)}><ChevronDown size={14}/></button>}</td>}{row.map((cell: ReactNode, cellIndex: number) => <td key={cellIndex} data-label={headers[cellIndex]}>{cell ?? '—'}</td>)}</tr>
      {hasDetail && open && <tr className="srv-detail"><td className="srv-detail-cell" colSpan={headers.length + 1}>{details[offset + rowIndex]}</td></tr>}
    </Fragment>;
  }) : loading ? <tr><td colSpan={headers.length + (details ? 1 : 0)}><div className="empty-row skeleton-row"><span/><span/><span/><b>جارٍ التحميل…</b></div></td></tr> : <tr><td colSpan={headers.length + (details ? 1 : 0)}><div className="empty-row"><Boxes size={21}/><b>{empty}</b><small>ستظهر البيانات هنا بعد تسجيل أول عملية.</small></div></td></tr>}</tbody></table></div>{rows.length > 0 && <TablePager pager={pager}/>}</>;
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="form-field"><span>{label}</span>{children}</label>;
}
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  // onClose is usually an inline arrow, so it is a new function on every render. Keying the effect on it re-ran the
  // scroll lock each time and each run remembered the lock it had just applied: after a dozen saves the console
  // left body overflow at 'hidden' for good, and the page stopped scrolling with no way back. The ref keeps the
  // effect tied to opening and closing, not to rendering.
  const closeRef = useRef(onClose); closeRef.current = onClose;
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); closeRef.current(); } }; document.addEventListener('keydown', onKey); const previous = document.body.style.overflow; document.body.style.overflow = 'hidden';
    // A refusal is written to the screen's banner, which sits under this dialog: the person saw a form that did
    // nothing instead of the reason. The class lifts that banner above any open dialog.
    document.body.classList.add('modal-open');
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = previous; document.body.classList.remove('modal-open'); }; }, []);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><div className="form-modal" role="dialog" aria-modal="true" aria-label={title}><button type="button" className="modal-close" onClick={onClose} aria-label="إغلاق"><X size={18}/></button><span className="eyebrow">RECORD MANAGEMENT</span><h2>{title}</h2>{children}</div></div>;
}
const STATUS_NAMES: Record<string, string> = {
  active: 'نشط', inactive: 'موقوف', posted: 'مرحّل', received: 'مستلم', delivered: 'تم التسليم',
  approved: 'معتمد', closed: 'مغلق', completed: 'مكتمل', pending: 'قيد الانتظار', draft: 'مسودة',
  cancelled: 'ملغي', void: 'ملغاة', preparing: 'قيد التجهيز', in_transit: 'قيد التوصيل',
};
export function Status({ value }: { value: unknown }) {
  const status = text(value, 'غير محدد');
  const positive = ['posted', 'received', 'delivered', 'active', 'approved', 'closed', 'completed'].includes(status.toLowerCase());
  return <span className={`state ${positive ? 'green' : 'grey'}`}>{STATUS_NAMES[status.toLowerCase()] || status}</span>;
}
export function SelectOptions({ options, value, onChange, placeholder }: { options: { id: string; label: string }[]; value: string; onChange: (value: string) => void; placeholder: string }) {
  return <select value={value} onChange={(event) => onChange(event.target.value)}><option value="">{placeholder}</option>{options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select>;
}

export type IntakeForm = { location: string; variant: string; quantity: string; reason: string };
export function Intake({ table, rows, locations, variants, form, setForm, showCreate, onClose, onSave }: {
  table?: ReactNode; rows: any[]; locations: LocationOption[]; variants: VariantOption[]; form: IntakeForm; setForm: Setter<IntakeForm>; showCreate: boolean; onClose: () => void; onSave: () => void;
}) {
  // The caller's own table when it hands one in (a paged, server-backed one), the plain table otherwise; the fallback
  // used to be the panel rendering itself, which recursed until the screen crashed.
  const Tbl: any = table ? () => table : Table;
  return <>
    <Panel title="مستندات إدخال البضاعة" sub="سجل استلام البضاعة إلى مخازن الشركة مع الاحتفاظ برقم المستند والحركة"><Tbl headers={['رقم المستند','الموقع','الحالة','الأصناف','تاريخ الإنشاء']} rows={rows.map((row) => [<b className="code-text">{text(row.document_no)}</b>, text(row.locations?.name), <Status value={row.status}/>, (row.stock_intake_lines || []).reduce((sum: number, line: any) => sum + Number(line.quantity || 0), 0), date(row.created_at)])}/></Panel>
    {showCreate && <Modal title="إنشاء مستند إدخال بضاعة" onClose={onClose}><div className="form-grid">
      <Field label="المخزن المستلم"><SelectOptions options={locations.map((item) => ({ id: item.id, label: item.name }))} value={form.location} onChange={(location) => setForm((current) => ({ ...current, location }))} placeholder="اختر المخزن"/></Field>
      <Field label="الصنف / المقاس / اللون"><VariantPicker value={form.variant} onChange={(variant) => setForm((current) => ({ ...current, variant }))} placeholder="ابحث بالـ SKU أو الباركود أو اسم الموديل" autoFocus/></Field>
      <Field label="الكمية"><input type="number" min="1" step="1" value={form.quantity} onChange={(event) => setForm((current) => ({ ...current, quantity: event.target.value }))}/></Field>
      <p className="form-hint">رقم المستند بيتولّد تلقائيًا عند الحفظ.</p>
      <Field label="ملاحظات"><textarea value={form.reason} onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))}/></Field>
    </div><p className="form-hint">سيتم ترحيل المستند عبر دالة قاعدة البيانات وتسجيل الحركة في دفتر المخزون.</p><button type="button" className="primary-action" disabled={!form.location || !form.variant || Number(form.quantity) < 1} onClick={onSave}>ترحيل مستند الإدخال <ArrowDownToLine size={16}/></button></Modal>}
  </>;
}

export type StockForm = { location: string; variant: string; quantityDelta: string; reason: string };
export function Stock({ table, rows, locations, variants, form, setForm, showCreate, onClose, onSave }: {
  table?: ReactNode; rows: any[]; locations: LocationOption[]; variants: VariantOption[]; form: StockForm; setForm: Setter<StockForm>; showCreate: boolean; onClose: () => void; onSave: () => void;
}) {
  // The caller's own table when it hands one in (a paged, server-backed one), the plain table otherwise; the fallback
  // used to be the panel rendering itself, which recursed until the screen crashed.
  const Tbl: any = table ? () => table : Table;
  const delta = Number(form.quantityDelta);
  const validDelta = Number.isInteger(delta) && delta !== 0 && form.reason.trim().length >= 3;
  return <>
    <Panel title="أرصدة المخزون" sub="الرصيد الفعلي والمحجوز والمتاح حسب كل متغير وموقع · المتاح = الفعلي − المحجوز، والمتجر بيخصم منه حد الأمان في سياسة المخزون قبل ما يعرض المقاس"><Tbl headers={['الموقع','SKU','الموديل','المقاس / اللون','الرصيد الفعلي','المحجوز','المتاح']} rows={rows.map((row) => [text(row.locations?.name), <b className="code-text">{text(row.variants?.sku)}</b>, text(row.variants?.models?.name), `${text(row.variants?.size)} / ${text(row.variants?.color_name)}`, Number(row.on_hand || 0), Number(row.reserved || 0), <b>{Number(row.available_quantity ?? (Number(row.on_hand || 0) - Number(row.reserved || 0)))}</b>])}/></Panel>
    {showCreate && <Modal title="تسوية مخزون بمستند معتمد" onClose={onClose}><div className="form-grid">
      <Field label="المخزن"><SelectOptions options={locations.map((item) => ({ id: item.id, label: item.name }))} value={form.location} onChange={(location) => setForm((current) => ({ ...current, location }))} placeholder="اختر المخزن"/></Field>
      <Field label="الصنف / المقاس / اللون"><VariantPicker value={form.variant} onChange={(variant) => setForm((current) => ({ ...current, variant }))} placeholder="ابحث بالـ SKU أو الباركود أو اسم الموديل"/></Field>
      <Field label="فرق الكمية (+ إضافة / − خصم)"><input type="number" step="1" value={form.quantityDelta} onChange={(event) => setForm((current) => ({ ...current, quantityDelta: event.target.value }))} placeholder="مثال: 5 أو -2"/></Field>
      
      <Field label="سبب التسوية (إلزامي)"><textarea required value={form.reason} onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))}/></Field>
    </div><p className="form-hint">لا يمكن خصم كمية محجوزة أو إنشاء تسوية بلا سبب. ستُسجل العملية في دفتر المخزون.</p><button type="button" className="primary-action" disabled={!form.location || !form.variant || !validDelta} onClick={onSave}>ترحيل التسوية <Check size={16}/></button></Modal>}
  </>;
}

export type CustomerForm = { name: string; phone: string; governorate: string };
export type TransferForm = { from: string; to: string; variant: string; quantity: string };
export function Transfers({ tableFactory, rows, locations, variants, role, myLocationId, form, setForm, showCreate, onClose, onApprove, onSave, onDispatch, onReceive, onRefuse, onDelete }: {
  tableFactory?: (h: { onApprove: (id: string) => void; onDispatch: (id: string) => void; onReceive: (row: any) => void; onRefuse: (id: string, reason: string) => void; onDelete: (id: string) => void }) => ReactNode; rows: any[]; locations: LocationOption[]; variants: VariantOption[]; role?: string; myLocationId?: string | null; form: TransferForm; setForm: Setter<TransferForm>; showCreate: boolean; onClose: () => void; onApprove: (id: string) => void; onSave: () => void; onDispatch: (id: string) => void; onReceive: (row: any) => void; onRefuse: (id: string, reason: string) => void; onDelete: (id: string) => void;
}) {
  // Same fallback as the other panels: the caller's table when it supplies one, the plain table otherwise.
  const Tbl: any = tableFactory ? () => tableFactory({ onApprove, onDispatch, onReceive, onRefuse, onDelete }) : Table;
  // A transfer that left a branch and was never received leaves the sender short and the receiver waiting. Nothing
  // chases it today, so the screen says it out loud once it is more than three days old.
  const staleTransfers = (rows || []).filter((r: any) => ['dispatched', 'in_transit', 'preparing'].includes(String(r.status)) && r.created_at && Date.now() - new Date(r.created_at).getTime() > 3 * 86400000);
  // A transfer leaves from the account's own place and goes anywhere else. The sender is not a choice: a branch sends
  // from its branch, a stock keeper from the warehouse, and only a company-wide account (which has no place of its own)
  // picks the sender. The online store receives stock but never sends any, so it is offered as a destination only. The
  // database refuses a sender that is not the account's own place, so the form is not the only guard.
  const isBranch = role === 'branch';
  const transferable = locations.filter((item: any) => item.kind !== 'online');
  const ownPlace = myLocationId || null;
  const sourceOptions = ownPlace ? transferable.filter((item: any) => item.id === ownPlace) : transferable;
  const destinationOptions = ownPlace ? locations.filter((item: any) => item.id !== ownPlace) : locations;
  useEffect(() => {
    if (!showCreate || !ownPlace) return;
    if (form.from !== ownPlace) setForm((current) => ({ ...current, from: ownPlace }));
    if (form.to === ownPlace) setForm((current) => ({ ...current, to: '' }));
  }, [showCreate, ownPlace]);
  return <>{staleTransfers.length > 0 && <div className="notice error" role="status">يوجد {staleTransfers.length} تحويل لم يُستلم منذ أكثر من ثلاثة أيام — راجع التحويلات المعلّقة.</div>}<Panel title="التحويلات بين المخازن والفروع" sub="مسار التحويل: مسودة ثم اعتماد ثم إرسال ثم استلام"><Tbl headers={['المستند','من','إلى','الحالة','الأصناف','الإجراءات']} rows={rows.map((row) => {
    const status = String(row.status || '').toLowerCase();
    const receiveLines = (row.transfer_lines || []).map((line: any) => ({ variantId: line.variant_id, quantity: Math.max(0, Number(line.quantity_sent || 0) - Number(line.quantity_received || 0)) })).filter((line: any) => line.quantity > 0);
    return [<b className="code-text">{text(row.document_no)}</b>, text(row.from?.name), text(row.to?.name), <Status value={row.status}/>, (row.transfer_lines || []).length,
      <div className="model-row-actions">{status === 'draft' && <button type="button" className="secondary-action" onClick={() => onApprove(row.id)}>اعتماد</button>}{['approved', 'preparing'].includes(status) && <button type="button" className="secondary-action" onClick={() => onDispatch(row.id)}>إرسال</button>}{['in_transit', 'partially_received'].includes(status) && <button type="button" className="secondary-action" disabled={!receiveLines.length} onClick={() => onReceive({ ...row, receiveLines })}>تسجيل الاستلام</button>}</div>];
  })}/></Panel>
    {showCreate && <Modal title={isBranch ? 'إنشاء تحويل من فرعك' : 'إنشاء تحويل مخزني'} onClose={onClose}><div className="form-grid">{/* The sender is the account's own place, so it is stated rather than offered: a select with one option is a control
    the person cannot use. A company-wide account, which has no place of its own, still chooses. */}
      <Field label="المخزن المرسل">{ownPlace ? <b>{sourceOptions[0]?.name || '—'}</b> : <SelectOptions options={sourceOptions.map((item) => ({ id: item.id, label: item.name }))} value={form.from} onChange={(from) => setForm((current) => ({ ...current, from }))} placeholder="اختر المصدر"/>}</Field><Field label="المخزن المستلم"><SelectOptions options={destinationOptions.map((item) => ({ id: item.id, label: item.name }))} value={form.to} onChange={(to) => setForm((current) => ({ ...current, to }))} placeholder="اختر الوجهة"/></Field><Field label="الصنف"><VariantPicker value={form.variant} onChange={(variant) => setForm((current) => ({ ...current, variant }))} placeholder="ابحث بالـ SKU أو الباركود أو اسم الموديل"/></Field><Field label="الكمية"><input type="number" min="1" value={form.quantity} onChange={(event) => setForm((current) => ({ ...current, quantity: event.target.value }))}/></Field></div><button type="button" className="primary-action" disabled={!form.from || !form.to || form.from === form.to || !form.variant || Number(form.quantity) < 1} onClick={onSave}>حفظ التحويل كمسودة <Truck size={16}/></button></Modal>}
  </>;
}



// The database answers a refused grant with its own code; the screen names the reason instead of printing the code.
const permissionFailure = (message: unknown): string => {
  const code = String(message ?? '');
  if (code.includes('CANNOT_GRANT_UNHELD_PERMISSION')) {
    const key = code.split(':')[1] || '';
    return `ما ينفعش تمنح «${key ? permissionLabel(key) : 'الصلاحية'}» لأنها مش من صلاحياتك أنت. اطلب من سوبر أدمن.`;
  }
  if (code.includes('EMPTY_PERMISSION_SET')) return 'المجموعة لازم تحتوي صلاحية واحدة على الأقل. لو الحساب مش محتاجها، شيل المجموعة كلها.';
  if (code.includes('CANNOT_CHANGE_OWN_ROLE')) return 'ما ينفعش تعدّل صلاحيات حسابك أنت. اطلب من سوبر أدمن.';
  if (code.includes('SUPER_ADMIN_REQUIRED')) return 'الحساب ده أعلى من صلاحيتك؛ التعديل عليه للسوبر أدمن.';
  if (code.includes('ROLE_KEY_EXISTS')) return 'حصل تعارض في اسم المجموعة. أعد المحاولة.';
  if (code.includes('FORBIDDEN')) return 'حسابك ما يملكش صلاحية إدارة الأدوار والصلاحيات.';
  return 'تعذر حفظ التعديل. أعد المحاولة بعد قليل.';
};

// A person can carry a permission set of their own. When they do, that set is the whole answer - the role matrix
// stops applying to them - so this screen shows every key with its state and where it came from, and both ticking
// and unticking take effect. Every write goes through the role functions in the database (create_custom_role,
// set_custom_role_permissions, assign_custom_role): they refuse a permission the caller does not hold himself and
// they write the audit trail. The screen used to insert into roles and role_permission_sets and update
// profiles.custom_role_id itself, so an admin could hand himself a permission he was never granted.
export function AccountPermissions({ db, companyId, employees }: { db: any; companyId: string; employees: any[] }) {
  const [who, setWho] = useState('');
  const [keys, setKeys] = useState<string[]>([]);
  const [state, setState] = useState<Record<string, { allowed: boolean; source: 'role' | 'custom' }>>({});
  const [customRole, setCustomRole] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Switching account empties the previous answer and the new one arrives a moment later, so the screen used to read
  // «0 صلاحية مفعّلة» for a second and look like the account had nothing. Until the new answer is in, it says it is
  // still loading instead of reporting a count it does not have yet.
  const [loading, setLoading] = useState(false);
  const [note, setNote] = useState('');
  const staff = (employees || []).filter((row: any) => row.active && row.role !== 'super_admin');
  const person = staff.find((row: any) => row.id === who);

  useEffect(() => {
    db.from('role_permissions').select('permission').eq('company_id', companyId).then((r: any) => {
      setKeys([...new Set(((r.data || []) as any[]).map((row: any) => String(row.permission)))].sort());
    });
  }, [db, companyId]);

  useEffect(() => {
    setState({}); setCustomRole(null); setNote('');
    if (!person) { setLoading(false); return; }
    let alive = true;
    setLoading(true);
    (async () => {
      try {
        const { data: me } = await db.from('profiles').select('id,role,custom_role_id').eq('id', person.id).maybeSingle();
        if (!alive) return;
        const custom = me?.custom_role_id || null;
        setCustomRole(custom);
        const next: Record<string, { allowed: boolean; source: 'role' | 'custom' }> = {};
        if (custom) {
          const { data } = await db.from('role_permission_sets').select('permission,allowed').eq('role_id', custom);
          for (const row of data || []) next[row.permission] = { allowed: !!row.allowed, source: 'custom' };
        } else {
          const { data } = await db.from('role_permissions').select('permission,allowed').eq('company_id', companyId).eq('role', me?.role);
          for (const row of data || []) next[row.permission] = { allowed: !!row.allowed, source: 'role' };
        }
        if (alive) setState(next);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [db, companyId, who]);

  const startCustom = async () => {
    if (!person) return;
    const permissions = Object.entries(state).filter(([, value]) => value.allowed).map(([permission]) => permission);
    if (!permissions.length) { setNote('دور الحساب مالوش صلاحيات مسجلة، فمفيش حاجة تتحوّل لمجموعة خاصة. راجع مصفوفة صلاحيات الدور الأول.'); return; }
    setBusy(true); setNote('');
    try {
      const key = 'custom_' + String(person.id).replace(/-/g, '').slice(0, 8) + '_' + Date.now().toString(36);
      const { data: role, error } = await db.rpc('create_custom_role', { p_key: key, p_name_ar: 'صلاحيات ' + person.full_name, p_branch_scoped: person.role === 'branch', p_permissions: permissions });
      if (error) throw error;
      const { error: linkError } = await db.rpc('assign_custom_role', { p_user: person.id, p_role: role });
      if (linkError) { setNote('اتعملت المجموعة المخصصة لكن ماتربطتش بالحساب. ' + permissionFailure(linkError.message)); return; }
      // The link is the row on the profile: an RPC that returned no error still has to leave the account on the new
      // role, otherwise the screen says the custom set is active while the account keeps its old one.
      const { row: linked, error: linkReadError } = await readBack(db, 'profiles', { id: person.id }, 'id,custom_role_id');
      if (linkReadError) { setNote('المجموعة المخصصة اتفعّلت، ومش قادرين نتأكد إن الحساب مربوط بيها. ' + UNCONFIRMED); return; }
      if (!linked || String(linked.custom_role_id || '') !== String(role)) { setNote('المجموعة المخصصة اتعملت لكن الحساب مش مربوط بيها. حدّث الصفحة وتحقق قبل إعادة المحاولة.'); return; }
      setCustomRole(String(role));
      setNote('المجموعة المخصصة اتفعّلت لهذا الحساب، والحساب مربوط بيها في الصف. من هنا، التعديلات على الصلاحيات هي اللي بتحكم صلاحياته.');
    } catch (error: any) {
      console.error('[permissions] custom attach failed',error);setNote(permissionFailure(error?.message));
    } finally { setBusy(false); }
  };

  const toggle = async (permission: string) => {
    if (!customRole) { setNote('فعّل مجموعة مخصصة الأول، وبعدها تقدر تعدّل الصلاحيات.'); return; }
    const current = state[permission]?.allowed ?? false;
    const next = Object.entries(state).filter(([key, value]) => value.allowed && key !== permission).map(([key]) => key);
    if (!current) next.push(permission);
    if (!next.length) { setNote('المجموعة لازم تحتوي صلاحية واحدة على الأقل. لو الحساب مش محتاجها، شيل المجموعة كلها.'); return; }
    setBusy(true);
    try {
      const { error } = await db.rpc('set_custom_role_permissions', { p_role: customRole, p_permissions: next });
      if (error) throw error;
      // The tick is drawn from the stored row: a cell that saved nothing used to read as saved until the page reloaded.
      const { row: stored, error: readError } = await readBack(db, 'role_permission_sets', { role_id: customRole, permission }, 'permission,allowed');
      if (readError) throw new Error(UNCONFIRMED);
      if (!stored || Boolean(stored.allowed) !== !current) throw new Error(`الصلاحية ما اتغيّرتش: الصف لسه بيقول ${stored?.allowed ? 'مسموح' : 'ممنوع'}. حدّث الصفحة وتحقق.`);
      setState((prev) => ({ ...prev, [permission]: { allowed: !current, source: 'custom' } }));
    } catch (error: any) {
      console.error('[permissions] permission update failed',error);setNote(permissionFailure(error?.message));
    } finally { setBusy(false); }
  };

  const dropCustom = async () => {
    if (!person || !customRole) return;
    setBusy(true);
    try {
      const { error } = await db.rpc('assign_custom_role', { p_user: person.id, p_role: null });
      if (error) throw error;
      const { row: cleared, error: clearReadError } = await readBack(db, 'profiles', { id: person.id }, 'id,custom_role_id');
      if (clearReadError) throw new Error(UNCONFIRMED);
      if (!cleared || cleared.custom_role_id) throw new Error('المجموعة المخصصة لسه مربوطة بالحساب. حدّث الصفحة وتحقق قبل إعادة المحاولة.');
      setCustomRole(null); setState({}); setNote('اتشالت المجموعة المخصصة، والحساب رجع لمصفوفة دوره زي باقي الحسابات.');
    } catch (error: any) {
      console.error('[permissions] custom detach failed',error);setNote(permissionFailure(error?.message));
    } finally { setBusy(false); }
  };

  const allowedCount = Object.values(state).filter((value) => value.allowed).length;
  // Same picker as the role matrix: one department at a time, so the list is read in sections instead of as one
  // long column of forty permissions.
  const [viewGroup, setViewGroup] = useState<string>(PERMISSION_GROUPS[0] || '');
  return <Panel title="صلاحيات حساب بعينه" sub="اختار الموظف عشان تشوف إيه اللي يقدر يعمله. لو له صلاحيات خاصة، فهي اللي بتتطبق بدل صلاحيات دوره.">
    <div className="form-grid">
      <Field label="الحساب"><SelectOptions options={staff.map((row: any) => ({ id: row.id, label: row.full_name + ' · ' + (ROLE_NAMES[String(row.role)] || row.role) }))} value={who} onChange={setWho} placeholder="اختر الموظف"/></Field>
      <Field label="حالة الصلاحيات"><div className="form-hint" style={{margin:0}}>{person ? (loading ? 'جارٍ تحميل الصلاحيات…' : (customRole ? 'مجموعة مخصصة — ' + allowedCount + ' صلاحية مفعّلة' : 'مصفوفة الدور — ' + allowedCount + ' صلاحية مفعّلة')) : 'اختر حسابًا لعرض صلاحياته'}</div></Field>
    </div>
    {person && <>
      <div className="model-row-actions perm-actions">
        {!customRole && <BusyButton type="button" className="secondary-action" busy={busy} busyLabel="جارٍ التفعيل…" onClick={startCustom}>فعّل مجموعة مخصصة لهذا الحساب</BusyButton>}
        {customRole && <button type="button" className="secondary-action" disabled={busy} onClick={dropCustom}>شيل المجموعة ورجّع صلاحيات الدور</button>}
      </div>
      {note && <p className="form-hint">{note}</p>}
      <div className="permission-filters">
        <label className="form-field"><span>نوع الشغل</span><select value={viewGroup} onChange={e=>setViewGroup(e.target.value)}><option value="">كل الأقسام</option>{PERMISSION_GROUPS.map(group=><option key={group}>{group}</option>)}</select></label>
      </div>
      {loading ? <div className="loading-line"><span/>جارٍ تحميل الصلاحيات…</div> : <div className="table-scroll"><table className="data-table perm-table"><thead><tr><th>مسموح يعمل إيه؟</th><th>الحالة</th><th>جاءت من</th><th></th></tr></thead><tbody>
        {groupedPermissions(keys).filter(item=>!viewGroup||item.group===viewGroup).map(({group,keys: permissionKeys})=><Fragment key={group}><tr className="permission-group"><th colSpan={4}>{group}</th></tr>{permissionKeys.map(permission=>{
          const info=permissionInfo(permission);
          const entry = state[permission] || { allowed: false, source: customRole ? 'custom' as const : 'role' as const };
          return <tr key={permission}>
            <td><div className="permission-meaning"><b>{permissionLabel(permission)}</b><span>{info.meaning}</span>{info.sensitive&&<span className="permission-sensitive">حساسة: {info.sensitive}</span>}</div></td>
            <td><span className={`state ${entry.allowed ? 'green' : 'grey'}`}>{entry.allowed ? 'مفعّل' : 'موقوف'}</span></td>
            <td>{entry.source === 'custom' ? 'مجموعة مخصصة' : 'دور الحساب'}</td>
            {/* A button that is drawn but can never fire is a promise the screen does not keep: before a custom set
                exists these said «فعّل» and did nothing at all. The action that opens one is above the table, so the
                cell says where the value comes from until there is something here to switch. */}
            <td>{customRole
              ? <button type="button" className="secondary-action" disabled={busy} onClick={() => toggle(permission)}>{entry.allowed ? 'أوقف' : 'فعّل'}</button>
              : <span className="form-hint" style={{margin:0}}>من الدور</span>}</td>
          </tr>;
        })}</Fragment>)}
      </tbody></table></div>}
    </>}
  </Panel>;
}

export type ReturnForm = { saleId: string; invoiceNo: string; reason: string; variant: string; quantity: string; docNo: string; lines: Record<string, string> };
export function Returns({ table, rows, form, setForm, showCreate, sales, variants, onClose, onSave, onOpen, db, branchId }: { table?: ReactNode; rows: any[]; form: ReturnForm; setForm: Setter<ReturnForm>; showCreate: boolean; sales: any[]; variants: VariantOption[]; db: any; onClose: () => void; onSave: () => void; onOpen: () => void; branchId?: string | null }) {
  // The caller's own table when it hands one in (a paged, server-backed one), the plain table otherwise; the fallback
  // used to be the panel rendering itself, which recursed until the screen crashed.
  const Tbl: any = table ? () => table : Table;
  const [lines, setLines] = useState<any[]>([]);
  const [saving, setSaving] = useState(false);
  const [slow, setSlow] = useState('');
  const [suggestions, setSuggestions] = useState<any[]>([]);
  // When the last press on the list started: the list is not replaced while a click is in flight.
  const pinnedRef = useRef(0);
  const [found, setFound] = useState('');
  const [mode, setMode] = useState<'return' | 'exchange'>('return');
  const [replacement, setReplacement] = useState<{ variantId: string; quantity: string }[]>([]);
  const [pickVariant, setPickVariant] = useState('');
  const [pickQty, setPickQty] = useState('1');
  const [grossMinor, setGrossMinor] = useState(0);
  // The picked invoice's own row, read by the panel: the list it was handed is the module's rows, which for a
  // server-driven screen is empty - so the sale was always null, the paid share was always taken as the full price,
  // and the screen promised a refund larger than the drawer would pay.
  const [saleRow, setSaleRow] = useState<any>(null);
  const sale = (saleRow && saleRow.id === form.saleId ? saleRow : (sales || []).find((row: any) => row.id === form.saleId)) || null;
  const saleBranch = sale?.branch_id || branchId || null;
  // The day is the branch's own window, not a button somebody has to remember: inside the window returns work,
  // outside it the screen says so. One function decides, so changing the rule later is one edit.
  const [branchWindow, setBranchWindow] = useState<{ start?: string | null; end?: string | null }>({});
  useEffect(() => {
    if (!showCreate || !db || !saleBranch) return;
    db.from('branches').select('shift_start_time,shift_end_time').eq('id', saleBranch).maybeSingle()
      .then((r: any) => setBranchWindow({ start: r?.data?.shift_start_time || null, end: r?.data?.shift_end_time || null }));
  }, [showCreate, db, saleBranch]);
  const withinWindow = () => {
    const start = String(branchWindow.start || '').slice(0, 5);
    const end = String(branchWindow.end || '').slice(0, 5);
    if (!start || !end) return true;
    // The window belongs to the branch, so the clock that decides it is Cairo's: a browser set to another timezone
    // used to open a branch that was shut, or shut one that was open.
    const minutes = cairoMinutesOfDay();
    const toMin = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
    const from = toMin(start); const to = toMin(end);
    return from <= to ? (minutes >= from && minutes <= to) : (minutes >= from || minutes <= to);
  };
  // The day is open when the clock is inside the branch's window and a shift is open for that branch. The window
  // decides first, so a closed window can never be opened by a button; the shift row stays because the database
  // still requires one to post a return.
  const [dayOpen, setDayOpen] = useState<boolean | null>(null);
  useEffect(() => {
    if (!db) return;
    if (!withinWindow()) { setDayOpen(false); return; }
    let alive = true;
    (async () => {
      let query = (db as any).from('cash_shifts').select('id').is('closed_at', null).limit(1);
      if (saleBranch) query = query.eq('branch_id', saleBranch);
      const { data } = await query;
      if (alive) setDayOpen(((data || []) as any[]).length > 0);
    })();
    return () => { alive = false; };
  }, [db, saleBranch, branchWindow.start, branchWindow.end]);


  // The invoice is typed, so it is suggested as it is typed: matching numbers appear under the box and the person
  // picks one. Typing a full number blind and hoping it exists was the wrong way round.
  useEffect(() => {
    if (!showCreate || !db) return;
    const want = String((form as any).invoiceNo || '').trim();
    // Once a row is picked the number in the box is that invoice's own number, and a fresh search for it would put the
    // list back under the cursor - a second click then lands on a different invoice and the choice changes by itself.
    if (want.length < 2 || form.saleId) { setSuggestions([]); return; }
    let alive = true;
    const timer = setTimeout(async () => {
      const { data } = await db.from('sales').select('id,invoice_no,total_minor,paid_minor,occurred_at,customers(name)').ilike('invoice_no', `%${want}%`).order('occurred_at', { ascending: false }).limit(12);
      if (!alive) return;
      // The nearest match first, and a list that does not move under a finger: a list replaced between the press and the
      // release is how a click lands on a different invoice than the one that was read.
      const lower = want.toLowerCase();
      const ranked = (data || []).slice().sort((a: any, b: any) => {
        const ap = String(a.invoice_no || '').toLowerCase().startsWith(lower) ? 0 : 1;
        const bp = String(b.invoice_no || '').toLowerCase().startsWith(lower) ? 0 : 1;
        if (ap !== bp) return ap - bp;
        return String(b.occurred_at || '').localeCompare(String(a.occurred_at || ''));
      }).slice(0, 6);
      if (Date.now() - pinnedRef.current > 400) setSuggestions(ranked);
    }, 220);
    return () => { alive = false; clearTimeout(timer); };
  }, [showCreate, db, (form as any).invoiceNo, form.saleId]);

  useEffect(() => {
    if (!showCreate || !form.saleId) { setLines([]); return; }
    let alive = true;
    (async () => {
      const { data: saleHead } = await db.from('sales').select('id,invoice_no,total_minor,paid_minor,occurred_at,customers(name)').eq('id', form.saleId).maybeSingle();
      if (alive) setSaleRow(saleHead || null);
      const { data: saleLines, error: linesError } = await db.from('sale_lines').select('id,variant_id,quantity,unit_price_minor,variants(sku,models(name))').eq('sale_id', form.saleId).order('id');
      if (linesError) {
        // An empty form over a failed read looks like an invoice with no lines, and the clerk starts typing a return by
        // hand against a sale that has them. Say what happened and stop.
        if (alive) { setLines([]); setFound(`تعذر تحميل أصناف الفاتورة (${linesError.message}). حدّث الصفحة وجرب تاني.`); }
        return;
      }
      const { data: rets, error: returnsError } = await db.from('returns').select('id').eq('original_sale_id', form.saleId);
      if (returnsError) { if (alive) setFound(`تعذر قراءة مرتجعات الفاتورة (${returnsError.message}) — الكميات القابلة للإرجاع غير معروفة. حدّث الصفحة.`); return; }
      const ids = (rets || []).map((row: any) => row.id);
      let returned: any[] = [];
      if (ids.length) { const { data } = await db.from('return_lines').select('variant_id,quantity').in('return_id', ids); returned = data || []; }
      if (!alive) return;
      const used: Record<string, number> = {};
      for (const row of returned) used[row.variant_id] = (used[row.variant_id] || 0) + Number(row.quantity);
      const out: any[] = [];
      for (const line of saleLines || []) {
        const take = Math.min(used[line.variant_id] || 0, Number(line.quantity));
        used[line.variant_id] = Math.max(0, (used[line.variant_id] || 0) - take);
        const remaining = Number(line.quantity) - take;
        if (remaining > 0) out.push({ variantId: line.variant_id, sku: line.variants?.sku || '', name: line.variants?.models?.name || '', remaining, unit: Number(line.unit_price_minor) });
      }
      setGrossMinor((saleLines || []).reduce((sum: number, line: any) => sum + Number(line.quantity) * Number(line.unit_price_minor), 0));
      setLines(out);
    })();
    return () => { alive = false; };
  }, [showCreate, form.saleId]);

  // A sale that was not fully paid refunds the share that was paid, not the ticket price: the ratio is the money paid
  // against the goods' full value, and every refunded line carries it. It is the default the shop asked for, and the
  // screen says it out loud so a smaller figure than the line price is not read as a mistake.
  const ratio = sale && grossMinor > 0 ? Number(sale.paid_minor) / grossMinor : 1;
  const pickedLines = lines.map((line: any) => ({ ...line, qty: Number((form as any).lines?.[line.variantId] || 0) })).filter((line: any) => line.qty > 0);
  const over = pickedLines.some((line: any) => line.qty > line.remaining);
  const refundMinor = pickedLines.reduce((sum: number, line: any) => sum + Math.round(line.unit * ratio) * line.qty, 0);
  const replacementLines = replacement.map((row: any) => {
    const variant = (variants || []).find((v: any) => v.id === row.variantId);
    return { ...row, variant, qty: Number(row.quantity || 0), unit: Number(row.unit || (variant as any)?.price_minor || 0) };
  }).filter((row: any) => row.qty > 0);
  const replacementMinor = replacementLines.reduce((sum: number, row: any) => sum + Math.round(row.unit) * row.qty, 0);
  const differenceMinor = replacementMinor - refundMinor;
  const setLine = (variantId: string, value: string) => setForm((current: any) => ({ ...current, lines: { ...(current.lines || {}), [variantId]: value } }));
  const dropLine = (variantId: string) => setForm((current: any) => { const next = { ...(current.lines || {}) }; delete next[variantId]; return { ...current, lines: next }; });
  const allLines = () => setForm((current: any) => ({ ...current, lines: Object.fromEntries(lines.map((line: any) => [line.variantId, String(line.remaining)])) }));
  const blocked = !form.saleId || pickedLines.length === 0 || over || form.reason.trim().length < 3;

  const printReplacement = () => {
    if (!sale || !replacementLines.length) return;
    const rowsHtml = replacementLines.map((row: any) => '<tr><td>' + (row.variant?.models?.name || '') + ' <small>' + (row.variant?.sku || '') + '</small></td><td>' + row.qty + '</td><td>' + (row.unit / 100).toFixed(2) + '</td><td>' + ((row.unit * row.qty) / 100).toFixed(2) + '</td></tr>').join('');
    const win = window.open('', '_blank', 'width=820,height=900');
    if (!win) return;
    win.document.write('<html dir="rtl"><head><meta charset="utf-8"><title>فاتورة بديلة مُعدّة</title><style>body{font-family:Alexandria,Arial;padding:28px}h1{font-size:20px}img.brand-logo{height:14mm;width:auto;max-width:60mm;display:block;margin-bottom:12px}table{width:100%;border-collapse:collapse;margin-top:14px}th,td{border-bottom:1px solid #ddd;padding:8px;text-align:right;font-size:13px}.label{background:#fdf3e2;border:1px solid #ecd9b6;color:#8a6a2f;padding:10px 14px;border-radius:8px;margin:12px 0;font-weight:600}</style></head><body>'
      + '<img class="brand-logo" src="' + window.location.origin + '/brand/logo-black.png" alt="BIGGEST">'
      + '<h1>فاتورة بديلة مُعدّة — على الفاتورة ' + sale.invoice_no + '</h1>'
      + '<div class="label">مستند مُعدّ وليس فاتورة مرحّلة. لا يوجد بيع مسجل بهذا المستند — يُسجَّل البيع من جهاز الفرع.</div>'
      + '<table><thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>'
      + '<p>قيمة المرتجع: ' + (refundMinor / 100).toFixed(2) + ' ج.م · البديل: ' + (replacementMinor / 100).toFixed(2) + ' ج.م · الفرق: ' + (Math.abs(differenceMinor) / 100).toFixed(2) + ' ج.م ' + (differenceMinor === 0 ? '(لا فرق)' : differenceMinor > 0 ? '(على العميل)' : '(للعميل)') + '</p></body></html>');
    win.document.close();
    win.print();
  };

  const submit = async () => {
    if (saving) return;
    setSaving(true); setSlow('');
    const timer = setTimeout(() => setSlow('لم يصل رد من الخادم بعد. قد يكون المرتجع قد سُجل فعلًا: أعد تحميل الصفحة وتحقق من الجدول قبل المحاولة مرة أخرى.'), 15000);
    try { await Promise.resolve(onSave()); if (mode === 'exchange') setTimeout(printReplacement, 600); } finally { clearTimeout(timer); setSaving(false); }
  };

  return <><Panel title="المرتجعات والاستبدال" sub="مرتجع على فاتورة أصلية، أو استبدال: مرتجع وبديل في نفس الشاشة" tools={<button type="button" className="primary-action" disabled={dayOpen === false} title={dayOpen === false ? 'المرتجعات تُسجَّل داخل مواعيد عمل الفرع فقط' : undefined} onClick={onOpen}>تسجيل مرتجع أو استبدال</button>}><Tbl headers={['رقم المستند','الفرع','الفاتورة الأصلية','السبب','القطع','التاريخ']} rows={rows.map((row) => [<b className="code-text">{text(row.document_no)}</b>, text(row.branches?.name), text(row.original_sale_id), text(row.reason), (row.return_lines || []).reduce((sum: number, line: any) => sum + Number(line.quantity || 0), 0), date(row.created_at)])}/></Panel>
    {dayOpen === false && <div className="notice" role="status">تسجيل المرتجع متاح داخل مواعيد عمل الفرع فقط{branchWindow.start ? ` (من ${String(branchWindow.start).slice(0, 5)} إلى ${String(branchWindow.end).slice(0, 5)})` : ''}. القائمة ظاهرة للقراءة، والزر يفتح من نفسه في الموعد.</div>}
    {showCreate && <Modal title={mode === 'exchange' ? 'استبدال: مرتجع وبديل' : 'تسجيل مرتجع على فاتورة أصلية'} onClose={onClose}>
      <div className="model-row-actions mb-12">
        <button type="button" className={mode === 'return' ? 'primary-action' : 'secondary-action'} onClick={() => setMode('return')}>مرتجع فقط</button>
        <button type="button" className={mode === 'exchange' ? 'primary-action' : 'secondary-action'} onClick={() => setMode('exchange')}>استبدال (مرتجع + بديل)</button>
      </div>
      {mode === 'exchange' && <p className="form-hint">الاستبدال يعني: ترجّع قطع من الفاتورة، وتاخد بدلها قطع تانية في نفس الشاشة، والفرق بين الاتنين يظهر قبل أي تسجيل.</p>}
      <div className="form-grid">
        <Field label="رقم الفاتورة">
          <input value={(form as any).invoiceNo || ''} placeholder="اكتب جزءًا من رقم الفاتورة" onChange={(event) => setForm((current) => ({ ...current, invoiceNo: event.target.value, saleId: '', variant: '', quantity: '1', lines: {} } as any))}/>
        </Field>
        <Field label="الفاتورة المختارة"><div className="form-hint m0">{sale ? `${sale.invoice_no} · ${(Number(sale.total_minor) / 100).toFixed(2)} ج.م · ${date(sale.occurred_at)} · ${sale.customers?.name || 'عميل نقدي'}` : (found || 'لم تُختر فاتورة بعد')}</div></Field>
      </div>
      {suggestions.length > 0 && <div className="model-row-actions" style={{flexWrap: 'wrap'}} onPointerDown={() => { pinnedRef.current = Date.now(); }}>
        {suggestions.map((row: any) => <button type="button" key={row.id} className="secondary-action" onClick={() => { setForm((current) => ({ ...current, saleId: row.id, invoiceNo: row.invoice_no, variant: '', quantity: '1', lines: {} } as any)); setSuggestions([]); setFound('تم العثور على الفاتورة ' + row.invoice_no); }}>{row.invoice_no} · {(Number(row.total_minor) / 100).toFixed(2)} ج.م · {row.customers?.name || 'عميل نقدي'}</button>)}
      </div>}
      <div className="mt-12">
        <table className="pro-table">
          <thead><tr><th>الصنف</th><th>الكود</th><th>متبقٍ</th><th>الحصة المدفوعة للقطعة</th><th>الكمية المرتجعة (اكتبها)</th><th></th></tr></thead>
          <tbody>{lines.map((line: any) => <tr key={line.variantId}>
            <td>{line.name || '—'}</td>
            <td className="code-text">{line.sku}</td>
            <td>{line.remaining}</td>
            <td>{(Math.round(line.unit * ratio) / 100).toFixed(2)}</td>
            <td><input type="number" min="0" max={line.remaining} autoFocus={lines.length === 1} aria-label={`الكمية المرتجعة من ${line.sku || 'الصنف'} — المتاح ${line.remaining}`} value={(form as any).lines?.[line.variantId] ?? ''} onChange={(event) => setLine(line.variantId, event.target.value)}/></td>
            <td><button type="button" className="danger-action" title="إزالة السطر" onClick={() => dropLine(line.variantId)}>×</button></td>
          </tr>)}{!lines.length && <tr><td colSpan={6} className="muted">{form.saleId ? 'لا يوجد متبقٍ للإرجاع في هذه الفاتورة' : 'اختر الفاتورة أولًا'}</td></tr>}</tbody>
        </table>
        <div className="model-row-actions"><button type="button" className="secondary-action" disabled={!lines.length} title={form.saleId && !lines.length ? 'أصناف الفاتورة لسه بتتحمّل، أو مفيش متبقٍ للإرجاع فيها' : 'يرجّع كل المتبقي في كل سطر'} onClick={allLines}>الكل</button>{form.saleId && !lines.length && <span className="form-hint m0">جارٍ تحميل أصناف الفاتورة…</span>}</div>
        <p className="form-hint">«الحصة المدفوعة للقطعة» = اللي اتدفع فعلاً في الفاتورة موزّعًا على القطع. لو الفاتورة مدفوعة جزئيًا، الاسترداد بيتوزّع بنسبة المدفوع من إجمالي الفاتورة، وده الافتراضي — مش غلطة في السعر.</p>
      </div>
      {mode === 'exchange' && <div style={{marginTop: 16, borderTop: '1px solid #eee', paddingTop: 12}}>
        <b>البديل</b>
        <div className="form-grid mt-8">
          <Field label="الصنف البديل"><VariantPicker value={pickVariant} onChange={setPickVariant} placeholder="ابحث بالـ SKU أو اسم الموديل"/></Field>
          <Field label="الكمية"><input type="number" min="1" value={pickQty} onChange={(event) => setPickQty(event.target.value)}/></Field>
        </div>
        <div className="model-row-actions">
          <button type="button" className="secondary-action" disabled={!pickVariant || Number(pickQty) < 1} onClick={async () => {
            // The price of the replacement comes from the variant itself, so the difference is money and not a guess.
            const { data, error: priceError } = await db.from('variants').select('id,price_minor,models(base_price_minor)').eq('id', pickVariant).maybeSingle();
            // A price that did not arrive is not a free item: the line used to be added at zero and the difference the
            // customer pays was wrong by the whole price.
            if (priceError || !data) { setFound(`تعذر قراءة سعر البديل (${priceError?.message || 'الصنف غير موجود'}). ما اتضافش للفاتورة.`); return; }
            const unit = Number((data as any)?.price_minor ?? (data as any)?.models?.base_price_minor ?? 0);
            setReplacement((current) => [...current, { variantId: pickVariant, quantity: pickQty, unit }]);
            setPickVariant(''); setPickQty('1');
          }}>أضف صنفًا للبديل</button>
        </div>
        {replacementLines.length > 0 && <table className="pro-table mt-10">
          <thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th><th></th></tr></thead>
          <tbody>{replacementLines.map((row: any, index: number) => <tr key={row.variantId + index}>
            <td>{row.variant?.models?.name || row.variant?.sku || row.variantId}</td>
            <td>{row.qty}</td>
            <td>{(row.unit / 100).toFixed(2)}</td>
            <td>{((row.unit * row.qty) / 100).toFixed(2)}</td>
            <td><button type="button" className="danger-action" onClick={() => setReplacement((current) => current.filter((_, i) => i !== index))}>×</button></td>
          </tr>)}</tbody>
        </table>}
      </div>}
      {/* One vocabulary: the same return was written five ways at the counters, and the report counted five reasons. The
          list offers the reasons the shop actually uses; «سبب آخر» opens a box to write the one that is not on it. */}
      <Field label="سبب المرتجع">
        <select value={form.reason === '' || !RETURN_REASONS.includes(form.reason as any) ? 'سبب آخر' : form.reason}
          onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value === 'سبب آخر' ? '' : event.target.value }))}>
          {RETURN_REASONS.filter((reason) => reason !== 'سبب آخر').map((reason) => <option key={reason} value={reason}>{reason}</option>)}
          <option value="سبب آخر">سبب آخر</option>
        </select>
      </Field>
      {(form.reason === '' || !RETURN_REASONS.includes(form.reason as any)) && <Field label="اكتب السبب"><input value={form.reason} placeholder="اكتب سبب المرتجع بكلماتك" onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))}/></Field>}
      <p className="form-hint">
        {mode === 'exchange'
          ? 'قيمة المرتجع ' + (refundMinor / 100).toFixed(2) + ' ج.م · البديل ' + (replacementMinor / 100).toFixed(2) + ' ج.م · الفرق ' + (Math.abs(differenceMinor) / 100).toFixed(2) + ' ج.م ' + (differenceMinor === 0 ? '(لا فرق)' : differenceMinor > 0 ? '(على العميل)' : '(للعميل)')
          : (pickedLines.length ? 'القطع المرتجعة ' + pickedLines.reduce((sum: number, line: any) => sum + line.qty, 0) + '، والاسترداد المتوقع ' + (refundMinor / 100).toFixed(2) : 'اختر الفاتورة ثم حدد كمية لكل صنف، أو اضغط «الكل» لإرجاع الفاتورة بالكامل.')}
      </p>
      {slow && <p className="inline-error" role="alert">{slow}</p>}
      {blocked && <p className="form-hint" role="status">{!form.saleId ? 'اختر الفاتورة أولًا من القائمة تحت رقم الفاتورة.' : pickedLines.length === 0 ? 'اكتب الكمية في عمود «الكمية المرتجعة» بجانب الصنف — الرقم اللي في عمود «متبقٍ» هو المتاح للإرجاع، مش الكمية المطلوبة. أو اضغط «الكل».' : over ? 'الكمية أكبر من المتبقي في الفاتورة.' : 'اكتب سبب المرتجع (٣ حروف على الأقل).'}</p>}
      <div className="model-row-actions">
        <button type="button" className="primary-action" disabled={blocked || saving} onClick={submit}>{saving ? 'جارٍ التسجيل…' : (mode === 'exchange' ? 'تسجيل المرتجع وطباعة الفاتورة البديلة' : 'تسجيل المرتجع')} <RefreshCw size={16}/></button>
        {mode === 'exchange' && <button type="button" className="secondary-action" disabled={!replacementLines.length} onClick={printReplacement}>طباعة الفاتورة البديلة</button>}
      </div>
    </Modal>}
  </>;
}

// What each stored role is called in the product. The stored values stay as they are (RLS reads them).
const ROLE_NAMES: Record<string, string> = {
  super_admin: 'سوبر أدمن', admin: 'مدير نظام', branch: 'فرع', stock_keeper: 'مسؤول مخزون', accountant: 'محاسب', cashier: 'كاشير', online_manager: 'مسؤول أونلاين', server_operator: 'مسؤول السيرفر المحلي',
};

export type BranchForm = { code: string; name: string };
export type StaffForm = { email: string; fullName: string; password: string; role: string; branchId: string };

export function Branches({ rows, employees, branches, currentRole, busy, showCreate, form, setForm, staffForm, setStaffForm, onClose, onSave, onInvite, onUpdateBranch }: {
  rows: any[]; employees: any[]; branches: any[]; currentRole: string; busy: boolean; showCreate: boolean; form: BranchForm; setForm: Setter<BranchForm>; staffForm: StaffForm; setStaffForm: Setter<StaffForm>; onClose: () => void; onSave: () => void; onInvite: () => void;
  /** The branch record's own fields. This is the one screen that edits them: the store screen owns the printed lines. */
  onUpdateBranch?: (branch: any, patch: { name: string; active: boolean }) => Promise<void>;
}) {
  // A branch reads the branches screen by design (branches.view is granted to it), but the office owns the record: the
  // edit, the create and the company's staff list are not a branch's to see. The database refuses the write anyway;
  // offering a button that can only fail is the defect.
  const office = ['super_admin', 'admin'].includes(currentRole);
  const [editing, setEditing] = useState<any>(null);
  const [editName, setEditName] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState('');
  function openBranch(row: any) { setEditing(row); setEditName(String(row?.name || '')); setEditActive(Boolean(row?.active)); setEditError(''); }
  async function saveBranch() {
    if (!editing || !onUpdateBranch) return;
    if (editName.trim().length < 2) { setEditError('اكتب اسم الفرع (حرفين على الأقل).'); return; }
    setEditBusy(true); setEditError('');
    try { await onUpdateBranch(editing, { name: editName.trim(), active: editActive }); setEditing(null); }
    catch (reason) { setEditError(reason instanceof Error ? reason.message : 'تعذر حفظ بيانات الفرع.'); }
    finally { setEditBusy(false); }
  }
  return <><Panel title="الفروع" sub="إدارة الفروع النشطة وأكوادها. اسم الفرع وحالته بيتعدلوا من هنا وبس؛ شاشة المتجر بتعدل العنوان والتليفون المطبوعين."><Table headers={onUpdateBranch && office ? ['كود الفرع','اسم الفرع','الحالة','إجراء'] : ['كود الفرع','اسم الفرع','الحالة']} rows={rows.map((row) => [<b className="code-text">{text(row.code)}</b>, row.name, <Status value={row.active ? 'active' : 'inactive'}/>, ...(onUpdateBranch && office ? [<button type="button" className="table-action" onClick={() => openBranch(row)}>تعديل</button>] : [])])}/></Panel>
    {editing && <Modal title={`تعديل الفرع ${editing.code || ''}`} onClose={() => setEditing(null)}>
      {editError && <div className="inline-error" role="alert">{editError}</div>}
      <p className="form-hint">الاسم بيظهر على الإيصالات وتقارير الفرع. إيقاف الفرع بيخفيه من شاشات البيع والتحويل، ومش بيمسح بياناته.</p>
      <div className="form-grid">
        <Field label="اسم الفرع"><input value={editName} onChange={(event) => setEditName(event.target.value)} /></Field>
        <Field label="حالة الفرع"><select value={editActive ? 'active' : 'inactive'} onChange={(event) => setEditActive(event.target.value === 'active')}><option value="active">نشط</option><option value="inactive">موقوف</option></select></Field>
      </div>
      <button type="button" className="primary-action" disabled={editBusy} onClick={() => void saveBranch()}>حفظ بيانات الفرع</button>
    </Modal>}{office && <Panel title="الموظفون والحسابات" sub="يتم إنشاء الحسابات من الإدارة دون إرسال رسائل تفعيل"><Table headers={['اسم الموظف','الدور','الفرع','الحالة']} rows={employees.map((employee) => [employee.full_name, ROLE_NAMES[String(employee.role)] || employee.role, branches.find((branch) => branch.id === employee.branch_id)?.name || '—', <Status value={employee.active ? 'active' : 'inactive'}/>])}/></Panel>}
    {showCreate && <Modal title="إدارة الفروع وحسابات الموظفين" onClose={onClose}><div className="form-grid"><Field label="كود الفرع الجديد"><input value={form.code} onChange={(event) => setForm((current) => ({ ...current, code: event.target.value }))}/></Field><Field label="اسم الفرع الجديد"><input value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}/></Field></div><button type="button" className="secondary-action" disabled={busy || !form.code.trim() || !form.name.trim()} onClick={onSave}>إنشاء الفرع <Plus size={15}/></button><hr/><h3>إنشاء حساب موظف</h3><form onSubmit={(event) => event.preventDefault()}><div className="form-grid"><Field label="الاسم الكامل"><input value={staffForm.fullName} onChange={(event) => setStaffForm((current) => ({ ...current, fullName: event.target.value }))}/></Field><Field label="البريد الإلكتروني"><input type="email" name="username" autoComplete="username" value={staffForm.email} onChange={(event) => setStaffForm((current) => ({ ...current, email: event.target.value }))}/></Field><Field label="كلمة المرور المؤقتة"><input type="password" name="new-password" autoComplete="new-password" minLength={10} value={staffForm.password} onChange={(event) => setStaffForm((current) => ({ ...current, password: event.target.value }))}/></Field><Field label="الدور"><select value={staffForm.role} onChange={(event) => setStaffForm((current) => ({ ...current, role: event.target.value }))}><option value="branch">فرع</option><option value="stock_keeper">مسؤول مخزون</option><option value="online_manager">مسؤول أونلاين</option><option value="admin">مدير نظام</option></select></Field><Field label="الفرع"><SelectOptions options={withoutOnlineBranch(branches).map((branch) => ({ id: branch.id, label: branch.name }))} value={staffForm.branchId} onChange={(branchId) => setStaffForm((current) => ({ ...current, branchId }))} placeholder="اختر الفرع"/></Field></div><p className="form-hint">الدور الأعلى من صلاحية منشئ الحساب يجب أن يُرفض من الخادم. لا يتم إنشاء سوبر أدمن من هذه الشاشة.</p><button type="button" className="primary-action" disabled={busy || !staffForm.fullName.trim() || !staffForm.email.trim() || staffForm.password.length < 10} onClick={onInvite}>إنشاء حساب الموظف <Users size={16}/></button><small className="muted">صلاحية المنشئ الحالية: {currentRole}</small></form></Modal>}
  </>;
}

export type ShiftWindow = { branch: string; start: string; end: string };
/** The branch day's window. One shift a day, so this is the only place a branch's hours are set: the till reads it,
 *  the shift records whether the day started late against it, and a branch with no window simply records nothing. */
export function ShiftWindows({ branches, busy, onSave }: { branches: any[]; busy: boolean; onSave: (branchId: string, start: string | null, end: string | null) => Promise<void> }) {
  const [draft, setDraft] = useState<Record<string, ShiftWindow>>({});
  const row = (b: any): ShiftWindow => draft[b.id] || { branch: b.id, start: (b.shift_start_time || '').slice(0, 5), end: (b.shift_end_time || '').slice(0, 5) };
  const set = (id: string, key: 'start' | 'end', value: string) => setDraft((d) => ({ ...d, [id]: { ...(d[id] || row(branches.find((b) => b.id === id))), [key]: value } }));
  return <Panel title="مواعيد الوردية" sub="بداية ونهاية يوم الفرع. لا تسليم وردية: وردية واحدة في اليوم، والبدء بعد الموعد بأكثر من نصف ساعة يُسجَّل متأخرًا.">
    <div className="table-scroll"><table className="pro-table"><thead><tr><th>الفرع</th><th>بداية اليوم</th><th>نهاية اليوم</th><th/></tr></thead><tbody>
      {branches.map((b) => { const r = row(b); return <tr key={b.id}>
        <td><b>{b.name}</b><small> {b.code}</small></td>
        <td><input type="time" value={r.start} aria-label={`بداية يوم ${b.name}`} onChange={(e) => set(b.id, 'start', e.target.value)} /></td>
        <td><input type="time" value={r.end} aria-label={`نهاية يوم ${b.name}`} onChange={(e) => set(b.id, 'end', e.target.value)} /></td>
        <td><button type="button" className="table-action" disabled={busy} onClick={() => void onSave(b.id, r.start || null, r.end || null)}>حفظ</button>{" "}<button type="button" className="table-action" disabled={busy || (!r.start && !r.end)} onClick={() => { setDraft((d) => ({ ...d, [b.id]: { branch: b.id, start: "", end: "" } })); void onSave(b.id, null, null); }}>مسح</button></td>
      </tr>; })}
    </tbody></table></div>
  </Panel>;
}

export type QuotaForm = { branch: string; variant: string; quantity: string; days: string };
export function Quotas({ table, rows, branches, variants, form, setForm, showCreate, busy, onClose, onSave }: { table?: ReactNode; rows: any[]; branches: any[]; variants: VariantOption[]; form: QuotaForm; setForm: Setter<QuotaForm>; showCreate: boolean; busy: boolean; onClose: () => void; onSave: () => void }) {
  return <><Panel title="حصص البيع دون اتصال" sub="تخصيص كميات محدودة لأجهزة الفروع قبل انقطاع الشبكة">{table ?? <Table headers={['الفرع','الصنف','المخصص','المستهلك','المتبقي','صالح حتى','الإصدار']} rows={rows.map((row) => [text(row.branches?.name), `${text(row.variants?.sku)} · ${text(row.variants?.size)}`, Number(row.allocated || 0), Number(row.consumed || 0), Math.max(0, Number(row.allocated || 0) - Number(row.consumed || 0)), date(row.valid_until), row.version])}/>}</Panel>
    {showCreate && <Modal title="تخصيص حصة فرع" onClose={onClose}><div className="form-grid"><Field label="الفرع"><SelectOptions options={branches.map((branch) => ({ id: branch.id, label: branch.name }))} value={form.branch} onChange={(branch) => setForm((current) => ({ ...current, branch }))} placeholder="اختر الفرع"/></Field><Field label="المتغير"><VariantPicker value={form.variant} onChange={(variant) => setForm((current) => ({ ...current, variant }))} placeholder="ابحث بالـ SKU أو الباركود أو اسم الموديل"/></Field><Field label="الكمية"><input type="number" min="1" value={form.quantity} onChange={(event) => setForm((current) => ({ ...current, quantity: event.target.value }))}/></Field><Field label="مدة الصلاحية بالأيام"><input type="number" min="1" max="30" value={form.days} onChange={(event) => setForm((current) => ({ ...current, days: event.target.value }))}/></Field></div><button type="button" className="primary-action" disabled={busy || !form.branch || !form.variant || Number(form.quantity) < 1} onClick={onSave}>تخصيص الحصة <Boxes size={16}/></button></Modal>}
  </>;
}

export type AttendanceForm = { employee: string; event: string; source: string; reason: string };
export function Attendance({ table, rows, employees, form, setForm, showCreate, onClose, onSave }: { table?: ReactNode; rows: any[]; employees: any[]; form: AttendanceForm; setForm: Setter<AttendanceForm>; showCreate: boolean; db: any; onClose: () => void; onSave: () => void }) {
  return <><Panel title="سجل الحركة" sub="كل حدث حضور وانصراف مسجل، مع مصدر التسجيل والسبب. الأحداث لا تُعدّل ولا تُحذف؛ التصحيح يُضاف كفرق نقاط من «الموظفون والحضور (إدارة)» ← «تصحيح النقاط».">{table ?? <Table headers={['الموظف','الفرع','الحدث','النقاط','مصدر التسجيل','السبب','التاريخ']} rows={rows.map((row) => [text(row.profiles?.full_name || row.employee_id), text(row.branches?.name), row.event_type === 'clock_in' ? 'حضور' : row.event_type === 'clock_out' ? 'انصراف' : text(row.event_type), Number(row.points || 0), text(row.clock_source), text(row.reason), date(row.occurred_at)])}/>}</Panel>
    {showCreate && <Modal title="تسجيل حدث حضور" onClose={onClose}><div className="form-grid"><Field label="الموظف"><SelectOptions options={employees.map((employee) => ({ id: employee.id, label: `${employee.full_name} · ${employee.role}` }))} value={form.employee} onChange={(employee) => setForm((current) => ({ ...current, employee }))} placeholder="اختر الموظف"/></Field><Field label="نوع الحدث"><select value={form.event} onChange={(event) => setForm((current) => ({ ...current, event: event.target.value }))}><option value="clock_in">تسجيل حضور</option><option value="clock_out">تسجيل انصراف</option></select></Field><Field label="مصدر التسجيل"><input value={form.source} onChange={(event) => setForm((current) => ({ ...current, source: event.target.value }))}/></Field><Field label="سبب / ملاحظة"><textarea value={form.reason} onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))}/></Field></div><button type="button" className="primary-action" disabled={!form.employee} onClick={onSave}>تسجيل الحدث <Clock3 size={16}/></button></Modal>}
  </>;
}

export type ExpenseForm = { branch: string; cashbox: string; category: string; amount: string; description: string };
/** The one expense category list: the form only offers these, so reports never split a category again. */
export const EXPENSE_CATEGORIES = ['إيجار', 'كهرباء', 'مياه', 'إنترنت واتصالات', 'صيانة', 'نظافة', 'مستلزمات تغليف', 'شحن وتوصيل', 'إعلانات', 'مرتبات إضافية', 'أخرى'];
export function Finance({ table, rows, branches, cashboxes, form, setForm, showCreate, issue, busy, onClose, onSave }: { table?: ReactNode; rows: any[]; branches: any[]; cashboxes: any[]; form: ExpenseForm; setForm: Setter<ExpenseForm>; showCreate: boolean; issue?: string; busy: boolean; onClose: () => void; onSave: () => void }) {
  // The caller's own table when it hands one in (a paged, server-backed one), the plain table otherwise; the fallback
  // used to be the panel rendering itself, which recursed until the screen crashed.
  const Tbl: any = table ? () => table : Table;
  return <><Panel title="المصروفات والخزائن" sub="سجل المصروفات التشغيلية وتأثيرها على الخزينة عند تحديدها"><Tbl headers={['الفرع','التصنيف','القيمة','البيان','التاريخ']} rows={rows.map((row) => [text(row.branches?.name), row.category, money(row.amount_minor), text(row.description), date(row.created_at)])}/></Panel>
    {showCreate && <Modal title="تسجيل مصروف" onClose={onClose}><div className="form-grid"><Field label="الفرع"><SelectOptions options={branches.map((branch) => ({ id: branch.id, label: branch.name }))} value={form.branch} onChange={(branch) => setForm((current) => ({ ...current, branch, cashbox: '' }))} placeholder="بدون تحديد فرع"/></Field><Field label="الخزينة"><SelectOptions options={cashboxes.filter((box) => !form.branch || box.branch_id === form.branch).map((box) => ({ id: box.id, label: box.name }))} value={form.cashbox} onChange={(cashbox) => setForm((current) => ({ ...current, cashbox }))} placeholder="لا تخصم من خزينة"/></Field><Field label="التصنيف"><select value={form.category} onChange={(event) => setForm((current) => ({ ...current, category: event.target.value }))}><option value="">اختر التصنيف</option>{EXPENSE_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}</select></Field><Field label="القيمة بالجنيه"><input type="number" min="0.01" step="0.01" value={form.amount} onChange={(event) => setForm((current) => ({ ...current, amount: event.target.value }))}/></Field><Field label="البيان"><textarea value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}/></Field></div><p className="form-hint">{(Number(form.amount) <= 0 || !form.category.trim()) ? 'اختر التصنيف وأدخل قيمة أكبر من صفر، ثم سجّل المصروف.' : 'سيُخصم المبلغ من الخزينة المحددة إن اخترت واحدة.'}</p>{issue && <p className="inline-error" role="alert">{issue}</p>}<BusyButton type="button" className="primary-action" busy={busy} busyLabel="جارٍ تسجيل المصروف…" disabled={Number(form.amount) <= 0 || !form.category.trim()} onClick={onSave}>تسجيل المصروف <Wallet size={16}/></BusyButton></Modal>}
  </>;
}

export type PermissionForm = { permission: string; scope: string; reason: string };
export function Permissions({ table, rows, profile, form, setForm, showCreate, onClose, onRequest, onDecision, actions }: { table?: ReactNode; rows: any[]; profile: { role: string }; form: PermissionForm; setForm: Setter<PermissionForm>; showCreate: boolean; onClose: () => void; onRequest: () => void; onDecision: (id: string, approve: boolean) => void; actions: { key: string; label: string }[] }) {
  return <><Panel title="الصلاحيات والتصاريح المؤقتة" sub="طلبات الصلاحية مع سجل الموافقة ومدة الاستخدام">{table ?? <><Table headers={['الصلاحية','النطاق','الحالة','السبب','مقدم الطلب','المعتمد','الاستخدامات المتبقية','تنتهي']} rows={rows.map((row) => [permissionLabel(row.permission), row.scope, <Status value={row.status}/>, text(row.reason), text(row.requester?.full_name), text(row.approver?.full_name), row.remaining_uses, date(row.expires_at)])}/>{rows.filter((row) => row.status === 'pending').map((row) => <div className="model-row-actions" key={row.id}><span>{row.permission} · {row.requester?.full_name}</span><button type="button" className="secondary-action" onClick={() => onDecision(row.id, true)}>موافقة</button><button type="button" className="secondary-action" onClick={() => onDecision(row.id, false)}>رفض</button></div>)}</>}</Panel>
    {showCreate && <Modal title="طلب تصريح مؤقت" onClose={onClose}><div className="form-grid"><Field label="الصلاحية"><select value={form.permission} onChange={(event) => setForm((current) => ({ ...current, permission: event.target.value }))}><option value="">اختر الصلاحية…</option><option value="settings.change">تعديل الإعدادات</option>{actions.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}</select></Field><Field label="النطاق"><select value={form.scope} onChange={(event) => setForm((current) => ({ ...current, scope: event.target.value }))}><option value="company">الشركة</option><option value="branch">الفرع</option></select></Field><Field label="سبب الطلب"><textarea value={form.reason} onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))}/></Field></div><button type="button" className="primary-action" disabled={!form.reason.trim()} onClick={onRequest}>إرسال الطلب <ShieldCheck size={16}/></button></Modal>}
  </>;
}


/** A branch asks for one named permission; the admin answers it on the same table. */
export function PermissionRequest({ db, profile }: { db: any; profile: any }) {
  const [permission, setPermission] = useState('');
  // The scope is the account's, never a choice on the form: a branch request is always its own branch.
  const scope = profile?.role === 'branch' ? 'branch' : 'company';
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [mine, setMine] = useState<any[] | null>(null);
  // The request must name an action the company's own governance table knows; that table is the catalogue.
  const [actions, setActions] = useState<{ key: string; description: string; level: string }[] | null>(null);
  useEffect(() => {
    if (!db) return;
    db.from('sensitive_actions').select('action_key,description,level').order('action_key')
      .then((r: any) => setActions((r.data || []).map((row: any) => ({ key: row.action_key, description: row.description || '', level: row.level }))));
  }, [db]);
  const groups = actions
    ? [{ group: 'الصلاحيات المتاحة للطلب', keys: actions.filter((a) => a.level !== 'super_admin').map((a) => a.key) }]
    : [];
  const load = () => {
    if (!db || !profile?.id) return;
    db.from('permission_grants').select('id,permission,scope,status,reason,created_at,expires_at,remaining_uses').eq('requested_by', profile.id).order('created_at', { ascending: false }).limit(30)
      .then((r: any) => setMine(r.data || []));
  };
  useEffect(load, [db, profile?.id]);
  const submit = async () => {
    setError(''); setNote('');
    if (!permission) { setError('اختر الصلاحية المطلوبة أولًا.'); return; }
    if (reason.trim().length < 8) { setError('اكتب سببًا واضحًا (8 أحرف على الأقل) حتى يفهم المدير لماذا تحتاجها.'); return; }
    setBusy(true);
    const { data: grantId, error: err } = await db.rpc('request_permission', { p_permission: permission, p_scope: scope, p_reason: reason.trim() });
    if (err) { setBusy(false); setError(err.message || 'تعذر إرسال الطلب.'); return; }
    const { row: request, error: readError } = await readBack(db, 'permission_grants', { id: String(grantId ?? '') }, 'id,permission,status');
    setBusy(false);
    if (readError) { setError(UNCONFIRMED); return; }
    if (!request) { setError('الطلب مش موجود بعد الإرسال. ' + MISSING_ROW); return; }
    if (request.status !== 'pending') { setError(`الطلب اتحفظ بحالة «${request.status}» مش «مستني». حدّث الصفحة وتحقق.`); return; }
    setNote(`تم إرسال الطلب، وهو مستني موافقة المدير. سيظهر في شاشة الصلاحيات والموافقات.`);
    setPermission(''); setReason('');
    load();
  };
  // An expired request sat in the list with no way to ask again, so the person had to remember the permission and
  // retype the reason. A renewal is the same request through the same function: the manager still decides it.
  const renew = async (row: any) => {
    setError(''); setNote('');
    setBusy(true);
    const { data: grantId, error: err } = await db.rpc('request_permission', { p_permission: row.permission, p_scope: row.scope, p_reason: renewReason(row.reason) });
    if (err) { setBusy(false); setError(err.message || 'تعذر تجديد الطلب.'); return; }
    const { row: fresh, error: readError } = await readBack(db, 'permission_grants', { id: String(grantId ?? '') }, 'id,permission,status');
    setBusy(false);
    if (readError) { setError(UNCONFIRMED); return; }
    if (!fresh) { setError('الطلب الجديد مش موجود بعد الإرسال. ' + MISSING_ROW); return; }
    if (fresh.status !== 'pending') { setError(`الطلب اتسجل بحالة «${fresh.status}» مش «مستني». حدّث الصفحة وتحقق.`); return; }
    setNote(`تم تجديد طلب «${permissionLabel(row.permission)}»، وهو مستني موافقة المدير من جديد.`);
    load();
  };
  const statusLabel: Record<string, string> = { pending: 'مستنية موافقة المدير', approved: 'المدير وافق عليها', rejected: 'المدير رفضها', used: 'استخدمتها وخلصت', expired: 'انتهت مدتها' };
  return <div className="perm-page">
    <section className="perm-card">
      <header className="perm-card-head"><div><h2>طلب صلاحية</h2><p>اختار الصلاحية اللي محتاجها واكتب سببها بكلامك. المدير بيشوف الطلب ويرد عليه.</p></div></header>
      {note && <div className="notice success" role="status">{note}</div>}
      {error && <div className="notice error" role="alert">{error}</div>}
      <div className="perm-form">
        <label className="perm-field"><span>الصلاحية اللي محتاجها</span>
          <select value={permission} onChange={(e) => setPermission(e.target.value)}>
            <option value="">اختار من القائمة</option>
            {groups.map((group) => <optgroup key={group.group} label={group.group}>
              {group.keys.map((key) => { const info = actions?.find((a) => a.key === key); return <option key={key} value={key}>{info?.description || permissionLabel(key)}</option>; })}
            </optgroup>)}
          </select>
        </label>
        <label className="perm-field perm-field-wide"><span>ليه محتاجها؟</span>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="مثال: محتاج أعدّل صنف على فاتورة اتقفلت عشان الكمية كانت غلط."/>
        </label>
      </div>
      <footer className="perm-card-foot"><button type="button" className="primary-action" disabled={busy || !permission} onClick={() => void submit()}>إرسال الطلب <ShieldCheck size={16}/></button></footer>
    </section>

    <section className="perm-card">
      <header className="perm-card-head"><div><h2>طلباتي</h2><p>كل طلب بعتّه، والمدير رد عليه ولا لسه.</p></div><small className="perm-count">{mine ? mine.length : '—'} طلب</small></header>
      {mine === null && <div className="loading-line"><span/>جارٍ التحميل…</div>}
      {mine && !mine.length && <p className="form-hint">لم ترسل أي طلب بعد. اطلب من النموذج بالأعلى.</p>}
      {mine && mine.length > 0 && <div className="table-scroll"><table className="srv-table perm-table"><thead><tr><th>الصلاحية</th><th>النطاق</th><th>الحالة</th><th className="perm-reason-col">السبب</th><th className="perm-date-col">التاريخ</th><th>إجراء</th></tr></thead><tbody>
        {mine.map((row) => <tr key={row.id}>
          <td><b>{permissionLabel(row.permission)}</b></td>
          <td>{row.scope === 'company' ? 'الشركة' : 'فرعي'}</td>
          <td><Status value={row.status}/> <small>{statusLabel[row.status] || ''}</small></td>
          <td className="perm-reason-col">{row.reason || '—'}</td>
          <td className="perm-date-col">{date(row.created_at)}</td>
          <td>{canRenewGrant(row.status) ? <button type="button" className="secondary-action" disabled={busy} onClick={() => void renew(row)}>جدّد الطلب</button> : '—'}</td>
        </tr>)}
      </tbody></table></div>}
    </section>
  </div>;
}
