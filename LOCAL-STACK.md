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

## سيرفر الفرع (`apps/server-agent`)

السيرفر ده هو اللي بيخلي الفرع يشتغل على شبكة المحل من غير إنترنت، وهو كمان اللي بيعمل النسخ
الاحتياطي والاسترجاع.

```bash
pnpm --filter @suite/server-agent build
SERVER_CONFIG_DIR=/tmp/servercfg \
LOCAL_DATABASE_URL=postgres://postgres@127.0.0.1:54322/postgres \
SERVER_AGENT_PORT=4399 SERVER_API_TOKEN=<32 حرف على الأقل> \
BACKUP_ENCRYPTION_KEY=<32 حرف على الأقل> PG_DUMP_PATH=<pg bin>/pg_dump \
LAN_SYNC=1 node apps/server-agent/dist/index.js
```

- **`LAN_SYNC=1` شرط** لأول بناء (bootstrap) لبرنامج الفرع: من غيره مسارات `/v1/lan/sync/*` مش
  متوصّلة، والتل بياخد `HTTP 404` وشاشته بتقول «أول دخول يحتاج إنترنت» — وده يقرا كعطل شبكة
  مش كإعداد ناقص. السيرفر بقى يقول السبب عند التشغيل، ويرجّعه في `/health` (`lanSync.warning`)،
  ويحطه في `setupIssues` اللي صفحة الإدارة بتقراها، لما `LOCAL_DATABASE_URL` مضبوط و`LAN_SYNC`
  مش مفعّل.
- الجهاز لازم يتسجل قبل ما يعمل bootstrap: `POST /v1/lan/devices/register` بـ`{deviceId, token, branchId, name}` وهيدر `x-server-token`.
- النسخ بتقع في `SERVER_BACKUP_DIR` بصيغة `<kind>-<ts>.dump.gz.enc`، و`POST /admin/backup/verify` بيتأكد إن الأرشيف بيفك و`pg_restore` بيقراه.
- الاسترجاع محمي: محتاج `targetUrl`، واسم قاعدة البيانات حرفيًا في `confirm`، و`allowLive: true` لو الهدف هو قاعدة التشغيل؛ وبياخد نسخة أمان `pre-restore` قبل أي كتابة.
- **الاسترجاع والصلاحيات**: النسخة بتتعمل بـ`--no-acl`، فالقاعدة المسترجعة بترجع من غير أي
  صلاحيات على الجداول. الاسترجاع بيعيد منح أدوار المنصة (`anon`/`authenticated`/`service_role`)
  لما تكون موجودة، **ويتأكد** إن القراءة بحساب `authenticated` شغالة — وإلا بيفشل بدل ما يقول «تم».
- **وبيعيد قواعد 0246 كمان**: `--no-acl` بيسيب كل دالة قابلة للتنفيذ بـ`PUBLIC` (ومعناها `anon`،
  مفتاح المتجر). بعد المنح، الاسترجاع بيرجّع الـ44 جملة بتاعة 0246 (revoke من public/anon، grant
  لـauthenticated، الـ37 revoke، وبابين المتجر) وبينادي الدوال الحساسة فعليًا بدور `anon` —
  لو واحدة اتنفذت، الاسترجاع بيفشل. التيست `apps/server-agent/src/restore-acl.test.ts` بيمنع
  القايمة دي إنها تتفرّق عن 0246.

## لو حاجة وقعت

- **المنفذ مشغول**: `./setup-local-stack.sh stop` ثم شغّله تاني.
- **الأدمن بيفتح على شاشة بيضاء**: غالبًا `.env.local` ناقص أو المفتاح غلط — افتح كونسول المتصفح، الخطأ بيقول أي متغير.
- **الـAPI بيرجّع 503 لكل حاجة**: `.dev.vars` ناقص أو `SUPABASE_SECRET_KEY` غلط.
- **برنامج الفرع مش بيفتح على Linux**: محتاج `--no-sandbox` (شغّله من الطرفية).
- **`supabase start` بيفشل**: غالبًا Docker مش شغال، أو المنافذ 54321-54323 محجوزة.
