# Go-live checklist

- [ ] Supabase production project, migrations, RLS and auth tested.
- [ ] Company/branches/users/roles and device enrollment completed.
- [ ] Backup restore drill completed from a different physical disk.
- [ ] Offline test: disconnect network for a full shift, sell/return/close shift, reconnect, retry duplicate batch and verify exactly-once effect.
- [ ] Offline quota tested for last-unit inventory across branches.
- [ ] Transfer dispatch/partial receipt/shortage/overage/cancel tested.
- [ ] Printer profile calibrated on each physical printer; Arabic shaping, 58/80mm width, QR and Code128 scanner readback tested.
- [ ] Returns and exchanges linked to original invoice and ledger reversals.
- [ ] Attendance clock drift and monthly correction permission tested.
- [ ] Sensitive settings permission grant is one-use and expires server-side.
- [ ] Store order idempotency, WhatsApp handoff, stock reservation expiry and campaign attribution tested.
- [ ] ETA requirements confirmed directly with Egyptian Tax Authority/accountant; connector approved before enabling tax receipt workflow.
- [ ] Meta Pixel events validated in Meta test events; no false Purchase event before confirmed sale.
- [ ] Security review, dependency scan, E2E, load, accessibility and mobile device testing passed.


## النسخ الاحتياطي (v2.9)
- [ ] ضبط `BACKUP_REPORT_TOKEN` في الـ API (Worker secret) ونفس القيمة + رابط الـ API في إعدادات السيرفر المحلي، ثم تشغيل نسخة يدوية والتأكد من ظهورها في «النسخ الاحتياطي للسيرفر المحلي».
- [ ] ضبط «مكان النسخة الخارجية» على قرص خارجي أو مجلد مزامَن.
- [ ] تجربة استعادة (فحص ثم استعادة كاملة) في قاعدة بيانات فارغة قبل الاعتماد على النظام، وحفظ مفتاح التشفير في مكان آمن منفصل.
