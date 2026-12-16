-- The shop applied a batch in whatever order the uuids happened to sort.
--
-- ingest_outbox_batch stored every event with the moment the batch arrived and nothing else, and the dispatcher
-- reads «order by created_at, id». Inside one batch every row therefore shares a timestamp and the tiebreak is a
-- random uuid, so a void could be applied before the sale it voids, a return before its sale, a supplier return
-- before the delivery. The dependant event then fails with SALE_NOT_FOUND and is quarantined although the event it
-- needed was in the same batch, a few rows further down.
--
-- The till already sends each event's own createdAt. Storing it makes the dispatcher's order the order the events
-- actually happened in. Rows that carry no createdAt keep the old behaviour rather than failing.
--
-- Nothing needs re-stamping: a shop whose queue already holds receive-time stamps keeps them, and any event that
-- was quarantined for this reason is re-opened by the till's next retry (0115) once its dependency is there.

create or replace function public.ingest_outbox_batch(events jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare item jsonb; accepted int:=0; duplicate_count int:=0; retried int:=0; begin
 for item in select * from jsonb_array_elements(events) loop
  insert into outbox(id,company_id,branch_id,device_id,event_type,payload,created_at)
  values((item->>'id')::uuid,(item->>'company_id')::uuid,(item->>'branch_id')::uuid,item->>'device_id',item->>'event_type',item->'payload',
         coalesce(nullif(item->>'createdAt','')::timestamptz, now()))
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
