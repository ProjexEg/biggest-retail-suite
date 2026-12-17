-- 0177 let a request be as good as an approval: the write policy accepted a grant while it was still pending, so a stock
-- keeper who asked for «تصميم الملصق» could edit the design before anyone looked at the request. Asking is not being
-- given permission.
--
-- The policy now takes only an approved grant that has not expired and still has a use left, which is exactly what
-- consume_permission already demands before it spends one. A pending request, a rejected one, a used-up one and an
-- expired one all give nothing.
--
-- This is the only object in the database that decided access from permission_grants: the four functions that touch the
-- table either create a request, decide it, spend it (already strict) or expire it. So the hole was one policy wide.
drop policy if exists label_templates_write on public.label_templates;
create policy label_templates_write on public.label_templates for all
  using (
    company_id = public.current_company_id()
    and (
      public.current_app_role() = 'super_admin'
      or exists (
        select 1 from public.permission_grants g
         where g.company_id = label_templates.company_id
           and g.permission = 'labels.design'
           and g.requested_by = auth.uid()
           and g.status = 'approved'
           and (g.expires_at is null or g.expires_at > now())
           and g.remaining_uses > 0
      )
    )
  )
  with check (
    company_id = public.current_company_id()
    and (
      public.current_app_role() = 'super_admin'
      or exists (
        select 1 from public.permission_grants g
         where g.company_id = label_templates.company_id
           and g.permission = 'labels.design'
           and g.requested_by = auth.uid()
           and g.status = 'approved'
           and (g.expires_at is null or g.expires_at > now())
           and g.remaining_uses > 0
      )
    )
  );
