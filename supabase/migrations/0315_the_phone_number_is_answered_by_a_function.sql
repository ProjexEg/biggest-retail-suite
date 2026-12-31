-- 0315 - the full phone number is not a column every signed-in account reads.
--
-- The console masked the number on screen, but the row still carried it: a stock keeper opening the customers table
-- could read `phone_normalized` with the publishable key and the session he already had. Hiding a value in the browser
-- is not hiding it. The column is revoked from `authenticated`; the rest of the row is granted back by name, and the
-- full number is answered by two functions that check the caller's role before they speak.
--
-- The storefront and the branch sync read this table as service_role, which keeps the column: the till needs the number
-- to match a returning customer, and the parcel needs it on the label.

-- A table-level grant covers every column, so the table grant goes first and the row comes back column by column.
revoke select on public.customers from authenticated;
grant select (id, company_id, name, phone_last4, address, governorate, notes, tags, source, marketing_consent, created_at, updated_at, merged_into, merged_at, name_normalized) on public.customers to authenticated;

-- Who may read the whole number: the same roles the console already shows it to.
create or replace function public.customer_phone_full(p_customer uuid)
returns text
language sql
stable
security definer
set search_path to 'public'
as $$
  select case
           when public.current_app_role()::text in
                ('super_admin','admin','accountant','online_manager','branch','branch_manager','cashier')
           then c.phone_normalized
         end
    from public.customers c
   where c.id = p_customer
     and c.company_id = public.current_company_id()
$$;

-- The create form asks "is this number already a customer?" before it inserts. That question needs the column too, so it
-- is asked here, by role, instead of by reading the table.
create or replace function public.customer_lookup_by_phone(p_phone text)
returns table (id uuid, name text)
language sql
stable
security definer
set search_path to 'public'
as $$
  select c.id, c.name
    from public.customers c
   where public.current_app_role()::text in
         ('super_admin','admin','accountant','online_manager','branch','branch_manager','cashier')
     and c.company_id = public.current_company_id()
     and c.phone_normalized = p_phone
   limit 1
$$;

revoke all on function public.customer_phone_full(uuid) from public, anon;
grant execute on function public.customer_phone_full(uuid) to authenticated;
revoke all on function public.customer_lookup_by_phone(text) from public, anon;
grant execute on function public.customer_lookup_by_phone(text) to authenticated;

-- The warehouse packs the parcel and the courier calls the customer: that number has to be on the sheet. It is answered
-- per order, not per table - the person packing one order reads that order's number, and cannot browse the customers.
create or replace function public.order_customer_phone(p_order uuid)
returns text
language sql
stable
security definer
set search_path to 'public'
as $$
  select case
           when public.current_app_role()::text in
                ('super_admin','admin','online_manager','stock_keeper','branch','branch_manager','cashier')
           then c.phone_normalized
         end
    from public.online_orders o
    join public.customers c on c.id = o.customer_id
   where o.id = p_order
     and o.company_id = public.current_company_id()
$$;

revoke all on function public.order_customer_phone(uuid) from public, anon;
grant execute on function public.order_customer_phone(uuid) to authenticated;
