-- BIGGEST: provision the FIRST Super Admin without sending any email.
-- Step 1 (one time): In Supabase Dashboard > Authentication > Users > Add user,
-- create the owner with the real email + a strong password and enable Auto Confirm User.
-- This creates the managed Auth identity without sending a confirmation email.
-- Step 2: Replace the two values below, then run this script in SQL Editor.
-- Never insert directly into auth.users/auth.identities: those are managed Auth internals.

DO $$
DECLARE
  v_email text := lower(trim('OWNER_EMAIL@example.com')); -- CHANGE THIS
  v_full_name text := trim('BIGGEST Super Admin');         -- CHANGE THIS
  v_user_id uuid;
  v_company_id uuid := '10000000-0000-4000-8000-000000000001';
  v_branch_id uuid := '20000000-0000-4000-8000-000000000001';
BEGIN
  IF v_email = 'owner_email@example.com' OR length(v_full_name) < 2 THEN
    RAISE EXCEPTION 'EDIT_OWNER_EMAIL_AND_FULL_NAME_FIRST';
  END IF;

  SELECT id INTO v_user_id
  FROM auth.users
  WHERE lower(email) = v_email AND deleted_at IS NULL
  LIMIT 1;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'AUTH_USER_NOT_FOUND: create the user in Authentication > Users first; do not use Sign Up.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_user_id AND email_confirmed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'AUTH_EMAIL_NOT_CONFIRMED: enable Auto Confirm User when creating the owner.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.profiles WHERE role = 'super_admin') THEN
    RAISE EXCEPTION 'FIRST_SUPER_ADMIN_ALREADY_EXISTS';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = v_company_id)
     OR NOT EXISTS (SELECT 1 FROM public.branches WHERE id = v_branch_id AND company_id = v_company_id AND active) THEN
    RAISE EXCEPTION 'BIGGEST_SEED_MISSING: apply migrations 0001-0006 before running this script.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v_user_id) THEN
    RAISE EXCEPTION 'PROFILE_ALREADY_EXISTS_FOR_AUTH_USER';
  END IF;

  INSERT INTO public.profiles(id, company_id, branch_id, full_name, role, active)
  VALUES (v_user_id, v_company_id, v_branch_id, v_full_name, 'super_admin', true);

  INSERT INTO public.audit_logs(company_id, actor_id, branch_id, action, entity, entity_id, after_data)
  VALUES (v_company_id, v_user_id, v_branch_id, 'auth.first_super_admin_created_manually', 'profile', v_user_id::text,
          jsonb_build_object('email', v_email, 'fullName', v_full_name, 'role', 'super_admin'));
END $$;

-- Verify the created owner (must return exactly one active super_admin row).
SELECT p.id, u.email, p.full_name, p.role, p.active, p.company_id, p.branch_id
FROM public.profiles p
JOIN auth.users u ON u.id = p.id
WHERE p.role = 'super_admin';
