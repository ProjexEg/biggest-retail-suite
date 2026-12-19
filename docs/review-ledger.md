# مراجعة المشروع ملف ملف — سجل التقدم

المراجعة بتتم بترتيب المخاطرة: الفلوس والداتا الأول (برنامج الفرع + قاعدة البيانات)، وبعدهم الـAPI والمتجر، وبعدهم الأدمن.
كل ملف في السجل ده حالته مكتوبة. الملفات اللي مالهاش سطر «اتراجع» **لسه ما اتقريتش**، والسجل ما بيدّعيش تغطية مش موجودة.

الطريقة: كل ملف بيتقري كامل، والملاحظات بتتكتب هنا بالدليل (اسم الدالة/السطر + السلوك). أي عيب بيتصلح على `release-dec18` في كوميت منفصل، والكوميت بيترجع هنا.

**الإجمالي: 671 سطر في السجل / 670 ملف في الشجرة — اتراجع كامل: 36 ملف · جزئي: 3 ملفات · خارج المراجعة سطر بسطر: 2 (مكتبة QR وملف SQLite ثنائي) · فاضل: 630 ملف.**

> تصحيح (19 ديسمبر، 12:10): الرقم اللي كان مكتوب هنا قبل كده («100 ملف اتراجع كامل / 567 فاضل») مكانش مطابق لسطور الجدول — العدّ الصح من السجل نفسه هو 30 كامل. الرقم القديم كان متوارث في الهيدر من غير ما يتحسب من الصفوف.

## برنامج الفرع — الفلوس والمخزون والورديات

62 ملف / 14,675 سطر — اتراجع 1.

| الملف | سطور | الحالة |
|---|---:|---|
| `apps/branch-agent/ui/vendor/qrcode-generator.js` | 2297 | ⛔ مكتبة خارجية — مش مراجعة سطر بسطر، بتتراجع كصندوق أسود (بتولّد QR محليًا) |
| `apps/branch-agent/src/server.ts` | 2142 | ✅ اتراجع كامل — عيبين اتصلحوا (مصاريف الوردية، وصلاحية `sales.create`) وملاحظتين مسجلين تحت |
| `apps/branch-agent/ui/office.js` | 1968 | 🟡 جزئي — كل مسارات الكتابة (٦ أزرار) اتراجعت واتصلحت: بقت تقرا السطر بعد النداء؛ قراءة الشاشات الباقية لسه |
| `apps/branch-agent/ui/index.html` | 1050 | 🟡 جزئي — مسارات الكتابة كلها اتراجعت: الاستلام/المرتجع/الجرد بقوا يقروا الرف بعد المستند؛ باقي الشاشة (الرسم والاختصارات) لسه |
| `apps/branch-agent/ui/parity.js` | 639 | ✅ اتراجع كامل — ٤ مسارات كتابة اتصلحت (إنشاء/تعديل/حذف منتج، استلام، مرتجع مورد، جرد) بقت تقرا الصف/الرف بعد النداء |
| `apps/branch-agent/main.cjs` | 582 | ✅ اتراجع كامل — **عيب كبير اتصلح**: قايمة المسارات المسموحة (allow-list) مكانت فيهاش مسارات الكتالوج خالص (شاشة «المنتجات والصور» كانت ميتة في البرنامج المثبّت) ولا `return` التحويل ولا `/v1/settings/state`. حماية جديدة: `local-allowlist.test.ts` بيمنع تكرارها |
| `apps/branch-agent/src/sync.ts` | 485 | ✅ اتراجع كامل — العيب اللي فيه كان في الـAPI مش هنا (اتصلح) |
| `apps/branch-agent/scripts/smoke.cjs` | 466 | ✅ اتراجع كامل — سليم، وبيتشغل فعليًا في CI (workflow الويندوز بيفتح كل شاشة على البيلد). **ملاحظة**: شاشة «المنتجات والصور» مش في قايمة الشاشات اللي بيفتحها لأنها محتاجة إنترنت، وده اللي خلّى عيب المسارات المسموحة يعدي — الحماية دلوقتي `local-allowlist.test.ts` |
| `apps/branch-agent/ui/receipt.js` | 317 | ✅ اتراجع كامل — عيب واحد اتصلح: تقرير الوردية المطبوع مكانش بيعرض مصاريف المكتب فسطوره ما كانتش بتجمع للفرق |
| `apps/branch-agent/src/sales.ts` | 310 | ✅ اتراجع كامل — العيب الوحيد اتصلح (سقف الحصة في المرتجع) |
| `apps/branch-agent/src/sales-return-quota.test.ts` | 96 | ✅ جديد — ٤ تيستات تحمي السقف |
| `apps/branch-agent/src/staff-auth.ts` | 298 | ✅ اتراجع كامل — عيب BRANCH_NOT_SET اتصلح |
| `apps/branch-agent/src/mirror.ts` | 296 | ✅ اتراجع كامل — سليم، ومفيش مسار بيعلّم شغل تم من غير تأكيد |
| `apps/branch-agent/src/printer.ts` | 272 | ✅ اتراجع كامل — سليم (الحالة بتتسأل من الطابعة، والقطع بيتقال مش بيتخفي) |
| `apps/branch-agent/src/bootstrap.ts` | 249 | ✅ اتراجع كامل — سليم (ملاحظة صغيرة مسجّلة) |
| `apps/branch-agent/src/db.ts` | 210 | ✅ اتراجع كامل — سليم |
| `apps/branch-agent/ui/prints.js` | 190 | ✅ اتراجع كامل — سليم (A4 واحد لكل المستندات، كل قيمة مهرّبة) |
| `apps/branch-agent/src/media.ts` | 174 | ✅ اتراجع كامل — سليم (سقف وإخلاء LRU، مساحة القرص، حدود الحجم) |
| `apps/branch-agent/src/bootstrap.test.ts` | 155 | ✅ اتراجع كامل — ٨ تيستات: تحميل فوق السقوف القديمة (2000/3000/10000/20000) متحقّق وكامل · استكمال بعد انقطاع الشبكة من غير تكرار صفوف ولا إعادة start · عدم تطابق العدّاد بيلغي التقدم · cursor واقف بيفشل بـ`BOOTSTRAP_CURSOR_STALLED` بدل لف لا نهائي · صفحات الحصص بتخصم المبيعات اللي لسه ما اترفعتش · إعادة البناء بتحافظ على `on_hand` بتاع الرف وبتحدّث الحصة · سيرفر قديم مش عارف settings/cashboxes مش بيفشّل البناء وبيعلّمهم done · settings وصلت وcashboxes اترفضت مش بيقول إن settings ما وصلتش |
| `apps/branch-agent/src/device.ts` | 144 | ✅ اتراجع كامل — سليم (هوية الجهاز بتتسقط لو الداتابيز اتنقلت لجهاز تاني أو الفرع اتغيّر) |
| `apps/branch-agent/ui/settings.html` | 148 | ✅ اتراجع كامل — **عيبين اتصلحوا**: (١) `supabaseUrl` و`supabaseAnonKey` و**`printerHost`** كانوا في الفورم ومش في الكائن اللي بيتحفظ — يعني محل بطابعة شبكة ما كانش يقدر يكتب عنوان الطابعة أبدًا، والشاشة تقول «تم الحفظ» والملف ما اتغيّرش. (٢) `say()` كانت بتحط النص في `innerHTML` من غير `esc`، والنص فيه مسار ملف بعد التصدير ورسالة الخطأ من الخدمة المحلية. مغطى بـ`src/settings-form.test.ts` (٣ تيستات بيقروا الفورم ويقارنوه بالحقول المحفوظة، فحقل جديد ما ينفعش يتنسي). CSP الصفحة `default-src 'none'` ومفيش موارد خارجية. الـPIN بـscrypt ومش بيتخزن في الشاشة بعد الحفظ. |
| `apps/branch-agent/settings.cjs` | 134 | ✅ اتراجع كامل — سليم. الإعدادات في ProgramData (مش مجلد التثبيت) فالتحديث مش بيمسحها · كتابة ذرّية (tmp + rename) بصلاحية 0600 · `localToken` بيتولّد لو أقصر من ٣٢ بايت · PIN بـscrypt + salt عشوائي + `timingSafeEqual` · تغيير مجلد الداتا مقفول لحد ما `allowDataDirChange` يتفعّل · المنفذ/عرض الورق/الـUUIDs بتترفض بقيم غلط برسالة عربية · `backupKey` أقل من ٣٢ حرف بيترفض · `applyToEnv` بيمسح المتغيّر لما القيمة فاضية (مقصود) |
| `apps/branch-agent/ui/invoice.js` | 134 | ✅ اتراجع كامل — سليم. كل قيمة مهرّبة بـ`esc` · نفس تنسيق التاريخ اللي على الرول (أرقام لاتينية، ١٢ ساعة ص/م) · العرض = سعر المقارنة ناقص سعر البيع، وخصم الكاشير جواه · بلوك الإجماليات بيجمع لنفسه (`before = max(مجموع السطور, الإجمالي)`) فالخصم ما بيطلعش ناقص · اللوجو data-URI مش مسار ملف (الورقة بتتكتب في مجلد مؤقت) · سطر مدة الاسترجاع من نفس إعداد المكتب · على الرول العرض سطر عادي مش نص مشطوب (٩px مشطوب مش مقروء على الحراري) |
| `apps/branch-agent/data/RetailSuite/Branch/branch.sqlite` | 124 | ⬜ لسه |
| `apps/branch-agent/src/backup.ts` | 122 | ✅ اتراجع كامل — سليم (نسخة + تصدير الـoutbox، تشفير اختياري، تقليم بالعمر مع الاحتفاظ بآخر ٣) |
| `apps/branch-agent/src/heartbeat.ts` | 111 | ✅ اتراجع كامل — سليم (بيقول الإعدادات اللي بيتطبقها ومصدرها، والتوكن المرفوض بيتسقط عشان يتسجل من جديد) |
| `apps/branch-agent/src/provision.ts` | 107 | ✅ اتراجع كامل — سليم (الحزمة مش بتاخد هوية الجهاز المُصدِّر، والمخزون بيتحفظ لو الجهاز باع قبل كده) |
| `apps/branch-agent/ui/labels.js` | 104 | ✅ اتراجع كامل — سليم. كل نص مهرّب · مقاس الصفحة من القالب بيتحوّل بـ`Number` فمفيش حقن CSS · QR/باركود بيتولّدوا كصور data-URL محليًا (نافذة الطباعة مالهاش سكربت) · أي فشل في التوليد بيرجع `null` والملصق بيتطبع من غير الصورة بدل ما يفشل · سعر صفر مش بيطبع سطر سعر |
| `apps/branch-agent/src/oplog.ts` | 89 | ✅ اتراجع كامل — سليم (بيتكتب وبيتflush قبل العملية، ودوران الملف) |
| `apps/branch-agent/src/staff-auth.test.ts` | 88 | ⬜ لسه |
| `apps/branch-agent/standalone/main.cjs` | 87 | ✅ اتراجع كامل — **عيب اتصلح**: «إعادة تشغيل الخدمة» من التراي كان بيقتل العملية القديمة ويبدأ جديدة في نفس الضغطة، وهاندلر الخروج بتاع القديمة كان بيفتح رسالة خطأ «توقفت خدمة الفرع» فوق خدمة شغالة. بقى بيتأكد إن العملية اللي خرجت هي الحالية (`child !== proc`) قبل ما يبلّغ. مفيش تيست: ده main process بتاع Electron والـharness مابيشغّلوش — اتأكدت بـ`node --check` وبالقراءة |
| `apps/branch-agent/backup.cjs` | 79 | ⬜ لسه |
| `apps/branch-agent/src/sync-contract.test.ts` | 79 | ⬜ لسه |
| `apps/branch-agent/package.json` | 77 | ⬜ لسه |
| `apps/branch-agent/src/cloud.ts` | 77 | ✅ اتراجع كامل — سليم (توكن المستخدم، أخطاء عربية والأصل في code) |
| `apps/branch-agent/src/mirror-queries.test.ts` | 77 | ⬜ لسه |
| `apps/branch-agent/src/config.ts` | 68 | ✅ اتراجع كامل — سليم |
| `apps/branch-agent/src/quota-branch.test.ts` | 66 | ⬜ لسه |
| `apps/branch-agent/ui/permit.js` | 65 | ✅ اتراجع كامل — سليم. إذن التحويل A4: كل القيم مهرّبة، نفس تنسيق التاريخ واللوجو بتاع الفاتورة، عمود «ملاحظة الاستلام» سايبه فاضي عشان يتكتب بالقلم، وإجمالي القطع محسوب من الأسطر |
| `apps/branch-agent/src/clock.ts` | 58 | ✅ اتراجع كامل — سليم (تصحيح ساعة الجهاز من /health بتاع السيرفر اللي بيتكلم معاه) |
| `apps/branch-agent/installer.nsh` | 55 | ⬜ لسه |
| `apps/branch-agent/scripts/raw-print.ps1` | 51 | ⬜ لسه |
| `apps/branch-agent/scripts/dev.cjs` | 42 | ⬜ لسه |
| `apps/branch-agent/src/backup-checksum.test.ts` | 39 | ⬜ لسه |
| `apps/branch-agent/src/refusal.test.ts` | 37 | ⬜ لسه |
| `apps/branch-agent/src/refusal.ts` | 37 | ✅ اتراجع كامل — سليم (الرفض الدائم بيتشال من حلقة الإعادة) |
| `apps/branch-agent/src/pending-count.test.ts` | 34 | ⬜ لسه |
| `apps/branch-agent/src/shift-identity.test.ts` | 30 | ⬜ لسه |
| `apps/branch-agent/BRANCH-RULES.md` | 28 | ⬜ لسه |
| `apps/branch-agent/scripts/package-win.cjs` | 28 | ⬜ لسه |
| `apps/branch-agent/src/mirror-offline.test.ts` | 27 | ⬜ لسه |
| `apps/branch-agent/ui/icons.js` | 27 | ⬜ لسه |
| `apps/branch-agent/src/provision-cli.ts` | 26 | ⬜ لسه |
| `apps/branch-agent/preload.cjs` | 17 | ✅ اتراجع كامل — سليم. `branchConfig` مجمّد، والطلبات بتمر على `branch:request` في الـmain اللي بيطابقها مع قايمة المسارات المسموحة (`local-allowlist.test.ts` بيحميها) |
| `apps/branch-agent/src/sync-url.ts` | 17 | ✅ اتراجع كامل — سليم (الـprefix صح للسحابة والـLAN) |
| `apps/branch-agent/src/sync-signal.ts` | 15 | ✅ اتراجع كامل — سليم |
| `apps/branch-agent/src/shift-identity.ts` | 13 | ✅ اتراجع كامل — سليم |
| `apps/branch-agent/preload-settings.cjs` | 12 | ✅ اتراجع كامل — سليم. جسر الإعدادات كله `invoke` ومجمّد بـ`Object.freeze`، ومفيش أي حاجة بتتعرض للصفحة غير الدوال السبعة |
| `apps/branch-agent/cloud.config.json` | 5 | ⬜ لسه |
| `apps/branch-agent/ui/brand-logo.js` | 4 | ⬜ لسه |
| `apps/branch-agent/assets/fonts/fonts.css` | 3 | ⬜ لسه |
| `apps/branch-agent/ui/vendor/jsbarcode.all.min.js` | 2 | ⬜ لسه |
| `apps/branch-agent/tsconfig.json` | 1 | ⬜ لسه |

### `main.cjs` — القايمة اللي كانت بتقفل شاشات كاملة

الـElectron bridge بيرفض أي مسار مش في `isAllowedLocalPath` بـ`LOCAL_ROUTE_NOT_ALLOWED`، والسيرفر المحلي بيخدم المسارات دي عادي — فالمسار الناقص = زرار ميت في البرنامج المثبّت وتيستات السيرفر كلها خضراء.

اللي كان ناقص واتضاف:
- `GET /v1/catalog/models` و`GET /v1/catalog/models/:id` — شاشة «المنتجات والصور» كلها كانت بترجع «المسار المطلوب غير مسموح».
- `POST /v1/catalog/models` و`/save` و`/delete` و`/size-price` و`/images/order` — محرر المنتج والأسعار.
- `POST /v1/cloud/transfers/:id/return` — «إرجاع للمرسل» في شاشة التحويلات.
- `GET /v1/settings/state` — سطر مدة الاستبدال على الإيصال كان بيسقط لـ14 يوم دايمًا.

الحماية: `src/local-allowlist.test.ts` بيقرا القايمة من `main.cjs` وبيستخرج كل نداء محلي من كل الشاشات (مع تفكيك `'/v1/sales/'+id+'/receipt'` والـtemplate literals) ويفشل لو أي مسار مش مسموح. وتيست تاني بيتأكد إن كل جدول بيقراه `fetchMirror` مسموح.

### `office.js` — كل زرار بيغيّر حاجة بقى يقرا السطر بعده

البرنامج كان بيقول «تم» على رد النداء نفسه. دلوقتي: التحويل (اعتماد/إرسال/رفض/إرجاع)، استلام التحويل، حالة الطلب،
طلب الصلاحية، مراجعة الوردية وإغلاقها الإداري، والحضور — كلهم بيعيدوا قراءة الصف وبيقارنوا القيمة اللي المفروض
تتغير. لو ما اتغيرتش الرسالة بتقول الحالة اللي اتلقت فعلًا («حالة التحويل لسه «مسودة»»)، مش «تم».

- القراءة بعد النداء حقيقية: مسارات التحويل والورديات بتعمل `refreshMirror(force)` على السيرفر قبل ما ترجع،
  والطلبات والصلاحيات بتتقرا live من الموقع.
- الحضور مختلف: الحدث بيتكتب على الجهاز الأول، والقايمة دي نسخة الفرع من جدول السيرفر — فالسطر مش بيظهر فيها
  غير بعد الدفع. عشان كده التحقق بيقرا الجهاز كمان (سطر في القايمة، أو الحدث مستني في الـoutbox)، ومش بيقول «تم»
  على ولا واحد فيهم.

### ملاحظات من `server.ts` — مسجّلة، مش متصلحة

1. **`/v1/prints/invoice` و`/v1/prints/record` مش بيمرّوا على سقف إعادة الطبع** (`returns.max_reprints`)، بينما مسارَي الطباعة على الطابعة (`/v1/print/receipt` و`/v1/print/bitmap`) بيمرّوا عليه. يعني كاشير عايز نسخة تانية يقدر ياخدها من مسار فاتورة A4 من غير ما السقف يوقفه. مش فلوس مباشرة (ورق بس)، ومش واضح إن السقف المفروض يشمل فاتورة A4 أصلًا — محتاج قرار من أحمد قبل أي تعديل.
2. **`/v1/sales` بيقبل بيع من غير جلسة موظف خالص** — مفيش `requireStaff`، فالفاتورة بتتسجل بـ `cashier_id` فاضي. البرنامج نفسه مش بيوصل لشاشة البيع غير بعد تسجيل دخول، والخدمة على 127.0.0.1، فالثغرة محلية بالكامل؛ لكن أي عملية محلية على الجهاز تقدر تسجل بيع. سِبته زي ما هو عن قصد: فرض الجلسة على مسار البيع ممكن يوقف الكاونتر لو الجلسة انتهت في نص الشغل، وده قرار محتاج تجربة على جهاز فرع حقيقي.
3. ~~`/v1/backup/snapshot` و`/v1/backup/summary` و`/v1/sync/outbox` من غير حماية~~ — **تصحيح**: التلاتة بيتحموا بتوكن الجهاز `x-branch-token` (middleware عام قبل كل المسارات ما عدا `/health` و`/v1/media`)، و`main.cjs` بيبعته. الملاحظة الأولى كانت غلط، اتصلحت هنا.
4. **سقف إعادة الطبع على مسار A4** — اتصلح بقرار أحمد: `/v1/prints/invoice` بقى بيسأل `reprintCap()` ويرفض بنفس الجملة قبل ما يسجل أي طباعة.
5. **`/v1/sales` من غير جلسة** — اتصلح بقرار أحمد: الكاشير بياخد آخر جلسة نشطة على الجهاز، وجهاز ما سجّلش دخول ولا مرة بيرفض البيع برسالة عربي. مفتاح `sales.create` بيتسأل عن الحساب اللي هيتكتب اسمه، فالاحتياطي مش باب للبيع باسم حد مالوش صلاحية.

## قاعدة البيانات والميجريشنز والسكربتات

370 ملف / 32,892 سطر — اتراجع 0.

| الملف | سطور | الحالة |
|---|---:|---|
**ميجريشنز اتراجعت كاملة (الأحدث الأول):** 0167، 0168، 0169، 0170 (الملفين)، 0171، 0172، 0173، 0174، 0175، 0176، 0177، 0178، 0179، 0182، 0183، 0184، 0185، 0186، 0187، 0188، 0189، 0190، 0191، 0192، 0193، 0194، 0195، 0196، 0197، 0198، 0199، 0200، 0201، 0202، 0203، 0204، 0205، 0206، 0207، 0208، 0209، 0210، 0211، 0212، 0213، 0214، 0215، 0216، 0217، 0218، 0219، 0220، 0221، 0222، 0223، 0224، 0225، 0226، 0227، 0228، 0229، 0230، 0231، 0232، 0233، 0234، 0235، 0236، 0239، 0240، 0241، 0244، 0247، 0248، 0249، 0250، 0251، 0252، 0253، 0254، 0255، 0256، 0257، 0258، 0259، 0260 — كلهم سليمين.

- 0244: إلغاء فاتورة بعد مرتجع كان بيرجّع للعميل مبلغ المرتجع **وكامل الفاتورة** (كان بيدور على المرتجع بـ`reference_type='sale'` والمرتجع بيتسجل بـ`return`/`sales_return`) — مثال 500 فاتورة و250 مرتجع = 750 مرتجع. اتصلح في 0244.
- 0241: بطاقة المخزون كانت بتقرا `inventory_balances` (بتجمع دفتر الحركات كله كل نداء) و`setting_number` لكل صف؛ بقت تقرا `stock_rollup` وتقرا الحد مرة واحدة (286ms → 9ms عند 60 ألف حركة).

- **0266/0267 (من وكيل الداتابيز، بعد diff حرفي بين الحية والشجرة):** سبع دوال كانت الحية فيها أقدم من الشجرة — `request_permission` (حساب فرع كان يقدر يطلب scope على مستوى الشركة = تصعيد صلاحيات)، `next_document_no` (عدّادين لـPURCHASE وSUP فتكرر أرقام المستندات بعد أي restore)، `apply_stock_received` و`console_post_delivery` (نسخة 0250 الأولى)، `seed_company_governance` (من غير مفاتيح الحضور)، و`refuse_stock_transfer` (جسم 0213 قبل 0214). 0266 بتحط أجسام الشجرة حرفيًا، و0267 بترجّع حارس 0222 على `refuse_stock_transfer` (لأن جسم 0214 أقدم من 0222) + تعليق `replica_ack`. **اتأكدت على بناء نضيف (266 ميجريشن):** الخمس علامات موجودة، و`pnpm test:db` 390 تأكيد أخضر.
- **درس اتضاف للطريقة:** أي ميجريشن جاي بيعدّل دالة لازم يتأكد إن جسم الحية مطابق للشجرة **قبلها** — الـdiff الحرفي هو اللي كشف السبع دول، وكلهم كانوا «شجرة سليمة وحية قديمة» أو العكس.
- **0264/0265:** 0264 (من وكيل الداتابيز) بترجّع كتابة الكاشير في `process_branch_outbox` — الدالة كانت اتعادت كتابتها في 0246 من نسخة أقدم بعد ما 0222 صلّحها، فكل بيع جاي من الـoutbox كان من غير كاشير (اتأكدت: على قاعدة مبنية من الميجريشنز بس، `cashier_name` مش موجود في الدالة، وبعد 0264 بقى موجود). و0265 بتغطي آخر 3 دوال بيقروا الدور بحارس غير محمي (`return_stock_transfer`, `guard_server_operator_profile`, `log_server_action`). **درس مهم هنا:** أول محاولة لـ0265 استخدمت نفس `coalesce` بتاع 0263، فكسرت تيست 64 (إنشاء بروفايل `server_operator` من غير حساب مسجّل). الصح له التلاتة: `auth.uid() is not null and coalesce(...) not in (...)` — يعني «حساب مسجّل بلا بروفايل يترفض، والنداء اللي مالوش حساب خالص يفضل زي ما كان» (نفس اللي 0222 عملته في `profiles_privileges_stay_with_managers`). التيست 74 اتوسّع للتلاتة، و`pnpm test:db` 390 تأكيد أخضر.
- **0222 (تتمة):** اتعمل **0263** — بيرجّع حماية `coalesce(current_app_role()::text,'')` على الأربعة اللي فقدوها، وبينتهي بتحقق بيفشل الميجريشن لو أي واحدة من الـ25 رجعت من غير الحماية. و**اتأكدت إن الأربعة مش ثغرة قابلة للاستغلال دلوقتي** (كل واحدة فيها شرط تاني بيرفض الأول: `dispatch_stock_transfer` مش بيلاقي التحويل أصلًا لأن الشركة بتيجي من البروفايل الموقوف، والتلاتة التانية بتنادي `has_permission` اللي بترجع false من غير بروفايل) — فده تحصين مش سد ثغرة مفتوحة. وضفت **تيست قاعدة بيانات** `supabase/tests/74_every_role_guard_survives_a_redefinition.test.sql`: بيسأل `pg_proc` عن الـ25، وبيكسر حساب (يوقف بروفايل) ويطالب `FORBIDDEN` من أربع أبواب. اتأكدت إن التيست بيعض: شلت الحماية من `dispatch_stock_transfer` باليد → التيست لقطها → رجّعت 0263. و`pnpm test:db` كامل: 262 ميجريشن + 368 تأكيد، كله أخضر.
- **0222 — عيب لسه في الشجرة (أمان، مش داتا):** 0222 سدّت ثقب «الحساب الموقوف» بإنها تلف على دوال معيّنة وتستبدل `public.current_app_role() not in (...)` بـ`coalesce(...)`. لكن **ميجريشنز بعدها أعادت تعريف 4 دوال من نسخة أقدم، فالثقب رجع**: `dispatch_stock_transfer` (أعادت 0229 تعريفها، والفحص بقى `public.current_app_role() not in (...)` بدون coalesce)، و`decide_attendance_dispute` و`decide_attendance_leave` و`generate_attendance_absences` (فيهم `::text not in (` بدون coalesce). اتأكدت بالاستعلام من `pg_proc` على قاعدة فيها كل الميجريشنز: 21 دالة منهم عليها الحماية، و4 لأ. النتيجة: حساب موقوف (مفيش profile نشط → `current_app_role()` بترجع null → `null not in (...)` = null → الشرط مش بيتنفذ) بيعدي من الفحص في الأربعة. محتاج ميجريشن تالية.
- **0221 + 0228 — عيب تاني (فلوس، أخطر من الأول): بيع على الكاشير بخصم على صنف عمره ما وصل السحابة.** 0228 بتكتب فاتورة البيع بـ`status='posted'` وبعدين بتصحح `subtotal_minor` و`discount_minor` بـ`update` بعد ما تدخل السطور. و`prevent_posted_sale_mutation` (من 0007، ولسه شغال) بترفض أي تغيير على فاتورة posted غير الحالة → `POSTED_SALE_IS_IMMUTABLE` → الحدث بيتحجر (quarantine) والفاتورة **مبتتكتبش خالص**. التصحيح ده كان بينجح بس لما مالوش حاجة يصححها (بيع بلا خصم، subtotal = total وdiscount = 0). **الدليل المقيس:** سطر بـ100 جنيه عليه خصم 5، مبعوت زي ما الكاشير بيبعته (`unitPriceMinor=9500, discountMinor=500, totalMinor=9500`) → `processed 0 / quarantined 1`, والخطأ `POSTED_SALE_IS_IMMUTABLE`، ومفيش صف في `sales`. نفس البيع من غير خصم بيعدي. والكاشير فعلًا بيبعت الخصم (`office.js:1098` و`sales.ts`). **الإصلاح المتجرب (0262، مستني رقم):** شيل الـ`update` — الخصم مكانه على السطور زي ما 0221 نفسها بتقول، والفاتورة تاخد صافي اللي الكاشير بعته زي أي بيع بلا خصم. بعد الإصلاح: الفاتورة اتسجلت (9500/0/9500)، السطر (10000 خصم 500)، الحدث عدى، وقيد 0221 (`set constraints all immediate`) عدّى كمان.
- **0228 — عيب حقيقي لسه في الشجرة (بنسخة 0246).** قبل ما الفرع يكتب البيع بيسأل الرف: `select coalesce(on_hand,0) into v_on_hand from public.stock_rollup`. و`stock_rollup` صف لكل (مكان، صنف) **اتحرك مرة** على الأقل — فالصنف اللي الفرع ماسكوش ولا مرة ملوش صف خالص، والـ`select` مش بيسطّر حاجة، فـ`v_on_hand` بيفضل `null`. و`null - الكمية < 0` بتساوي `null` مش `true`، فشرط «الرف مكفاش» بيتخطى. النتيجة المقيسة على قاعدة فيها كل الميجريشنز (داخل transaction واترجعت): حصة ١٠٠ موجودة، الفرع مالوش أي رصيد من الصنف، البيع ٣ قطع → البيع اتسجل، الرف بقى **-3**، و`sync_conflicts` **صفر صفوف** — مفيش بلاغ ولا إشعار، وده بالظبط اللي 0228 اتعملت عشانه. وفي حالة مفيش حصة، البلاغ بيتسجل `quota_not_configured` (سبب غلط لرف فاضي). الإصلاح سطر واحد: `coalesce(sum(on_hand),0)` — الـaggregate بيرجّع صف دايمًا فبيبقى ٠ مكان مفيش صف، ونفس الرقم مكان فيه. اتجرب: نفس السيناريو بقى بيكتب `stock_short` بالكمية الصح. **مستني كلمة أحمد على رقم 0261 قبل ما الميجريشن تدخل الشجرة** (الملف جاهز ومتجرب). 0230 فيها نفس القراءة بس آمنة لأنها بتعمل `coalesce(on_hand,0)` عند الاستخدام.
- 0217 (`admin_product_sales`): تقرير «المنتج باع إيه وفين وبكام». توزيع خصم الفاتورة على السطور بنسبة قيمة كل سطر مع توزيع الباقي (أكبر-باقي) — مجموع الأنصبة = مال الفاتورة بالظبط، ومفيش بيزة ضايعة. اتأكدت إن مسار الكاشير بعد 0262 بيطلع نفس التوزيع طبيعي (subtotal = الصافي، والخصم على السطور، فوزن السطر = صافي السطر). الدالة **مش** `security definer` فبتشتغل بصلاحية المستخدم وRLS شغال عليها، والفرع بيتفرض على غير الأدمن. سليمة.
- 0218: شيل 7 أعمدة مفيش حد بيقراها. أكدت بالبحث في الكود كله (`apps`/`scripts`/`packages`/`supabase`) إن مفيش أي قارئ ليها، والدليل الأقوى إن 0218 طبقت نفسها على القاعدة المحلية اللي فيها كل الميجريشنز من غير ما تكسر policy أو view — يعني مفيش حاجة كانت معتمدة عليهم.
- 0167 (`set_model_image_order`): ترتيب صور الموديل — بوابتين زي باقي شاشة المنتج (`catalog.manage` أو صلاحية تعديل كتالوج المتجر)، ولازم القايمة تكون كل صور الموديل مش جزء منها. سليمة.
- 0168: نسخة قديمة من `create_stock_transfer` (جهة الفرع من حسابه) — 0201 وسّعتها و0213 استبدلتها. الحية = 0213.
- 0169: نسخة `transition_online_order` اللي بتسمح للأونلاين مانجر (0141 + سطر الصلاحية) — 0171 و0174 بعدها. الحية = 0174.
- 0170 (ملفين بنفس الرقم: `branches_view_permission` و`permission_scope_comes_from_the_account`): الأول صلاحية عرض الفروع، والتاني بيخلي **نطاق طلب الصلاحية من الحساب مش من الطالب** (فرع → فرعه، غيره → الشركة) — وده اللي 0266 رجّعته للحية. الحية مطابقة.
- 0171: تعديل على `transition_online_order` (المخزنجي يشحن من preparing) — 0174 رجّعت كود الخطأ الصحيح وحالة الشحن عند الإلغاء. الحية = 0174.
- 0172: سياسة `online_orders` **`for all`** بترخّص للمخزنجي بالكتابة على الأوردرات — **0222 حوّلتها لقراءة بس** وكل الكتابة بقت من الـRPCs. الحية = 0222.
- 0173: منح `orders.verify_payment` لحساب الأونلاين. سليمة.
- 0174: رجّع `ORDER_RESERVATION_EXPIRED` (الكود اللي الشاشة بتحوّله لجملة عربية وزر «إعادة حجز») بدل `ORDER_RESERVATION_MISSING`، ورجّع `shipping_status='not_shipped'` + تسجيله عند الإلغاء، وصلّح صفوف اتلغت وقت 0171. سليمة.
- 0175: سياسة `customers` (نسخة `for all`) اللي بتخلي المخزنجي يقرا عميل عنده أوردر أونلاين — 0223 استبدلتها بسياسة `for select` بنفس القاعدة + سياسة تحديث على مستوى الشركة. الحية = 0223.
- 0176: جدول `label_templates` (تصميم الملصق كإعداد) — قراءة لأي عضو في الشركة، وكتابة للسوبر أدمن بس. سليمة.
- 0177: وسّعت سياسة كتابة الملصق لتقبل الطلب **المعلّق** كأنه موافقة (المخزنجي يعدّل التصميم قبل ما حد يبص). **0179 صلّحتها** لـ`approved` + `expires_at` + `remaining_uses > 0`. الحية = 0179. (دي كانت ثغرة صلاحيات حقيقية واتقفلت في نفس السلسلة.)
- 0178: trigger بيملأ `updated_by`/`updated_at` من السياق، وبيسيب الفاعل القديم لو مفيش مستخدم مسجّل. سليمة.
- 0182: `revoke_permission_grant` — سوبر أدمن بس، وبيسجّل مين أنهى المنحة وإمتى وبيخلّي `expires_at = now()` فالسياسة والشاشة بيشوفوا المنحة ميتة فورًا. الحارس الدوريّ مابيشتغلش للحساب الموقوف لكن شرط `company_id = current_company_id()` بيرفضه (`REQUEST_NOT_OPEN`) — نفس النمط الموثّق.
- 0183: جدول `print_log` + `log_print` + `print_count` — الطباعة بتتسجل بالشركة والفاعل من السياق، ومفيش كتابة مباشرة للجدول. سليمة.
- 0184: تقييد إعادة طباعة الفرع — نفس ملاحظة 0185: التقييد على دور `branch` بس، والكاشير مش مغطّى (أثرها صف في السجل، مش فلوس).
- 0185: `log_print` + `print_history` — سجل طباعة واحد لكل المستندات، و`copy_no` بالترتيب الزمني التصاعدي فالأحدث أعلى رقم. **ملاحظة (مش عيب مال):** تقييد الفرع مكتوب على `current_app_role() = 'branch'` بس، والكاشير — اللي بيطبع فعليًا من التل — مش داخل فيه، فالتقييد مش شغال على مستخدمه الأساسي. أثره صف في سجل طباعة، مش فلوس ولا مخزون، فسجلته هنا ومش عملت ميجريشن.
- 0186: بيشيل أوفرلودين قديمين (`console_post_supplier_return` بخمس باراميترات و`create_store_order` بعشرة) عشان البناء النضيف يطابق الإنتاج. سليمة.
- 0187: أول نسخة من `set_model_discount` — 0194 صلّحت عيب رجوع السعر. الحية = 0194.
- 0188: أول نسخة من مسار الخصم في `process_branch_outbox` (السطر اللي بيعمل `update public.sales set subtotal_minor...` بعد الإدخال هو اللي اتصلح في 0262). الحية = 0268.
- 0189: سحب صلاحية `set_model_discount` من public/anon — 0187 سابتها على الافتراضي. سليمة.
- **0190 — عيب حقيقي (فلوس/داتا): مهلة المرتجع بتتحسب وقت المزامنة مش وقت المرتجع.** الـtrigger ب يقارن تاريخ الفاتورة بـ`now()` وقت الإدخال. فرع أوفلاين: مرتجع اتسجل يوم 13 من مهلة 14، والفرع وصل النت يوم 15 → `RETURN_WINDOW_EXPIRED` → الحدث بيتحجر، والمرتجع **مش بيتسجل خالص** (الفلوس خرجت من الدرج والبضاعة رجعت للرف والمكتب مش شايف حاجة). **الدليل المقيس:** فاتورة 15 يوم + مرتجع اتسجل قبل يومين → `processed 0 / quarantined 1` وصفر صفوف في `returns`. **الإصلاح (0268، دخلت الشجرة ومتجربة):** الـtrigger يقيس بـ`coalesce(new.created_at, now())`، والـoutbox يكتب `occurredAt` في `returns.created_at`. بعد الإصلاح: نفس السيناريو بيعدي، والمرتجع اللي برّه المهلة فعلًا (فاتورة 30 يوم) لسه بيترفض. و**تيست 75** بيغطي الاتجاهين، واتأكدت إنه بيعض (شلت 0268 → فشل عند أول تأكيد).
- 0191: `profiles_privileges_stay_with_managers` — أول نسخة كانت بتسمح لو `current_app_role()` بترجع null (يعني حساب موقوف **أو** نداء من غير حساب، مش بتفرّق بينهم). **0222 صلّحتها** لـ`auth.uid() is null`، فالحية سليمة.
- 0192: المخزون للأونلاين في `stock_movements` — 0196 وسّعتها للمخزنجي. الحية = 0196.
- 0193: نسخة تانية بنفس الاسم (المخزون الأونلاين) — الحية = 0196 كمان.
- 0194 (`set_model_discount`): أول عرض بيسجّل السعر اللي بيتخصم **منه** (للموديل ولكل مقاس)، وإلغاء العرض بيرجّعه بالظبط بدل ما يرجّعه لسعر `compare_at` اللي ممكن يكون أعلى من سعر البيع الفعلي (كان بيطلّع زيادة 17% على M-0002). العرض التاني بيستبدل الأول بدل ما يتراكم عليه، ومقاسات المنتج بتتحرك بنفس النسبة من أسعارها الأصلية. سليمة.
- 0195: نسخة قديمة من approve/dispatch/receive بالاعتماد على `my_stock_location()` — 0213 استبدلتها بـ`my_stock_locations()` (مجموعة أماكن). الحية = 0213.
- 0196: المخزنجي بقى يشوف مخزن الشركة ومكان الأونلاين في `stock_movements` (عمود «المحجوز» كان أعمى عليه). سليمة.
- 0197/0198/0199/0201: نسخ قديمة من نطاق التحويل (`create_stock_transfer` قبل 0213)، ومستندات المخزون وقراءة الحضور «حيث الشخص واقف» — كلهم اتعاد تعريفهم بعد كده، والحالة الحية هي نسخة 0213 وما بعدها.
- 0200: منح `select` على `roles` و`role_permission_sets` — 0209 كرّرت نفس المنح وزوّدت سحب TRUNCATE/REFERENCES/TRIGGER. سليمة.
- **ملاحظة للمراجعة الجاية (مش عيب حالي):** `current_branch_id()` **مابيفلترش `active`**، بخلاف `current_company_id()` و`current_app_role()` اللي بيفلتروا. جربتها فعليًا: حساب موقوف بياخد `branch_id` بتاعه لكن `company_id` بتاعه null. **مفيش تسريب دلوقتي** لأن كل سياسة بتستخدم `current_branch_id()` بتقترن بشرط `company_id = current_company_id()` اللي بيرجع null (اتأكدت بالقياس: `stock_movements`/`sales`/`customers` كلهم صفر صفوف للحساب الموقوف). أي سياسة جديدة تعتمد على الفرع **لوحدها** هتفتح الباب، فلازم تتقري بالحاجات دي.
- 0202/0205: نسخ قديمة من سياسة قائمة التحويلات ومن `delete_stock_transfer` — الاتنين اتعاد تعريفهم في 0213/0214، فالحالة الحية هي نسخة 0213 (اللي وثّقتها فوق).
- 0203: البضاعة بتدخل من المخزن بس (`post_stock_intake` بيرفض أي مكان مش `main_warehouse`)، وتسوية الفرع تقدر تنقّص بس. اتأكدت إن `my_stock_location()` للـstock_keeper = المخزن، وللأدمن = null (يعني مش مقيّد)، وإن الفرع أصلًا مش داخل في الأدوار المسموحة للدالة.
- 0204: نسخة `prune_change_log` القديمة (بأرضية الأجهزة بس) — 0219 استبدلتها بالسقف الزمني كمان. الحية = 0219.
- 0206: تصميم الفاتورة كإعداد JSON — `receipt_design()` بترجّع `{}` لأي قيمة مش JSON أو مش object (فالطباعة عمرها ما تقف)، وtrigger بيمنع كتابة قيمة مش object. قراءة مفتوحة لأي عضو في الشركة (الطابعة مش أدمن)، والكتابة لسه على `set_setting` بصلاحية `settings.manage` وبتسجيل نسخة وتدقيق.
- 0207: إلغاء مصروف — الصف بيفضل في الدفتر معلّم، والفلوس بترجع للخزنة كحركة `income` بـ`reference_type='expense_void'` (مش `expense`، فمش هتتشال لو المصروف اتحذف بـtrigger 0232). الحارس الدوريّ مابيشتغلش للحساب الموقوف، بس البحث نفسه بيرفضه (الشركة null → `EXPENSE_NOT_FOUND`) — نفس النمط اللي وثّقته.
- 0208: نسخة `admin_overview_stats` اللي بتستثني المصروف الملغي (`voided_at is null`) — وهي اللي وصلت لـ0221 بعدها، فالنسخة الحية فيها الشرط ده.
- 0209: صلاحية `select` على `roles` و`role_permission_sets` (الجدولين كانوا واخدين TRUNCATE/REFERENCES/TRIGGER ومن غير SELECT خالص، فالـ403 كان صلاحية مش policy)، والاتنين مربوطين بـ`authenticated` وشركة الحساب. سليمة.
- 0210: 3 فهارس للكتالوج (صور الموديل، التصنيفات، وصفحة المتجر الجزئية) — مفيش فهرس على `locations` بقرار مكتوب (جدول صغير). سليمة.
- 0211: فحص نسخة احتياطية كل ساعة — لو مفيش نسخة ناجحة في 36 ساعة بيبعت إشعار حرج لكل الشركات، ومفتاح التكرار فيه اليوم فمش هيزعّج كل ساعة. `pg_cron` اختياري فالميجريشن مابيفشلش على PostgreSQL عادي.
- 0212: `set_online_payment_destination` — الوجهة اللي فلوس الأوردر الأونلاين بتوصلها: دور (سوبر أدمن/أدمن) + `settings.manage`، وخزنة لازم تكون من نفس الشركة، والكتابة مقفولة عن `authenticated` ومقصور على الدالة، وكل تغيير بيتسجل في التدقيق. سليمة.
- 0213: كل حركة على التحويل ليها «جهة» = مجموعة أماكن الحساب مش مكان واحد، والمجموعة الفاضية معناها «أنت مش على أي جهة» (مش «مسموح للكل») — وده كان العيب اللي اتصلح. اتأكدت إن `my_stock_locations()` بعد 0223 بترجع `'{}'` لأي دور مالوش مكان (كاشير/أونلاين/سيرفر) و`null` للسوبر أدمن/أدمن بس، فـ`on_my_stock_side` بترفض صح. و`receive_stock_transfer` فيها استثناء مقصود: اللي بعت يقدر يستلم لو الوجهة هي مكان الأونلاين (المخزن اللي عبّاه هو اللي بيأكد التسليم)، وده مكتوب ومسوّغ.
- 0214: `refuse_stock_transfer` — الطرف المستقبِل يرفض من «معتمد» وطالع، والمسودة تخص اللي كتبها (المرسل) بس. سليمة.
- 0215: مصفوفة الصلاحيات — 3 مفاتيح جديدة (`sales.create`, `catalog.view`, `customers.create`) ومفاتيح المكتب بتتقفل على دور `branch` بـ`allowed=false` (مش بتتشال). اتأكدت إن ده **مش** بيكسر تسجيل الحضور في الفرع: `record_attendance` بتحرس بالأدوار مش بـ`attendance.manage`، و`role_permissions` الحي دلوقتي فيه مفاتيح الحضور للفرع مفتوحة بفعل 0252 (اللي اسمها باين: «الفرع بيمسك مفاتيح حضوره»).
- 0216: إصلاح حجز الأوردرات المفتوحة + قيدين مؤجلين يمنعوا الحالة اللي سببت المشكلة (سطر في أوردر مفتوح من غير حجز، وأوردر بيرجع لحالة مفتوحة من غير حجز). القيد بيقيس `expires_at > now()` فالحجز الدائم (`infinity`) بيعدي، و`create_store_order` بتكتب السطور والحجوزات في نفس الترانساكشن فالقيد المؤجل بيلاقيهم عند الـcommit. واتأكدت إن `update of status` مابيشتغلش على pending→confirmed (الشرط بيقارن الحالة القديمة)، فاللي بيتقفل هو «إعادة الفتح» بس زي ما مكتوب.
- 0219: تقليم `change_log` — أرضية الأجهزة اللي بتتشاف + سقف 14 يوم، والجهاز اللي بيغيب أكتر من 14 يوم بياخد `INVALID_CURSOR` وإعادة مزامنة كاملة (المسار الموجود أصلًا). الدالة القديمة (باراميتر واحد) بتتشال والجديدة مربوطة بالـcron، والصلاحيات مسحوبة عن كل الأدوار — server-agent بينداها على اتصال PostgreSQL مباشر.
- 0225/0232: `profiles_admin` (إيميل الحساب + الدور المخصص للمدير فقط، `security_invoker=off` والفلتر على الشركة والدور). 0232 أعادت إنشاءها بدون تعليق 0225 وبدون `revoke` الصريح، لكن الـview الجديد مالوش صلاحية لـPUBLIC افتراضيًا فمفيش تسريب.
- 0226: `reserve_online_stock` بياخد advisory lock على (شركة+صنف) قبل قراءة المتاح، ومقصور على `service_role` — الحجز المزدوج على نفس القطعة مستحيل.
- 0227: الضغطة المزدوجة بترد بالأوردر اللي اتعمل (مش بخطأ)، والأقفال بتتاخد بترتيب ثابت فمفيش deadlock. اتأكدت إن `idempotency_key` فريد على الجدول كله، فالرد بـ`IDEMPOTENCY_CONFLICT` لما المفتاح يكون لشركة تانية صح.
- 0229: التحويل بيخصم من الحصة ومش بينزل تحت المستهلك؛ `quantity_sent>0` مضمون بـcheck على الجدول نفسه.
- 0230: الخجز بياخد من حصة الفرع ويرجّعها بقيمة `quota_taken` (مش تخمين)، والاسترجاع بيتحسب بالرف الفعلي والحجوزات الباقية فالقطعة اللي اتباعت على الكاشير مش بترجع وعد تاني.
- 0231: سياستين restrictive لـ`variant_costs`/`suppliers`، ونطاق `change_log` و`locations` بالفرع، و`online_payment_settings`، و`sale_payments`. اتأكدت إن `change_log` بيتقري بـservice_role أو من `pg` مباشرة (مش بصلاحية مستخدم فرع)، وإن برنامج الفرع أصلًا بيقرا `locations` بتاعته بس (تعليق في `office.js:870` بيوصف الحالة دي).
- 0233: سياستين SELECT مقيّدتين — `variant_costs` للسوبر أدمن والمدير بس، و`suppliers` كمان أمين المخزن. اتأكدت إن مفيش مسار للفرع بيقرا `variant_costs` بصلاحية المستخدم (القراءة اللي بتاخد التكلفة في 0116 جوه دالة `security definer`، والمرايا مش بتنقل الجدول)، وإن شاشة الموردين في الأدمن بتقراها بصلاحية مدير. سليمة.
- 0234: شال جدولين (`eta_receipts` و`service_usage_daily`) مفيش حد بيقراهم ومفيش صف فيهم. **العيب اللي اتصلح:** تعليق الميجريشن كان بيقول إن تعريفاتهم محفوظة في `pre0232-dropped-tables-definitions.json` وإن `rollback-0234.sql` بيرجعهم — **الملفين مكانوش موجودين في الشجرة خالص**، يعني وعد باسترجاع مستحيل. عملت الملفين من `0002_operations.sql` (الجدول + RLS + السياسة) في `supabase/rollbacks/`، وشغّلت الـrollback على قاعدة فيها كل الميجريشنز: الجدولين رجعوا بالسياسات (اتأكدت بـ`information_schema` قبل/بعد)، ورجّعت القاعدة لحالتها.
- 0235: ثلاث عيوب فلوس/مخزون في الإلغاء والمرتجع (الإلغاء كان بيرجّع مخزون قطع رجعت قبل كده، وبيرجّع كاش ات réfunded، والمرتجع كان بيقبل أي كمية ويحطها على فرع عشوائي) — اتصلحوا. و0244 بعدها صلحت البحث عن المرتجع اللي 0235 سابته بينقط.
- 0236: عدّاد المستندات بقى صف واحد لكل prefix (SUP/PURCHASE كانوا بيولّدوا نفس الرقم)، وحلقة التخطي بقت شايفة `purchase_receipts` و`supplier_returns`، فاسترجاع بيرجّع عدّاد قديم مش بيرجّع رقم مطبوع قبل كده.

- 0239/0240: إعادة كتابة السياسات كـscalar subquery وcorrelated EXISTS — نفس القواعد بالحرف، والفرق أداء (28.5ms → 1.0ms). سليمة، و`server_operator` لسه محجوب عن الجداول اللي كان محجوب عنها.

**ملفات اتراجعت خارج الجدول (خلال شغل الدفعات):**
- `apps/server-agent/src/index.ts` — الاسترجاع: منح + تحقق بالقراءة + إعادة قواعد 0246 + فحص تنفيذ فعلي بأدوار anon، وتحذير `LAN_SYNC`.
- `apps/server-agent/src/restore-acl.ts` (+`restore-acl.test.ts`) — قايمة 0246 منقولة من الملف، وتيست بيفشل لو اختلفت (اتأكدت إنه بيفشل فعلًا لما شلت جملة).
- `apps/server-agent/src/envelope.test.ts` — الظرف المشفّر.
- `apps/store/src/lib/catalog.ts` (+`catalog.test.ts`) — البديلة للمنتج بلا صورة، والبديلة مش غلاف تصنيف.
- `apps/admin/src/components/dashboard.tsx` — شارة «بدون صور» + عدّاد، والشرط مفصول عن «رابط الصور مش مضبوط».
- `supabase/rollbacks/0234_rollback.sql` + `supabase/rollbacks/pre0232-dropped-tables-definitions.json` — الاسترجاع اللي 0234 وعد بيه (كان ناقص).

**درس اتحط في الطريقة:** ملفات SQL مكتوبة بحروف كبيرة (`CREATE OR REPLACE FUNCTION`)، فالـgrep لازم يكون `-i`. بحث case-sensitive ضيّع تعريف 0143 و0145 لـ`record_attendance` وخلّاني أقول إن الدالة بتقبل `branch_manager` بس — وهي بتقبل `branch` من 0145. من هنا ورايح: أي «آخر تعريف» لدالة بيتأكد بـ`grep -rni` **و** بالاستعلام من قاعدة فيها كل الميجريشنز (`pg_proc.prosrc`) قبل أي حكم أو تعديل.

- 0257 لقت عيب قديم: سياسة `stock_count_lines` كانت بتقارن `c.id = c.count_id` فكل سطور الجرد كانت مخفية عن كل الأدوار، والشاشة كانت بتقول «مطابق» وهي مش شايفة الأسطر. اتصلح في 0257 نفسها.
- 0258/0259: `supplier_returns` و`stock_counts` بقوا مربوطين بالفرع. اتأكدت إن مسار الكتابة (`apply_stock_supplier_returned` / `apply_stock_counted`) بيمرّ بـ`security definer` وبيكتب `branch_id` من الجهاز، فمفيش إدخال بيترفض بسبب السياسة الجديدة.
- 0260 (`return_stock_transfer`): بيكتب `stock_movements` بـkind `transfer_return` — العمود `text` مش enum، والأرصدة بتتحسب من `stock_rollup` فوق الحركات، فالرف بيتحدّث صح.

| `supabase/seed/demo.sql` | 826 | ⬜ لسه |
| `supabase/migrations/0027_orders_payment_notifications_overview_attendance.sql` | 816 | ⬜ لسه |
| `apps/server-agent/src/replica.ts` | 789 | ⬜ لسه |
| `docs/ORIGINAL-REQUIREMENTS.md` | 757 | ⬜ لسه |
| `apps/server-agent/src/index.ts` | 739 | ⬜ لسه |
| `supabase/migrations/0145_branch_role_swap.sql` | 733 | ⬜ لسه |
| `supabase/migrations/0034_shifts_permissions_conflicts_indexes.sql` | 505 | ⬜ لسه |
| `supabase/migrations/0150_drop_training_from_functions.sql` | 467 | ⬜ لسه |
| `scripts/demo-complete.sql` | 426 | ⬜ لسه |
| `supabase/migrations/0021_governance_roles_and_sensitive_actions.sql` | 408 | ⬜ لسه |
| `scripts/generate-demo-seed.mjs` | 401 | ⬜ لسه |
| `apps/server-agent/electron/main.cjs` | 327 | ⬜ لسه |
| `supabase/migrations/0022_attendance_administration.sql` | 311 | ⬜ لسه |
| `apps/server-agent/src/lan.ts` | 306 | ⬜ لسه |
| `supabase/migrations/0093_purchasing_suppliers_cost_and_counts.sql` | 306 | ⬜ لسه |
| `supabase/migrations/0131_a_refund_needs_a_shift_to_be_open.sql` | 300 | ⬜ لسه |
| `supabase/migrations/0216_an_open_order_keeps_its_hold.sql` | 283 | ⬜ لسه |
| `supabase/migrations/0138_the_drawer_the_till_moved_is_the_drawer_the_office_books.sql` | 280 | ⬜ لسه |
| `supabase/migrations/0113_a_void_is_real_state_on_the_cloud_side.sql` | 279 | ⬜ لسه |
| `supabase/migrations/0228_a_sale_that_outran_the_shelf_is_flagged.sql` | 279 | ⬜ لسه |
| `supabase/migrations/0033_sync_resilience.sql` | 273 | ⬜ لسه |
| `supabase/migrations/0009_branch_sync_and_inventory.sql` | 266 | ⬜ لسه |
| `scripts/verify-release.mjs` | 261 | ⬜ لسه |
| `supabase/migrations/0188_a_sale_keeps_its_discount.sql` | 254 | ⬜ لسه |
| `supabase/migrations/0036_roles_and_branch_transfers.sql` | 253 | ⬜ لسه |
| `supabase/migrations/0235_void_and_return_money_and_stock_stay_honest.sql` | 253 | ⬜ لسه |
| `supabase/migrations/0008_core_operations.sql` | 249 | ⬜ لسه |
| `supabase/migrations/0010_stock_controls_and_transfer_approval.sql` | 240 | ⬜ لسه |
| `supabase/migrations/0050_online_manager_and_role_administration.sql` | 233 | ⬜ لسه |
| `supabase/migrations/0213_a_transfer_action_belongs_to_the_side_that_owns_it.sql` | 220 | ⬜ لسه |
| `apps/server-agent/ui/index.html` | 217 | ⬜ لسه |
| `supabase/migrations/0114_a_refund_needs_a_cashbox_to_land_in.sql` | 208 | ⬜ لسه |
| `supabase/migrations/0122_the_dispatcher_links_a_held_return_when_its_sale_arrives.sql` | 203 | ⬜ لسه |
| `supabase/migrations/0060_order_holds_until_confirmed_or_cancelled.sql` | 197 | ⬜ لسه |
| `supabase/migrations/0162_replica_retention.sql` | 197 | ⬜ لسه |
| `supabase/tests/50_transfer_sides.test.sql` | 197 | ⬜ لسه |
| `supabase/migrations/0038_document_numbering.sql` | 194 | ⬜ لسه |
| `supabase/migrations/0017_biggest_mens_big_tall_storefront.sql` | 193 | ⬜ لسه |
| `supabase/migrations/0227_a_double_submit_answers_with_the_order_it_made.sql` | 191 | ⬜ لسه |
| `supabase/migrations/0094_the_dispatcher_accepts_the_stock_events.sql` | 190 | ⬜ لسه |
| `supabase/tests/40_orders_notifications_attendance.test.sql` | 189 | ⬜ لسه |
| `supabase/migrations/0019_biggest_catalog_grant_and_content_timestamps.sql` | 188 | ⬜ لسه |
| `supabase/migrations/0063_order_hold_policy_setting.sql` | 185 | ⬜ لسه |
| `supabase/migrations/0217_the_console_can_say_what_each_product_sold.sql` | 184 | ⬜ لسه |
| `supabase/migrations/0221_profit_counts_the_invoice_discount.sql` | 183 | ⬜ لسه |
| `supabase/migrations/0222_every_door_checks_the_company_and_the_role.sql` | 183 | ⬜ لسه |
| `supabase/migrations/0223_the_account_sees_the_rows_its_place_gives_it.sql` | 182 | ⬜ لسه |
| `apps/server-agent/src/ui.ts` | 181 | ⬜ لسه |
| `supabase/migrations/0087_a_closed_shift_does_not_depend_on_the_device.sql` | 181 | ⬜ لسه |
| `supabase/migrations/0246_a_function_is_private_until_a_role_is_named.sql` | 179 | ⬜ لسه |
| `apps/server-agent/SERVER-OPERATOR-SPEC.md` | 176 | ⬜ لسه |
| `supabase/migrations/0086_synced_returns_reach_the_cashbox.sql` | 176 | ⬜ لسه |
| `supabase/migrations/0091_no_free_orders.sql` | 175 | ⬜ لسه |
| `supabase/migrations/0051_store_stock_source_branches.sql` | 174 | ⬜ لسه |
| `supabase/migrations/0061_size_prices.sql` | 171 | ⬜ لسه |
| `supabase/migrations/0012_atomic_product_catalog.sql` | 170 | ⬜ لسه |
| `apps/server-agent/src/localschema.ts` | 169 | ⬜ لسه |
| `supabase/migrations/0079_model_validation_names_its_field.sql` | 168 | ⬜ لسه |
| `apps/server-agent/src/config.ts` | 167 | ⬜ لسه |
| `supabase/migrations/0104_an_order_carries_the_price_the_customer_saw.sql` | 165 | ⬜ لسه |
| `supabase/migrations/0241_the_stock_card_reads_the_rollup.sql` | 165 | ⬜ لسه |
| `supabase/migrations/0250_the_warehouse_receives_a_delivery.sql` | 162 | ⬜ لسه |
| `supabase/migrations/0132_a_held_return_gives_up_and_says_so.sql` | 155 | ⬜ لسه |
| `supabase/migrations/0059_store_order_size_in_error.sql` | 145 | ⬜ لسه |
| `supabase/migrations/0102_the_console_documents_carry_the_key_the_form_sent.sql` | 145 | ⬜ لسه |
| `supabase/migrations/0239_the_console_reads_the_indexes_it_has.sql` | 145 | ⬜ لسه |
| `supabase/migrations/0011_store_inventory_policy.sql` | 142 | ⬜ لسه |
| `supabase/migrations/0007_store_orders_and_security.sql` | 141 | ⬜ لسه |
| `supabase/migrations/0024_fix_create_store_order_ambiguity.sql` | 139 | ⬜ لسه |
| `supabase/migrations/0110_a_supplier_return_names_the_supplier_it_went_back_to.sql` | 138 | ⬜ لسه |
| `supabase/migrations/0252_a_branch_holds_its_attendance_keys.sql` | 137 | ⬜ لسه |
| `scripts/verify-autostart.ps1` | 131 | ⬜ لسه |
| `supabase/tests/10_governance.test.sql` | 128 | ⬜ لسه |
| `supabase/migrations/0242_the_shop_window_asks_for_one_page.sql` | 127 | ⬜ لسه |
| `supabase/migrations/0156_return_guard_is_branch_hours.sql` | 124 | ⬜ لسه |
| `supabase/migrations/0195_a_transfer_is_received_by_the_side_it_is_going_to.sql` | 120 | ⬜ لسه |
| `supabase/migrations/0203_stock_enters_at_the_warehouse.sql` | 117 | ⬜ لسه |
| `docs/WINDOWS-DEVELOPMENT-TROUBLESHOOTING.md` | 116 | ⬜ لسه |
| `supabase/migrations/0047_server_operator.sql` | 115 | ⬜ لسه |
| `supabase/migrations/0208_the_overview_ignores_a_voided_expense.sql` | 115 | ⬜ لسه |
| `supabase/migrations/0023_catalog_sources_theme_and_storefront_governance.sql` | 114 | ⬜ لسه |
| `supabase/migrations/0096_the_office_enters_a_delivery_a_return_and_a_count.sql` | 114 | ⬜ لسه |
| `supabase/migrations/0193_the_online_account_reads_the_online_stock.sql` | 113 | ⬜ لسه |
| `supabase/migrations/0095_a_return_document_and_a_count_against_the_cloud_shelf.sql` | 112 | ⬜ لسه |
| `supabase/migrations/0123_the_low_stock_threshold_is_read_by_the_dashboard.sql` | 112 | ⬜ لسه |
| `docs/SCREEN-AUDIT-2.9.1.md` | 110 | ⬜ لسه |
| `supabase/migrations/0116_the_tills_return_names_its_supplier.sql` | 108 | ⬜ لسه |
| `supabase/migrations/0142_a_return_is_a_permission_not_a_role_name.sql` | 106 | ⬜ لسه |
| `apps/server-agent/src/auth.ts` | 102 | ⬜ لسه |
| `supabase/migrations/0190_the_return_window_is_the_rows_rule.sql` | 102 | ⬜ لسه |
| `scripts/csp-hashes.mjs` | 101 | ⬜ لسه |
| `supabase/migrations/0098_a_return_names_the_delivery_it_came_from.sql` | 101 | ⬜ لسه |
| `docs/OPERATIONS-AND-GUARDS.md` | 100 | ⬜ لسه |
| `supabase/migrations/0039_notification_settings.sql` | 100 | ⬜ لسه |
| `supabase/migrations/0153_housekeeping.sql` | 99 | ⬜ لسه |
| `supabase/migrations/0107_the_sales_and_profit_figures_read_the_unified_view.sql` | 98 | ⬜ لسه |
| `supabase/migrations/0198_stock_documents_name_the_accounts_own_place.sql` | 98 | ⬜ لسه |
| `docs/ADMIN-SUPABASE-SETUP.md` | 97 | ⬜ لسه |
| `scripts/verify-windows-upgrade.ps1` | 96 | ⬜ لسه |
| `supabase/migrations/0080_returns_are_idempotent_and_refund_collected.sql` | 95 | ⬜ لسه |
| `supabase/migrations/0244_a_void_after_a_return_refunds_only_the_difference.sql` | 95 | ⬜ لسه |
| `supabase/migrations/0081_attendance_days_and_expense_cap.sql` | 92 | ⬜ لسه |
| `supabase/migrations/0032_permissions_for_new_actions.sql` | 89 | ⬜ لسه |
| `supabase/migrations/0037_collection_ratings.sql` | 89 | ⬜ لسه |
| `supabase/migrations/0194_removing_an_offer_puts_back_the_price_it_hid.sql` | 89 | ⬜ لسه |
| `supabase/tests/20_attendance.test.sql` | 89 | ⬜ لسه |
| `supabase/migrations/0232_three_doors_and_a_ledger_that_follows_its_document.sql` | 88 | ⬜ لسه |
| `supabase/migrations/0240_a_child_row_asks_about_its_own_parent.sql` | 88 | ⬜ لسه |
| `supabase/migrations/0243_voiding_an_invoice_returns_the_stock_it_still_holds.sql` | 88 | ⬜ لسه |
| `supabase/migrations/0124_the_return_window_is_enforced.sql` | 86 | ⬜ لسه |
| `supabase/migrations/0159_replica_change_log.sql` | 86 | ⬜ لسه |
| `supabase/migrations/0199_attendance_is_read_where_the_person_stands.sql` | 86 | ⬜ لسه |
| `supabase/tests/66_warehouse_receipt.test.sql` | 85 | ⬜ لسه |
| `supabase/migrations/0013_first_admin_bootstrap.sql` | 84 | ⬜ لسه |
| `supabase/migrations/0158_store_visit_insights.sql` | 84 | ⬜ لسه |
| `supabase/migrations/0100_a_rollup_of_on_hand_that_the_movements_keep.sql` | 82 | ⬜ لسه |
| `supabase/migrations/0117_a_return_cannot_be_rung_against_a_voided_invoice.sql` | 82 | ⬜ لسه |
| `supabase/migrations/0120_a_return_whose_sale_has_not_arrived_is_held_by_its_invoice_number.sql` | 82 | ⬜ لسه |
| `supabase/migrations/0161_seed_governance_active_roles.sql` | 81 | ⬜ لسه |
| `supabase/migrations/0219_change_log_keeps_fourteen_days.sql` | 81 | ⬜ لسه |
| `supabase/migrations/0082_return_checks_role_before_the_sale.sql` | 78 | ⬜ لسه |
| `supabase/migrations/0134_a_shift_can_be_opened_and_the_expiry_can_run_alone.sql` | 77 | ⬜ لسه |
| `supabase/tests/61_branch_isolation.test.sql` | 77 | ⬜ لسه |
| `apps/server-agent/assets/installer-autostart.nsh` | 76 | ⬜ لسه |
| `docs/KNOWN-LIMITS.md` | 76 | ⬜ لسه |
| `supabase/tests/73_a_shipment_comes_back_whole.test.sql` | 74 | ⬜ لسه |
| `supabase/migrations/0105_where_an_online_orders_money_goes.sql` | 73 | ⬜ لسه |
| `supabase/tests/62_role_matrix.test.sql` | 73 | ⬜ لسه |
| `supabase/migrations/0206_one_receipt_design_for_every_branch.sql` | 72 | ⬜ لسه |
| `supabase/migrations/0166_code_queries_ignore_dashes_and_arabic_digits.sql` | 71 | ⬜ لسه |
| `docs/STOREFRONT-CONTENT-MANAGEMENT.md` | 70 | ⬜ لسه |
| `supabase/migrations/0001_core.sql` | 70 | ⬜ لسه |
| `supabase/migrations/0147_one_shift_a_day.sql` | 70 | ⬜ لسه |
| `supabase/migrations/0211_the_backup_guard_actually_runs.sql` | 70 | ⬜ لسه |
| `supabase/migrations/0137_the_heartbeat_is_the_shape_the_till_sends.sql` | 69 | ⬜ لسه |
| `supabase/migrations/0247_a_branch_reads_its_own_shelf.sql` | 68 | ⬜ لسه |
| `supabase/migrations/0251_the_shipping_line_follows_the_order.sql` | 68 | ⬜ لسه |
| `apps/server-agent/scripts/proof-backup.mjs` | 65 | ⬜ لسه |
| `scripts/test-db.mjs` | 64 | ⬜ لسه |
| `supabase/migrations/0078_return_refunds_the_paid_share.sql` | 64 | ⬜ لسه |
| `supabase/migrations/0230_a_hold_takes_the_branch_quota_and_gives_it_back.sql` | 64 | ⬜ لسه |
| `supabase/tests/60_security.test.sql` | 64 | ⬜ لسه |
| `supabase/migrations/0154_custom_permission_sets_replace.sql` | 63 | ⬜ لسه |
| `supabase/migrations/0165_code_queries_narrow_to_the_code.sql` | 62 | ⬜ لسه |
| `supabase/migrations/0204_the_change_log_keeps_what_the_tills_still_need.sql` | 62 | ⬜ لسه |
| `supabase/tests/67_order_shipping_flow.test.sql` | 62 | ⬜ لسه |
| `supabase/migrations/0002_operations.sql` | 61 | ⬜ لسه |
| `supabase/migrations/0030_report_functions.sql` | 61 | ⬜ لسه |
| `docs/MIGRATIONS.md` | 60 | ⬜ لسه |
| `supabase/migrations/0245_a_purchase_receipt_belongs_to_its_branch.sql` | 60 | ⬜ لسه |
| `docs/ROLES-AND-PERMISSIONS.md` | 59 | ⬜ لسه |
| `supabase/migrations/0005_customer_identity.sql` | 59 | ⬜ لسه |
| `docs/CREATE-FIRST-SUPER-ADMIN.sql` | 58 | ⬜ لسه |
| `supabase/migrations/0069_branch_scoped_stock_and_orders.sql` | 58 | ⬜ لسه |
| `supabase/migrations/0099_the_console_speaks_the_till_word_for_a_missing_return_document.sql` | 58 | ⬜ لسه |
| `supabase/migrations/0164_model_search_ranking.sql` | 58 | ⬜ لسه |
| `supabase/seed/testdata12-activity.sql` | 57 | ⬜ لسه |
| `supabase/tests/30_catalog_orders.test.sql` | 57 | ⬜ لسه |
| `supabase/migrations/0073_branch_reads_its_own_branch.sql` | 56 | ⬜ لسه |
| `supabase/migrations/0187_a_product_can_carry_an_offer.sql` | 56 | ⬜ لسه |
| `supabase/migrations/0045_branch_self_device_registration.sql` | 55 | ⬜ لسه |
| `supabase/migrations/0163_super_admin_can_edit_its_own_row.sql` | 55 | ⬜ لسه |
| `docs/DEPLOYMENT.md` | 54 | ⬜ لسه |
| `supabase/migrations/0044_branch_never_sees_warehouse.sql` | 54 | ⬜ لسه |
| `supabase/migrations/0071_return_keeps_stock_honest.sql` | 54 | ⬜ لسه |
| `supabase/migrations/0236_the_delivery_counter_counts_its_own_documents.sql` | 54 | ⬜ لسه |
| `supabase/tests/00_supabase_stub.sql` | 54 | ⬜ لسه |
| `supabase/migrations/0028_customer_duplicates.sql` | 53 | ⬜ لسه |
| `supabase/migrations/0057_cache_branch_lookup_in_policies.sql` | 53 | ⬜ لسه |
| `supabase/tests/65_purchase_receipt_lines.test.sql` | 53 | ⬜ لسه |
| `supabase/migrations/0074_return_takes_money_from_cashbox.sql` | 52 | ⬜ لسه |
| `supabase/migrations/0215_the_branch_role_is_the_branch.sql` | 52 | ⬜ لسه |
| `supabase/migrations/0076_offline_quota_scope.sql` | 51 | ⬜ لسه |
| `supabase/migrations/0174_the_ship_step_speaks_the_same_code.sql` | 51 | ⬜ لسه |
| `supabase/migrations/0212_the_online_money_destination_has_a_screen.sql` | 51 | ⬜ لسه |
| `supabase/tests/70_second_till_shift.test.sql` | 51 | ⬜ لسه |
| `supabase/migrations/0152_returns_need_the_permission.sql` | 50 | ⬜ لسه |
| `docs/CHANGELOG-2.9.md` | 49 | ⬜ لسه |
| `docs/SETTINGS-CATALOGUE.md` | 49 | ⬜ لسه |
| `supabase/migrations/0127_the_attendance_accumulation_setting_is_read.sql` | 49 | ⬜ لسه |
| `supabase/migrations/0133_online_orders_get_a_branch_shaped_home.sql` | 49 | ⬜ لسه |
| `supabase/tests/64_sessions.test.sql` | 49 | ⬜ لسه |
| `supabase/tests/68_branch_attendance_keys.test.sql` | 49 | ⬜ لسه |
| `supabase/migrations/0092_a_role_can_gain_a_permission_it_never_had.sql` | 48 | ⬜ لسه |
| `supabase/migrations/0185_everything_that_prints_can_print_again.sql` | 48 | ⬜ لسه |
| `supabase/migrations/0229_a_transfer_takes_the_offline_quota_with_it.sql` | 48 | ⬜ لسه |
| `supabase/migrations/0260_return_a_transfer_to_its_sender.sql` | 48 | ⬜ لسه |
| `supabase/migrations/0128_a_print_cap_needs_a_print_counter.sql` | 47 | ⬜ لسه |
| `apps/server-agent/electron-builder.yml` | 46 | ⬜ لسه |
| `supabase/migrations/0103_an_expense_carries_the_key_the_form_sent.sql` | 46 | ⬜ لسه |
| `supabase/migrations/0109_a_delivery_without_a_document_number_gets_one.sql` | 46 | ⬜ لسه |
| `supabase/migrations/0126_the_attendance_thresholds_are_read.sql` | 46 | ⬜ لسه |
| `supabase/migrations/0220_any_account_can_sign_in_to_the_branch_program.sql` | 46 | ⬜ لسه |
| `supabase/migrations/0259_a_stock_count_belongs_to_its_branch.sql` | 46 | ⬜ لسه |
| `apps/server-agent/src/envelope.ts` | 45 | ⬜ لسه |
| `supabase/migrations/0108_a_double_tap_answers_with_the_expense_it_already_wrote.sql` | 45 | ⬜ لسه |
| `supabase/migrations/0231_the_rest_of_the_permission_matrix.sql` | 45 | ⬜ لسه |
| `docs/TILL-SETTINGS-CONTRACT.md` | 44 | ⬜ لسه |
| `supabase/migrations/0141_a_cancelled_order_ships_nothing.sql` | 44 | ⬜ لسه |
| `supabase/migrations/0052_online_manager_orders_and_free_stock_source.sql` | 43 | ⬜ لسه |
| `supabase/migrations/0066_confirm_requires_live_hold.sql` | 43 | ⬜ لسه |
| `supabase/migrations/0183_a_reprint_is_recorded.sql` | 43 | ⬜ لسه |
| `supabase/migrations/0006_initial_company.sql` | 42 | ⬜ لسه |
| `supabase/migrations/0101_the_stock_screen_reads_the_rollup.sql` | 42 | ⬜ لسه |
| `supabase/migrations/0125_the_offline_limit_governs_the_quota.sql` | 42 | ⬜ لسه |
| `supabase/migrations/0130_a_setting_reaches_the_branch.sql` | 42 | ⬜ لسه |
| `supabase/migrations/0157_catalog_image_upload_limit.sql` | 42 | ⬜ لسه |
| `supabase/migrations/0179_a_pending_request_is_not_a_grant.sql` | 42 | ⬜ لسه |
| `supabase/migrations/0201_a_request_names_the_source_a_send_names_the_destination.sql` | 42 | ⬜ لسه |
| `supabase/migrations/0004_sync_processing.sql` | 41 | ⬜ لسه |
| `supabase/migrations/0070_return_online_order.sql` | 41 | ⬜ لسه |
| `supabase/migrations/0169_online_manager_moves_orders.sql` | 41 | ⬜ لسه |
| `supabase/migrations/0184_a_branch_reprints_only_its_own.sql` | 41 | ⬜ لسه |
| `supabase/migrations/0207_an_expense_can_be_voided.sql` | 41 | ⬜ لسه |
| `supabase/seed/demo-auth-repair.sql` | 41 | ⬜ لسه |
| `supabase/tests/71_the_count_policies_point_at_the_right_row.test.sql` | 41 | ⬜ لسه |
| `docs/CHANGELOG-2.9.1.md` | 40 | ⬜ لسه |
| `supabase/migrations/0140_every_sellable_size_has_a_price.sql` | 40 | ⬜ لسه |
| `supabase/migrations/0168_transfer_own_side_is_the_accounts.sql` | 39 | ⬜ لسه |
| `supabase/seed/testdata12-models-and-stock.sql` | 39 | ⬜ لسه |
| `supabase/migrations/0097_supplier_returns_grouped_by_their_document.sql` | 38 | ⬜ لسه |
| `supabase/migrations/0118_the_order_the_events_happened_in.sql` | 38 | ⬜ لسه |
| `supabase/migrations/0143_self_attendance_only.sql` | 38 | ⬜ لسه |
| `supabase/migrations/0167_image_order_uses_the_storefront_catalog_gate.sql` | 38 | ⬜ لسه |
| `supabase/migrations/0177_the_label_design_can_be_granted.sql` | 38 | ⬜ لسه |
| `supabase/migrations/0197_a_transfer_leaves_from_the_accounts_own_place.sql` | 38 | ⬜ لسه |
| `supabase/migrations/0209_a_signed_in_member_can_read_their_companys_roles.sql` | 38 | ⬜ لسه |
| `supabase/migrations/0255_a_second_till_is_told_the_shift_is_open.sql` | 38 | ⬜ لسه |
| `supabase/tests/69_branch_contact_details.test.sql` | 38 | ⬜ لسه |
| `supabase/migrations/0040_branch_data_isolation.sql` | 37 | ⬜ لسه |
| `supabase/migrations/0048_server_operator_no_pgcrypto.sql` | 37 | ⬜ لسه |
| `supabase/migrations/0072_cashbox_balances_show_closed.sql` | 37 | ⬜ لسه |
| `supabase/migrations/0149_drop_training.sql` | 37 | ⬜ لسه |
| `supabase/migrations/0191_an_account_cannot_promote_itself.sql` | 37 | ⬜ لسه |
| `supabase/migrations/0075_shift_records_expected_cash.sql` | 36 | ⬜ لسه |
| `supabase/migrations/0139_a_cashbox_reaches_the_branch.sql` | 36 | ⬜ لسه |
| `supabase/migrations/0205_a_draft_transfer_can_be_deleted.sql` | 36 | ⬜ لسه |
| `supabase/migrations/0015_authenticated_rls_table_grants.sql` | 35 | ⬜ لسه |
| `supabase/migrations/0058_product_image_order.sql` | 35 | ⬜ لسه |
| `supabase/migrations/0148_remove_qa_accounts.sql` | 35 | ⬜ لسه |
| `supabase/seed/testdata12-leaves-and-holidays.sql` | 35 | ⬜ لسه |
| `scripts/create-demo-users.mjs` | 34 | ⬜ لسه |
| `supabase/migrations/0020_biggest_unpublish_placeholder_policies.sql` | 34 | ⬜ لسه |
| `supabase/migrations/0054_branch_role_absorbs_cashier_and_accountant.sql` | 34 | ⬜ لسه |
| `supabase/migrations/0106_a_sale_is_one_thing_whether_rung_or_fulfilled.sql` | 34 | ⬜ لسه |
| `supabase/migrations/0115_a_retry_reopens_what_the_shop_refused.sql` | 34 | ⬜ لسه |
| `supabase/migrations/0171_warehouse_ships_the_order.sql` | 34 | ⬜ لسه |
| `docs/CHANGELOG-SERVER-2.5.6.md` | 33 | ⬜ لسه |
| `supabase/migrations/0067_relabel_lapsed_holds.sql` | 33 | ⬜ لسه |
| `supabase/tests/01_helpers.sql` | 33 | ⬜ لسه |
| `scripts/setup-admin-env.ps1` | 32 | ⬜ لسه |
| `supabase/migrations/0043_restore_branch_transfer_requests.sql` | 32 | ⬜ لسه |
| `supabase/migrations/0084_expected_cash_takes_refunds_and_expenses.sql` | 32 | ⬜ لسه |
| `supabase/migrations/0136_a_device_says_what_it_knows.sql` | 32 | ⬜ لسه |
| `supabase/migrations/0155_custom_set_respects_active.sql` | 32 | ⬜ لسه |
| `supabase/migrations/0258_supplier_returns_belong_to_their_branch.sql` | 32 | ⬜ لسه |
| `supabase/tests/63_escalation.test.sql` | 32 | ⬜ لسه |
| `supabase/migrations/0226_reservations_are_taken_one_at_a_time.sql` | 31 | ⬜ لسه |
| `apps/server-agent/package.json` | 30 | ⬜ لسه |
| `docs/WINDOWS-WISHLIST-AND-SERVER-HEALTH.md` | 30 | ⬜ لسه |
| `supabase/migrations/0061_set_variant_price.sql` | 30 | ⬜ لسه |
| `supabase/migrations/0085_sale_lines_keep_the_name_they_were_sold_under.sql` | 30 | ⬜ لسه |
| `supabase/migrations/0119_the_offices_supplier_list_reaches_the_branch.sql` | 30 | ⬜ لسه |
| `supabase/migrations/0210_the_catalogue_page_has_the_indexes_it_reads.sql` | 30 | ⬜ لسه |
| `supabase/migrations/0218_seven_columns_nobody_reads_leave.sql` | 30 | ⬜ لسه |
| `supabase/migrations/0225_profiles_admin.sql` | 30 | ⬜ لسه |
| `supabase/migrations/0254_a_branch_carries_its_address_and_phone.sql` | 30 | ⬜ لسه |
| `packages/domain/src/sku.ts` | 29 | ⬜ لسه |
| `scripts/sync-brand-assets.mjs` | 29 | ⬜ لسه |
| `supabase/migrations/0062_size_price_ranges.sql` | 29 | ⬜ لسه |
| `supabase/migrations/0176_the_label_design_lives_in_the_database.sql` | 29 | ⬜ لسه |
| `supabase/migrations/0031_cashbox_ledger.sql` | 28 | ⬜ لسه |
| `supabase/migrations/0041_availability_includes_warehouse.sql` | 28 | ⬜ لسه |
| `supabase/migrations/0257_the_lines_of_a_stock_count_are_visible.sql` | 28 | ⬜ لسه |
| `docs/CHANGELOG-SERVER-2.5.8.md` | 27 | ⬜ لسه |
| `supabase/migrations/0046_fast_inventory_balances.sql` | 27 | ⬜ لسه |
| `supabase/migrations/0056_accounting_belongs_to_admin_not_branch.sql` | 27 | ⬜ لسه |
| `supabase/migrations/0077_expense_role_scope.sql` | 27 | ⬜ لسه |
| `supabase/migrations/0088_the_anonymous_role_executes_no_function.sql` | 27 | ⬜ لسه |
| `supabase/migrations/0202_a_transfer_list_is_the_transfers_you_are_part_of.sql` | 27 | ⬜ لسه |
| `docs/CHANGELOG-SERVER-2.5.7.md` | 26 | ⬜ لسه |
| `scripts/rebuild-native-for-electron.mjs` | 26 | ⬜ لسه |
| `supabase/migrations/0035_role_scoped_rls_money_and_permissions.sql` | 26 | ⬜ لسه |
| `supabase/migrations/0064_variant_price_in_change_log.sql` | 26 | ⬜ لسه |
| `supabase/migrations/0111_a_stock_keeper_sees_their_own_branch.sql` | 26 | ⬜ لسه |
| `supabase/migrations/0175_the_warehouse_can_read_the_order_it_ships.sql` | 26 | ⬜ لسه |
| `supabase/migrations/0196_the_stock_keeper_can_see_the_online_pool.sql` | 26 | ⬜ لسه |
| `supabase/migrations/0214_a_draft_belongs_to_the_side_that_wrote_it.sql` | 26 | ⬜ لسه |
| `docs/ARCHITECTURE.md` | 25 | ⬜ لسه |
| `scripts/embed-brand-logo.mjs` | 25 | ⬜ لسه |
| `supabase/migrations/0160_availability_by_location.sql` | 25 | ⬜ لسه |
| `docs/CHANGELOG-2.9.3.md` | 24 | ⬜ لسه |
| `docs/store-insights-provider-usage.md` | 24 | ⬜ لسه |
| `supabase/migrations/0135_a_price_cannot_sit_below_its_own_sizes.sql` | 24 | ⬜ لسه |
| `supabase/migrations/0170_permission_scope_comes_from_the_account.sql` | 24 | ⬜ لسه |
| `supabase/migrations/0192_the_online_account_reads_the_online_stock.sql` | 24 | ⬜ لسه |
| `supabase/migrations/0003_rls_hardening.sql` | 23 | ⬜ لسه |
| `supabase/migrations/0029_order_payment_guard_by_role.sql` | 23 | ⬜ لسه |
| `supabase/migrations/0090_names_search_without_their_arabic_marks.sql` | 23 | ⬜ لسه |
| `supabase/tests/05_fixtures.sql` | 23 | ⬜ لسه |
| `supabase/tests/72_a_shipment_can_come_back.test.sql` | 23 | ⬜ لسه |
| `apps/server-agent/src/http.ts` | 22 | ⬜ لسه |
| `docs/CHANGELOG-2.9.4.md` | 22 | ⬜ لسه |
| `docs/GO-LIVE-CHECKLIST.md` | 22 | ⬜ لسه |
| `supabase/migrations/0026_service_role_grants_and_auth_repair.sql` | 22 | ⬜ لسه |
| `supabase/migrations/0060_branch_reads_other_branch_balances.sql` | 22 | ⬜ لسه |
| `supabase/migrations/0065_reserve_respects_hold_policy.sql` | 22 | ⬜ لسه |
| `supabase/migrations/0249_the_bootstrap_has_no_main_branch.sql` | 22 | ⬜ لسه |
| `supabase/rollbacks/0259_rollback.sql` | 22 | ⬜ لسه |
| `apps/server-agent/scripts/apply-schema.mjs` | 21 | ⬜ لسه |
| `supabase/migrations/0042_transfers_branch_scope.sql` | 21 | ⬜ لسه |
| `supabase/migrations/0068_revoke_browser_execute_on_sync_and_stock.sql` | 21 | ⬜ لسه |
| `supabase/migrations/0248_the_policy_helpers_answer_a_visitor.sql` | 21 | ⬜ لسه |
| `supabase/migrations/0253_a_branch_sees_the_online_orders.sql` | 20 | ⬜ لسه |
| `docs/AUDIT-PROGRESS.md` | 19 | ⬜ لسه |
| `supabase/migrations/0121_a_held_return_links_when_its_sale_arrives.sql` | 19 | ⬜ لسه |
| `supabase/migrations/0178_the_label_design_records_who_changed_it.sql` | 19 | ⬜ لسه |
| `supabase/migrations/0182_a_grant_can_be_ended_before_its_clock.sql` | 19 | ⬜ لسه |
| `supabase/migrations/0256_the_shift_guard_sees_every_branch.sql` | 19 | ⬜ لسه |
| `supabase/tests/08_location_availability.test.sql` | 19 | ⬜ لسه |
| `supabase/migrations/0112_the_accountant_reads_the_shifts_and_the_audit_trail.sql` | 18 | ⬜ لسه |
| `supabase/rollbacks/0257_rollback.sql` | 18 | ⬜ لسه |
| `supabase/seed/testdata12-rollback.sql` | 18 | ⬜ لسه |
| `scripts/settings-catalogue.mjs` | 17 | ⬜ لسه |
| `supabase/migrations/0083_every_sale_leaves_an_audit_row.sql` | 17 | ⬜ لسه |
| `supabase/migrations/0224_profiles_directory.sql` | 17 | ⬜ لسه |
| `supabase/rollbacks/0260_rollback.sql` | 17 | ⬜ لسه |
| `supabase/migrations/0053_revoke_sessions_counts_real_sessions.sql` | 16 | ⬜ لسه |
| `scripts/postgres-binaries.sha256` | 15 | ⬜ لسه |
| `scripts/start-local-stack.ps1` | 15 | ⬜ لسه |
| `supabase/migrations/0018_biggest_catalog_permissions_and_safe_publish.sql` | 15 | ⬜ لسه |
| `supabase/migrations/0146_retire_branch_manager_label.sql` | 15 | ⬜ لسه |
| `supabase/migrations/0170_branches_view_permission.sql` | 15 | ⬜ لسه |
| `docs/CHANGELOG-2.9.2.md` | 14 | ⬜ لسه |
| `scripts/build-sql-bundle.mjs` | 14 | ⬜ لسه |
| `supabase/tests/README.md` | 14 | ⬜ لسه |
| `packages/domain/package.json` | 13 | ⬜ لسه |
| `supabase/migrations/0055_audit_read_for_branch_role.sql` | 13 | ⬜ لسه |
| `supabase/migrations/0200_roles_can_be_read_by_the_console.sql` | 13 | ⬜ لسه |
| `apps/server-agent/assets/installer.nsh` | 12 | ⬜ لسه |
| `supabase/migrations/0233_the_warehouse_buys_and_needs_the_cost.sql` | 12 | ⬜ لسه |
| `supabase/reset-project.sql` | 12 | ⬜ لسه |
| `supabase/rollbacks/0258_rollback.sql` | 12 | ⬜ لسه |
| `packages/domain/src/phone.ts` | 11 | ⬜ لسه |
| `supabase/migrations/0049_server_operator_hidden_from_others.sql` | 11 | ⬜ لسه |
| `supabase/migrations/0046a_app_role_values.sql` | 10 | ⬜ لسه |
| `supabase/config.toml` | 9 | ⬜ لسه |
| `supabase/migrations/0025_backup_runs_rls.sql` | 9 | ⬜ لسه |
| `supabase/migrations/0186_a_fresh_build_drops_the_overloads_production_no_longer_has.sql` | 9 | ⬜ لسه |
| `supabase/migrations/0189_the_discount_function_answers_the_console_only.sql` | 9 | ⬜ لسه |
| `supabase/migrations/0016_manual_super_admin_provisioning.sql` | 8 | ⬜ لسه |
| `supabase/migrations/0234_dropping_two_tables_nothing_reads.sql` | 8 | ⬜ لسه |
| `docs/DESIGN-SYSTEM.md` | 7 | ⬜ لسه |
| `docs/PRODUCT-MODULES.md` | 7 | ⬜ لسه |
| `packages/domain/src/index.ts` | 7 | ⬜ لسه |
| `supabase/migrations/0151_restore_sales_unified_grants.sql` | 7 | ⬜ لسه |
| `packages/domain/src/attendance.ts` | 6 | ⬜ لسه |
| `scripts/build-branch-windows.ps1` | 6 | ⬜ لسه |
| `supabase/migrations/0129_the_store_reservation_minutes_duplicate_comes_off_the_screen.sql` | 6 | ⬜ لسه |
| `supabase/migrations/0144_branch_role_value.sql` | 6 | ⬜ لسه |
| `supabase/migrations/0172_warehouse_can_see_online_orders.sql` | 6 | ⬜ لسه |
| `supabase/migrations/0173_social_verifies_payment.sql` | 6 | ⬜ لسه |
| `packages/domain/src/inventory.ts` | 4 | ⬜ لسه |
| `supabase/seed/testdata12-leaves-rollback.sql` | 4 | ⬜ لسه |
| `packages/domain/src/domain.test.ts` | 3 | ⬜ لسه |
| `packages/domain/src/money.ts` | 3 | ⬜ لسه |
| `packages/domain/src/permissions.ts` | 3 | ⬜ لسه |
| `packages/domain/src/sync.ts` | 3 | ⬜ لسه |
| `supabase/migrations/0014_store_order_tracking.sql` | 3 | ⬜ لسه |
| `apps/server-agent/tsconfig.json` | 1 | ⬜ لسه |

## الـAPI والمتجر

152 ملف / 6,151 سطر — اتراجع 0.

| الملف | سطور | الحالة |
|---|---:|---|
| `apps/api/src/index.ts` | 1818 | 🟡 جزئي — مسار /v1/sync/push اتراجع (عيب اتصلح)؛ الباقي لسه |
| `apps/store/src/app/globals.css` | 526 | ⬜ لسه |
| `apps/api/package-lock.json` | 458 | ⛔ ملف قفل مولّد — مش كود |
| `apps/store/src/lib/catalog.ts` | 221 | ⬜ لسه |
| `apps/api/src/product-import.ts` | 178 | ⬜ لسه |
| `apps/store/src/components/store-shell.tsx` | 168 | ⬜ لسه |
| `apps/store/src/components/catalog-view.tsx` | 148 | ⬜ لسه |
| `apps/api/src/provider-usage.ts` | 125 | ⬜ لسه |
| `apps/api/src/insights.test.ts` | 102 | ⬜ لسه |
| `apps/store/src/components/pages/checkout-page.tsx` | 102 | ⬜ لسه |
| `apps/store/src/app/api/order-status/route.ts` | 97 | ⬜ لسه |
| `apps/store/src/components/pages/product-islands.tsx` | 96 | ⬜ لسه |
| `apps/store/src/components/store-provider.tsx` | 96 | ⬜ لسه |
| `apps/store/src/app/layout.tsx` | 84 | ⬜ لسه |
| `apps/store/src/app/products/[slug]/page.tsx` | 82 | ⬜ لسه |
| `apps/store/src/lib/store-api.ts` | 79 | ⬜ لسه |
| `apps/store/src/lib/use-catalog.ts` | 70 | ⬜ لسه |
| `apps/api/src/rate-limit-memory.test.ts` | 64 | ⬜ لسه |
| `apps/api/src/product-import.test.ts` | 61 | ⬜ لسه |
| `apps/store/src/app/size-guide/page.tsx` | 55 | ⬜ لسه |
| `apps/store/src/app/api/revalidate/route.ts` | 54 | ⬜ لسه |
| `apps/store/src/components/store-insights.tsx` | 54 | ⬜ لسه |
| `apps/store/src/app/offers/page.tsx` | 53 | ⬜ لسه |
| `apps/store/src/lib/use-storefront.ts` | 53 | ⬜ لسه |
| `apps/api/src/rate-limit.ts` | 52 | ⬜ لسه |
| `apps/api/src/catalog-media.test.ts` | 51 | ⬜ لسه |
| `apps/store/src/app/account/account-client.tsx` | 48 | ⬜ لسه |
| `apps/store/src/components/home-page-client.tsx` | 47 | ⬜ لسه |
| `apps/store/src/middleware.ts` | 45 | ⬜ لسه |
| `apps/api/src/routes-guard.test.ts` | 43 | ⬜ لسه |
| `apps/store/src/app/about/page.tsx` | 41 | ⬜ لسه |
| `apps/store/src/components/branch-card.tsx` | 41 | ⬜ لسه |
| `apps/store/src/app/contact/page.tsx` | 40 | ⬜ لسه |
| `apps/store/src/app/shipping-returns/page.tsx` | 37 | ⬜ لسه |
| `apps/store/src/app/collections/[slug]/page.tsx` | 34 | ⬜ لسه |
| `apps/store/src/components/pages/cart-page.tsx` | 34 | ⬜ لسه |
| `apps/store/src/lib/dismissable.ts` | 33 | ⬜ لسه |
| `apps/store/next.config.ts` | 31 | ⬜ لسه |
| `apps/api/src/store-insights.ts` | 30 | ⬜ لسه |
| `apps/store/src/lib/maintenance.ts` | 30 | ⬜ لسه |
| `apps/store/src/components/pages/product-detail.tsx` | 29 | ⬜ لسه |
| `apps/store/src/components/product-card.tsx` | 28 | ⬜ لسه |
| `apps/store/src/lib/governorates.ts` | 28 | ⬜ لسه |
| `apps/store/src/app/branches/page.tsx` | 27 | ⬜ لسه |
| `apps/store/tsconfig.json` | 27 | ⬜ لسه |
| `apps/store/package.json` | 26 | ⬜ لسه |
| `apps/api/package.json` | 24 | ⬜ لسه |
| `apps/api/tsconfig.json` | 24 | ⬜ لسه |
| `apps/api/src/rate-limit.test.ts` | 22 | ⬜ لسه |
| `apps/store/src/app/account/layout.tsx` | 22 | ⬜ لسه |
| `apps/store/src/components/store-pixel.tsx` | 22 | ⬜ لسه |
| `apps/store/src/app/page.tsx` | 21 | ⬜ لسه |
| `apps/store/src/app/manifest.ts` | 20 | ⬜ لسه |
| `apps/store/src/app/wishlist/wishlist-client.tsx` | 19 | ⬜ لسه |
| `apps/store/src/app/shop/page.tsx` | 18 | ⬜ لسه |
| `apps/store/src/app/collections/[slug]/not-found.tsx` | 17 | ⬜ لسه |
| `apps/store/src/app/collections/page.tsx` | 17 | ⬜ لسه |
| `apps/api/wrangler.toml` | 15 | ⬜ لسه |
| `apps/store/src/lib/storefront.ts` | 15 | ⬜ لسه |
| `apps/store/src/app/wishlist/layout.tsx` | 14 | ⬜ لسه |
| `apps/store/src/app/checkout/page.tsx` | 13 | ⬜ لسه |
| `apps/store/src/app/sitemap.ts` | 13 | ⬜ لسه |
| `apps/store/src/components/empty-state.tsx` | 13 | ⬜ لسه |
| `apps/store/src/components/offers.module.css` | 12 | ⬜ لسه |
| `apps/store/src/lib/customer-errors.ts` | 12 | ⬜ لسه |
| `apps/store/src/app/search/page.tsx` | 11 | ⬜ لسه |
| `apps/store/src/app/robots.ts` | 10 | ⬜ لسه |
| `apps/store/src/lib/store-env.ts` | 10 | ⬜ لسه |
| `apps/store/src/app/new-arrivals/page.tsx` | 9 | ⬜ لسه |
| `apps/store/public/demo-media/branch-dalx.svg` | 7 | ⬜ لسه |
| `apps/store/public/demo-media/branch-dcai.svg` | 7 | ⬜ لسه |
| `apps/store/public/demo-media/branch-dtnt.svg` | 7 | ⬜ لسه |
| `apps/store/next-env.d.ts` | 6 | ⬜ لسه |
| `apps/store/src/app/cart/page.tsx` | 6 | ⬜ لسه |
| `apps/store/src/app/error.tsx` | 6 | ⬜ لسه |
| `apps/store/src/app/global-error.tsx` | 6 | ⬜ لسه |
| `apps/store/src/app/account/page.tsx` | 5 | ⬜ لسه |
| `apps/store/src/app/wishlist/page.tsx` | 5 | ⬜ لسه |
| `apps/store/src/components/store-loading.tsx` | 3 | ⬜ لسه |
| `apps/store/src/app/not-found.tsx` | 2 | ⬜ لسه |
| `apps/store/postcss.config.mjs` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0001-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0001-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0001-3.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0002-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0002-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0002-3.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0003-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0003-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0003-3.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0004-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0004-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0005-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0005-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0006-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0006-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0006-3.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0007-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0007-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0008-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0008-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0009-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0009-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0010-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0010-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0010-3.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0011-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0011-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0012-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0012-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0012-3.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0013-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0013-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0014-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0014-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0015-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0015-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0016-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0016-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0017-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0017-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0018-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0018-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0019-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0019-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0020-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0020-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0020-3.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0021-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0021-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0021-3.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0022-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0022-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0023-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0023-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0024-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0024-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0025-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0025-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0026-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0026-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0026-3.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0027-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0027-2.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0027-3.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0028-1.svg` | 1 | ⬜ لسه |
| `apps/store/public/demo-media/m0028-2.svg` | 1 | ⬜ لسه |
| `apps/store/src/app/collections/[slug]/loading.tsx` | 1 | ⬜ لسه |
| `apps/store/src/app/new-arrivals/loading.tsx` | 1 | ⬜ لسه |
| `apps/store/src/app/search/loading.tsx` | 1 | ⬜ لسه |
| `apps/store/src/app/shop/loading.tsx` | 1 | ⬜ لسه |
| `apps/store/tsconfig.tsbuildinfo` | 1 | ⬜ لسه |

## لوحة الإدارة

86 ملف / 11,870 سطر — اتراجع 0.

| الملف | سطور | الحالة |
|---|---:|---|
| `apps/admin/src/components/server-panels.tsx` | 1593 | ⬜ لسه |
| `apps/admin/src/components/dashboard.tsx` | 1330 | ⬜ لسه |
| `apps/admin/src/app/globals.css` | 958 | ⬜ لسه |
| `apps/admin/src/components/governance-panels.tsx` | 860 | ⬜ لسه |
| `apps/admin/src/components/dashboard-panels.tsx` | 638 | ⬜ لسه |
| `apps/admin/src/app/storefront/page.tsx` | 565 | ⬜ لسه |
| `apps/admin/src/components/attendance-ops-panel.tsx` | 470 | ⬜ لسه |
| `apps/admin/src/components/data-table.tsx` | 440 | ⬜ لسه |
| `apps/admin/src/components/orders-panel.tsx` | 438 | ⬜ لسه |
| `apps/admin/src/components/custom-roles-panel.tsx` | 223 | ⬜ لسه |
| `apps/admin/src/lib/invoice-document.ts` | 217 | ⬜ لسه |
| `apps/admin/src/components/staff-accounts.tsx` | 194 | ⬜ لسه |
| `apps/admin/src/components/attendance-board.tsx` | 175 | ⬜ لسه |
| `apps/admin/src/components/storefront-editors.tsx` | 160 | ⬜ لسه |
| `apps/admin/src/lib/permission-labels.ts` | 160 | ⬜ لسه |
| `apps/admin/src/components/overview-panel.tsx` | 159 | ⬜ لسه |
| `apps/admin/src/lib/xlsx.ts` | 148 | ⬜ لسه |
| `apps/admin/src/lib/transfer-note.ts` | 143 | ⬜ لسه |
| `apps/admin/src/components/variant-picker.tsx` | 139 | ⬜ لسه |
| `apps/admin/src/components/product-sales-panel.tsx` | 135 | ⬜ لسه |
| `apps/admin/src/components/notification-bell.tsx` | 134 | ⬜ لسه |
| `apps/admin/src/components/device-settings-panel.tsx` | 124 | ⬜ لسه |
| `apps/admin/src/components/reports-panel.tsx` | 120 | ⬜ لسه |
| `apps/admin/src/lib/invoice-document.test.ts` | 118 | ⬜ لسه |
| `apps/admin/src/components/notification-settings.tsx` | 97 | ⬜ لسه |
| `apps/admin/src/components/online-payments-panel.tsx` | 96 | ⬜ لسه |
| `apps/admin/src/components/receipt-design-panel.tsx` | 92 | ⬜ لسه |
| `apps/admin/src/lib/table-utils.ts` | 87 | ⬜ لسه |
| `apps/admin/src/lib/transfer-actions.test.ts` | 87 | ⬜ لسه |
| `apps/admin/src/components/product-import-panel.tsx` | 86 | ⬜ لسه |
| `apps/admin/src/lib/format.ts` | 82 | ⬜ لسه |
| `apps/admin/src/app/auth/callback/page.tsx` | 78 | ⬜ لسه |
| `apps/admin/src/components/store-insights-panel.tsx` | 78 | ⬜ لسه |
| `apps/admin/src/components/provider-usage-panel.tsx` | 76 | ⬜ لسه |
| `apps/admin/src/lib/catalog-requests.ts` | 74 | ⬜ لسه |
| `apps/admin/src/components/table-pager.tsx` | 67 | ⬜ لسه |
| `apps/admin/src/lib/read-back.test.ts` | 67 | ⬜ لسه |
| `apps/admin/src/lib/row-verify.ts` | 62 | ⬜ لسه |
| `apps/admin/src/lib/row-verify.test.ts` | 58 | ⬜ لسه |
| `apps/admin/src/lib/supabase.ts` | 54 | ⬜ لسه |
| `apps/admin/src/lib/transfer-actions.ts` | 54 | ⬜ لسه |
| `apps/admin/src/lib/table-utils.test.ts` | 51 | ⬜ لسه |
| `apps/admin/src/lib/dates.ts` | 44 | ⬜ لسه |
| `apps/admin/src/lib/stock-counts.test.ts` | 43 | ⬜ لسه |
| `apps/admin/src/components/insights.module.css` | 42 | ⬜ لسه |
| `apps/admin/src/app/api/keepalive/route.ts` | 41 | ⬜ لسه |
| `apps/admin/src/lib/transfer-result.ts` | 39 | ⬜ لسه |
| `apps/admin/next.config.ts` | 38 | ⬜ لسه |
| `apps/admin/src/lib/print-document.ts` | 38 | ⬜ لسه |
| `apps/admin/src/components/print-action.tsx` | 37 | ⬜ لسه |
| `apps/admin/src/lib/transfer-result.test.ts` | 37 | ⬜ لسه |
| `apps/admin/package.json` | 36 | ⬜ لسه |
| `apps/admin/src/lib/read-back.ts` | 36 | ⬜ لسه |
| `apps/admin/src/lib/revalidate-store.ts` | 36 | ⬜ لسه |
| `apps/admin/src/lib/stock-counts.ts` | 34 | ⬜ لسه |
| `apps/admin/src/lib/dismissable.ts` | 33 | ⬜ لسه |
| `apps/admin/tsconfig.json` | 31 | ⬜ لسه |
| `apps/admin/src/lib/authed-fetch.ts` | 30 | ⬜ لسه |
| `apps/admin/src/components/collapsible.tsx` | 24 | ⬜ لسه |
| `apps/admin/src/lib/supabase-call.ts` | 24 | ⬜ لسه |
| `apps/admin/src/lib/errors.ts` | 21 | ⬜ لسه |
| `apps/admin/src/lib/report-loading.ts` | 21 | ⬜ لسه |
| `apps/admin/src/lib/attendance-scope.ts` | 18 | ⬜ لسه |
| `apps/admin/src/app/layout.tsx` | 17 | ⬜ لسه |
| `apps/admin/src/components/panel-boundary.tsx` | 17 | ⬜ لسه |
| `apps/admin/src/lib/availability.ts` | 17 | ⬜ لسه |
| `apps/admin/src/lib/phone.ts` | 14 | ⬜ لسه |
| `apps/admin/src/lib/report-loading.test.ts` | 14 | ⬜ لسه |
| `apps/admin/src/lib/attendance-scope.test.ts` | 13 | ⬜ لسه |
| `apps/admin/src/lib/settings-consumers.json` | 13 | ⬜ لسه |
| `apps/admin/src/components/busy-button.tsx` | 11 | ⬜ لسه |
| `apps/admin/src/lib/permission-labels.test.ts` | 11 | ⬜ لسه |
| `apps/admin/src/lib/branches.ts` | 10 | ⬜ لسه |
| `apps/admin/next-env.d.ts` | 6 | ⬜ لسه |
| `apps/admin/src/app/error.tsx` | 6 | ⬜ لسه |
| `apps/admin/src/app/global-error.tsx` | 6 | ⬜ لسه |
| `apps/admin/src/app/robots.ts` | 6 | ⬜ لسه |
| `apps/admin/vercel.json` | 5 | ⬜ لسه |
| `apps/admin/src/lib/brand-logo.ts` | 4 | ⬜ لسه |
| `apps/admin/src/app/register-sw.tsx` | 3 | ⬜ لسه |
| `apps/admin/src/app/manifest.ts` | 2 | ⬜ لسه |
| `apps/admin/postcss.config.mjs` | 1 | ⬜ لسه |
| `apps/admin/public/sw.js` | 1 | ⬜ لسه |
| `apps/admin/src/app/not-found.tsx` | 1 | ⬜ لسه |
| `apps/admin/src/app/page.tsx` | 1 | ⬜ لسه |
| `apps/admin/tsconfig.tsbuildinfo` | 1 | ⬜ لسه |

## الملاحظات المسجّلة

### `apps/branch-agent/src/mirror.ts`

اتقرا كامل. ده نسخة الفرع على التل للسcreens الأوفلاين. **اللي يهم في السؤال عن «شغل اتعلّم من غير تأكيد»:** طابور `cloud_outbox` (طلبات التحويل) بيعلّم الصف `sent` **بس** بعد ما الـRPC يرجع 2xx؛ أي خطأ شبكة أو 5xx بيرجّعه `pending` وبيوقف الطابور (مش بيعدّيه)، والرفض الحقيقي (4xx مسمّى) بس هو اللي بيتسجّل `rejected`. و`store()` بيرفض يمسح جدول لو الرد فاضي مع إن عندنا نسخة — عشان ميرور فاضي ما يبقاش «مفيش بيانات». `mirror.ts` مابيلمسش `outbox` بتاع المزامنة خالص.

### `apps/branch-agent/src/db.ts`

اتقرا كامل. مخطط SQLite المحلي + إضافات أعمدة في المكان (`alter table` متكرر آمن). `writePendingCountFile` بيعدّ **كل** الحالات غير `synced` في الطابورين (`outbox` + `cloud_outbox`) — فالملف اللي المُلغي بيقراه ما يقولش «مفيش حاجة معلّقة» وفيه فواتير لسه على الجهاز. WAL + foreign_keys + busy_timeout + synchronous=FULL. سليم.

### `apps/branch-agent/src/bootstrap.ts`

اتقرا كامل. كل صفحة بتتكتب مع مؤشر تقدّمها في **ترانزاكشن واحد**، وفيه حارس ضد سيرفر مابيقدّمش المؤشر (`BOOTSTRAP_CURSOR_STALLED`)، و409 من `/complete` بيصفّر التقدّم ويبدأ من الأول، و`bootstrapped=1` بيتكتب **بعد** ما السيرفر يأكّد الأعداد. الحصص: البوت‌ستراب بيحدّث الحصة بس ومابيلمسش `on_hand` (الرف بتاع الفرع ملك الفرع)، وبيحسب السقف = المتبقي.

**ملاحظة صغيرة (مش عيب مؤكد):** في مسار الـLAN (`settings`) الـ`default_value` النصي بيتخزّن بـ`JSON.stringify` (بين قوسين)، وفي مسار السحابة (`setting_definitions`) بيتخزّن خام. القارئ (`heartbeat.ts` → `unquote`) بيشيل القوسين فالاتنين بيقروا صح — بس ده اختلاف شكل بين مسارين لنفس القيمة، ويستاهل توحيد لو حد لمس الكود ده تاني.

### `apps/branch-agent/src/sync.ts`

اتقرا كامل. اللي بيعمله: دفعات ١٠٠ حدث × ٢٠ دفعة في الدورة، الرفض نهائي بيتسجل rejected بعد ٥ محاولات والبقية blocked بإعادة كل ٣٠ دقيقة، والـcursor بيتقدّم في نفس ترانزاكشن تطبيق التغييرات. عقود الرد متطابقة مع الـAPI (اللي مش في refused = اتطبق)، و`sendHeartbeat` بتمسك أخطاءها فمفيش unhandled rejection.

**العيب اللي طلع من وراه (في الـAPI، اتصلح):** في `POST /v1/sync/push` كان `const refused = batchError ? [] : ...`. لو قراءة جدول `outbox` فشلت (خطأ عابر)، الرد كان بيقول «مفيش حاجة اترفضت»، والتِل بيقرا ده «كله اتطبق» — **يعني لحد ١٠٠ عملية بيع تخرج من طابور الجهاز على أساس SELECT فاشل**. بقى الرد 503 `SYNC_STATE_UNAVAILABLE` والتِل بيعتبره «جرّب تاني»، والإدخال idempotent بالـevent id فالretry آمن.

### `apps/branch-agent/src/shift-identity.ts`

١٣ سطر، اتراجع كامل. القاعدة: لو المكتب عنده وردية الفرع النهاردة، التِل يتبنّى **id** المكتب (وقت الفتح ووقت الإغلاق) مش id بتاعه، عشان إغلاق الدرج ما يترفضش بـSHIFT_NOT_FOUND والفلوس توصل المكتب. سليم.

### `apps/branch-agent/src/staff-auth.ts`

اتقرا كامل. scrypt + timingSafeEqual، قفل ٥ محاولات لمدة دقيقة لكل إيميل، جلسة ١٢ ساعة مع توكنات مخزّنة سيرفر-سايد، و«الاعتماد القديم» (٣٦٥ يوم) بيسجّل إنه قديم بدل ما يقفل التِل، وصلاحيات من مصفوفة الشركة مش من اسم الدور.

**عيب اتصلح:** التحقق من فرع الجهاز كان بيقرا `process.env.BRANCH_ID` بس. على تِل متظبّط «على مستوى الشركة» المتغيّر ده فاضي، فالموظف بتاع الفرع كان بيترفض بـ`BRANCH_NOT_SET` — **التِل ما ينفعش يتعمل له تسجيل دخول أصلًا** مع إن الجهاز له فرع (الـcontext بيسمّيه، والمزامنة بتسجّل تحته). بقى بيستخدم `workingBranchId(null)` زي باقي البرنامج.

### `apps/branch-agent/src/sales.ts`

read in full (310 lines)

- Selling price comes from the branch price list, never from the screen; the declared discount must equal list price minus charged price, and pos.max_discount_percent is enforced when it has arrived.
- Stock is checked per variant, not per line: the same size rung up as two lines cannot sell more than the shelf holds.
- Invoice-number collision is handled: a number already used by a different sale is re-minted (50 tries) or the sale is refused with INVOICE_NUMBER_UNAVAILABLE; a genuine retry returns the existing sale with duplicate:true.
- Returns refund the paid share of the returned units using the same rule as post_sale_return (0078/0080), consume units from the front of the invoice lines, and cap at the money actually collected.
- A return is refused when the branch has no active cashbox (after the till has heard from the server) and when the drawer cannot cover the cash share of the refund (INSUFFICIENT_DRAWER).
- Observation: the till refuses a partly paid invoice outright ("الفاتورة غير مسددة بالكامل"), so credit/partial sales are impossible by design. If the shop wants them, that is a product decision, not a bug.
- ~~Observation: a return restores offline_quota without a cap.~~ **اتصلح (d501d2a1d + الكوميت اللي بعده):** الحصة بقت بترجع بس لحد التخصيص. صف جديد `stock_balances.offline_quota_allocated` بيحفظ السقف، وبيتكتب في التلات أماكن اللي الحصة بتتكتب فيها (المزامنة بالسقف الحقيقي `allocated`، والـbootstrap والـprovision بأقل قيمة آمنة = المتبقي). المرتجع بقى `min(offline_quota+?, ceiling)`، فوحدة اتباعت فوق الحصة ورجعت مش بترفعها فوق التخصيص، ولو المكتب قلّل التخصيص في السكة المرتجع مش بيتعدّى السقف الجديد. مغطى بـ٤ تيستات: بيع ٨ على حصة ٥ ومرتجع ٨ → الحصة ٥؛ مرتجع جوه الحصة بيرجّع بالظبط؛ تخصيص أقل واصل من السحابة بيقلّل السقف؛ البيع مش بيغيّر التخصيص.

