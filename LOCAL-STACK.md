# تشغيل الستاك كامل على جهاز واحد

كل حاجة تحتاجها لبناء وتشغيل النظام محليًا: قاعدة البيانات، الـAPI، لوحة الإدارة، المتجر، وبرنامج الفرع.
الأوامر دي مكتوبة لـ**Linux/macOS**؛ على Windows استخدم `scripts/start-local-stack.ps1`.

## اللي لازم يكون متسطّب

| الأداة | الإصدار اللي اتبنى عليه | ليه |
| --- | --- | --- |
| Node.js | 22.x | كل التطبيقات (Next 15 وExpress وWorker) |
| pnpm | 10.x | مساحة العمل `pnpm-workspace.yaml` |
| Supabase CLI | أي إصدار حديث | `supabase start` لتشغيل Postgres + Auth محليًا |
| Wrangler | بييجي مع `pnpm install` | بيشغّل الـAPI (Cloudflare Worker) محليًا |

```bash
corepack enable && pnpm install
```

## المنافذ

| الخدمة | المنفذ | الأمر |
| --- | --- | --- |
| Supabase API | 54321 | `supabase start` |
| Postgres | 54322 | (نفس الأمر) |
| Supabase Studio | 54323 | (نفس الأمر) |
| الـAPI (Worker) | 8787 | `pnpm dev:api` |
| لوحة الإدارة | 3000 | `pnpm dev:admin` |
| المتجر | 3001 | `pnpm dev:store` |
| برنامج الفرع | 4317 | `pnpm dev:branch` |
| سيرفر الفرع (LAN) | 4399 | `pnpm dev:server` |

## الملفات اللي لازم تتظبط قبل التشغيل

| الملف | إيه اللي فيه | مهم |
| --- | --- | --- |
| `apps/admin/.env.local` | `NEXT_PUBLIC_SUPABASE_URL` + **publishable** key + `NEXT_PUBLIC_API_URL` | **ممنوع** `service_role` أو `sb_secret_` هنا — المفتاح ده بيوصل للمتصفح |
| `apps/store/.env.local` | `NEXT_PUBLIC_API_URL` + `NEXT_PUBLIC_STORE_URL` | قيم عامة بس |
| `apps/api/.dev.vars` | `SUPABASE_URL` + `SUPABASE_SECRET_KEY` + `DEVICE_TOKEN_SECRET` + `R2_PUBLIC_URL` | **سري**: المفتاح ده عمره ما يخرج من جهازك |
| `.env` (الجذر) | إعدادات برنامج الفرع وسيرفر الفرع | مش بيظبط الأدمن ولا المتجر ولا الـWorker |

`supabase start` بيطبع الـURL والمفاتيح المحلية. الـpublishable key المحلي بيبدأ بـ`sb_publishable_`،
والـsecret بيبدأ بـ`sb_secret_` — الأول للأدمن والمتجر، والتاني للـ`.dev.vars` بس.

## أمر واحد

```bash
./setup-local-stack.sh          # بيبني ويشغّل: supabase + API + admin + store
./setup-local-stack.sh --with-agents   # ومعاهم برنامج الفرع وسيرفر الفرع
./setup-local-stack.sh stop     # بيقفل اللي اتفتح
```

السكربت بيفضّي المنافذ الأول (أي عملية قديمة على 3000/3001/8787/4317/4399 بتتقفل)، وبيبني
الأدمن والمتجر بـ`build` مش `dev` — **`next dev` بياكل رام** ويخلي الجهاز يتلخبط لما يكون فيه
أكتر من خدمة شغالة. اللوجات في `.local-stack/logs/`.

لو `.dev.vars` لسه فيه `REPLACE_ME`، السكربت بيوقف الـAPI ويقول لك تظبطه — لأن الـAPI من غير
مفتاح سري بيشتغل ويوقع كل طلب بهدوء.

## قاعدة البيانات

```bash
supabase db reset        # ميجريشنز الشجرة + بيانات العرض من supabase/seed/demo.sql
node scripts/test-db.mjs # كل الميجريشنز + الاختبارات على قاعدة مؤقتة (مش على قاعدة الشغل)
node scripts/verify-release.mjs  # فحص الإصدار: تسلسل الميجريشنز، الملفات، الأسرار
```

`test-db` محتاج Postgres تشتغل عليه:

```bash
PGHOST=127.0.0.1 PGPORT=54322 PGUSER=postgres node scripts/test-db.mjs
```

**متوجهوش أبدًا على مشروع Supabase حقيقي** — السكربت بيعمل قاعدة بنفسه وبيمسحها في الآخر.

## لو حاجة وقعت

- **المنفذ مشغول**: `./setup-local-stack.sh stop` ثم شغّله تاني.
- **الأدمن بيفتح على شاشة بيضاء**: غالبًا `.env.local` ناقص أو المفتاح غلط — افتح كونسول المتصفح، الخطأ بيقول أي متغير.
- **الـAPI بيرجّع 503 لكل حاجة**: `.dev.vars` ناقص أو `SUPABASE_SECRET_KEY` غلط.
- **برنامج الفرع مش بيفتح على Linux**: محتاج `--no-sandbox` (شغّله من الطرفية).
- **`supabase start` بيفشل**: غالبًا Docker مش شغال، أو المنافذ 54321-54323 محجوزة.
