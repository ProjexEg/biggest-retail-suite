-- The label design is the super admin's, and he can open it for an admin through the same grant flow the rest of the
-- console uses: the admin asks, the super admin approves, and the write policy honours the live grant. No second
-- mechanism, and the rule is enforced in the database, not in the screen.
insert into public.sensitive_actions(company_id, action_key, level, description)
select c.id, 'labels.design', 'grant_required', 'تصميم الملصق: الشعار والحقول وحجم الملصق والخط'
  from public.companies c
on conflict (company_id, action_key) do nothing;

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
           and g.status in ('pending','approved')
           and (g.expires_at is null or g.expires_at > now())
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
           and g.status in ('pending','approved')
           and (g.expires_at is null or g.expires_at > now())
      )
    )
  );
