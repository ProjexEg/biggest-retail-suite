-- 0287: the shared drawer formula answers only for a shift of the caller's own company.
--
-- 0285 gave cash_shift_expected(uuid, timestamptz) execute to authenticated. It is security definer and it filtered
-- cash_shifts by the shift id alone, so a signed-in user of any company who held a shift id could read another company's
-- expected drawer: opening cash plus that branch's cash takings and refunds for the window. The id is a uuid and not
-- guessable, but an id travels in exports, screenshots and support threads, and the number it unlocks is another
-- company's money.
--
-- Every other definer function in this database answers inside public.current_company_id(); this one now does too. The
-- two callers - close_cash_shift and force_close_cash_shift - have already resolved the shift inside the caller's
-- company before they call it, so their answer does not change: the console closes a shift with a user session, and the
-- branch agent passes the signed-in session's token. A shift of another company answers null, the same answer a shift
-- that does not exist gives.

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
    join public.branches b on b.id = s.branch_id
   where s.id = p_shift
     and b.company_id = public.current_company_id()
$$;

-- The grant from 0285 stands: authenticated and service_role keep execute, and the function itself now decides whose
-- shift it will answer for.
