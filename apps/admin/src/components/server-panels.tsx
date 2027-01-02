'use client';

import { scopedAttendanceFilters, attendanceScope, type AttendanceProfile } from '@/lib/attendance-scope';
import { heldBackBySafety, sellableOnline } from '@/lib/availability';
import { permissionLabel, permissionInfo } from '@/lib/permission-labels';
import { isOnlineBranch } from '@/lib/branches';
import { branchCustomerBase, fetchBranchCustomerIds, locationScopeFilter } from '@/lib/branch-scope';
import { friendlyDbError } from '@/lib/errors';
import { canonicalReturnReason } from '@/lib/return-reasons';
import { maskCustomerPhone, seesCustomerPhone } from '@/lib/customer-privacy';
import PromptModal from './prompt-modal';
import { useEffect, useRef, useState } from 'react';
import { CollapsibleBox } from './collapsible';
import {BusyButton} from './busy-button';
import { Copy, Plus, Search, Users, X } from 'lucide-react';
import ServerTable, { Col, FilterDef } from './data-table';
import { Field, Modal, Panel } from './dashboard-panels';
import VariantPicker from './variant-picker';
import { normalizeEgypt } from '@/lib/phone';
import { customerProblem, customerPatch, customerNotStored } from '@/lib/customer-edit';
import { readBack, MISSING_ROW, UNCONFIRMED } from '@/lib/read-back';
import { foldArabic, fetchAllPages } from '@/lib/table-utils';
import { printTransferNote } from '@/lib/transfer-note';
import { transferActions } from '@/lib/transfer-actions';
import { printInvoice, type Invoice } from '@/lib/invoice-document';
import { fmt, fmtMoney, fmtDateTime } from '@/lib/format';
import { countLinesText, shelfVerdict } from '@/lib/stock-counts';

const money = (minor: unknown) => fmtMoney(minor);
const when = (v: unknown) => fmtDateTime(v);
const dash = (v: unknown) => v == null || v === '' ? '—' : String(v);
const ADMIN_ROLES = ['super_admin', 'admin'];

/* ------------------------------------------------------------------ Sales */
export function SalesPanel({ db, companyId, role, branchId, onVoided }: { db: any; companyId: string; role: string; branchId?: string | null; onVoided?: () => void }) {
  const [branches, setBranches] = useState<{ value: string; label: string; online?: boolean }[]>([]);
  // The return window the office set, printed on both papers from that one setting instead of a number in the code.
  const [returnWindowDays, setReturnWindowDays] = useState<number | null>(null);
  // One design for every branch: the office edits it once and every till and every invoice follows it.
  const [receiptDesign, setReceiptDesign] = useState<any>(null);
  useEffect(() => { db.rpc('receipt_design').then((r: any) => { const raw = r?.data; try { setReceiptDesign(raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : null); } catch { setReceiptDesign(null); } }).catch(() => setReceiptDesign(null)); }, [db]);
  useEffect(() => { db.rpc('get_setting', { p_key: 'returns.window_days' }).then((r: any) => { const n = Number(r?.data); setReturnWindowDays(Number.isFinite(n) && n >= 0 ? n : 14); }).catch(() => setReturnWindowDays(null)); }, [db]);

  const [open, setOpen] = useState<any>(null);
  // A void is a manager's correction: the server checks the same roles and sales.return, this only decides what is offered.
  const canVoid = ['super_admin', 'admin', 'branch'].includes(role);
  const [printNote, setPrintNote] = useState('');
  // The company's reprint cap: the paper is produced only if the counter says this invoice is still within it.
  async function printGuarded(row: any, kind: 'a4' | 'receipt') {
    setPrintNote('');
    const res = await db.rpc('record_sale_print', { p_sale: row.id, p_kind: kind });
    if (res.error) { setPrintNote('تعذر تسجيل الطباعة — حاول مرة أخرى.'); return; }
    if (res.data?.allowed === false) {
      setPrintNote(`الفاتورة دي اتطبعت ${res.data.printed} مرة، والحد المسموح ${res.data.limit}. لو محتاج نسخة تانية كلّم مدير النظام.`);
      return;
    }
    printInvoice({ ...invoiceFrom(row), returnWindowDays }, undefined, kind, receiptDesign);
  }
  // A printed invoice is recorded like every other document: the log says who printed it, when, and whether this copy is
  // the first or a repeat, so a reprint can be told apart from the original.
  const [invoicePrints, setInvoicePrints] = useState<{ invoice: number; receipt: number }>({ invoice: 0, receipt: 0 });
  const printWithCap = async (kind: 'a4' | 'receipt') => {
    if (!open) return;
    const printKind = kind === 'a4' ? 'invoice' : 'receipt';
    await db.rpc('log_print', { p_kind: printKind, p_reference: String(open.id), p_meta: { invoice_no: open.invoice_no, total_minor: open.total_minor, format: kind } });
    const { data } = await db.rpc('print_count', { p_kind: printKind, p_reference: String(open.id) });
    if (typeof data === 'number') setInvoicePrints((n) => ({ ...n, [printKind]: data }));
    printGuarded(open, kind);
  };
  const [voidReason, setVoidReason] = useState('');
  const [voidBusy, setVoidBusy] = useState(false);
  const [voidError, setVoidError] = useState('');
  useEffect(() => { db.from('branches').select('id,name,code,kind').eq('company_id', companyId).eq('active', true).order('name').then((r: any) => setBranches((r.data || []).map((b: any) => ({ value: b.id, label: b.name, online: isOnlineBranch(b) })))); }, [db, companyId]);
  // A branch account reads its own branch's invoices and nothing else: the query is narrowed to the account's
  // branch, and the branch picker is not offered at all, so another branch is not even listed.
  const scoped = role === 'branch' && !!branchId;
  const filters: FilterDef[] = [
    ...(scoped ? [] : [{ key: 'branch', label: 'الفرع', kind: 'select', column: 'branch_id', options: branches } as FilterDef]),
    { key: 'status', label: 'الحالة', kind: 'select', column: 'status', options: [{ value: 'posted', label: 'مرحّلة' }, { value: 'void', label: 'ملغاة' }] },
    { key: 'from', label: 'من تاريخ', kind: 'date_from', column: 'occurred_at' },
    { key: 'to', label: 'إلى تاريخ', kind: 'date_to', column: 'occurred_at' },
  ];
  const columns: Col[] = [
    { key: 'no', header: 'رقم الفاتورة', sort: 'invoice_no', render: (r) => <b className="code-text">{r.invoice_no}</b>, exportValue: (r) => r.invoice_no },
    { key: 'branch', header: 'الفرع', render: (r) => dash(r.branches?.name), exportValue: (r) => r.branches?.name },
    { key: 'cust', header: 'العميل', render: (r) => dash(r.customers?.name), exportValue: (r) => r.customers?.name },
    { key: 'qty', header: 'القطع', render: (r) => (r.sale_lines || []).reduce((n: number, l: any) => n + Number(l.quantity || 0), 0), exportValue: (r) => (r.sale_lines || []).reduce((n: number, l: any) => n + Number(l.quantity || 0), 0) },
    { key: 'total', header: 'الإجمالي', sort: 'total_minor', render: (r) => <b>{money(r.total_minor)}</b>, exportValue: (r) => Number(r.total_minor) / 100 },
    { key: 'paid', header: 'المدفوع', sort: 'paid_minor', render: (r) => money(r.paid_minor), exportValue: (r) => Number(r.paid_minor) / 100 },
    { key: 'status', header: 'الحالة', sort: 'status', render: (r) => <span className={`state ${r.status === 'posted' ? 'green' : 'grey'}`}>{r.status === 'posted' ? 'مرحّلة' : r.status === 'void' ? 'ملغاة' : r.status}</span>, exportValue: (r) => r.status },
    { key: 'date', header: 'التاريخ', sort: 'occurred_at', render: (r) => when(r.occurred_at), exportValue: (r) => r.occurred_at },
    { key: 'print', header: 'طباعة', render: (r) => <span className="model-row-actions" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="secondary-action" title={`طباعة ${r.invoice_no} على A4`} onClick={() => printGuarded(r, 'a4')}>A4</button>
        <button type="button" className="secondary-action" title={`طباعة ${r.invoice_no} على رول 80 مم`} onClick={() => printGuarded(r, 'receipt')}>إيصال</button>
      </span> },
  ];
  return (
    <>
      <Panel title="فواتير المبيعات" sub="الفواتير المرحّلة من نقاط البيع (دون فواتير التدريب). الفاتورة المرحّلة لا تُعدَّل؛ التصحيح يتم عبر المرتجعات.">
        <ServerTable db={db} table="sales" select="id,invoice_no,total_minor,paid_minor,discount_minor,status,occurred_at,device_id,cashier_id,cashier_name,branches(name,code,address,phone),customers(name,phone_last4),sale_payments(method,amount_minor),sale_lines(quantity,unit_price_minor,discount_minor,compare_at_minor,product_name,color_name,size_label,variants(sku,size,color_name,models(name)))"
          base={scoped ? [['company_id', 'eq', companyId], ['branch_id', 'eq', String(branchId)]] : [['company_id', 'eq', companyId]]} columns={columns} filters={filters} searchColumns={['invoice_no']} searchPlaceholder="رقم الفاتورة…"
          defaultSort={{ column: 'occurred_at', asc: false }} onRowClick={setOpen} exportName="sales" canExport={ADMIN_ROLES.includes(role) || role === 'branch'} emptyTitle="لا توجد فواتير" emptyHint="ستظهر الفواتير هنا بعد مزامنة نقاط البيع." />
      </Panel>
      {open && (
        <Modal title={`فاتورة ${open.invoice_no}`} onClose={() => setOpen(null)}>
          <dl className="kv"><dt>الفرع</dt><dd>{dash(open.branches?.name)}</dd><dt>العميل</dt><dd>{dash(open.customers?.name)}</dd><dt>التاريخ</dt><dd>{when(open.occurred_at)}</dd><dt>الخصم</dt><dd>{money(open.discount_minor)}</dd><dt>الإجمالي</dt><dd><b>{money(open.total_minor)}</b></dd><dt>المدفوع</dt><dd>{money(open.paid_minor)}</dd></dl>
          <div className="table-scroll srv-table"><table className="pro-table"><thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th></tr></thead><tbody>
            {(open.sale_lines || []).map((l: any, i: number) => <tr key={i}><td data-label="الصنف">{l.variants?.models?.name} <span className="code-text">{l.variants?.sku}</span><br /><small>{l.variants?.color_name} · {l.variants?.size}</small></td><td data-label="الكمية">{l.quantity}</td><td data-label="السعر">{money(l.unit_price_minor)}</td></tr>)}
          </tbody></table></div>
          <div className="model-row-actions print-actions" style={{ marginTop: 10 }}>
            <button type="button" className="primary-action" onClick={() => void printWithCap('a4')}>{invoicePrints.invoice > 0 ? 'إعادة طباعة A4' : 'طباعة A4'}</button>
            <button type="button" className="secondary-action" onClick={() => void printWithCap('receipt')}>{invoicePrints.receipt > 0 ? 'إعادة طباعة إيصال' : 'طباعة إيصال'}</button>
            {(invoicePrints.invoice > 0 || invoicePrints.receipt > 0) && <span className="print-count">طُبعت {invoicePrints.invoice + invoicePrints.receipt} مرة</span>}
            {canVoid && open.status !== 'void' && <>
              <input value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="سبب الإلغاء" style={{ minWidth: 220 }} />
              <button type="button" className="secondary-action" disabled={voidBusy} aria-busy={voidBusy || undefined} onClick={async () => {
                if (voidBusy) return;
                if (!confirm(`إلغاء الفاتورة ${open.invoice_no}؟ سيرجع المخزون وتُصحح الخزنة، والفاتورة تبقى في السجل ملغاة.`)) return;
                setVoidBusy(true);
                const res = await db.rpc('void_sale', { p_sale: open.id, p_reason: voidReason.trim() || null });
                setVoidBusy(false);
                if (res.error) { setVoidError(String(res.error.message || res.error)); return; }
                setVoidError('');
                setVoidReason('');
                setOpen(null);
                if (typeof onVoided === 'function') onVoided();
              }}>{voidBusy ? 'جارٍ إلغاء الفاتورة…' : 'إلغاء الفاتورة'}</button>
            </>}
            {open.status === 'void' && <span className="state grey">ملغاة</span>}
          </div>
          {voidError && <div className="inline-error mt-8" role="alert">{voidError}</div>}
          {printNote && <div className="inline-error mt-8" role="alert">{printNote}</div>}
        </Modal>
      )}
    </>
  );
}

/** Map a sales row (with its lines) to the invoice document. */
const PAYMENT_LABEL: Record<string, string> = { cash: 'نقدي', card: 'بطاقة', instapay: 'InstaPay', wallet: 'محفظة', other: 'أخرى' };
function invoiceFrom(row: any): Invoice {
  const lines: any[] = (row.sale_lines || []).map((l: any) => ({ name: l.product_name ?? l.variants?.models?.name, sku: l.variants?.sku, size: l.size_label ?? l.variants?.size, color: l.color_name ?? l.variants?.color_name, quantity: l.quantity, unitPriceMinor: l.unit_price_minor, discountMinor: l.discount_minor, compareAtMinor: l.compare_at_minor == null ? null : Number(l.compare_at_minor) }));
  const subtotal = lines.reduce((n: number, l: any) => n + Number(l.unitPriceMinor || 0) * Number(l.quantity || 0), 0);
  const methods = [...new Set((row.sale_payments || []).map((p: any) => PAYMENT_LABEL[p.method] || p.method).filter(Boolean))] as string[];
  return { invoiceNo: row.invoice_no, at: row.occurred_at, branch: row.branches?.name || row.branches?.code || null, customer: row.customers?.name, phoneLast4: row.customers?.phone_last4,
    // The branch of the sale carries its own address and phone (0254); an unfilled one leaves both lines off the paper.
    branchAddress: row.branches?.address || null, branchPhone: row.branches?.phone || null, paymentMethod: methods.length ? methods.join(' + ') : null, cashier: row.cashier_name || null,
    subtotalMinor: subtotal, discountMinor: Number(row.discount_minor || 0), totalMinor: Number(row.total_minor || 0), paidMinor: Number(row.paid_minor || 0), lines };
}

/* -------------------------------------------------------------- Customers */
function Duplicates({ db, onClose, onMerged }: { db: any; onClose: () => void; onMerged: () => void }) {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [keep, setKeep] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setLoading(true); setError('');
    const { data, error: e } = await db.rpc('find_duplicate_customers');
    if (e) setError(friendlyDbError(e.message)); else setRows(data || []);
    setLoading(false);
  };
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const groups: Record<string, any[]> = rows.reduce((acc: Record<string, any[]>, r: any) => { (acc[r.group_key] ||= []).push(r); return acc; }, {} as Record<string, any[]>);

  async function merge(groupKey: string) {
    const list = groups[groupKey]; const survivor = keep[groupKey];
    if (!survivor) { setError('اختر السجل الذي سيبقى أولًا.'); return; }
    if (reason.trim().length < 5) { setError('اكتب سبب الدمج (٥ أحرف على الأقل).'); return; }
    if (!window.confirm('سيُدمج التكرار في السجل المختار. الفواتير المرحّلة تبقى كما هي (لا تُعدَّل)، والطلبات تُنقل. متابعة؟')) return;
    setBusy(true); setError('');
    for (const r of list.filter((x: any) => x.customer_id !== survivor)) {
      const { error: e } = await db.rpc('merge_customers', { p_keep: survivor, p_drop: r.customer_id, p_reason: reason.trim() });
      if (e) { setError(friendlyDbError(e.message)); setBusy(false); return; }
    }
    setBusy(false); onMerged(); await load();
  }

  // A failed read is not a clean book: when the call errored the panel says so and shows no empty state. It used to
  // print «لا توجد تكرارات — قاعدة العملاء نظيفة» under the error, which reads as an answer when nothing was read.
  return (
    <Modal title="كشف العملاء المكررين" onClose={onClose}>
      <p className="form-hint">يُعدّ العميلان مكررين إذا تطابق آخر ١٠ أرقام من الهاتف، أو تطابق الاسم مع آخر ٤ أرقام. الدمج لا يحذف شيئًا ويُسجَّل في سجل النشاط.</p>
      {error && <div className="inline-error" role="alert">{error}</div>}
      {loading ? <div className="loading-line"><span />جارٍ الفحص…</div> : error ? null : Object.keys(groups).length === 0 ? <div className="empty-row"><b>لا توجد تكرارات</b><small>قاعدة العملاء نظيفة.</small></div> : (
        <>
          <label className="form-field"><span>سبب الدمج</span><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثال: نفس العميل سجّل برقمين" /></label>
          {Object.entries(groups).map(([k, list]) => (
            <div key={k} className="dup-group">
              {list.map((r: any) => (
                <label key={r.customer_id} className={`dup-row ${keep[k] === r.customer_id ? 'chosen' : ''}`}>
                  <input type="radio" name={k} checked={keep[k] === r.customer_id} onChange={() => setKeep((p) => ({ ...p, [k]: r.customer_id }))} />
                  <span><b>{r.name}</b> <span dir="ltr" className="code-text">{maskCustomerPhone(r.phone_normalized)}</span><small>{dash(r.governorate)} · {Number(r.online_orders)} طلب · {Number(r.sales)} فاتورة · {when(r.created_at)}</small></span>
                </label>
              ))}
              <button type="button" className="table-action" disabled={busy || !keep[k]} onClick={() => merge(k)}><Copy size={13} /> دمج في السجل المختار</button>
            </div>
          ))}
        </>
      )}
    </Modal>
  );
}

export function CustomersPanel({ db, companyId, role, branchId }: { db: any; companyId: string; role: string; branchId?: string | null }) {
  const [refresh, setRefresh] = useState(0);
  // A branch account reads the customers it actually served, not the company's whole book: the table carries no
  // branch of its own, so the branch's customers come from its sales. Until that list has answered the table is not
  // asked anything, and it says «جارٍ التحميل…» instead of showing an empty answer as «لا يوجد عملاء».
  const scopedToBranch = role === 'branch' && Boolean(branchId);
  const [branchCustomerIds, setBranchCustomerIds] = useState<string[] | null>(scopedToBranch ? null : []);
  const [scopeError, setScopeError] = useState('');
  useEffect(() => {
    if (!scopedToBranch || !branchId) { setBranchCustomerIds([]); return; }
    let cancelled = false;
    setBranchCustomerIds(null);
    setScopeError('');
    void (async () => {
      try {
        const ids = await fetchBranchCustomerIds(db, companyId, branchId);
        if (!cancelled) setBranchCustomerIds(ids);
      } catch (failure: any) {
        if (!cancelled) { setScopeError(friendlyDbError(failure?.message || '') || 'تعذر تحديد عملاء الفرع.'); setBranchCustomerIds([]); }
      }
    })();
    return () => { cancelled = true; };
  }, [db, companyId, branchId, scopedToBranch]);
  const [create, setCreate] = useState(false);
  const [dups, setDups] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', governorate: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canManage = ['super_admin', 'admin'].includes(role);
  // A customer could be added and never corrected: a phone typed wrong stayed wrong for ever, and the row did not
  // even open. The row opens this form now, and the save reads the row back before it says «تم».
  const [editing, setEditing] = useState<any>(null);
  const [editForm, setEditForm] = useState({ name: '', phone: '', governorate: '' });
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState('');

  async function save() {
    const phone = normalizeEgypt(form.phone);
    if (phone.length < 12 || form.name.trim().length < 2) { setError('تحقق من الاسم ورقم الهاتف (١٠ أرقام على الأقل بعد الصفر).'); return; }
    setBusy(true); setError('');
    // The number is not a column this screen may read; the database answers "is it taken?" by role.
    const exists = await db.rpc('customer_lookup_by_phone', { p_phone: phone });
    const taken = Array.isArray(exists.data) ? exists.data[0] : null;
    if (taken) { setError(`هذا الرقم مسجل بالفعل باسم «${taken.name}».`); setBusy(false); return; }
    // The insert answers with the row it wrote: a customer who is not in the row did not get saved, and closing the
    // form over that leaves the clerk believing the customer exists.
    const { data: created, error: e } = await db.from('customers').insert({ company_id: companyId, name: form.name.trim(), phone_normalized: phone, phone_last4: phone.slice(-4), governorate: form.governorate.trim() || null, source: 'admin' }).select('id,name,phone_last4').single();
    setBusy(false);
    if (e) { setError(friendlyDbError(e.message)); return; }
    if (!created || created.phone_last4 !== phone.slice(-4) || created.name !== form.name.trim()) { setError('العميل ما اتحفظش زي ما اتكتب. راجع الاسم والرقم قبل إعادة المحاولة.'); return; }
    setCreate(false); setForm({ name: '', phone: '', governorate: '' }); setRefresh((n) => n + 1);
  }

  function openEdit(row: any) {
    setEditing(row);
    setEditForm({ name: String(row?.name || ''), phone: '', governorate: String(row?.governorate || '') });
    setEditError('');
    // The full number comes from the function that checks the role before it answers; a role that may not read it gets
    // an empty box and retypes it, which is the same edit either way.
    db.rpc('customer_phone_full', { p_customer: row.id }).then((r: any) => {
      const full = typeof r?.data === 'string' ? r.data : '';
      if (full) setEditForm((cur) => (cur.name === String(row?.name || '') ? { ...cur, phone: full } : cur));
    }).catch(() => undefined);
  }

  async function saveEdit() {
    if (!editing) return;
    const problem = customerProblem(editForm);
    if (problem) { setEditError(problem); return; }
    const patch = customerPatch(editForm);
    setEditBusy(true); setEditError('');
    // The phone is the customer's identity, so the same number on another row is the same person, not a second one.
    const clash = await db.rpc('customer_lookup_by_phone', { p_phone: patch.phone_normalized });
    if (clash.error) { setEditBusy(false); setEditError(friendlyDbError(clash.error.message)); return; }
    const other = (Array.isArray(clash.data) ? clash.data : []).find((row: any) => String(row.id) !== String(editing.id));
    if (other) { setEditBusy(false); setEditError(`هذا الرقم مسجل بالفعل باسم «${other.name}». استخدم كشف التكرار لدمج العميلين بدل تعديل الرقم هنا.`); return; }
    const { error: writeError } = await db.from('customers').update(patch).eq('id', editing.id).eq('company_id', companyId);
    if (writeError) { setEditBusy(false); setEditError(friendlyDbError(writeError.message)); return; }
    const { row, error: readError } = await readBack(db, 'customers', { id: editing.id }, 'id,name,phone_last4,governorate');
    setEditBusy(false);
    if (readError) { setEditError(UNCONFIRMED); return; }
    if (!row) { setEditError(MISSING_ROW); return; }
    const notStored = customerNotStored(row, editForm);
    if (notStored) { setEditError(`${notStored} رجع بقيمة مختلفة عن اللي كتبتها. راجع الصف قبل إعادة المحاولة.`); return; }
    setEditing(null);
    setRefresh((n) => n + 1);
  }

  // The stored value is an English key; the column reads Arabic. An unknown key still shows itself rather than vanishing.
  const customerSource = (value: unknown) => { const key = String(value || '').trim().toLowerCase(); const labels: Record<string, string> = { admin: 'لوحة الإدارة', store: 'المتجر', pos: 'نقطة البيع', online: 'الأونلاين', branch: 'الفرع', website: 'الموقع', import: 'استيراد', whatsapp: 'واتساب' }; return labels[key] || (key ? String(value) : ''); };
  const columns: Col[] = [
    { key: 'name', header: 'الاسم', sort: 'name', render: (r) => <b className="clamp-cell" title={r.name}>{r.name}</b>, exportValue: (r) => r.name },
    // The row carries the last four digits; the full number is answered one row at a time by a function that checks the
    // caller's role (0315). The roles that always saw it get it back with one click, and the warehouse never can.
    { key: 'phone', header: 'الهاتف', render: (r) => {
      const full = revealed[r.id];
      if (full) return <span dir="ltr" className="code-text">{full}</span>;
      return <span dir="ltr" className="code-text">{maskCustomerPhone(r.phone_last4 ? `0000000${r.phone_last4}` : '')}{seesCustomerPhone(role) && r.phone_last4 && <button type="button" className="table-action" style={{ marginInlineStart: 6 }} onClick={async (e) => {
        e.stopPropagation();
        const answer = await db.rpc('customer_phone_full', { p_customer: r.id });
        const phone = typeof answer?.data === 'string' ? answer.data : '';
        setRevealed((cur) => ({ ...cur, [r.id]: phone || '—' }));
      }}>إظهار</button>}</span>;
    }, exportValue: (r) => String(r.phone_last4 || '') },
    { key: 'gov', header: 'المحافظة', sort: 'governorate', render: (r) => dash(r.governorate), exportValue: (r) => r.governorate },
    { key: 'src', header: 'المصدر', sort: 'source', render: (r) => dash(customerSource(r.source)), exportValue: (r) => customerSource(r.source) },
    { key: 'created', header: 'تاريخ التسجيل', sort: 'created_at', render: (r) => when(r.created_at), exportValue: (r) => r.created_at },
  ];
  const filters: FilterDef[] = [
    { key: 'gov', label: 'المحافظة', kind: 'text', column: 'governorate' },
    { key: 'src', label: 'المصدر', kind: 'select', column: 'source', options: [{ value: 'admin', label: 'لوحة الإدارة' }, { value: 'store', label: 'المتجر' }, { value: 'pos', label: 'نقطة البيع' }, { value: 'online', label: 'الأونلاين' }, { value: 'branch', label: 'الفرع' }, { value: 'website', label: 'الموقع' }, { value: 'import', label: 'استيراد' }] },
    { key: 'from', label: 'سُجّل من', kind: 'date_from', column: 'created_at' },
    { key: 'to', label: 'سُجّل حتى', kind: 'date_to', column: 'created_at' },
  ];
  return (
    <>
      <Panel title="ملفات العملاء" sub="رقم الهاتف المطبَّع هو هوية العميل، لذلك لا يتكرر. استخدم كشف التكرار لاكتشاف نفس العميل بأرقام مختلفة.">
        {scopedToBranch && (
          <p className="form-hint" role="status">
            {branchCustomerIds === null ? 'جارٍ تحديد عملاء فرعك…' : `بتشوف عملاء فرعك بس: ${fmt(branchCustomerIds.length)} عميل اشتروا من الفرع. عملاء باقي الفروع مش ظاهرين لحساب الفرع.`}
          </p>
        )}
        {scopeError && <div className="inline-error" role="alert">{scopeError}</div>}
        <ServerTable db={db} table="customers" select="id,name,phone_last4,governorate,source,created_at"
          base={scopedToBranch ? branchCustomerBase(companyId, branchCustomerIds || []) : [['company_id', 'eq', companyId], ['merged_into', 'is', null]]}
          ready={!scopedToBranch || branchCustomerIds !== null} columns={columns} filters={filters} searchColumns={['name_normalized', 'phone_last4']} searchPlaceholder="اسم أو آخر ٤ أرقام…"
          defaultSort={{ column: 'created_at', asc: false }} refreshKey={refresh} exportName="customers" canExport={ADMIN_ROLES.includes(role)} emptyTitle="لا يوجد عملاء" emptyHint="أضف أول عميل أو انتظر أول طلب من المتجر."
          onRowClick={canManage ? (row) => openEdit(row) : undefined}
          toolbar={<>{canManage && <button type="button" className="secondary-action" onClick={() => setDups(true)}><Copy size={14} /> كشف التكرار</button>}{canManage && <button type="button" className="primary-action compact" onClick={() => setCreate(true)}><Plus size={15} /> عميل جديد</button>}</>} />
      </Panel>
      {create && (
        <Modal title="إضافة عميل" onClose={() => setCreate(false)}>
          {error && <div className="inline-error" role="alert">{error}</div>}
          <div className="form-grid">
            <Field label="اسم العميل"><input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></Field>
            <Field label="رقم الهاتف"><input inputMode="tel" dir="ltr" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} placeholder="01012345678" /></Field>
            <Field label="المحافظة"><input value={form.governorate} onChange={(e) => setForm((f) => ({ ...f, governorate: e.target.value }))} /></Field>
          </div>
          <button type="button" className="primary-action" disabled={busy} onClick={save}>حفظ العميل <Users size={16} /></button>
        </Modal>
      )}
      {editing && (
        <Modal title="تعديل عميل" onClose={() => setEditing(null)}>
          {editError && <div className="inline-error" role="alert">{editError}</div>}
          <p className="form-hint">الاسم والهاتف هما هوية العميل عند البيع والتوصيل؛ تعديلهما يغيّر ما يظهر على الفواتير القادمة.</p>
          <div className="form-grid">
            <Field label="اسم العميل"><input value={editForm.name} onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))} /></Field>
            <Field label="رقم الهاتف"><input inputMode="tel" dir="ltr" value={editForm.phone} onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))} placeholder="01012345678" /></Field>
            <Field label="المحافظة"><input value={editForm.governorate} onChange={(e) => setEditForm((f) => ({ ...f, governorate: e.target.value }))} /></Field>
          </div>
          <button type="button" className="primary-action" disabled={editBusy} onClick={() => void saveEdit()}>حفظ التعديل <Users size={16} /></button>
        </Modal>
      )}
      {dups && <Duplicates db={db} onClose={() => setDups(false)} onMerged={() => setRefresh((n) => n + 1)} />}
    </>
  );
}

/* ------------------------------------------------------------------ Audit */
export function AuditPanel({ db, companyId, role }: { db: any; companyId: string; role: string }) {
  const [open, setOpen] = useState<any>(null);
  // A document number is what a person holds in their hand: the invoice, the order, the transfer. The log stores the
  // row's id, so searching «WEB-261230-62CA79» found nothing even though the cancellation was written. The number is
  // resolved here, in the tables that issue numbers, and the list then filters on the id it belongs to.
  const [documentNo, setDocumentNo] = useState('');
  const [doc, setDoc] = useState<{ label: string; id: string } | null>(null);
  const [docError, setDocError] = useState('');
  const [docBusy, setDocBusy] = useState(false);
  const findDocument = async () => {
    const needle = documentNo.trim();
    if (!needle) return;
    setDocBusy(true); setDocError('');
    const lookups: Array<{ label: string; table: string; column: string }> = [
      { label: 'فاتورة', table: 'sales', column: 'invoice_no' },
      { label: 'طلب', table: 'online_orders', column: 'order_no' },
      { label: 'تحويل', table: 'transfers', column: 'document_no' },
      { label: 'مرتجع', table: 'returns', column: 'document_no' },
      { label: 'توريد', table: 'stock_intakes', column: 'document_no' },
    ];
    for (const entry of lookups) {
      const { data, error } = await db.from(entry.table).select('id').eq('company_id', companyId).eq(entry.column, needle).limit(1).maybeSingle();
      if (error) { setDocBusy(false); setDocError(friendlyDbError(error.message)); return; }
      if (data?.id) { setDocBusy(false); setDoc({ label: `${entry.label} ${needle}`, id: String(data.id) }); return; }
    }
    setDocBusy(false); setDoc(null); setDocError(`مفيش ${needle} في الفواتير ولا الطلبات ولا التحويلات ولا المرتجعات ولا التوريد.`);
  };
  // U7 (audit module): the log could only be searched by text. The user it belongs to is the first thing an office
  // asks for, so the people of this company are a filter of their own.
  const [people, setPeople] = useState<{ value: string; label: string }[]>([]);
  useEffect(() => {
    let cancelled = false;
    db.from('profiles_directory').select('id,full_name').eq('company_id', companyId).order('full_name')
      .then((res: any) => { if (!cancelled) setPeople((res.data || []).map((person: any) => ({ value: person.id, label: person.full_name || person.id }))); });
    return () => { cancelled = true; };
  }, [db, companyId]);
  const filters: FilterDef[] = [
    { key: 'action', label: 'العملية', kind: 'text', column: 'action' },
    { key: 'entity', label: 'الكيان', kind: 'text', column: 'entity' },
    { key: 'actor', label: 'المستخدم', kind: 'select', column: 'actor_id', options: people },
    { key: 'from', label: 'من تاريخ', kind: 'date_from', column: 'created_at' },
    { key: 'to', label: 'إلى تاريخ', kind: 'date_to', column: 'created_at' },
  ];
  const columns: Col[] = [
    { key: 'action', header: 'العملية', sort: 'action', render: (r) => <span className="code-text">{r.action}</span>, exportValue: (r) => r.action },
    { key: 'entity', header: 'الكيان', sort: 'entity', render: (r) => r.entity, exportValue: (r) => r.entity },
    { key: 'id', header: 'المعرّف', render: (r) => <span className="code-text" dir="ltr">{dash(r.entity_id).slice(0, 18)}</span>, exportValue: (r) => r.entity_id },
    { key: 'user', header: 'المستخدم', render: (r) => dash(r.profiles?.full_name), exportValue: (r) => r.profiles?.full_name },
    { key: 'change', header: 'التغيير', render: (r) => (r.before_data || r.after_data) ? <button type="button" className="table-action" onClick={(e) => { e.stopPropagation(); setOpen(r); }}>عرض قبل/بعد</button> : '—' },
    { key: 'date', header: 'التاريخ', sort: 'created_at', render: (r) => when(r.created_at), exportValue: (r) => r.created_at },
  ];
  return (
    <>
      <Panel title="سجل النشاط والتدقيق" sub="أثر لا يُعدَّل للعمليات المهمة: المستخدم والوقت والقيم قبل التغيير وبعده"
        tools={<div className="row-10-wrap">
          <input className="inline-select" value={documentNo} placeholder="رقم فاتورة أو طلب أو تحويل…" onChange={(e) => setDocumentNo(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void findDocument(); }} />
          <button type="button" className="secondary-action" disabled={docBusy || !documentNo.trim()} onClick={() => void findDocument()}>{docBusy ? 'جارٍ البحث…' : 'بحث بالمستند'}</button>
          {doc && <button type="button" className="table-action" onClick={() => { setDoc(null); setDocError(''); }}>إلغاء الفلتر: {doc.label}</button>}
        </div>}>
        {docError && <div className="inline-error" role="alert">{docError}</div>}
        <ServerTable db={db} table="audit_logs" select="id,action,entity,entity_id,created_at,before_data,after_data,profiles(full_name)" base={doc ? [['company_id', 'eq', companyId], ['entity_id', 'eq', doc.id]] : [['company_id', 'eq', companyId]]}
          columns={columns} filters={filters} searchColumns={['action', 'entity', 'entity_id']} searchPlaceholder="عملية أو كيان أو معرّف…" defaultSort={{ column: 'created_at', asc: false }}
          exportName="audit-log" canExport={['super_admin', 'admin'].includes(role)} emptyTitle="لا توجد سجلات" />
      </Panel>
      {open && (
        <Modal title={open.action} onClose={() => setOpen(null)}>
          <div className="audit-diff"><div><h4>قبل</h4><pre className="audit-json">{open.before_data ? JSON.stringify(open.before_data, null, 2) : '—'}</pre></div><div><h4>بعد</h4><pre className="audit-json">{open.after_data ? JSON.stringify(open.after_data, null, 2) : '—'}</pre></div></div>
        </Modal>
      )}
    </>
  );
}

/* ------------------------------------------------- Stock / transfers / money */
/** Whole days since a document was written, or null when the date cannot be read. */
function ageDays(value: unknown): number | null {
  const at = Date.parse(String(value || ''));
  if (!Number.isFinite(at)) return null;
  return Math.floor((Date.now() - at) / 86_400_000);
}

const TRANSFER_STATUS: Record<string, string> = { draft: 'مسودة', approved: 'معتمد', preparing: 'قيد التجهيز', in_transit: 'قيد التوصيل', partially_received: 'استلام جزئي', completed: 'مستلم', cancelled: 'مرفوض' };

export function StockTable({ db, companyId, locations, locationIds, hideLocationFilter, refreshKey, role, ready }: { db: any; companyId: string; locations: { id: string; name: string }[]; locationIds?: string[]; hideLocationFilter?: boolean; refreshKey: number; role: string; ready?: boolean }) {
  // U3/P3: the store sells `available - safety_stock`. Reading the policy here means the console can show the same
  // number the shop shows, instead of a second definition that reads 1 where the shop reads sold out.
  const [safety, setSafety] = useState(0);
  useEffect(() => {
    let cancelled = false;
    db.from('inventory_policy').select('safety_stock').eq('company_id', companyId).maybeSingle()
      .then((res: any) => { if (!cancelled) setSafety(Number(res.data?.safety_stock || 0)); });
    return () => { cancelled = true; };
  }, [db, companyId, refreshKey]);
  const columns: Col[] = [
    { key: 'loc', header: 'الموقع', render: (r) => dash(r.locations?.name), exportValue: (r) => r.locations?.name },
    { key: 'sku', header: 'SKU', render: (r) => <b className="code-text">{dash(r.variants?.sku)}</b>, exportValue: (r) => r.variants?.sku },
    { key: 'model', header: 'الموديل', render: (r) => dash(r.variants?.models?.name), exportValue: (r) => r.variants?.models?.name },
    { key: 'var', header: 'المقاس / اللون', render: (r) => `${dash(r.variants?.size)} / ${dash(r.variants?.color_name)}`, exportValue: (r) => `${r.variants?.size} / ${r.variants?.color_name}` },
    { key: 'on', header: 'الرصيد الفعلي', sort: 'on_hand', render: (r) => <span className={Number(r.on_hand) <= 0 ? 'score-negative' : ''}>{Number(r.on_hand || 0)}</span>, exportValue: (r) => Number(r.on_hand || 0) },
    { key: 'res', header: 'المحجوز', sort: 'reserved', render: (r) => Number(r.reserved || 0), exportValue: (r) => Number(r.reserved || 0) },
    { key: 'av', header: 'المتاح للبيع (الفعلي − المحجوز)', sort: 'available_quantity', render: (r) => <b>{Number(r.available_quantity ?? (Number(r.on_hand || 0) - Number(r.reserved || 0)))}</b>, exportValue: (r) => Number(r.available_quantity ?? 0) },
    { key: 'online', header: 'المتاح أونلاين (بعد احتياطي المتجر)', sort: undefined, render: (r) => {
        const avail = Number(r.available_quantity ?? (Number(r.on_hand || 0) - Number(r.reserved || 0)));
        const online = sellableOnline(avail, safety);
        return heldBackBySafety(avail, safety)
          ? <span className="score-negative" title={`المتاح ${avail} ناقص احتياطي المتجر ${safety}`}>{online} <small>· موقوف باحتياطي {safety}</small></span>
          : <span>{online}</span>;
      }, exportValue: (r) => sellableOnline(r.available_quantity ?? 0, safety) },
    { key: 'req', header: '', render: (r) => (Number(r.available_quantity ?? (Number(r.on_hand || 0) - Number(r.reserved || 0))) > 0 ? null : <RequestFromLocation db={db} variantId={r.variant_id} toLocationId={r.location_id} />) },
  ];
  const filters: FilterDef[] = [
    ...(hideLocationFilter ? [] : [{ key: 'loc', label: 'الموقع', kind: 'select' as const, column: 'location_id', options: locations.map((l) => ({ value: l.id, label: l.name })) }]),
    { key: 'size', label: 'المقاس', kind: 'text', column: 'variants.size' },
  ];
  // A branch account sees branch balances only; without this the unfiltered list would include the
  // main warehouse and the online-store location, which are company stock.
  const base: [string, 'eq' | 'neq' | 'is' | 'gte' | 'lte' | 'in', unknown][] = [['company_id', 'eq', companyId]];
  if (locationIds && locationIds.length) base.push(['location_id', 'in', locationIds]);
  // Reads the rollup view: same columns and same numbers as inventory_balances, which stays as the definition of the truth,
  // without re-adding the whole movement ledger on every page of the screen.
  // An account with no locations would otherwise sit on the loading skeleton forever: the table never runs its query
  // until the location list arrives. Say that instead of looking like a slow screen.
  if (!ready) return <div className="notice error" role="status">الحساب ده مش مربوط بأي موقع أو فرع، فمفيش أرصدة تتعرض. راجع شركة الحساب أو الفرع بتاعه من «الفروع والموظفون».</div>;
  return <ServerTable db={db} table="stock_balances" select="location_id,variant_id,on_hand,reserved,available_quantity,locations(name),variants!inner(sku,size,color_name,models(name,code))" base={base}
    columns={columns} filters={filters} resolveSearchIds={async (term: string) => {
      // The stock screen has to find a row from what a person actually knows: the SKU, the barcode, the
      // product name, or the model code. PostgREST cannot OR across a two-level embed, so the matches are
      // resolved here and the table filters on the variant ids.
      //
      // Bounded on purpose. This used to read EVERY match and then ask for the variants of every matching model in
      // batches of twenty-five - so a pasted term that matched the whole catalogue became dozens of requests one
      // after another, and the field took half a minute to answer while typing a word took a second. The table shows
      // twenty-five rows at a time; two hundred ids is more than anyone pages through, and it is three requests.
      const clean = foldArabic(term).replace(/[,()*]/g, ' ').trim();
      if (!clean) return [];
      const like = `%${clean}%`;
      const CAP = 200;
      const readUpTo = async (make: (from: number, to: number) => any, cap: number): Promise<any[]> => {
        const rows: any[] = [];
        for (let from = 0; rows.length < cap; from += 100) {
          const to = Math.min(from + 99, from + (cap - rows.length) - 1);
          const { data, error } = await make(from, to);
          if (error) throw new Error(error.message);
          rows.push(...(data || []));
          if (!data || data.length < to - from + 1) break;
        }
        return rows.slice(0, cap);
      };
      const byCode = await readUpTo((from, to) => db.from('variants').select('id').or(`sku.ilike.${like},barcode.ilike.${like}`).order('id').range(from, to), CAP);
      const ids = new Set<string>(byCode.map((v: any) => v.id));
      if (ids.size >= CAP) return [...ids];
      // Only when the code did not already fill the page: a model name is a slower question (two levels), and it is
      // asked once for the models that match, not once per batch of them.
      const models = await readUpTo((from, to) => db.from('models').select('id').or(`name_normalized.ilike.${like},code.ilike.${like}`).order('id').range(from, to), 50);
      const modelIds = models.map((m: any) => m.id);
      if (modelIds.length) {
        const { data, error } = await db.from('variants').select('id').in('model_id', modelIds).order('id').limit(CAP);
        if (error) throw new Error(error.message);
        for (const row of data || []) ids.add(String(row.id));
      }
      return [...ids].slice(0, CAP);
    }} searchIdColumn="variant_id" searchPlaceholder="ابحث بكود الصنف أو الباركود أو اسم الموديل…" defaultSort={{ column: 'on_hand', asc: false }} tieBreakers={['location_id', 'variant_id']} rowKey={(r) => `${r.location_id}:${r.variant_id}`} refreshKey={refreshKey} exportName="stock-balances" canExport={ADMIN_ROLES.includes(role) || role === 'stock_keeper' || role === 'branch'}
    emptyTitle="لا توجد أرصدة" emptyHint="تظهر الأرصدة بعد إدخال بضاعة أو تسوية مخزون." rowClassName={(r) => Number(r.on_hand) <= 0 ? 'row-alert' : undefined}  ready={ready}/>;
}

// A branch reads the transfers that touch its own location: the ones it sent and the ones sent to it. The office and
// the warehouse read every transfer in the company.
function transferBase(companyId: string, locationId?: string | null) {
  const base: [string, 'eq' | 'or', unknown][] = [['company_id', 'eq', companyId]];
  if (locationId) base.push(['', 'or', locationScopeFilter(locationId)]);
  return base;
}

export function TransfersTable({ db, companyId, refreshKey, canAct, onApprove, onDispatch, onReceive, onRefuse, onDelete, myLocationId, onlineLocationIds, companyWide, me, companyName: companyNameProp }: { db: any; companyId: string; refreshKey: number; canAct: boolean; onApprove: (id: string) => void; onDispatch: (id: string) => void; onReceive: (row: any) => void; onRefuse?: (id: string, reason: string) => void; onDelete?: (id: string) => void; myLocationId?: string | null; onlineLocationIds?: string[]; companyWide?: boolean; me?: string | null; companyName?: string }) {
  const [receiving, setReceiving] = useState<any>(null);
  const [refusing, setRefusing] = useState<any>(null);
  const [tracking, setTracking] = useState<any>(null);
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [companyName, setCompanyName] = useState<string | undefined>(companyNameProp);
  useEffect(() => { let live = true; db.from('companies').select('name').eq('id', companyId).maybeSingle().then((r: any) => { if (live && r?.data?.name) setCompanyName(r.data.name); }); return () => { live = false; }; }, [db, companyId]);
  const lines = (r: any) => r?.transfer_lines || [];
  // Who may do what on a transfer follows the direction of the transfer and where the person stands in it, not their
  // role alone: the sender approves and sends, the receiver inspects and receives, and nobody is offered the other
  // side's action. The place is the one the account works at (a branch login at its branch, a stock keeper at the
  // warehouse), which is what the database reads too; profile.branch_id is not it - a warehouse account can carry a
  // branch and still work at the warehouse, and reading the branch there offered it the receive on its own deliveries.
  const caller = { companyWide: Boolean(companyWide), myLocationId: myLocationId || null, me: me || null, onlineLocationIds: onlineLocationIds || [] };
  const actionsFor = (r: any, open: boolean) => (canAct ? transferActions(caller, r, open) : null);
  const openReceive = (r: any) => {
    const next: Record<string, string> = {};
    // Default to "everything on the note arrived"; the receiver corrects a line that does not match the paper.
    for (const l of lines(r)) next[l.variant_id] = String(Math.max(0, Number(l.quantity_sent || 0) - Number(l.quantity_received || 0)));
    setQtys(next); setReceiving(r);
  };
  const note = (r: any) => ({
    documentNo: r.document_no, createdAt: r.created_at, from: r.from?.name, to: r.to?.name, status: r.status, note: r.notes ?? null,
    lines: lines(r).map((l: any) => ({ sku: l.variants?.sku, name: l.variants?.models?.name, size: l.variants?.size, color: l.variants?.color_name, sent: l.quantity_sent, received: l.quantity_received })),
  });
  // The row keeps only what a person scans for. Line counts, the sent/received totals and the print/tracking
  // actions moved into the row expander so the table fits a laptop screen without sideways scrolling; the CSV
  // export still carries every column.
  const columns: Col[] = [
    { key: 'doc', header: 'المستند', sort: 'document_no', render: (r) => <b className="code-text">{r.document_no}</b>, exportValue: (r) => r.document_no },
    { key: 'from', header: 'من', render: (r) => dash(r.from?.name), exportValue: (r) => r.from?.name },
    { key: 'to', header: 'إلى', render: (r) => dash(r.to?.name), exportValue: (r) => r.to?.name },
    { key: 'status', header: 'الحالة', sort: 'status', render: (r) => <span className={`state ${r.status === 'completed' ? 'green' : r.status === 'cancelled' ? 'red' : r.status === 'draft' ? 'grey' : 'amber'}`}>{TRANSFER_STATUS[r.status] || r.status}</span>, exportValue: (r) => TRANSFER_STATUS[r.status] },
    // Three transfers have been «قيد التوصيل» for 22 to 37 days with the stock deducted and nobody receiving it, and
    // four more sit «معتمد» for 9 to 41 days and were never sent. The age is the only thing that shows it.
    { key: 'age', header: 'العمر', render: (r) => {
      const days = ageDays(r.created_at);
      if (days === null) return <span className="muted">—</span>;
      if (r.status === 'in_transit' && days >= 3) return <span className="state red">في الطريق {days} يوم</span>;
      if ((r.status === 'approved' || r.status === 'preparing') && days >= 3) return <span className="state amber">معتمد {days} يوم ومتبعتش</span>;
      return <span className="muted">—</span>;
    }, exportValue: (r) => String(ageDays(r.created_at) ?? '') },
    { key: 'qty', header: 'مرسل / مستلم', render: (r) => { const s = lines(r).reduce((n: number, l: any) => n + Number(l.quantity_sent || 0), 0); const g = lines(r).reduce((n: number, l: any) => n + Number(l.quantity_received || 0), 0); return `${s} / ${g}`; } },
    { key: 'created', header: 'التاريخ', sort: 'created_at', render: (r) => when(r.created_at), exportValue: (r) => r.created_at },
    { key: 'lines', header: 'الأصناف', exportOnly: true, render: () => null, exportValue: (r) => lines(r).length },
    { key: 'act', header: 'الإجراءات', render: (r) => {
      const open = lines(r).some((l: any) => Number(l.quantity_received || 0) < Number(l.quantity_sent || 0));
      const allowed = actionsFor(r, open);
      const anyAction = Boolean(allowed && (allowed.approve || allowed.dispatch || allowed.receive || (allowed.refuse && onRefuse) || (allowed.remove && onDelete)));
      if (!anyAction) return <span className="muted">—</span>;
      return <div className="model-row-actions" onClick={(e) => e.stopPropagation()}>
        {allowed!.approve && <button type="button" className="secondary-action" onClick={() => onApprove(r.id)}>اعتماد</button>}
        {allowed!.dispatch && <button type="button" className="secondary-action" onClick={() => onDispatch(r.id)}>إرسال</button>}
        {allowed!.receive && <button type="button" className="primary-action" onClick={() => openReceive(r)}>فحص واستلام</button>}
        {allowed!.refuse && onRefuse && <button type="button" className="secondary-action" onClick={() => setRefusing(r)}>رفض</button>}
        {allowed!.remove && onDelete && <button type="button" className="danger-action" onClick={() => { if (window.confirm(`حذف المسودة ${r.document_no}؟ المسودة لم تحرّك أي مخزون، والحذف مالوش رجوع.`)) onDelete(r.id); }}>حذف</button>}
      </div>; } },
  ];
  const detail = (r: any) => {
    const sent = lines(r).reduce((n: number, l: any) => n + Number(l.quantity_sent || 0), 0);
    const got = lines(r).reduce((n: number, l: any) => n + Number(l.quantity_received || 0), 0);
    return <div className="srv-detail-grid">
      <div><small>الأصناف</small><b>{fmt(lines(r).length)}</b></div>
      <div><small>مرسل / مستلم</small><b>{fmt(sent)} / {fmt(got)}</b></div>
      <div><small>ملاحظات</small><b>{r.notes || '—'}</b></div>
      <div className="srv-detail-actions"><small>طباعة وتتبع</small><div className="model-row-actions">
        <button type="button" className="secondary-action" onClick={() => setTracking(r)}>التتبع</button>
        <button type="button" className="secondary-action" onClick={() => printTransferNote(note(r), companyName, 'a4')}>إذن A4</button>
        <button type="button" className="secondary-action" onClick={() => printTransferNote(note(r), companyName, 'receipt')}>إيصال</button>
      </div></div>
    </div>;
  };
  const filters: FilterDef[] = [
    { key: 'status', label: 'الحالة', kind: 'select', column: 'status', options: Object.entries(TRANSFER_STATUS).map(([value, label]) => ({ value, label })) },
    { key: 'from', label: 'من تاريخ', kind: 'date_from', column: 'created_at' }, { key: 'to', label: 'إلى تاريخ', kind: 'date_to', column: 'created_at' },
  ];
  const remaining = (r: any, variantId: string) => {
    const line = lines(r).find((l: any) => l.variant_id === variantId);
    return Math.max(0, Number(line?.quantity_sent || 0) - Number(line?.quantity_received || 0));
  };
  const ready = receiving && lines(receiving).every((l: any) => Number(qtys[l.variant_id] || 0) >= 0 && Number(qtys[l.variant_id] || 0) <= remaining(receiving, l.variant_id));
  return <>
    <ServerTable db={db} table="transfers" select="id,document_no,status,created_at,created_by,from:locations!transfers_from_location_fkey(id,name),to:locations!transfers_to_location_fkey(id,name),from_location,to_location,transfer_lines(variant_id,quantity_sent,quantity_received,variants(sku,size,color_name,models(name)))"
      base={transferBase(companyId, companyWide ? null : myLocationId)} columns={columns} filters={filters} searchColumns={['document_no']} searchPlaceholder="رقم المستند…" defaultSort={{ column: 'created_at', asc: false }} refreshKey={refreshKey} exportName="transfers" canExport emptyTitle="لا توجد تحويلات" detail={detail} />
    {tracking && <TransferTimeline db={db} transfer={tracking} onClose={() => setTracking(null)} />}
    {refusing && onRefuse && <PromptModal title={`رفض أو إلغاء التحويل ${refusing.document_no}`} label="سبب الرفض أو الإلغاء" hint="السبب بيتسجل في سجل النشاط ويظهر للطرف التاني. لو التحويل اتبعت فعلًا، الرفض بيرجّع الكمية لصاحبها." minLength={3} multiline confirmLabel="رفض التحويل" onCancel={() => setRefusing(null)} onSubmit={(reason) => { onRefuse(refusing.id, reason); setRefusing(null); }} />}
    {receiving && <Modal title={`فحص واستلام التحويل ${receiving.document_no}`} onClose={() => setReceiving(null)}>
      <p className="form-hint">طابق كل سطر مع إذن التحويل الورقي (رقم {receiving.document_no}) واكتب الكمية التي وصلت فعلًا. الكمية المستلمة هي التي تُضاف لمخزونك، والباقي يظل مفتوحًا على التحويل.</p>
      <div className="table-scroll"><table className="pro-table"><thead><tr><th>الكود</th><th>الصنف</th><th>المقاس</th><th>اللون</th><th>في الإذن</th><th>وصل فعلًا</th></tr></thead><tbody>
        {lines(receiving).map((l: any) => <tr key={l.variant_id}>
          <td className="code-text" dir="ltr">{l.variants?.sku || '—'}</td>
          <td>{l.variants?.models?.name || '—'}</td>
          <td>{l.variants?.size || '—'}</td>
          <td>{l.variants?.color_name || '—'}</td>
          <td>{Number(l.quantity_sent || 0)}</td>
          <td><input type="number" min="0" max={remaining(receiving, l.variant_id)} value={qtys[l.variant_id] ?? ''} onChange={(e) => setQtys((cur) => ({ ...cur, [l.variant_id]: e.target.value }))} className="w-90" aria-label={`الكمية المستلمة ${l.variants?.sku || ''}`} /></td>
        </tr>)}
      </tbody></table></div>
      <div className="model-row-actions mt-12">
        <button type="button" className="primary-action" disabled={!ready} onClick={() => { const payload = lines(receiving).map((l: any) => ({ variantId: l.variant_id, quantity: Number(qtys[l.variant_id] || 0) })).filter((l: any) => l.quantity > 0); onReceive({ ...receiving, receiveLines: payload }); setReceiving(null); }}>تأكيد الاستلام</button>
        <button type="button" className="secondary-action" onClick={() => printTransferNote(note(receiving), companyName, 'a4')}>طباعة A4</button>
        <button type="button" className="secondary-action" onClick={() => printTransferNote(note(receiving), companyName, 'receipt')}>طباعة إيصال</button>
        <button type="button" className="secondary-action" onClick={() => setReceiving(null)}>إلغاء</button>
      </div>
    </Modal>}
  </>;
}

/**
 * The transfer timeline: every stage with who did it and when, read from the audit trail
 * and the stock movements the transfer produced. Same for warehouse-to-branch and branch-to-branch.
 */
function TransferTimeline({ db, transfer, onClose }: { db: any; transfer: any; onClose: () => void }) {
  const [events, setEvents] = useState<Array<{ key: string; label: string; at: string | null; who: string | null; note?: string }>>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let live = true;
    (async () => {
      const [audit, moves] = await Promise.all([
        db.from('audit_logs').select('action,created_at,after_data,actor:profiles!audit_logs_actor_id_fkey(full_name)').eq('entity', 'transfer').eq('entity_id', transfer.id).order('created_at'),
        db.from('stock_movements').select('kind,created_at,quantity_delta').eq('reference_type', 'transfer').eq('reference_id', transfer.id).order('created_at'),
      ]);
      if (!live) return;
      const rows: Array<{ key: string; label: string; at: string | null; who: string | null; note?: string }> = [
        { key: 'created', label: 'تم إنشاء الطلب', at: transfer.created_at, who: transfer.created_by_name || null },
      ];
      for (const a of audit.data || []) {
        const map: Record<string, string> = { 'transfer.approved': 'اعتماد الطلب', 'transfer.dispatched': 'طلع للتسليم', 'transfer.received': 'تم الاستلام', 'transfer.refused': 'رفض الطلب', 'transfer.created': 'تم إنشاء الطلب' };
        const label = map[a.action];
        if (!label) continue;
        const after: any = a.after_data || {};
        rows.push({ key: `${a.action}-${a.created_at}`, label, at: a.created_at, who: a.actor?.full_name || null, note: a.action === 'transfer.refused' ? String(after.reason || '') : a.action === 'transfer.received' ? String(after.status === 'completed' ? 'استلام كامل' : 'استلام جزئي') : '' });
      }
      const out = (moves.data || []).filter((m: any) => m.kind === 'transfer_out').length;
      const inn = (moves.data || []).filter((m: any) => m.kind === 'transfer_in');
      if (out && !rows.some((r) => r.key.startsWith('transfer.dispatched'))) rows.push({ key: 'out', label: 'طلع للتسليم (حركة المخزون)', at: (moves.data || []).find((m: any) => m.kind === 'transfer_out')?.created_at || null, who: null });
      if (inn.length && !rows.some((r) => r.key.startsWith('transfer.received'))) rows.push({ key: 'in', label: 'تم الاستلام (حركة المخزون)', at: inn[inn.length - 1].created_at, who: null, note: `${inn.reduce((n: number, m: any) => n + Number(m.quantity_delta || 0), 0)} قطعة` });
      rows.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
      setEvents(rows); setLoading(false);
    })();
    return () => { live = false; };
  }, [db, transfer]);
  const current = TRANSFER_STATUS[transfer.status] || transfer.status;
  const pending = ['draft', 'approved', 'preparing'].includes(transfer.status) ? (transfer.status === 'preparing' ? 'جاري التجهيز' : 'بانتظار الاعتماد') : null;
  return <Modal title={`تتبع التحويل ${transfer.document_no}`} onClose={onClose}>
    <p className="form-hint">المرحلة الحالية: <b>{current}</b>{pending ? ` — ${pending}` : ''}</p>
    {loading && <p className="form-hint">جارٍ تحميل المراحل…</p>}
    {!loading && <ol style={{ listStyle: 'none', padding: 0, margin: 0 }}>
      {events.map((e, i) => <li key={e.key} style={{ borderInlineStart: '3px solid #1f6f4a', paddingInlineStart: 12, marginBottom: 12, position: 'relative' }}>
        <b>{e.label}</b>
        <div className="form-hint">{e.at ? when(e.at) : '—'}{e.who ? ` · ${e.who}` : ''}{e.note ? ` · ${e.note}` : ''}</div>
        {i === events.length - 1 && <span className="state green" style={{ marginInlineStart: 6 }}>المرحلة الأخيرة</span>}
      </li>)}
      {!events.length && <li className="form-hint">لا توجد مراحل مسجلة بعد.</li>}
    </ol>}
    <div className="model-row-actions mt-8">
      <button type="button" className="secondary-action" onClick={() => printTransferNote({ documentNo: transfer.document_no, createdAt: transfer.created_at, from: transfer.from?.name, to: transfer.to?.name, status: transfer.status, note: null, lines: (transfer.transfer_lines || []).map((l: any) => ({ sku: l.variants?.sku, name: l.variants?.models?.name, size: l.variants?.size, color: l.variants?.color_name, sent: l.quantity_sent, received: l.quantity_received })) }, undefined, 'a4')}>طباعة A4</button>
      <button type="button" className="secondary-action" onClick={() => printTransferNote({ documentNo: transfer.document_no, createdAt: transfer.created_at, from: transfer.from?.name, to: transfer.to?.name, status: transfer.status, note: null, lines: (transfer.transfer_lines || []).map((l: any) => ({ sku: l.variants?.sku, name: l.variants?.models?.name, size: l.variants?.size, color: l.variants?.color_name, sent: l.quantity_sent, received: l.quantity_received })) }, undefined, 'receipt')}>طباعة إيصال</button>
      <button type="button" className="secondary-action" onClick={onClose}>إغلاق</button>
    </div>
  </Modal>;
}

export function ExpensesTable({ db, companyId, refreshKey, branches, role, onVoid }: { db: any; companyId: string; refreshKey: number; branches: { id: string; name: string }[]; role: string; onVoid?: (row: any, reason: string) => void }) {
  const [voiding, setVoiding] = useState<any>(null);
  const columns: Col[] = [
    { key: 'branch', header: 'الفرع', render: (r) => dash(r.branches?.name), exportValue: (r) => r.branches?.name },
    { key: 'cat', header: 'التصنيف', sort: 'category', render: (r) => r.category, exportValue: (r) => r.category },
    { key: 'amt', header: 'القيمة', sort: 'amount_minor', render: (r) => <b>{money(r.amount_minor)}</b>, exportValue: (r) => Number(r.amount_minor) / 100 },
    { key: 'desc', header: 'البيان', render: (r) => dash(r.description), exportValue: (r) => r.description },
    { key: 'date', header: 'التاريخ', sort: 'created_at', render: (r) => when(r.created_at), exportValue: (r) => r.created_at },
    // D6: twelve expenses worth 45,300 have no cashbox, so nothing ever left a drawer for them and they still sit in
    // the period total. The row says so instead of looking like the eleven that were paid out properly.
    { key: 'cash', header: 'الخزينة', render: (r) => r.cashbox_id ? <span className="state green">خصم من خزنة</span> : (r.voided_at ? <small className="muted">—</small> : <span className="state amber" title="مسجّل بلا خزينة: المبلغ داخل إجمالي المصروفات ولم يخرج من أي خزنة">بلا خزينة</span>), exportValue: (r) => (r.cashbox_id ? 'خصم من خزنة' : 'بلا خزينة') },
    { key: 'state', header: 'الحالة', render: (r) => r.voided_at ? <span className="state red" title={r.void_reason || ''}>ملغي</span> : <span className="state green">مسجّل</span>, exportValue: (r) => (r.voided_at ? 'ملغي' : 'مسجّل') },
    { key: 'act', header: 'الإجراءات', render: (r) => r.voided_at ? <small className="muted">{r.void_reason || '—'}</small> : (onVoid ? <button type="button" className="danger-action" onClick={() => setVoiding(r)}>إلغاء</button> : null) },
  ];
  const filters: FilterDef[] = [
    { key: 'branch', label: 'الفرع', kind: 'select', column: 'branch_id', options: branches.map((b) => ({ value: b.id, label: b.name })) },
    { key: 'cat', label: 'التصنيف', kind: 'text', column: 'category' },
    { key: 'from', label: 'من تاريخ', kind: 'date_from', column: 'created_at' }, { key: 'to', label: 'إلى تاريخ', kind: 'date_to', column: 'created_at' },
  ];
  return <><ServerTable db={db} table="expenses" select="id,category,amount_minor,description,created_at,voided_at,void_reason,cashbox_id,branches(name)" base={[['company_id', 'eq', companyId]]} columns={columns} filters={filters}
    searchColumns={['category', 'description']} searchPlaceholder="تصنيف أو بيان…" defaultSort={{ column: 'created_at', asc: false }} refreshKey={refreshKey} exportName="expenses" canExport={ADMIN_ROLES.includes(role)} emptyTitle="لا توجد مصروفات" />;{voiding && onVoid && <PromptModal title="إلغاء مصروف" label="سبب الإلغاء" hint="الإلغاء بيرجّع المبلغ للخزينة اللي اتصرف منها، وبيتسجل باسمك في سجل النشاط." minLength={3} multiline confirmLabel="إلغاء المصروف" onCancel={() => setVoiding(null)} onSubmit={(reason) => { onVoid(voiding, reason); setVoiding(null); }} />}</>;
}

export function ReturnsTable({ db, refreshKey, role, branchId }: { db: any; refreshKey: number; role: string; branchId?: string | null }) {
  // Returns from every branch used to arrive in one list with nothing but the الفرع column to tell them apart, while
  // the invoices screen already let the office narrow to one branch. Same picker, same shape.
  const [branches, setBranches] = useState<{ value: string; label: string }[]>([]);
  // A branch account filters its own returns; offering it the other branches was a list it could never see a row from.
  useEffect(() => {
    const scoped = role === 'branch' && branchId;
    let query = db.from('branches').select('id,name').eq('active', true);
    if (scoped) query = query.eq('id', branchId);
    query.order('name').then((r: any) => setBranches((r.data || []).map((b: any) => ({ value: b.id, label: b.name }))));
  }, [db, role, branchId]);
  const filters: FilterDef[] = [
    { key: 'branch', label: 'الفرع', kind: 'select', column: 'branch_id', options: branches },
    { key: 'from', label: 'من تاريخ', kind: 'date_from', column: 'created_at' },
    { key: 'to', label: 'إلى تاريخ', kind: 'date_to', column: 'created_at' },
  ];
  const columns: Col[] = [
    { key: 'doc', header: 'رقم المستند', sort: 'document_no', render: (r) => <b className="code-text">{r.document_no}</b>, exportValue: (r) => r.document_no },
    { key: 'branch', header: 'الفرع', render: (r) => dash(r.branches?.name), exportValue: (r) => r.branches?.name },
    { key: 'sale', header: 'الفاتورة الأصلية', render: (r) => <span className="code-text">{dash(r.sales?.invoice_no)}</span>, exportValue: (r) => r.sales?.invoice_no },
    { key: 'reason', header: 'السبب', render: (r) => dash(canonicalReturnReason(r.reason)), exportValue: (r) => canonicalReturnReason(r.reason) },
    { key: 'qty', header: 'القطع', render: (r) => (r.return_lines || []).reduce((n: number, l: any) => n + Number(l.quantity || 0), 0), exportValue: (r) => (r.return_lines || []).reduce((n: number, l: any) => n + Number(l.quantity || 0), 0) },
    { key: 'refund', header: 'المسترد', render: (r) => money((r.return_lines || []).reduce((n: number, l: any) => n + Number(l.refund_minor || 0), 0)), exportValue: (r) => (r.return_lines || []).reduce((n: number, l: any) => n + Number(l.refund_minor || 0), 0) / 100 },
    { key: 'date', header: 'التاريخ', sort: 'created_at', render: (r) => when(r.created_at), exportValue: (r) => r.created_at },
  ];
  return <ServerTable db={db} table="returns" select="id,document_no,reason,created_at,original_sale_id,branches(name),sales!returns_original_sale_id_fkey(invoice_no),return_lines(quantity,refund_minor)" columns={columns}
    filters={filters}
    searchColumns={['document_no', 'reason']} searchPlaceholder="رقم المستند أو السبب…" defaultSort={{ column: 'created_at', asc: false }} refreshKey={refreshKey} exportName="returns" canExport={ADMIN_ROLES.includes(role) || role === 'branch'} emptyTitle="لا توجد مرتجعات" />;
}

const SHIFT_ERR: [string, string][] = [
  ['FORBIDDEN_BRANCH', 'هذه الوردية تتبع فرعًا آخر.'], ['FORBIDDEN', 'ليست لديك صلاحية لهذا الإجراء.'], ['SHIFT_STILL_OPEN', 'الوردية ما زالت مفتوحة.'], ['ALREADY_REVIEWED', 'تمت مراجعة هذه الوردية مسبقًا.'],
  ['CANNOT_REVIEW_OWN_SHIFT', 'لا يمكنك مراجعة وردية أنت فتحتها.'], ['REASON_REQUIRED', 'السبب مطلوب (٥ أحرف على الأقل).'], ['SHIFT_ALREADY_CLOSED', 'الوردية مغلقة بالفعل.'], ['INVALID_AMOUNT', 'القيمة غير صالحة.'],
  ['SHIFT_ALREADY_OPEN', 'فيه وردية مفتوحة للكاشير ده — اقفلها الأول.'], ['INVALID_OPENING_CASH', 'رصيد البداية غير صالح.'], ['INVALID_CASHIER', 'الكاشير مش تابع للفرع ده.'], ['INVALID_BRANCH', 'الفرع غير صالح.'],
];
const shiftMsg = (m: string) => SHIFT_ERR.find(([k]) => m.includes(k))?.[1] || m;
// A shift the office closed by force has no `closed_by` — the database writes `force_closed_by` for that path, and the
// screen showed «إغلاق إداري» over no name at all. Either name is the answer to «who closed it».
const closerOf = (r: any): string | null => r?.closed_by_profile?.full_name || r?.force_closed_by_profile?.full_name || null;

export function ShiftsPanel({ db, role, companyId, branchId }: { db: any; role: string; companyId?: string; branchId?: string | null }) {
  const [branches, setBranches] = useState<{ value: string; label: string; online?: boolean }[]>([]);
  // A shift opens on a counter with a drawer; the online channel has no drawer, so it is not offered and it
  // cannot be the default branch a clerk lands on.
  const shopBranches = branches.filter((b) => !b.online);
  const [refresh, setRefresh] = useState(0);
  const [review, setReview] = useState<any>(null);
  const [force, setForce] = useState<any>(null);
  const [text, setText] = useState('');
  const [cash, setCash] = useState('');
  const [opening, setOpening] = useState(false);
  const [oBranch, setOBranch] = useState('');
  const [oFloat, setOFloat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  // A cashier shift is the office's drawer, not the branch's: opening one and closing another cashier's shift with
  // «إغلاق إداري» is a supervisor's act, and a branch account was offered both buttons. Read-only for anyone else.
  const canAct = ['super_admin', 'admin'].includes(role);
  const scopedToBranch = role === 'branch' && Boolean(branchId);
  useEffect(() => { db.from('branches').select('id,name,code,kind').eq('active', true).order('name').then((r: any) => setBranches((r.data || []).filter((b: any) => !companyId || !b.company_id || b.company_id === companyId).map((b: any) => ({ value: b.id, label: b.name, online: isOnlineBranch(b) })))); }, [db, companyId]);

  // The shift row is the answer: opening a shift writes one, and a screen that says «تم فتح الوردية» over no row
  // leaves the branch without a drawer to sell against.
  async function run(label: string, fn: () => Promise<any>, verify?: (data: any) => Promise<string | null>) {
    setBusy(true); setError(''); setOk('');
    const res = await fn();
    setBusy(false);
    if (res?.error) { setError(shiftMsg(res.error.message)); return false; }
    const problem = verify ? await verify(res?.data) : null;
    if (problem) { setError(problem); setRefresh((n) => n + 1); return false; }
    setOk(label); setRefresh((n) => n + 1); return true;
  }
  const hoursOpen = (r: any) => (Date.now() - new Date(r.opened_at).getTime()) / 3_600_000;
  // The list carried no condition of its own: the shifts of every branch, for whoever opened the page. A cash shift
  // has no company column - the company comes through its branch - so the condition is the branch itself, and the
  // policy that already limits a branch account to its own stays the second line of the same answer.
  function shiftBase(branch?: string | null) {
    const base: [string, 'eq', unknown][] = [];
    if (branch) base.push(['branch_id', 'eq', branch]);
    return base;
  }

  const columns: Col[] = [
    { key: 'cashier', header: 'الكاشير', render: (r) => <b>{dash(r.profiles?.full_name)}</b>, exportValue: (r) => r.profiles?.full_name },
    { key: 'branch', header: 'الفرع', render: (r) => dash(r.branches?.name), exportValue: (r) => r.branches?.name },
    { key: 'open', header: 'فتح الوردية', sort: 'opened_at', render: (r) => when(r.opened_at), exportValue: (r) => r.opened_at },
    { key: 'close', header: 'إغلاق الوردية', sort: 'closed_at', render: (r) => r.closed_at ? <>{when(r.closed_at)}{r.force_closed && <span className="state amber"> إغلاق إداري</span>}{closerOf(r) && <small className="form-hint" style={{ display: 'block' }}>أقفلها: {dash(closerOf(r))}</small>}</> : <span className={`state ${hoursOpen(r) > 16 ? 'red' : 'amber'}`}>مفتوحة منذ {Math.floor(hoursOpen(r))} ساعة</span>, exportValue: (r) => [r.closed_at, closerOf(r)].filter(Boolean).join(' · ') },
    { key: 'op', header: 'رصيد البداية', render: (r) => money(r.opening_cash_minor), exportValue: (r) => Number(r.opening_cash_minor) / 100 },
    { key: 'exp', header: 'المتوقع', render: (r) => r.closed_at ? money(r.expected_cash_minor) : '—', exportValue: (r) => r.expected_cash_minor == null ? '' : Number(r.expected_cash_minor) / 100 },
    { key: 'act', header: 'الفعلي', render: (r) => r.closed_at ? money(r.actual_cash_minor) : '—', exportValue: (r) => r.actual_cash_minor == null ? '' : Number(r.actual_cash_minor) / 100 },
    { key: 'var', header: 'الفرق', sort: 'variance_minor', render: (r) => r.closed_at ? <b className={Number(r.variance_minor) < 0 ? 'score-negative' : Number(r.variance_minor) > 0 ? 'score-positive' : ''}>{money(r.variance_minor)}</b> : '—', exportValue: (r) => r.variance_minor == null ? '' : Number(r.variance_minor) / 100 },
    { key: 'rev', header: 'المراجعة', render: (r) => !r.closed_at ? '—' : r.reviewed_at ? <span className="state green" title={dash(r.review_note)}>تمت المراجعة</span> : <span className="state grey">لم تُراجع</span>, exportValue: (r) => r.reviewed_at ? 'تمت' : 'لم تُراجع' },
    { key: 'do', header: 'إجراء', render: (r) => !canAct ? '—' : !r.closed_at ? <button type="button" className="table-action danger" onClick={() => { setForce(r); setText(''); setCash(''); setError(''); }}>إغلاق إداري</button> : !r.reviewed_at ? <button type="button" className="table-action" onClick={() => { setReview(r); setText(''); setError(''); }}>مراجعة</button> : '—' },
  ];
  return (
    <>
      <Panel title="ورديات الكاشير" sub="الورديات المفتوحة والمغلقة وفروق الخزينة (الفرق = الفعلي − المتوقع). الوردية المغلقة تُراجَع من مسؤول آخر غير من فتحها، والوردية المنسية تُغلق إداريًا بسبب موثّق.">
        {error && !review && !force && <div className="inline-error" role="alert">{error}</div>}
        {ok && <div className="notice success">{ok}</div>}
        {canAct && (
          <div style={{ marginBottom: 10 }}>
            <button type="button" className="primary-action" onClick={() => { setOpening(true); setOBranch(shopBranches[0]?.value || ''); setOFloat(''); setError(''); }}>فتح وردية</button>
          </div>
        )}
        <ServerTable db={db} table="cash_shifts" base={shiftBase(scopedToBranch ? branchId : null)} select="id,cashier_id,opened_at,closed_at,closed_by,opening_cash_minor,expected_cash_minor,actual_cash_minor,variance_minor,reviewed_at,review_note,force_closed,profiles!cash_shifts_cashier_id_fkey(full_name),closed_by_profile:profiles!cash_shifts_closed_by_fkey(full_name),force_closed_by_profile:profiles!cash_shifts_force_closed_by_fkey(full_name),branches(name)" columns={columns}
          filters={[{ key: 'branch', label: 'الفرع', kind: 'select', column: 'branch_id', options: branches },
            { key: 'state', label: 'الحالة', kind: 'select', column: 'force_closed', options: [{ value: 'true', label: 'إغلاق إداري' }, { value: 'false', label: 'إغلاق عادي أو مفتوحة' }] },
            { key: 'from', label: 'من تاريخ', kind: 'date_from', column: 'opened_at' }, { key: 'to', label: 'إلى تاريخ', kind: 'date_to', column: 'opened_at' }]}
          defaultSort={{ column: 'opened_at', asc: false }} refreshKey={refresh} exportName="cash-shifts" canExport={ADMIN_ROLES.includes(role)} emptyTitle="لا توجد ورديات" emptyHint="تظهر الورديات بعد أول فتح وردية من نقطة البيع."
          rowClassName={(r) => !r.closed_at && hoursOpen(r) > 16 ? 'row-alert' : undefined} />
      </Panel>
      {review && (
        <Modal title="مراجعة وردية" onClose={() => setReview(null)}>
          <dl className="kv"><dt>الكاشير</dt><dd>{dash(review.profiles?.full_name)}</dd><dt>المتوقع</dt><dd>{money(review.expected_cash_minor)}</dd><dt>الفعلي</dt><dd>{money(review.actual_cash_minor)}</dd><dt>الفرق</dt><dd><b>{money(review.variance_minor)}</b></dd></dl>
          {error && <div className="inline-error" role="alert">{error}</div>}
          <Field label={Number(review.variance_minor) !== 0 ? 'سبب الفرق / قرار المراجعة' : 'ملاحظة'}><input value={text} onChange={(e) => setText(e.target.value)} /></Field>
          <button type="button" className="primary-action" disabled={busy || (Number(review.variance_minor) !== 0 && text.trim().length < 5)} onClick={async () => { if (await run('تم اعتماد مراجعة الوردية.', () => db.rpc('review_cash_shift', { p_shift: review.id, p_note: text.trim() || null }))) setReview(null); }}>اعتماد المراجعة</button>
        </Modal>
      )}
      {opening && (
        <Modal title="فتح وردية" onClose={() => setOpening(false)}>
          <p className="form-hint">تُفتح الوردية بالعُهدة اللي في الدرج. المرتجع الكاش بيتسجل على الوردية المفتوحة، فلو مفيش وردية مفتوحة على الفرع مش هينفع تسجّل مرتجع كاش.</p>
          {error && <div className="inline-error" role="alert">{error}</div>}
          <div className="form-grid">
            <Field label="الفرع"><select value={oBranch} onChange={(e) => setOBranch(e.target.value)}>{shopBranches.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}</select></Field>
            <Field label="رصيد البداية (جنيه)"><input type="number" min="0" step="0.01" dir="ltr" value={oFloat} onChange={(e) => setOFloat(e.target.value)} /></Field>
          </div>
          <BusyButton type="button" className="primary-action" busy={busy} busyLabel="جارٍ فتح الوردية…" disabled={!oBranch || oFloat === '' || Number(oFloat) < 0} onClick={async () => {
            if (await run('تم فتح الوردية.', () => db.rpc('console_open_cash_shift', { p_branch: oBranch, p_opening_cash_minor: Math.round(Number(oFloat) * 100) }), async (id) => {
              // The opened shift has to be there, on the branch it was opened for, and still open.
              if (!id) return MISSING_ROW;
              const { row, error } = await readBack(db, 'cash_shifts', { id: String(id) }, 'id,branch_id,closed_at,opening_cash_minor');
              if (error) return UNCONFIRMED;
              if (!row) return 'الوردية مش موجودة بعد الفتح. ' + MISSING_ROW;
              if (row.closed_at) return 'الوردية اتقفلت بعد الفتح مباشرة. حدّث الصفحة وتحقق قبل البيع.';
              if (row.branch_id !== oBranch) return 'الوردية اتفتحت على فرع تاني. حدّث الصفحة وتحقق قبل البيع.';
              if (Number(row.opening_cash_minor) !== Math.round(Number(oFloat) * 100)) return 'رصيد البداية اتحفظ بقيمة مختلفة. حدّث الصفحة وتحقق.';
              return null;
            })) setOpening(false);
          }}>فتح الوردية</BusyButton>
        </Modal>
      )}
      {force && (
        <Modal title="إغلاق إداري لوردية مفتوحة" onClose={() => setForce(null)}>
          <p className="form-hint">يُحسب المتوقع تلقائيًا = رصيد البداية + مدفوعات النقد لمبيعات الوردية − مرتجعات الفرع منذ الفتح. أدخل النقد الفعلي الذي عددته.</p>
          {error && <div className="inline-error" role="alert">{error}</div>}
          <div className="form-grid">
            <Field label="النقد الفعلي (جنيه)"><input type="number" min="0" step="0.01" dir="ltr" value={cash} onChange={(e) => setCash(e.target.value)} /></Field>
            <Field label="سبب الإغلاق الإداري"><input value={text} onChange={(e) => setText(e.target.value)} placeholder="مثال: الكاشير نسي الإغلاق نهاية اليوم" /></Field>
          </div>
          <BusyButton type="button" className="primary-action" busy={busy} busyLabel="جارٍ إغلاق الوردية…" disabled={cash === '' || text.trim().length < 5} onClick={async () => {
            if (!window.confirm('سيُغلق الإغلاق الإداري الوردية ويُسجَّل في سجل النشاط. متابعة؟')) return;
            if (await run('تم إغلاق الوردية إداريًا.', () => db.rpc('force_close_cash_shift', { p_shift: force.id, p_actual_cash_minor: Math.round(Number(cash) * 100), p_reason: text.trim() }))) setForce(null);
          }}>إغلاق الوردية</BusyButton>
        </Modal>
      )}
    </>
  );
}

/* ------------------------------------------- Offline-sale conflicts + backups */
/** What the office is looking at, in words. The cell used to be a yes/no on quota_exceeded, so every other kind of
 *  conflict - a branch balance going negative, a piece sold while it was held for someone - was labelled «بدون حصة
 *  صالحة», which is a different problem and points at the wrong fix. */
const CONFLICT_KIND_LABEL: Record<string, string> = {
  quota_exceeded: 'تجاوز الحصة',
  quota_not_configured: 'بدون حصة صالحة',
  // The four kinds sync_conflicts allows (0228 CHECK), named the way the office reads them.
  stock_short: 'رصيد الفرع بالسالب',
  sold_held_stock: 'بيع صنف محجوز',
};
const conflictKindLabel = (kind: string): string => CONFLICT_KIND_LABEL[kind] || 'تعارض مخزون';

export function SyncConflictsPanel({ db, role }: { db: any; role: string }) {
  const [rows, setRows] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<any>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async () => { const r = await db.rpc('admin_sync_conflicts'); if (r.error) setError(r.error.message.includes('FORBIDDEN') ? '' : friendlyDbError(r.error.message)); else { setRows(r.data || []); setError(''); } };
  useEffect(() => { if (['super_admin', 'admin'].includes(role)) void load(); }, [db, role]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!['super_admin', 'admin'].includes(role)) return null;
  return (
    <>
      <Panel title="تعارضات مخزون من مبيعات دون اتصال" sub="البيع الذي تم فعلًا أمام العميل يُسجَّل دائمًا. وعند بيع أكثر من الحصة أو بدون حصة صالحة يظهر الفرق هنا لتصحّحه (جرد/تسوية أو حصة جديدة) ثم توثّق القرار.">
        {error && <div className="inline-error" role="alert">{error}</div>}
        <div className="table-scroll srv-table"><table className="pro-table"><thead><tr><th>الفرع</th><th>الصنف</th><th>الكمية</th><th>النوع</th><th>التفاصيل</th><th>التاريخ</th><th /></tr></thead><tbody>
          {rows.map((r) => <tr key={r.id}><td data-label="الفرع">{r.branch_name}</td><td data-label="الصنف">{r.model_name} <span className="code-text">{r.sku}</span><br /><small>{r.color_name} · {r.size}</small></td><td data-label="الكمية"><b>{r.quantity}</b></td><td data-label="النوع">{conflictKindLabel(r.kind)}</td><td data-label="التفاصيل">{dash(r.detail)}</td><td data-label="التاريخ">{when(r.created_at)}</td><td><button type="button" className="table-action" onClick={() => { setOpen(r); setNote(''); }}>تم التصحيح</button></td></tr>)}
        </tbody></table>{rows.length === 0 && <div className="empty-row"><b>لا توجد تعارضات مفتوحة</b></div>}</div>
      </Panel>
      {open && (
        <Modal title="توثيق معالجة التعارض" onClose={() => setOpen(null)}>
          <p className="form-hint">{open.model_name} {open.sku} — {open.branch_name}: {open.quantity} قطعة. {dash(open.detail)}</p>
          <Field label="ما الذي تم؟"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثال: سُجِّلت تسوية جرد -2 وأُضيفت حصة جديدة" /></Field>
          <button type="button" className="primary-action" disabled={busy || note.trim().length < 5} onClick={async () => { setBusy(true); const r = await db.rpc('resolve_sync_conflict', { p_id: open.id, p_note: note.trim() }); setBusy(false); if (r.error) setError(r.error.message); else { setOpen(null); await load(); } }}>اعتماد</button>
        </Modal>
      )}
    </>
  );
}

/**
 * A real backup is reported by the local server agent as an encrypted envelope (.enc) with
 * status ok / failed / restore_tested. Anything else in this table came from the demo seed
 * and must never be read as backup history.
 */
// A row is a real backup when the server agent reported it: a path, a status the agent writes, and either the encrypted
// envelope it produces (.enc) or a restore that was actually verified. The test used to be "the path ends in .enc", so
// tonight's real manual dump - written by hand, restored and verified - was labelled demo data, which is worse than an
// empty panel: it told the reader a true backup was a fake one. Rows the old seed wrote have neither marker.
const isDemoBackup = (r: any) => !(Boolean(r?.backup_path) && ['ok', 'failed', 'restore_tested'].includes(String(r?.status || ''))
  && (Boolean(r?.verified_restore_at) || String(r.backup_path).toLowerCase().endsWith('.enc')));

export function BackupRunsPanel({ db, role }: { db: any; role: string }) {
  if (!['super_admin', 'admin'].includes(role)) return null;
  const columns: Col[] = [
    { key: 'at', header: 'الوقت', sort: 'started_at', render: (r) => when(r.started_at), exportValue: (r) => r.started_at },
    { key: 'status', header: 'النتيجة', sort: 'status', render: (r) => isDemoBackup(r) ? <span className="state demo" title="صف من بيانات العرض التجريبية، ليس نسخة حقيقية">بيانات تجريبية</span> : <span className={`state ${r.status === 'ok' || r.status === 'restore_tested' ? 'green' : 'red'}`}>{r.status === 'ok' ? 'نجحت وتم فحصها' : r.status === 'restore_tested' ? 'استعادة تجريبية ناجحة' : 'فشلت'}</span>, exportValue: (r) => isDemoBackup(r) ? 'demo' : r.status },
    { key: 'file', header: 'الملف', render: (r) => <span className="code-text" dir="ltr">{dash(r.backup_path)}</span>, exportValue: (r) => r.backup_path },
    { key: 'size', header: 'الحجم', sort: 'bytes', render: (r) => r.bytes ? `${(Number(r.bytes) / 1048576).toFixed(1)} MB` : '—', exportValue: (r) => r.bytes },
    { key: 'err', header: 'ملاحظات', render: (r) => dash(r.error), exportValue: (r) => r.error },
  ];
  return (
    <Panel title="النسخ الاحتياطي للسيرفر المحلي" sub="كل نسخة يبلّغ عنها السيرفر المحلي (بعد فك تشفيرها وفحص بنيتها). غياب نسخة ناجحة 36 ساعة يرسل تنبيهًا حرجًا. الصفوف المعلّمة «بيانات تجريبية» ليست نسخًا حقيقية.">
      <ServerTable db={db} table="backup_runs" select="id,started_at,finished_at,status,backup_path,bytes,error,verified_restore_at" columns={columns}
        filters={[{ key: 'status', label: 'النتيجة', kind: 'select', column: 'status', options: [{ value: 'ok', label: 'نجحت' }, { value: 'failed', label: 'فشلت' }, { value: 'restore_tested', label: 'استعادة تجريبية' }] }, { key: 'from', label: 'من تاريخ', kind: 'date_from', column: 'started_at' }, { key: 'to', label: 'إلى تاريخ', kind: 'date_to', column: 'started_at' }]}
        defaultSort={{ column: 'started_at', asc: false }} emptyTitle="لم يصل أي إبلاغ نسخ بعد" emptyHint="فعّل «الإبلاغ للسحابة» في إعدادات السيرفر المحلي ووضع BACKUP_REPORT_TOKEN في الـ API." />
    </Panel>
  );
}

/* ---------------------------------------------------- Intake / model pager */
// The intake statuses a document can hold, in Arabic; an unexpected value still shows itself.
const INTAKE_STATUS: Record<string, string> = { draft: 'مسودة', posted: 'معتمد', void: 'ملغي', cancelled: 'ملغى', pending: 'بانتظار الاعتماد' };
export function IntakeTable({ db, companyId, locations, refreshKey, role }: { db: any; companyId: string; locations: { id: string; name: string }[]; refreshKey: number; role: string }) {
  const columns: Col[] = [
    { key: 'doc', header: 'رقم المستند', sort: 'document_no', render: (r) => <b className="code-text">{r.document_no}</b>, exportValue: (r) => r.document_no },
    { key: 'loc', header: 'الموقع', render: (r) => dash(r.locations?.name), exportValue: (r) => r.locations?.name },
    { key: 'lines', header: 'الأصناف', render: (r) => { const lines = r.stock_intake_lines || []; const pieces = lines.reduce((n: number, l: any) => n + Number(l.quantity || 0), 0); const full = lines.map((l: any) => `${l.variants?.sku || ''} × ${l.quantity}`); const shown = full.slice(0, 3); return <span className="line-summary" title={full.join('، ')}><b>{lines.length ? `${lines.length} صنف · ${pieces} قطعة` : '—'}</b>{shown.length > 0 && <small>{shown.join('، ')}{full.length > shown.length ? ` … +${full.length - shown.length}` : ''}</small>}</span>; }, exportValue: (r) => (r.stock_intake_lines || []).map((l: any) => `${l.variants?.sku} x ${l.quantity}`).join(' | ') },
    { key: 'qty', header: 'إجمالي القطع', render: (r) => <b>{(r.stock_intake_lines || []).reduce((n: number, l: any) => n + Number(l.quantity || 0), 0)}</b>, exportValue: (r) => (r.stock_intake_lines || []).reduce((n: number, l: any) => n + Number(l.quantity || 0), 0) },
    { key: 'status', header: 'الحالة', sort: 'status', render: (r) => <span className={`state ${r.status === 'posted' ? 'green' : 'grey'}`}>{INTAKE_STATUS[r.status] || dash(r.status)}</span>, exportValue: (r) => r.status },
    { key: 'date', header: 'التاريخ', sort: 'created_at', render: (r) => when(r.created_at), exportValue: (r) => r.created_at },
  ];
  return <ServerTable db={db} table="stock_intakes" select="id,document_no,status,created_at,location_id,locations(name),stock_intake_lines(quantity,variants(sku,size,color_name))" base={[['company_id', 'eq', companyId]]}
    columns={columns} filters={[{ key: 'loc', label: 'الموقع', kind: 'select', column: 'location_id', options: locations.map((l) => ({ value: l.id, label: l.name })) }, { key: 'from', label: 'استُلم من', kind: 'date_from', column: 'created_at' }, { key: 'to', label: 'استُلم إلى', kind: 'date_to', column: 'created_at' }]}
    searchColumns={['document_no']} searchPlaceholder="رقم المستند…" defaultSort={{ column: 'created_at', asc: false }} refreshKey={refreshKey} exportName="stock-intakes" canExport={ADMIN_ROLES.includes(role) || role === 'stock_keeper' || role === 'branch'} emptyTitle="لا توجد مستندات إدخال" emptyHint="سجّل أول إدخال بضاعة من زر «إضافة»." />;
}

/** Search + numbered pager for the model gallery (the gallery itself keeps its card layout). */
export function ModelsPager({ page, setPage, search, setSearch, sort = 'code', setSort, dir = 'asc', setDir, count, size, busy, loading = false }: { page: number; setPage: (n: number) => void; search: string; setSearch: (s: string) => void; sort?: string; setSort?: (s: string) => void; dir?: 'asc' | 'desc'; setDir?: (d: 'asc' | 'desc') => void; count: number; size: number; busy: boolean; loading?: boolean }) {
  const [text, setText] = useState(search);
  useEffect(() => { const t = window.setTimeout(() => { if (text !== search) { setSearch(text.replace(/[%,()*\\]/g, ' ').trim()); setPage(1); } }, 400); return () => window.clearTimeout(t); }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  const pages = Math.max(1, Math.ceil(count / size));
  const from = count === 0 ? 0 : (page - 1) * size + 1; const to = Math.min(count, page * size);
  const win: (number | '…')[] = pages <= 7 ? Array.from({ length: pages }, (_, i) => i + 1) : [1, ...(page > 3 ? ['…' as const] : []), ...[page - 1, page, page + 1].filter((p) => p > 1 && p < pages), ...(page < pages - 2 ? ['…' as const] : []), pages];
  return (
    <div className="srv-toolbar models-pager">
      <label className="table-search models-search"><Search size={16}/><input value={text} onChange={(e) => setText(e.target.value)} placeholder="ابحث باسم الموديل أو كوده أو الباركود…" aria-label="بحث في الموديلات" />{text && <button type="button" className="srv-clear" aria-label="مسح البحث" onClick={() => setText('')}><X size={13}/></button>}</label>
      {setSort && <label className="srv-filter models-sort"><span>ترتيب حسب</span><select value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }} aria-label="ترتيب الموديلات">
        <option value="code">الكود</option>
        <option value="name">الاسم</option>
        <option value="category">التصنيف</option>
        <option value="price">السعر</option>
        <option value="visibility">الظهور (ظاهر / مخفي)</option>
      </select></label>}
      {setDir && <button type="button" className="table-action models-dir" onClick={() => { setDir(dir === 'asc' ? 'desc' : 'asc'); setPage(1); }} aria-label="اتجاه الترتيب">{dir === 'asc' ? 'تصاعدي ↑' : 'تنازلي ↓'}</button>}
      <span className="srv-spacer" />
      <small>{count === 0 ? (loading ? 'جارٍ تحميل الموديلات…' : 'لا توجد موديلات') : `عرض ${fmt(from)}–${fmt(to)} من ${fmt(count)}`}</small>
      <div className="srv-pages">
        <button type="button" className="table-action" disabled={page <= 1 || busy} onClick={() => setPage(page - 1)}>السابق</button>
        {win.map((p, i) => p === '…' ? <span key={`g${i}`} className="srv-gap">…</span> : <button key={p} type="button" className={`table-action ${p === page ? 'active' : ''}`} disabled={busy} onClick={() => setPage(p)}>{fmt(p)}</button>)}
        <button type="button" className="table-action" disabled={page >= pages || busy} onClick={() => setPage(page + 1)}>التالي</button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------- Cashbox ledger */
const KIND_LABEL: Record<string, string> = { opening: 'رصيد افتتاحي', sale: 'مبيعات', expense: 'مصروف', income: 'إيراد', refund: 'مرتجع', transfer_in: 'تحويل وارد', transfer_out: 'تحويل صادر', closing_adjustment: 'تسوية إغلاق' };
const NEGATIVE = ['expense', 'refund', 'transfer_out'];

export function CashboxLedger({ db, refreshKey, role }: { db: any; refreshKey: number; role: string }) {
  const [balances, setBalances] = useState<any[]>([]);
  const [boxes, setBoxes] = useState<{ value: string; label: string }[]>([]);
  const [error, setError] = useState('');
  // Money reaches a cashbox when the shift closes, not when the sale is rung. A shop that sells all day and never closes
  // its shift therefore has takings that appear nowhere in the ledger. This lists the open shifts and what each one is
  // holding, so the gap is visible instead of silent. The alternative - writing a cashbox movement per sale - would
  // double every figure the closing already writes, so the warning is the honest, small fix.
  const [openShifts, setOpenShifts] = useState<any[]>([]);
  const [shiftTakings, setShiftTakings] = useState<Record<string, { count: number; total: number }>>({});

  // The panel told the reader «لا توجد خزائن» while its own request was still out, then filled with rows a moment later.
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    db.from('cash_shifts').select('id,branch_id,device_id,opened_at,opening_cash_minor,branches(name),profiles!cash_shifts_cashier_id_fkey(full_name)')
      .is('closed_at', null).order('opened_at').limit(20)
      .then(async (r: any) => {
        const rows = Array.isArray(r.data) ? r.data : [];
        setOpenShifts(rows);
        const totals: Record<string, { count: number; total: number }> = {};
        for (const shift of rows) {
          const sales = await db.from('sales').select('total_minor').eq('branch_id', shift.branch_id).eq('status', 'posted').gte('occurred_at', shift.opened_at);
          const list = Array.isArray(sales.data) ? sales.data : [];
          totals[shift.id] = { count: list.length, total: list.reduce((n: number, x: any) => n + Number(x.total_minor || 0), 0) };
        }
        setShiftTakings(totals);
      });
    db.rpc('admin_cashbox_balances').then((r: any) => { if (r.error) setError(r.error.message.includes('FORBIDDEN') ? '' : friendlyDbError(r.error.message)); else { setBalances(r.data || []); setBoxes((r.data || []).filter((b: any) => b.cashbox_active !== false).map((b: any) => ({ value: b.cashbox_id, label: b.cashbox_name }))); } }).finally(() => setLoading(false));
  }, [db, refreshKey]);
  if (!['super_admin', 'admin', 'branch'].includes(role)) return null;
  // U5: a closed cashbox is an archive, not a drawer with money in it. The main cashbox was closed and still showed a
  // figure built from movements alone, with no opening balance behind it. Closed boxes leave the list; their movements
  // stay in the log below, so nothing is lost and nothing reads as spendable money.
  const liveBoxes = balances.filter((b) => b.cashbox_active !== false);
  const archived = balances.length - liveBoxes.length;
  const columns: Col[] = [
    { key: 'box', header: 'الخزينة', render: (r) => <b>{dash(r.cashboxes?.name)}</b>, exportValue: (r) => r.cashboxes?.name },
    { key: 'kind', header: 'النوع', sort: 'kind', render: (r) => KIND_LABEL[r.kind] || r.kind, exportValue: (r) => KIND_LABEL[r.kind] },
    { key: 'amt', header: 'القيمة', sort: 'amount_minor', render: (r) => <b className={NEGATIVE.includes(r.kind) ? 'score-negative' : 'score-positive'}>{NEGATIVE.includes(r.kind) ? '−' : ''}{money(r.amount_minor)}</b>, exportValue: (r) => (NEGATIVE.includes(r.kind) ? -1 : 1) * Number(r.amount_minor) / 100 },
    { key: 'reason', header: 'البيان', render: (r) => dash(r.reason), exportValue: (r) => r.reason },
    { key: 'by', header: 'المسؤول', render: (r) => dash(r.profiles?.full_name), exportValue: (r) => r.profiles?.full_name },
    { key: 'date', header: 'التاريخ', sort: 'created_at', render: (r) => when(r.created_at), exportValue: (r) => r.created_at },
  ];
  return (
    <>
      {openShifts.length > 0 && <Panel title="ورديات لسه مفتوحة — مبيعاتها مش في الخزينة" sub="الفلوس بتتحرك للخزينة لحظة إغلاق الوردية. الورديات دي فاتحة ولسه مااتقفلتش، فالمبالغ اللي جنبها اتباعت فعلاً ومش محسوبة في رصيد أي خزنة.">
        <div className="table-scroll srv-table"><table className="pro-table"><thead><tr><th>الكاشير</th><th>الفرع</th><th>مفتوحة من</th><th>فواتير بعد الفتح</th><th>قيمة المبيعات</th><th>الحالة</th></tr></thead><tbody>
          {openShifts.map((sh) => { const t = shiftTakings[sh.id]; return <tr key={sh.id}><td data-label="الكاشير">{dash(sh.profiles?.full_name)}</td><td data-label="الفرع">{dash(sh.branches?.name)}</td><td data-label="مفتوحة من">{when(sh.opened_at)}</td><td data-label="فواتير بعد الفتح">{t ? fmt(t.count) : '…'}</td><td data-label="قيمة المبيعات"><b>{t ? money(t.total) : '…'}</b></td><td data-label="الحالة"><span className="state amber">مفتوحة — مش في الخزينة</span></td></tr>; })}
        </tbody></table></div>
      </Panel>}
      <Panel title="أرصدة الخزائن" sub="الرصيد = الافتتاحي + المبيعات والإيرادات والتحويلات الواردة − المصروفات والمرتجعات والتحويلات الصادرة. الخزينة المغلقة تظهر للعرض فقط ولا تُستخدم في تسجيل مصروف جديد.">
        {error && <div className="inline-error">{error}</div>}
        <div className="table-scroll srv-table"><table className="pro-table"><thead><tr><th>الخزينة</th><th>الفرع</th><th>الرصيد</th><th>الحركات</th><th>آخر حركة</th></tr></thead><tbody>
          {liveBoxes.map((b) => <tr key={b.cashbox_id}><td data-label="الخزينة"><b>{b.cashbox_name}</b>{b.branch_active === false && <span className="state grey closed-tag">فرع مغلق</span>}</td><td data-label="الفرع">{dash(b.branch_name)}</td><td data-label="الرصيد"><b className={Number(b.balance_minor) < 0 ? 'score-negative' : ''}>{money(b.balance_minor)}</b></td><td data-label="الحركات">{Number(b.movements)}</td><td data-label="آخر حركة">{when(b.last_movement)}</td></tr>)}
        </tbody></table>{liveBoxes.length === 0 && (loading ? <div className="empty-row skeleton-row"><span/><span/><span/><b>جارٍ التحميل…</b></div> : <div className="empty-row"><b>لا توجد خزائن مفتوحة</b></div>)}
          {archived > 0 && <p className="form-hint">{fmt(archived)} خزنة مقفولة متشالة من القايمة — أرشيف، وحركاتها لسه ظاهرة في السجل تحت.</p>}</div>
      </Panel>
      <Panel title="سجل حركة الخزائن" sub="كل حركة نقدية مرتبطة بالمصروف أو المبيعات أو المرتجعات أو التحويل الذي أنشأها">
        <ServerTable db={db} table="cashbox_movements" select="id,kind,amount_minor,reason,created_at,cashbox_id,cashboxes(name),profiles(full_name)" columns={columns}
          filters={[{ key: 'box', label: 'الخزينة', kind: 'select', column: 'cashbox_id', options: boxes }, { key: 'kind', label: 'النوع', kind: 'select', column: 'kind', options: Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label })) }, { key: 'from', label: 'من تاريخ', kind: 'date_from', column: 'created_at' }, { key: 'to', label: 'إلى تاريخ', kind: 'date_to', column: 'created_at' }]}
          searchColumns={['reason']} searchPlaceholder="البيان…" defaultSort={{ column: 'created_at', asc: false }} refreshKey={refreshKey} exportName="cashbox-movements" canExport={ADMIN_ROLES.includes(role)} emptyTitle="لا توجد حركات" />
      </Panel>
    </>
  );
}

/* ------------------------------------------------- Failed branch events */
export function QuarantinePanel({ db, role }: { db: any; role: string }) {
  const [rows, setRows] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async () => { const r = await db.rpc('admin_failed_outbox'); if (r.error) setError(friendlyDbError(r.error.message)); else { setRows(r.data || []); setError(''); } };
  useEffect(() => { if (['super_admin', 'admin'].includes(role)) void load(); }, [db, role]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!['super_admin', 'admin'].includes(role)) return null;
  async function retry(id: string) {
    setBusy(true); setOk(''); setError('');
    const r = await db.rpc('retry_quarantined_outbox', { p_id: id });
    setBusy(false);
    if (r.error) setError(friendlyDbError(r.error.message)); else { setOk(`أُعيدت معالجة قائمة الجهاز: ${r.data?.processed ?? 0} عملية، ${r.data?.quarantined ?? 0} ما زالت متعثرة.`); }
    await load();
  }
  return (
    <Panel title="عمليات الفروع المتعثرة" sub="عملية فشلت معالجتها في الخادم فعُزلت حتى لا تعطّل بقية مبيعات الفرع. أصلح السبب (مثل موظف أو موقع غير مهيأ) ثم أعد المعالجة.">
      {error && <div className="inline-error" role="alert">{error}</div>}
      {ok && <div className="notice success">{ok}</div>}
      <div className="table-scroll srv-table"><table className="pro-table"><thead><tr><th>الفرع</th><th>الجهاز</th><th>العملية</th><th>سبب الفشل</th><th>عُزلت في</th><th /></tr></thead><tbody>
        {rows.map((r) => <tr key={r.id}><td data-label="الفرع">{r.branch_name}</td><td data-label="الجهاز" dir="ltr">{r.device_id}</td><td data-label="العملية"><span className="code-text">{r.event_type}</span></td><td data-label="السبب">{dash(r.error)}</td><td data-label="عُزلت في">{when(r.quarantined_at)}</td><td><button type="button" className="table-action" disabled={busy} onClick={() => retry(r.id)}>إعادة المعالجة</button></td></tr>)}
      </tbody></table>{rows.length === 0 && <div className="empty-row"><b>لا توجد عمليات متعثرة</b><small>كل عمليات الفروع المستلمة تُعالَج بنجاح.</small></div>}</div>
    </Panel>
  );
}

/* ------------------------------------------------------------------ Offline quotas, attendance events, permission grants, settings history, code aliases */
const stateLabel: Record<string, string> = { pending: 'بانتظار القرار', approved: 'معتمد', used: 'مستخدم', expired: 'منتهي', rejected: 'مرفوض' };

export function QuotasTable({ db, branches, refreshKey }: { db: any; branches: { id: string; name: string }[]; refreshKey: number }) {
  const columns: Col[] = [
    { key: 'branch', header: 'الفرع', render: (r) => dash(r.branches?.name), exportValue: (r) => r.branches?.name },
    { key: 'sku', header: 'الصنف', render: (r) => <span dir="ltr" className="code-text">{dash(r.variants?.sku)}</span>, exportValue: (r) => r.variants?.sku },
    { key: 'model', header: 'الموديل / المقاس / اللون', render: (r) => `${dash(r.variants?.models?.name)} · ${dash(r.variants?.size)} · ${dash(r.variants?.color_name)}`, exportValue: (r) => `${r.variants?.models?.name ?? ''} ${r.variants?.size ?? ''} ${r.variants?.color_name ?? ''}` },
    { key: 'alloc', header: 'المخصص', sort: 'allocated', render: (r) => Number(r.allocated || 0), exportValue: (r) => r.allocated },
    { key: 'used', header: 'المستهلك', sort: 'consumed', render: (r) => Number(r.consumed || 0), exportValue: (r) => r.consumed },
    { key: 'left', header: 'المتبقي', render: (r) => Math.max(0, Number(r.allocated || 0) - Number(r.consumed || 0)), exportValue: (r) => Math.max(0, Number(r.allocated || 0) - Number(r.consumed || 0)) },
    { key: 'until', header: 'صالح حتى', sort: 'valid_until', render: (r) => when(r.valid_until), exportValue: (r) => r.valid_until },
    { key: 'ver', header: 'الإصدار', sort: 'version', render: (r) => r.version, exportValue: (r) => r.version },
  ];
  const filters: FilterDef[] = [
    { key: 'branch', label: 'الفرع', kind: 'select', column: 'branch_id', options: branches.map((b) => ({ value: b.id, label: b.name })) },
    { key: 'state', label: 'الحالة', kind: 'select', column: 'valid_until', options: [{ value: 'active', label: 'سارية' }, { value: 'expired', label: 'منتهية' }],
      apply: (q, v) => (v === 'active' ? q.gt('valid_until', new Date().toISOString()) : q.lte('valid_until', new Date().toISOString())) },
    { key: 'from', label: 'تنتهي من', kind: 'date_from', column: 'valid_until' }, { key: 'to', label: 'تنتهي حتى', kind: 'date_to', column: 'valid_until' },
  ];
  return <ServerTable db={db} table="branch_offline_quotas"
    select="id,branch_id,variant_id,allocated,consumed,valid_until,version,branches(name),variants!inner(sku,size,color_name,barcode,models(name))"
    columns={columns} filters={filters} searchRelation={{ table: 'variants', columns: ['sku', 'barcode'] }} searchPlaceholder="SKU أو باركود…"
    defaultSort={{ column: 'valid_until', asc: false }} refreshKey={refreshKey} exportName="offline-quotas" canExport emptyTitle="لا توجد حصص" />;
}

export function AttendanceEventsTable({ db, profile, branches, refreshKey }: { db: any; profile: AttendanceProfile; branches: { id: string; name: string }[]; refreshKey: number }) {
  const kind: Record<string, string> = { clock_in: 'حضور', clock_out: 'انصراف', correction: 'تصحيح' };
  const columns: Col[] = [
    { key: 'emp', header: 'الموظف', render: (r) => dash(r.profiles?.full_name || r.employee_id), exportValue: (r) => r.profiles?.full_name || r.employee_id },
    { key: 'branch', header: 'الفرع', render: (r) => dash(r.branches?.name), exportValue: (r) => r.branches?.name },
    { key: 'type', header: 'الحدث', sort: 'event_type', render: (r) => kind[r.event_type] || dash(r.event_type), exportValue: (r) => kind[r.event_type] || r.event_type },
    { key: 'pts', header: 'النقاط', sort: 'points', render: (r) => Number(r.points || 0), exportValue: (r) => r.points },
    { key: 'src', header: 'مصدر التسجيل', sort: 'clock_source', render: (r) => dash(r.clock_source), exportValue: (r) => r.clock_source },
    { key: 'why', header: 'السبب', render: (r) => dash(r.reason), exportValue: (r) => r.reason },
    { key: 'at', header: 'التاريخ', sort: 'occurred_at', render: (r) => when(r.occurred_at), exportValue: (r) => r.occurred_at },
  ];
  const filters: FilterDef[] = [
    ...(attendanceScope(profile).admin ? [{ key:'branch',label:'الفرع',kind:'select' as const,column:'branch_id',options:branches.map(b=>({value:b.id,label:b.name})) }] : []),
    { key: 'type', label: 'الحدث', kind: 'select', column: 'event_type', options: Object.entries(kind).map(([value, label]) => ({ value, label })) },
    { key: 'src', label: 'المصدر', kind: 'text', column: 'clock_source' },
    { key: 'from', label: 'من تاريخ', kind: 'date_from', column: 'occurred_at' }, { key: 'to', label: 'إلى تاريخ', kind: 'date_to', column: 'occurred_at' },
  ];
  return <ServerTable db={db} table="attendance_events"
    select="id,employee_id,event_type,occurred_at,clock_source,points,reason,profiles:profiles!attendance_events_employee_id_fkey!inner(full_name),branches(name)"
    base={scopedAttendanceFilters(profile)} columns={columns} filters={filters} searchRelation={{ table: 'profiles', columns: ['full_name_normalized'] }} searchPlaceholder="اسم الموظف…"
    defaultSort={{ column: 'occurred_at', asc: false }} refreshKey={refreshKey} exportName="attendance-events" canExport emptyTitle="لا توجد أحداث حضور" />;
}

export function PermissionGrantsTable({ db, companyId, refreshKey, canDecide, onDecision, onRevoke }: { db: any; companyId: string; refreshKey: number; canDecide: boolean; onDecision: (id: string, approve: boolean) => void; onRevoke?: (id: string) => void }) {
  // an approved grant past its expiry is expired, whatever the stored status still says
  const grantState = (r: any) => r.status === 'approved' && r.expires_at && new Date(r.expires_at).getTime() < Date.now() ? 'expired' : r.status;
  const columns: Col[] = [
    { key: 'perm', header: 'الصلاحية', sort: 'permission', render: (r) => <div className="permission-meaning"><b>{permissionLabel(r.permission)}</b><span>{permissionInfo(r.permission).meaning}</span></div>, exportValue: (r) => permissionLabel(r.permission) },
    { key: 'req', header: 'مقدم الطلب', render: (r) => <div className="permission-meaning"><b>{dash(r.requester?.full_name)}</b><span>{r.scope === 'branch' ? 'الفرع' : 'الشركة'}{r.approver?.full_name ? ' · اعتمدها ' + r.approver.full_name : ''}</span></div>, exportValue: (r) => r.requester?.full_name },
    { key: 'st', header: 'الحالة', sort: 'status', render: (r) => { const state = grantState(r); return <div className="permission-meaning"><span className={`state ${state === 'approved' ? 'green' : state === 'pending' ? 'amber' : state === 'rejected' ? 'red' : 'grey'}`}>{stateLabel[state] || state}</span><span>{grantState(r) === 'expired' ? 'انتهت' : (r.remaining_uses ?? 1) + ' استخدام'} · تنتهي {when(r.expires_at)}</span></div>; }, exportValue: (r) => stateLabel[grantState(r)] || grantState(r) },
    { key: 'why', header: 'السبب', render: (r) => dash(r.reason), exportValue: (r) => r.reason },
    { key: 'act', header: 'إجراء', render: (r) => {
        // A live grant can be ended before its clock: the super admin revokes, and the holder loses it on the next look.
        const live = grantState(r) === 'approved';
        if (canDecide && r.status === 'pending') return <span className="decision-actions"><button type="button" className="table-action" onClick={() => onDecision(r.id, true)}>موافقة</button><button type="button" className="table-action danger" onClick={() => onDecision(r.id, false)}>رفض</button></span>;
        if (canDecide && live && onRevoke) return <button type="button" className="table-action danger" onClick={() => onRevoke(r.id)}>إلغاء الصلاحية</button>;
        return '—';
      } },
  ];
  const filters: FilterDef[] = [
    { key: 'st', label: 'الحالة', kind: 'select', column: 'status', options: Object.entries(stateLabel).map(([value, label]) => ({ value, label })) },
    { key: 'scope', label: 'النطاق', kind: 'select', column: 'scope', options: [{ value: 'company', label: 'الشركة' }, { value: 'branch', label: 'الفرع' }] },
    { key: 'from', label: 'من تاريخ', kind: 'date_from', column: 'created_at' }, { key: 'to', label: 'إلى تاريخ', kind: 'date_to', column: 'created_at' },
  ];
  return <ServerTable db={db} table="permission_grants"
    select="id,permission,scope,status,reason,remaining_uses,expires_at,created_at,requester:profiles!permission_grants_requested_by_fkey(full_name),approver:profiles!permission_grants_approved_by_fkey(full_name)"
    base={[['company_id', 'eq', companyId]]} columns={columns} filters={filters} searchColumns={['permission', 'reason']} searchPlaceholder="صلاحية أو سبب…"
    defaultSort={{ column: 'created_at', asc: false }} refreshKey={refreshKey} exportName="permission-grants" canExport emptyTitle="لا توجد طلبات تصاريح" />;
}

export function SettingsVersionsTable({ db, companyId, refreshKey }: { db: any; companyId: string; refreshKey: number }) {
  const columns: Col[] = [
    { key: 'key', header: 'المفتاح', sort: 'key', render: (r) => <span dir="ltr" className="code-text">{r.key}</span>, exportValue: (r) => r.key },
    { key: 'val', header: 'القيمة', render: (r) => <span dir="ltr" className="code-text">{JSON.stringify(r.value).slice(0, 120)}</span>, exportValue: (r) => JSON.stringify(r.value) },
    { key: 'ver', header: 'الإصدار', sort: 'version', render: (r) => r.version, exportValue: (r) => r.version },
    { key: 'lvl', header: 'مستوى الحماية', sort: 'change_level', render: (r) => r.change_level, exportValue: (r) => r.change_level },
    { key: 'by', header: 'أنشأه', render: (r) => dash(r.profiles?.full_name), exportValue: (r) => r.profiles?.full_name },
    { key: 'at', header: 'التاريخ', sort: 'created_at', render: (r) => when(r.created_at), exportValue: (r) => r.created_at },
  ];
  const filters: FilterDef[] = [
    { key: 'lvl', label: 'مستوى الحماية', kind: 'select', column: 'change_level', options: [{ value: 'free', label: 'free' }, { value: 'grant_required', label: 'grant_required' }, { value: 'super_admin', label: 'super_admin' }] },
    { key: 'from', label: 'من تاريخ', kind: 'date_from', column: 'created_at' }, { key: 'to', label: 'إلى تاريخ', kind: 'date_to', column: 'created_at' },
  ];
  return <ServerTable db={db} table="settings_versions" select="id,key,value,version,change_level,created_at,profiles(full_name)" base={[['company_id', 'eq', companyId]]}
    columns={columns} filters={filters} searchColumns={['key']} searchPlaceholder="مفتاح الإعداد…" defaultSort={{ column: 'created_at', asc: false }} refreshKey={refreshKey}
    exportName="settings-history" canExport emptyTitle="لا توجد إصدارات إعدادات" />;
}


/* ------------------------------------------------- Request from another location */
/** On a stock row: where else this item sits, and a one-step request from there to here. */
export function RequestFromLocation({ db, variantId, toLocationId, onDone }: { db: any; variantId: string; toLocationId: string; onDone?: () => void }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<any[] | null>(null);
  const [pick, setPick] = useState('');
  const [qty, setQty] = useState('1');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const WAREHOUSE = '__warehouse__';
  const load = async () => {
    setRows(null); setMsg('');
    const { data, error } = await db.rpc('branch_availability', { p_variant: variantId });
    if (error) { setMsg(error.message || 'تعذر تحميل المتاح.'); setRows([]); return; }
    const list = ((data || []) as any[]).filter((r) => r.location_id !== toLocationId && Number(r.available) > 0);
    setRows(list);
    setPick(list[0]?.location_id || WAREHOUSE);
  };
  const openModal = () => { setOpen(true); setQty('1'); void load(); };
  const send = async () => {
    if (!pick || Number(qty) < 1) return;
    setBusy(true); setMsg('');
    const { data: created, error } = pick === WAREHOUSE
      // the warehouse's stock is not the branch's business: this asks for the item without showing what is there
      ? await db.rpc('request_from_warehouse', { p_variant: variantId, p_quantity: Number(qty) })
      : await db.rpc('create_stock_transfer', { p_from: pick, p_to: toLocationId, p_document_no: null, p_lines: [{ variantId, quantity: Number(qty) }] });
    setBusy(false);
    if (error) { setMsg(error.message || 'تعذر إنشاء طلب التحويل.'); return; }
    // The request is a transfer row: without it the other branch never sees the ask. Both functions answer with the
    // row's id, so the read-back asks for that row. Reading "the newest transfer to this location" used to pass on an
    // older row when the write had not landed, and the screen closed over a request nobody would ever see.
    if (!created) { setMsg('طلب التحويل مش موجود بعد الإرسال. ' + MISSING_ROW); return; }
    const { row: asked, error: askRead } = await readBack(db, 'transfers', { id: String(created) }, 'id,document_no,status,to_location');
    if (askRead) { setMsg(UNCONFIRMED); return; }
    if (!asked) { setMsg('طلب التحويل مش موجود بعد الإرسال. ' + MISSING_ROW); return; }
    if (String(asked.to_location) !== String(toLocationId)) { setMsg('الطلب اتسجل على مكان تاني. حدّث الصفحة وتحقق قبل ما تعتمد عليه.'); return; }
    setOpen(false);
    onDone?.();
  };
  return <>
    <button type="button" className="table-action" onClick={openModal}>اطلب من فرع تاني</button>
    {open && <Modal title="اطلب الصنف من مكان تاني" onClose={() => setOpen(false)}>
      {msg && <div className="notice error">{msg}</div>}
      {rows === null && <div className="loading-line"><span/>بندور على الصنف في الفروع…</div>}
      {rows && !rows.length && <p className="form-hint">الحاجة دي مش موجودة في أي فرع ومحتاجها دلوقتي؟ ابعت طلب للمخزن الأساسي، والمخزن والأدمن هيشوفوه ويقرروا.</p>}
      {rows && <>
        <div className="form-grid">
          <Field label="اطلب من"><select value={pick} onChange={(e) => setPick(e.target.value)}>
            {rows.map((r) => <option key={r.location_id} value={r.location_id}>
              {r.branch_name + ' — متاح ' + Number(r.available)}
            </option>)}
            <option value={WAREHOUSE}>المخزن الأساسي — مش هيظهر المتاح</option>
          </select></Field>
          <Field label="الكمية"><input type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
        </div>
        <p className="form-hint">{pick === WAREHOUSE
          ? 'الطلب بيروح للمخزن الأساسي وللأدمن في نفس الوقت، وهم اللي يقرروا يبعتوه ولا لأ.'
          : 'الطلب بيتسجل كمسودة تحويل لمكانك، وبيحتاج اعتماد الأدمن قبل ما يتنفذ.'}</p>
        <button type="button" className="primary-action" disabled={busy || !pick || Number(qty) < 1} onClick={send}>
          {busy ? 'بنرسل…' : 'أرسل الطلب'}
        </button>
      </>}
    </Modal>}
  </>;
}

/* ------------------------------------------------- Other branches' availability */
/**
 * What a branch may see of the other branches: availability only, never the central warehouse.
 * Picking a row starts a request FROM that branch TO the user's own branch.
 */
const AVAILABILITY_PAGE_SIZE = 25;
export function BranchAvailability({ db, onPick, myLocationId }: { db: any; onPick: (fromLocationId: string, variantId: string) => void; myLocationId?: string | null }) {
  const [rows, setRows] = useState<any[]>([]);
  const [info, setInfo] = useState<Record<string, { sku?: string; name?: string; size?: string; color?: string }>>({});
  const [locations, setLocations] = useState<Record<string, string>>({});
  const [query, setQuery] = useState('');
  const [pagesState, setPages] = useState<Record<string, number>>({});
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    (async () => {
      const { data, error } = await db.rpc('branch_availability', {});
      if (!live) return;
      if (error) { setErr(String(error.message || '').includes('Could not find the function') ? '__NO_RPC__' : (error.message || 'تعذر تحميل المتاح في الفروع.')); return; }
      const list = (data || []) as any[];
      setRows(list);
      const ids = [...new Set(list.map((r) => r.variant_id))];
      // The catalogue is bigger than one request: asking for every variant id at once is a URL the API refuses, and when
      // that failed the search had nothing to match against, so the panel looked like it did not work at all. Ask in
      // batches.
      const variantRows: any[] = [];
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100);
        const { data: part, error: partError } = await db.from('variants').select('id,sku,size,color_name,models(name)').in('id', chunk);
        if (partError) { if (live) setErr('تعذر تحميل بيانات الأصناف.'); return; }
        variantRows.push(...(part || []));
      }
      const { data: locs } = await db.from('locations').select('id,branch_id').not('branch_id', 'is', null);
      if (!live) return;
      const map: Record<string, any> = {};
      for (const v of variantRows) map[v.id] = { sku: v.sku, name: v.models?.name, size: v.size, color: v.color_name };
      setInfo(map);
      const locMap: Record<string, string> = {};
      for (const l of locs || []) locMap[l.branch_id] = l.id;
      setLocations(locMap);
    })();
    return () => { live = false; };
  }, [db]);
  const ordered = [...rows].sort((a, b) => {
    const rank = (r: any) => (r.location_kind === 'main_warehouse' ? 0 : 1);
    const byRank = rank(a) - rank(b);
    return byRank !== 0 ? byRank : String(a.branch_name || '').localeCompare(String(b.branch_name || ''), 'ar');
  });
  // Only what the search returns: opening the panel must not dump every product in every branch.
  const term = query.trim();
  const filtered = term ? ordered.filter((r) => { const v = info[r.variant_id] || {}; return [v.sku, v.name, v.size, v.color, r.branch_name].some((x) => String(x || '').toLowerCase().includes(term.toLowerCase())); }) : [];
  const [limit, setLimit] = useState(12);
  const shown = filtered.slice(0, limit);
  // Until migration 0036 runs the function does not exist; the section stays out of the way instead of showing a raw error.
  if (err === '__NO_RPC__') return null;
  // Closed until someone is actually asking for stock: the search box and its results used to take the top of the
  // screen away from the transfers list every time.
  return <CollapsibleBox title="اطلب صنف من فرع تاني" sub="ابحث بكود الصنف أو اسم الموديل أو اسم الفرع، وبعدها اطلبه من الفرع اللي عنده رصيد. الأرقام هنا متاح المخزون بس، من غير أي مبيعات أو عملاء." openLabel="اطلب صنف" className="data-panel mb-16" bodyClassName="pad-16">
    <label className="availability-search" htmlFor="availability-q"><Search size={16} aria-hidden="true"/><input id="availability-q" value={query} onChange={(e) => { setQuery(e.target.value); setLimit(12); }} placeholder="ابحث بكود الصنف أو اسمه أو اسم الفرع…" aria-label="بحث المتاح في الفروع" dir="auto" autoComplete="off"/></label>
    {err && <div className="notice error" role="alert">{err}</div>}
    {!err && !rows.length && <p className="form-hint">لا يوجد رصيد متاح في أي فرع أو في المخزن الرئيسي الآن.</p>}
    {!err && !!rows.length && !term && <p className="form-hint">اكتب كود الصنف أو اسمه أو اسم الفرع لعرض المتاح.</p>}
    {!err && !!rows.length && !!term && !filtered.length && <p className="form-hint">مفيش رصيد للصنف اللي بتدور عليه في الفروع ولا في المخزن الرئيسي. جرّب كود تاني أو شوف المخزون عندك.</p>}
    {!err && !!filtered.length && <div className="availability-list">
      {shown.map((r) => <div className="availability-row" key={`${r.location_id || r.branch_id}-${r.variant_id}`}>
        <div className="availability-main">
          <b dir="auto">{info[r.variant_id]?.name || 'صنف'}</b>
          <div className="availability-meta">
            <span className="code-text" dir="ltr">{info[r.variant_id]?.sku || '—'}</span>
            {!!info[r.variant_id]?.size && <span className="soft-tag">{info[r.variant_id]?.size}</span>}
            {!!info[r.variant_id]?.color && <span className="soft-tag soft-tag-muted">{info[r.variant_id]?.color}</span>}
            <span>{r.location_kind === 'main_warehouse' ? 'المخزن الرئيسي' : r.branch_name}</span>
          </div>
        </div>
        <div className="availability-side">
          <span className="availability-qty"><b>{fmt(Number(r.available))}</b><small>متاح</small></span>
          <button type="button" className="secondary-action" disabled={!!myLocationId && (r.location_id || locations[r.branch_id]) === myLocationId} onClick={() => onPick(r.location_id || locations[r.branch_id] || '', r.variant_id)}>{r.location_kind === 'main_warehouse' ? 'اطلب من المخزن' : 'اطلب من الفرع'}</button>
        </div>
      </div>)}
    </div>}
    {!err && filtered.length > limit && <button type="button" className="table-action mt-12" onClick={() => setLimit((current) => current + 12)}>عرض {fmt(Math.min(12, filtered.length - limit))} نتيجة كمان</button>}
  </CollapsibleBox>;
}

/* ============================== Purchasing: entry + what the branch sent ============================== */
// The office enters the same three documents the till sends, through console_post_* so the arithmetic is the one in the
// database, not a second one in the browser. Each form shows the effect before it is saved: the running total and the
// per-unit cost a delivery will produce, the quantity a return will leave behind, the adjustment a count will post.
function PcBox({ title, sub, children }: { title: string; sub?: string; children: any }) {
  // A document form opens when there is a document to write: closed by default, one button in the header.
  return <CollapsibleBox title={title} sub={sub}>{children}</CollapsibleBox>;
}
const PC_ERRORS: Record<string, string> = {
  RETURN_EXCEEDS_ON_HAND: 'الكمية أكبر من رصيد الفرع. راجع الرصيد الظاهر بجانب الصنف.',
  REASON_REQUIRED: 'اكتب سببًا واضحًا (4 أحرف على الأقل).',
  INVALID_QUANTITY: 'الكمية غير صحيحة.',
  INVALID_VARIANT: 'الصنف غير موجود أو متوقف.',
  INVALID_BRANCH: 'الفرع غير صحيح.',
  BRANCH_LOCATION_NOT_CONFIGURED: 'هذا الفرع بلا مخزن مسجل — اضبطه من الفروع أولًا.',
  INVALID_LINES: 'أضف سطرًا واحدًا على الأقل.',
  INVALID_SUPPLIER_RETURN: 'بيانات الإرجاع للمورد غير مكتملة — رقم المستند والكمية والسبب مطلوبين.',
  INVALID_DOCUMENT_NUMBER: 'رقم المستند غير صالح — استخدم حروفًا وأرقامًا وشرطة فقط.',
  DUPLICATE_DOCUMENT_NUMBER: 'رقم المستند مستخدم بالفعل في هذا الفرع. اختر رقمًا آخر — والتوريد يقبل تركه فارغًا ليُولَّد تلقائيًا، أما مرتجع المورد فيحتاج رقمًا.',
  RECEIPT_NOT_FOUND: 'لا يوجد توريد بهذا الرقم في هذا الفرع.',
  VARIANT_NOT_IN_RECEIPT: 'هذا الصنف ليس ضمن التوريد المختار.',
  RETURN_EXCEEDS_DELIVERY: 'الكمية أكبر من المتبقي من هذا التوريد بعد المرتجعات السابقة.',
  FORBIDDEN: 'لا تملك صلاحية هذا الإجراء.',
  INVALID_DOCUMENT_KIND: 'تعذر توليد رقم المستند لهذا النوع. اكتب رقم المستند يدويًا ثم أعد المحاولة.',
  STOCK_ENTERS_AT_THE_WAREHOUSE: 'إدخال البضائع بيتسجل في المخزن الرئيسي بس. الفرع بياخد بضاعته بتحويل من المخزن أو من فرع تاني.',
  BRANCH_STOCK_INCREASE_IS_A_TRANSFER: 'مش ممكن تزوّد رصيد فرع بتسوية. الزيادة بتحصل بتحويل من المخزن الرئيسي أو من فرع تاني.',
};
const pcError = (e: any) => {
  const m = String(e?.message || e || '');
  for (const k of Object.keys(PC_ERRORS)) if (m.includes(k)) return PC_ERRORS[k];
  return m || 'تعذر تنفيذ العملية.';
};

export function PurchasingPanel({ db, companyId, initialTab = 'receipts' }: { db: any; companyId: string; initialTab?: 'receipts' | 'intake' | 'returns' | 'counts' }) {
  // One page for everything that arrives: a supplier delivery (with cost), a receipt with no supplier
  // (the old إدخال البضائع screen), a return to the supplier, and a shelf count. All four end in the
  // same stock ledger, so they are four tabs here instead of three sidebar entries.
  const [tab, setTab] = useState<'receipts' | 'intake' | 'returns' | 'counts'>(initialTab);
  const [locs, setLocs] = useState<any[]>([]);
  const [allLocs, setAllLocs] = useState<any[]>([]);
  const [i, setI] = useState({ location: '', variant: '', qty: '1', reason: '' });
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  // One key per document attempt: a double click, or a retry after a dropped connection, sends the same key and the
  // server answers with the document it already wrote instead of writing a second one.
  const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const [keys, setKeys] = useState({ d: newKey(), r: newKey(), c: newKey() });
  // The delivery names the place it lands on, not a branch: the central warehouse receives supplier deliveries too,
  // and it is not a branch. The branch, when there is one, is read from that place in the database.
  const [d, setD] = useState({ place: '', doc: '', supplier: '', lines: [] as { variant: string; qty: string; cost: string }[] });
  const [r, setR] = useState({ branch: '', variant: '', qty: '', reason: '', doc: '', supplier: '', receiptDoc: '', onHand: null as number | null, deliveries: [] as { documentNo: string; remaining: number; supplierName: string | null }[] });
  // The item's balance is read from the cloud after the choice, so the answer arrives a moment later. Writing it with
  // the form as it was rendered at click time erased whatever the person picked in between (a branch chosen while the
  // balance was loading came back as «اختر الفرع»), and the form then refused itself. The latest form is kept in a ref
  // and every answer merges into the current one instead of replacing it.
  const rRef = useRef(r);
  rRef.current = r;
  const [c, setC] = useState({ branch: '', reason: '', lines: [] as { variant: string; counted: string; expected: number | null }[] });

  // U6: the screen opened on an empty tab while twenty documents sat in another one. On the first visit only, if the
  // tab it was told to open holds nothing, it moves to the first tab that does. Choosing a tab by hand is never
  // overridden, and a screen with no documents anywhere stays where it is.
  const [pickedTab, setPickedTab] = useState(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const counts: [typeof tab, string][] = [['receipts', 'purchase_receipts'], ['intake', 'stock_intakes'], ['returns', 'supplier_return_documents'], ['counts', 'stock_counts']];
      const sizes = await Promise.all(counts.map(([, table]) =>
        db.from(table).select('id', { count: 'exact', head: true }).eq('company_id', companyId).then((r: any) => (r.error ? -1 : Number(r.count || 0)))));
      if (cancelled || pickedTab) return;
      const at = counts.findIndex(([key]) => key === initialTab);
      if (at < 0 || sizes[at] !== 0) return;
      const firstWithRows = sizes.findIndex((n) => n > 0);
      if (firstWithRows >= 0) setTab(counts[firstWithRows][0]);
    })();
    return () => { cancelled = true; };
  }, [db, companyId, initialTab, pickedTab]);

  useEffect(() => {
    void db.from('locations').select('id,name,branch_id').eq('company_id', companyId).eq('kind', 'branch').eq('active', true).order('name')
      .then((res: any) => setLocs(res.data || []));
    void db.from('suppliers').select('id,name').eq('company_id', companyId).order('name')
      .then((res: any) => setSuppliers(res.data || []));
    // A receipt with no supplier can land in any store, the central warehouse included, so this list is not
    // the branch-only one the delivery form uses.
    void db.from('locations').select('id,name,branch_id,kind').eq('company_id', companyId).eq('active', true).order('name')
      .then((res: any) => setAllLocs(res.data || []));
  }, [db, companyId]);

  // The module-level money() (line 26) is the one every other panel uses: currency, two decimals. A local copy that
  // divided by 100 and printed the number alone read 12,345.675 with no currency in the intake and return messages.
  const money = (v: any) => (v == null ? '—' : fmtMoney(v));
  const locOf = (branch: string) => locs.find((l) => l.branch_id === branch);

  async function onHand(branch: string, variant: string): Promise<number | null> {
    const loc = locOf(branch);
    if (!loc || !variant) return null;
    const res = await db.rpc('on_hand_at', { p_location: loc.id, p_variant: variant });
    return res.error ? null : Number(res.data ?? 0);
  }

  // The deliveries this branch received for a variant, and how much of each is still returnable.
  async function deliveriesFor(branch: string, variant: string) {
    if (!branch || !variant) return [];
    const recs = await db.from('purchase_receipts').select('id,document_no,occurred_at,supplier_name')
      .eq('company_id', companyId).eq('branch_id', branch).order('occurred_at', { ascending: false }).limit(50);
    const ids = (recs.data || []).map((x: any) => x.id);
    if (!ids.length) return [];
    const [lines, rets] = await Promise.all([
      db.from('purchase_receipt_lines').select('receipt_id,variant_id,quantity').in('receipt_id', ids).eq('variant_id', variant),
      db.from('supplier_returns').select('purchase_receipt_id,quantity').in('purchase_receipt_id', ids).eq('variant_id', variant),
    ]);
    const back = new Map<string, number>();
    for (const x of rets.data || []) back.set(x.purchase_receipt_id, (back.get(x.purchase_receipt_id) || 0) + Number(x.quantity));
    return (lines.data || []).map((x: any) => {
      const rec = (recs.data || []).find((y: any) => y.id === x.receipt_id);
      return { documentNo: String(rec?.document_no || ''), remaining: Number(x.quantity) - (back.get(x.receipt_id) || 0), supplierName: (rec?.supplier_name as string) || null };
    }).filter((x: any) => x.remaining > 0);
  }
  const reset = () => { setErr(''); setOk(''); };
  const deliveryTotal = d.lines.reduce((n, l) => n + (Number(l.qty) || 0) * (Number(l.cost) || 0), 0);

  async function postDelivery() {
    reset();
    if (!d.place) return setErr('اختر المكان المستلم — فرعًا أو المخزن.');
    // «إضافة سطر» leaves an empty row behind. It is not a line the clerk meant to send, so it is dropped instead of
    // being reported as a missing item - a blank row blocking the whole delivery was the complaint, and the row a
    // person half-filled is still refused with its own message below.
    const lines = d.lines.filter((l) => l.variant || l.cost !== '' || (l.qty && l.qty !== '1'));
    if (!lines.length) return setErr('أضف سطرًا واحدًا على الأقل.');
    // A blank cost is not zero: a delivery at 0 would rewrite the weighted cost from a field nobody filled in.
    if (lines.some((l) => !l.variant)) return setErr('كل سطر يحتاج صنفًا.');
    if (lines.some((l) => !l.qty || Number(l.qty) < 1)) return setErr('كل سطر يحتاج كمية 1 على الأقل.');
    if (lines.some((l) => l.cost === '' || Number(l.cost) < 0)) return setErr('كل سطر يحتاج تكلفة وحدة. اكتب 0 صراحةً لو التوريد بلا تكلفة.');
    setBusy(true);
    const res = await db.rpc('console_post_delivery', {
      p_branch: null, p_location: d.place, p_document_no: d.doc || null, p_supplier: d.supplier || null, p_occurred_at: new Date().toISOString(),
      p_lines: lines.map((l) => ({ variantId: l.variant, quantity: Number(l.qty), unitCostMinor: Math.round((Number(l.cost) || 0) * 100) })),
      p_client_key: keys.d,
    });
    setBusy(false);
    if (res.error) return setErr(pcError(res.error));
    setOk(res.data?.applied === false
      ? `هذا التوريد مُسجَّل بالفعل (${res.data?.documentNo || ''}) ولم يُضف مرة ثانية.`
      : `تم ترحيل التوريد ${res.data?.documentNo || ''} بإجمالي ${money(res.data?.totalCostMinor)}.`);
    setD({ place: d.place, doc: '', supplier: d.supplier, lines: [] });
    setKeys((k) => ({ ...k, d: newKey() }));
    setRefresh((n) => n + 1);
  }

  async function postReturn() {
    reset();
    if (!r.branch || !r.variant) return setErr('اختر الفرع والصنف.');
    if (!r.doc.trim() || !r.reason.trim() || !r.qty || Number(r.qty) < 1) return setErr(PC_ERRORS.INVALID_SUPPLIER_RETURN);
    setBusy(true);
    const res = await db.rpc('console_post_supplier_return', {
      p_branch: r.branch, p_variant: r.variant, p_quantity: Number(r.qty), p_reason: r.reason,
      p_document_no: r.doc.trim(), p_receipt_document: r.receiptDoc || null, p_client_key: keys.r, p_supplier: r.supplier.trim() || null,
    });
    setBusy(false);
    if (res.error) {
      // The refusal may be caused by a balance that moved after the form read it, so re-read before pointing the clerk at a number.
      const [fresh, freshDeliveries] = await Promise.all([onHand(r.branch, r.variant), deliveriesFor(r.branch, r.variant)]);
      setR((cur) => ({ ...cur, onHand: fresh, deliveries: freshDeliveries }));
      if (String((res.error as any)?.message || '').includes('RETURN_EXCEEDS_ON_HAND') && fresh != null)
        return setErr(`الكمية أكبر من رصيد الفرع — الرصيد الحالي ${fresh}.`);
      return setErr(pcError(res.error));
    }
    setOk(res.data?.applied === false
      ? 'هذا المرتجع مُسجَّل بالفعل ولم يُخصم مرتين.'
      : `تم تسجيل المرتجع${res.data?.supplier ? ' للمورد ' + res.data.supplier : ''}${r.receiptDoc ? ' على التوريد ' + r.receiptDoc : ''}. الرصيد بعد الخصم: ${res.data?.onHandAfter ?? '—'}.`);
    setR({ branch: r.branch, variant: '', qty: '', reason: '', doc: '', supplier: r.supplier, receiptDoc: '', onHand: null, deliveries: [] });
    setKeys((k) => ({ ...k, r: newKey() }));
    setRefresh((n) => n + 1);
  }

  // A count posts straight to the ledger, and one click added a real unit to the main warehouse during the audit.
  // The numbers are shown once more before anything is written, with the balance each line will leave behind.
  const [confirmCount, setConfirmCount] = useState(false);
  const countDeltas = c.lines.map((l, i) => ({ row: i + 1, expected: l.expected, counted: Number(l.counted), delta: l.expected == null ? null : Number(l.counted) - Number(l.expected) }));

  async function postCount() {
    reset();
    if (!c.branch) return setErr('اختر الفرع.');
    if (!c.lines.length) return setErr('أضف سطرًا واحدًا على الأقل.');
    if (c.lines.some((l) => !l.variant)) return setErr('كل سطر يحتاج صنفًا.');
    if (c.lines.some((l) => l.counted === '' || Number(l.counted) < 0)) return setErr('كل سطر يحتاج الكمية المعدودة. اكتب 0 لو الرف فاضي.');
    // The server refuses a count with no reason; checking here saves a round trip and says the same thing the server says.
    if (!c.reason.trim()) return setErr('اكتب سبب الجرد — النظام يسجّله مع الفرق ولا يقبل جردًا بلا سبب.');
    if (!confirmCount) { setConfirmCount(true); return; }
    setBusy(true);
    const res = await db.rpc('console_post_count', {
      p_branch: c.branch, p_reason: c.reason,
      p_lines: c.lines.map((l) => ({ variantId: l.variant, counted: Number(l.counted) })),
      p_client_key: keys.c,
    });
    setBusy(false);
    if (res.error) return setErr(pcError(res.error));
    const adj = (res.data?.lines || []).filter((x: any) => x.delta !== 0).length;
    setOk(res.data?.applied === false ? 'هذا الجرد مُسجَّل بالفعل ولم يُطبَّق مرتين.' : `تم تسجيل الجرد: ${adj} تعديل على الرصيد.`);
    setC({ branch: c.branch, reason: '', lines: [] });
    setConfirmCount(false);
    setKeys((k) => ({ ...k, c: newKey() }));
    setRefresh((n) => n + 1);
  }

  async function postIntake() {
    reset();
    if (!i.location) return setErr('اختر المخزن المستلم.');
    if (!i.variant) return setErr('اختر الصنف.');
    if (!i.qty || Number(i.qty) < 1) return setErr('الكمية يجب أن تكون 1 على الأقل.');
    setBusy(true);
    const res = await db.rpc('post_stock_intake', {
      p_location: i.location, p_lines: [{ variantId: i.variant, quantity: Number(i.qty) }], p_reason: i.reason || null,
    });
    setBusy(false);
    if (res.error) return setErr(pcError(res.error));
    // The intake document is the proof the stock moved: read the row the function returned before saying it was posted.
    if (!res.data) return setErr(MISSING_ROW);
    const { row: intake, error: intakeRead } = await readBack(db, 'stock_intakes', { id: String(res.data) }, 'id,document_no,status,location_id');
    if (intakeRead) return setErr(UNCONFIRMED);
    if (!intake) return setErr('مستند الاستلام مش موجود بعد الترحيل. ' + MISSING_ROW);
    setOk(`تم ترحيل مستند الاستلام ${intake.document_no} وتحديث رصيد المخزن.`);
    setI({ ...i, variant: '', qty: '1', reason: '' });
    setRefresh((n) => n + 1);
  }

  const tabs: [typeof tab, string][] = [['receipts', 'توريد من مورد'], ['intake', 'استلام بدون مورد'], ['returns', 'مرتجعات الموردين'], ['counts', 'الجرد']];
  // Every shelf that can receive goods: the branches and the central warehouse, never the online store.
  const placePick = (value: string, onPick: (v: string) => void) => (
    <label className="form-field"><span>المكان المستلم</span>
      <select value={value} onChange={(e) => onPick(e.target.value)} required>
        <option value="">اختر المكان</option>
        {allLocs.filter((l) => l.kind !== 'online').map((l) => <option key={l.id} value={l.id}>{l.name}{l.kind === 'main_warehouse' ? ' (المخزن)' : ''}</option>)}
      </select>
    </label>
  );
  const branchPick = (value: string, onPick: (v: string) => void) => (
    <label className="form-field"><span>الفرع</span>
      <select value={value} onChange={(e) => onPick(e.target.value)} required>
        <option value="">اختر الفرع</option>
        {locs.map((l) => <option key={l.id} value={l.branch_id}>{l.name}</option>)}
      </select>
    </label>
  );
  const variantPick = (value: string, onPick: (v: string) => void) => (
    <label className="form-field"><span>الصنف</span>
      <VariantPicker value={value} onChange={(id) => onPick(id)} />
    </label>
  );

  return <>
    <div className="tab-row row-8-wrap" role="tablist">
      {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'primary-action' : 'secondary-action'} onClick={() => { setTab(k); setPickedTab(true); reset(); }}>{l}</button>)}
    </div>
    {err && <div className="notice error" role="alert">{err}</div>}
    {ok && <div className="notice success" role="status">{ok}</div>}

    {tab === 'receipts' && <PcBox title="توريد جديد" sub="المورد ورقم المستند وسطور بالكمية وتكلفة الوحدة. الإجمالي يُحسب قبل الترحيل، والتكلفة المرجحة يُحسبها النظام بعد الترحيل.">
      <div className="form-grid stack-12">
        {placePick(d.place, (v) => setD({ ...d, place: v }))}
        <label className="form-field"><span>المورد</span><input value={d.supplier} onChange={(e) => setD({ ...d, supplier: e.target.value })} list="pc-suppliers" placeholder="اسم المورد" />
          <datalist id="pc-suppliers">{suppliers.map((s) => <option key={s.id} value={s.name} />)}</datalist></label>
        <label className="form-field"><span>رقم المستند</span><input value={d.doc} onChange={(e) => setD({ ...d, doc: e.target.value })} placeholder="اتركه فارغًا ليُولَّد تلقائيًا" /></label>
      </div>
      <div className="mt-12-stack">
        {d.lines.map((l, i) => (
          <div key={i} className="form-row-3">
            <label className="form-field"><span>الصنف</span>
              <VariantPicker value={l.variant} onChange={(id) => { const lines = [...d.lines]; lines[i] = { ...l, variant: id }; setD({ ...d, lines }); }} /></label>
            <label className="form-field"><span>الكمية</span><input type="number" min={1} value={l.qty} onChange={(e) => { const lines = [...d.lines]; lines[i] = { ...l, qty: e.target.value }; setD({ ...d, lines }); }} /></label>
            <label className="form-field"><span>تكلفة الوحدة</span><input type="number" min={0} step="0.01" value={l.cost} onChange={(e) => { const lines = [...d.lines]; lines[i] = { ...l, cost: e.target.value }; setD({ ...d, lines }); }} /></label>
            <button className="secondary-action" onClick={() => setD({ ...d, lines: d.lines.filter((_, j) => j !== i) })}>حذف</button>
          </div>
        ))}
        <div className="row-10-wrap">
          <button className="secondary-action" onClick={() => setD({ ...d, lines: [...d.lines, { variant: '', qty: '1', cost: '' }] })}>إضافة سطر</button>
          <b>الإجمالي: {fmt(deliveryTotal)}</b>
          <BusyButton className="primary-action" busy={busy} busyLabel="جارٍ ترحيل التوريد…" onClick={postDelivery}>ترحيل التوريد</BusyButton>
        </div>
      </div>
    </PcBox>}

    {tab === 'returns' && <PcBox title="مرتجع للمورد" sub="الكمية محدودة برصيد الفرع، والسبب مطلوب. التكلفة تُؤخذ من متوسط التكلفة وقت الخروج.">
      <div className="form-grid stack-12">
        {branchPick(r.branch, (v) => {
          setR((cur) => ({ ...cur, branch: v, onHand: null, deliveries: [] }));
          // The balance belongs to the branch, so a branch change re-reads it for the item already chosen.
          const variant = rRef.current.variant;
          if (!variant) return;
          void onHand(v, variant).then((hand) => setR((cur) => (cur.branch === v && cur.variant === variant ? { ...cur, onHand: hand } : cur)));
        })}
        {variantPick(r.variant, (v) => {
          const branch = rRef.current.branch;
          setR((cur) => ({ ...cur, variant: v, onHand: null, receiptDoc: '', deliveries: [] }));
          void Promise.all([onHand(branch, v), deliveriesFor(branch, v)]).then(([hand, dels]) =>
            setR((cur) => (cur.variant === v ? { ...cur, onHand: hand, deliveries: dels } : cur)));
        })}
        <label className="form-field"><span>التوريد المرتجع منه</span>
          <select value={r.receiptDoc} onChange={(e) => setR({ ...r, receiptDoc: e.target.value })}>
            <option value="">بدون ربط بتوريد</option>
            {r.deliveries.map((x) => <option key={x.documentNo} value={x.documentNo}>{x.documentNo} · متبقٍ {x.remaining}</option>)}
          </select></label>
        <label className="form-field"><span>الكمية {r.onHand != null && <small>· رصيد الفرع {r.onHand}{r.receiptDoc && ` · متبقٍ من التوريد ${r.deliveries.find((x) => x.documentNo === r.receiptDoc)?.remaining ?? 0}`}</small>}</span>
          <input type="number" min={1} max={Math.min(r.onHand ?? Infinity, r.receiptDoc ? (r.deliveries.find((x) => x.documentNo === r.receiptDoc)?.remaining ?? 0) : Infinity) || undefined} value={r.qty} onChange={(e) => setR({ ...r, qty: e.target.value })} /></label>
        <label className="form-field"><span>السبب</span><input value={r.reason} onChange={(e) => setR({ ...r, reason: e.target.value })} required /></label>
        <label className="form-field"><span>رقم مستند المرتجع</span><input value={r.doc} onChange={(e) => setR({ ...r, doc: e.target.value })} required placeholder="مثال: RET-7002" /></label>
        <label className="form-field"><span>المورد</span><input value={r.supplier} onChange={(e) => setR({ ...r, supplier: e.target.value })} list="pc-return-suppliers" placeholder={r.receiptDoc ? 'فاضي يعني مورد التوريد المختار' : 'اسم المورد'} />
          <datalist id="pc-return-suppliers">{suppliers.map((s) => <option key={s.id} value={s.name} />)}</datalist>
          {r.receiptDoc && !r.supplier.trim() && r.deliveries.find((x) => x.documentNo === r.receiptDoc)?.supplierName && <small>هيتسجل باسم {r.deliveries.find((x) => x.documentNo === r.receiptDoc)?.supplierName}.</small>}
        </label>
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 12, flexWrap: 'wrap' }}>
        {r.onHand != null && r.qty && <b>الرصيد بعد الخصم: {r.onHand - Number(r.qty || 0)}</b>}
        <BusyButton className="primary-action" busy={busy} busyLabel="جارٍ تسجيل المرتجع…" onClick={postReturn}>تسجيل المرتجع</BusyButton>
      </div>
    </PcBox>}

    {tab === 'counts' && <PcBox title="جرد جديد" sub="الرصيد المتوقع يأتي من النظام لا من الإدخال، والفرق يُحسب ويُطبَّق عند الترحيل.">
      <div className="form-grid stack-12">
        {branchPick(c.branch, (v) => setC({ ...c, branch: v, lines: [] }))}
        <label className="form-field"><span>سبب الجرد</span><input value={c.reason} onChange={(e) => setC({ ...c, reason: e.target.value })} required /></label>
      </div>
      <div className="mt-12-stack">
        {c.lines.map((l, i) => (
          <div key={i} className="form-row-3">
            <label className="form-field"><span>الصنف</span>
              {/* The expected balance is read from the database, so the answer lands a moment after the pick. Writing the
                  form back from the snapshot taken before that await erased whatever was typed in between - the counted
                  quantity of this row, or a pick in another row. The update merges into the form as it is by then. */}
              <VariantPicker value={l.variant} onChange={async (id) => {
                const hand = await onHand(c.branch, id);
                setC((cur) => ({ ...cur, lines: cur.lines.map((row, j) => (j === i ? { ...row, variant: id, expected: hand } : row)) }));
              }} /></label>
            <label className="form-field"><span>المتوقع في النظام</span><input readOnly value={l.expected ?? ''} placeholder="—" /></label>
            <label className="form-field"><span>الكمية المعدودة</span><input type="number" min={0} value={l.counted} onChange={(e) => { const lines = [...c.lines]; lines[i] = { ...l, counted: e.target.value }; setC({ ...c, lines }); }} /></label>
            <button className="secondary-action" onClick={() => setC({ ...c, lines: c.lines.filter((_, j) => j !== i) })}>حذف</button>
            {l.expected != null && l.counted !== '' && <small style={{ gridColumn: '1 / -1', color: Number(l.counted) - l.expected === 0 ? '#38714d' : '#a64c46' }}>
              التعديل الذي سيُطبَّق: {Number(l.counted) - l.expected > 0 ? '+' : ''}{Number(l.counted) - l.expected}
            </small>}
          </div>
        ))}
        <div className="row-10-wrap">
          <button className="secondary-action" disabled={!c.branch} onClick={() => setC({ ...c, lines: [...c.lines, { variant: '', counted: '', expected: null }] })}>إضافة سطر</button>
          <BusyButton className="primary-action" busy={busy} busyLabel="جارٍ ترحيل الجرد…" onClick={postCount}>ترحيل الجرد</BusyButton>
        </div>
      </div>
      {confirmCount && (
        <Modal title="تأكيد ترحيل الجرد" onClose={() => setConfirmCount(false)}>
          <p className="form-hint">الترحيل بيكتب حركة مخزون حقيقية على الرصيد. راجع الفروق قبل ما تأكد.</p>
          <table className="ops-table"><thead><tr><th>السطر</th><th>المتوقع</th><th>المعدود</th><th>الفرق</th><th>الرصيد بعد الترحيل</th></tr></thead>
            <tbody>{countDeltas.map((row) => (
              <tr key={row.row}><td>{row.row}</td><td>{row.expected ?? '—'}</td><td>{row.counted}</td>
                <td>{row.delta == null ? '—' : `${row.delta > 0 ? '+' : ''}${row.delta}`}</td><td>{row.counted}</td></tr>
            ))}</tbody>
          </table>
          <div className="row-10-wrap">
            <BusyButton className="primary-action" busy={busy} busyLabel="جارٍ الترحيل…" onClick={postCount}>تأكيد الترحيل</BusyButton>
            <button type="button" className="secondary-action" onClick={() => setConfirmCount(false)}>رجوع للتعديل</button>
          </div>
        </Modal>
      )}
    </PcBox>}

    {tab === 'intake' && <PcBox title="استلام بدون مورد" sub="بضاعة دخلت المخزن بلا مورد أو تكلفة: رقم المستند يتولّد تلقائيًا والحركة تُسجَّل في دفتر المخزون.">
      <div className="form-grid" style={{ display: 'grid', gap: 12 }}>
        {/* Goods enter the company at a warehouse, never at a branch: the database refuses a branch by name
            (STOCK_ENTERS_AT_THE_WAREHOUSE), so the list does not offer one and the form cannot be filled wrongly. */}
        <label className="form-field"><span>المخزن المستلم</span>
          <select value={i.location} onChange={(e) => setI({ ...i, location: e.target.value })} required>
            <option value="">اختر المخزن</option>
            {allLocs.filter((l) => l.kind === 'main_warehouse' || l.kind === 'warehouse').map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          {!allLocs.some((l) => l.kind === 'main_warehouse' || l.kind === 'warehouse') && <small className="muted">مفيش مخزن مسجل — سجّل مخزن رئيسي من الفروع الأول.</small>}
        </label>
        {variantPick(i.variant, (v) => setI({ ...i, variant: v }))}
        <label className="form-field"><span>الكمية</span><input type="number" min={1} step={1} value={i.qty} onChange={(e) => setI({ ...i, qty: e.target.value })} /></label>
        <label className="form-field"><span>ملاحظات</span><input value={i.reason} onChange={(e) => setI({ ...i, reason: e.target.value })} placeholder="اختياري" /></label>
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 12 }}>
        <BusyButton className="primary-action" busy={busy} busyLabel="جارٍ الترحيل…" onClick={postIntake}>ترحيل مستند الاستلام</BusyButton>
      </div>
    </PcBox>}

    {tab === 'intake' && <IntakeTable db={db} companyId={companyId} locations={allLocs} refreshKey={refresh} role="admin" />}

    {tab === 'receipts' && <ServerTable db={db} table="purchase_receipts" base={[['company_id', 'eq', companyId]]} refreshKey={refresh}
      select="id,document_no,supplier_name,occurred_at,total_cost_minor,cashier_name,source,branches(name),locations(name),purchase_receipt_lines(quantity,unit_cost_minor,cost_after_minor,till_cost_after_minor,on_hand_before,on_hand_after)"
      searchColumns={['document_no', 'supplier_name']} searchPlaceholder="رقم المستند أو المورد…" defaultSort={{ column: 'occurred_at', asc: false }}
      exportName="purchases" canExport emptyTitle="لا توجد توريدات مسجلة" emptyHint="كل توريد يرسله الفرع أو يُسجَّل هنا يظهر في هذا الجدول."
      columns={[
        { key: 'd', header: 'المستند', sort: 'document_no', render: (r: any) => r.document_no, exportValue: (r: any) => r.document_no },
        { key: 's', header: 'المورد', sort: 'supplier_name', render: (r: any) => r.supplier_name || '—', exportValue: (r: any) => r.supplier_name || '' },
        { key: 'src', header: 'المصدر', render: (r: any) => (r.source === 'console' ? 'المكتب' : 'الفرع'), exportValue: (r: any) => (r.source === 'console' ? 'المكتب' : 'الفرع') },
        { key: 'where', header: 'المكان', render: (r: any) => r.branches?.name || (r.locations?.name ? `${r.locations.name} (المخزن)` : '—'), exportValue: (r: any) => r.branches?.name || r.locations?.name || '' },
        { key: 'l', header: 'الأصناف', render: (r: any) => { const ls = r.purchase_receipt_lines || []; const q = ls.reduce((n: number, x: any) => n + (x.quantity || 0), 0); return `${ls.length} سطر · ${q} قطعة`; },
          exportValue: (r: any) => (r.purchase_receipt_lines || []).reduce((n: number, x: any) => n + (x.quantity || 0), 0) },
        { key: 'c', header: 'تكلفة الوحدة بعد التوريد', render: (r: any) => (r.purchase_receipt_lines || []).map((x: any, i: number) => {
            const diff = x.till_cost_after_minor != null && x.cost_after_minor != null && Number(x.till_cost_after_minor) !== Number(x.cost_after_minor);
            return <span key={i} className="block">{money(x.cost_after_minor)}{diff && <small style={{ color: '#a64c46' }}> (الفرع: {money(x.till_cost_after_minor)})</small>}</span>;
          }) },
        { key: 't', header: 'الإجمالي', sort: 'total_cost_minor', render: (r: any) => money(r.total_cost_minor), exportValue: (r: any) => Number(r.total_cost_minor) / 100 },
        { key: 'w', header: 'الكاشير', render: (r: any) => r.cashier_name || '—' },
        { key: 'o', header: 'التاريخ', sort: 'occurred_at', render: (r: any) => when(r.occurred_at), exportValue: (r: any) => r.occurred_at },
      ]} />}

    {tab === 'returns' && <ServerTable db={db} table="supplier_return_documents" base={[['company_id', 'eq', companyId]]} refreshKey={refresh}
      select="id,document_no,supplier_name,receipt_document_no,occurred_at,quantity,value_minor,line_count,reason,cashier_name,lines"
      searchColumns={['document_no', 'supplier_name', 'reason']} searchPlaceholder="رقم مستند المرتجع أو المورد أو السبب…" defaultSort={{ column: 'occurred_at', asc: false }}
      exportName="supplier-returns" canExport emptyTitle="لا توجد مرتجعات للمورد"
      columns={[
        { key: 'd', header: 'المستند', sort: 'document_no', render: (r: any) => r.document_no || <small className="muted-ink">بلا مستند</small>, exportValue: (r: any) => r.document_no || 'بلا مستند' },
        { key: 'l', header: 'الأسطر', render: (r: any) => <span>{(r.lines || []).map((x: any, i: number) => <span key={i} className="block">{x.sku || x.variantId} × {x.quantity}</span>)}</span>,
          exportValue: (r: any) => (r.lines || []).map((x: any) => `${x.sku || x.variantId} × ${x.quantity}`).join(' / ') },
        { key: 'sp', header: 'المورد', sort: 'supplier_name', render: (r: any) => r.supplier_name || <small className="muted-ink">بلا مورد</small>, exportValue: (r: any) => r.supplier_name || '' },
        { key: 'rd', header: 'ضد توريد', render: (r: any) => r.receipt_document_no || <small className="muted-ink">غير مرتبط</small>, exportValue: (r: any) => r.receipt_document_no || '' },
        { key: 'q', header: 'إجمالي القطع', sort: 'quantity', render: (r: any) => r.quantity, exportValue: (r: any) => r.quantity },
        { key: 'v', header: 'قيمة المرتجع', sort: 'value_minor', render: (r: any) => money(r.value_minor), exportValue: (r: any) => Number(r.value_minor || 0) / 100 },
        { key: 'r', header: 'السبب', render: (r: any) => r.reason || '—', exportValue: (r: any) => r.reason || '' },
        { key: 'w', header: 'الكاشير', render: (r: any) => r.cashier_name || '—' },
        { key: 'o', header: 'التاريخ', sort: 'occurred_at', render: (r: any) => when(r.occurred_at), exportValue: (r: any) => r.occurred_at },
      ]} />}

    {tab === 'counts' && <ServerTable db={db} table="stock_counts" base={[['company_id', 'eq', companyId]]} refreshKey={refresh}
      select="id,count_id,reason,occurred_at,cashier_name,stale_lines,stale_max_diff,stock_count_lines(expected,counted,delta,cloud_on_hand)"
      searchColumns={['reason']} searchPlaceholder="سبب الجرد…" defaultSort={{ column: 'occurred_at', asc: false }}
      exportName="stock-counts" canExport emptyTitle="لا يوجد جرد مسجل"
      columns={[
        { key: 'r', header: 'السبب', render: (r: any) => r.reason || '—', exportValue: (r: any) => r.reason || '' },
        // A count whose lines did not arrive is not a count of nothing: the row's own totals are written from those
        // lines, so the screen says it cannot report instead of claiming «مطابق» (see lib/stock-counts.ts).
        { key: 'l', header: 'الأسطر', render: (r: any) => {
            const rows = Array.isArray(r.stock_count_lines) ? r.stock_count_lines : null;
            return rows && rows.length
              ? countLinesText(rows)
              : <span className="state grey" title="الأسطر مش واصلة من قاعدة البيانات">{countLinesText(rows)}</span>;
          }, exportValue: (r: any) => countLinesText(r.stock_count_lines) },
        { key: 'f', header: 'رف مختلف عن النظام', render: (r: any) => {
            const verdict = shelfVerdict(r.stock_count_lines, r.stale_lines, r.stale_max_diff);
            return <span className={`state ${verdict.tone}`}>{verdict.text}</span>;
          }, exportValue: (r: any) => shelfVerdict(r.stock_count_lines, r.stale_lines, r.stale_max_diff).text },
        { key: 'w', header: 'الكاشير', render: (r: any) => r.cashier_name || '—' },
        { key: 'o', header: 'التاريخ', sort: 'occurred_at', render: (r: any) => when(r.occurred_at), exportValue: (r: any) => r.occurred_at },
      ]} />}

    {tab === 'receipts' && <p className="subtle-note block">
      الموردون المسجلون: {suppliers.length ? suppliers.map((s) => s.name).join(' · ') : 'لا يوجد بعد — يُسجَّل المورد من أول توريد.'}
    </p>}
  </>;
}
