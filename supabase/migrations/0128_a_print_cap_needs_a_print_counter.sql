-- 0128: returns.max_reprints becomes real — a counter behind it, and a refusal when the cap is reached.
-- The setting was a number with nothing behind it. A cap needs to know how many times this invoice has been printed,
-- which nothing recorded, so this adds the record and the function the console calls before it prints.

create table if not exists public.sale_prints (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  sale_id uuid not null references public.sales(id) on delete cascade,
  printed_by uuid,
  kind text not null default 'a4',
  printed_at timestamptz not null default now()
);
create index if not exists sale_prints_sale_idx on public.sale_prints (sale_id, printed_at desc);

alter table public.sale_prints enable row level security;

drop policy if exists sale_prints_company_read on public.sale_prints;
create policy sale_prints_company_read on public.sale_prints for select using (
  company_id = public.current_company_id()
);

-- Called before the paper is produced. The limit is the company's setting; 0 means no cap.
create or replace function public.record_sale_print(p_sale uuid, p_kind text default 'a4')
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  c uuid := public.current_company_id();
  v_limit int := greatest(0, public.setting_number('returns.max_reprints', 3)::int);
  v_count int;
  v_invoice text;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  select invoice_no into v_invoice from public.sales where id = p_sale and company_id = c;
  if v_invoice is null then raise exception 'SALE_NOT_FOUND'; end if;
  select count(*) into v_count from public.sale_prints where sale_id = p_sale;
  if v_limit > 0 and v_count >= v_limit then
    return jsonb_build_object('allowed', false, 'printed', v_count, 'limit', v_limit, 'invoiceNo', v_invoice);
  end if;
  insert into public.sale_prints (company_id, sale_id, printed_by, kind)
  values (c, p_sale, auth.uid(), coalesce(nullif(btrim(coalesce(p_kind,'')),''), 'a4'));
  return jsonb_build_object('allowed', true, 'printed', v_count + 1, 'limit', v_limit, 'invoiceNo', v_invoice);
end $function$;

grant execute on function public.record_sale_print(uuid, text) to authenticated;
