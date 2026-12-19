-- 0223: an account sees the rows its own place gives it.
--
-- Eight holes from the first account-security pass, all of them reads (or a write the till should not have):
--
-- 1+2. customers was readable company-wide by the warehouse and by the online manager. The warehouse saw 176 of 195
--    (its own branch's 131 customers plus the 45 with an online order); the online manager saw all 195. A stock keeper
--    packs online orders, so the 45 is their book; the online manager's is the same 45; a branch role keeps the
--    customers who bought in its own branch; admin, super admin and the accountant keep the whole book.
-- 3.  my_stock_location() and my_stock_locations() fell through to the main warehouse for every role that was not
--    super_admin/admin/branch, so the online manager and the server operator were handed the warehouse's place and saw
--    its transfers (21 of 25). A role with no place now gets nothing.
-- 4.  profiles was readable company-wide by any member: the branch account read all 7 colleagues. The table is now
--    self + admin/super_admin. Colleague names on screens move to profiles_directory, which carries id, branch, name,
--    role and active for the caller's company and nothing else.
-- 5.  returns_branch_insert only checked the company, so a branch cashier could ring a return against another branch's
--    invoice. It now demands the caller's own branch (managers excepted) and an original sale in the same branch.
-- 6.  online_orders guarded the payment columns and nothing else: a total or a line quantity was editable through any
--    path that could write the row. The totals and the line quantities and prices are now guarded the same way the
--    payment columns are - refused to an API role unless the write is not an API role's.
-- 7.  stock_rollup was readable for the whole company, so a branch account read the main warehouse's balances (187 of
--    1000 rows) and the closed MAIN branch's (148). It now follows the same place rule stock_movements already uses.
-- 8.  server_operator_denied was created permissive in 0093 and 0100 on eight tables (suppliers, variant_costs,
--    stock_rollup, supplier_returns, purchase_receipts, purchase_receipt_lines, stock_counts, stock_count_lines), so it
--    allowed every row instead of subtracting the server operator. The server operator read the whole company's stock
--    and its supplier costs. They are restrictive now, as 0047 made them everywhere else.

-- 1 + 2 ------------------------------------------------------------------------------------------------------------------
drop policy if exists company_isolation_customers on public.customers;

create policy company_isolation_customers on public.customers
  for select to public
  using (
    company_id = public.current_company_id() and (
      coalesce(public.current_app_role()::text, '') in ('super_admin','admin','accountant')
      or (coalesce(public.current_app_role()::text, '') in ('branch','branch_manager','cashier')
          and exists (select 1 from public.sales s
                      where s.customer_id = customers.id and s.branch_id = public.current_branch_id()))
      or (coalesce(public.current_app_role()::text, '') in ('stock_keeper','online_manager')
          and exists (select 1 from public.online_orders o
                      where o.customer_id = customers.id and o.company_id = customers.company_id))
    )
  );

create policy customers_company_update on public.customers
  for update to public
  using (company_id = public.current_company_id())
  with check (company_id = public.current_company_id());

-- 3 ---------------------------------------------------------------------------------------------------------------------
create or replace function public.my_stock_location()
returns uuid language sql stable security definer set search_path to 'public' as $$
  select case
    when public.current_company_id() is null then null
    when coalesce(public.current_app_role()::text, '') in ('super_admin','admin') then null
    when coalesce(public.current_app_role()::text, '') in ('branch','branch_manager') then (
      select l.id from public.locations l
       where l.company_id = public.current_company_id() and l.active and l.kind = 'branch'
         and l.branch_id = public.current_branch_id() limit 1)
    when coalesce(public.current_app_role()::text, '') = 'stock_keeper' then (
      select l.id from public.locations l
       where l.company_id = public.current_company_id() and l.active and l.kind = 'main_warehouse' limit 1)
    else null
  end
$$;

create or replace function public.my_stock_locations()
returns uuid[] language sql stable security definer set search_path to 'public' as $$
  select case
    when public.current_company_id() is null then '{}'::uuid[]
    when coalesce(public.current_app_role()::text, '') in ('super_admin','admin') then null
    when coalesce(public.current_app_role()::text, '') in ('branch','branch_manager') then (
      select coalesce(array_agg(l.id order by l.id), '{}'::uuid[]) from public.locations l
       where l.company_id = public.current_company_id() and l.active and l.kind = 'branch'
         and l.branch_id = public.current_branch_id())
    when coalesce(public.current_app_role()::text, '') = 'stock_keeper' then (
      select coalesce(array_agg(l.id order by l.id), '{}'::uuid[]) from public.locations l
       where l.company_id = public.current_company_id() and l.active and l.kind = 'main_warehouse')
    else '{}'::uuid[]
  end
$$;

-- 4 ---------------------------------------------------------------------------------------------------------------------
drop policy if exists profile_self_or_admin on public.profiles;

create policy profile_self_or_manager on public.profiles
  for select to public
  using (id = auth.uid()
     or (company_id = public.current_company_id()
         and coalesce(public.current_app_role()::text, '') in ('super_admin','admin')));

create policy profile_company_insert on public.profiles
  for insert to public
  with check (company_id = public.current_company_id());

create policy profile_own_row_write on public.profiles
  for update to public
  using (id = auth.uid())
  with check (id = auth.uid());

create or replace view public.profiles_directory as
  select id, company_id, branch_id, full_name, role, active
  from public.profiles
  where company_id = public.current_company_id() or auth.uid() is null;
alter view public.profiles_directory set (security_invoker = off);
grant select on public.profiles_directory to authenticated, service_role;

-- 5 ---------------------------------------------------------------------------------------------------------------------
drop policy if exists returns_branch_insert on public.returns;

create policy returns_branch_insert on public.returns
  as restrictive
  for insert to public
  with check (
    branch_id in (select b.id from public.branches b where b.company_id = public.current_company_id())
    and (coalesce(public.current_app_role()::text, '') in ('super_admin','admin','accountant')
         or branch_id = public.current_branch_id())
    and (original_sale_id is null
         or exists (select 1 from public.sales s
                    where s.id = returns.original_sale_id and s.branch_id = returns.branch_id))
  );

-- 6 ---------------------------------------------------------------------------------------------------------------------
create or replace function public.online_order_totals_stay_put()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if (new.subtotal_minor, new.total_minor) is distinct from (old.subtotal_minor, old.total_minor)
     and current_user in ('authenticated','anon') then
    raise exception 'ORDER_TOTALS_NOT_EDITABLE';
  end if;
  return new;
end $$;

drop trigger if exists online_order_totals_stay_put on public.online_orders;
create trigger online_order_totals_stay_put before update on public.online_orders
for each row execute function public.online_order_totals_stay_put();

create or replace function public.online_order_line_totals_stay_put()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if (new.quantity, new.unit_price_minor) is distinct from (old.quantity, old.unit_price_minor)
     and current_user in ('authenticated','anon') then
    raise exception 'ORDER_LINE_NOT_EDITABLE';
  end if;
  return new;
end $$;

drop trigger if exists online_order_line_totals_stay_put on public.online_order_lines;
create trigger online_order_line_totals_stay_put before update on public.online_order_lines
for each row execute function public.online_order_line_totals_stay_put();

-- 7 ---------------------------------------------------------------------------------------------------------------------
drop policy if exists stock_rollup_company on public.stock_rollup;

create policy stock_rollup_company on public.stock_rollup
  for select to public
  using (
    company_id = public.current_company_id() and (
      coalesce(public.current_app_role()::text, '') in ('super_admin','admin','accountant')
      or location_id in (select l.id from public.locations l where l.branch_id = public.current_branch_id())
      or (coalesce(public.current_app_role()::text, '') = 'stock_keeper'
          and location_id in (select l.id from public.locations l
                              where l.company_id = public.current_company_id()
                                and l.kind in ('main_warehouse','online')))
      or (coalesce(public.current_app_role()::text, '') = 'online_manager'
          and location_id in (select l.id from public.locations l
                              where l.company_id = public.current_company_id() and l.kind = 'online'))
    )
  );

-- 8 ---------------------------------------------------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in select tablename, policyname, cmd, roles::text[] roles, coalesce(qual,'') qual
           from pg_policies
           where schemaname = 'public' and policyname = 'server_operator_denied' and permissive = 'PERMISSIVE'
  loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
    execute format('create policy %I on public.%I as restrictive for %s to %s using (%s)',
                   r.policyname, r.tablename, lower(r.cmd), array_to_string(r.roles, ', '), r.qual);
  end loop;
end $$;
