-- 0133: online orders get a branch-shaped home, so the online channel is a row in the reports instead of a silence.
--
-- sales_unified has carried online orders since they were added, but with a NULL branch_id: the company-wide totals
-- include them and every per-branch report drops them, so the online manager's dashboard reads zero sales while the
-- orders exist. This gives the channel its own row in `branches` (kind 'online', one per company) and makes
-- sales_unified say which branch an online order belongs to. No sales rows are written for online orders, before or
-- after this file: the view still unions online_orders, and the row is an identity for reporting, not a till.
--
-- What it does not do: it does not move anybody's account onto that branch. Which profile sees the online row is a
-- person's decision, not a migration's.

alter table public.branches add column if not exists kind text not null default 'shop';

insert into public.branches(company_id, code, name, active, kind)
select b.company_id, 'ONLINE', 'المتجر أونلاين', true, 'online'
  from (select distinct company_id from public.branches) b
 where not exists (select 1 from public.branches x where x.company_id = b.company_id and x.kind = 'online');

create unique index if not exists branches_one_online_per_company on public.branches (company_id) where kind = 'online';

alter table public.online_orders add column if not exists branch_id uuid references public.branches(id);
update public.online_orders o
   set branch_id = (select b.id from public.branches b where b.company_id = o.company_id and b.kind = 'online' limit 1)
 where o.branch_id is null;

create or replace function public.online_order_branch()
 returns trigger language plpgsql security definer set search_path=public
as $function$
begin
  if new.branch_id is null then
    select b.id into new.branch_id from public.branches b where b.company_id = new.company_id and b.kind = 'online' limit 1;
  end if;
  return new;
end $function$;

drop trigger if exists online_orders_branch on public.online_orders;
create trigger online_orders_branch before insert on public.online_orders
  for each row execute function public.online_order_branch();

create or replace view public.sales_unified as
 SELECT 'pos'::text AS source, s.id, s.company_id, s.branch_id, s.invoice_no AS document_no, s.subtotal_minor,
        s.discount_minor, s.tax_minor, s.total_minor, s.training, s.status, s.occurred_at
   FROM public.sales s
UNION ALL
 SELECT 'online'::text AS source, o.id, o.company_id, o.branch_id, o.order_no AS document_no, o.subtotal_minor,
        0::bigint AS discount_minor, 0::bigint AS tax_minor, o.total_minor, false AS training,
        'posted'::text AS status, o.created_at AS occurred_at
   FROM public.online_orders o
  WHERE o.status = 'fulfilled'::text;
