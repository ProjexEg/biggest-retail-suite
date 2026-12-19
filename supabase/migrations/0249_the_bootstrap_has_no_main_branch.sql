-- 0249: the bootstrap opens a branch called MAIN, and there is no main branch.
--
-- 0006 gives a fresh installation one branch, «الفرع الرئيسي», so that the first invoice has somewhere to go. The shop
-- does not work that way: the model is branches plus one main warehouse, and the real installation closed that branch
-- on 14 December and moved its stock to the warehouse. A new installation would still open one, and its owner would
-- find a branch he retired sitting in the branch picker and in the branch report.
--
-- This closes it only where it never traded. A branch with invoices or stock is left exactly as it is: those are
-- somebody's records, and closing a branch that still holds stock strands the stock. Nothing is deleted, and the
-- branch program installed on a shop machine gets the same answer as the website.
do $$
declare b record;
begin
  for b in select id from public.branches where code = 'MAIN' and active loop
    if not exists (select 1 from public.sales where branch_id = b.id)
       and not exists (select 1 from public.inventory_balances ib join public.locations l on l.id = ib.location_id
                        where l.branch_id = b.id and ib.on_hand <> 0) then
      update public.branches set active = false where id = b.id;
      update public.locations set active = false where branch_id = b.id;
    end if;
  end loop;
end $$;
