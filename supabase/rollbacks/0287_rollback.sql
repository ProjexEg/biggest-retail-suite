-- Rollback for 0287: cash_shift_expected answers for any shift id again, as 0285 left it.
--
-- This reopens the read 0287 closed: a signed-in user of one company can read another company's expected drawer if they
-- hold the shift id. Only roll back to it if the company filter itself is being replaced.

create or replace function public.cash_shift_expected(p_shift uuid, p_closed_at timestamptz)
returns bigint language sql stable security definer set search_path = public as $$
  select s.opening_cash_minor
       + coalesce((select sum(sp.amount_minor)
                     from public.sale_payments sp join public.sales sa on sa.id = sp.sale_id
                    where sa.branch_id = s.branch_id and sp.method = 'cash'
                      and sa.occurred_at >= s.opened_at and sa.occurred_at <= p_closed_at), 0)
       - coalesce((select sum(rl.refund_minor)
                     from public.returns rt join public.return_lines rl on rl.return_id = rt.id
                    where rt.branch_id = s.branch_id
                      and rt.created_at >= s.opened_at and rt.created_at <= p_closed_at), 0)
    from public.cash_shifts s
   where s.id = p_shift
$$;
