# BIGGEST — إعداد Supabase والحسابات دون رسائل بريد

## نموذج الحسابات الجديد

- لا يوجد تسجيل ذاتي في لوحة الإدارة.
- لا تستخدم `auth.signUp()` ولا `inviteUserByEmail()` لإنشاء الحسابات التشغيلية.
- أول Super Admin يُنشأ يدويًا من Supabase Authentication Users مع Auto Confirm، ثم يُنشأ ملفه في `public.profiles` عبر `docs/CREATE-FIRST-SUPER-ADMIN.sql`.
- بعد ذلك ينشئ السوبر أدمن ومدير النظام الحسابات من شاشة **الفروع والموظفون**. يتم استخدام `auth.admin.createUser({ email_confirm: true })` من الـ Worker على الخادم فقط؛ لا يتم إرسال أي رسالة Gmail أو رسالة تفعيل.
- السوبر أدمن وحده يستطيع إنشاء حساب بدور `admin`. مدير النظام يستطيع إنشاء مدير فرع أو أمين مخزن أو محاسب أو كاشير.
- كل حساب يحتاج بريدًا فريدًا وكلمة مرور أولية قوية (10 أحرف على الأقل). سلّم كلمة المرور للموظف بطريقة آمنة، ولا ترسلها عبر مجموعة أو قناة عامة. اطلب منه تغييرها بعد أول دخول.

## 1. متغيرات لوحة الإدارة

أنشئ `apps/admin/.env.local` من المثال:

```powershell
Copy-Item apps/admin/.env.local.example apps/admin/.env.local
notepad apps/admin/.env.local
```

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
NEXT_PUBLIC_API_URL=http://localhost:8787
```

يمكن استخدام `NEXT_PUBLIC_SUPABASE_ANON_KEY` بدل publishable في المشاريع القديمة. لا تضع `sb_secret_...` أو `service_role` في تطبيق الإدارة.

## 2. ترحيلات قاعدة البيانات

من جذر المشروع:

```powershell
corepack enable
corepack prepare pnpm@10.20.0 --activate
pnpm install
pnpm exec supabase login
pnpm exec supabase link --project-ref YOUR_PROJECT_REF
pnpm exec supabase db push --dry-run --remote
pnpm db:push
```

راجع نتيجة `dry-run` قبل تطبيقها. يجب أن تكون migrations من 0001 إلى 0020 مطبقة على نفس مشروع Supabase الذي يشير إليه `.env.local`. Migration 0015 تمنح `authenticated` صلاحيات الجدول اللازمة مع استمرار RLS، وMigration 0016 تغلق bootstrap القديم من المتصفح؛ لا تعطّل RLS.

## 3. إنشاء أول Super Admin يدويًا دون بريد

1. افتح Supabase Dashboard للمشروع الصحيح.
2. Authentication → Users → Add user.
3. أدخل البريد الحقيقي وكلمة مرور قوية، وفعّل **Auto Confirm User**. هذا ينشئ هوية Auth دون إرسال رسالة تفعيل.
4. افتح SQL Editor.
5. افتح `docs/CREATE-FIRST-SUPER-ADMIN.sql`، وعدّل `OWNER_EMAIL@example.com` والاسم.
6. نفّذ SQL. يجب أن يرجع استعلام التحقق صفًا واحدًا بدور `super_admin`.
7. افتح لوحة الإدارة وسجّل الدخول بنفس البريد وكلمة المرور.

السكريبت لا يكتب مباشرة في جداول Auth الداخلية؛ إنشاء هوية Auth يتم من أداة Supabase الرسمية، وSQL ينشئ سجل الصلاحية والربط داخل قاعدة BIGGEST. هذا أكثر أمانًا من إدخال صفوف يدويًا في `auth.users` أو `auth.identities` لأنهما جداول داخلية يديرها Supabase Auth.

## 4. إنشاء بقية الحسابات دون Gmail

1. شغّل الـ Worker واضبط أسراره:
   - `SUPABASE_URL`
   - `SUPABASE_SECRET_KEY` (أو `SUPABASE_SERVICE_ROLE_KEY` القديم)
   - `ADMIN_ORIGIN=http://localhost:3000`
2. من شاشة الفروع والموظفين اختر **إنشاء حساب موظف**.
3. أدخل الاسم والبريد وكلمة المرور الأولية والدور والفرع.
4. يُنشأ حساب Auth مؤكد مباشرة باستخدام Admin API، ثم ينشأ صف `profiles` داخل نفس الشركة. لا يتم إرسال أي بريد.
5. إذا فشل إنشاء profile بعد إنشاء Auth، يحذف الـ Worker مستخدم Auth الذي أنشأه لتجنب حساب يتيم.

مفتاح `SUPABASE_SECRET_KEY` يبقى في أسرار Worker فقط. لا تضعه في `.env.local` للواجهة، ولا في متغير `NEXT_PUBLIC_*`، ولا في Git.

## 5. إصلاح GET /auth/v1/user 403

النسخة السابقة كانت تستدعي `auth.getUser()` من داخل `loadProfile` بعد فشل العثور على ملف الموظف. هذا الطلب يرسل طلب تحقق شبكي إضافيًا إلى `/auth/v1/user`، وكان يُظهر 403 في المتصفح ويخفي السبب الأصلي (غياب profile أو مشكلة RLS).

النسخة الحالية:
- تعتمد على جلسة `getSession()` المحلية وبيانات المستخدم الموجودة فيها عند تحميل الملف.
- لا تستدعي `getUser()` من مسار تحميل profile في المتصفح.
- تمنع تشغيل تحميل الملف مرتين عند تزامن `getSession()` مع `onAuthStateChange`.
- تعرض خطأ `profiles`/RLS بصورة منفصلة إذا فشل استعلام الجدول.
- ما زال الـ Worker يتحقق من JWT على الخادم باستخدام `auth.getUser(accessToken)` قبل تنفيذ عمليات الإدارة؛ وهذا تحقق خادمي صحيح وليس استدعاءً من المتصفح.

إذا بقيت 403 في طلبات PostgREST بعد التحديث، تحقق من أن URL وPublishable key من نفس المشروع، وأن Migration 0015 مطبقة، وأن المستخدم نشط وله profile. لا تنسخ أي Secret key إلى المتصفح.

## 6. تشغيل الخدمات

```powershell
pnpm dev:admin
pnpm dev:api
```

كل أمر في نافذة PowerShell منفصلة. أعد تشغيل Next.js بعد تغيير `.env.local`.

## 7. فحص ما قبل التشغيل

- تحقق من أن حساب السوبر أدمن موجود في `auth.users` و`public.profiles` وله `role='super_admin'` و`active=true`.
- تحقق أن `company_id` و`branch_id` يتبعان الشركة والفرع المزروعين.
- اختبر إنشاء موظف تجريبي، ثم سجّل دخوله، ثم أوقف حسابه وتأكد من رفض الدخول إلى بيانات الإدارة.
- تأكد أن مفتاح Worker السري غير موجود في Network requests أو ملفات `NEXT_PUBLIC_*`.
