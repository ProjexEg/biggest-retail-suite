-- ============================================================================
-- DEMO ONLY — إصلاح تسجيل الدخول لحسابات الديمو (demo.*@biggest.test)
-- ----------------------------------------------------------------------------
-- كان اسمه سابقًا supabase/fix-auth-login.sql في جذر المشروع، ونُقل إلى هنا لأنه لا يخص النظام الأساسي.
--
-- وظيفته: حسابات الديمو تُدرج بـ SQL مباشرة في auth.users، وهذا قد يترك صفوفًا ناقصة تجعل
--   POST /auth/v1/token?grant_type=password يرد 500 ("Database error querying schema").
-- هذا الملف يشخّص المشكلة ويُنشئ الهويات (identities) الناقصة ويؤكد البريد ويعيد ضبط كلمة مرور
-- حسابات الديمو فقط. لا يلمس أي مستخدم خارج النطاق @biggest.test في الخطوة 4.
--
-- ما الذي لم يُنقل: إصلاح أعمدة token الفارغة (NULL) جزء من النظام الأساسي ويعمل تلقائيًا ضمن
--   supabase/migrations/0026_service_role_grants_and_auth_repair.sql، لذلك لا حاجة لتكراره هنا.
-- المستخدمون الحقيقيون يُنشأون عبر Admin API (POST /v1/admin/staff/create) ولا يحتاجون هذا الملف أبدًا.
--
-- لا تشغّله على مشروع إنتاج حقيقي. آمن للتكرار ولا يحذف أي بيانات.
-- ============================================================================

-- 1) تشخيص (قبل الإصلاح)
select 'مستخدمون بأعمدة token فارغة' as check_name, count(*) as n from auth.users
 where confirmation_token is null or recovery_token is null or email_change_token_new is null or email_change is null
    or email_change_token_current is null or phone_change is null or phone_change_token is null or reauthentication_token is null
union all
select 'مستخدمون بدون هوية (identity)', count(*) from auth.users u where not exists (select 1 from auth.identities i where i.user_id = u.id)
union all
select 'Triggers مخصصة على auth.users (يجب أن تكون 0)', count(*) from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal;

-- 2) إنشاء هوية email لأي مستخدم ديمو ليس له هوية
insert into auth.identities(id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true, 'phone_verified', false), 'email', u.id::text, now(), now(), now()
from auth.users u
where u.email like 'demo.%@biggest.test' and not exists (select 1 from auth.identities i where i.user_id = u.id);

-- 3) حسابات الديمو: تأكيد البريد + إعادة ضبط كلمة المرور إلى Demo#2026-biggest
update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()),
       encrypted_password = crypt('Demo#2026-biggest', gen_salt('bf')), aud = 'authenticated', role = 'authenticated'
 where email like 'demo.%@biggest.test';

-- 4) النتيجة: كل حساب ديمو + دوره (يجب ألا يكون has_profile فارغًا)
select u.email, p.role, p.active, (p.id is not null) as has_profile
from auth.users u left join public.profiles p on p.id = u.id
where u.email like 'demo.%@biggest.test' order by u.email;
