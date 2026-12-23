# نسخة احتياطية لقاعدة البيانات

القاعدة دلوقتي من غير أي نسخة غير الدورة دي. Supabase Free مفيهاش نسخ تلقائي، وآخر dump اتعمل بالإيد ضاع.

## إيه اللي بيحصل

| الملف | بيعمل إيه |
| --- | --- |
| `backup.mjs` | `pg_dump -Fc` لكل الـschemas (public + auth) + ضغط + تسمية بتاريخ القاهرة `YYYY-MM-DD.dump`، ويسجّل عدد الفواتير/المرتجعات/الورديات/حركات المخزون/العملاء/الحسابات في `YYYY-MM-DD.json`، ويرفع الملف + الـchecksum + السجل على R2 تحت `backups/biggest/` |
| `verify.mjs` | يتأكد إن آخر نسخة موجودة، وحجمها معقول، وعمرها داخل الحد، وأول بايتاتها `PGDMP`، وإن السجل بيوصف نفس الحجم |
| `restore.mjs` | `pg_restore --exit-on-error` على قاعدة **فاضية**، وبعدين يقارن أعداد الجداول بسجل النسخة |
| `s3.mjs` | عميل S3 صغير لـR2 بـSigV4، بدون أي مكتبة خارجية |

## الـworkflows

- `db-backup.yml`: كل يوم أحد ٠٢:٠٠ UTC (+ تشغيل يدوي)، وبيتحقق من النسخة بعد رفعها فورًا.
- `db-backup-verify.yml`: كل يوم ٠٣:٠٠ UTC، ولو الفحص فشل بيفتح issue (أو يعلّق على المفتوح) ويفشل الـrun.

## الـsecrets المطلوبة

| الاسم | إيه هو |
| --- | --- |
| `SUPABASE_DB_URL` | رابط قاعدة الإنتاج (قراءة على كل الـschemas) |
| `R2_ENDPOINT` | `https://<account-id>.r2.cloudflarestorage.com` |
| `R2_BUCKET` | باكت **خاص** للنسخ، مالوش رابط عام |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | توكن R2 مقصور على الباكت ده (قراءة وكتابة) |

**مهم:** مينفعش تتحط النسخ في باكت الصور (`7aret-el-yahood`) لأنه باكت عام بيتقدّم منه صور المنتجات والمتاجر — أي dump فيه أسماء وتليفونات العملاء هيكون متاح لأي حد عنده الرابط.

## تشغيل الدورة كاملة محليًا (من غير أي لمس للإنتاج)

```bash
# 1) نسخة من قاعدة محلية (ساندبوكس) — PG_DUMP لازم يكون 17
DATABASE_URL=postgresql://postgres@localhost:5434/prod_full \
BACKUP_DIR=/tmp/bk OUT_DIR=/tmp/bkwork PG_DUMP=/path/to/pg17/bin/pg_dump \
node scripts/backup/backup.mjs

# 2) استرجاع على قاعدة فاضية (سيرفر 17) ومقارنة الأرقام
TARGET_DATABASE_URL=postgresql://postgres@localhost:5435/restore17 \
PG_RESTORE=/path/to/pg17/bin/pg_restore \
node scripts/backup/restore.mjs --dump /tmp/bk/2026-12-22.dump --manifest /tmp/bk/2026-12-22.json

# 3) فحص آخر نسخة على R2
R2_ENDPOINT=... R2_BUCKET=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... \
node scripts/backup/verify.mjs
```

`pg_dump` لازم يكون **17** لأن سيرفر الإنتاج 17.12، و`pg_dump` بيرفض سيرفر أحدث منه.
