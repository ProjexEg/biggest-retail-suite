-- 0151: the grants the recreated view lost.
--
-- 0149 dropped and recreated sales_unified without the training column. A recreated view carries only the default
-- privileges, so the console's own role could no longer read it and the overview reported "permission denied for
-- view sales_unified". The same grants the other reporting tables carry are restored here.

grant select on public.sales_unified to authenticated, service_role;
