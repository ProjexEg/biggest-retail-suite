-- 0222: the sale names the cashier, and the receipt prints it.
--
-- The shop's receipt design has always asked for the cashier (invoice number, date, cashier, items, total), but a sale
-- carried only its branch and its device: the person at the counter was nowhere on the row, so the paper could not name
-- him and the design screen offered a switch that did nothing. The cashier is now recorded on the sale itself, at the
-- moment it is written, from the session that wrote it.
--
-- Why the sale and not the shift: a shift can be closed, reopened for a correction, or replaced when the branch day is
-- fixed, and a reprint months later must still show who actually rang that sale. Two columns, filled once, do that.
--
-- The name is stored next to the id on purpose: an account that is renamed or deleted later must not rewrite the paper
-- that was already printed, and `on delete set null` on the id keeps the row valid when the profile goes away while the
-- printed name stays exactly as it was.
--
-- Nothing is backfilled. Which account rang a sale that was synced before today is not recorded anywhere reliable (the
-- shift is the closest thing and it is not the same fact), and guessing a name onto a customer's invoice is worse than
-- leaving the line off. Old sales keep printing without it.

alter table public.sales add column if not exists cashier_id uuid references public.profiles(id) on delete set null;
alter table public.sales add column if not exists cashier_name text;

comment on column public.sales.cashier_id is 'The account that rang the sale, taken from the session that wrote the row.';
comment on column public.sales.cashier_name is 'The cashier name as it was at the time of the sale; printed on the receipt.';

-- Every insert path fills them the same way: the till's synced sale, a console entry, a seed. A caller that already
-- knows the cashier (a backfill, a data import) keeps what it passed.
create or replace function public.sales_note_cashier() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.cashier_id is null then new.cashier_id := auth.uid(); end if;
  if new.cashier_name is null and new.cashier_id is not null then
    select full_name into new.cashier_name from public.profiles where id = new.cashier_id;
  end if;
  return new;
end $$;

drop trigger if exists sales_note_cashier on public.sales;
create trigger sales_note_cashier before insert on public.sales
  for each row execute function public.sales_note_cashier();

-- The console reads a sale with its cashier on every row of the sales list.
create index if not exists sales_cashier_idx on public.sales (company_id, cashier_id) where cashier_id is not null;
