-- 0029: the payment guard must look at the database role, not at auth.uid() (seed scripts / SQL editor can carry a JWT subject).
-- Idempotent re-definition for databases that already applied the first version of 0027.
create or replace function public.online_order_guard() returns trigger language plpgsql as $$
begin
  if (new.payment_status, new.payment_method, new.payment_reference, new.payment_verified_by, new.payment_verified_at)
     is distinct from
     (old.payment_status, old.payment_method, old.payment_reference, old.payment_verified_by, old.payment_verified_at) then
    -- Block API roles (authenticated/anon) unless the verification RPC set the flag. The decision is based on the database role,
    -- NOT on auth.uid(): seed scripts and the SQL editor may carry a JWT subject while running as the owner.
    if current_user in ('authenticated','anon') and coalesce(current_setting('app.payment_rpc', true), '') <> '1' then
      raise exception 'PAYMENT_STATUS_VIA_VERIFICATION_ONLY';
    end if;
  end if;
  if new.status is distinct from old.status then
    if new.status = 'cancelled' and old.payment_status = 'paid' then raise exception 'REFUND_PAYMENT_FIRST'; end if;
    new.shipping_status := case new.status
      when 'preparing' then 'preparing' when 'shipped' then 'shipped' when 'fulfilled' then 'delivered'
      else new.shipping_status end;
  end if;
  return new;
end $$;

notify pgrst, 'reload schema';
