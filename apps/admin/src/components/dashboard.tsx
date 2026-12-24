'use client';
import { readReferenceCache, writeReferenceCache, bustReferenceCache } from '../lib/reference-cache';
import { readSessionPerms, writeSessionPerms } from '../lib/session-perms-cache';
import { bustOverviewCache } from '../lib/overview-cache';
import dynamic from 'next/dynamic';

// The receipt designer is a whole editor with its own canvas and print preview. It is opened from one screen, so it is
// not part of the JavaScript a person downloads to see the sidebar.
const ReceiptDesignPanel = dynamic(() => import('./receipt-design-panel'), { ssr: false, loading: () => <div className="loading-line"><span/>جارٍ تحميل مصمم الإيصال…</div> });

import { friendlyDbError } from '@/lib/errors';
import { saveReturn } from '@/lib/return-save';
import { transferOutcome, callTransferWithRetry, isTransferBusy, transferBusyMessage, type TransferAction } from '@/lib/transfer-result';
import { startSessionCheck } from '@/lib/session-boot';
import { readCachedProfile, saveCachedProfile, clearCachedProfile } from '@/lib/session-cache';
import { startKeepalive } from '@/lib/session-keepalive';
import { attendanceScope, scopeAttendancePeople } from '@/lib/attendance-scope';
import { CatalogActionMessage, catalogRequest, validateCatalogImage } from "@/lib/catalog-requests";
import { printDocument } from "@/lib/print-document";
import { perfSummary } from '@/lib/perf';
import { ComponentType, FormEvent, Fragment, ReactNode, useContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { withoutOnlineBranch } from '@/lib/branches';
import { TablePager, usePager } from './table-pager';
import {
  Activity, Clipboard, ArrowDownToLine, ArrowLeft, ArrowRight, ArrowRightLeft, ArrowUpFromLine, BarChart3, Bell, Boxes, CalendarClock,
  Check, ChevronDown, CircleHelp, ClipboardCheck, Clock3, Command, FileBarChart, FileText, Filter, Gauge,
  LayoutDashboard, LogOut, Menu, Package, Plus, RefreshCw, Search, Settings, ShieldCheck, ShoppingBag,
  ShoppingCart, Star, Store, Trash2, Truck, Users, Wallet, Wifi, WifiOff, X
} from 'lucide-react';
import { getSupabase, getSupabaseConfigStatus } from '@/lib/supabase';
import { revalidateStore } from '@/lib/revalidate-store';
import NotificationBell from './notification-bell';
import PanelBoundary from './panel-boundary';
import { workerFetch, SESSION_EXPIRED_EVENT } from '@/lib/authed-fetch';
import { useDismissable } from '@/lib/dismissable';
import { withSessionRetry } from '@/lib/supabase-call';
import VariantPicker, { DbContext, BusyContext } from './variant-picker';
import { fetchAllPages } from '../lib/table-utils';
import { fmt as fmtNumber, fmtDateTime, fmtMoney } from '@/lib/format';
import { normalizeEgypt } from '@/lib/phone';
import { scopeStaff } from '@/lib/staff-scope';

// Every screen below is its own chunk, fetched the first time it is opened. The login screen and the
// shell used to ship the whole console (panels, tables, charts, barcode and QR encoders) before the
// first field could be typed; now they ship what they draw.
function newClientKey(){ return (typeof crypto!=='undefined' && 'randomUUID' in crypto) ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`; }
/**
 * The placeholder while a screen's own code arrives. On a phone that download is the slow part of a first visit, and a
 * bare spinner for twenty seconds reads as a dead page: it says what it is waiting for after a moment, and offers a
 * reload once it has plainly been too long.
 */
function ScreenLoading(){
  const [waited,setWaited]=useState(0);
  useEffect(()=>{const t1=window.setTimeout(()=>setWaited(1),5000);const t2=window.setTimeout(()=>setWaited(2),20000);return()=>{window.clearTimeout(t1);window.clearTimeout(t2);};},[]);
  return <div className="loading-line"><span/>جارٍ تحميل الشاشة…{waited>0&&<small style={{marginInlineStart:8,color:'#7a8b80'}}>بننزّل بيانات الشاشة أول مرة، وده بياخد لحظة على الموبايل.</small>}{waited>1&&<button type="button" className="secondary-action" style={{marginInlineStart:8}} onClick={()=>window.location.reload()}>إعادة التحميل</button>}</div>
}
/**
 * The discount two prices represent, to two decimals. Zero when there is no old price, or it is not higher.
 *
 * This used to round to a whole percent, and the field it fills then applied that rounded number: on a 480 price taken
 * from 560 the real discount is 14.29%, the field prefilled 14, and pressing the button the screen itself offered raised
 * the price to 481.60. The percentage shown and the percentage applied are now the same number, and applying it lands
 * back on the price it was read from.
 */
function discountPercentOf(priceMinor:number,compareAtMinor:number|null):number{
  const before=Number(compareAtMinor||0),now=Number(priceMinor||0);
  if(!(before>0)||!(now>0)||before<=now)return 0;
  // Four decimals, because two were not enough to land back on the price the offer was read from: 14.29% of 560 is
  // 479.98, a price nobody set. At four, applying the number the field shows returns the same price.
  return Math.round((1-now/before)*1000000)/10000;
}
/** The price a list price and a percentage produce, in piasters, never below one. */
function priceAfterDiscount(listMinor:number,percent:number):number{
  return Math.max(1,Math.round(listMinor*(100-percent)/100));
}
// A lazily imported screen whose chunk fails to arrive - a deploy that replaced the file names while the tab was open is
// the usual way - used to sit on «جارٍ تحميل الشاشة…» forever with no request and nothing said. The import is tried
// once more, and if it still fails the screen says so and offers a reload instead of pretending to load.
const screen=<P,>(loader:()=>Promise<ComponentType<P>>)=>{
  const load=()=>loader().catch(()=>new Promise<ComponentType<P>>((resolve,reject)=>{setTimeout(()=>loader().then(resolve,reject),400);}));
  const Screen=dynamic<P>(load,{ssr:false,loading:()=> <ScreenLoading/>});
  return function IsolatedScreen(props: P & React.JSX.IntrinsicAttributes){
    const [failed,setFailed]=useState(false);
    useEffect(()=>{let live=true;load().catch(()=>{if(live)setFailed(true);});return()=>{live=false};},[]);
    if(failed)return <div className="data-panel"><div className="notice error" role="alert">لم تفتح هذه الشاشة. الصفحة اتحمّلت قبل تحديث للنظام، والملف المطلوب مش موجود دلوقتي. <button type="button" className="secondary-action" onClick={()=>window.location.reload()}>إعادة تحميل الصفحة</button></div></div>;
    return <PanelBoundary name="workspace-panel"><Screen {...props}/></PanelBoundary>;
  };
};
const Attendance=screen(()=>import('./dashboard-panels').then(m=>m.Attendance));
const Branches=screen(()=>import('./dashboard-panels').then(m=>m.Branches));
const ShiftWindows=screen(()=>import('./dashboard-panels').then(m=>m.ShiftWindows));
const Finance=screen(()=>import('./dashboard-panels').then(m=>m.Finance));
const Intake=screen(()=>import('./dashboard-panels').then(m=>m.Intake));
const Permissions=screen(()=>import('./dashboard-panels').then(m=>m.Permissions));
const PermissionRequest=screen(()=>import('./dashboard-panels').then(m=>m.PermissionRequest));
const AccountPermissions=screen(()=>import('./dashboard-panels').then(m=>m.AccountPermissions));
const Quotas=screen(()=>import('./dashboard-panels').then(m=>m.Quotas));
const Returns=screen(()=>import('./dashboard-panels').then(m=>m.Returns));
const Stock=screen(()=>import('./dashboard-panels').then(m=>m.Stock));
const Transfers=screen(()=>import('./dashboard-panels').then(m=>m.Transfers));
const ApprovalsPanel=screen(()=>import('./governance-panels').then(m=>m.ApprovalsPanel));
const SystemAdminPanel=screen(()=>import('./governance-panels').then(m=>m.SystemAdminPanel));
const TeamAdminPanel=screen(()=>import('./governance-panels').then(m=>m.TeamAdminPanel));
const CustomRolesPanel=screen(()=>import('./custom-roles-panel').then(m=>m.default));
const OverviewPanel=screen(()=>import('./overview-panel').then(m=>m.default));
const OrdersPanel=screen(()=>import('./orders-panel').then(m=>m.default));
const NotificationSettings=screen(()=>import('./notification-settings').then(m=>m.default));
const PurchasingPanel=screen(()=>import('./server-panels').then(m=>m.PurchasingPanel));
const AuditPanel=screen(()=>import('./server-panels').then(m=>m.AuditPanel));
const BranchAvailability=screen(()=>import('./server-panels').then(m=>m.BranchAvailability));
const CashboxLedger=screen(()=>import('./server-panels').then(m=>m.CashboxLedger));
const BackupRunsPanel=screen(()=>import('./server-panels').then(m=>m.BackupRunsPanel));
const CustomersPanel=screen(()=>import('./server-panels').then(m=>m.CustomersPanel));
const SuppliersPanel=screen(()=>import('./server-panels').then(m=>m.SuppliersPanel));
const ExpensesTable=screen(()=>import('./server-panels').then(m=>m.ExpensesTable));
const QuarantinePanel=screen(()=>import('./server-panels').then(m=>m.QuarantinePanel));
const SyncConflictsPanel=screen(()=>import('./server-panels').then(m=>m.SyncConflictsPanel));
const IntakeTable=screen(()=>import('./server-panels').then(m=>m.IntakeTable));
const ModelsPager=screen(()=>import('./server-panels').then(m=>m.ModelsPager));
const ReturnsTable=screen(()=>import('./server-panels').then(m=>m.ReturnsTable));
const SalesPanel=screen(()=>import('./server-panels').then(m=>m.SalesPanel));
const ShiftsPanel=screen(()=>import('./server-panels').then(m=>m.ShiftsPanel));
const StockTable=screen(()=>import('./server-panels').then(m=>m.StockTable));
const TransfersTable=screen(()=>import('./server-panels').then(m=>m.TransfersTable));
const QuotasTable=screen(()=>import('./server-panels').then(m=>m.QuotasTable));
const AttendanceEventsTable=screen(()=>import('./server-panels').then(m=>m.AttendanceEventsTable));
const PermissionGrantsTable=screen(()=>import('./server-panels').then(m=>m.PermissionGrantsTable));
const SettingsVersionsTable=screen(()=>import('./server-panels').then(m=>m.SettingsVersionsTable));
const AttendanceOpsPanel=screen(()=>import('./attendance-ops-panel').then(m=>m.default));
const AttendanceBoard=screen(()=>import('./attendance-board').then(m=>m.default));
const StoreInsightsPanel=screen(()=>import('./store-insights-panel').then(m=>m.default));
const ProviderUsagePanel=screen(()=>import('./provider-usage-panel').then(m=>m.default));
const ReportsPanel=screen(()=>import('./reports-panel').then(m=>m.default));

type Profile = { id:string; company_id:string; branch_id:string|null; full_name:string; role:string };
type ModuleKey = 'overview'|'models'|'labels'|'intake'|'suppliers'|'stock'|'transfers'|'purchasing'|'sales'|'returns'|'orders'|'storefront'|'customers'|'branches'|'quotas'|'attendance'|'shifts'|'finance'|'reports'|'permissions'|'account_permissions'|'audit'|'settings'|'approvals'|'team_admin'|'roles'|'system_admin'|'attendance_ops'|'notifications'|'store_insights'|'provider_usage';
// The storefront module shows the real editor, not a door to it.
const StorefrontSettingsPage = dynamic(() => import('@/components/storefront-settings-panel').then(m => m.StorefrontSettingsPanel), { ssr: false, loading: () => <div className="loading-line"><span/>جارٍ تحميل إدارة المتجر…</div> });

type NavItem = { key:ModuleKey; label:string; icon:any; group:string; roles:string[] };
const ALL_ROLES=['super_admin','admin','branch','stock_keeper','online_manager'];
// Five groups, fourteen entries. Screens that belong together sit under one entry and open as tabs, so the
// sidebar stops being twenty-six lines while every screen stays one click away.
type NavChild = { key: ModuleKey; label: string; roles: string[] };
/**
 * Which permission opens which screen, for accounts whose access comes from a custom role.
 * Only screens with an existing permission key are listed; anything absent here is never opened by a
 * custom role, which is deliberate - a permission that nobody defined should not open a door.
 */
// Which permissions open which screen. A screen opens when the account holds any one of its keys: a branch reads the
// catalogue with catalog.view and the office edits it with catalog.manage, and both belong on «المنتجات والصور».
// A screen with no key here is decided by its role list, so a module nobody has defined a permission for is not
// silently closed to everyone.
const MODULE_PERMISSION:Partial<Record<ModuleKey,string[]>>={
  reports:['reports.view'],
  sales:['sales.view','sales.create'],
  returns:['sales.return'],
  orders:['orders.manage'],
  storefront:['storefront.manage'],
  customers:['customers.manage','customers.create'],
  models:['catalog.view','catalog.manage'],
  stock:['stock.transfer','stock.intake','stock.adjust'],
  transfers:['stock.transfer'],
  purchasing:['stock.intake','stock.adjust'],
  intake:['stock.intake'],
  audit:['audit.view'],
  settings:['settings.manage'],
  branches:['branches.view'],
  team_admin:['staff.manage'],
  attendance:['attendance.manage','attendance.view_all'],
  attendance_ops:['attendance.manage','attendance.leave_decide','attendance.dispute_decide'],
  shifts:['shifts.review'],
  finance:['finance.manage'],
};
type NavItem2 = NavItem & { children?: NavChild[] };
const nav: NavItem2[] = [
  { key: 'overview', label: 'نظرة عامة', icon: LayoutDashboard, group: 'الرئيسية', roles: ['super_admin', 'admin', 'stock_keeper', 'online_manager'] },
  // The shop is one destination with two screens: what the catalogue holds, and the site it feeds.
  { key: 'models', label: 'المنتجات', icon: Package, group: 'المتجر', roles: ['super_admin', 'admin', 'stock_keeper', 'online_manager'],
    children: [
      { key: 'labels', label: 'طباعة الملصقات', roles: ['super_admin', 'admin', 'stock_keeper'] },
    ] },
  { key: 'storefront', label: 'إدارة المتجر', icon: Store, group: 'المتجر', roles: ['super_admin', 'admin', 'online_manager'] },
  // Stock is one destination: the balances, what arrives into them, who it arrives from, and what moves between them.
  { key: 'stock', label: 'المخزون', icon: Boxes, group: 'المخزون والبيع', roles: ['super_admin', 'admin', 'stock_keeper', 'branch'],
    children: [
      { key: 'purchasing', label: 'الاستلام والتوريد', roles: ['super_admin', 'admin', 'stock_keeper'] },
      { key: 'suppliers', label: 'الموردون', roles: ['super_admin', 'admin', 'stock_keeper'] },
      { key: 'transfers', label: 'التحويلات', roles: ['super_admin', 'admin', 'stock_keeper', 'branch'] },
    ] },
  // A sale and its return are one loop, so they share one destination.
  { key: 'sales', label: 'البيع والمرتجعات', icon: ShoppingCart, group: 'المخزون والبيع', roles: ['super_admin', 'admin', 'branch'],
    children: [{ key: 'returns', label: 'المرتجعات', roles: ['super_admin', 'admin', 'branch'] }] },
  { key: 'orders', label: 'الطلبات الإلكترونية', icon: ShoppingBag, group: 'المخزون والبيع', roles: ['super_admin', 'admin', 'online_manager', 'stock_keeper'] },
  { key: 'customers', label: 'العملاء', icon: Users, group: 'المخزون والبيع', roles: ['super_admin', 'admin'] },
  // A branch, the people who work in it, what each of them may do, and what their till may sell offline.
  { key: 'branches', label: 'الفروع والفريق', icon: Store, group: 'الفريق', roles: ['super_admin', 'admin'],
    children: [
      { key: 'team_admin', label: 'الموظفون والحسابات', roles: ['super_admin', 'admin'] },
      { key: 'roles', label: 'الأدوار', roles: ['super_admin', 'admin'] },
      { key: 'quotas', label: 'حصص الأوفلاين', roles: ['super_admin', 'admin'] },
    ] },
  // Attendance is the day, the log, and the leave and dispute that hang off them. The cashier shift is cash.
  { key: 'attendance', label: 'الحضور', icon: CalendarClock, group: 'الفريق', roles: ['super_admin', 'admin', 'branch', 'stock_keeper'],
    children: [
      { key: 'attendance_ops', label: 'الإجازات والاعتراضات', roles: ['super_admin', 'admin', 'branch'] },
    ] },
  { key: 'finance', label: 'الخزائن والمصروفات', icon: Wallet, group: 'الفريق', roles: ['super_admin', 'admin'],
    children: [{ key: 'shifts', label: 'ورديات الكاشير', roles: ['super_admin', 'admin'] }] },
  { key: 'reports', label: 'التقارير', icon: FileBarChart, group: 'الإدارة', roles: ['super_admin', 'admin'],
    children: [
      { key: 'store_insights', label: 'زيارات المتجر', roles: ['super_admin', 'admin'] },
      { key: 'provider_usage', label: 'استهلاك الخدمات', roles: ['super_admin'] },
    ] },
  // Access control, the approvals that grant it, each account's own keys, and the audit trail they leave.
  { key: 'permissions', label: 'الصلاحيات والموافقات', icon: ShieldCheck, group: 'الإدارة', roles: ALL_ROLES,
    children: [
      { key: 'approvals', label: 'الموافقات', roles: ['super_admin', 'admin'] },
      { key: 'account_permissions', label: 'صلاحيات الحسابات', roles: ['super_admin', 'admin'] },
      { key: 'audit', label: 'سجل النشاط', roles: ['super_admin', 'admin'] },
    ] },
  { key: 'settings', label: 'الإعدادات', icon: Settings, group: 'الإدارة', roles: ['super_admin', 'admin'],
    children: [
      { key: 'notifications', label: 'الإشعارات', roles: ['super_admin', 'admin'] },
      { key: 'system_admin', label: 'إعدادات متقدمة', roles: ['super_admin', 'admin'] },
    ] },
];

/**
 * The receiving screen used to have a second address of its own. A bookmark or a link sent to someone still lands on
 * the screen that absorbed it instead of on "الصفحة مش موجودة".
 */
const SCREEN_ALIASES:Record<string,ModuleKey>={ intake:'purchasing' };



const titleMap:Record<ModuleKey,{title:string;description:string;code:string}>={
 overview:{title:'نظرة عامة على النشاط',description:'مؤشرات الفروع والمبيعات والمخزون من قاعدة البيانات المركزية.',code:'BUSINESS OVERVIEW'},
 models:{title:'الموديلات والمنتجات',description:'إدارة الموديلات والأكواد والمقاسات والألوان والأسعار.',code:'PRODUCT CATALOG'},
 labels:{title:'ملصقات المنتجات',description:'إنشاء ملصقات SKU قابلة للطباعة مع QR وCode 128 لكل مقاس ولون.',code:'SKU LABEL STUDIO'},
 suppliers:{title:'الموردون',description:'سجل الموردين اللي بتستلم منهم، وربط مستندات التوريد بأسمائهم.',code:'SUPPLIERS'},
 intake:{title:'الاستلام والتوريد',description:'استلام بضاعة بلا مورد أو تكلفة، مع سجل مستندات الاستلام.',code:'STOCK INTAKE'},
 purchasing:{title:'الاستلام والتوريد',description:'كل ما يدخل المخزن: توريد من مورد بتكلفة، استلام بدون مورد، مرتجع للمورد، وجرد يقارن الرف بالنظام.',code:'RECEIVING'},
 stock:{title:'المخازن والأرصدة',description:'الأرصدة المحسوبة من دفتر حركات المخزون، وليست أرقامًا قابلة للتعديل مباشرة.',code:'INVENTORY'},
 transfers:{title:'التحويلات بين المواقع',description:'إنشاء التحويل واعتماده وإرساله واستلامه كليًا أو جزئيًا.',code:'STOCK TRANSFERS'},
 sales:{title:'الفواتير والمبيعات',description:'سجل الفواتير المرحلة من الفروع مع تتبع حالة المزامنة.',code:'SALES'},
 returns:{title:'المرتجعات والاستبدال',description:'إرجاع القطع على فاتورة أصلية مع تسجيل حركة مخزون عكسية.',code:'RETURNS'},
 orders:{title:'الطلبات الإلكترونية',description:'طلبات الموقع وحجوزات المخزون ومتابعة التأكيد والتجهيز.',code:'ONLINE ORDERS'},
 storefront:{title:'إدارة المتجر الإلكتروني',description:'المنتجات والصور والصفحة الرئيسية والسياسات وألوان المتجر.',code:'STOREFRONT ADMIN'},
 customers:{title:'ملفات العملاء',description:'ملف موحد يعتمد رقم الهاتف بعد تطبيعه لتقليل التكرار.',code:'CUSTOMER RELATIONSHIP'},
 branches:{title:'الفروع والموظفون',description:'الفروع والأجهزة والمستخدمون وأدوار الوصول.',code:'BRANCHES & TEAM'},
 quotas:{title:'تجهيز مخزون الفروع دون اتصال',description:'تحديد كمية آمنة لكل جهاز فرع ومدة صلاحية البيع دون إنترنت.',code:'OFFLINE PROVISIONING'},
 attendance:{title:'الحضور والانصراف',description:'أحداث الحضور واحتساب النقاط وفق قواعد الجدول.',code:'ATTENDANCE'},
 shifts:{title:'ورديات الكاشير',description:'رصيد افتتاحي ومبيعات نقدية وإغلاق ومراجعة الفروقات.',code:'CASHIER SHIFTS'},
 finance:{title:'الخزائن والمصروفات',description:'متابعة الخزائن والحركات المالية والمصروفات المسجلة.',code:'CASH & EXPENSES'},
 store_insights:{title:'زيارات المتجر',description:'عدد الزوار وصفحات الدخول والمنتجات اللي اتشافت.',code:'STORE INSIGHTS'},
 provider_usage:{title:'استهلاك الخدمات',description:'ملخص الاستهلاك من Cloudflare وSupabase وVercel.',code:'PROVIDER USAGE'},
 reports:{title:'التقارير والتحليلات',description:'تقارير حقيقية حسب الفترة والفرع والصنف من البيانات المسجلة.',code:'REPORTING'},
 account_permissions:{title:'صلاحيات الحسابات',description:'صلاحيات كل حساب على حدة، ومن يملك ماذا داخل الشركة.',code:'ACCOUNT ACCESS'},
 permissions:{title:'طلبات التصريح',description:'الموافقات الحساسة لمرة واحدة مع وقت انتهاء وعدد استخدامات.',code:'ACCESS GOVERNANCE'},
 notifications:{title:'إعدادات الإشعارات',description:'اختيار الأحداث اللي توصلك بإشعار واللي ما توصلكش، نوع بنوع.',code:'NOTIFICATIONS'},
 audit:{title:'سجل النشاط',description:'أثر تدقيقي للعمليات المهمة قبل وبعد التغيير.',code:'AUDIT TRAIL'},
 approvals:{title:'الموافقات والصلاحيات',description:'اعرف مين يقدر يعمل إيه، وراجع طلبات الموافقة على العمليات الحساسة.',code:'APPROVALS & ROLES'},
 roles:{title:'الأدوار المخصصة',description:'دور باسم تختاره ومجموعة صلاحيات تحددها، وإسناده إلى حساب فوق دوره الأساسي.',code:'CUSTOM ROLES'},
 team_admin:{title:'إدارة الموظفين والحضور',description:'الأدوار والورديات والجداول وقواعد الألوان والنقاط وتقرير الحضور.',code:'TEAM & ATTENDANCE ADMIN'},
 attendance_ops:{title:'الإجازات والعطلات والاعتراضات',description:'طلبات الإجازة والإذن، اعتراضات الحضور، العطلات الرسمية، الغياب التلقائي وقواعد النقاط حسب النطاق.',code:'ATTENDANCE OPERATIONS'},
 system_admin:{title:'إعدادات النظام المتقدمة',description:'سجل الإعدادات وسياسة المخزون ومفاتيح التشغيل وأجهزة الفروع.',code:'SYSTEM ADMIN'},
 settings:{title:'إعدادات النظام',description:'إعدادات الشركة والسياسات وقوالب الأكواد والفواتير.',code:'SYSTEM SETTINGS'},
};
// Money on this screen goes through the shared formatter, so a figure reads the same here as on the printed invoice.
// The screens whose save can change what a shopper sees. Everything else saves without waking the shop.
const STOREFRONT_SCREENS:ModuleKey[]=['models','storefront','settings'];
const fmt=(minor:number)=>fmtMoney(minor);
const date=(value:string)=>fmtDateTime(value);
const friendlySupabaseAuthError=(message:string,status?:number)=>{
  const value=message.toLowerCase();
  if(value.includes('email not confirmed')) return 'أكّد بريدك الإلكتروني ثم سجّل الدخول مرة أخرى.';
  if(value.includes('invalid login')||status===400&&value.includes('credentials')) return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
  if(/failed to fetch|network request failed|fetch failed/i.test(value)) return 'تحقق من اتصال الإنترنت ثم أعد المحاولة.';
  if(status===429) return 'محاولات دخول كثيرة. انتظر دقيقة ثم أعد المحاولة.';
  console.error('[admin] auth response rejected',{status,message});
  return 'لا يمكن تسجيل الدخول الآن. أعد المحاولة أو تواصل مع مدير النظام.';
};

export default function Dashboard(){
  const [db,setDb]=useState<any>(null);const [profile,setProfile]=useState<Profile|null>(null);const [authReady,setAuthReady]=useState(false);const readyRef=useRef(false);useEffect(()=>{if(authReady)readyRef.current=true;},[authReady]);const [login,setLogin]=useState({email:'',password:''})
  const [loginBusy,setLoginBusy]=useState(false);const [loginError,setLoginError]=useState('');const [profileSetupRequired,setProfileSetupRequired]=useState(false);const [profileSetupError,setProfileSetupError]=useState('');
  // A session that ends mid-edit used to look exactly like a working screen: every write refused, nothing said. When the
  // worker says the session is gone and the refresh did not bring it back, the console says so and keeps what was typed.
  const [sessionLost,setSessionLost]=useState(false);
  useEffect(()=>{const onLost=()=>setSessionLost(true);window.addEventListener(SESSION_EXPIRED_EVENT,onLost);return()=>window.removeEventListener(SESSION_EXPIRED_EVENT,onLost);},[]);
  // The console wears the shop's own name instead of a word baked into the code: the office changes the brand once in
  // the storefront settings and the shop and the console say the same thing. A database that refuses the read leaves
  // the fallback in place - a console that cannot name itself is worse than one that says BIGGEST.
  const [brandName,setBrandName]=useState('BIGGEST');
  // Read once the session is up, not merely when the client exists: before sign-in the row is behind the policy that
  // scopes settings to the company, so the read answers nothing and the console would keep the fallback for ever.
  const brandUserId=profile?.id||'';
  useEffect(()=>{if(!db||!brandUserId)return;let live=true;
    db.from('storefront_settings').select('value').eq('setting_key','brand').maybeSingle()
      .then(({data}:any)=>{const name=String(data?.value?.name||'').trim();if(live&&name)setBrandName(name);})
      .catch(()=>undefined);
    return()=>{live=false};},[db,brandUserId]);
  // An address that names no screen used to leave the previous screen standing under the new address, so a person
  // following an old link read a full page that the URL did not name. That case gets its own page now.
  const [unknownRoute,setUnknownRoute]=useState<string>('');
  const [version,setVersion]=useState(0);const [modelPage,setModelPage]=useState(1);const [modelSearch,setModelSearch]=useState('');const [modelSort,setModelSort]=useState('code');const [modelDir,setModelDir]=useState<'asc'|'desc'>('asc');const [modelCount,setModelCount]=useState(0);const refsLoaded=useRef(false);const modelQ=useRef({page:1,search:'',sort:'code',dir:'asc'});modelQ.current={page:modelPage,search:modelSearch,sort:modelSort,dir:modelDir};const [active,setActive]=useState<ModuleKey>('overview');const [mobileOpen,setMobileOpen]=useState(false);const [search,setSearch]=useState('');const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [loadFailed,setLoadFailed]=useState(false);const [success,setSuccess]=useState('');const [progress,setProgress]=useState('');const [rows,setRows]=useState<any[]>([]);const [locations,setLocations]=useState<any[]>([]);const [variants,setVariants]=useState<any[]>([]);const [categories,setCategories]=useState<any[]>([]);const [branches,setBranches]=useState<any[]>([]);const [employees,setEmployees]=useState<any[]>([]);const [cashboxes,setCashboxes]=useState<any[]>([]);
  // The blank product form, kept in one place: the form is cleared back to it after a product is created, so the
  // next product never starts on the last one's code and name.
  const BLANK_MODEL_FORM={code:'',name:'',price:'',category:'',description:'',sizes:'2XL,3XL,4XL,5XL,6XL,7XL,8XL',colors:'أسود,كحلي,أبيض,رمادي'};
  const [modelForm,setModelForm]=useState(BLANK_MODEL_FORM);
  const [intakeForm,setIntakeForm]=useState({location:'',variant:'',quantity:'1',reason:''});
  const [transferForm,setTransferForm]=useState({from:'',to:'',variant:'',quantity:'1'});
  const [customerForm,setCustomerForm]=useState({name:'',phone:'',governorate:''});
  const [returnForm,setReturnForm]=useState({saleId:'',invoiceNo:'',reason:'استرجاع بناءً على طلب العميل',variant:'',quantity:'1',docNo:'',lines:{} as Record<string,string>});
  const returnDocNo=useRef('');
  // The id a write returned, kept for the read-back that follows it.
  const lastExpenseId=useRef<string|null>(null);
  const recordedAttendanceId=useRef<string|null>(null);
  const [permissionForm,setPermissionForm]=useState({permission:'settings.change',scope:'company',reason:''});
  // The request form used to offer role permissions (catalog.manage, finance.manage…), which request_permission
  // rejects: it only accepts the sensitive actions the database actually gates. Load the real list.
  const [grantableActions,setGrantableActions]=useState<{key:string;label:string}[]>([]);
  const [attendanceForm,setAttendanceForm]=useState({employee:'',event:'clock_in',source:'admin-web',reason:''});
  const [quotaForm,setQuotaForm]=useState({branch:'',variant:'',quantity:'1',days:'7'});
  const [adjustmentForm,setAdjustmentForm]=useState({location:'',variant:'',quantityDelta:'',reason:''});
  const [branchForm,setBranchForm]=useState({code:'',name:''});const [codeTemplate,setCodeTemplate]=useState<any>(null);const [codeAliases,setCodeAliases]=useState<any[]>([]);const [templateForm,setTemplateForm]=useState({separator:'-',modelLength:'4',modelKind:'numeric',colorLength:'2',colorKind:'numeric',sizeLength:'3',sizeKind:'alphanumeric',checkDigit:false,grant:''});
  const [staffForm,setStaffForm]=useState({email:'',fullName:'',password:'',role:'branch',branchId:''});
  const [expenseForm,setExpenseForm]=useState({branch:'',cashbox:'',category:'مصروفات تشغيلية',amount:'',description:''});
  // One key per expense attempt: a double click, or a retry after a dropped answer, sends the same key and the database
  // answers with the expense it already wrote rather than taking the money out of the cashbox twice.
  const [expenseKey,setExpenseKey]=useState(()=>newClientKey());
  // The products screen keeps its own create switch. It used to share one flag with every other module, so a click
  // could toggle a flag that some other screen had left set and open nothing at all - the button looked dead.
  // True once the session question has an answer, or once its deadline has passed. Until then the frame is drawn and
  // the check finishes behind it.
  const [booted,setBooted]=useState(false);
  const [showCreate,setShowCreate]=useState(false);
  const [modelCreate,setModelCreate]=useState(false);const [filters,setFilters]=useState('all');const [canEditCatalog,setCanEditCatalog]=useState(false);
  // The panel bundle is fetched when someone reaches for a screen - hovering or touching the nav - rather than on idle.
  // Warming it on every page load also warmed it on the sign-in screen, where nothing needs it and the extra work showed
  // up as unused JavaScript.
  const warmPanels=()=>{void import('./dashboard-panels').catch(()=>null);};
  // Once the frame is on screen, the panels bundle is fetched while the browser is idle, so the first screen a person
  // opens does not wait for it. Hovering the nav still warms it; this only starts the same work a moment earlier.
  useEffect(()=>{
    if(typeof window==='undefined')return;
    const idle=(window as any).requestIdleCallback;
    const run=()=>{void import('./dashboard-panels').catch(()=>null);};
    if(typeof idle==='function'){const handle=idle(run,{timeout:4000});return()=>{try{(window as any).cancelIdleCallback?.(handle);}catch{}}}
    const timer=window.setTimeout(run,2500);
    return()=>window.clearTimeout(timer);
  },[]);
  const go=(key:ModuleKey)=>{setActive(key);setShowCreate(false);setModelCreate(false);setSearch('');setMobileOpen(false);if(typeof window!=='undefined'&&window.location.hash!=='#/'+key)window.location.hash='#/'+key};
  useEffect(()=>{const read=()=>{const raw=window.location.hash.replace(/^#\/?/,'');const key=SCREEN_ALIASES[raw]||raw;if(key&&(titleMap as any)[key]){setUnknownRoute('');setActive(key as ModuleKey);if(raw!==key)window.location.hash='#/'+key}else if(key){setUnknownRoute(key)}else{setUnknownRoute('')}};read();window.addEventListener('hashchange',read);return()=>window.removeEventListener('hashchange',read)},[]);

  useEffect(()=>{
    const client=getSupabase();setDb(client);if(!client){setAuthReady(true);return;}
    let disposed=false;let lastLoadedUser='';
    // The sidebar is drawn from what the last visit saved, before the session has answered. The session still decides -
    // a "no session" answer clears this and shows the sign-in form - but the console no longer waits for a token refresh
    // to find out whether it may draw a menu it drew last time.
    const cached=readCachedProfile();
    if(cached){setProfile(cached as any);setAuthReady(true);setBooted(true);}
    // A check that never answers left the screen on «جارٍ التحقق من الجلسة…» for good. The watchdog now runs until the
    // screen is actually ready — not until the session resolves — because the profile load can hang just as well, and that
    // is the one I hit: the session came back, the profile query never did, and the screen waited for ever.
    // A cold start on a slow network can leave getSession waiting on a token refresh for the best part of a minute. The
    // screen opens on what it has after six seconds, and a late answer is still adopted: the session check is raced
    // against that clock instead of being waited on, and the losing promise keeps trying in the background.
    const watchdog=window.setTimeout(()=>{
      if(disposed||readyRef.current)return;
      setLoginError('بنحاول نستعيد جلستك… لو مافتحتش خلال لحظات، سجّل الدخول من جديد.');
      setAuthReady(true);
    },6000);
    const loadFromSession=(session:any)=>{
      if(disposed)return;
      if(!session?.user){lastLoadedUser='';setProfile(null);clearCachedProfile();setAuthReady(true);document.documentElement.removeAttribute('data-session');return;}
      if(lastLoadedUser===session.user.id)return;
      lastLoadedUser=session.user.id;
      window.setTimeout(()=>{if(!disposed)void loadProfile(client,session.user);},0);
    };
    // The session is not the screen: three seconds to answer, and the frame is drawn either way. A refresh that takes
    // twelve seconds no longer holds the page - the shell is already up, and the session is adopted the moment it lands.
    const { first, settled } = startSessionCheck(() => client.auth.getSession());
    const adopt=(answer:any)=>{
      if(disposed)return;
      if(answer?.error){setLoginError(`تعذر استعادة جلسة الدخول: ${friendlySupabaseAuthError(answer.error?.message||'')}`);setAuthReady(true);setBooted(true);return;}
      setLoginError('');setAuthReady(true);setBooted(true);
      loadFromSession(answer?.session);
    };
    first.then((answer:any)=>{ if(disposed)return; if(answer.timedOut){setBooted(true);return;} adopt(answer); });
    // A deadline that only cancelled the work would leave a signed-in person on a sign-in card, so the late answer is
    // still taken: the promise the deadline lost is listened to here.
    settled.then((answer:any)=>{ if(disposed||!answer||answer.timedOut||!answer.session)return; adopt(answer); });
    const {data:{subscription}}=client.auth.onAuthStateChange((_event: string, session: any)=>loadFromSession(session));
    // The token is renewed while the person is on some other screen, not on the way in. A refresh inside getSession() on a
    // cold start is what made the first load slow; a refresh every few minutes costs nothing anyone can see.
    const keepalive=startKeepalive({
      getSession:()=>client.auth.getSession(),
      refresh:()=>client.auth.refreshSession(),
      isVisible:()=>typeof document==='undefined'||document.visibilityState==='visible',
    });
    const onVisible=()=>{if(document.visibilityState==='visible')void keepalive.tick();};
    if(typeof document!=='undefined')document.addEventListener('visibilitychange',onVisible);
    return()=>{disposed=true;window.clearTimeout(watchdog);subscription.unsubscribe();keepalive.stop();if(typeof document!=='undefined')document.removeEventListener('visibilitychange',onVisible);};
  },[]);
  async function loadProfile(client:any,user:any){
    const userId=String(user?.id||'');
    if(!userId){setProfile(null);setAuthReady(true);return;}
    const result=await client.from('profiles').select('id,company_id,branch_id,full_name,role,active').eq('id',userId).maybeSingle();
    if(result.error){
      console.error('[admin] cannot read staff profile', result.error);
      setLoginError('تعذر تحميل حسابك. سجّل الدخول مرة أخرى، وإذا تكرر الخطأ تواصل مع مدير النظام.');
      setProfile(null);setAuthReady(true);return;
    }
    // A suspended account has a profile; it is switched off. Telling that person their account is "not set up" sends them
    // to ask for the wrong thing, so the two states are answered separately.
    if(result.data&&result.data.active===false){
      setLoginError('حسابك موقوف. كلّم مدير النظام لإعادة تشغيله.');
      setProfile(null);setAuthReady(true);void client.auth.signOut();return;
    }
    if(!result.data){
      setProfileSetupRequired(true);
      setProfileSetupError('هذا الحساب غير مهيأ: تم إنشاؤه في نظام الدخول لكن بلا سجل موظف نشط. اطلب من السوبر أدمن إعادة الدعوة من لوحة الفروع والموظفين، أو تنشيط الملف ثم سجّل الدخول من جديد.');
      setProfile(null);setAuthReady(true);return;
    }
    setProfileSetupRequired(false);setProfileSetupError('');setLoginError('');setProfile(result.data);saveCachedProfile(result.data);setAuthReady(true);
  }
  const loadData=useCallback(async()=>{
    setLoadFailed(false);
    if(!db||!profile)return;setBusy(true);setError('');
    try{
      // Screens that load their own data (the list in serverDriven below) carry no job here; the map is partial so a
      // dead prefetch can be deleted rather than left behind to typecheck.
      const jobs:Partial<Record<ModuleKey,()=>Promise<any>>>={
        purchasing:()=>Promise.resolve({data:[],error:null}),
        suppliers:()=>Promise.resolve({data:[],error:null}),
        notifications:()=>Promise.resolve({data:[],error:null}),
        roles:()=>Promise.resolve({data:[],error:null}),
        storefront:()=>Promise.resolve({data:[],error:null}),
        // The label studio searches for its product with the shared picker and reads a model's sizes on demand, so this
        // thousand-row list was fetched on every open and passed to a component that never read it.
        labels:async()=>({data:[]}),
        models:async()=>{const COLS='id,code,name,slug,category_id,description,base_price_minor,compare_at_minor,seo_title,seo_description,published,featured,is_new_arrival,audience,fit_segment,cost_minor,active,created_at,categories(name),variants(id,sku,size,color_name,active,barcode,template_version,price_minor),model_images(id,storage_key,sort_order)';const s=modelQ.current.search;const sortCol=({code:'code',name:'name',category:'categories(name)',price:'base_price_minor',visibility:'published'} as Record<string,string>)[modelQ.current.sort]||'code';const sortAsc=modelQ.current.dir!=='desc';const from=(modelQ.current.page-1)*24;if(s){try{const ranked=await db.rpc('search_model_ids',{p_query:s,p_limit:60});if(!ranked.error&&Array.isArray(ranked.data)){const ids=ranked.data.map((row:any)=>row.id);const pageIds=ids.slice(from,from+24);if(!pageIds.length)return {data:[],count:ids.length,error:null};const page=await db.from('models').select(COLS).in('id',pageIds);if(!page.error){const byId=new Map((page.data||[]).map((row:any)=>[row.id,row]));return {data:pageIds.map((id:string)=>byId.get(id)).filter(Boolean),count:ids.length,error:null};}}}catch{/* the ranking function is newer than this build; fall through to the plain filter until it exists */}return db.from('models').select(COLS,{count:'exact'}).eq('company_id',profile.company_id).or(`name.ilike.%${s}%,code.ilike.%${s}%`).order(sortCol,{ascending:sortAsc}).order('id',{ascending:true}).range(from,from+23);}return db.from('models').select(COLS,{count:'exact'}).eq('company_id',profile.company_id).order(sortCol,{ascending:sortAsc}).order('id',{ascending:true}).range(from,from+23)},
        intake:()=>db.from('stock_intakes').select('id,document_no,status,created_at,locations(name),stock_intake_lines(quantity,variants(sku,size,color_name))').eq('company_id',profile.company_id).order('created_at',{ascending:false}).limit(200),
        // The stock screen renders its own paged table (StockTable); this module-level query pulled 5,000 rows
        // with joins and was thrown away, and it was one of the duplicate inventory_balances requests per open.
        stock:()=>Promise.resolve({data:[],error:null}),
        transfers:()=>db.from('transfers').select('id,document_no,status,created_at,from:locations!transfers_from_location_fkey(name),to:locations!transfers_to_location_fkey(name),transfer_lines(variant_id,quantity_sent,quantity_received,variants(sku,size,color_name))').eq('company_id',profile.company_id).order('created_at',{ascending:false}).limit(250),
        sales:()=>{const q=db.from('sales').select('id,invoice_no,total_minor,paid_minor,status,occurred_at,branches(name),customers(name,phone_last4),sale_lines(quantity,unit_price_minor,variants(sku,size,color_name,models(name)))').eq('company_id',profile.company_id); return (profile.role==='branch'&&profile.branch_id?q.eq('branch_id',profile.branch_id):q).order('occurred_at',{ascending:false}).limit(300)},
        returns:()=>{const q=db.from('returns').select('id,document_no,reason,created_at,branches(name),original_sale_id,return_lines(quantity,refund_minor,variants(sku))'); return (profile.role==='branch'&&profile.branch_id?q.eq('branch_id',profile.branch_id):q).order('created_at',{ascending:false}).limit(200)},
        orders:()=>db.from('online_orders').select('id,order_no,status,source,source_campaign,total_minor,created_at,customers(name,phone_last4,governorate),online_order_lines(quantity,unit_price_minor,variants(sku,size,color_name,models(name)))').eq('company_id',profile.company_id).order('created_at',{ascending:false}).limit(250),
        customers:()=>db.from('customers').select('id,name,phone_normalized,phone_last4,governorate,source,tags,created_at').eq('company_id',profile.company_id).order('updated_at',{ascending:false}).limit(500),
        branches:()=>db.from('branches').select('id,code,name,active,kind,shift_start_time,shift_end_time').eq('company_id',profile.company_id).order('name'),
        quotas:()=>db.from('branch_offline_quotas').select('id,branch_id,variant_id,allocated,consumed,valid_until,version,branches(name),variants(sku,size,color_name,models(name))').order('valid_until',{ascending:false}).limit(2000),
        attendance:()=>db.from('attendance_events').select('id,employee_id,event_type,occurred_at,clock_source,points,reason,profiles:profiles!attendance_events_employee_id_fkey(full_name),branches(name)').eq('company_id',profile.company_id).order('occurred_at',{ascending:false}).limit(300),
        shifts:()=>db.from('cash_shifts').select('id,cashier_id,opened_at,closed_at,opening_cash_minor,actual_cash_minor,variance_minor,profiles!cash_shifts_cashier_id_fkey(full_name),branches(name)').order('opened_at',{ascending:false}).limit(200),
        finance:()=>db.from('expenses').select('id,category,amount_minor,description,created_at,branches(name)').eq('company_id',profile.company_id).order('created_at',{ascending:false}).limit(250),
        store_insights:async()=>({data:[]}),provider_usage:async()=>({data:[]}),
        reports:()=>db.from('sales').select('id,total_minor,occurred_at,branch_id').eq('company_id',profile.company_id).order('occurred_at',{ascending:false}).limit(1000),
        account_permissions:async()=>({data:[],error:null}),
        permissions:()=>db.from('permission_grants').select('id,permission,scope,status,reason,remaining_uses,expires_at,created_at,requester:profiles!permission_grants_requested_by_fkey(full_name),approver:profiles!permission_grants_approved_by_fkey(full_name)').eq('company_id',profile.company_id).order('created_at',{ascending:false}).limit(250),
        audit:()=>db.from('audit_logs').select('id,action,entity,entity_id,created_at,profiles(full_name),before_data,after_data').eq('company_id',profile.company_id).order('created_at',{ascending:false}).limit(300),
approvals:async()=>({data:[]}),team_admin:async()=>({data:[]}),attendance_ops:async()=>({data:[]}),system_admin:async()=>({data:[]}),
        settings:()=>db.from('settings_versions').select('id,key,value,version,change_level,created_at,profiles(full_name)').eq('company_id',profile.company_id).order('created_at',{ascending:false}).limit(300),
      };
      const serverDriven=['quotas','attendance','permissions','settings','overview','sales','orders','customers','audit','notifications','attendance_ops','stock','transfers','finance','shifts','returns','reports','intake','store_insights','provider_usage'];const result=serverDriven.includes(active)?{data:[],error:null}:await (jobs[active]?.()??{data:[],error:null});if(result.error)throw new Error(result.error.message);setRows(result.data||[]);if(active==='models')setModelCount(result.count??0);
      // Reference data (locations, branches, cashboxes, staff, categories, the code template) is loaded once per
      // session instead of on every screen switch: it was six requests per switch for data that rarely changes.
      // The reference lists are not needed to paint the screen that was just opened, so they load behind it:
      // waiting for them made the first screen after login pay for the cashboxes list and every staff page.
      if (!refsLoaded.current) void (async () => {
        try {
        const cachedRefs=readReferenceCache(profile.id);
        const [loc,branchRes,cashboxRes,staffAll,categoryRes,grantableRes]=cachedRefs?[cachedRefs.loc,cachedRefs.branch,cachedRefs.cashbox,cachedRefs.staffAll,cachedRefs.category,cachedRefs.grantable]:await Promise.all([db.from('locations').select('id,name,kind,branch_id').eq('company_id',profile.company_id).eq('active',true),db.from('branches').select('id,name,code,active,kind').eq('company_id',profile.company_id).eq('active',true),db.from('cashboxes').select('id,name,branch_id').eq('company_id',profile.company_id).eq('active',true),fetchAllPages<any>((from,to)=>(profile.role==='branch'?db.from('profiles'):db.from('profiles_directory')).select('id,full_name,role,branch_id,active').eq('company_id',profile.company_id).order('full_name').order('id').range(from,to)),db.from('categories').select('id,name').eq('company_id',profile.company_id).eq('active',true).order('name'),db.from('sensitive_actions').select('action_key,description').eq('company_id',profile.company_id).eq('level','grant_required').order('action_key')]);
        setLocations(loc.data||[]);setCategories(categoryRes.data||[]);setBranches((branchRes.data||[]).filter((b:any)=>profile.role!=='branch'||b.id===profile.branch_id));setCashboxes(cashboxRes.data||[]);setEmployees(scopeStaff(staffAll as any[], profile));setGrantableActions(((grantableRes as any)?.data||[]).map((a:any)=>({key:a.action_key,label:a.description||a.action_key})));
        // A minute of these lists, per person: they are read on every console load and change when somebody edits a
        // branch, not while a person walks between screens. Any write clears them (runMutation).
        writeReferenceCache(profile.id,{loc,branch:branchRes,cashbox:cashboxRes,staffAll,category:categoryRes,grantable:grantableRes});const {data:template}=await db.from('code_templates').select('id,version,separator,parts,check_digit,created_at').eq('company_id',profile.company_id).eq('active',true).maybeSingle();setCodeTemplate(template||null);if(template){const {data:aliases}=await db.from('code_value_aliases').select('id,value_key,value_code,label,color_hex,active,used').eq('template_id',template.id).order('value_key').order('value_code');setCodeAliases(aliases||[]);const byKey=(key:string)=>template.parts?.find((part:any)=>part.key===key)||{};setTemplateForm(current=>({...current,separator:template.separator||'-',modelLength:String(byKey('model').length||4),modelKind:byKey('model').kind||'numeric',colorLength:String(byKey('color').length||2),colorKind:byKey('color').kind||'numeric',sizeLength:String(byKey('size').length||3),sizeKind:byKey('size').kind||'alphanumeric',checkDigit:!!template.check_digit}));}else setCodeAliases([]);
        refsLoaded.current = true;
        } catch { /* reference lists retry on the next screen switch */ }
      })();
    }catch(e){console.error('[admin] screen data unavailable',{screen:active,error:e});setError('تعذر تحميل البيانات. اضغط إعادة التحميل للمحاولة مرة أخرى.');setLoadFailed(true)}finally{setBusy(false)}
  },[db,profile,active]);
  useEffect(()=>{void loadData()},[loadData]);
  useEffect(()=>{if(!db||!profile){setCanEditCatalog(false);return}let on=true;db.rpc('can_edit_storefront_setting',{p_company:profile.company_id,p_key:'catalog'}).then(({data}:any)=>{if(on)setCanEditCatalog(data===true)}).catch(()=>{if(on)setCanEditCatalog(false)});return()=>{on=false}},[db,profile]);
  useEffect(()=>{if(active==='models')void loadData()},[modelPage,modelSearch,modelSort,modelDir]); // eslint-disable-line react-hooks/exhaustive-deps

  async function signIn(e:FormEvent){
    e.preventDefault();if(!db)return;setLoginBusy(true);setLoginError('');
    // Read the fields, not React state: the card is on screen before hydration finishes, so the first
    // keystrokes can arrive before any change handler has run.
    const fields=new FormData(e.currentTarget as HTMLFormElement);
    const email=String(fields.get('email')||'').trim();
    const password=String(fields.get('password')||'');
    // Say it in Arabic: the browser's own bubble speaks the browser's language, not the shop's.
    if(!email){setLoginBusy(false);setLoginError('اكتب البريد الإلكتروني.');return;}
    if(!password){setLoginBusy(false);setLoginError('اكتب كلمة المرور.');return;}
    try{const {error}=await db.auth.signInWithPassword({email,password});
      if(error){const message=error.message||'';setLoginError(message.toLowerCase().includes('invalid login')?'البريد الإلكتروني أو كلمة المرور غير صحيحة.':`تعذر تسجيل الدخول: ${friendlySupabaseAuthError(message,(error as any).status)}`);}}
    catch(error){console.error('[admin] sign-in request failed',error);setLoginError('تعذر تسجيل الدخول. تحقق من اتصال الإنترنت ثم أعد المحاولة.');}
    finally{setLoginBusy(false);}
  }
  // Public self-registration is intentionally disabled. The first owner is provisioned
  // through the database setup SQL; subsequent users are created by authorized admins.
    // Signing out does not reload the page, and the table keeps its last answers in a store keyed by the query: the
    // next account in this tab could be served the previous account's rows. The store is cleared here.
    // Signing out does not reload the page, and the shared table keeps its last answers in a store keyed by the query:
    // the next account in this tab could be served the previous account's rows. The store lives on the window, so it
    // is cleared here without pulling the table module into the shell's bundle.
    async function signOut(){await db?.auth.signOut();const store=(globalThis as any).__biggestQueryStore;store?.recent?.clear?.();store?.inFlight?.clear?.();clearCachedProfile();setProfile(null);setRows([])}
  const noticeTimeout=useRef<number|undefined>(undefined);
  const notify=useCallback((message:string)=>{window.clearTimeout(noticeTimeout.current);setSuccess(message);noticeTimeout.current=window.setTimeout(()=>setSuccess(''),4200);},[]);
  useEffect(()=>()=>window.clearTimeout(noticeTimeout.current),[]);
  // A transfer action is reported from the row it leaves behind, not from the call coming back: «اعتماد» used to
  // announce success while the transfer stayed a draft, because the call itself returned without an error.
  // A save is reported from the row it leaves behind, the same rule as the transfers: «نشر على المتجر» announced
  // success while the product stayed a draft, because the screen reported the call returning.
  async function runVerified(action: () => Promise<any>, message: string, verify: () => Promise<string | null>) {
    return runMutation(async () => {
      const result = await action();
      if (result?.error) return result;
      const problem = await verify();
      if (problem) throw new Error(problem);
      return { data: null };
    }, message);
  }
  async function transferAction(kind: TransferAction, id: string, call: () => Promise<any>, message: string) {
    return runMutation(async () => {
      // A transfer that was busy a moment ago is usually free now, so the call is made once more before anything is
      // reported. A row still held by someone else is said in words: the raw code is not something a person can act on.
      const result = await callTransferWithRetry(call);
      if (isTransferBusy(result?.error)) throw new Error(transferBusyMessage(kind));
      if (result?.error) return result;
      const { data, error: readError } = await db.from('transfers').select('status').eq('id', id).maybeSingle();
      // The action was decided from the row's status: a read that failed must stop the action, not be read as «no status».
      if (readError) throw new Error(`تعذر قراءة حالة التحويل (${readError.message}) — ما اتعملش أي إجراء. حدّث الصفحة.`);
      const outcome = transferOutcome(kind, data ?? null);
      if (!outcome.ok) throw new Error(outcome.message);
      return { data: null };
    }, message);
  }
  async function runMutation(action:()=>Promise<any>,message:string|((result:any)=>string)){
    // Every console write goes through here, so this is the one place that has to throw the overview's copy away:
    // a figure on the first screen may not outlive a return, an invoice, an expense or a price the person just saved.
    const bustOverview=()=>{try{bustOverviewCache();bustReferenceCache();}catch{/* the copies are an optimisation, never a condition */}};
    // The save is measured from here: how many requests it took and how long they took. The database answers these
    // in milliseconds, so a save that drags is spending the time on the wire, and this says so instead of leaving
    // «بطيء» as the only evidence.
    const mark=Date.now();
    setBusy(true);setError('');try{const result=await action();if(result?.error){
          const raw:any=result.error;
          const text=typeof raw==='string'?raw:(raw?.message||raw?.details||raw?.hint||JSON.stringify(raw));
          throw new Error(String(text));
        }notify(typeof message==='function'?message(result):message);bustOverview();setShowCreate(false);await loadData();setVersion(v=>v+1);
        // Only the screens whose change the shop can show ask it to refresh, and only a real failure is worth
        // a warning. Stock, transfers and the till do not publish anything a shopper reads directly, and asking
        // for them only earned a refusal: the warning fired on every successful save by every non-editor.
        if(STOREFRONT_SCREENS.includes(active)){
          const outcome=await revalidateStore(db,profile?.company_id||'');
          if(outcome==='failed')notify('تم الحفظ، لكن تعذر إبلاغ المتجر الآن — التغيير يظهر خلال ثوانٍ على أي حال.');
        }
        // A save that took more than eight seconds says what it cost and where the time went. Short saves stay quiet:
        // the number is only worth a person's attention when it explains something they felt.
        const cost=perfSummary(mark);
        if(cost.count)console.info('[admin] save requests',{screen:active,requests:cost.count,totalMs:cost.totalMs,slowest:cost.slowest,repeated:cost.repeated});
        if(cost.totalMs>8000)notify(`${message} · استغرق ${(cost.totalMs/1000).toFixed(1)} ثانية في ${cost.count} طلب${cost.slowest?` (أبطأهم ${(cost.slowest.ms/1000).toFixed(1)} ث على ${cost.slowest.path})`:''}.`);
        return true}catch(e){
        // A refused RPC arrives as a plain object ({message, code, details}), not an Error: read its message
        // instead of stringifying the object to "[object Object]", which hid the real reason.
        if(e instanceof CatalogActionMessage){setError(e.message);return false}
        const raw:any=e;
        const text=typeof raw==='string'?raw:(raw?.message||raw?.error_description||raw?.details||raw?.hint||String(raw||''));
        console.error('[admin] action failed',{screen:active,error:raw});setError(friendlyDbError(String(text)));return false}finally{setBusy(false)}}
  const filtered=useMemo(()=>rows.filter((row:any)=>JSON.stringify(row).toLowerCase().includes(search.toLowerCase())),[rows,search]);
  const sessionRole=profile?.role||'';
  // Who sees the branches screen is the permission's decision, not the role's: branches.view is grantable, so a grant
  // decides it. Until the list arrives the role keeps the screen visible, so a slow read never hides it from an admin.
  const [perms,setPerms]=useState<string[]>([]);
  // Permissions that come from a custom role and nothing else. Empty for every account without one, which is
  // what keeps the menu exactly as it is today for everyone else.
  const [customPerms,setCustomPerms]=useState<string[]>([]);
  // Permissions arrive one request after the first paint. Until they are in, the shell must not "correct"
  // the address to a fallback screen: that rewrite is what made a custom-role screen unreachable by link.
  const [permsReady,setPermsReady]=useState(false);
  // Only once there is a session. This ran on the sign-in screen too, where there is nobody to answer for and the call
  // came back 401 - a console error and a failed request on the one page that should be quiet.
  useEffect(()=>{ if(!db||!profile) return; const cached=readSessionPerms('caller',profile.id); if(cached){setPerms(cached);return;} let live=true; withSessionRetry(db,()=>db.rpc('caller_permissions')).then(({data}:any)=>{ if(live&&Array.isArray(data)){setPerms(data.map(String));writeSessionPerms('caller',profile.id,data.map(String));} }).catch(()=>{}); return ()=>{live=false}; },[db,profile]);
  // A custom role only ever adds. Read the permissions whose source is the custom role, never the union:
  // an account with no custom role gets an empty list, and the menu below falls back to the core role alone.
  useEffect(()=>{if(!db||!profile){setCustomPerms([]);setPermsReady(false);return}const cachedEff=readSessionPerms('effective',profile.id);if(cachedEff){setCustomPerms(cachedEff);setPermsReady(true);return;}let on=true;db.rpc('effective_permissions',{p_profile:profile.id}).then(({data}:any)=>{if(!on)return;const rows=Array.isArray(data)?data:[];const custom=rows.filter((r:any)=>r&&r.allowed===true&&r.source==='custom').map((r:any)=>String(r.permission));setCustomPerms(custom);writeSessionPerms('effective',profile.id,custom);setPermsReady(true)}).catch(()=>{if(on){setCustomPerms([]);setPermsReady(true)}});return()=>{on=false}},[db,profile]);
  // The two roles that manage branches and accounts always see it. The permission list used to be able to hide it from
  // them - `branches.view` missing from the matrix took the screen off the sidebar of the person whose job it is, and
  // with it the child entry where accounts are created and passwords reset. A grant still opens it for anyone else.
  // A key opens a screen; the office's actions inside it are a second question, answered where the actions live. The
  // branches screen stays open to a branch on purpose (branches.view is granted to it) and shows no edit or staff list.
  const OFFICE_ROLES=['super_admin','admin'];
  const canSeeBranches=OFFICE_ROLES.includes(sessionRole)||perms.includes('branches.view');
  // The same floor for the screens whose actions are the office's alone, whatever key an account carries.
  const roleFloor=(key:string)=>!((key==='shifts'||key==='finance')&&!OFFICE_ROLES.includes(sessionRole));
  // The menu follows the company's matrix, for every account and not only a custom role: a screen opens when the
  // account holds one of its keys. That is what puts «التقارير» and «العملاء» in front of a branch that is allowed
  // both, and keeps «الحضور» out of the way of an account whose matrix has no attendance key. The role list is only
  // the fallback for a screen with no key at all, and a permission read that has not answered yet never empties the
  // sidebar: until it lands, the role decides.
  const officeAccount = sessionRole==='super_admin';
  const maySeeByPermission=(item:{key:string})=>{
    const needed=MODULE_PERMISSION[item.key as ModuleKey];
    if (!needed) return false;
    return needed.some(key=>perms.includes(key)||customPerms.includes(key));
  };
  const canSee=(item:{key:string;roles:string[]}) => {
    if (officeAccount) return true;
    if (!roleFloor(item.key)) return false;
    const needed=MODULE_PERMISSION[item.key as ModuleKey];
    if (!needed) return item.roles.includes(sessionRole);
    if (!perms.length && !customPerms.length) return item.roles.includes(sessionRole);
    return maySeeByPermission(item);
  };
  const childrenOf=(item:NavItem2)=>(item.children||[]).filter(child=>canSee(child));
  const allowed=nav.filter(item=>(item.key!=='branches'||canSeeBranches)&&(canSee(item)||childrenOf(item).length>0))
    .map(item=>({ ...item, children: childrenOf(item) }));
  const flatKeys:ModuleKey[]=allowed.flatMap(item=>[item.key,...(item.children||[]).map(child=>child.key)]);
  // The four faces of the stock page are real destinations even though only one of them is a sidebar entry, so they
  // belong in the allowlist too: without them a tab click was bounced straight back to the first screen.
  const currentRole=profile?.role||'';
  // Three stock destinations now: what we hold, what arrives, what moves. The old إدخال البضائع route is kept
  // as an address that lands on the intake tab of the receiving page, so bookmarks and shared links still work.
  const stockTabs:{ key:ModuleKey; label:string; roles:string[] }[]=[
    { key:'stock', label:'المخزون', roles:['super_admin','admin','stock_keeper','branch'] },
    { key:'purchasing', label:'الاستلام والتوريد', roles:['super_admin','admin','stock_keeper'] },
    { key:'transfers', label:'التحويلات', roles:['super_admin','admin','stock_keeper','branch'] },
  ];
  const stockTabKeys:ModuleKey[]=['stock','transfers','intake','purchasing'];
  const visibleStockTabs=stockTabs.filter(tab=>tab.roles.includes(currentRole));
  const routeKeys:ModuleKey[]=[...flatKeys,...visibleStockTabs.map(tab=>tab.key),'intake'];
  // المخازن والأرصدة lists branches. The main warehouse is a stock location, not a branch, so it is not offered there.
  // A branch account works with branch stock only: the main warehouse and the online-store location are
  // company stock, so they are neither offered in its location pickers nor listed as balances for it.
  // A branch account sees its own branch stock and nothing else on المخازن والأرصدة: no other branches,
  // no warehouse, no online store, and no location filter. Other branches' availability stays reachable
  // only through the search in the transfer request flow.
  const branchScoped=profile?.role==='branch';
  const myBranchLocationId=branchScoped?String((locations.find((item:any)=>item.kind==='branch'&&item.branch_id===profile?.branch_id)||{}).id||''):'';
  const visibleLocations=branchScoped?locations.filter((item:any)=>item.kind==='branch'):locations;
  const branchLocations=branchScoped?locations.filter((item:any)=>item.id===myBranchLocationId):visibleLocations.filter((item:any)=>item.kind!=='main_warehouse');
  // المخازن والأرصدة lists the main warehouse's balances, so the warehouse belongs in its pickers too. A branch account
  // still sees only its own branch; a company-wide account gets every location, warehouse first.
  const stockLocations=branchScoped?branchLocations:locations;
  // The place an account works at, used by every form that moves stock: a branch login at its branch's location, a stock
  // keeper at the warehouse, and a company-wide account at none, so it keeps the whole list. The same rule is enforced in
  // the database (my_stock_location, 0195), so the form cannot be talked around.
  const homeLocation = profile?.role==='branch'
    ? locations.find((item:any)=>item.kind==='branch'&&item.branch_id===profile?.branch_id)
    : profile?.role==='stock_keeper' ? locations.find((item:any)=>item.kind==='main_warehouse') : null;
  const homeLocationId = homeLocation?.id ? String(homeLocation.id) : null;
  const ownLocations = homeLocationId ? locations.filter((item:any)=>String(item.id)===homeLocationId) : locations;
  // Stock enters the company at the warehouse and reaches a branch only by transfer, so the intake document offers the
  // warehouse and nothing else - for every account, including an admin.
  const warehouseLocations = locations.filter((item:any)=>item.kind==='main_warehouse');
  const onlineLocationIds = locations.filter((item:any)=>item.kind==='online').map((item:any)=>String(item.id));
  const branchLocationIds=branchScoped?[myBranchLocationId||'00000000-0000-0000-0000-000000000000']:undefined;
  const currentModule:ModuleKey=routeKeys.includes(active)?active:(allowed[0]?.key||'overview');
  const activeParent=allowed.find(item=>item.key===currentModule||(item.children||[]).some(child=>child.key===currentModule));
  // A route the role may not open falls back to the first screen it may open; the address bar has to say so too,
  // otherwise a bookmark or a shared link sits on a URL that names a screen the person is not looking at.
  useEffect(()=>{
    if(typeof window==='undefined')return;
    // A tab is a real destination too: without flatKeys here, opening a child screen bounced straight back to
    // the first entry and the tab could never be used.
    // An address that names no screen at all - an old link, a typo, a screen that was removed - used to keep the
    // previous screen under the wrong URL, so the person believed they were on the page the address named. The
    // address is corrected to the screen actually shown instead.
    if(routeKeys.includes(active))return;
    // Wait for the custom-role permissions before deciding the screen is not allowed: otherwise a link to a
    // screen the role grants is rewritten to the first screen a moment before the grant arrives.
    if(!permsReady)return;
    const fallback=allowed[0]?.key;
    if(fallback&&window.location.hash!=='#/'+fallback)window.location.hash='#/'+fallback;
  },[active,allowed,routeKeys.join(','),permsReady]);
  // Once the custom-role permissions are in, adopt the screen the address actually names. Without this, a link
  // to a screen the role grants was rewritten to the fallback before the grant arrived, and the person landed
  // on a different screen than the one they asked for.
  useEffect(()=>{
    if(typeof window==='undefined'||!permsReady)return;
    const key=window.location.hash.replace(/^#\/?/,'');
    if(!key||key===active)return;
    if(routeKeys.includes(key as ModuleKey))setActive(key as ModuleKey);
  },[permsReady,routeKeys.join(','),active]);
  const groups=[...new Set(allowed.map(x=>x.group))];
  // The destination the current screen belongs to, so the tab strip under the page title lists its siblings.
  const activeGroup=allowed.find(item=>item.key===currentModule||(item.children||[]).some(child=>child.key===currentModule));

  // The sign-in stage is the page's main content, not a div among others: it is the one thing a screen reader should be
  // able to jump to, and the only failing accessibility audit on the console was that it was not a landmark.
  const loginCard=(checking:boolean)=><main className="auth-stage">
    <div className="auth-card auth-card-wide auth-pre auth-in"><img src="/brand/logo-black-2.webp" alt={brandName}/><span className="eyebrow">{brandName} · RETAIL OPERATIONS</span><h1>تسجيل الدخول</h1><p>ادخل إلى مساحة إدارة الشركة والفروع.</p><form onSubmit={signIn} className="auth-form" noValidate><label>البريد الإلكتروني<input name="email" required type="email" defaultValue={login.email} placeholder="name@company.com" autoComplete="username"/></label><label>كلمة المرور<input name="password" required type="password" defaultValue={login.password} placeholder="••••••••••" autoComplete="current-password"/></label>{loginError&&<div className="inline-error" role="alert">{loginError}</div>}<button className="primary-action" disabled={loginBusy||checking}>{loginBusy||checking?'جارٍ التحقق…':'دخول آمن'} <ArrowLeft size={16}/></button></form><small>لا يوجد تسجيل ذاتي أو رسائل تفعيل. يتم إنشاء أول سوبر أدمن يدويًا، والحسابات التالية من لوحة الإدارة.</small></div>
    <div className="auth-checking"><div className="auth-spinner"/>جارٍ التحقق من الجلسة…</div>
  </main>;
  // A visitor with a stored session sees the console's frame straight away; a visitor without one sees the sign-in form.
  // Neither waits on the network to find out which they are.
  if(!booted){
    // The first render is the same on the server and in the browser - the frame, not a guess about who is signed in -
    // so hydration matches and a slow session never shows up as a React error. A visitor without a stored session
    // leaves this frame one tick later, as soon as the browser can say there is no session to restore.
    return <div className="admin-shell admin-shell-boot" dir="rtl">
      <aside className="admin-sidebar"><div className="admin-brand"><img src="/brand/brand-mark.png" alt={brandName}/><div><b>{brandName}</b><small>RETAIL CONTROL CENTER</small></div></div></aside>
      <main className="admin-main"><header className="admin-topbar"><div className="topbar-left"><div className="breadcrumbs">{brandName}</div></div><div className="topbar-right"><span className="secure-label"><Wifi size={14}/> اتصال آمن</span></div></header>
        <div className="admin-content"><div className="loading-line"><span/>جارٍ التحقق من الجلسة…</div></div></main>
    </div>;
  }
  if(!authReady)return loginCard(true);
  if(!db){const config=getSupabaseConfigStatus();return <div className="auth-stage"><div className="auth-card config-card"><img src="/brand/logo-black-2.webp" alt="BIGGEST"/><span className="eyebrow">ADMIN CONSOLE · CONNECTION SETUP</span><h1>إعداد اتصال لوحة الإدارة</h1><p>لم يتمكن التطبيق من قراءة إعدادات Supabase. أنشئ الملف <b>apps/admin/.env.local</b> بجوار package.json داخل مجلد تطبيق الإدارة، ثم أعد تشغيل خادم التطوير.</p><div className="env-snippet"><div><b>Project URL</b><code>NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co</code></div><div><b>Publishable key</b><code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...</code></div><small>يمكن استخدام NEXT_PUBLIC_SUPABASE_ANON_KEY بدل PUBLISHABLE_KEY للمشاريع القديمة.</small></div><div className="inline-error">{config.reason==='missing-url'?'رابط المشروع غير موجود. انسخه من Supabase → Project Settings → API.':config.reason==='missing-key'?'مفتاح النشر غير موجود. استخدم Publishable key أو anon public key.':config.reason==='invalid-key'?'تم إدخال مفتاح سري (Secret / Service Role). استخدم Publishable أو anon public فقط.':'رابط Supabase غير صحيح؛ تأكد أنه يبدأ بـ https:// وينتهي بـ supabase.co.'}</div><small>لا تضع SUPABASE_SERVICE_ROLE_KEY أو أي Secret Key في هذا الملف أو داخل المتصفح.</small></div></div>}
  if(profileSetupRequired&&!profile){return <div className="auth-stage"><div className="auth-card auth-card-wide auth-in"><img src="/brand/logo-black-2.webp" alt="BIGGEST"/><span className="eyebrow">ACCOUNT SETUP REQUIRED</span><h1>الحساب غير مرتبط بملف موظف</h1><p>تم تسجيل الدخول إلى Supabase Auth، لكن لا يوجد سجل مطابق في public.profiles.</p><div className="inline-error">{profileSetupError||'اطلب من السوبر أدمن إنشاء حسابك من لوحة الإدارة.'}</div><p>إذا كان هذا أول سوبر أدمن، نفّذ ملف <b>docs/CREATE-FIRST-SUPER-ADMIN.sql</b> من Supabase SQL Editor بعد إنشاء مستخدم Auth يدويًا دون إرسال بريد.</p><button className="auth-switch" type="button" onClick={async()=>{await db?.auth.signOut();setProfileSetupRequired(false);setProfileSetupError('');setProfile(null);setLoginError('');setAuthReady(true)}}>تسجيل الخروج والعودة للدخول</button></div></div>}
  if(!profile)return loginCard(false);

  // With no screens for the role there is no module to title the page after, and saying «نظرة عامة على النشاط» above a
  // sentence that says there is nothing here reads like a broken page.
  const meta=allowed.length===0?{title:'مساحة العمل',description:'حسابك مفعّل، ومفيش شاشات مخصصة لدورك في لوحة الإدارة.',code:'WORKSPACE'}:titleMap[currentModule];
  const roleLabel=({super_admin:'سوبر أدمن',admin:'مدير نظام',branch:'فرع',stock_keeper:'مسؤول مخزون',accountant:'محاسب',cashier:'كاشير',online_manager:'مسؤول أونلاين',server_operator:'مسؤول السيرفر المحلي'} as Record<string,string>)[profile.role]||'موظف';
  const showRole=roleLabel.trim()!==String(profile.full_name||'').trim();
  return <DbContext.Provider value={{db,companyId:profile.company_id}}><BusyContext.Provider value={busy}><div className="admin-shell" dir="rtl">
    <aside className={`admin-sidebar ${mobileOpen?'expanded':''}`}><div className="admin-brand"><img src="/brand/brand-mark.png" alt={brandName}/><div><b>{brandName}</b><small>RETAIL CONTROL CENTER</small></div><button className="sidebar-close" type="button" aria-label="إغلاق القائمة الجانبية" onClick={()=>setMobileOpen(false)}><X size={17}/></button></div>
      <div className="sidebar-company"><span>مساحة العمل</span><b>{profile.full_name}</b>{showRole&&<small>{roleLabel}</small>}</div>
      <nav className="admin-nav">{groups.map(group=><section key={group}><small className="nav-group-title">{group}</small>{allowed.filter(item=>item.group===group).map(item=><div key={item.key}><button className={`admin-nav-item ${currentModule===item.key?'active':''}`} aria-current={currentModule===item.key?'page':undefined} onClick={()=>go(item.key)} onMouseEnter={warmPanels} onPointerDown={warmPanels} onFocus={warmPanels}><item.icon size={17}/><span>{item.label}</span>{currentModule===item.key&&<i aria-hidden="true"/>}</button>{(item.children||[]).length>0&&<div className="admin-nav-tabs">{(item.children||[]).map(child=><button key={child.key} className={`admin-nav-tab ${currentModule===child.key?'active':''}`} aria-current={currentModule===child.key?'page':undefined} onClick={()=>go(child.key)}>{child.label}</button>)}</div>}</div>)}</section>)}</nav>
      <div className="sidebar-bottom"><div className="local-status" role="button" tabIndex={0} title="افتح إعدادات النظام المتقدمة" style={{cursor:'pointer'}} onClick={()=>go('system_admin' as ModuleKey)} onKeyDown={(e)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();go('system_admin' as ModuleKey);}}}><span className="status-dot"/><div><b>اتصال قاعدة البيانات</b><small>جلسة مصادقة نشطة</small><small title="نسخة البناء الحالية">إصدار {process.env.NEXT_PUBLIC_BUILD_ID || '—'}</small></div></div><button className="signout-button" onClick={signOut}><LogOut size={16}/> تسجيل الخروج</button></div>
    </aside>
    {mobileOpen&&<button type="button" className="mobile-scrim" onClick={()=>setMobileOpen(false)} tabIndex={-1} aria-hidden="true"/>}
    <main className="admin-main"><header className="admin-topbar"><div className="topbar-left"><button className="mobile-nav-toggle" aria-label="القائمة" aria-expanded={mobileOpen} onClick={()=>setMobileOpen(true)}><Menu size={20}/></button><div className="breadcrumbs">BIGGEST <span>/</span> {meta.title}</div></div><div className="topbar-right"><span className="secure-label"><Wifi size={14}/> اتصال آمن</span><NotificationBell db={db} role={profile.role} validModules={allowed.map(x=>x.key)} onNavigate={(k)=>{if(allowed.some(x=>x.key===k))go(k as ModuleKey)}}/><div className="user-chip"><span>{profile.full_name.slice(0,1)}</span><div><b>{profile.full_name}</b>{showRole&&<small>{roleLabel}</small>}</div><ChevronDown size={14}/></div></div></header>
      <div className="admin-content">{error&&<div className="notice error" role="alert"><X size={16}/>{error}{loadFailed && <button type="button" className="secondary-action" onClick={()=>{setError('');void loadData()}}>إعادة التحميل</button>}<button type="button" aria-label="إخفاء الرسالة" onClick={()=>setError('')}><X size={14}/></button></div>}{success&&<div className="notice success" role="status"><Check size={16}/>{success}</div>}{unknownRoute&&<section className="data-panel"><div className="panel-heading"><div><b>الصفحة مش موجودة</b><small>العنوان اللي فتحته مش شاشة في النظام. يمكن الرابط قديم أو فيه غلطة كتابة.</small></div></div><p className="form-hint">العنوان: <span dir="ltr" className="code-text">{unknownRoute}</span></p><button type="button" className="primary-action" onClick={()=>{const target=allowed[0]?.key||'overview';setUnknownRoute('');window.location.hash='#/'+target;setActive(target as ModuleKey)}}>روح لأول شاشة عندك</button></section>}{sessionLost&&<div className="notice error" role="alert"><span><b>انتهت جلسة الدخول ولم يُحفظ آخر تعديل.</b> اللي كتبته لسه على الشاشة — سجّل الدخول من جديد، وبعدها اضغط حفظ تاني. لو الشاشة اتمسحت، التعديل كان لازم يتكتب من الأول.</span><button type="button" className="secondary-action" onClick={()=>setSessionLost(false)}>حاول تاني</button><button type="button" className="secondary-action" onClick={async()=>{await db.auth.signOut().catch(()=>null);window.location.reload();}}>تسجيل الدخول</button></div>}{!unknownRoute&&<div className="page-intro"><div><div className="eyebrow">{meta.code}</div><h1>{meta.title}</h1><p>{meta.description}</p></div><div className="intro-actions"><div className="last-updated"><span className="status-dot"/> اتصال مباشر بقاعدة البيانات</div>{['models','stock','transfers','permissions','attendance','quotas','finance','branches','settings'].includes(currentModule)&&!(profile.role==='branch'&&currentModule==='stock')&&!(currentModule==='attendance'&&!attendanceScope(profile).admin)&&<button className="primary-action compact" onClick={()=>{if(currentModule==='models'){setModelCreate(true);return;}setShowCreate(true);}}><Plus size={16}/> إجراء جديد</button>}</div></div>}
      {!unknownRoute&&activeGroup&&(activeGroup.children||[]).length>0&&<div className="notif-tabs ops-tabs" role="tablist" aria-label={activeGroup.label}>{[{key:activeGroup.key,label:activeGroup.label},...(activeGroup.children||[])].map(tab=><button key={tab.key} type="button" role="tab" aria-selected={currentModule===tab.key} className={currentModule===tab.key?'active':''} onClick={()=>go(tab.key)}>{tab.label}</button>)}</div>}
      {allowed.length===0&&<section className="data-panel" style={{ padding: 20 }}><b>حسابك مفعّل، ومفيش شاشات مخصصة لدورك في لوحة الإدارة.</b><p className="form-hint" style={{ marginTop: 8 }}>دور «{(roleLabel||'')}» بيشتغل من التطبيق المخصص له. لو محتاج تشوف شاشة هنا، مدير النظام يضيفها لدورك من الصلاحيات.</p></section>}
      {!unknownRoute&&<>      {allowed.length>0&&currentModule==='overview'&&<OverviewPanel db={db} role={profile.role} userId={profile.id} canFinance={allowed.some(x=>x.key==='finance')} onNavigate={(k)=>go(k as ModuleKey)}/>}
      {currentModule==='labels'&&<PanelBoundary name="labels"><Labels variants={variants}/></PanelBoundary> }
      {currentModule==='models'&&<ModelsPager page={modelPage} setPage={setModelPage} search={modelSearch} setSearch={setModelSearch} sort={modelSort} setSort={setModelSort} dir={modelDir} setDir={setModelDir} count={modelCount} size={24} busy={busy} loading={busy}/>}
      {currentModule==='models'&&<PanelBoundary name="product-catalog"><Models rows={filtered} categories={categories} busy={busy} showCreate={modelCreate} form={modelForm} setForm={setModelForm} actionIssue={error} onClose={()=>setModelCreate(false)} onUploadImage={(modelId,files)=>runMutation(async()=>{
          for (const file of files) await validateCatalogImage(db,file,'catalog');
          // Every file is counted only after the server named the picture it stored, and a file that failed says why.
          // A batch that stopped at the seventh picture used to report the six before it and nothing about the rest,
          // which is how seven of fourteen vanished without a word.
          const failures:string[]=[];
          let done=0;
          for (const file of files) {
            const body=new FormData();body.append('file',file);
            try {
              const answer=await catalogRequest(db,`/v1/admin/models/${modelId}/images`,{method:'POST',body},'تعذر رفع الصورة. أعد المحاولة، وإذا تكرر الخطأ تواصل مع مدير النظام.',120_000);
              if (!answer?.image?.storage_key) throw new CatalogActionMessage('الخادم لم يؤكد حفظ الصورة — أعد المحاولة.');
              done++;
            } catch (cause) {
              failures.push(`${file.name}: ${cause instanceof CatalogActionMessage ? cause.message : 'تعذر رفع الصورة.'}`);
            }
          }
          if (failures.length) {
            await loadData();
            throw new CatalogActionMessage(`تم رفع ${done} من ${files.length} صور. اللي فشل: ${failures.slice(0,3).join(' · ')}${failures.length>3?` و${failures.length-3} كمان`:''}`);
          }
          return {uploaded:done};
        },`تم رفع ${files.length===1?'الصورة':'الصور'}.`)} onDeleteImage={(modelId,imageId)=>runVerified(()=>catalogRequest(db,`/v1/admin/models/${modelId}/images/${imageId}`,{method:'DELETE'},'تعذر حذف الصورة. حدّث القائمة وتأكد أنها ما زالت موجودة قبل إعادة المحاولة.'),'تم حذف صورة المنتج من التخزين، ومش موجودة في صفوف المنتج.',async()=>{
          // A delete that matched no row returns no error: the picture is still on the product, and the screen would
          // have said it was gone.
          const {data,error}=await db.from('model_images').select('id').eq('id',imageId).maybeSingle();
          if(error)return 'اتعمل طلب الحذف، لكن تعذر التأكد. حدّث الصفحة وتأكد إن الصورة اتشالت.';
          if(data)return 'الصورة لسه موجودة على المنتج. حدّث الصفحة وأعد المحاولة.';
          return null;
        })} onReorderImage={(modelId,imageIds)=>runVerified(()=>db.rpc('set_model_image_order',{p_model:modelId,p_image_ids:imageIds}),'تم ترتيب صور المنتج، والترتيب المحفوظ هو اللي في المعرض.',async()=>{
          // The order is what the shop shows first: read the stored sequence back instead of trusting the drag.
          const {data,error}=await db.from('model_images').select('id,sort_order').eq('model_id',modelId).order('sort_order');
          if(error)return 'اتعمل طلب الترتيب، لكن تعذر التأكد منه. حدّث الصفحة وتحقق من المعرض.';
          const stored=(data||[]).map((row:any)=>String(row.id));
          if(stored.join(',')!==imageIds.join(','))return 'الترتيب ما اتحفظش زي ما رتبته. حدّث الصفحة وأعد الترتيب.';
          return null;
        })} onSetSizePrice={async(modelId,size,priceMinor)=>runVerified(()=>db.rpc('set_size_price',{p_model:modelId,p_size:size,p_price_minor:priceMinor}),priceMinor==null?'تم إرجاع مقاس '+size+' لسعر المنتج':'تم حفظ سعر مقاس '+size,async()=>{
          const {data,error}=await db.from('variants').select('size,price_minor').eq('model_id',modelId).eq('size',size);
          if(error)return 'اتعمل طلب السعر، لكن تعذر التأكد منه. حدّث الصفحة وتحقق من المقاس.';
          if(!data||!data.length)return 'مفيش مقاس '+size+' على المنتج ده. حدّث الصفحة وتحقق.';
          if(data.some((row:any)=>(row.price_minor??null)!==priceMinor))return 'سعر المقاس '+size+' ما اتحفظش زي ما كتبته. حدّث الصفحة وتحقق.';
          return null;
        })} onSetSizePrices={async(modelId,sizes,priceMinor)=>runVerified(()=>db.rpc('set_size_prices',{p_model:modelId,p_sizes:sizes,p_price_minor:priceMinor}),priceMinor==null?'تم إرجاع '+sizes.length+' مقاس لسعر المنتج':'تم حفظ سعر '+sizes.length+' مقاس',async()=>{
          const {data,error}=await db.from('variants').select('size,price_minor').eq('model_id',modelId).in('size',sizes);
          if(error)return 'اتعمل طلب الأسعار، لكن تعذر التأكد منه. حدّث الصفحة وتحقق من المقاسات.';
          const wrong=(data||[]).filter((row:any)=>(row.price_minor??null)!==priceMinor).map((row:any)=>row.size);
          if(wrong.length)return 'المقاسات دي ما اتحفظتش: '+[...new Set(wrong)].join('، ')+'. حدّث الصفحة وتحقق.';
          return null;
        })} onSetVariantPrice={async(variantId,priceMinor)=>runVerified(()=>db.rpc('set_variant_price',{p_variant:variantId,p_price_minor:priceMinor}),priceMinor==null?'تم إرجاع اللون لسعر المقاس':'تم حفظ سعر اللون',async()=>{
          const {data,error}=await db.from('variants').select('id,price_minor').eq('id',variantId).maybeSingle();
          if(error)return 'اتعمل طلب السعر، لكن تعذر التأكد منه. حدّث الصفحة وتحقق من اللون.';
          if(!data)return 'اللون مش موجود. حدّث الصفحة وتحقق.';
          if((data.price_minor??null)!==priceMinor)return 'سعر اللون ما اتحفظش زي ما كتبته. حدّث الصفحة وتحقق.';
          return null;
        })} onEdit={(modelId,values)=>runVerified(()=>catalogRequest(db,`/v1/admin/models/${modelId}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(values)},'تعذر حفظ بيانات المنتج. أعد المحاولة بعد قليل.'),'تم حفظ بيانات المنتج.',async()=>{
          const {data}=await db.from('models').select('published,active,name,base_price_minor,compare_at_minor').eq('id',modelId).maybeSingle();
          if(!data)return 'المنتج مش موجود — حدّث الصفحة.';
          if(values.published!==undefined&&Boolean(data.published)!==Boolean(values.published))return `النشر ما اتنفذش — المنتج لسه ${data.published?'منشور':'مسودة'}.`;
          if(values.active!==undefined&&Boolean(data.active)!==Boolean(values.active))return `تغيير حالة المنتج ما اتنفذش — المنتج لسه ${data.active?'نشط':'موقوف'}.`;
          if(values.name!==undefined&&String(data.name)!==String(values.name))return 'الاسم ما اتغيرش — حدّث الصفحة وجرب تاني.';
          if(values.base_price_minor!==undefined&&Number(data.base_price_minor)!==Number(values.base_price_minor))return 'السعر ما اتغيرش — حدّث الصفحة وجرب تاني.';
          return null;})} onRefreshModel={async(modelId)=>{const {data,error}=await db.from('models').select('id,base_price_minor,compare_at_minor,variants(id,size,color_name,active,price_minor)').eq('id',modelId).maybeSingle();if(error)return null;return data}} onDiscount={async(modelId,percent)=>{let saved:any=null;const ok=await runMutation(async()=>{const {data,error}=await db.rpc('set_model_discount',{p_model:modelId,p_percent:percent});if(error)throw error;saved=Array.isArray(data)?data[0]:data;return {data}},percent>0?'تم تطبيق الخصم على المنتج.':'تم شيل الخصم ورجوع السعر اللي كان قبل الخصم.');return ok?saved:null}}onDiscountMany={async(ids,percent)=>{const failed:string[]=[];for(const [index,id] of ids.entries()){setProgress(`جارٍ تطبيق الخصم على ${index+1} من ${ids.length} منتج…`);const {error}=await db.rpc('set_model_discount',{p_model:id,p_percent:percent});if(error)failed.push(id);}setProgress('');const done=ids.length-failed.length;const ok=await runMutation(async()=>{if(!done&&failed.length)throw new Error('تعذر تطبيق الخصم على المنتجات المحددة.');return {data:null}},percent>0?`تم تطبيق الخصم على ${done}${failed.length?` من ${ids.length}`:''} منتج.`:`تم شيل الخصم عن ${done}${failed.length?` من ${ids.length}`:''} منتج.`);return ok?{done,failed:failed.length}:null}}  onDelete={row=>runVerified(()=>catalogRequest(db,`/v1/admin/models/${row.id}`,{method:'DELETE'},'تعذر حذف المنتج. حدّث القائمة وتأكد أن المنتج ما زال موجودًا قبل إعادة المحاولة.'),'تم تنفيذ طلب حذف المنتج، والمنتج مش ظاهر في المتجر.',async()=>{
          // Deleting is a soft stop here: the row may stay for the history, but it must not stay published and active.
          const {data,error}=await db.from('models').select('id,published,active').eq('id',row.id).maybeSingle();
          if(error)return 'اتعمل طلب الحذف، لكن تعذر التأكد منه. حدّث القائمة وتحقق.';
          if(data&&data.published!==false&&data.active!==false)return 'المنتج لسه ظاهر في المتجر. حدّث القائمة وأعد المحاولة.';
          return null;
        })} canEdit={canEditCatalog} onSave={()=>runMutation(async()=>{const price=Math.round(Number(modelForm.price)*100);if(!modelForm.code.trim()||!modelForm.name.trim()||!Number.isFinite(price)||price<0)throw new CatalogActionMessage('راجعي كود الموديل والاسم والسعر.');const sizes=[...new Set(modelForm.sizes.split(',').map(x=>x.trim().toUpperCase()).filter(Boolean))];const colors=[...new Set(modelForm.colors.split(',').map(x=>x.trim()).filter(Boolean))];if(!sizes.length||!colors.length)throw new CatalogActionMessage('أضيفي مقاسًا ولونًا واحدًا على الأقل.');if(sizes.length*colors.length>500)throw new CatalogActionMessage('عدد المتغيرات يتجاوز 500.');const variants=sizes.flatMap(size=>colors.map(colorName=>({size,colorName})));const {data,error}=await db.rpc('create_model_with_variants',{p_code:modelForm.code.trim().toUpperCase(),p_name:modelForm.name.trim(),p_price_minor:price,p_description:modelForm.description||null,p_category:modelForm.category||null,p_variants:variants});if(error)throw error;
          // The RPC answers with the new model's id; a screen that reports success on a null answer is reporting a
          // model nobody can find.
          // create_model_with_variants answers with {modelId, variantCount, templateVersion}; older callers read
          // `id` and got nothing, which turned a created product into a reported failure.
          const createdId=typeof data==='string'?data:(Array.isArray(data)?(data[0]?.modelId??data[0]?.id):(data?.modelId??data?.id))||null;
          if(!createdId)throw new CatalogActionMessage('الخادم ما رجّعش رقم الموديل الجديد — افتح قائمة المنتجات وتأكد إنه اتعمل قبل ما تعيد المحاولة.');
          const {data:check}=await db.from('models').select('id,code').eq('id',createdId).maybeSingle();
          if(!check)throw new CatalogActionMessage('الموديل ما اتسجلش في القائمة — أعد المحاولة، ولو تكرر راجع كود الموديل.');
          return data},'تم إنشاء الموديل ومتغيراته ذريًا باستخدام قالب الأكواد النشط.').then((ok:any)=>{if(ok)setModelForm(BLANK_MODEL_FORM);return ok})} /></PanelBoundary>}
      {currentModule==='customers'&&<CustomersPanel db={db} companyId={profile.company_id} role={profile.role} branchId={profile.branch_id||null}/>}
      {currentModule==='suppliers'&&<PanelBoundary name="suppliers"><SuppliersPanel db={db} companyId={profile.company_id} role={profile.role}/></PanelBoundary>}
      {currentModule==='stock'&&<Stock table={<StockTable db={db} companyId={profile.company_id} locations={stockLocations} locationIds={branchLocationIds} ready={stockLocations.length>0} hideLocationFilter={branchScoped} refreshKey={version} role={profile.role}/>} rows={filtered} locations={ownLocations} variants={variants} form={adjustmentForm} setForm={setAdjustmentForm} showCreate={showCreate} onClose={()=>setShowCreate(false)} onSave={()=>runMutation(async()=>{
          const {data,error}=await db.rpc('post_stock_adjustment',{p_location:adjustmentForm.location,p_reason:adjustmentForm.reason,p_lines:[{variantId:adjustmentForm.variant,quantityDelta:Number(adjustmentForm.quantityDelta)}]});
          if(error)throw error;
          // An adjustment that reported success with no row behind it is a shelf nobody can explain later.
          const id=typeof data==='string'?data:null;
          if(!id)throw new Error('التسوية ما اترحلتش — الخادم ما رجّعش رقم المستند. راجع البيانات وأعد المحاولة.');
          const {data:check}=await db.from('stock_adjustments').select('id').eq('id',id).maybeSingle();
          if(!check)throw new Error('التسوية ما اتسجلتش في دفتر المخزون — أعد المحاولة.');
          return {data};},'تم ترحيل التسوية وتسجيل الأثر في دفتر المخزون.')} />}
      {(currentModule==='purchasing'||currentModule==='intake')&&<PurchasingPanel db={db} companyId={profile.company_id} initialTab={currentModule==='intake'?'intake':'receipts'} />}
      {currentModule==='transfers'&&<BranchAvailability db={db} myLocationId={homeLocationId} onPick={(fromLocationId,variantId)=>{setTransferForm({...transferForm,from:fromLocationId,to:homeLocationId||'',variant:variantId,quantity:'1'});setShowCreate(true)}} />}
      {currentModule==='transfers'&&<Transfers tableFactory={(h)=><TransfersTable db={db} companyId={profile.company_id} refreshKey={version} canAct={['super_admin','admin','stock_keeper','branch'].includes(profile.role)} myLocationId={homeLocationId} onlineLocationIds={onlineLocationIds} companyWide={['super_admin','admin'].includes(profile.role)} me={profile.id} {...h}/>} rows={filtered} locations={visibleLocations} variants={variants} role={profile.role} myLocationId={homeLocationId} form={transferForm} setForm={setTransferForm} showCreate={showCreate} onClose={()=>setShowCreate(false)} onApprove={id=>transferAction('approve',id,()=>db.rpc('approve_stock_transfer',{p_transfer:id}),'تم اعتماد التحويل بعد التحقق من الرصيد المتاح.')} onSave={()=>runMutation(async()=>{
        const {data,error}=await db.rpc('create_stock_transfer',{p_from:transferForm.from,p_to:transferForm.to,p_lines:[{variantId:transferForm.variant,quantity:Number(transferForm.quantity)}]});
        if(error)throw error;
        // The draft is created, so the form starts clean: a retained item and quantity is what made a second press look
        // like a save that did nothing.
        setTransferForm({from:transferForm.from,to:'',variant:'',quantity:'1'});
        return data;
      },'تم إنشاء التحويل كمسودة.')} onDispatch={id=>transferAction('dispatch',id,()=>db.rpc('dispatch_stock_transfer',{p_transfer:id}),'تم إرسال التحويل وخصم الكمية من الموقع المرسل. اطبع إذن التحويل وسلّمه للمندوب.')} onReceive={row=>transferAction('receive',row.id,()=>db.rpc('receive_stock_transfer',{p_transfer:row.id,p_lines:row.receiveLines||[]}),'تم تسجيل الاستلام وتحديث مخزون الموقع المستلم.')} onRefuse={(id,reason)=>transferAction('refuse',id,()=>db.rpc('refuse_stock_transfer',{p_transfer:id,p_reason:reason||null}),'تم رفض/إلغاء التحويل ولم تتحرك أي كمية.')} onDelete={id=>transferAction('delete',id,()=>db.rpc('delete_stock_transfer',{p_transfer:id}),'تم حذف المسودة.')} />}
      {currentModule==='sales'&&<SalesPanel db={db} companyId={profile.company_id} role={profile.role} branchId={profile.branch_id||null} onVoided={()=>setVersion(v=>v+1)}/>}
      {currentModule==='returns'&&<Returns table={<ReturnsTable db={db} refreshKey={version} role={profile.role}/>} rows={filtered} form={returnForm} setForm={setReturnForm} showCreate={showCreate} onOpen={()=>setShowCreate(true)} sales={rows} variants={variants} db={db} branchId={profile.branch_id||null} onClose={()=>{setShowCreate(false);returnDocNo.current='';setReturnForm(current=>({...current,docNo:''}))}} onSave={()=>runMutation(async()=>{const docNo=returnDocNo.current||(returnDocNo.current='RET-'+Date.now().toString(36).toUpperCase()+'-'+Math.random().toString(36).slice(2,6).toUpperCase());// One door: the invoice is read back and compared with the number on the screen before anything is written.
const written=await saveReturn(db,{saleId:returnForm.saleId,invoiceNo:(returnForm as any).invoiceNo||'',reason:returnForm.reason,docNo,lines:Object.entries(returnForm.lines||{}).map(([variantId,quantity])=>({variantId,quantity:Number(quantity)}))});// The number is kept across a retry of the SAME return and dropped once it is written: a successful save closes the form
// without calling onClose, so the next return in the session reused the old number and the database refused it on
// returns_branch_document_no_key. The form starts empty for the same reason.
returnDocNo.current='';setReturnForm({saleId:'',reason:'',variant:'',quantity:'',docNo:'',invoiceNo:'',lines:{}} as any);return written},(written:any)=>`تم تسجيل مرتجع على الفاتورة ${written.invoiceNo}${written.refundMinor===null?'':' بقيمة '+(written.refundMinor/100).toFixed(2)+' ج.م'}، وحركة المخزون العكسية.`)} />}
      {currentModule==='orders'&&<OrdersPanel db={db} companyId={profile.company_id} role={profile.role}/>}
      {currentModule==='storefront'&&<StorefrontSettingsPage initialProfile={profile?{id:profile.id,company_id:profile.company_id,full_name:profile.full_name,role:profile.role}:undefined}/>}
      {currentModule==='branches'&&canSeeBranches&&<Branches rows={filtered} employees={employees} branches={branches} currentRole={profile.role} busy={busy} showCreate={showCreate} form={branchForm} setForm={setBranchForm} staffForm={staffForm} setStaffForm={setStaffForm} onUpdateBranch={async (branch:any, patch:{name:string;active:boolean})=>{
          const API=process.env.NEXT_PUBLIC_API_URL||'http://localhost:8787';
          const {data}=await db.auth.getSession();
          const res=await fetch(`${API}/v1/admin/branches/${encodeURIComponent(branch.id)}`,{method:'PATCH',headers:{'Content-Type':'application/json',Authorization:`Bearer ${data.session?.access_token||''}`},body:JSON.stringify(patch)});
          const body=await res.json().catch(()=>({}));
          if(!res.ok)throw new Error(body?.message||'تعذر حفظ بيانات الفرع.');
          // The answer is not the proof: the row the table reads is. A branch that came back holding something else is
          // told as a failure instead of a save.
          const {data:row,error}=await db.from('branches').select('id,name,active').eq('id',branch.id).maybeSingle();
          if(error)throw new Error('تم إرسال التعديل، لكن تعذر التأكد من الفرع. حدّث الصفحة وتحقق.');
          if(!row)throw new Error('الفرع مش موجود بعد التعديل. حدّث الصفحة وتحقق.');
          if(row.name!==patch.name||Boolean(row.active)!==Boolean(patch.active))throw new Error('بيانات الفرع رجعت مختلفة عن اللي كتبته. حدّث الصفحة وتحقق.');
          await loadData();setVersion(v=>v+1);
        }} onClose={()=>setShowCreate(false)} onSave={()=>runVerified(()=>db.rpc('create_company_branch',{p_code:branchForm.code,p_name:branchForm.name}),'تم إنشاء الفرع ومخزن الفرع الافتراضي.',async()=>{
          const {data,error}=await db.from('branches').select('id,code,name,active').eq('code',branchForm.code).maybeSingle();
          if(error)return 'اتعمل طلب إنشاء الفرع، لكن تعذر التأكد منه. حدّث الصفحة وتحقق.';
          if(!data)return 'الفرع مش موجود بعد الإنشاء. حدّث الصفحة وتحقق قبل التكرار.';
          if(data.name!==branchForm.name)return 'الفرع اتحفظ باسم «'+data.name+'» مش «'+branchForm.name+'». حدّث الصفحة وتحقق.';
          return null;
        })} onInvite={()=>runMutation(async()=>{
        const API=process.env.NEXT_PUBLIC_API_URL||'http://localhost:8787';
        const email=staffForm.email.trim().toLowerCase();
        const {data}=await db.auth.getSession();
        const auth={ 'Content-Type':'application/json', Authorization:`Bearer ${data.session?.access_token||''}` };
        // Whether the account exists is a fact the console can read for itself, so a failed create reports that fact
        // instead of a shrug: the manager needs to know if a row is sitting there before pressing the button again.
        const existsNow=async()=>{try{const r=await fetch(`${API}/v1/admin/staff/accounts`,{headers:auth,signal:AbortSignal.timeout(15000)});const b=await r.json().catch(()=>({}));return (b.rows||[]).some((row:any)=>String(row.email||'').toLowerCase()===email);}catch{return null;}};
        let result:any={};let status=0;
        try{const response=await fetch(`${API}/v1/admin/staff/create`,{method:'POST',headers:auth,body:JSON.stringify({email:staffForm.email,fullName:staffForm.fullName,password:staffForm.password,role:staffForm.role,branchId:staffForm.branchId||null})});status=response.status;result=await response.json().catch(()=>({}));if(response.ok){
          // The account exists the moment this answers, so the employee list is re-read here instead of waiting for the
          // next full page load: a manager who creates an account must find it in the list they created it from.
          const {data:fresh}=await db.from('profiles_admin').select('id,full_name,email,role,branch_id,active').eq('company_id',profile.company_id).order('full_name');
          if(fresh)setEmployees(fresh as any);
          setStaffForm({email:'',fullName:'',password:'',role:'branch',branchId:''});return result;}}catch{result={};}
        if(status===401)throw new Error('انتهت جلسة الدخول. سجّل الدخول من جديد ثم أعد المحاولة.');
        const exists=await existsNow();
        if(exists===true)throw new Error('الحساب اتعمل فعلًا وموجود في القائمة، والرسالة اللي فاتت كانت غلط. لو مش عايزه، شيله من «إدارة الدخول».');
        if(exists===false)throw new Error(result.message||result.error||'الحساب ماتعملش — مفيش صف جديد بالبريد ده. راجع البريد والباسورد وحاول تاني.');
        throw new Error(result.message||result.error||'الخدمة ماردتش، وماعرفناش نتأكد إذا كان الحساب اتعمل. افتح «إدارة الدخول» وشوف القائمة قبل ما تحاول تاني.');
      },'تم إنشاء الحساب وتأكيد البريد دون إرسال أي رسالة.')} />}
      {currentModule==='branches'&&canSeeBranches&&<ShiftWindows branches={withoutOnlineBranch(branches.filter((b:any)=>b.active))} busy={busy} onSave={async (branchId: string, start: string|null, end: string|null) => {
        const branch=branches.find((b:any)=>b.id===branchId);
        const base=process.env.NEXT_PUBLIC_API_URL||'';
        await runMutation(async () => {
          const response=await workerFetch(db, `${base}/v1/admin/branches/${branchId}`, { method:'PATCH', headers:{ 'Content-Type':'application/json' },
            body: JSON.stringify({ name: branch?.name, active: true, shiftStart: start, shiftEnd: end }) });
          if (!response.ok) { const body=await response.json().catch(()=>({})); return { error: { message: body?.error?.message || body?.message || 'تعذر حفظ المواعيد.' } }; }
          return { data: true };
        }, 'تم حفظ مواعيد الوردية.');
      }}/>}
      {currentModule==='quotas'&&<Quotas table={<QuotasTable db={db} branches={branches} refreshKey={version}/>} rows={filtered} branches={branches} variants={variants} form={quotaForm} setForm={setQuotaForm} showCreate={showCreate} busy={busy} onClose={()=>setShowCreate(false)} onSave={()=>runVerified(()=>{const days=Math.min(30,Math.max(1,Number(quotaForm.days)||7));return db.rpc('provision_branch_offline_quota',{p_branch:quotaForm.branch,p_lines:[{variantId:quotaForm.variant,quantity:Number(quotaForm.quantity)}],p_valid_until:new Date(Date.now()+days*86400000).toISOString()})},'تم تخصيص حصة البيع دون اتصال للفرع.',async()=>{
          // The quota row is what the branch's device will read offline: no row, no offline sale.
          const {data,error}=await db.from('branch_offline_quotas').select('allocated,valid_until').eq('branch_id',quotaForm.branch).eq('variant_id',quotaForm.variant).maybeSingle();
          if(error)return 'اتعمل طلب الحصة، لكن تعذر التأكد منه. حدّث الصفحة وتحقق.';
          if(!data)return 'الحصة مش موجودة بعد التخصيص. حدّث الصفحة وتحقق قبل التكرار.';
          if(Number(data.allocated)!==Number(quotaForm.quantity))return 'الحصة اتحفظت '+data.allocated+' مش '+quotaForm.quantity+'. حدّث الصفحة وتحقق.';
          return null;
        })} />}
      {currentModule==='quotas'&&<SyncConflictsPanel db={db} role={profile.role}/>}
      {currentModule==='quotas'&&<QuarantinePanel db={db} role={profile.role}/>}
      {currentModule==='quotas'&&<BackupRunsPanel db={db} role={profile.role}/>}
      {currentModule==='attendance'&&<AttendanceBoard db={db} profile={profile} />}
      {currentModule==='attendance'&&<Attendance table={<AttendanceEventsTable db={db} profile={profile} branches={branches} refreshKey={version}/>} rows={filtered} employees={scopeAttendancePeople(employees,profile)} form={attendanceForm} setForm={setAttendanceForm} showCreate={showCreate} db={db} onClose={()=>setShowCreate(false)} onSave={()=>runVerified(async()=>{const res=await db.rpc('record_attendance',{p_employee:attendanceForm.employee,p_event_type:attendanceForm.event,p_occurred_at:new Date().toISOString(),p_clock_source:attendanceForm.source,p_reason:attendanceForm.reason||null});recordedAttendanceId.current=typeof res?.data==='string'?res.data:null;return res;},'تم تسجيل حدث الحضور، وهو ظاهر في سجل اليوم.',async()=>{
          const id=recordedAttendanceId.current;
          if(!id)return 'الحدث اتسجل من غير رقم. حدّث الصفحة وتحقق من سجل الحضور.';
          const {data,error}=await db.from('attendance_events').select('id,event_type,employee_id').eq('id',id).maybeSingle();
          if(error)return 'اتعمل طلب التسجيل، لكن تعذر التأكد منه. حدّث الصفحة وتحقق.';
          if(!data)return 'حدث الحضور مش موجود بعد التسجيل. حدّث الصفحة وتحقق قبل التكرار.';
          if(data.event_type!==attendanceForm.event)return 'الحدث اتحفظ بنوع مختلف. حدّث الصفحة وتحقق.';
          return null;
        })} />}
      {currentModule==='shifts'&&(['super_admin','admin'].includes(profile.role)
        ? <ShiftsPanel db={db} role={profile.role} companyId={profile.company_id} branchId={profile.branch_id||null}/>
        : <section className="panel"><header className="panel-head"><div><h3>ورديات الكاشير</h3><p>فتح الوردية وإغلاقها ومراجعة فروق الخزينة عمل إداري.</p></div></header>
            <div className="inline-error" role="alert">الشاشة دي للإدارة فقط: حسابك يقدر يشوف بياناته التانية، لكن ورديات الكاشير ومراجعتها وإغلاقها إداريًا للإدارة.</div>
          </section>)}
      {currentModule==='finance'&&<Finance table={<ExpensesTable db={db} companyId={profile.company_id} refreshKey={version} branches={branches} role={profile.role} onVoid={(row:any,reason:string)=>runMutation(async()=>{const {error}=await db.rpc('void_expense',{p_expense:row.id,p_reason:reason});if(error)throw error;return {ok:true};},'تم إلغاء المصروف ورجوع المبلغ للخزينة.')}/>} rows={filtered} branches={branches} cashboxes={cashboxes} form={expenseForm} setForm={setExpenseForm} showCreate={showCreate} issue={error} busy={busy} onClose={()=>setShowCreate(false)} onSave={()=>{const log:any[]=(window as any).__expenseLog=((window as any).__expenseLog||[]);const k=expenseKey;return runVerified(async()=>{let r:any;try{r=await db.rpc('create_expense',{p_branch:expenseForm.branch||null,p_cashbox:expenseForm.cashbox||null,p_category:expenseForm.category,p_amount_minor:Math.round(Number(expenseForm.amount)*100),p_description:expenseForm.description,p_client_key:k});}catch(e:any){log.push({key:k,threw:String((e&&e.message)||e)});throw e;}log.push({key:k,error:r&&r.error?String(r.error.message||r.error):null});lastExpenseId.current=typeof r?.data==='string'?r.data:null;return r},'تم تسجيل المصروف؛ وتم خصمه من الخزنة المحددة إذا تم اختيارها.',async()=>{
          const id=typeof lastExpenseId==='string'?lastExpenseId:null;
          if(!id)return null;
          const {data,error}=await db.from('expenses').select('id,amount_minor,cashbox_id').eq('id',id).maybeSingle();
          if(error)return 'اتسجل طلب المصروف، لكن تعذر التأكد من الصف. حدّث الصفحة وتحقق قبل التكرار.';
          if(!data)return 'المصروف مش موجود بعد التسجيل. حدّث الصفحة وتحقق قبل التكرار.';
          return null;
        }).then((ok:any)=>{log.push({key:k,ok});if(ok)setExpenseKey(newClientKey());return ok})}} />}
      {currentModule==='finance'&&<CashboxLedger db={db} refreshKey={version} role={profile.role}/>}
      {currentModule==='store_insights'&&<StoreInsightsPanel db={db}/>}
      {currentModule==='provider_usage'&&sessionRole==='super_admin'&&<ProviderUsagePanel db={db}/>}
      {currentModule==='reports'&&<ReportsPanel db={db} role={profile.role} branchId={profile.branch_id}/>}
      {/* Asking is every account's; granting is a manager's. Any role that is not a manager gets the request surface and
          its own requests, and never the panel that decides them. */}
      {currentModule==='permissions'&&!['super_admin','admin'].includes(profile.role)&&<PermissionRequest db={db} profile={profile}/>}
      {currentModule==='permissions'&&['super_admin','admin'].includes(profile.role)&&<Permissions table={<div className="perm-admin-table"><PermissionGrantsTable db={db} companyId={profile.company_id} refreshKey={version} canDecide={profile.role==='super_admin'} onDecision={(id,approve)=>runVerified(()=>db.rpc('decide_permission',{p_grant:id,p_approve:approve,p_minutes:30,p_uses:1}),approve?'تمت الموافقة على التصريح لمدة ٣٠ دقيقة واستخدام واحد.':'تم رفض الطلب، والصف يقول «مرفوض».',async()=>{const {data}=await db.from('permission_grants').select('status').eq('id',id).maybeSingle();const want=approve?'approved':'rejected';if(!data)return 'لم أجد طلب التصريح بعد القرار. حدّث الصفحة وتحقق من سجل التصاريح.';if(data.status!==want)return 'الطلب ما زال «'+data.status+'» ولم يتغيّر. حدّث الصفحة وتحقق من سجل التصاريح.';return null})} onRevoke={(id)=>runVerified(()=>db.rpc('revoke_permission_grant',{p_grant:id}),'تم إلغاء الصلاحية فورًا، وسُجّل من ألغاها ووقتها.',async()=>{const {data}=await db.from('permission_grants').select('status,revoked_at').eq('id',id).maybeSingle();if(!data)return 'لم أجد الصلاحية بعد الإلغاء. حدّث الصفحة وتحقق من سجل التصاريح.';if(data.status!=='expired'||!data.revoked_at)return 'الصلاحية ما زالت مفتوحة بعد طلب الإلغاء. حدّث الصفحة وتحقق من سجل التصاريح.';return null})} /></div>} rows={filtered} profile={profile} form={permissionForm} setForm={setPermissionForm} showCreate={showCreate} onClose={()=>setShowCreate(false)} onRequest={()=>runVerified(()=>db.rpc('request_permission',{p_permission:permissionForm.permission,p_scope:permissionForm.scope,p_reason:permissionForm.reason}),'تم إرسال طلب التصريح للسوبر أدمن، وهو مستني قراره.',async()=>{
          const {data,error}=await db.from('permission_grants').select('id,status').eq('requested_by',profile?.id||'').eq('permission',permissionForm.permission).eq('status','pending').order('created_at',{ascending:false}).limit(1).maybeSingle();
          if(error)return 'اتعمل طلب التصريح، لكن تعذر التأكد منه. حدّث الصفحة وتحقق.';
          if(!data)return 'طلب التصريح مش موجود في القائمة. حدّث الصفحة وتحقق قبل التكرار.';
          return null;
        })} onDecision={(id,approve)=>runVerified(()=>db.rpc('decide_permission',{p_grant:id,p_approve:approve,p_minutes:30,p_uses:1}),approve?'تمت الموافقة على التصريح لمدة ٣٠ دقيقة واستخدام واحد.':'تم رفض الطلب، والصف يقول «مرفوض».',async()=>{const {data}=await db.from('permission_grants').select('status').eq('id',id).maybeSingle();const want=approve?'approved':'rejected';if(!data)return 'لم أجد طلب التصريح بعد القرار. حدّث الصفحة وتحقق من سجل التصاريح.';if(data.status!==want)return 'الطلب ما زال «'+data.status+'» ولم يتغيّر. حدّث الصفحة وتحقق من سجل التصاريح.';return null})} actions={grantableActions} />}
      {currentModule==='account_permissions'&&['super_admin','admin'].includes(profile.role)&&<AccountPermissions db={db} companyId={profile.company_id} employees={employees}/>}
      {currentModule==='audit'&&<AuditPanel db={db} companyId={profile.company_id} role={profile.role}/>}
      {currentModule==='approvals'&&['super_admin','admin'].includes(profile.role)&&<ApprovalsPanel db={db} profile={profile} notify={notify}/>}
      {currentModule==='roles'&&<CustomRolesPanel db={db} profile={profile} notify={notify}/>}
      {currentModule==='team_admin'&&<TeamAdminPanel db={db} profile={profile} notify={notify}/>}
      {currentModule==='attendance_ops'&&<AttendanceOpsPanel db={db} profile={profile}/>}
      {currentModule==='notifications'&&<NotificationSettings db={db}/>}
      {currentModule==='system_admin'&&<SystemAdminPanel db={db} profile={profile} notify={notify}/>}
      {currentModule==='settings'&&<ReceiptDesignPanel db={db} notify={notify}/>}
      {currentModule==='settings'&&<SettingsPanel table={<SettingsVersionsTable db={db} companyId={profile.company_id} refreshKey={version}/>} rows={filtered} template={codeTemplate} aliases={codeAliases} form={templateForm} setForm={setTemplateForm} showCreate={showCreate} onClose={()=>setShowCreate(false)} onSave={()=>runVerified(()=>db.rpc('create_code_template_version',{p_separator:templateForm.separator,p_parts:[{key:'model',label:'الموديل',kind:templateForm.modelKind,length:Number(templateForm.modelLength)},{key:'color',label:'اللون',kind:templateForm.colorKind,length:Number(templateForm.colorLength)},{key:'size',label:'المقاس',kind:templateForm.sizeKind,length:Number(templateForm.sizeLength)}],p_check_digit:templateForm.checkDigit,p_grant:templateForm.grant||null}),'تم إنشاء إصدار جديد من قالب الأكواد. راجعي طلب التصريح إذا تم تغيير بنية مستخدمة سابقًا.',async()=>{
          // The newest version is the one the next barcode will use: read it back rather than trust the call.
          const {data,error}=await db.from('code_templates').select('version,separator,check_digit').order('version',{ascending:false}).limit(1).maybeSingle();
          if(error)return 'اتعمل طلب الإصدار، لكن تعذر التأكد منه. حدّث الصفحة وتحقق.';
          if(!data)return 'مفيش إصدار قالب بعد الحفظ. حدّث الصفحة وتحقق قبل التكرار.';
          if(data.separator!==templateForm.separator)return 'الإصدار اتحفظ بفاصل مختلف. حدّث الصفحة وتحقق.';
          return null;
        })} />}</>}
      {busy&&<div className="loading-line"><span/> {progress||'جارٍ تحميل البيانات أو تنفيذ العملية…'}</div>}
      <div className="page-footer"><span>BIGGEST RETAIL CONTROL CENTER</span><span>جميع المبالغ مخزنة بالقروش</span></div>
      </div></main>
  </div></BusyContext.Provider></DbContext.Provider>;
}
function Panel({children,title,sub,tools}:{children:any;title:string;sub?:string;tools?:any}){return <section className="data-panel"><div className="panel-heading"><div><b>{title}</b>{sub&&<small>{sub}</small>}</div>{tools}</div>{children}</section>}
function Table({headers,rows,details,empty='لا توجد بيانات مسجلة حتى الآن'}:{headers:string[];rows:any[][];details?:(ReactNode|null)[];empty?:string}){
  const loading=useContext(BusyContext);
  const [openRow,setOpenRow]=useState<number|null>(null);
  // Every list in the console pages: 25 rows by default, the count and the page numbers under the table.
  const pager=usePager(rows);
  const visible=pager.slice;
  const offset=(pager.page-1)*pager.size;
  // Turning the page closes whatever detail was open: an open row belongs to the row it was opened on.
  useEffect(()=>{setOpenRow(null)},[pager.page,pager.size]);
  return <><div className="table-scroll"><table className="pro-table"><thead><tr>{details&&<th className="srv-expand" aria-label="تفاصيل"/>}{headers.map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{rows.length?visible.map((row,i)=>{
    const hasDetail=!!details&&!!details[offset+i];
    const open=openRow===i;
    return <Fragment key={i}>
      <tr>{details&&<td className="srv-expand">{hasDetail&&<button type="button" className={open?'open':''} aria-expanded={open} aria-label={open?'إخفاء التفاصيل':'عرض التفاصيل'} onClick={()=>setOpenRow(open?null:i)}><ChevronDown size={14}/></button>}</td>}{row.map((cell:any,j:number)=><td key={j} data-label={headers[j]}>{typeof cell==='number'?fmtNumber(cell):(cell??'—')}</td>)}</tr>
      {hasDetail&&open&&<tr className="srv-detail"><td className="srv-detail-cell" colSpan={headers.length+1}>{details![offset+i]}</td></tr>}
    </Fragment>;
  }):loading?<tr><td colSpan={headers.length+(details?1:0)}><div className="empty-row skeleton-row"><span/><span/><span/><b>جارٍ التحميل…</b></div></td></tr>:<tr><td colSpan={headers.length+(details?1:0)}><div className="empty-row"><Boxes size={21}/><b>{empty}</b><small>ستظهر البيانات هنا بعد تسجيل أول عملية.</small></div></td></tr>}</tbody></table></div>{rows.length>0&&<TablePager pager={pager}/>}</>;
}
function SearchBar({value,onChange,placeholder='ابحث في السجلات…'}:{value:string;onChange:(v:string)=>void;placeholder?:string}){return <label className="table-search"><Search size={16}/><input value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder}/></label>}
function FormField({label,children}:{label:string;children:any}){return <label className="form-field"><span>{label}</span>{children}</label>}
function Modal({children,onClose,title}:{children:any;onClose:()=>void;title:string}){
  // Escape and a click outside the dialog come from the shared behaviour, the same one every menu uses.
  const backdrop=useDismissable<HTMLDivElement>({open:true,onClose});
  useEffect(()=>{const previous=document.body.style.overflow;document.body.style.overflow='hidden';return()=>{document.body.style.overflow=previous;};},[]);
  return <div className="modal-backdrop" ref={backdrop} onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><div className="form-modal" role="dialog" aria-modal="true" aria-label={title}><button className="modal-close" onClick={onClose} aria-label="إغلاق"><X size={18}/></button><h2>{title}</h2>{children}</div></div>;
}
function Labels(_props:{variants?:any[]}) {
  const ctx=useContext(DbContext);
  const [term,setTerm]=useState('');
  const [results,setResults]=useState<any[]>([]);
  const [searching,setSearching]=useState(false);
  const [product,setProduct]=useState<any|null>(null);
  const [sizes,setSizes]=useState<any[]>([]);
  const [picked,setPicked]=useState<string[]>([]);
  const [loadingSizes,setLoadingSizes]=useState(false);
  const [count,setCount]=useState('1');
  const [notFound,setNotFound]=useState(false);
  const [tpl,setTpl]=useState<any>({width_mm:50,height_mm:30,font_size:8,logo_url:'',show:{name:true,code:true,size:true,color:true,price:false,qr:true,barcode:true}});
  const [uploadingLogo,setUploadingLogo]=useState(false);
  const [isSuper,setIsSuper]=useState(false);
  const [myRole,setMyRole]=useState('');
  const [grant,setGrant]=useState<any>(null);
  const [reason,setReason]=useState('');
  const [requesting,setRequesting]=useState(false);
  const [lastPrint,setLastPrint]=useState<any>(null);
  const [saving,setSaving]=useState(false);
  const [savedNote,setSavedNote]=useState('');
  const companyId=ctx?.companyId||'';
  const amount=Math.min(100,Math.max(1,Number(count)||1));
  const chosen=sizes.filter(v=>picked.includes(v.id));
  const totalLabels=chosen.length*amount;
  const wmm=Number(tpl?.width_mm||50), hmm=Number(tpl?.height_mm||30);

  // The design is the company's setting, not the screen's: whoever prints later reads the same row.
  useEffect(()=>{
    if(!ctx?.db||!companyId) return; let live=true;
    ctx.db.from('label_templates').select('*').eq('company_id',companyId).maybeSingle()
      .then(({data}:any)=>{ if(live&&data) setTpl(data); });
    // getSession reads the session this tab already holds; getUser asks the auth server again on every mount.
    ctx.db.auth.getSession().then(async ({data}:any)=>{
      const uid=data?.session?.user?.id; if(!uid) return;
      const {data:row}=await ctx.db.from('profiles').select('role').eq('id',uid).maybeSingle();
      if(live){ setIsSuper(row?.role==='super_admin'); setMyRole(row?.role||''); }
      if(row?.role!=='super_admin'){
        const {data:g}=await ctx.db.from('permission_grants').select('id,status,expires_at')
          .eq('permission','labels.design').eq('requested_by',uid).in('status',['pending','approved'])
          .order('created_at',{ascending:false}).limit(1).maybeSingle();
        if(live) setGrant(g||null);
      }
    }).catch(()=>{});
    return ()=>{live=false;};
  },[ctx,companyId]);

  useEffect(()=>{
    const q=term.trim();
    if(!ctx?.db||!companyId||q.length<2){setResults([]);setSearching(false);setNotFound(false);return;}
    let live=true; setSearching(true); setNotFound(false);
    const timer=setTimeout(async()=>{
      try{
        const {data,error}=await ctx.db.from('models')
          .select('id,name,code,published,active')
          .eq('company_id',companyId).eq('active',true)
          .or(`name.ilike.%${q}%,code.ilike.%${q}%,name_normalized.ilike.%${q}%`)
          .order('name').limit(12);
        if(!live) return;
        if(error) throw error;
        setResults(data||[]); setNotFound((data||[]).length===0);
      }catch{ if(live){setResults([]);setNotFound(true);} }
      finally{ if(live) setSearching(false); }
    },300);
    return ()=>{live=false;clearTimeout(timer);};
  },[term,ctx,companyId]);

  async function pickProduct(row:any){
    setProduct(row); setTerm(row.name||row.code||''); setResults([]); setNotFound(false);
    setLoadingSizes(true); setSizes([]); setPicked([]);
    try{
      const {data,error}=await ctx!.db.from('variants').select('id,sku,size,color_name,model_id,price_minor').eq('model_id',row.id).eq('active',true).order('size').order('sku');
      if(error) throw error;
      const rows=data||[];
      setSizes(rows); setPicked(rows.map((v:any)=>v.id));
    }catch{ setSizes([]); }
    finally{ setLoadingSizes(false); }
  }
  async function printLabels(setTo?:any){
    const target = setTo || { product, sizes: chosen, amount };
    if(!target?.sizes?.length||!ctx?.db) { window.print(); return; }
    setLastPrint(target);
    await printDocument(ctx.db,'label',(target.product?.id||'unknown'),{product:target.product?.name,code:target.product?.code,skus:target.sizes.map((v:any)=>v.sku),copies:target.amount,count:target.sizes.length*target.amount});
  }
  const clear=()=>{setProduct(null);setTerm('');setResults([]);setSizes([]);setPicked([]);setCount('1');setNotFound(false);};
  const toggle=(id:string)=>setPicked(list=>list.includes(id)?list.filter(x=>x!==id):[...list,id]);
  async function uploadLogo(file:File){
    if(!ctx?.db) return;
    setUploadingLogo(true); setSavedNote('');
    try{
      await validateCatalogImage(ctx.db,file,'brand');
      const body=new FormData(); body.append('file',file); body.append('settingKey','brand');
      const res=await catalogRequest(ctx.db,'/v1/admin/storefront/media',{method:'POST',body},'تعذر رفع الشعار. أعد المحاولة.');
      if(res?.url) setTpl((t:any)=>({...t,logo_url:res.url}));
      setSavedNote('تم رفع الشعار. احفظ التصميم ليعتمد في كل طباعة.');
    }catch(e:any){ setSavedNote(e?.message||'تعذر رفع الشعار.'); }
    finally{ setUploadingLogo(false); }
  }
  async function requestDesign(){
    if(!ctx?.db) return;
    setRequesting(true); setSavedNote('');
    try{
      const {error}=await ctx.db.rpc('request_permission',{p_permission:'labels.design',p_scope:'company',p_reason:reason.trim()});
      // supabase-js returns the failure instead of throwing it: a request that never reached the database must not show
      // as pending, or the admin waits for an approval nobody can give.
      if(error) throw new Error(error.message);
      setSavedNote('تم إرسال الطلب. يفتحه السوبر أدمن من شاشة الموافقات.');
      setGrant({status:'pending'});
    }catch(e:any){ setSavedNote('تعذر إرسال الطلب: '+(e?.message||'')); }
    finally{ setRequesting(false); }
  }
  // A grant has a clock: an approved grant whose time is up is no grant at all, and the screen must say so rather than
  // offer a save the database will refuse.
  const grantLive=!!grant && grant.status==='approved' && (!grant.expires_at || new Date(grant.expires_at).getTime()>Date.now());
  const canDesign=isSuper||grantLive;
  const saveTemplate=async()=>{
    if(!ctx?.db||!companyId||!tpl) return;
    setSaving(true); setSavedNote('');
    try{
      const {error}=await ctx.db.from('label_templates').upsert({company_id:companyId,width_mm:wmm,height_mm:hmm,font_size:Number(tpl.font_size||8),logo_url:tpl.logo_url||null,show:tpl.show,updated_at:new Date().toISOString()},{onConflict:'company_id'});
      if(error) throw error;
      // Every print after this follows the row, so the row is what the note reports: an upsert that landed with a
      // different size is a label that comes out the wrong size on paper.
      const {data:labelRow,error:labelRead}=await ctx.db.from('label_templates').select('width_mm,height_mm,font_size,show').eq('company_id',companyId).maybeSingle();
      if(labelRead) throw new Error('اتعمل طلب الحفظ، لكن تعذر التأكد من الصف. حدّث الصفحة وتحقق قبل الطباعة.');
      if(!labelRow) throw new Error('تصميم الملصق مش محفوظ: مفيش صف للشركة. أعد المحاولة قبل الطباعة.');
      if(Number(labelRow.width_mm)!==Number(wmm)||Number(labelRow.height_mm)!==Number(hmm)) throw new Error('مقاس الملصق ما اتحفظش زي ما اخترته. حدّث الصفحة وتحقق قبل الطباعة.');
      if(Number(labelRow.font_size)!==Number(tpl.font_size||8)) throw new Error('حجم خط الملصق ما اتحفظش زي ما اخترته. حدّث الصفحة وتحقق قبل الطباعة.');
      setSavedNote('تم حفظ تصميم الملصق، والصف المحفوظ مطابق لما اخترته. كل طباعة بعده تتبعه.');
    }catch(e:any){ setSavedNote('تعذر الحفظ: '+(e?.message||'حاول مرة أخرى')); }
    finally{ setSaving(false); }
  };

  return <>
    <style>{`@media print{@page{size:${wmm}mm ${hmm}mm;margin:0}}`}</style>
    <Panel title="ملصقات المنتجات" sub="ابحث باسم المنتج أو بكوده، اختر المقاسات، وحدّد عدد النسخ. كل ملصق يحمل الكود نفسه في QR وCode 128.">
      <div className="label-search">
        <label className="form-field"><span>ابحث عن منتج</span>
          <div className="label-search-box">
            <Search size={16}/>
            <input value={term} placeholder="اسم المنتج أو كوده، مثال: تيشيرت قطن أو M-0001" onChange={e=>{setTerm(e.target.value); if(product) setProduct(null);}} />
            {searching && <small>جارٍ البحث…</small>}
          </div>
        </label>
        {results.length>0 && <ul className="label-results" role="listbox">
          {results.map(r=><li key={r.id}><button type="button" onClick={()=>void pickProduct(r)}>
            <b>{r.name}</b><span className="code-text">{r.code}</span>
            {!r.published && <em>غير منشور</em>}
            {lastPrint?.product?.id===r.id && <em className="print-count">اتطبعت {lastPrint.sizes.length*lastPrint.amount} نسخة في آخر طبعة</em>}
          </button></li>)}
        </ul>}
        {notFound && !searching && <p className="form-hint">لا يوجد منتج بهذا الاسم أو الكود. جرّب جزءًا من الاسم.</p>}
      </div>
    </Panel>

    {product && <Panel title="المقاسات والعدد" sub="اختر المقاسات التي تريد ملصقاتها. المنتج القديم والجديد سواء هنا.">
      <dl className="kv label-selection">
        <dt>المنتج</dt><dd><b>{product.name}</b></dd>
        <dt>الكود</dt><dd><span className="code-text">{product.code}</span></dd>
        <dt>المقاسات المتاحة</dt><dd>{loadingSizes?'جارٍ التحميل…':`${sizes.length} مقاس/لون`}</dd>
      </dl>
      <div className="label-sizes">
        {sizes.map(v=><label key={v.id} className={picked.includes(v.id)?'label-size on':'label-size'}>
          <input type="checkbox" checked={picked.includes(v.id)} onChange={()=>toggle(v.id)} />
          <b>{v.size||'—'}</b><small>{v.color_name||''}</small><code>{v.sku}</code>
        </label>)}
        {!loadingSizes && sizes.length===0 && <p className="form-hint">هذا المنتج بلا مقاسات مسجّلة بعد.</p>}
      </div>
      <div className="label-toolbar">
        <label>عدد النسخ لكل مقاس<input type="number" min="1" max="100" value={count} onChange={e=>setCount(e.target.value)}/></label>
        <button type="button" className="secondary-action" onClick={()=>setPicked(picked.length===sizes.length?[]:sizes.map(v=>v.id))}>{picked.length===sizes.length?'إلغاء تحديد الكل':'تحديد كل المقاسات'}</button>
        <button type="button" className="primary-action" disabled={!chosen.length} onClick={()=>void printLabels()}>طباعة {totalLabels} ملصق <ArrowLeft size={16}/></button>
        <button type="button" className="secondary-action" disabled={!lastPrint} onClick={()=>void printLabels(lastPrint)}>إعادة طباعة الملصق {lastPrint?`(${lastPrint.sizes.length*lastPrint.amount})`:''}</button>
      </div>
      <p className="label-count-line" aria-live="polite">سيتم طباعة <b>{totalLabels}</b> ملصق: <b>{chosen.length}</b> مقاس/لون × <b>{amount}</b> نسخة لكل مقاس — على ورق {wmm} × {hmm} مم، ملصق واحد في كل صفحة.</p>
    </Panel>}

    {chosen.length>0 && <section className="label-print-area" aria-label="معاينة الملصقات">
      {chosen.flatMap((v:any)=>Array.from({length:amount},(_,i)=><ProductLabel key={`${v.id}-${i}`} sku={v.sku} name={product?.name||product?.code||'BIGGEST'} size={v.size} color={v.color_name} price={v.price_minor} tpl={tpl}/>))}
    </section>}

    {product && <Panel title="ملخص ما سيُطبع" sub="راجع الأرقام قبل أن تدفع ورقة إلى الطابعة.">
      <dl className="kv">
        <dt>المنتج</dt><dd>{product.name} <span className="code-text">{product.code}</span></dd>
        <dt>المقاسات المختارة</dt><dd>{chosen.length} من {sizes.length}</dd>
        <dt>نسخ لكل مقاس</dt><dd>{amount}</dd>
        <dt>إجمالي الملصقات</dt><dd><b>{totalLabels}</b></dd>
        <dt>مقاس الملصق</dt><dd>{wmm} × {hmm} مم</dd>
      </dl>
      <div className="drawer-actions">
        <button type="button" className="primary-action compact" disabled={!chosen.length} onClick={()=>void printLabels()}>طباعة {totalLabels} ملصق <ArrowLeft size={15}/></button>
        {lastPrint && <button type="button" className="secondary-action" onClick={()=>void printLabels(lastPrint)}>إعادة طباعة آخر مجموعة ({lastPrint.product?.name} · {lastPrint.sizes.length*lastPrint.amount} ملصق)</button>}
        <button type="button" className="secondary-action" onClick={clear}>إغلاق وإفراغ الاختيار</button>
      </div>
    </Panel>}

    {myRole && !['branch','cashier'].includes(myRole) && tpl && <Panel title="تصميم الملصق" sub={canDesign?'يُحفظ مرة واحدة، وكل طباعة بعده تتبعه — الشعار، الحقول الظاهرة، حجم الخط، ومقاس الملصق.':'هذا التصميم يخص السوبر أدمن. اطلب الصلاحية ويفتحها لك، وبعدها تُعدّل وتحفظ كأي إعداد.'}>
      <fieldset className={canDesign?'':'locked'} disabled={!canDesign} style={{border:0,padding:0,margin:0}}>
      <div className="label-design">
        <div className="form-field"><span>الشعار</span>
          <div className="label-logo-row">
            {tpl.logo_url? <img className="label-logo-preview" src={tpl.logo_url} alt=""/> : <small className="muted">لا شعار بعد</small>}
            <label className="secondary-action label-upload">{uploadingLogo?'جارٍ الرفع…':'رفع شعار'}
              <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={uploadingLogo} onChange={e=>{const f=e.target.files?.[0]; if(f) void uploadLogo(f); e.currentTarget.value='';}}/>
            </label>
            {tpl.logo_url && <button type="button" className="table-action" onClick={()=>setTpl({...tpl,logo_url:''})}>إزالة</button>}
          </div>
          <input dir="ltr" value={tpl.logo_url||''} placeholder="أو الصق رابط الشعار https://…" onChange={e=>setTpl({...tpl,logo_url:e.target.value})}/>
        </div>
        <label className="form-field"><span>العرض (مم)</span><input type="number" min="20" max="120" value={wmm} onChange={e=>setTpl({...tpl,width_mm:e.target.value})}/></label>
        <label className="form-field"><span>الارتفاع (مم)</span><input type="number" min="15" max="120" value={hmm} onChange={e=>setTpl({...tpl,height_mm:e.target.value})}/></label>
        <label className="form-field"><span>حجم الخط (pt)</span><input type="number" min="5" max="16" value={tpl.font_size||8} onChange={e=>setTpl({...tpl,font_size:e.target.value})}/></label>
      </div>
      <div className="label-design-fields">
        {([['name','اسم المنتج'],['code','كود SKU'],['size','المقاس'],['color','اللون'],['price','السعر'],['qr','QR'],['barcode','الباركود']] as [string,string][]).map(([key,label])=>
          <label key={key} className="label-size on"><input type="checkbox" checked={(tpl.show||{})[key]!==false} onChange={()=>setTpl({...tpl,show:{...(tpl.show||{}),[key]:(tpl.show||{})[key]===false}})}/><b>{label}</b></label>)}
      </div>
      </fieldset>
      <div className="drawer-actions">
        {canDesign
          ? <button type="button" className="primary-action compact" disabled={saving} onClick={()=>void saveTemplate()}>{saving?'جارٍ الحفظ…':'حفظ التصميم'}</button>
          : grant?.status==='pending'
            ? <p className="form-hint">طلبك بانتظار موافقة السوبر أدمن.</p>
            : grant && grant.status==='approved' && !grantLive
              ? <p className="form-hint">انتهت مدة الصلاحية الممنوحة. اطلبها من جديد.</p>
            : <><input className="perm-reason" value={reason} onChange={e=>setReason(e.target.value)} placeholder="سبب طلب صلاحية تصميم الملصق (٨ أحرف على الأقل)"/><button type="button" className="primary-action compact" disabled={requesting||reason.trim().length<8} onClick={()=>void requestDesign()}>{requesting?'جارٍ الإرسال…':'طلب صلاحية تصميم الملصق'}</button></>}
        {savedNote && <p className="form-hint">{savedNote}</p>}
      </div>
    </Panel>}
  </>;
}
function ProductLabel({sku,name,size,color,price,tpl}:{sku:string;name:string;size:string;color:string;price?:number;tpl?:any}) {
  // The label prints the SKU in the barcode and in the QR: it is unique per size and colour and always present.
  const code = sku;
  const show = tpl?.show || {name:true,code:true,size:true,color:true,price:false,qr:true,barcode:true};
  const qr=useRef<HTMLCanvasElement>(null);
  const barcode=useRef<SVGSVGElement>(null);
  const [invalid,setInvalid]=useState(false);
  useEffect(()=>{
    let active=true;
    // The two encoders are only needed when a label is drawn, so they load with this screen, not with the console.
    void (async()=>{
      const [{default:QRCode},{default:JsBarcode}]=await Promise.all([import('qrcode'),import('jsbarcode')]);
      if(!active) return;
      if(qr.current&&show.qr!==false) void QRCode.toCanvas(qr.current,sku,{width:96,margin:1,errorCorrectionLevel:'M',color:{dark:'#14251d',light:'#ffffff'}}).catch(()=>{if(active)setInvalid(true)});
      if(barcode.current&&show.barcode!==false) {
        try { JsBarcode(barcode.current,code,{format:'CODE128',displayValue:false,margin:0,width:1.25,height:28,lineColor:'#14251d'}); }
        catch { if(active)setInvalid(true); }
      }
    })().catch(()=>{if(active)setInvalid(true)});
    return ()=>{active=false};
  },[sku,show.qr,show.barcode]);
  return <article className="product-label" style={{fontSize:`${tpl?.font_size||8}pt`}}>
    <div className="label-copy">
      {tpl?.logo_url? <img className="label-logo" src={tpl.logo_url} alt=""/> : <b>BIGGEST</b>}
      {show.name!==false && <strong>{name}</strong>}
      {show.size!==false && <small>{[color,size].filter(Boolean).join(' · ')}</small>}
      {show.price!==false && price? <small className="label-price">{fmtMoney(price)}</small> : null}
      {show.barcode!==false && <svg ref={barcode} className="label-barcode"/>}
      {show.code!==false && <code>{sku}</code>}
    </div>
    {show.qr!==false && <div className="label-qr-wrap">{invalid?<span>تحقق من الكود</span>:<canvas ref={qr} aria-label={`QR ${sku}`}/>}</div>}
  </article>;
}

function Models({rows,categories,busy,actionIssue,showCreate,form,setForm,onSave,onClose,onUploadImage,onDeleteImage,onReorderImage,onSetSizePrice,onSetSizePrices,onSetVariantPrice,onEdit,onDelete,onDiscount,onDiscountMany,onRefreshModel,canEdit}:{rows:any[];categories:any[];busy:boolean;actionIssue:string;showCreate:boolean;form:any;setForm:any;onSave:()=>void;onClose:()=>void;onUploadImage:(modelId:string,files:File[])=>void;onDeleteImage:(modelId:string,imageId:string)=>void;onReorderImage:(modelId:string,imageIds:string[])=>void;onSetSizePrice:(modelId:string,size:string,priceMinor:number|null)=>Promise<boolean>;onSetVariantPrice:(variantId:string,priceMinor:number|null)=>Promise<boolean>;onSetSizePrices:(modelId:string,sizes:string[],priceMinor:number|null)=>Promise<boolean>;onEdit:(modelId:string,values:any)=>Promise<boolean>;onDelete:(row:any)=>void;onDiscount:(modelId:string,percent:number)=>Promise<{base_price_minor:number;compare_at_minor:number|null}|null>;onDiscountMany:(modelIds:string[],percent:number)=>Promise<{done:number;failed:number}|null>;onRefreshModel:(modelId:string)=>Promise<any|null>;canEdit:boolean}){
  const mediaBase=(process.env.NEXT_PUBLIC_R2_PUBLIC_URL||'').replace(/\/$/,'');
  const [editing,setEditing]=useState<any>(null);
  // Deleting a product takes its sizes, colours and pictures with it. The dialog names the product, shows it, and asks
  // for its code - the same rule as before, in the console's own frame instead of a browser prompt.
  const [deleteTarget,setDeleteTarget]=useState<any>(null);
  const [deleteCode,setDeleteCode]=useState('');
  const [editForm,setEditForm]=useState<any>({});
  // Opening a product shows the offer it already carries, so the field never starts blank on a discounted product.
  function startEdit(row:any){setEditing(row);setEditIssue('');setRequestFailed(false);setDiscountNote('');const pct=discountPercentOf(Number(row.base_price_minor||0),row.compare_at_minor==null?null:Number(row.compare_at_minor));setDiscountPct(pct>0?String(pct):'');setEditForm({name:row.name||'',slug:row.slug||'',description:row.description||'',category_id:row.category_id||'',base_price_minor:String(Number(row.base_price_minor||0)/100),compare_at_minor:row.compare_at_minor==null?'':String(Number(row.compare_at_minor)/100),seo_title:row.seo_title||'',seo_description:row.seo_description||'',published:!!row.published,featured:!!row.featured,is_new_arrival:!!row.is_new_arrival,active:!!row.active});}
  const [editIssue,setEditIssue]=useState('');
  const [requestFailed,setRequestFailed]=useState(false);
  // The offer is applied to the saved product, not to the half-typed form: it moves the price and every size at once,
  // so the number on screen after it comes back is the number the store and the till will charge.
  const [discountPct,setDiscountPct]=useState('');
  const [discountBusy,setDiscountBusy]=useState(false);
  const [discountNote,setDiscountNote]=useState('');
  // The size fields are uncontrolled and were filled from the product as it was when the dialog opened, so after any
  // price tool ran they kept showing the old number until the dialog was reopened. The product is re-read after a
  // change and the fields remount on what is actually saved.
  const [priceEpoch,setPriceEpoch]=useState(0);
  async function refreshPrices(){if(!editing)return;const fresh=await onRefreshModel(editing.id);if(fresh)setEditing((prev:any)=>prev?{...prev,base_price_minor:fresh.base_price_minor,compare_at_minor:fresh.compare_at_minor,variants:fresh.variants}:prev);setPriceEpoch(n=>n+1);}
  // A discount on a set: the manager ticks products in the table and puts one percentage on all of them. Each
  // product still goes through the same function as the single product, so a price typed by hand is respected and
  // every size moves with its product; nothing new is trusted here.
  const [picked,setPicked]=useState<string[]>([]);
  const [bulkPct,setBulkPct]=useState('');
  const [bulkBusy,setBulkBusy]=useState(false);
  const [bulkNote,setBulkNote]=useState('');
  const pickedRows=rows.filter((r:any)=>picked.includes(r.id));
  const pickedWithOffer=pickedRows.filter((r:any)=>r.compare_at_minor!=null).length;
  function togglePick(id:string){setBulkNote('');setPicked(p=>p.includes(id)?p.filter(x=>x!==id):[...p,id]);}
  function toggleAll(){setBulkNote('');setPicked(p=>rows.length&&p.length===rows.length?[]:rows.map((r:any)=>r.id));}
  async function applyBulk(percent:number){
    if(!canEdit||bulkBusy)return;
    if(percent!==0&&(!Number.isFinite(percent)||percent<=0||percent>=100)){setBulkNote('اكتب نسبة خصم من 1 إلى 99.');return;}
    const eligible=pickedRows.filter((r:any)=>percent===0?r.compare_at_minor!=null:Number(r.base_price_minor||0)>0);
    if(!eligible.length){setBulkNote(percent===0?'المحدد كله مفيش عليه خصم أصلًا.':'المحدد مفيش له سعر بيع يتخصم منه.');return;}
    setBulkBusy(true);setBulkNote('');
    const saved=await onDiscountMany(eligible.map((r:any)=>r.id),percent);
    setBulkBusy(false);
    if(!saved){setBulkNote('الخصم مش اتحفظ على المحدد. جرّب تاني.');return;}
    if(saved.failed)setBulkNote(`اتعمل على ${saved.done}، وفشل ${saved.failed}. جرّب تاني على الباقي.`);
    else setBulkNote(`تم على ${saved.done} منتج.`);
    setPicked([]);if(percent!==0)setBulkPct(String(percent));
  }
  const savedPrice=Number(editing?.base_price_minor||0);
  const savedCompare=editing?.compare_at_minor==null?null:Number(editing.compare_at_minor);
  // What the offer will do, before it is applied: the list it is taken from and the price it lands on.
  const discountPreview=(()=>{
    const pct=Number(discountPct);
    if(!editing||!Number.isFinite(pct)||pct<=0||pct>=100||savedPrice<=0)return '';
    const list=savedCompare!==null&&savedCompare>savedPrice?savedCompare:savedPrice;
    const next=priceAfterDiscount(list,pct);
    return `هيبقى ${fmtMoney(next)} بدل ${fmtMoney(list)} — وفّر ${fmtMoney(list-next)} (${discountPercentOf(next,list)}%).`;
  })();
  async function applyDiscount(percent:number){
    if(!editing||!canEdit||discountBusy)return;
    if(percent!==0&&(!Number.isFinite(percent)||percent<=0||percent>=100)){setDiscountNote('اكتب نسبة خصم من 1 إلى 99.');return;}
    setDiscountBusy(true);setDiscountNote('');
    const saved=await onDiscount(editing.id,percent);
    setDiscountBusy(false);
    if(!saved){setDiscountNote('الخصم مش اتحفظ. جرّب تاني.');return;}
    setEditing({...editing,base_price_minor:saved.base_price_minor,compare_at_minor:saved.compare_at_minor});
    setEditForm((f:any)=>({...f,base_price_minor:String(Number(saved.base_price_minor||0)/100),compare_at_minor:saved.compare_at_minor==null?'':String(Number(saved.compare_at_minor)/100)}));
    setDiscountPct(percent===0?'':String(percent));
    // The offer moved the product price and every size with it; show the sizes that are saved now.
    await refreshPrices();
  }
  async function submitEdit(){
    setEditIssue('');setRequestFailed(false);
    const price=Math.round(Number(editForm.base_price_minor)*100);
    const compare=editForm.compare_at_minor===''?null:Math.round(Number(editForm.compare_at_minor)*100);
    if(editForm.name.trim().length<2||!Number.isFinite(price)||price<=0) { setEditIssue('اكتب اسم المنتج وسعر بيع أكبر من صفر.'); return; }
    if(compare!==null&&(!Number.isFinite(compare)||compare<price)){setEditIssue('اكتب سعرًا قبل الخصم لا يقل عن سعر البيع، أو اتركه فارغًا.');return;}
    if(editForm.published&&(!editing?.model_images?.length||!editing?.variants?.length)){setEditIssue('أضف صورة ومقاسًا ولونًا واحدًا على الأقل، ثم أعد النشر.');return;}if(editForm.published&&String(editForm.description||'').trim().length<30){setEditIssue('أضف وصفًا للمنتج لا يقل عن 30 حرفًا، ثم أعد النشر.');return;}
    const slug=String(editForm.slug||'').trim().toLowerCase();
    if(!slug||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)){setEditIssue('استخدم في الرابط المختصر حروفًا إنجليزية صغيرة أو أرقامًا، وافصل الكلمات بشرطة.');return;}
    const saved = await onEdit(editing.id,{name:editForm.name.trim(),slug,description:editForm.description||null,category_id:editForm.category_id||null,base_price_minor:price,compare_at_minor:compare,seo_title:editForm.seo_title||null,seo_description:editForm.seo_description||null,published:!!editForm.published,featured:!!editForm.featured,is_new_arrival:!!editForm.is_new_arrival,active:!!editForm.active});
    if (saved) setEditing(null);
    else setRequestFailed(true);
  }
  // Pictures, their tools and the upload control moved into the row expander: the row keeps only what a person
  // scans for, so the table fits a laptop screen with no sideways scroll.
  const rowDetail = (r:any) => <div className="model-detail-images"><div className="model-images" key={`images-${r.id}`}>{(()=>{const imgs=[...(r.model_images||[])].sort((a:any,b:any)=>Number(a.sort_order)-Number(b.sort_order));const move=(i:number,dir:number)=>{const ids=imgs.map((x:any)=>x.id);const j=i+dir;if(j<0||j>=ids.length)return;[ids[i],ids[j]]=[ids[j],ids[i]];onReorderImage(r.id,ids);};return <>{imgs.map((image:any,i:number)=><div className="model-image-thumb" key={image.id}>{mediaBase?<img src={`${mediaBase}/${String(image.storage_key||'').replace(/^\/+/, '')}`} alt={image.alt||r.name} loading="lazy"/>:<span>صورة</span>}{i===0&&<i className="cover-tag">الغلاف</i>}{canEdit&&<span className="image-tools"><button type="button" title={i===0?"دي الغلاف بالفعل":"اجعلها صورة الغلاف"} aria-label="اجعلها صورة الغلاف" disabled={i===0} onClick={()=>onReorderImage(r.id,[image.id,...imgs.filter((x:any)=>x.id!==image.id).map((x:any)=>x.id)])}><Star size={10}/></button><button type="button" title={i===0?"دي أول صورة في الترتيب":"تقديم الصورة"} aria-label="تقديم الصورة" disabled={i===0} onClick={()=>move(i,-1)}><ArrowRight size={13}/></button><button type="button" title={i===imgs.length-1?"دي آخر صورة في الترتيب":"تأخير الصورة"} aria-label="تأخير الصورة" disabled={i===imgs.length-1} onClick={()=>move(i,1)}><ArrowLeft size={13}/></button><button type="button" title="حذف الصورة" aria-label="حذف الصورة" onClick={()=>{if(window.confirm('حذف صورة المنتج نهائيًا؟'))onDeleteImage(r.id,image.id)}}><Trash2 size={11}/></button></span>}</div>)}{!imgs.length&&<span className="muted">لا توجد صور</span>}</>;})()}</div><label className="upload-control">رفع صور<input type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={e=>{const files=Array.from(e.currentTarget.files||[]);if(files.length)onUploadImage(r.id,files);e.currentTarget.value=''}}/></label></div>;
  return <>
    <Panel title="كتالوج الملابس الرجالي الكبيرة" sub={busy && rows.length === 0 ? 'جارٍ تحميل الموديلات…' : `${fmtNumber(rows.length)} موديل محمّل · لا يظهر المنتج على المتجر قبل نشره`} tools={<span className="soft-tag">MEN · BIG & TALL</span>}>
      {busy && rows.length === 0 && <div className="loading-line"><span />جارٍ تحميل الموديلات…</div>}
      <div style={{border:'1px solid #e6e1d6',background:'#faf7f0',padding:'10px 12px',display:'flex',flexDirection:'column',gap:'6px',margin:'0 0 10px'}}>
        <b style={{fontSize:'13px'}}>خصم على مجموعة منتجات</b>
        <small style={{color:'#6b6e66'}}>{pickedRows.length?`${pickedRows.length} منتج محدد · ${pickedWithOffer} عليهم سعر قبل خصم مسجّل والنسبة هتتحسب عليه · ${pickedRows.length-pickedWithOffer} هيتسجّل سعرهم الحالي كسعر قبل الخصم.`:'حدد منتجات من الجدول، أو «تحديد كل المعروض»، وبعدين اكتب النسبة.'}</small>
        <div style={{display:'flex',alignItems:'center',gap:'8px',flexWrap:'wrap'}}>
          <input type="number" min="1" max="99" step="1" dir="ltr" style={{width:'84px'}} value={bulkPct} onChange={e=>{setBulkPct(e.target.value);setBulkNote('')}} placeholder="15" disabled={!canEdit}/>
          <span>%</span>
          <button type="button" className="secondary-action" onClick={()=>void applyBulk(Number(bulkPct))} disabled={!canEdit||bulkBusy||!pickedRows.length}>{bulkBusy?'جارٍ التطبيق…':`تطبيق على المحدد (${pickedRows.length})`}</button>
          <button type="button" className="secondary-action" onClick={()=>void applyBulk(0)} disabled={!canEdit||bulkBusy||!pickedRows.length}>شيل الخصم عن المحدد</button>
          <button type="button" className="secondary-action" onClick={toggleAll} disabled={!rows.length}>{pickedRows.length&&pickedRows.length===rows.length?'إلغاء التحديد':'تحديد كل المعروض'}</button>
        </div>
        {bulkNote&&<small style={{color:'#a33'}} role="alert">{bulkNote}</small>}{(()=>{const bad=(r:any)=>!(r.model_images||[]).length||!/^https:\/\//i.test(String(mediaBase||''));const n=rows.filter(bad).length;return n?<small style={{color:'#a33'}}>{n} منتج في هذه الصفحة صوره مش هتوصل للمتجر — بيظهر بصورة بديلة.</small>:null})()}
        {/* A product whose pictures will not reach the store still sells nothing, and the row used to look exactly like a
            published one. Two different facts, said separately: the console has no image address at all, or these
            products have no pictures of their own. */}
        {!mediaBase
          ? <small style={{color:'#a33'}}>رابط صور المنتجات (NEXT_PUBLIC_R2_PUBLIC_URL) مش مضبوط في الأدمن — كل صور المنتجات هتظهر بديلة في المتجر.</small>
          : (()=>{const n=rows.filter((r:any)=>!(r.model_images||[]).length).length;return n?<small style={{color:'#a33'}}>{n} منتج في هذه الصفحة من غير صور — بيظهر بصورة بديلة في المتجر.</small>:null;})()}
      </div>
      <Table headers={['تحديد','كود الموديل','اسم الموديل','الفئة','السعر','المتغيرات','ظهور المتجر / إجراءات']} rows={rows.map(r=>[
        <input type="checkbox" key={`pick-${r.id}`} checked={picked.includes(r.id)} onChange={()=>togglePick(r.id)} disabled={!canEdit} aria-label={`تحديد ${r.code}`} style={{width:'15px',height:'15px'}}/>,
        <b className="code-text" key={`code-${r.id}`}>{r.code}</b>,<span className="clamp-cell" key={`name-${r.id}`} title={r.name}>{r.name}</span>,r.categories?.name||'—',<span key={`price-${r.id}`}><b>{fmt(Number(r.base_price_minor))}</b>{r.compare_at_minor?<del style={{display:'block',color:'#a2a39c',fontSize:'12px'}}>{fmt(Number(r.compare_at_minor))}</del>:null}</span>,<span className="variant-summary" key={`variants-${r.id}`}>{(()=>{const vs=(r.variants||[]).filter((v:any)=>v.active!==false);const sizes=[...new Set(vs.map((v:any)=>String(v.size)))].sort();const colors=[...new Set(vs.map((v:any)=>String(v.color_name||'')))].filter(Boolean);return sizes.length?<><b>{sizes.join(' · ')}</b><small>{sizes.length} مقاس · {colors.length} لون · {vs.length} SKU</small></>:<small className="muted">لا مقاسات</small>;})()}</span>,
        
        <div className="model-row-actions" key={`actions-${r.id}`}><span className={`state ${r.published&&r.active?'green':'grey'}`}>{!r.active?'موقوف':r.published?'منشور':'مسودة'}</span>{(!(r.model_images||[]).length||!/^https:\/\//i.test(String(mediaBase||'')))&&<span className="state red" title="صور المنتج مش هتوصل للمتجر بشكل صحيح — هيظهر بصورة بديلة لحد ما تتصلح">بدون صور</span>}{canEdit&&r.active&&<button type="button" className="secondary-action" onClick={()=>onEdit(r.id,{name:r.name,slug:r.slug,description:r.description,category_id:r.category_id,base_price_minor:r.base_price_minor,compare_at_minor:r.compare_at_minor,seo_title:r.seo_title,seo_description:r.seo_description,published:!r.published,featured:r.featured,is_new_arrival:r.is_new_arrival,active:r.active})}>{r.published?'إخفاء من المتجر':'نشر على المتجر'}</button>}{canEdit?<><button type="button" className="secondary-action" onClick={()=>startEdit(r)}>تعديل المنتج وSEO</button><button type="button" className="danger-action" onClick={()=>{setDeleteCode('');setDeleteTarget(r);}}>حذف المنتج</button></>:<small className="muted">للعرض فقط · لا تملك صلاحية تعديل الكتالوج</small>}</div>
      ])} details={rows.map((r:any)=>rowDetail(r))}/>
    </Panel>
    {showCreate&&<Modal title="إنشاء موديل ملابس رجالي بمقاس كبير" onClose={onClose}><div className="form-grid"><FormField label="كود الموديل"><input value={form.code} onChange={e=>setForm({...form,code:e.target.value})} placeholder="BG-0142"/></FormField><FormField label="اسم الموديل"><input value={form.name} maxLength={160} onChange={e=>setForm({...form,name:e.target.value})} placeholder="اسم المنتج"/></FormField><FormField label="سعر البيع بالجنيه"><input type="number" min="0" value={form.price} onChange={e=>setForm({...form,price:e.target.value})}/></FormField><FormField label="تصنيف الملابس الرجالي"><select value={form.category} onChange={e=>setForm({...form,category:e.target.value})}><option value="">بدون تصنيف</option>{categories.map(category=><option key={category.id} value={category.id}>{category.name}</option>)}</select></FormField><FormField label="المقاسات مفصولة بفاصلة"><input value={form.sizes} onChange={e=>setForm({...form,sizes:e.target.value})}/></FormField><FormField label="الألوان مفصولة بفاصلة"><input value={form.colors} onChange={e=>setForm({...form,colors:e.target.value})}/></FormField><FormField label="وصف المنتج"><textarea value={form.description} onChange={e=>setForm({...form,description:e.target.value})}/></FormField></div><p className="form-hint">هذا الموديل يُنشأ كملابس رجالي Big & Tall. سيبقى مسودة حتى ترفع الصور وتراجع تفاصيل المنتج وتنشره من شاشة التعديل.</p><button className="primary-action" disabled={busy} onClick={onSave}>إنشاء الموديل والمتغيرات <ArrowLeft size={16}/></button></Modal>}
    {editing&&<Modal title="تعديل المنتج ومعلومات محركات البحث" onClose={()=>setEditing(null)}>{(editIssue||requestFailed)&&<div className="notice error" role="alert">{editIssue || actionIssue || 'لم يتم الحفظ. تعديلاتك ما زالت موجودة؛ أعد المحاولة بعد قليل.'}</div>}<div className="model-variants-read">{(()=>{const vs=(editing.variants||[]).filter((v:any)=>v.active!==false);const bySize=new Map<string,string[]>();for(const v of vs){const k=String(v.size);bySize.set(k,[...(bySize.get(k)||[]),String(v.color_name||'')]);}const sizes=[...bySize.keys()].sort();return <><div className="model-variants-head"><b>مقاسات هذا المنتج</b><small>{sizes.length} مقاس · {vs.length} SKU · سعر المقاس اختياري، وفاضي معناه سعر المنتج</small></div>{sizes.length?<div className="model-variants-list" key={`variants-${priceEpoch}`}>{sizes.map(size=>{const vs2=(editing.variants||[]).filter((v:any)=>v.active!==false&&String(v.size)===size);const own=vs2.map((v:any)=>v.price_minor).find((x:any)=>x!=null);return <span key={size} className="variant-chip"><b>{size}</b><small>{(bySize.get(size)||[]).join(' · ')}</small><label className="variant-price"><span>سعره</span><input type="number" min="0" step="1" dir="ltr" defaultValue={own==null?'':String(Number(own)/100)} placeholder={String(Number(editForm.base_price_minor||0))} disabled={!canEdit} onBlur={async e=>{const raw=e.currentTarget.value.trim();const next=raw===''?null:Math.round(Number(raw)*100);const cur=own==null?null:Number(own);if(next!==cur&&(next===null||(Number.isFinite(next)&&next>=0))){const ok=await onSetSizePrice(editing.id,size,next);if(ok)void refreshPrices();}}} /></label>{vs2.length>1&&<span className="variant-sku-list">{vs2.map((v:any)=><label key={v.id} className="variant-sku-price"><span>{v.color_name||'—'}</span><input type="number" min="0" step="1" dir="ltr" defaultValue={v.price_minor==null?'':String(Number(v.price_minor)/100)} placeholder={own==null?String(Number(editForm.base_price_minor||0)):String(Number(own)/100)} disabled={!canEdit} onBlur={async e=>{const raw=e.currentTarget.value.trim();const next=raw===''?null:Math.round(Number(raw)*100);const cur=v.price_minor==null?null:Number(v.price_minor);if(next!==cur&&(next===null||(Number.isFinite(next)&&next>=0))){const ok=await onSetVariantPrice(v.id,next);if(ok)void refreshPrices();}}} /></label>)}</span>}</span>;})}</div>:<p className="muted">لا توجد مقاسات لهذا المنتج بعد.</p>}{sizes.length>1&&canEdit&&<div className="size-range-row"><span>سعر نطاق مقاسات</span><select id={`from-${editing.id}`} defaultValue={sizes[0]}>{sizes.map(sz=><option key={sz} value={sz}>{sz}</option>)}</select><span>إلى</span><select id={`to-${editing.id}`} defaultValue={sizes[sizes.length-1]}>{sizes.map(sz=><option key={sz} value={sz}>{sz}</option>)}</select><input id={`price-${editing.id}`} type="number" min="0" step="1" dir="ltr" placeholder={String(Number(editForm.base_price_minor||0))} /><button type="button" className="secondary-action" onClick={async()=>{const box=document.getElementById(`range-${editing.id}`);const from=(document.getElementById(`from-${editing.id}`) as HTMLSelectElement)?.value;const to=(document.getElementById(`to-${editing.id}`) as HTMLSelectElement)?.value;const priceEl=document.getElementById(`price-${editing.id}`) as HTMLInputElement;const a=sizes.indexOf(from),b=sizes.indexOf(to);const span=a<=b?sizes.slice(a,b+1):sizes.slice(b,a+1);const raw=(priceEl?.value||'').trim();const next=raw===''?null:Math.round(Number(raw)*100);if(!span.length)return;if(next!==null&&(!Number.isFinite(next)||next<0))return;const done=await onSetSizePrices(editing.id,span,next);if(done!==false){await refreshPrices();if(box)box.textContent=`تم تحديث ${span.join(' · ')}`;}}}>تطبيق</button><small className="muted">اترك السعر فاضي عشان ترجّع المقاسات دي لسعر المنتج.</small><em className="range-note" id={`range-${editing.id}`}></em></div>}</>;})()}</div><div className="form-grid">
      <FormField label="اسم المنتج"><input value={editForm.name} onChange={e=>setEditForm({...editForm,name:e.target.value})}/></FormField>
      <FormField label="الرابط المختصر (Slug)"><input dir="ltr" value={editForm.slug} onChange={e=>setEditForm({...editForm,slug:e.target.value})}/></FormField>
      <FormField label="السعر الحالي بالجنيه"><input type="number" min="0" value={editForm.base_price_minor} onChange={e=>setEditForm({...editForm,base_price_minor:e.target.value})}/></FormField>
      <FormField label="السعر قبل الخصم بالجنيه"><input type="number" min="0" value={editForm.compare_at_minor} onChange={e=>setEditForm({...editForm,compare_at_minor:e.target.value})}/></FormField>
      <div style={{gridColumn:'1/-1',border:'1px solid #e6e1d6',background:'#faf7f0',padding:'10px 12px',display:'flex',flexDirection:'column',gap:'6px'}}>
        <b style={{fontSize:'13px'}}>خصم على المنتج بالنسبة المئوية</b>
        <small style={{color:'#6b6e66'}}>بيتطبق على المنتج المحفوظ: بينزّل سعر البيع وكل مقاساته بنفس النسبة، ويسجّل السعر القديم كسعر قبل الخصم. لو عدّلت السعر فوق، احفظ الأول.</small>
        <div style={{display:'flex',alignItems:'center',gap:'8px',flexWrap:'wrap'}}>
          <input type="number" min="0.01" max="99.99" step="0.01" dir="ltr" style={{width:'84px'}} value={discountPct} onChange={e=>setDiscountPct(e.target.value)} placeholder="15" disabled={!canEdit}/>
          <span>%</span>
          <button type="button" className="secondary-action" onClick={()=>void applyDiscount(Number(discountPct))} disabled={!canEdit||discountBusy}>{discountBusy?'جارٍ التطبيق…':'تطبيق الخصم'}</button>
          {savedCompare!==null&&<button type="button" className="secondary-action" onClick={()=>void applyDiscount(0)} disabled={!canEdit||discountBusy}>شيل الخصم</button>}
        </div>
        <small style={{color:'#6b6e66'}}>{savedCompare!==null?`السعر قبل الخصم المسجّل ${fmtMoney(savedCompare)} — النسبة بتتحسب عليه وهو مش بيتغيّر.`:`مفيش سعر قبل خصم مسجّل؛ تطبيق النسبة بيسجّل سعر النهارده ${fmtMoney(savedPrice)} كسعر قبل الخصم.`}</small>
        {discountPreview&&<small style={{color:'#8c3b31'}}>{discountPreview}</small>}
        {discountNote&&<small style={{color:'#a33'}} role="alert">{discountNote}</small>}
      </div>
      <FormField label="صور المنتج">
        <div className="model-detail-images edit-product-images">
          <div className="model-images">{(() => {
            // The pictures come from the row, not from the snapshot the dialog opened on: an upload lands on the
            // saved product, and the dialog has to show it without being reopened.
            const live = rows.find((row: any) => row.id === editing.id) || editing;
            const images = [...(live.model_images || [])].sort((a: any, b: any) => Number(a.sort_order) - Number(b.sort_order));
            return <>{images.map((image: any, i: number) => <div className="model-image-thumb" key={image.id}>
              {mediaBase ? <img src={`${mediaBase}/${String(image.storage_key || '').replace(/^\/+/, '')}`} alt={image.alt || live.name} loading="lazy" /> : <span>صورة</span>}
              {i === 0 && <i className="cover-tag">الغلاف</i>}
              {canEdit && <span className="image-tools">
                <button type="button" title={i === 0 ? 'دي الغلاف بالفعل' : 'اجعلها صورة الغلاف'} aria-label="اجعلها صورة الغلاف" disabled={i === 0} onClick={() => onReorderImage(live.id, [image.id, ...images.filter((x: any) => x.id !== image.id).map((x: any) => x.id)])}><Star size={10} /></button>
                <button type="button" title="حذف الصورة" aria-label="حذف الصورة" onClick={() => { if (window.confirm('حذف صورة المنتج نهائيًا؟')) onDeleteImage(live.id, image.id); }}><Trash2 size={11} /></button>
              </span>}
            </div>)}{!images.length && <span className="muted">لا توجد صور بعد.</span>}</>;
          })()}</div>
          <label className="upload-control">رفع صور من الجهاز<input type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={!canEdit} onChange={event => { const files = Array.from(event.currentTarget.files || []); if (files.length) onUploadImage(editing.id, files); event.currentTarget.value = ''; }} /></label>
          <small className="muted">الصورة الأولى هي غلاف المنتج في المتجر. JPG أو PNG أو WebP.</small>
        </div>
      </FormField>
      <FormField label="التصنيف"><select value={editForm.category_id} onChange={e=>setEditForm({...editForm,category_id:e.target.value})}><option value="">بدون تصنيف</option>{categories.map(category=><option key={category.id} value={category.id}>{category.name}</option>)}</select></FormField>
      <FormField label="عنوان SEO"><input maxLength={70} value={editForm.seo_title} onChange={e=>setEditForm({...editForm,seo_title:e.target.value})}/></FormField>
      <FormField label="وصف SEO"><textarea maxLength={170} value={editForm.seo_description} onChange={e=>setEditForm({...editForm,seo_description:e.target.value})}/></FormField>
      <FormField label="وصف المنتج"><textarea value={editForm.description} onChange={e=>setEditForm({...editForm,description:e.target.value})}/></FormField>
    </div><div className="form-grid"><label className="template-check"><input type="checkbox" checked={editForm.published} onChange={e=>setEditForm({...editForm,published:e.target.checked})}/> نشر المنتج على المتجر</label><label className="template-check"><input type="checkbox" checked={editForm.featured} onChange={e=>setEditForm({...editForm,featured:e.target.checked})}/> منتج مميز في الرئيسية</label><label className="template-check"><input type="checkbox" checked={editForm.is_new_arrival} onChange={e=>setEditForm({...editForm,is_new_arrival:e.target.checked})}/> وصل حديثًا</label><label className="template-check"><input type="checkbox" checked={editForm.active} onChange={e=>setEditForm({...editForm,active:e.target.checked})}/> المنتج نشط</label></div><p className="form-hint">تأكد أن الصور حقيقية وواضحة، والوصف يصف المنتج فعلًا، وأن السعر والخصم والمقاسات مطابقة للمخزون. لا تضف مراجعات أو تقييمات غير حقيقية.</p><button className="primary-action" disabled={busy} onClick={submitEdit}>حفظ بيانات المنتج <ArrowLeft size={16}/></button></Modal>}
    {deleteTarget && <Modal title="حذف المنتج" onClose={()=>setDeleteTarget(null)}>
      <div className="delete-product">
        <div className="delete-product-head">
          {(()=>{const first=[...(deleteTarget.model_images||[])].sort((a:any,b:any)=>Number(a.sort_order||0)-Number(b.sort_order||0))[0]; const url=first?`${mediaBase}/${String(first.storage_key||'').replace(/^\//,'')}`:''; return url?<img src={url} alt={deleteTarget.name} className="delete-product-image"/>:<div className="delete-product-image empty">مفيش صورة</div>;})()}
          <div><b>{deleteTarget.name}</b><small className="code-text" dir="ltr">{deleteTarget.code}</small>
            <small>{Array.isArray(deleteTarget.variants) ? deleteTarget.variants.length : '—'} مقاس/لون · {(deleteTarget.model_images||[]).length} صورة</small></div>
        </div>
        <p className="form-hint">هيتشال المنتج نفسه، وكل مقاساته وألوانه، وكل صوره من المتجر. مفيش رجوع ومفيش أرشيف — لو محتاج تحتفظ بيه، استخدم «إخفاء من المتجر» بدل الحذف.</p>
        <label className="form-field"><span>اكتب كود المنتج للتأكيد ({deleteTarget.code})</span>
          <input dir="ltr" value={deleteCode} onChange={(e)=>setDeleteCode(e.target.value)} placeholder={deleteTarget.code} autoFocus/>
        </label>
        <div className="model-row-actions" style={{marginTop:12}}>
          <button type="button" className="danger-action" disabled={busy || deleteCode.trim().toUpperCase()!==String(deleteTarget.code||'').trim().toUpperCase()} onClick={()=>{onDelete(deleteTarget);setDeleteTarget(null);}}>حذف المنتج نهائيًا</button>
          <button type="button" className="secondary-action" onClick={()=>setDeleteTarget(null)}>إلغاء</button>
        </div>
      </div>
    </Modal>}
  </>;
}
function SettingsPanel({table,rows,template,aliases,form,setForm,showCreate,onSave,onClose}:{table?:ReactNode;rows:any[];template:any;aliases:any[];form:any;setForm:any;showCreate:boolean;onSave:()=>void;onClose:()=>void}){return <><Panel title="إدارة بيانات البراند والمتجر الإلكتروني" sub="تحرير محتوى الموقع والفروع ووسائل التواصل والسياسات وSEO والصلاحيات حسب مجموعة البيانات."><div className="settings-action-card"><span><b>إعدادات المتجر والبراند</b><small>صفحة مستقلة لإدارة الاسم والشعار والصفحة الرئيسية والفروع وروابط التواصل والمحتوى.</small></span><a className="primary-action" href="/storefront">فتح إدارة المتجر <ArrowLeft size={15}/></a></div></Panel><Panel title="إعدادات الشركة وإصداراتها" sub="سجل الإعدادات الحساسة وإصدارات قوالب تكوين أكواد الموديلات والـ SKU"><div className="template-summary"><div><span className="eyebrow">ACTIVE SKU TEMPLATE</span><h3>{template?`الإصدار ${template.version}`:'لا يوجد قالب نشط'}</h3><p>{template?`الفاصل: ${template.separator===' '? 'مسافة':template.separator} · ${template.parts?.map((p:any)=>`${p.label} (${p.length})`).join(' / ')}`:'أنشئي قالبًا قبل إضافة موديلات جديدة.'}</p></div><span className="state green">{template?'نشط':'غير مهيأ'}</span></div><Table headers={['نوع القيمة','الكود','الاسم','الحالة','استُخدم']} rows={aliases.map(a=>[a.value_key==='color'?'لون':a.value_key==='size'?'مقاس':a.value_key,a.value_code,a.label,<span className={`state ${a.active?'green':'grey'}`}>{a.active?'نشط':'موقوف'}</span>,a.used?'نعم':'لا'])}/></Panel><Panel title="سجل إعدادات النظام" sub="كل إصدار محفوظ لتسهيل المراجعة">{table??<Table headers={['المفتاح','القيمة','الإصدار','مستوى الحماية','أنشأه','التاريخ']} rows={rows.map(r=>[r.key,JSON.stringify(r.value),r.version,r.change_level,r.profiles?.full_name,date(r.created_at)])}/>}</Panel>{showCreate&&<Modal title="إنشاء إصدار قالب أكواد" onClose={onClose}><div className="form-stack"><FormField label="الفاصل بين الأجزاء"><input maxLength={3} value={form.separator} onChange={e=>setForm({...form,separator:e.target.value})}/></FormField>{(['model','color','size'] as const).map((key)=>{const labels:any={model:'الموديل',color:'اللون',size:'المقاس'};const lengthKey=key+'Length' as keyof typeof form;const kindKey=key+'Kind' as keyof typeof form;return <div className="template-part" key={key}><b>{labels[key]}</b><FormField label="نوع القيمة"><select value={String(form[kindKey])} onChange={e=>setForm({...form,[kindKey]:e.target.value})}>{(key==='model'?[{value:'numeric',label:'أرقام'},{value:'alphanumeric',label:'حروف وأرقام'}]:[{value:'numeric',label:'أرقام'},{value:'alpha',label:'حروف'},{value:'alphanumeric',label:'حروف وأرقام'}]).map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</select></FormField><FormField label="أقصى طول"><input type="number" min="1" max="12" value={String(form[lengthKey])} onChange={e=>setForm({...form,[lengthKey]:e.target.value})}/></FormField></div>})}<FormField label="معرف تصريح السوبر أدمن (عند تغيير بنية مستخدمة)"><input value={form.grant} onChange={e=>setForm({...form,grant:e.target.value})} placeholder="اتركيه فارغًا ما لم يطلب النظام تصريحًا"/></FormField><label className="template-check"><input type="checkbox" checked={!!form.checkDigit} onChange={e=>setForm({...form,checkDigit:e.target.checked})}/> إضافة رقم تحقق في نهاية كود SKU</label></div><p className="form-hint">القوالب إصدارية ولا يتم تعديل إصدار سابق. قالب توليد المنتجات الحالي يدعم أجزاء الموديل واللون والمقاس. إذا كان هناك متغيرات قائمة، فإن تغيير بنية القالب يتطلب تصريحًا حساسًا لمرة واحدة.</p><button className="primary-action" onClick={onSave}>حفظ إصدار جديد <ArrowLeft size={16}/></button></Modal>}</>}
