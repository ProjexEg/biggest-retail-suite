'use client';

import { CatalogActionMessage, catalogFailure, catalogRequest, validateCatalogImage } from '@/lib/catalog-requests';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, Clock3, Eye, RefreshCw, Save, ShieldCheck, Store, UserPlus, X } from 'lucide-react';
import { getSupabase } from '@/lib/supabase';
import { changedFields, fieldList, sameText } from '@/lib/row-verify';
import { readBack, UNCONFIRMED } from '@/lib/read-back';
import { fmtDateTime } from '@/lib/format';
import { ProductImportPanel } from '@/components/product-import-panel';
import { MarketingEditor, NavigationEditor, SeoEditor, SizeGuideEditor, ThemeEditor } from '@/components/storefront-editors';
import { OnlinePaymentsPanel } from '@/components/online-payments-panel';
import { INVENTORY_MODES } from '@/lib/inventory-modes';
import { friendlyDbError } from '@/lib/errors';

type SettingKey = 'brand'|'homepage'|'contact'|'policies'|'seo'|'size_guide'|'navigation'|'branches'|'catalog'|'theme'|'marketing';
type Profile = { id: string; company_id: string; full_name: string; role: string };
type SettingRow = { id: string; setting_key: SettingKey; value: any; version: number; published: boolean; updated_at: string };
type GrantRow = { id: string; profile_id: string; setting_key: SettingKey; expires_at: string; revoked_at: string | null; profiles?: { full_name: string; role: string } };
type BranchRow = { id: string; code: string; name: string; active: boolean; address: string | null; phone: string | null };
/** The names a person sees when a save comes back holding something else. */
const CATEGORY_FIELD_LABELS: Record<string, string> = { name: 'الاسم', slug: 'الرابط', description: 'الوصف', cover_image_url: 'صورة التصنيف', storefront_visible: 'الظهور في المتجر', sort_order: 'الترتيب', active: 'الحالة' };
const BRANCH_FIELD_LABELS: Record<string, string> = { name: 'اسم الفرع', active: 'حالة الفرع', address: 'عنوان الفرع', phone: 'تليفون الفرع' };
const groups: Array<{ key: SettingKey; title: string; description: string; example: any }> = [
  { key: 'catalog', title: 'كتالوج وتصنيفات الملابس', description: 'إدارة تصنيفات المتجر وروابطها وصورها وترتيبها وظهورها العام. تحرير تفاصيل كل موديل يتم من وحدة المنتجات.', example: {} },
  { key: 'brand', title: 'هوية البراند', description: 'الاسم التجاري، الشعار، الوصف، العبارة التعريفية وبيانات البلد والعملة.', example: { name: 'BIGGEST', tagline: 'ملابس رجالي بمقاسات كبيرة', description: 'الوصف الرسمي للعلامة التجارية.', aboutTitle: 'BIGGEST — ملابس رجالي بمقاسات كبيرة', aboutIntro: 'نبذة مختصرة عن البراند.', brandStory: 'قصة BIGGEST وتخصصها في الملابس الرجالي الكبيرة.', mission: 'رسالة البراند وما يقدمه للعملاء.', logoUrl: '/brand/logo-black.png', country: 'مصر', currency: 'EGP' } },
  { key: 'homepage', title: 'الصفحة الرئيسية', description: 'الشريط الإعلاني، عنوان وصورة الواجهة، عناوين الأقسام ورسائل الثقة.', example: { announcement: 'رسالة الشريط العلوي', heroEyebrow: 'BIG & TALL MENSWEAR', heroTitle: 'العنوان الرئيسي', heroDescription: 'وصف الواجهة', heroImageUrl: 'https://your-image-domain/hero.webp', featuredTitle: 'اختيارات BIGGEST', newArrivalsTitle: 'أحدث الموديلات', trustLine: 'رسالة موجزة عن المتجر', promiseOneTitle: 'تفاصيل التوصيل', promiseOneText: 'راجع سياسة الشحن المعتمدة قبل الطلب', promiseTwoTitle: 'دليل المقاسات', promiseTwoText: 'قارن قياسات القطعة قبل الاختيار', promiseThreeTitle: 'توفر واضح', promiseThreeText: 'تحقق من المقاس واللون قبل الطلب', featureTitle: 'المقاس المناسب جزء من الأناقة', featureDescription: 'اكتب وصفًا حقيقيًا لفلسفة البراند', newsletterTitle: 'ملابس رجالي بمقاسات كبيرة', newsletterDescription: 'تواصل مع فريق خدمة العملاء للاستفسار عن المقاس أو التوفر', announcementSecondary: 'رسالة ثانية في الشريط العلوي (اتركها فارغة لإخفائها)', collectionsTitle: 'عنوان قسم التصفح حسب النوع', collectionsDescription: 'وصف قسم التصفح حسب النوع.', collectionsPageTitle: 'عنوان صفحة المجموعات', collectionsPageIntro: 'مقدمة صفحة المجموعات.', featuredDescription: 'وصف قسم المنتجات المميزة.', newArrivalsDescription: 'وصف قسم الجديد.', heroFootPrimary: 'السطر الأول أسفل الواجهة', heroFootSecondary: 'السطر الثاني أسفل الواجهة', featureMarkPrimary: 'السطر الأول على صورة القسم التعريفي', featureMarkSecondary: 'السطر الثاني على صورة القسم التعريفي', footerTrustLine: 'سطر الثقة في التذييل (الدفع والشحن والاسترجاع)' } },
  { key: 'contact', title: 'التواصل والحسابات الرسمية', description: 'الهاتف، واتساب، البريد، فيسبوك، إنستجرام، تيك توك، يوتيوب والخرائط.', example: { phone: '+20...', whatsapp: '+20...', email: 'support@your-domain.com', facebookUrl: 'https://facebook.com/your-page', instagramUrl: 'https://instagram.com/your-page', tiktokUrl: '', youtubeUrl: '', mapsUrl: '' } },
  { key: 'policies', title: 'الشحن والاستبدال والاسترجاع', description: 'نصوص السياسات الفعلية التي تظهر للعملاء. لا تُنشر شروط غير معتمدة.', example: { shipping: 'سياسة الشحن المعتمدة', exchange: 'سياسة الاستبدال المعتمدة', returns: 'سياسة الاسترجاع المعتمدة', payment: 'طرق الدفع المعتمدة', lastUpdated: '2026-11-28', pageTitle: 'الشحن والاستبدال والاسترجاع', pageIntro: 'مقدمة صفحة السياسات كما تُكتب للعميل.', trackingTitle: 'كيف أتابع طلبي؟', trackingBody: 'نص متابعة الطلب كما يُكتب للعميل.', checkoutNote: 'ملاحظة تظهر أسفل بيانات التوصيل في صفحة إتمام الطلب.', shippingLine: 'سطر الشحن في ملخص الطلب (الشحن يُحدد ويُبلغ به قبل الإرسال)' } },
  { key: 'seo', title: 'SEO وبيانات البحث', description: 'عنوان الموقع والوصف وصورة Open Graph وحساب X. تُستخدم أيضًا في خرائط الموقع وبيانات المشاركة.', example: { siteTitle: 'BIGGEST | ملابس رجالي مقاسات كبيرة', description: 'وصف حقيقي للمنتجات والخدمات التي يقدمها المتجر.', ogImageUrl: 'https://your-image-domain/og.webp', twitterHandle: '@biggest' } },
  { key: 'size_guide', title: 'دليل المقاسات الرجالي الكبيرة', description: 'المقاسات والقياسات بالسنتيمتر. أدخل القياسات التي تم أخذها من عينات الملابس الفعلية فقط.', example: { unit: 'cm', note: 'طريقة قياس القطعة', guideIntro: 'مقدمة دليل المقاسات.', helpNote: 'سطر المساعدة أسفل خطوات القياس.', tips: [{ title: 'الصدر', text: 'قِس حول أعرض جزء من الصدر.' }], sizes: ['2XL','3XL','4XL','5XL','6XL','7XL','8XL'], rows: [{ size: '2XL', chest: '', waist: '', length: '', shoulder: '' }] } },
  { key: 'theme', title: 'ألوان المتجر', description: 'ألوان بصيغة HEX مكونة من 6 خانات (مثل #b58a63). القيم غير الصحيحة تُتجاهل ويُستخدم اللون الافتراضي.', example: { accent: '#b58a63', ink: '#171916', paper: '#fbfaf7', dark: '#191c18', themeColor: '#191c18' } },
  { key: 'marketing', title: 'التسويق والتتبع', description: 'معرّف Meta Pixel (أرقام فقط) وكود التحقق من Google Search Console. اتركهما فارغين لإيقاف التتبع.', example: { metaPixelId: '', googleSiteVerification: '' } },
  { key: 'navigation', title: 'قائمة التنقل', description: 'الروابط الظاهرة في رأس المتجر. يجب أن يبدأ الرابط الداخلي بعلامة /.', example: { links: [{ label: 'الرئيسية', href: '/' }, { label: 'كل المنتجات', href: '/shop' }, { label: 'المجموعات', href: '/collections' }, { label: 'دليل المقاسات', href: '/size-guide' }, { label: 'من نحن', href: '/about' }], footerLinks: [{ label: 'كل المنتجات', href: '/shop', group: 'shop' }, { label: 'تواصل معنا', href: '/contact', group: 'service' }, { label: 'من نحن', href: '/about', group: 'brand' }] } },
  { key: 'branches', title: 'الفروع وعناوينها', description: 'أضف تفاصيل الفروع باستخدام كود الفرع الموجود في إدارة الفروع؛ لا تُعرض الفروع غير المفعّلة أو التي لم تضف تفاصيلها.', example: { showBranches: true, intro: 'زوروا أقرب فرع BIGGEST.', items: [{ code: 'CAI-01', visible: true, address: 'العنوان الفعلي للفرع', phone: '+20...', whatsappNumber: '+20...', mapsUrl: 'https://maps.google.com/...', openingHours: { saturday: '10:00-22:00' } }] } },
];
const defaultValue = (key: SettingKey) => groups.find(group => group.key === key)?.example ?? {};

type ConsoleProfile = { id: string; company_id: string; full_name: string; role: string };

/** The console mounts this with the profile it already holds; the route below mounts it with nothing and the page reads
 *  the session itself. A Next page takes no props of its own, which is why the two are separate. */
export function StorefrontSettingsPanel({ initialProfile }: { initialProfile?: ConsoleProfile }) {
  const [db] = useState(() => getSupabase());
  const [profile, setProfile] = useState<Profile | null>(null);
  const [settings, setSettings] = useState<SettingRow[]>([]);
  const [employees, setEmployees] = useState<Array<{ id: string; full_name: string; role: string }>>([]);
  const [grants, setGrants] = useState<GrantRow[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [branchRecords, setBranchRecords] = useState<BranchRow[]>([]);
  const [branchEdits, setBranchEdits] = useState<Record<string, { address: string; phone: string }>>({});
  const [categoryForm, setCategoryForm] = useState<any>({ id: '', name: '', slug: '', description: '', cover_image_url: '', storefront_visible: true, sort_order: '100', active: true });
  const [selected, setSelected] = useState<SettingKey>('brand');
  const [jsonText, setJsonText] = useState('');
  const [baseline, setBaseline] = useState('');
  const [targetProfile, setTargetProfile] = useState('');
  const [grantKey, setGrantKey] = useState<SettingKey>('brand');
  const [grantHours, setGrantHours] = useState('2');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(true);
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = window.setTimeout(() => setSlow(true), 12000); return () => window.clearTimeout(t); }, []);
  const [canEdit, setCanEdit] = useState<Record<string, boolean>>({});

  const selectedGroup = useMemo(() => groups.find(group => group.key === selected)!, [selected]);
  const activeGrants = useMemo(() => grants.filter(grant => !grant.revoked_at && new Date(grant.expires_at).getTime() > Date.now()), [grants]);

  const load = useCallback(async () => {
    if (!db) { setError('إعداد Supabase غير مكتمل. راجع apps/admin/.env.local.'); setLoading(false); return; }
    setLoading(true); setError('');
    try {
      // The console already holds this person: the session and the profile row were read before the screen was drawn,
      // and asking for them again cost two round trips before anything could be fetched. The page still reads them
      // itself when it is opened on its own, with no console around it.
      let me = initialProfile ?? null;
      if (!me) {
        const { data: sessionData, error: sessionError } = await db.auth.getSession();
        if (sessionError) throw sessionError;
        if (!sessionData.session?.user) { setError('سجّل الدخول من لوحة الإدارة أولًا.'); setLoading(false); return; }
        const userId = sessionData.session.user.id;
        const { data: row, error: meError } = await db.from('profiles').select('id,company_id,full_name,role').eq('id', userId).eq('active', true).maybeSingle();
        if (meError) throw meError;
        if (!row) throw new Error('لا يوجد ملف موظف نشط لهذا الحساب.');
        me = row;
      }
      setProfile(me as any);
      // One batch, not two: the edit map is asked alongside the five reads it belongs with. It used to run after them,
      // and at roughly a second a round trip that was a whole extra second before the screen could say what may be
      // edited.
      const [{ data: settingRows, error: settingsError }, { data: grantRows, error: grantsError }, { data: employeeRows, error: employeesError }, { data: categoryRows, error: categoriesError }, { data: branchRows, error: branchesError }, editMapResult] = await Promise.all([
        db.from('storefront_settings').select('id,setting_key,value,version,published,updated_at').eq('company_id', me.company_id).order('setting_key'),
        db.from('storefront_edit_grants').select('id,profile_id,setting_key,expires_at,revoked_at,profiles:profiles!storefront_edit_grants_profile_id_fkey(full_name,role)').eq('company_id', me.company_id).order('created_at', { ascending: false }),
        db.from('profiles_directory').select('id,full_name,role').eq('company_id', me.company_id).eq('active', true).order('full_name'),
        db.from('categories').select('id,name,slug,description,cover_image_url,storefront_visible,sort_order,active').eq('company_id', me.company_id).order('sort_order').order('name'),
        db.from('branches').select('id,code,name,active,address,phone').eq('company_id', me.company_id).order('name'),
        db.rpc('storefront_edit_map', { p_company: me.company_id }),
      ]);
      if (settingsError) throw settingsError;
      if (grantsError) throw grantsError;
      if (employeesError) throw employeesError;
      if (categoriesError) throw categoriesError;
      if (branchesError) throw branchesError;
      setSettings(settingRows || []); setGrants((grantRows || []) as unknown as GrantRow[]); setEmployees(employeeRows || []); setCategories(categoryRows || []);
      setBranchRecords(branchRows || []);
      setBranchEdits(Object.fromEntries((branchRows || []).map((branch: BranchRow) => [branch.id, { address: branch.address || '', phone: branch.phone || '' }])));
      const activeGrantRows = (grantRows || []).filter((grant: any) => grant.profile_id === me!.id && !grant.revoked_at && new Date(grant.expires_at).getTime() > Date.now());
      const permissions: Record<string, boolean> = {};
      // The per-group answer comes from the database's own rule, not from the permission list. `storefront.<group>`
      // is a sensitive-action key that no role holds as a permission, so asking the permission list answered "no"
      // for every group and every account, the super admin included — the editor was read-only on every screen.
      // One call answers the whole matrix (0283). The per-group question stays as the fallback: the console can reach
      // production before the migration does, and eleven round trips are what made this page take nine seconds to open.
      const { data: editMap, error: editMapError } = editMapResult as { data: any; error: any };
      if (!editMapError && Array.isArray(editMap)) {
        for (const row of editMap as Array<{ setting_key: string; allowed: boolean }>) permissions[row.setting_key] = row.allowed === true;
      } else {
        const rpcResults = await Promise.all(groups.map(async group => {
          const { data: allowed } = await db.rpc('can_edit_storefront_setting', { p_company: me.company_id, p_key: group.key });
          return [group.key, allowed === true] as const;
        }));
        for (const [key, allowed] of rpcResults) permissions[key] = allowed;
      }
      for (const group of groups) if (activeGrantRows.some((grant: any) => grant.setting_key === group.key)) permissions[group.key] = true;
      setCanEdit(permissions);
    } catch (reason) {
      console.error('[storefront] settings read failed',reason);
      setError('تعذر تحميل إعدادات المتجر. اضغط تحديث البيانات للمحاولة مرة أخرى.');
    } finally { setLoading(false); }
  }, [db, initialProfile?.id]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const row = settings.find(item => item.setting_key === selected);
    const baseValue = defaultValue(selected);
    const value = row?.value && typeof row.value === 'object' && !Array.isArray(row.value) ? { ...baseValue, ...row.value } : baseValue;
    const text = JSON.stringify(value, null, 2);
    setJsonText(text); setBaseline(text);
  }, [settings, selected]);
  const dirty = jsonText !== baseline;
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  function selectGroup(key: SettingKey) { if (dirty && !window.confirm('لديك تعديلات غير محفوظة في هذه المجموعة. هل تريد تجاهلها؟')) return; setSelected(key); }

  async function saveSetting() {
    if (!db || !profile) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const value = JSON.parse(jsonText);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CatalogActionMessage('يجب أن تكون البيانات كائن JSON وليس نصًا أو قائمة.');
      const allowedImage = (url: unknown) => url == null || url === '' || (typeof url === 'string' && (url.startsWith('https://') || (url.startsWith('/') && !url.startsWith('//'))));
      for (const key of ['logoUrl', 'heroImageUrl', 'ogImageUrl']) if (key in value && !allowedImage(value[key])) throw new CatalogActionMessage(`رابط الصورة ${key} يجب أن يكون HTTPS أو مسارًا داخليًا آمنًا.`);
      for (const key of ['facebookUrl', 'instagramUrl', 'tiktokUrl', 'youtubeUrl', 'mapsUrl']) if (key in value && value[key] && (typeof value[key] !== 'string' || !/^https:\/\//i.test(value[key]))) throw new CatalogActionMessage(`الرابط ${key} يجب أن يبدأ بـ HTTPS.`);
      if (selected === 'branches' && Array.isArray(value.items)) {
        const codes = value.items.map((item: any) => item?.code).filter(Boolean);
        if (new Set(codes).size !== codes.length) throw new CatalogActionMessage('يوجد كود فرع مكرر في بيانات المتجر.');
        const known = new Set(branchRecords.map(branch => branch.code));
        if (codes.some((code: string) => !known.has(code))) throw new CatalogActionMessage('بيانات الفروع تحتوي على كود غير موجود في إدارة الفروع. أنشئ الفرع أولًا.');
        for (const item of value.items) {
          if (item?.mapsUrl && (typeof item.mapsUrl !== 'string' || !/^https:\/\//i.test(item.mapsUrl))) throw new CatalogActionMessage(`رابط خرائط الفرع ${item?.code || ''} يجب أن يبدأ بـ HTTPS.`);
          if (item?.openingHours && typeof item.openingHours === 'object') {
            for (const [day, hours] of Object.entries(item.openingHours)) {
              if (hours && (typeof hours !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d-(?:[01]\d|2[0-3]):[0-5]\d$/.test(hours))) throw new CatalogActionMessage(`ساعات عمل ${day} يجب أن تكون بالشكل 10:00-22:00 أو فارغة.`);
            }
          }
        }
      }
      if (selected === 'contact') {
        for (const key of ['phone', 'whatsapp']) {
          const raw = String(value[key] || '').trim();
          if (raw && !/^\+?[0-9][0-9\s-]{7,19}$/.test(raw)) throw new CatalogActionMessage(`${fieldLabels[key] || key}: اكتب الرقم بأرقام إنجليزية مع كود الدولة، مثال +201000000000.`);
        }
        for (const key of ['facebookUrl', 'instagramUrl', 'tiktokUrl', 'youtubeUrl', 'mapsUrl']) {
          const raw = String(value[key] || '').trim();
          if (raw && !/^https:\/\/[^\s]+$/i.test(raw)) throw new CatalogActionMessage(`${fieldLabels[key] || key}: الرابط يجب أن يبدأ بـ https://`);
        }
        if (value.email && !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(String(value.email))) throw new CatalogActionMessage('البريد الإلكتروني غير صحيح.');
      }
      if (selected === 'theme') for (const key of ['accent', 'ink', 'paper', 'dark', 'themeColor']) if (value[key] && !/^#[0-9a-fA-F]{6}$/.test(String(value[key]))) throw new CatalogActionMessage(`اللون ${key} يجب أن يكون بصيغة #RRGGBB.`);
      if (selected === 'marketing') {
        if (value.metaPixelId && !/^\d{8,20}$/.test(String(value.metaPixelId))) throw new CatalogActionMessage('معرّف Meta Pixel يجب أن يكون من 8 إلى 20 رقمًا.');
        if (value.googleSiteVerification && !/^[A-Za-z0-9_-]{10,100}$/.test(String(value.googleSiteVerification))) throw new CatalogActionMessage('كود التحقق من Google غير صحيح؛ الصق قيمة content فقط.');
      }
      if (selected === 'seo' && typeof value.siteTitle === 'string' && value.siteTitle.length > 70) throw new CatalogActionMessage('عنوان SEO طويل جدًا؛ اجعله 70 حرفًا أو أقل.');
      if (selected === 'seo' && typeof value.description === 'string' && value.description.length > 170) throw new CatalogActionMessage('وصف SEO طويل جدًا؛ اجعله 170 حرفًا أو أقل.');
      if (selected === 'navigation') {
        for (const link of [...(Array.isArray(value.links) ? value.links : []), ...(Array.isArray(value.footerLinks) ? value.footerLinks : [])]) {
          if (!link || typeof link.label !== 'string' || typeof link.href !== 'string' || !(link.href.startsWith('/') && !link.href.startsWith('//'))) throw new CatalogActionMessage('روابط قوائم المتجر يجب أن تكون مسارات داخلية تبدأ بعلامة / مع اسم واضح.');
        }
      }
      const { error: saveError } = await db.from('storefront_settings').upsert({ company_id: profile.company_id, setting_key: selected, value, published: true, created_by: profile.id, updated_by: profile.id }, { onConflict: 'company_id,setting_key' });
      if (saveError) throw saveError;
      // The call coming back is not the save: read the row that was left behind and say what it holds. A row that
      // did not change - because a trigger rewrote it, or because it is not the row this company owns - has to be
      // told as a failure, not as «تم الحفظ ونشر».
      const { data: saved, error: readBackError } = await db.from('storefront_settings')
        .select('value,published').eq('company_id', profile.company_id).eq('setting_key', selected).maybeSingle();
      if (readBackError) throw new CatalogActionMessage('تم إرسال الحفظ، لكن تعذر التأكد من البيانات المحفوظة. أعد تحميل الصفحة قبل تكرار الحفظ.');
      if (!saved) throw new CatalogActionMessage('لم يتم حفظ بيانات المتجر: لم أجد صفًا محفوظًا لهذه المجموعة. أعد المحاولة، وإن تكرر الأمر راجع صلاحيتك على المتجر.');
      if (saved.published !== true) throw new CatalogActionMessage('البيانات لم تُنشر: الصف محفوظ لكنه غير منشور. أعد الحفظ، وإن تكرر الأمر راجع الصلاحيات.');
      const notStored = changedFields(value, saved.value);
      if (notStored.length) throw new CatalogActionMessage(`البيانات لم تُحفظ كما هي: ${fieldList(notStored)} رجعت بقيمة مختلفة. راجعها قبل إعادة الحفظ.`);
      // Clear the storefront cache now instead of waiting for its window: the publish is the moment the
      // shop is supposed to change, and the store proves the caller may publish before it clears anything.
      // The API worker also caches the public catalogue at its edge, and a longer edge window only stays honest if the
      // publish tells it the answer is old. Best effort: a failure here costs freshness, not the save.
      void catalogRequest(db, '/v1/admin/storefront/purge', { method: 'POST' }, 'تعذر تحديث نسخة المتجر.').catch(() => null);
      const storeBase = (process.env.NEXT_PUBLIC_STORE_URL || 'https://biggest-store.vercel.app').replace(/\/$/, '');
      let live = false;
      try {
        const { data: sessionData } = await db.auth.getSession();
        const token = sessionData?.session?.access_token || '';
        const revalidated = await fetch(`${storeBase}/api/revalidate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ companyId: profile.company_id }),
        });
        live = revalidated.ok;
      } catch { live = false; }
      setSuccess(live
        ? 'تم حفظ بيانات المتجر ونشرها، وتم تحديث نسخة المتجر. يظهر التغيير خلال ثوانٍ؛ إن لم يظهر بعد نصف دقيقة أعد تحميل الصفحة.'
        : 'تم حفظ بيانات المتجر. لم يتمكن النظام من تحديث نسخة المتجر فورًا؛ ستظهر التغييرات خلال 15–30 ثانية.');
      await load();
    } catch (reason) {
      if (!(reason instanceof CatalogActionMessage) && !(reason instanceof SyntaxError)) console.error('[storefront] settings update failed',reason);
      setError(reason instanceof SyntaxError ? 'راجع الفواصل وعلامات الاقتباس في المحرر المتقدم.' : reason instanceof CatalogActionMessage ? reason.message : 'تعذر حفظ الإعدادات. حدّث البيانات للتأكد قبل إعادة الحفظ.');
    } finally { setBusy(false); }
  }

  async function saveAllBranches() {
    const ids = Object.keys(branchEdits);
    if (!db || !ids.length) return;
    const failedIds: string[] = [];
    const failures: string[] = [];
    for (const id of ids) { const problem = await saveBranchRecord(id); if (problem) { failedIds.push(id); failures.push(problem); } }
    // Only the branches that were actually saved lose their edit row: clearing every row on a partial save throws
    // away what the person typed into the branches that failed, and the screen then shows one error over an empty form.
    setBranchEdits(current => {
      const next = { ...current };
      for (const id of ids) if (!failedIds.includes(id)) delete next[id];
      return next;
    });
    if (failures.length) setError(`لم يتم حفظ ${failures.length} من ${ids.length} فرع. ${failures[0]} تعديلات الفروع التي لم تُحفظ باقية في الجدول.`);
    else setSuccess(ids.length === 1 ? 'تم حفظ الفرع، والصف المحفوظ مطابق لما أدخلته.' : `تم حفظ ${ids.length} فرع، وكل صف محفوظ مطابق لما أدخلته.`);
  }

  /** The reason the branch was not saved, or null when its row was left holding what was sent. */
  async function saveBranchRecord(branchId: string): Promise<string | null> {
    if (!db || !branchEdits[branchId]) return null;
    setBusy(true); setError(''); setSuccess('');
    const sent = branchEdits[branchId];
    try {
      const result = await catalogRequest(db,`/v1/admin/branches/${encodeURIComponent(branchId)}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(sent)},'تعذر حفظ بيانات الفرع. راجع الاسم وحالة الفرع ثم أعد المحاولة.');
      // The branch that came back is the branch that is now in the shop: report that one. An empty address box is
      // stored as null, which is the same «not filled in yet», so the two compare as equal.
      const notStored = changedFields(sent, result?.branch ?? null, sameText);
      if (notStored.length) throw new CatalogActionMessage(`بيانات الفرع لم تُحفظ كما هي: ${fieldList(notStored, BRANCH_FIELD_LABELS)} رجعت بقيمة مختلفة. حدّث الصفحة وتحقق من الفرع قبل إعادة الحفظ.`);
      setSuccess(`تم تحديث بيانات الفرع ${result?.branch?.name || ''}، والصف المحفوظ مطابق لما أدخلته.`);
      await load();
      return null;
    } catch (reason) {
      if (!(reason instanceof CatalogActionMessage)) console.error('[storefront] branch update failed',reason);
      const message = reason instanceof CatalogActionMessage ? reason.message : 'تعذر حفظ بيانات الفرع. حدّث البيانات للتأكد قبل إعادة الحفظ.';
      setError(message);
      return message;
    }
    finally { setBusy(false); }
  }

  async function uploadStorefrontImage(file: File, settingKey: 'brand'|'homepage'|'seo') {
    if (!db) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      await validateCatalogImage(db,file,settingKey);
      const body = new FormData(); body.append('file', file); body.append('settingKey', settingKey);
      const result = await catalogRequest(db, '/v1/admin/storefront/media', { method: 'POST', body }, 'تعذر رفع الصورة. أعد المحاولة بعد قليل.');
      if (typeof result.url !== 'string') throw new CatalogActionMessage('تعذر الحصول على رابط الصورة. حدّث البيانات ثم أعد المحاولة إذا لم تظهر الصورة.');
      const field = settingKey === 'brand' ? 'logoUrl' : settingKey === 'homepage' ? 'heroImageUrl' : 'ogImageUrl';
      const current = JSON.parse(jsonText);
      setJsonText(JSON.stringify({ ...current, [field]: result.url }, null, 2));
      setSuccess('تم رفع الصورة إلى التخزين السحابي وإضافة رابطها للإعدادات. احفظ المجموعة لنشر التغيير.');
    } catch (reason) {
      if (!(reason instanceof CatalogActionMessage)) console.error('[storefront] upload failed', reason);
      setError(reason instanceof CatalogActionMessage ? reason.message : 'تعذر رفع الصورة. أعد المحاولة بعد قليل.');
    }
    finally { setBusy(false); }
  }

  async function uploadCategoryCover(file: File) {
    if (!db) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      await validateCatalogImage(db, file, 'catalog');
      const body = new FormData(); body.append('file', file); body.append('settingKey', 'catalog');
      const result = await catalogRequest(db, '/v1/admin/storefront/media', { method: 'POST', body }, 'تعذر رفع صورة التصنيف. أعد المحاولة بعد قليل.');
      if (typeof result.url !== 'string') throw new CatalogActionMessage('تعذر الحصول على رابط الصورة. أعد المحاولة.');
      setCategoryForm((current: any) => ({ ...current, cover_image_url: result.url }));
      setSuccess('تم رفع صورة التصنيف إلى التخزين. احفظ التصنيف لتظهر في المتجر.');
    } catch (reason) {
      if (!(reason instanceof CatalogActionMessage)) console.error('[storefront] category upload failed', reason);
      setError(reason instanceof CatalogActionMessage ? reason.message : 'تعذر رفع صورة التصنيف. أعد المحاولة بعد قليل.');
    } finally { setBusy(false); }
  }

  async function saveCategory() {
    if (!profile || !canEdit.catalog) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const payload = {
        name: String(categoryForm.name || '').trim(),
        slug: String(categoryForm.slug || '').trim().toLowerCase(),
        description: String(categoryForm.description || ''),
        cover_image_url: String(categoryForm.cover_image_url || ''),
        storefront_visible: !!categoryForm.storefront_visible,
        sort_order: Math.max(0, Math.min(10000, Number(categoryForm.sort_order) || 100)),
        active: !!categoryForm.active,
      };
      if (payload.name.length < 2 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(payload.slug)) throw new Error('أدخل اسمًا صحيحًا ورابطًا إنجليزيًا مثل shirts أو polo-shirts.');
      if (payload.cover_image_url && !/^https:\/\//i.test(payload.cover_image_url)) throw new Error('رابط صورة التصنيف يجب أن يبدأ بـ HTTPS.');
      if (!db) throw new Error('الاتصال بقاعدة البيانات غير جاهز. أعد تحميل الصفحة.');
      const { data: sessionData } = await db.auth.getSession();
      const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8787'}/v1/admin/categories${categoryForm.id ? `/${categoryForm.id}` : ''}`, {
        method: categoryForm.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionData.session?.access_token || ''}` },
        body: JSON.stringify(payload),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new CatalogActionMessage(catalogFailure(result,'تعذر حفظ التصنيف. راجع الاسم والرابط ثم أعد المحاولة.'));
      // The API answers with the row it wrote, so the screen reports that row and not the request: a category whose
      // slug or visibility came back different is a save that did not happen, and saying «تم تحديث التصنيف» over it
      // is how the list ends up disagreeing with what the person believes they saved.
      const stored = result?.category ?? null;
      const notStored = changedFields(payload, stored, sameText);
      if (notStored.length) throw new CatalogActionMessage(`التصنيف لم يُحفظ كما هو: ${fieldList(notStored, CATEGORY_FIELD_LABELS)} رجعت بقيمة مختلفة. حدّث القائمة وتحقق من التصنيف قبل إعادة الحفظ.`);
      setSuccess(categoryForm.id ? 'تم تحديث التصنيف، والصف المحفوظ مطابق لما أدخلته.' : 'تم إنشاء التصنيف، وهو ظاهر في القائمة الآن.');
      setCategoryForm({ id: '', name: '', slug: '', description: '', cover_image_url: '', storefront_visible: true, sort_order: '100', active: true });
      await load();
    } catch (reason) { if (!(reason instanceof CatalogActionMessage)) console.error('[storefront] category update failed',reason);setError(reason instanceof CatalogActionMessage ? reason.message : 'تعذر حفظ التصنيف. حدّث القائمة وتأكد من حالته قبل إعادة الحفظ.'); }
    finally { setBusy(false); }
  }

  async function grantEdit() {
    if (!db || !profile || !targetProfile) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const hours = Math.max(1, Math.min(24, Number(grantHours) || 1));
      const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
      const { error: grantError } = await db.from('storefront_edit_grants').upsert({ company_id: profile.company_id, profile_id: targetProfile, setting_key: grantKey, granted_by: profile.id, expires_at: expiresAt, revoked_at: null }, { onConflict: 'company_id,profile_id,setting_key' });
      if (grantError) throw grantError;
      // The grant is open only if the row says so: a grant that landed revoked, or under another person, would read
      // as «فتحنا الصلاحية» while the colleague still cannot edit a thing.
      const { data: opened, error: openError } = await db.from('storefront_edit_grants')
        .select('profile_id,setting_key,expires_at,revoked_at').eq('company_id', profile.company_id).eq('profile_id', targetProfile).eq('setting_key', grantKey).maybeSingle();
      if (openError) throw new CatalogActionMessage('تم إرسال منح الصلاحية، لكن تعذر التأكد من الصف. أعد تحميل الصفحة قبل تكرار المنح.');
      if (!opened || opened.revoked_at) throw new CatalogActionMessage('لم تُفتح الصلاحية: الصف غير موجود أو موقوف. أعد المحاولة بعد تحديث الصفحة.');
      if (new Date(opened.expires_at).getTime() <= Date.now()) throw new CatalogActionMessage('لم تُفتح الصلاحية: تاريخ الانتهاء المحفوظ في الماضي. أعد المحاولة بعد تحديث الصفحة.');
      setSuccess(`تم فتح صلاحية التعديل على «${grantKey}» حتى ${fmtDateTime(opened.expires_at)}.`);
      setTargetProfile(''); await load();
    } catch (reason) { setError(reason instanceof Error ? friendlyDbError(reason.message) : 'تعذر منح الصلاحية.'); }
    finally { setBusy(false); }
  }

  async function revokeGrant(id: string) {
    if (!db) return;
    setBusy(true); setError(''); setSuccess('');
    // An update that matched no row returns no error, so «تم إيقاف الصلاحية» used to appear over a grant that was
    // still open - already deleted, or belonging to another company. The row that comes back is the answer.
    const { data: revoked, error: revokeError } = await db.from('storefront_edit_grants').update({ revoked_at: new Date().toISOString() }).eq('id', id).select('id,revoked_at').maybeSingle();
    if (revokeError) setError(friendlyDbError(revokeError.message));
    else if (!revoked) setError('لم يتم إيقاف الصلاحية: الصف غير موجود. حدّث الصفحة وتحقق من الجدول أدناه.');
    else if (!revoked.revoked_at) setError('لم يتم إيقاف الصلاحية: الصف ما زال مفتوحًا. أعد المحاولة.');
    else { setSuccess('تم إيقاف صلاحية التعديل.'); await load(); }
    setBusy(false);
  }

  const settingValue = (key: SettingKey): Record<string, any> => (settings.find(item => item.setting_key === key && item.published)?.value as Record<string, any>) || {};
  const readiness: Array<{ label: string; ok: boolean; group: SettingKey }> = [
    { label: 'اسم البراند ووصفه', ok: Boolean(settingValue('brand').name && settingValue('brand').description), group: 'brand' },
    { label: 'شعار البراند', ok: Boolean(settingValue('brand').logoUrl), group: 'brand' },
    { label: 'عنوان وصورة الصفحة الرئيسية', ok: Boolean(settingValue('homepage').heroTitle && settingValue('homepage').heroImageUrl), group: 'homepage' },
    { label: 'هاتف أو واتساب للتواصل', ok: Boolean(settingValue('contact').phone || settingValue('contact').whatsapp), group: 'contact' },
    { label: 'حسابات التواصل الاجتماعي', ok: Boolean(settingValue('contact').facebookUrl || settingValue('contact').instagramUrl || settingValue('contact').tiktokUrl), group: 'contact' },
    { label: 'سياسات الشحن والاستبدال والاسترجاع', ok: Boolean(settingValue('policies').shipping && settingValue('policies').exchange && settingValue('policies').returns), group: 'policies' },
    { label: 'عنوان ووصف SEO بالطول الصحيح', ok: Boolean(settingValue('seo').siteTitle && settingValue('seo').description && String(settingValue('seo').siteTitle).length <= 70 && String(settingValue('seo').description).length <= 170), group: 'seo' },
    { label: 'فرع واحد على الأقل بعنوان معروض', ok: Array.isArray(settingValue('branches').items) && settingValue('branches').items.some((item: any) => item?.visible !== false && item?.address), group: 'branches' },
    { label: 'دليل مقاسات بقياسات فعلية', ok: Array.isArray(settingValue('size_guide').rows) && settingValue('size_guide').rows.length > 0, group: 'size_guide' },
    { label: 'تصنيف ظاهر واحد على الأقل', ok: categories.some(category => category.active && category.storefront_visible), group: 'catalog' },
  ];
  const canManageGrants = profile?.role === 'super_admin' || (profile?.role === 'admin' && canEdit[grantKey]);
  const visibleEmployees = employees.filter(employee => employee.id !== profile?.id);
  // The wait has a floor: after twelve seconds the screen opens with whatever arrived and says so, instead of sitting
  // on a spinner that a person on a phone reads as a broken page.
  if (loading && !slow) return <main className="admin-content"><div className="content-loading">جارٍ تحميل إعدادات المتجر والصلاحيات…</div></main>;

  return <main className="admin-content storefront-admin-page">
    {/* One title for the page: the console's own module header already says «إدارة المتجر الإلكتروني», so this
        block keeps only the refresh action instead of restating the title and the sidebar. */}
    <div className="page-intro storefront-toolbar"><div className="intro-actions"><button className="secondary-action" onClick={() => void load()}><RefreshCw size={15}/> تحديث البيانات</button></div></div>
    {error && <div className="notice error" role="alert">{error}</div>}{success && <div className="notice success" role="status" aria-live="polite"><Check size={15}/>{success}</div>}
    {profile && <section className="data-panel storefront-branch-directory"><div className="panel-heading"><div><b>إدارة الفروع الأساسية</b><small>هنا العنوان والتليفون فقط: هما السطران اللي بيتطبعوا على الإيصال وفاتورة A4 تحت اسم الفرع. اسم الفرع وحالته (نشط/موقوف) بيتعدلوا في مكان واحد: «الفروع والموظفون». كود الفرع ثابت حتى لا تتأثر الأكواد والحركات المرتبطة به.</small></div><div className="branch-head-actions"><span className="soft-tag">{branchRecords.length} فروع مسجلة</span><button className="primary-action compact" disabled={busy || !canEdit.branches || !Object.keys(branchEdits).length} onClick={()=>void saveAllBranches()}><Save size={14}/> حفظ تعديلات الفروع</button></div></div>{branchRecords.length ? <div className="storefront-branch-list">{branchRecords.map(branch => <article key={branch.id}><span className="branch-code" dir="ltr">{branch.code}</span><span className="branch-name-read"><b>{branch.name}</b>{!branch.active && <small> (غير نشط)</small>}</span><label>عنوان الفرع (يُطبع على الإيصال والفاتورة)<textarea value={branchEdits[branch.id]?.address ?? branch.address ?? ''} disabled={busy || !canEdit.branches} onChange={event=>setBranchEdits(current=>({...current,[branch.id]:{...blankBranchEdit(branch),...(current[branch.id]||{}),address:event.target.value}}))}/></label><label>تليفون الفرع (يُطبع على الإيصال والفاتورة)<input dir="ltr" value={branchEdits[branch.id]?.phone ?? branch.phone ?? ''} disabled={busy || !canEdit.branches} onChange={event=>setBranchEdits(current=>({...current,[branch.id]:{...blankBranchEdit(branch),...(current[branch.id]||{}),phone:event.target.value}}))}/></label></article>)}</div> : <p className="form-hint">لا توجد فروع مسجلة. أنشئ الفروع من وحدة إدارة الفروع أولًا.</p>}</section>}
    {!profile && <div className="data-panel"><div className="panel-heading"><b>يلزم تسجيل الدخول</b></div><div className="pad-20"><Link href="/" className="primary-action">العودة إلى تسجيل الدخول</Link></div></div>}
    {profile && <StoreStockPolicy db={db} companyId={profile.company_id} notify={setSuccess} />}
    {slow && loading && <div className="notice" role="status">التحميل بياخد وقت أطول من المعتاد. الصفحة بتعرض اللي وصل، وتقدر تضغط «تحديث البيانات» بعد شوية.</div>}
    {profile && <section className="data-panel readiness-panel"><div className="panel-heading"><div><b>جاهزية المتجر للنشر</b><small>فحص فعلي من البيانات المحفوظة</small></div><span className="soft-tag">{readiness.filter(item=>item.ok).length} / {readiness.length}</span></div>
      <ul className="readiness-list">{readiness.map(item=><li key={item.label} className={item.ok?'ok':'todo'}><span>{item.ok?'✓':'○'}</span><b>{item.label}</b>{!item.ok&&<button className="link-button" onClick={()=>selectGroup(item.group)}>أكمل الآن</button>}</li>)}</ul></section>}
    {profile && <>
      {!canEdit[selected] && <div className="notice" role="status">مش عندك صلاحية تعديل بيانات المتجر — الحقول للعرض فقط. لو محتاج تعدّلها، اطلب من مدير النظام يمنحك صلاحية تحرير المتجر.</div>}
      <div className="storefront-control-grid">
        <aside className="data-panel storefront-groups"><div className="panel-heading"><div><b>مجموعات البيانات</b><small>الصلاحية حسب كل مجموعة</small></div></div>{groups.map(group=><button key={group.key} className={selected===group.key?'active':''} onClick={()=>selectGroup(group.key)} aria-current={selected===group.key}><span>{group.title}{settings.find(item=>item.setting_key===group.key)?.published ? '' : group.key==='catalog' ? '' : <small className="nav-badge">لم تُنشر</small>}</span>{canEdit[group.key] ? <Check size={15}/> : <ShieldCheck size={15}/>}</button>)}</aside>
        <section className="data-panel storefront-editor"><div className="panel-heading"><div><b>{selectedGroup.title}</b><small>{selectedGroup.description}</small></div><span className={`soft-tag${canEdit[selected] ? '' : ' soft-tag-muted'}`} title={canEdit[selected] ? undefined : 'مش عندك صلاحية تعديل بيانات المتجر'} >{canEdit[selected] ? 'الصلاحية: تعديل هذه المجموعة متاح لك' : 'الصلاحية: تحتاج تصريح لهذه المجموعة'}</span></div>{selected==='catalog' ? <div className="storefront-editor-body"><div className="storefront-json-help"><Eye size={16}/><span>هذه التصنيفات هي التي تظهر للمتسوقين. لا تظهر التصنيفات المخفية أو غير النشطة. أضف اسمًا واضحًا ورابطًا إنجليزيًا وصورة مملوكة للعلامة أو مرخصة لها.</span></div><ProductImportPanel db={db} categories={categories} canEdit={!!canEdit.catalog} notify={setSuccess} onDone={()=>void load()}/><div className="category-admin-form"><label>اسم التصنيف<input value={categoryForm.name} onChange={event=>setCategoryForm({...categoryForm,name:event.target.value})} placeholder="تيشيرتات رجالي بمقاسات كبيرة" disabled={!canEdit.catalog}/></label><label>الرابط المختصر<input dir="ltr" value={categoryForm.slug} onChange={event=>setCategoryForm({...categoryForm,slug:event.target.value})} placeholder="mens-big-tall-tshirts" disabled={!canEdit.catalog}/></label><label>صورة التصنيف<input dir="ltr" value={categoryForm.cover_image_url} onChange={event=>setCategoryForm({...categoryForm,cover_image_url:event.target.value})} placeholder="https://..." disabled={!canEdit.catalog}/>{canEdit.catalog && <span className="upload-control"><input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={event=>{const file=event.target.files?.[0]; if(file) void uploadCategoryCover(file); event.currentTarget.value='';}}/>رفع صورة من الجهاز</span>}</label><label>ترتيب الظهور<input type="number" min="0" max="10000" value={categoryForm.sort_order} onChange={event=>setCategoryForm({...categoryForm,sort_order:event.target.value})} disabled={!canEdit.catalog}/></label><label className="category-wide">وصف التصنيف<textarea value={categoryForm.description} onChange={event=>setCategoryForm({...categoryForm,description:event.target.value})} disabled={!canEdit.catalog}/></label><label className="category-toggle"><input type="checkbox" checked={categoryForm.storefront_visible} onChange={event=>setCategoryForm({...categoryForm,storefront_visible:event.target.checked})} disabled={!canEdit.catalog}/> إظهار للمتسوقين</label><label className="category-toggle"><input type="checkbox" checked={categoryForm.active} onChange={event=>setCategoryForm({...categoryForm,active:event.target.checked})} disabled={!canEdit.catalog}/> التصنيف نشط</label><div className="category-actions"><button className="primary-action" onClick={saveCategory} disabled={busy||!canEdit.catalog}><Save size={15}/>{categoryForm.id?'حفظ تعديل التصنيف':'إضافة تصنيف'}</button>{categoryForm.id&&<button className="secondary-action" onClick={()=>setCategoryForm({id:'',name:'',slug:'',description:'',cover_image_url:'',storefront_visible:true,sort_order:'100',active:true})}>إلغاء التعديل</button>}</div></div><div className="storefront-category-list">{categories.map(category=><article key={category.id}><div><b>{category.name}</b><small dir="ltr">/{category.slug} · ترتيب {category.sort_order}</small><p>{category.description || 'بدون وصف'}</p></div><span className={`state ${category.active&&category.storefront_visible?'green':'grey'}`}>{!category.active?'غير نشط':category.storefront_visible?'ظاهر':'مخفي'}</span><button className="secondary-action" disabled={!canEdit.catalog} onClick={()=>setCategoryForm({...categoryForm,...category,sort_order:String(category.sort_order??100)})}>تعديل</button></article>)}{!categories.length&&<p className="form-hint">لا توجد تصنيفات حاليًا. أضف أول تصنيف رجالي كبير من النموذج.</p>}</div></div> : <div className="storefront-editor-body"><div className="storefront-json-help"><Eye size={16}/><span>يتم تخزين هذه البيانات في Supabase وتظهر في المتجر عبر API. لا تضع كلمات مرور أو مفاتيح سرية هنا. يجب أن تكون روابط الصور والحسابات العامة HTTPS.</span></div>{selected==='branches' ? <BranchDetailsEditor jsonText={jsonText} onChange={setJsonText} disabled={!canEdit.branches} branches={branchRecords}/> : selected==='theme' ? <ThemeEditor jsonText={jsonText} onChange={setJsonText} disabled={!canEdit.theme}/> : selected==='seo' ? <><SeoEditor jsonText={jsonText} onChange={setJsonText} disabled={!canEdit.seo}/><SettingFields jsonText={jsonText} onChange={setJsonText} disabled={!canEdit.seo} settingKey="seo" onUpload={file=>void uploadStorefrontImage(file, 'seo')}/></> : selected==='navigation' ? <NavigationEditor jsonText={jsonText} onChange={setJsonText} disabled={!canEdit.navigation}/> : selected==='size_guide' ? <SizeGuideEditor jsonText={jsonText} onChange={setJsonText} disabled={!canEdit.size_guide}/> : selected==='marketing' ? <MarketingEditor jsonText={jsonText} onChange={setJsonText} disabled={!canEdit.marketing}/> : <SettingFields jsonText={jsonText} onChange={setJsonText} disabled={!canEdit[selected]} settingKey={selected} onUpload={file=>void uploadStorefrontImage(file, selected as 'brand'|'homepage'|'seo')}/>} <div className="storefront-editor-actions sticky-save"><small>{dirty ? <span className="dirty-dot">● تعديلات غير محفوظة</span> : 'لا توجد تعديلات'} · الإصدار {settings.find(item=>item.setting_key===selected)?.version || 0}</small><span className="row-actions">{dirty && <button className="secondary-action" onClick={()=>setJsonText(baseline)} disabled={busy}>تراجع</button>}{process.env.NEXT_PUBLIC_STORE_URL && <a className="secondary-action" href={process.env.NEXT_PUBLIC_STORE_URL} target="_blank" rel="noreferrer"><Eye size={14}/> فتح المتجر</a>}<button className="primary-action" onClick={saveSetting} disabled={busy||!canEdit[selected]||(!dirty&&settings.some(item=>item.setting_key===selected))}><Save size={16}/>{busy?'جارٍ الحفظ…':'حفظ ونشر'}</button></span></div>{canEdit[selected] && <details><summary>عرض قالب البيانات الكامل (JSON)</summary><pre dir="ltr">{JSON.stringify(selectedGroup.example,null,2)}</pre></details>}</div>}</section>
      </div>
      {profile && <OnlinePaymentsPanel db={db} profile={profile}/>}
      <section className="data-panel storefront-grant-panel"><div className="panel-heading"><div><b>صلاحيات تعديل بيانات المتجر</b><small>امنح صلاحية مؤقتة لمجموعة واحدة، بحد أقصى 24 ساعة.</small></div><span className="soft-tag">{activeGrants.length} صلاحية نشطة</span></div><div className="storefront-grant-form"><label>الموظف<select value={targetProfile} onChange={event=>setTargetProfile(event.target.value)}><option value="">اختر الموظف</option>{visibleEmployees.map(employee=><option key={employee.id} value={employee.id}>{employee.full_name} · {employee.role}</option>)}</select></label><label>مجموعة البيانات<select value={grantKey} onChange={event=>setGrantKey(event.target.value as SettingKey)}>{groups.map(group=><option key={group.key} value={group.key}>{group.title}</option>)}</select></label><label>المدة بالساعات<input type="number" min="1" max="24" value={grantHours} onChange={event=>setGrantHours(event.target.value)}/></label><button className="primary-action" onClick={grantEdit} disabled={busy||!targetProfile||!canManageGrants}><UserPlus size={15}/> فتح صلاحية التعديل</button></div>{!canManageGrants&&<p className="form-hint">السوبر أدمن يستطيع منح الصلاحيات. مدير النظام يمكنه منح صلاحية داخل المجموعة المسموح له بتعديلها فقط.</p>}<div className="storefront-grants-list">{grants.map(grant=><div key={grant.id}><span><b>{grant.profiles?.full_name || 'موظف'}</b><small>{groups.find(group=>group.key===grant.setting_key)?.title || grant.setting_key} · ينتهي {fmtDateTime(grant.expires_at)}</small></span><span className={`state ${!grant.revoked_at&&new Date(grant.expires_at).getTime()>Date.now()?'green':'grey'}`}>{grant.revoked_at?'موقوف':new Date(grant.expires_at).getTime()>Date.now()?'نشط':'منتهي'}</span>{!grant.revoked_at&&new Date(grant.expires_at).getTime()>Date.now()&&(profile.role==='super_admin'||profile.role==='admin')&&<button onClick={()=>void revokeGrant(grant.id)} disabled={busy} aria-label="إيقاف الصلاحية"><X size={15}/></button>}</div>)}</div></section>
    </>}
    <footer className="page-footer"><span>BIGGEST · STOREFRONT CONTENT MANAGEMENT</span><span><Clock3 size={12}/> الصلاحيات تنتهي تلقائيًا في الموعد المحدد.</span></footer>
  </main>;
}


const fieldLabels: Record<string, string> = {
  name: 'اسم البراند', tagline: 'العبارة التعريفية', description: 'الوصف الرسمي', aboutTitle: 'عنوان صفحة من نحن', aboutIntro: 'مقدمة صفحة من نحن', brandStory: 'قصة البراند', mission: 'رسالة البراند', logoUrl: 'رابط الشعار' /* يضاف تلقائيًا بعد رفع الصورة */, country: 'الدولة', currency: 'العملة',
  announcement: 'الشريط الإعلاني', heroEyebrow: 'عنوان صغير أعلى الواجهة', heroTitle: 'عنوان الواجهة الرئيسي', heroDescription: 'وصف الواجهة', heroImageUrl: 'رابط صورة الواجهة', featuredTitle: 'عنوان المنتجات المميزة', newArrivalsTitle: 'عنوان الجديد', trustLine: 'رسالة الثقة', promiseOneTitle: 'عنوان ميزة 1', promiseOneText: 'وصف ميزة 1', promiseTwoTitle: 'عنوان ميزة 2', promiseTwoText: 'وصف ميزة 2', promiseThreeTitle: 'عنوان ميزة 3', promiseThreeText: 'وصف ميزة 3', featureTitle: 'عنوان القسم التعريفي', featureDescription: 'وصف القسم التعريفي', newsletterTitle: 'عنوان الشريط الختامي', newsletterDescription: 'وصف الشريط الختامي',
  phone: 'رقم الهاتف', whatsapp: 'رقم واتساب الطلبات — كل طلب من الموقع يُفتح على هذا الرقم للتأكيد (بصيغة دولية، مثال +201000000000)', email: 'البريد الإلكتروني', facebookUrl: 'رابط Facebook', instagramUrl: 'رابط Instagram', tiktokUrl: 'رابط TikTok', youtubeUrl: 'رابط YouTube', mapsUrl: 'رابط خرائط Google',
  shipping: 'سياسة الشحن', exchange: 'سياسة الاستبدال', returns: 'سياسة الاسترجاع', payment: 'طرق الدفع', lastUpdated: 'تاريخ آخر تحديث',
  siteTitle: 'عنوان الموقع في Google', ogImageUrl: 'صورة المشاركة Open Graph', twitterHandle: 'حساب X', unit: 'وحدة القياس', note: 'ملاحظات دليل المقاسات',
  links: 'روابط القائمة الرئيسية JSON', footerLinks: 'روابط التذييل JSON', footerGroups: 'عناوين أعمدة التذييل JSON (تسوق / خدمة العملاء / عن البراند)', showBranches: 'إظهار الفروع', intro: 'مقدمة صفحة الفروع', items: 'بيانات الفروع JSON', sizes: 'المقاسات المعتمدة (افصل بينها بفاصلة)', rows: 'جدول قياسات الملابس JSON',
  announcementSecondary: 'رسالة الشريط الإعلاني الثانية', collectionsTitle: 'عنوان قسم التصفح حسب النوع', collectionsDescription: 'وصف قسم التصفح حسب النوع', collectionsPageTitle: 'عنوان صفحة المجموعات', collectionsPageIntro: 'مقدمة صفحة المجموعات', collectionKicker: 'السطر الصغير على كارت التصنيف', featuredDescription: 'وصف قسم المنتجات المميزة', newArrivalsDescription: 'وصف قسم الجديد', heroFootPrimary: 'السطر الأول أسفل الواجهة', heroFootSecondary: 'السطر الثاني أسفل الواجهة', featureMarkPrimary: 'السطر الأول على صورة القسم التعريفي', featureMarkSecondary: 'السطر الثاني على صورة القسم التعريفي', footerTrustLine: 'سطر الثقة في التذييل',
  pages: 'عناوين ووصف الصفحات JSON (about / contact / sizeGuide / collections / newArrivals / account)',
  pageTitle: 'عنوان صفحة السياسات', pageIntro: 'مقدمة صفحة السياسات', trackingTitle: 'عنوان قسم متابعة الطلب', trackingBody: 'نص قسم متابعة الطلب', checkoutNote: 'ملاحظة صفحة إتمام الطلب', shippingLine: 'سطر الشحن في ملخص الطلب', guideIntro: 'مقدمة دليل المقاسات', helpNote: 'سطر المساعدة أسفل خطوات القياس', tips: 'خطوات القياس JSON',
};
function SettingFields({ jsonText, onChange, disabled, settingKey, onUpload }: { jsonText: string; onChange: (value: string) => void; disabled: boolean; settingKey: SettingKey; onUpload: (file: File) => void }) {
  let value: Record<string, any> = {};
  let invalid = false;
  try { const parsed = JSON.parse(jsonText); if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) invalid = true; else value = parsed; }
  catch { invalid = true; }
  const update = (key: string, next: unknown) => onChange(JSON.stringify({ ...value, [key]: next }, null, 2));
  const scalarEntries = Object.entries(value).filter(([, item]) => item === null || ['string','number','boolean'].includes(typeof item));
  const complexEntries = Object.entries(value).filter(([, item]) => item !== null && typeof item === 'object');
  const uploadField = settingKey === 'brand' ? 'logoUrl' : settingKey === 'homepage' ? 'heroImageUrl' : settingKey === 'seo' ? 'ogImageUrl' : '';
  return <div className="setting-fields">
    {uploadField && <div className="storefront-image-upload"><span className="upload-title">{uploadField === 'logoUrl' ? 'شعار البراند' : uploadField === 'heroImageUrl' ? 'صورة الواجهة الرئيسية' : 'صورة المشاركة لمحركات البحث والسوشيال'}</span><label className={`upload-button${disabled ? ' disabled' : ''}`}><input type="file" accept="image/jpeg,image/png,image/webp" disabled={disabled} onChange={event=>{const file=event.target.files?.[0]; if(file) onUpload(file); event.currentTarget.value='';}}/><span>اختيار صورة من الجهاز</span></label>{value[uploadField] ? <span className="upload-current" dir="ltr">الصورة الحالية: {String(value[uploadField])}</span> : <small>JPG / PNG / WebP · حتى 6 ميجابايت</small>}</div>}
    {invalid && <div className="notice error">صيغة JSON الحالية غير صحيحة. افتح المحرر المتقدم وأصلحها قبل الحفظ.</div>}
    {!invalid && <div className="setting-fields-grid">{scalarEntries.map(([key,item]) => <label key={key} className={['description','heroDescription','announcement','shipping','exchange','returns','payment','note','promiseOneText','promiseTwoText','promiseThreeText','featureDescription','newsletterDescription'].includes(key) ? 'setting-field-wide' : ''}>{fieldLabels[key] || key}{typeof item === 'boolean' ? <span className="setting-boolean"><input type="checkbox" checked={item} disabled={disabled} onChange={event=>update(key,event.target.checked)}/> تفعيل</span> : typeof item === 'number' ? <input type="number" value={item} disabled={disabled} onChange={event=>update(key,Number(event.target.value)||0)}/> : ['description','heroDescription','announcement','shipping','exchange','returns','payment','note','promiseOneText','promiseTwoText','promiseThreeText','featureDescription','newsletterDescription'].includes(key) ? <textarea value={String(item ?? '')} disabled={disabled} onChange={event=>update(key,event.target.value)}/> : <input dir={/(Url|Handle|email|phone|whatsapp|logo)/i.test(key) ? 'ltr' : 'auto'} value={String(item ?? '')} disabled={disabled} onChange={event=>update(key,event.target.value)}/>}</label>)}</div>}
    {complexEntries.map(([key,item]) => <details className="setting-complex-field" key={key}><summary>{fieldLabels[key] || key} · {Array.isArray(item) ? `${item.length} عنصر` : 'إعدادات متداخلة'}</summary>{key === 'sizes' && Array.isArray(item) && item.every(x=>typeof x==='string') ? <label>المقاسات مفصولة بفواصل<input value={item.join(', ')} disabled={disabled} onChange={event=>update(key,event.target.value.split(',').map(x=>x.trim()).filter(Boolean))}/></label> : <textarea dir="ltr" spellCheck={false} defaultValue={JSON.stringify(item,null,2)} disabled={disabled} onBlur={event=>{try { const parsed=JSON.parse(event.target.value); update(key,parsed); } catch { /* Invalid nested JSON stays visible for correction. */ }}} aria-label={fieldLabels[key] || key}/>}</details>)}
    <details className="setting-complex-field"><summary>المحرر المتقدم للبيانات كاملة (JSON)</summary><textarea dir="ltr" spellCheck={false} value={jsonText} disabled={disabled} onChange={event=>onChange(event.target.value)} aria-label="بيانات المتجر بصيغة JSON"/></details>
  </div>;
}


const branchDays = ['saturday','sunday','monday','tuesday','wednesday','thursday','friday'] as const;
const branchDayLabels: Record<(typeof branchDays)[number], string> = { saturday: 'السبت', sunday: 'الأحد', monday: 'الإثنين', tuesday: 'الثلاثاء', wednesday: 'الأربعاء', thursday: 'الخميس', friday: 'الجمعة' };
/** The edit row's starting point: every field of the branch, so a handler that changes one keeps the rest. */
// The store screen owns the branch's printed lines only. Its name and whether it trades are the branch record, and
// that is edited in one place: «الفروع والموظفون». Two screens with two different permissions could each undo the other.
const blankBranchEdit = (branch: BranchRow) => ({ address: branch.address || '', phone: branch.phone || '' });

function BranchDetailsEditor({ jsonText, onChange, disabled, branches }: { jsonText: string; onChange: (value: string) => void; disabled: boolean; branches: BranchRow[] }) {
  const [selectedCode, setSelectedCode] = useState('');
  let config: Record<string, any> = {};
  try { const parsed = JSON.parse(jsonText); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) config = parsed; } catch { /* Advanced editor below remains available for recovery. */ }
  const items: any[] = Array.isArray(config.items) ? config.items : [];
  const code = branches.some(branch => branch.code === selectedCode) ? selectedCode : branches[0]?.code || '';
  const current = items.find(item => item?.code === code) || { code, visible: true, address: '', phone: '', whatsappNumber: '', mapsUrl: '', openingHours: {} };
  const update = (patch: Record<string, any>) => {
    const nextItems = [...items];
    const index = nextItems.findIndex(item => item?.code === code);
    const next = { ...current, ...patch, code };
    if (index >= 0) nextItems[index] = next; else nextItems.push(next);
    onChange(JSON.stringify({ ...config, items: nextItems }, null, 2));
  };
  const updateHours = (day: string, value: string) => update({ openingHours: { ...(current.openingHours || {}), [day]: value } });
  return <div className="branch-details-editor">
    <div className="storefront-json-help"><Store size={16}/><span>هذه بيانات العرض العامة للفرع. الاسم والكود والحالة تُدار أعلى الصفحة، بينما العنوان وأرقام الهاتف وساعات العمل وروابط الخرائط تُدار هنا.</span></div>
    <label className="branch-select-label">اختر الفرع<select value={code} onChange={event=>setSelectedCode(event.target.value)} disabled={!branches.length}>{branches.map(branch=><option key={branch.id} value={branch.code}>{branch.name} · {branch.code}</option>)}</select></label>
    {!branches.length ? <p className="form-hint">أنشئ فرعًا أولًا من لوحة إدارة الفروع.</p> : <>
      <div className="branch-details-grid"><label>عنوان الفرع<textarea value={current.address || ''} disabled={disabled} onChange={event=>update({address:event.target.value})}/></label><label>رقم الهاتف<input dir="ltr" value={current.phone || ''} disabled={disabled} onChange={event=>update({phone:event.target.value})}/></label><label>رقم واتساب الدولي<input dir="ltr" value={current.whatsappNumber || ''} disabled={disabled} onChange={event=>update({whatsappNumber:event.target.value})}/></label><label>رابط صورة الفرع (HTTPS)<input dir="ltr" type="url" value={current.imageUrl || ''} disabled={disabled} onChange={event=>update({imageUrl:event.target.value})}/></label><label>رابط خرائط Google<input dir="ltr" type="url" value={current.mapsUrl || ''} disabled={disabled} onChange={event=>update({mapsUrl:event.target.value})}/></label><label className="branch-visible-toggle"><input type="checkbox" checked={current.visible !== false} disabled={disabled} onChange={event=>update({visible:event.target.checked})}/> إظهار الفرع في المتجر</label></div>
      <div className="branch-hours-grid"><b>ساعات العمل</b>{branchDays.map(day=><label key={day}>{branchDayLabels[day]}<input dir="ltr" value={current.openingHours?.[day] || ''} disabled={disabled} placeholder="10:00-22:00" onChange={event=>updateHours(day,event.target.value)}/></label>)}</div>
    </>}
    <details className="setting-complex-field"><summary>عرض / تحرير JSON كامل عند الحاجة</summary><textarea dir="ltr" spellCheck={false} value={jsonText} disabled={disabled} onChange={event=>onChange(event.target.value)}/></details>
  </div>;
}

function StoreStockPolicy({ db, companyId, notify }: { db: any; companyId: string; notify: (m: string) => void }) {
  const [policy, setPolicy] = useState<any>(null);
  const [locs, setLocs] = useState<any[]>([]);
  const [mode, setMode] = useState('4');
  const [online, setOnline] = useState('');
  const [hide, setHide] = useState(true);
  const [holdMode, setHoldMode] = useState<'until_closed' | 'timed'>('until_closed');
  const [holdValue, setHoldValue] = useState('20');
  const [holdUnit, setHoldUnit] = useState<'minutes' | 'hours' | 'days'>('minutes');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    void (async () => {
      const [p, l] = await Promise.all([
        db.from('inventory_policy').select('mode,included_locations,safety_stock,hide_unavailable,allow_preorder,hold_mode,hold_minutes').eq('company_id', companyId).maybeSingle(),
        db.from('locations').select('id,name,kind').eq('company_id', companyId).eq('active', true).order('name'),
      ]);
      setLocs(l.data || []);
      if (p.data) {
        setPolicy(p.data);
        setMode(String(p.data.mode ?? 4));
        setOnline(p.data.included_locations?.[0] || (l.data || []).find((x: any) => x.kind === 'online')?.id || '');
        setHide(p.data.hide_unavailable ?? true);
        setHoldMode(p.data.hold_mode === 'timed' ? 'timed' : 'until_closed');
        const minutes = Number(p.data.hold_minutes ?? 20);
        if (minutes % 1440 === 0) { setHoldUnit('days'); setHoldValue(String(minutes / 1440)); }
        else if (minutes % 60 === 0) { setHoldUnit('hours'); setHoldValue(String(minutes / 60)); }
        else { setHoldUnit('minutes'); setHoldValue(String(minutes)); }
      }
    })();
  }, [db, companyId]);
  async function save() {
    setBusy(true); setError('');
    try {
      const included = mode === '4' ? [online] : [];
      const { error: rpcError } = await db.rpc('set_inventory_policy', {
        p_mode: Number(mode), p_included: included,
        p_safety: Number(policy?.safety_stock || 0), p_hide: hide, p_preorder: !!policy?.allow_preorder,
      });
      if (rpcError) { setError(rpcError.message.includes('GRANT_REQUIRED') ? 'تغيير مصدر مخزون المتجر عملية حساسة وتحتاج تصريحًا من السوبر أدمن. اطلب التصريح ثم أعد المحاولة.' : rpcError.message); return; }
      const minutes = holdUnit === 'days' ? Number(holdValue) * 1440 : holdUnit === 'hours' ? Number(holdValue) * 60 : Number(holdValue);
      const { error: holdError } = await db.rpc('set_order_hold_policy', { p_mode: holdMode, p_minutes: holdMode === 'timed' ? Math.round(minutes || 0) : null });
      if (holdError) { setError(holdError.message.includes('GRANT_REQUIRED') ? 'تغيير سياسة الحجز عملية حساسة وتحتاج تصريحًا من السوبر أدمن.' : holdError.message); return; }
      // Two settings were written in a row, so both rows are read: the mode decides which stock the shop sells from,
      // and a save that landed half way leaves the shop selling from a source nobody chose.
      const { row: policyRow, error: policyRead } = await readBack(db, 'inventory_policy', { company_id: companyId }, 'mode,included_locations,allow_preorder,hide_unavailable');
      if (policyRead) { setError(UNCONFIRMED); return; }
      if (!policyRow) { setError('إعداد مخزون المتجر مش محفوظ: مفيش صف للشركة. أعد المحاولة.'); return; }
      if (Number(policyRow.mode) !== Number(mode)) { setError(`مصدر المخزون اتحفظ ${policyRow.mode} مش ${mode}. حدّث الصفحة وتحقق.`); return; }
      notify(`تم حفظ إعداد مخزون المتجر (الوضع ${policyRow.mode}) وسياسة حجز الطلبات`);
    } finally { setBusy(false); }
  }
  const onlineLocations = locs.filter((l) => l.kind === 'online');
  // One list for the whole product (lib/inventory-modes): the office screen offers the same five modes with the same
  // words, so a mode chosen here can always be seen and changed there.
  const options: [string, string, string][] = INVENTORY_MODES.map((option) => [String(option.mode), option.label, option.note]);
  // The tag used to carry a short name while the descriptions below belonged to whichever mode sat next to it, so the
  // current mode read as the one described underneath. It now names the saved mode in full and says what that mode does.
  const currentMode = String(policy?.mode ?? 4);
  const currentOption = options.find(([value]) => value === currentMode);
  return <section className="data-panel">
    <div className="panel-heading"><div><b>مصدر مخزون المتجر الإلكتروني</b><small>يحدد من أين يقرأ المتجر الرصيد الظاهر، ومن أين يخصم الطلب. التغيير يُسجل في سجل النشاط ويمكن الرجوع عنه بتغيير الخيار.</small>
      <small className="form-hint" style={{ display: 'block', marginTop: 4 }}>{currentOption ? currentOption[2] : ''}</small></div>
      <span className="soft-tag">الوضع الحالي: {currentOption ? currentOption[1] : currentMode}</span></div>
    {error && <div className="notice error" role="alert">{error}</div>}
    <div className="storefront-editor-body">
      {options.map(([value, label, note]) => <label key={value} style={{ display: 'block', marginBottom: 10 }}>
        <span className="row-8"><input type="radio" name="stock-source" checked={mode === value} onChange={() => setMode(value)} /> <b>{label}</b></span>
        <small className="form-hint block-indent">{note}</small>
      </label>)}
      {mode === '4' && <label className="form-field"><span>موقع مخزون المتجر</span>
        <select value={online} onChange={(e) => setOnline(e.target.value)}>
          <option value="">اختر الموقع</option>
          {onlineLocations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select></label>}
      <div className="mt-14">
        <b>عند نفاد المقاس</b>
        <label className="block-spaced"><span className="row-8"><input type="radio" name="oos" checked={!hide} onChange={() => setHide(false)} /> <span>يظهر المنتج ومكتوب عليه «خلصان» ولا يمكن طلبه</span></span>
          <small className="form-hint block-indent">يبقى المنتج في المتجر ويُرى السعر، لكن زر الشراء معطّل.</small></label>
        <label className="block-spaced"><span className="row-8"><input type="radio" name="oos" checked={hide} onChange={() => setHide(true)} /> <span>يختفي المنتج من المتجر تمامًا</span></span>
          <small className="form-hint block-indent">المقاس النافد لا يظهر في صفحة المنتج ولا في نتائج البحث.</small></label>
      </div>
      <div className="mt-16">
        <b>حجز مخزون الطلبات الإلكترونية</b>
        <label className="block-spaced"><span className="row-8"><input type="radio" name="hold" checked={holdMode === 'until_closed'} onChange={() => setHoldMode('until_closed')} /> <span>الحجز يفضل لحد ما الطلب يتأكد ويتسلّم أو يتلغي</span></span>
          <small className="form-hint block-indent">المقاس يفضل محجوز للعميل مهما طال الوقت، والمخزون مبيتحرّرش لوحده. لو الطلب اتساب مفتوح، هتلاقي تنبيه في شاشة الطلبات بعد 48 ساعة.</small></label>
        <label className="block-spaced"><span className="row-8"><input type="radio" name="hold" checked={holdMode === 'timed'} onChange={() => setHoldMode('timed')} /> <span>الحجز ينتهي بعد مدة تحددها</span></span>
          <small className="form-hint block-indent">لو الطلب لسه متأكدش في المدة دي، المخزون يرجع للبيع والطلب يفضل «جديد» لحد ما حد يأكده أو يلغيه.</small></label>
        {holdMode === 'timed' && <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, marginInlineStart: 26 }}>
          <span className="form-hint">المدة</span>
          <input type="number" min="1" dir="ltr" value={holdValue} onChange={(e) => setHoldValue(e.target.value)} style={{ width: 90, border: '1px solid #d9e2d8', borderRadius: 6, padding: '4px 8px' }} />
          <select value={holdUnit} onChange={(e) => setHoldUnit(e.target.value as 'minutes' | 'hours' | 'days')} style={{ border: '1px solid #d9e2d8', borderRadius: 6, padding: '4px 8px' }}>
            <option value="minutes">دقيقة</option><option value="hours">ساعة</option><option value="days">يوم</option>
          </select>
          <span className="form-hint">حتى 30 يومًا</span>
        </div>}
      </div>
      <div className="mt-14"><button className="primary-action" disabled={busy || (mode === '4' && !online) || (holdMode === 'timed' && !(Number(holdValue) > 0))} onClick={() => void save()}>{busy ? 'جارٍ الحفظ…' : 'حفظ إعداد المخزون'}</button></div>
    </div>
  </section>;
}
