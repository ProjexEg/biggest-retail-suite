-- 0292: a closed shift says who closed it, and the normal close leaves the same trail the forced one does.
--
-- cash_shifts carries cashier_id (who opened), force_closed_by and reviewed_by - but nothing for the ordinary close.
-- close_cash_shift lets a super admin, an admin or a branch role close someone else's drawer, so the row kept the
-- opener's name and the console could not answer "who closed this shift". force_close_cash_shift writes an audit row
-- and a notification; the normal close wrote neither.

alter table public.cash_shifts add column if not exists closed_by uuid references public.profiles(id);

create or replace function public.close_cash_shift(p_shift uuid, p_actual_cash_minor bigint)
returns bigint language plpgsql security definer set search_path = public as $function$
declare sh public.cash_shifts%rowtype; expected bigint; variance bigint; closed_at_ts timestamptz := now();
begin
  select cs.* into sh from public.cash_shifts cs join public.branches b on b.id=cs.branch_id
   where cs.id=p_shift and b.company_id=public.current_company_id() for update;
  if not found or (sh.cashier_id<>auth.uid() and coalesce(public.current_app_role()::text,'') not in ('super_admin','admin','branch')) then raise exception 'FORBIDDEN'; end if;
  if sh.closed_at is not null then raise exception 'SHIFT_ALREADY_CLOSED'; end if;
  expected := public.cash_shift_expected(p_shift, closed_at_ts);
  variance := p_actual_cash_minor - expected;
  update public.cash_shifts
     set closed_at=closed_at_ts, actual_cash_minor=p_actual_cash_minor,
         expected_cash_minor=expected, variance_minor=variance, closed_by=auth.uid()
   where id=p_shift;
  perform public.write_audit('cash_shift.closed', 'cash_shift', p_shift::text,
    jsonb_build_object('closed_at', null),
    jsonb_build_object('expected_cash_minor', expected, 'actual_cash_minor', p_actual_cash_minor,
                       'variance_minor', variance, 'closed_by', auth.uid()), sh.branch_id);
  return variance;
end $function$;
