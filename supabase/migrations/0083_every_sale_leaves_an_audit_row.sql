-- Every one of the 1,296 real sales in the database has no audit row: the branch sync writes an audit entry when it
-- posts a return but not when it posts a sale, and the console's own sale path does not write one either. A money
-- action with no audit row cannot be traced to who did it or when.
-- A trigger on sales writes exactly one row for each new sale, whoever inserted it, and leaves the rows already in the
-- table alone (there is no honest actor to name for them).
create or replace function public.audit_sale_insert() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_logs(company_id, actor_id, branch_id, action, entity, entity_id, after_data)
  values (new.company_id, auth.uid(), new.branch_id, 'sale.posted', 'sale', new.id::text,
          jsonb_build_object('invoiceNo', new.invoice_no, 'totalMinor', new.total_minor, 'paidMinor', new.paid_minor,
                             'deviceId', new.device_id, 'training', new.training, 'occurredAt', new.occurred_at));
  return new;
end $$;

drop trigger if exists audit_sale_insert on public.sales;
create trigger audit_sale_insert after insert on public.sales
  for each row execute function public.audit_sale_insert();
