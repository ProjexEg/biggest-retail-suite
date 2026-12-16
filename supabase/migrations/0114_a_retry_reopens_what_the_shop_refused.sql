-- A retry from the operator has to mean something.
--
-- The shop quarantines an event it cannot apply, with the reason, and the till keeps it in its queue and sends
-- it again. Until now that re-send was swallowed by «on conflict do nothing»: the row was already there, so the
-- copy was counted as a duplicate and the quarantined row was never looked at again. Fixing the cause - giving
-- the branch its cashbox, say - left the event stuck for ever.
--
-- Now a repeat of an event that was never applied, from the same device and branch, clears the quarantine so the
-- dispatcher tries it again. An event that WAS applied keeps its duplicate protection exactly as before: a copy
-- of a posted sale is still a duplicate, not a second sale.

create or replace function public.ingest_outbox_batch(events jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare item jsonb; accepted int:=0; duplicate_count int:=0; retried int:=0; begin
 for item in select * from jsonb_array_elements(events) loop
  insert into outbox(id,company_id,branch_id,device_id,event_type,payload)
  values((item->>'id')::uuid,(item->>'company_id')::uuid,(item->>'branch_id')::uuid,item->>'device_id',item->>'event_type',item->'payload')
  on conflict do nothing;
  if found then
    accepted:=accepted+1;
  else
    update outbox set quarantined_at=null, error=null, processed_at=null
     where id=(item->>'id')::uuid
       and quarantined_at is not null and processed_at is null
       and device_id=item->>'device_id'
       and branch_id=(item->>'branch_id')::uuid;
    if found then retried:=retried+1; else duplicate_count:=duplicate_count+1; end if;
  end if;
 end loop;
 return jsonb_build_object('accepted',accepted,'duplicates',duplicate_count,'retried',retried);
end $$;

revoke execute on function public.ingest_outbox_batch(jsonb) from public, anon, authenticated;
grant  execute on function public.ingest_outbox_batch(jsonb) to service_role;
