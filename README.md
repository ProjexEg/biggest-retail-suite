# BIGGEST Retail Suite 2.9.5

نظام متكامل لشركة BIGGEST لملابس الرجال بالمقاسات الكبيرة: متجر إلكتروني، لوحة إدارة، برنامج نقطة بيع للفروع (يعمل دون إنترنت)، وبرنامج سيرفر محلي للنسخ الاحتياطي.
حالة كل متطلب من ملف المتطلبات موثقة في آخر قسم من `docs/ORIGINAL-REQUIREMENTS.md`.

---

## 0) الأجزاء وأين تعمل

| الجزء | المجلد | يعمل على | الغرض |
|---|---|---|---|
| لوحة الإدارة | `apps/admin` | المتصفح (Next.js) | كل التحكم: منتجات، مخزون، موظفون، حضور، صلاحيات، موافقات، إعدادات المتجر |
| المتجر | `apps/store` | المتصفح (Next.js) | الموقع الذي يراه العملاء |
| الـ API | `apps/api` | Cloudflare Workers | واجهة المتجر والمزامنة ورفع الصور (تستخدم المفتاح السري لـ Supabase) |
| قاعدة البيانات | `supabase/` | Supabase (PostgreSQL) | كل البيانات + الصلاحيات (RLS) + دوال العمليات |
| برنامج الفرع | `apps/branch-agent` | جهاز الكاشير (Windows) | بيع دون إنترنت على SQLite ثم مزامنة |
| السيرفر المحلي | `apps/server-agent` | جهاز السيرفر (Windows) | نسخ احتياطي مشفّر + واجهة إدارة |
| خدمة الفرع | `apps/branch-agent/standalone` | جهاز الكاشير (Windows) | نفس خدمة برنامج الفرع على `127.0.0.1:4317`، بملف تثبيت مستقل (اختياري: برنامج الفرع يشغّل نسخته الخاصة) |

## تشغيل الاختبارات

كل الحزم بتستخدم نفس الأمر: `tsx --test` على ملفات `*.test.ts` (`pnpm test` بيشغّلها كلها، و`pnpm --filter <package> test` لواحدة).
`vitest` موجود في الجذر لكن **مش مستخدم في أي حزمة** — اللي يكتب اختبار جديد يمشي على `tsx --test` عشان الأمر يفضل واحد.

> ملاحظة صريحة: لم يُشغَّل `next build` ولا `eslint` ولا `vitest` ولا تجربة Electron/Cloudflare في بيئة المراجعة (لا شبكة). اختبارات قاعدة البيانات (97) نجحت على PostgreSQL 16. شغّل الفحوص بنفسك قبل الإنتاج (الخطوة 9).

---

## 1) المتطلبات على جهازك

1. **Node.js 22 LTS** — https://nodejs.org
2. **pnpm**: افتح PowerShell واكتب:
   ```powershell
   corepack enable
   corepack prepare pnpm@10.20.0 --activate
   ```
3. **Git** (اختياري)، و**PostgreSQL 16/17** على جهاز السيرفر المحلي فقط (للنسخ الاحتياطي، الخطوة 8).
4. حساب **Supabase** (مجاني) وحساب **Cloudflare** (مجاني).

فك ضغط المشروع في مسار قصير بلا مسافات إن أمكن (مثل `D:\biggest`) ثم:

```powershell
cd D:\biggest
pnpm install
```

---

## 2) Supabase: إنشاء المشروع وجلب البيانات

1. ادخل https://supabase.com ← **New project**. اختر اسمًا وكلمة مرور لقاعدة البيانات (احفظها) والمنطقة الأقرب (مثل Frankfurt).
2. بعد الإنشاء افتح **Project Settings ← API Keys** (أو API) وانسخ:
   - **Project URL** → مثل `https://abcd1234.supabase.co`
   - **Publishable key** → يبدأ بـ `sb_publishable_…` (أو `anon` في المشاريع القديمة). *مفتاح عام يوضع في الواجهات.*
   - **Secret key** → يبدأ بـ `sb_secret_…` (أو `service_role` القديم). *سري جدًا: يوضع في الـ API فقط، ولا يوضع أبدًا في admin أو store ولا يُرفع على Git.*
3. ⚠️ خطأ شائع: وضع مفتاح **Publishable** مكان **Secret** في الـ API يسبب `permission denied for table ...`.

### أين تضع هذه القيم؟

| الملف | القيمة |
|---|---|
| `apps/admin/.env.local` | `NEXT_PUBLIC_SUPABASE_URL`، `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`، `NEXT_PUBLIC_API_URL` |
| `apps/store/.env.local` | `NEXT_PUBLIC_API_URL`، `NEXT_PUBLIC_STORE_URL` |
| `apps/api/.dev.vars` (محليًا) أو Worker Secrets (إنتاج) | `SUPABASE_URL`، `SUPABASE_SECRET_KEY`، `STORE_COMPANY_ID`… |

انسخ كل ملف مثال: `apps/admin/.env.local.example` → `.env.local`، و`apps/store/.env.local.example` → `.env.local`، و`apps/api/.dev.vars.example` → `.dev.vars`، ثم عدّل القيم.

### تطبيق قاعدة البيانات (الـ migrations)

**الطريقة السهلة (لصق في المتصفح):**
```powershell
pnpm db:bundle        # ينشئ supabase/dist/all-migrations.sql
```
في Supabase افتح **SQL Editor ← New query** والصق محتوى `supabase/dist/all-migrations.sql` كاملًا ثم **Run**. يجب أن ينتهي بدون أخطاء.

**الطريقة الأخرى (Supabase CLI):**
```powershell
pnpm exec supabase login
pnpm exec supabase link --project-ref abcd1234        # الرمز الموجود في رابط المشروع
pnpm db:push
```

> إن كنت جرّبت من قبل وتريد البدء من الصفر على مشروع **تجريبي**: شغّل `supabase/reset-project.sql` في SQL Editor أولًا (يمسح كل شيء!) ثم الـ migrations.

### البيانات التجريبية (اختيارية)

> **ترتيب البيانات التجريبية الكاملة (v2.9.5):** 1) migrations  2) `supabase/seed/demo-auth-repair.sql` (للديمو فقط، اختياري لكنه آمن)  3) `supabase/seed/demo.sql` — يملأ كل الوحدات (مبيعات 60 يومًا، مرتجعات، طلبات، تحويلات بكل الحالات، ورديات، مصروفات، حصص، حضور، تصاريح، إعدادات، أجهزة، فواتير، محتوى المتجر كاملًا). كل خطوة تكميلية تطبع `NOTICE: DEMO_COMPLETE step … skipped` لو فشلت بدل إيقاف الملف كله.

بعد الـ migrations: الصق `supabase/seed/demo.sql` في SQL Editor ثم Run. يحمّل 20+ موديل بصور وألوان ومقاسات، 3 فروع، موظفين، مخزون، فواتير، طلبات، وحضور.

**مهم (v2.9):** BIGGEST نظام لشركة واحدة، وبيانات `demo.sql` تُعامَل **كبيانات حقيقية تمامًا**: نفس الشركة ونفس الجداول، بلا علامة ولا شريط ولا مسار خاص ولا عبارات «تجريبي» داخل المحتوى. تشغيل الملف مرة ثانية يُرفض (`SEED_ALREADY_LOADED`) لتفادي تكرار الفواتير. للتشغيل الفعلي بدون بيانات نموذجية لا تشغّله أصلًا (أو ابدأ من قاعدة نظيفة).
- أنشأنا حسابات دخول جاهزة (كلمة المرور لكلها `Demo#2026-biggest`):

| الدور | البريد |
|---|---|
| سوبر أدمن | `demo.super@biggest.test` |
| مدير عام | `demo.admin@biggest.test` |
| محاسب | `demo.accountant@biggest.test` |
| أمين مخزن | `demo.stock@biggest.test` |
| مدير فرع القاهرة / الإسكندرية / طنطا | `demo.manager.cairo@…` / `demo.manager.alex@…` / `demo.manager.tanta@…` (نفس النطاق `biggest.test`) |
| كاشير | `demo.cashier.cairo1@biggest.test` … إلخ |

### حساب سوبر أدمن حقيقي (بدون بيانات تجريبية)

Supabase ← **Authentication ← Users ← Add user** (فعّل Auto Confirm)، ثم شغّل `docs/CREATE-FIRST-SUPER-ADMIN.sql` في SQL Editor بعد وضع بريدك فيه.

---

## 3) Cloudflare: الحساب والـ R2 والـ API

1. أنشئ حسابًا على https://dash.cloudflare.com (مجاني).
2. سجّل الدخول من الجهاز:
   ```powershell
   cd apps\api
   pnpm exec wrangler login
   ```
3. **R2 (تخزين الصور):** Cloudflare ← **R2 Object Storage ← Create bucket** باسم `biggest-product-media`. (يتطلب إضافة بطاقة دفع لتفعيل R2، والاستخدام الصغير مجاني.) لعرض الصور علنًا: داخل الـ bucket ← **Settings ← Public access** ← فعّل **r2.dev managed domain** وانسخ رابطه (شكله `https://pub-xxxxxxxx.r2.dev`) إلى `R2_PUBLIC_URL` — ده اللي المشروع شغّال بيه دلوقتي. الدومين المخصص (مثل `images.example.com`) اختياري ومش مطلوب. الانفتاح بيكون على مستوى الـ bucket كله، فما تحطّش فيه غير صور المنتجات. محليًا لا حاجة لهذا: `wrangler dev` ينشئ R2 محليًا.
4. **القيم المحلية:** في `apps/api/.dev.vars`:
   ```
   SUPABASE_URL=https://abcd1234.supabase.co
   SUPABASE_SECRET_KEY=sb_secret_...
   ADMIN_ORIGIN=http://localhost:3000
   STORE_ORIGIN=http://localhost:3001
   DEVICE_TOKEN_SECRET=<نص عشوائي 32+ حرفًا>
   STORE_COMPANY_ID=10000000-0000-4000-8000-000000000001
   STORE_WHATSAPP_NUMBER=2010xxxxxxxx
   R2_PUBLIC_URL=https://images.example.com
   ```
   `STORE_COMPANY_ID` هو معرّف شركة BIGGEST التي تنشئها الـ migrations — اتركه كما هو.
5. **للنشر (إنتاج):**
   ```powershell
   cd apps\api
   pnpm exec wrangler secret put SUPABASE_SECRET_KEY
   pnpm exec wrangler secret put DEVICE_TOKEN_SECRET
   pnpm exec wrangler secret put SUPABASE_URL
   pnpm exec wrangler secret put STORE_COMPANY_ID
   pnpm exec wrangler deploy
   ```
   سيعطيك رابطًا مثل `https://retail-suite-api.<حسابك>.workers.dev` — ضعه في `NEXT_PUBLIC_API_URL` للوحة والمتجر، وضع رابطي اللوحة والمتجر في `ADMIN_ORIGIN` و`STORE_ORIGIN`.

---

## 4) التشغيل المحلي

كل أمر في نافذة PowerShell منفصلة من مجلد المشروع:

```powershell
pnpm dev:api     # http://127.0.0.1:8787  (يجب أن يعمل أولًا)
pnpm dev:admin   # http://localhost:3000  ← لوحة الإدارة
pnpm dev:store   # http://localhost:3001  ← المتجر
```

افحص الـ API: افتح **http://127.0.0.1:8787/v1/health**. كل البنود يجب أن تكون `ok: true` (نوع المفتاح، الشركة، سياسة المخزون، إعدادات المتجر، الموديلات). أي بند فاشل يشرح السبب بالعربية.

ثم سجّل الدخول للوحة بأحد حسابات الجدول أعلاه.

---

## 5) النشر على الإنترنت (ملخص)

- **المتجر واللوحة (Next.js):** Vercel أو Cloudflare Pages. أضف نفس متغيرات `.env.local` في إعدادات المشروع (Environment Variables). في الإنتاج `NEXT_PUBLIC_STORE_URL` إلزامي وبـ HTTPS.
- نفس القاعدة على `NEXT_PUBLIC_API_URL`: لو حطيته `http://` في بناء إنتاجي، المتجر بيتجاهله ويعتمد على مساره الافتراضي، والبناء بيفشل على `/_not-found` برسالة مش بتذكر السبب. خلّيه `https://` دايمًا.
- **الـ API:** `wrangler deploy` كما في الخطوة 3.
- بعد النشر: Supabase ← **Authentication ← URL Configuration** وأضف رابط اللوحة في Site URL/Redirect URLs.
- راجع `docs/GO-LIVE-CHECKLIST.md` قبل فتح المتجر للعملاء.

---

## 6) أول استخدام للوحة الإدارة

1. **إعدادات المتجر:** الهوية والشعار، الصفحة الرئيسية، التواصل، الفروع، السياسات، SEO، الألوان، التسويق. قائمة «جاهزية المتجر» أعلى الصفحة تخبرك بما ينقص.
2. **المنتجات:** الموديلات ← إضافة، أو **استيراد منتج من رابط** (إعدادات المتجر ← الكتالوج) كمسودة مع إقرار حقك في الاستخدام. لا يُنشر شيء تلقائيًا.
3. **الحوكمة:** الموافقات والصلاحيات (مصفوفة الأدوار + مستوى كل عملية حساسة)، الموظفون والحضور (ورديات، جداول، ألوان ونقاط، غياب، إغلاق شهر، تقرير)، إعدادات النظام المتقدمة (سجل الإعدادات، سياسة مخزون المتجر، مفاتيح الطوارئ، **تسجيل أجهزة الفروع**).

---

## 7) برنامج الفرع (جهاز الكاشير)

1. من لوحة الإدارة ← إعدادات النظام المتقدمة ← **أجهزة الفروع** ← أدخل معرف جهاز (مثل `pos-cairo-01`) واختر الفرع ← **تسجيل**. سيظهر **رمز الجهاز مرة واحدة فقط** — انسخه.
2. على جهاز التطوير: `pnpm --filter @suite/branch-agent package:win` ينتج ملف التثبيت `Setup … .exe` داخل `apps/branch-agent/release`. ثبّته على جهاز الكاشير (يسمح باختيار مكان التثبيت).
3. **أول تشغيل:** من أيقونة البرنامج بجوار الساعة ← **إعدادات البرنامج (للمسؤول)**:
   - أنشئ **رمز المسؤول** (6 خانات فأكثر).
   - **مكان حفظ البيانات** و**مكان النسخ الاحتياطية** (يمكن اختيار قرص آخر).
   - **رابط الـ API** (عنوان Worker)، **معرّف الجهاز** و**رمز الجهاز** من الخطوة 1، **معرّف الفرع** و**معرّف موقع مخزون الفرع** (انسخهما من Supabase ← Table Editor ← `branches` / `locations`)، **مفتاح تشفير النسخ**.
   - **حفظ وإعادة تشغيل**.
4. لا حاجة لأي ملف `.env` على جهاز الكاشير: الإعدادات تُحفظ في `C:\ProgramData\BIGGEST\Branch\branch-settings.json`. لا يمكن لغير المسؤول (بدون الرمز) فتحها أو تغييرها. عند تغيير مكان البيانات انسخ ملف `branch.sqlite` للمكان الجديد.
5. العمل دون إنترنت: البيع يُسجَّل محليًا ويُرسَل تلقائيًا عند عودة الاتصال.
6. **فتح فرع جديد بدون إنترنت نهائيًا:** جهاز متصل يصدّر حزمة (هوية الفرع، رمز الجهاز، الأصناف، الأسعار، العملاء، المخزون) على فلاشة، والجهاز الجديد يستوردها من شاشة الإعدادات ويفتح وردية ويبيع فورًا. الحزمة ما فيهاش كلمة سر موظف ولا جلسة: كل واحد بيدخل بحسابه.
7. **خدمة الفرع كبرنامج مستقل:** نفس الخدمة المحلية على `127.0.0.1:4317` تُبنى كملف تثبيت منفصل:
   ```powershell
   pnpm --filter @suite/branch-agent package:service
   ```
   الناتج `Retail.Suite.Branch.Service.Setup.<version>.exe` داخل `apps/branch-agent/release-standalone`. التثبيت ما بيغيّرش برنامج الفرع: الكاشير بيفضل يشغّل نسخته الخاصة من نفس الخدمة، والنسختان بيقروا نفس قاعدة البيانات ونفس ملف الإعدادات.

---

## 8) برنامج السيرفر المحلي (النسخ الاحتياطي)

**ما يحتاجه الجهاز:** PostgreSQL مثبّت محليًا (قاعدة المرآة التي تريد نسخها) وأداة `pg_dump` (تأتي معه، مثل `C:\Program Files\PostgreSQL\17\bin\pg_dump.exe`).

```powershell
pnpm --filter @suite/server-agent build
cd apps\server-agent
node dist\index.js
```

ثم افتح **http://127.0.0.1:4399** — واجهة البرنامج:
- أول مرة: اختر **كلمة مرور المسؤول** (8 أحرف فأكثر).
- **الحالة:** اتصال القاعدة، pg_dump، المساحة الحرة، مكان البيانات.
- **النسخ الاحتياطية:** نسخة الآن (يومية/أسبوعية/شهرية)، قائمة النسخ، **تحقق** من سلامة نسخة.
- **الإعدادات:** مكان حفظ البيانات ومكان النسخ، المنفذ، رابط القاعدة (مع زر اختبار الاتصال)، مسار pg_dump، **توليد مفتاح تشفير ورمز API عشوائيين**، عدد النسخ المحفوظة وجداول التشغيل، تغيير كلمة المرور، **إعادة التشغيل**.
- **السجل:** آخر الأحداث والأخطاء.

الإعدادات تُحفظ في `C:\ProgramData\BIGGEST\server-agent\server-config.json` (خارج مجلد البرنامج، فلا تضيع بالتحديث) وتسري بعد إعادة التشغيل. **احفظ مفتاح التشفير في مكان آمن: بدونه لا تُفتح النسخ.**

**تشغيله تلقائيًا مع Windows:** ملف التثبيت (`Retail.Suite.Local.Server.Setup.<version>.exe` من الإصدارات) بيسجّل مهمتين في Task Scheduler بنفسه: مهمة SYSTEM عند بدء تشغيل الويندوز تشغّل البرنامج في الخلفية بدون نافذة، ومهمة مراقبة كل دقيقتين بترجّعه لو وقف. إلغاء التثبيت بيشيل المهمتين ومجلد البرنامج. لو بتشغّله من المصدر بدل المثبّت، سجّل `node dist\index.js` عند بدء التشغيل بنفسك أو بأداة NSSM. الواجهة تعمل على `127.0.0.1` فقط (من نفس الجهاز).

---

## 9) الاختبارات — ماذا تفعل بها؟

```powershell
pnpm install
pnpm build        # يبني كل التطبيقات
pnpm lint         # فحص الأنواع TypeScript
pnpm test         # اختبارات الوحدات (vitest)
pnpm test:db      # اختبارات قاعدة البيانات (تحتاج PostgreSQL محلي، اقرأ supabase/tests/README.md)
pnpm verify:release
```

**ملفات `supabase/tests/*.sql` لا تُنسخ إلى Supabase.** هي اختبارات يشغّلها `pnpm test:db` على قاعدة PostgreSQL محلية مؤقتة. الأكواد التي تضعها في Supabase هي: `supabase/migrations` (أو الملف المجمّع `supabase/dist/all-migrations.sql`) ثم اختياريًا `supabase/seed/demo.sql`.

---

## 10) حل المشاكل الشائعة

| المشكلة | السبب والحل |
|---|---|
| المتجر 503 / `/v1/store/catalog` | افتح `http://127.0.0.1:8787/v1/health` وانظر البند الفاشل. |
| `permission denied for table …` في الـ API | (1) المفتاح في `SUPABASE_SECRET_KEY` ليس السري (انظر `supabase_key_type` في `/v1/health`)، أو (2) أُعيد إنشاء schema public فضاعت الصلاحيات: طبّق `supabase/migrations/0026_service_role_grants_and_auth_repair.sql`. |
| تسجيل الدخول للوحة يعطي 500 من `auth/v1/token` | لو الحساب ديمو: شغّل `supabase/seed/demo-auth-repair.sql` (يصلح الهويات المفقودة ويعيد كلمة مرور الديمو). أعمدة token الفارغة تُصلح تلقائيًا بالـ migration 0026. لو استمر: `pnpm seed:demo:users` (ينشئ الحسابات عبر Admin API)، ثم راجع Dashboard → Logs → Auth. |
| `INSUFFICIENT_STOCK` أثناء `demo.sql` | كان بسبب رصيد المخزن؛ أُصلح في هذا الإصدار. أعد توليد الملف `pnpm seed:demo:generate` واستخدم الجديد. |
| `column ... is ambiguous` في الطلبات | أُصلح في Migration 0024. |
| لوحة الإدارة تظهر CORS | تأكد أن `ADMIN_ORIGIN` في الـ API = رابط اللوحة بالضبط (بلا `/` أخيرة). |
| الصور لا تظهر | تأكد من `R2_PUBLIC_URL` وأن الـ bucket عليه Public access. صور العينات تأتي من `/demo-media` داخل المتجر ولا تحتاج R2. |

---

## 11) حدود معروفة (بصراحة)

- الـ RPCs القديمة (قبل Migration 0021) ما زالت تتحقق من الدور مباشرة؛ الجديدة فقط تستخدم مصفوفة الصلاحيات القابلة للتعديل.
- تقارير المبيعات تعمل على آخر 1000 فاتورة محمّلة.
- الدفع الإلكتروني والشحن غير مربوطين بمزوّد (الطلب يُتابَع عبر واتساب).
- Electron وCloudflare وNext build لم تُجرَّب في بيئة المراجعة — شغّل الخطوة 9 وأرسل لي أي خطأ يظهر.
<!-- auto-deploy test 1796811293 -->

## Deployment

Two Vercel projects on the same account serve this repository: `biggest-admin` (root `apps/admin`) and `biggest-store` (root `apps/store`). Neither is linked to the repository, so a push to `main` deploys nothing: each release is one deliberate `vercel deploy --prod` per project, run from the release commit. The API is a Cloudflare Worker deployed with `wrangler deploy` from `apps/api`, and the database is applied by hand, migration by migration, by whoever holds the DDL credential.

---

## Docs index

| File | What it answers |
|---|---|
| `docs/ARCHITECTURE.md` | the pieces and how data moves between them |
| `docs/DEPLOYMENT.md` | how each piece is deployed |
| `docs/MIGRATIONS.md` | migration numbering, who owns which range, and the rules a migration must follow |
| `docs/OPERATIONS-AND-GUARDS.md` | the branch event pipeline, and every guard on money, stock and returns |
| `docs/ROLES-AND-PERMISSIONS.md` | the eight roles, what the database lets each one read and do, and what each console screen is worth |
| `docs/SETTINGS-CATALOGUE.md` | every setting, and what actually reads it |
| `docs/TILL-SETTINGS-CONTRACT.md` | the three settings the till enforces, with their keys, types and defaults |
| `docs/KNOWN-LIMITS.md` | what has been proved, what has only been read, and the three things that cannot be proved from this repository |
| `docs/DESIGN-SYSTEM.md` | the console's visual language: spacing, type, colour, components |
| `docs/PRODUCT-MODULES.md` | the product and inventory modules and what each one owns |
| `docs/STOREFRONT-CONTENT-MANAGEMENT.md` | how the storefront's content and images are edited |
| `docs/ADMIN-SUPABASE-SETUP.md` | standing up the Supabase project and the admin's environment |
| `docs/GO-LIVE-CHECKLIST.md` | what to check before this goes in front of a customer |
| `docs/ORIGINAL-REQUIREMENTS.md` | the original requirement list, with the state of each item |
| `docs/CHANGELOG-2.9.md` | what changed in 2.9 |
| `docs/CHANGELOG-2.9.2.md` | the till: three screen-audit fixes |
| `docs/CHANGELOG-2.9.3.md` | the till: offline provisioning, staff sign-in, and the program taken whole from the branch side |
| `docs/CHANGELOG-2.9.4.md` | the till: the smoke fixture matches the real catalogue permission, and the release carries its version |
| `docs/CHANGELOG-SERVER-2.5.7.md` | the local server: the replica stops firing the cloud's triggers |
| `docs/CHANGELOG-SERVER-2.5.8.md` | the local server: the full replica, the pruned-window guard, and machine-wide autostart |
| `docs/WINDOWS-DEVELOPMENT-TROUBLESHOOTING.md` | building the Windows programs locally |
| `docs/WINDOWS-WISHLIST-AND-SERVER-HEALTH.md` | the wishlist program and the local server's health page |

Start with `docs/ARCHITECTURE.md`, then `docs/OPERATIONS-AND-GUARDS.md` if you are touching money, stock or returns, and `docs/MIGRATIONS.md` before you write a migration.

### Deployment in one paragraph

Two Vercel projects share one account: `biggest-admin` (root `apps/admin`) and `biggest-store` (root `apps/store`), each deployed deliberately from a release commit - there is no git link, so a push to `main` deploys nothing, and the account allows 100 deployments per day. The API is a Cloudflare Worker named `retail-suite-api` (root `apps/api`), deployed with `wrangler deploy` from `apps/api`; it binds an R2 bucket `PRODUCT_MEDIA` → `biggest-product-media`, a plain variable `APP_ENV`, and a daily cron trigger at 02:20 Cairo. The database is Supabase (PostgreSQL) with the schema and every function in `supabase/migrations/`, applied deliberately rather than on push. Secrets are Worker secrets and Vercel environment variables; this repository names them and never stores their values.
