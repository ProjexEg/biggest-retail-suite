# ملفات supabase/tests — ماذا تفعل بها؟

هذه الملفات **اختبارات تلقائية للمطورين** وليست جزءًا من قاعدة بيانات مشروعك.

- **لا تشغّلها على Supabase ولا تلصقها في SQL Editor.** `00_supabase_stub.sql` ينشئ نسخة وهمية من مخطط `auth` وقد يفسد مشروعك الحقيقي.
- تُشغَّل كلها بأمر واحد على PostgreSQL محلي مؤقت (يُنشأ ويُحذف تلقائيًا):

```powershell
$env:PGHOST="127.0.0.1"; $env:PGPORT="5432"; $env:PGUSER="postgres"; $env:PGPASSWORD="كلمة_مرورك"
pnpm test:db
```

الأمر يطبّق كل migrations، يشغّل اختبارات الحوكمة والحضور والكتالوج، يحمّل البيانات التجريبية، ثم يتحقق أن المتجر (service_role) يقرأ كل ما يحتاجه. النجاح = السطر `✓ N database assertions passed`.
أكواد قاعدة البيانات الفعلية التي تضعها في Supabase هي **`supabase/migrations`** (ثم اختياريًا `supabase/seed/demo.sql`) فقط.
