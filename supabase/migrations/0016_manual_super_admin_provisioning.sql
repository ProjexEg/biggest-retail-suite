-- Disable browser-side first-admin self-bootstrap.
-- The first owner is provisioned manually through Supabase Auth Users + SQL profile insert.
-- Subsequent users must be created by the authenticated server-side Admin API.
REVOKE ALL ON FUNCTION public.can_bootstrap_first_admin() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.bootstrap_first_admin(text) FROM PUBLIC, anon, authenticated;

-- No public registration path is exposed by this application.
NOTIFY pgrst, 'reload schema';
