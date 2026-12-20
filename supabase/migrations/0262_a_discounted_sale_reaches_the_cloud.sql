-- 0262: a sale rung with a discount reaches the cloud instead of being thrown away.
--
-- process_branch_outbox writes the invoice row as 'posted', then corrects its subtotal and discount with an update once
-- the lines are in. A posted sale cannot be updated: prevent_posted_sale_mutation (0007) raises POSTED_SALE_IS_IMMUTABLE
-- the moment anything but status changes. So the correction only ever succeeded when it had nothing to correct: a sale
-- with no discount, where subtotal was already the total and the discount already zero. A sale with a discount on a line
-- hit the trigger, the event was quarantined, and the invoice never reached the cloud: the customer paid at the counter,
-- the till queued the sale, and the office never saw it.
--
-- Measured on a database with every migration applied: one 100 EGP line with a 5 EGP discount, sent as the till sends it
-- (unitPriceMinor 9500, discountMinor 500, totalMinor 9500), came back as processed 0 / quarantined 1 with
-- POSTED_SALE_IS_IMMUTABLE, and no sales row was written. The same sale without a discount went through.
--
-- The discount belongs on the lines, which is where 0221 says it lives (a discount is written in one place, on the
-- invoice or on its lines, never both), and where the till already writes it: the line keeps the price before the
-- discount and the discount itself, so every report, refund and reprint reads the same numbers it always did. The header
-- keeps the net subtotal and total the till sends, exactly like a sale with no discount. The correction is removed, and
-- the SALE_TOTAL_MISMATCH check above it stays: the till's arithmetic is still verified before anything is written.
do $$
declare d text; before text; after text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'process_branch_outbox';
  if d is null then raise exception 'PROCESS_BRANCH_OUTBOX_MISSING'; end if;
  before := '        update public.sales set subtotal_minor=v_subtotal,discount_minor=v_discount where id=sale_uuid;';
  after  := '        -- Nothing to correct afterwards: a posted sale cannot be updated (prevent_posted_sale_mutation), and the'
         || chr(10) || '        -- discount lives on the lines, where the till writes it and where 0221 says it belongs.';
  if position('update public.sales set subtotal_minor=v_subtotal' in d) = 0 then
    if position('a posted sale cannot be updated' in d) > 0 then return; end if;
    raise exception 'SALE_CORRECTION_NOT_FOUND';
  end if;
  d := replace(d, before, after);
  if position('update public.sales set subtotal_minor=v_subtotal' in d) > 0 then raise exception 'SALE_CORRECTION_REPLACE_MISSED'; end if;
  execute d;
end $$;
