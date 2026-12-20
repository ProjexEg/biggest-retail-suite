-- 0246: a function is private until a role is named.
--
-- PostgreSQL hands EXECUTE on every new function to PUBLIC, and PUBLIC includes `anon` - the publishable key that
-- ships inside the storefront bundle and can be read by anyone who opens the shop. Thirty-two functions in this
-- schema were still reachable that way, and twelve of them write.
--
-- The worst of them is void_sale_core(p_company, p_branch, p_sale, p_reason, p_actor). It is SECURITY DEFINER, it
-- takes the company and the sale as parameters, and it never asks who is calling: the only thing standing between
-- the publishable key and a voided invoice - with its stock put back and its cash movement dropped - was knowing a
-- sale id. apply_sale_voided and link_unmatched_returns have the same shape, and setting_number and
-- effective_permissions answer questions about the company to anybody who asks.
--
-- 0068 closed two of these doors by hand (the sync ingest and the stock reservation). Closing them one at a time is
-- how thirty-two were left open. This closes the default instead: nothing in public is executable by PUBLIC or anon
-- unless it is named here, the console and the till keep exactly the surface they had, and the storefront keeps only
-- the two doors it reads and orders through. New functions inherit the same rule, so the next one written is private
-- until somebody decides otherwise.

revoke execute on all functions in schema public from public, anon;
alter default privileges in schema public revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon;

-- The console and the till: the surface they already had, granted back by role rather than inherited from PUBLIC.
grant execute on all functions in schema public to authenticated;

-- What is not theirs: the sync ingest and the replica (0068 and the server program), the notification emitter, the
-- document counter, the audit writers, the bootstrap, and the internals that take the company as a parameter.
revoke execute on function public.apply_sale_voided(p_company uuid, p_branch uuid, p_payload jsonb) from authenticated;
revoke execute on function public.apply_stock_counted(p_company uuid, p_branch uuid, p_location uuid, p_device text, p_payload jsonb) from authenticated;
revoke execute on function public.apply_stock_received(p_company uuid, p_branch uuid, p_location uuid, p_device text, p_payload jsonb) from authenticated;
revoke execute on function public.apply_stock_supplier_returned(p_company uuid, p_branch uuid, p_location uuid, p_device text, p_payload jsonb) from authenticated;
revoke execute on function public.assert_one_discount_per_invoice(p_sale uuid) from authenticated;
revoke execute on function public.assert_open_order_is_held(p_order uuid) from authenticated;
revoke execute on function public.bootstrap_first_admin(p_full_name text) from authenticated;
revoke execute on function public.can_bootstrap_first_admin() from authenticated;
revoke execute on function public.can_edit_storefront_setting_for(p_user uuid, p_company uuid, p_key text) from authenticated;
revoke execute on function public.check_backup_freshness() from authenticated;
revoke execute on function public.emit_notification(p_company uuid, p_kind text, p_severity text, p_title text, p_body text, p_roles text[], p_branch uuid, p_user uuid, p_entity text, p_entity_id text, p_module text, p_dedupe text) from authenticated;
revoke execute on function public.expire_held_returns(p_branch uuid) from authenticated;
revoke execute on function public.expire_held_returns_for(p_company uuid) from authenticated;
revoke execute on function public.expire_store_visit_events() from authenticated;
revoke execute on function public.get_catalog_upload_limit_internal(p_company uuid) from authenticated;
revoke execute on function public.ingest_outbox_batch(events jsonb) from authenticated;
revoke execute on function public.link_unmatched_returns(p_company uuid, p_branch uuid, p_invoice_no text) from authenticated;
revoke execute on function public.next_document_no(p_kind text) from authenticated;
revoke execute on function public.process_branch_outbox(p_branch uuid, p_device text) from authenticated;
revoke execute on function public.profiles_privileges_stay_with_managers() from authenticated;
revoke execute on function public.prune_change_log(p_batch integer, p_keep_days integer, p_device_grace_days integer) from authenticated;
revoke execute on function public.record_store_visit_event(p_company uuid, p_id uuid, p_visitor uuid, p_visit uuid, p_entry text, p_path text, p_product uuid) from authenticated;
revoke execute on function public.release_expired_store_reservations() from authenticated;
revoke execute on function public.replica_ack(p_device text, p_branch uuid, p_watermark bigint, p_last_seen_id bigint) from authenticated;
revoke execute on function public.replica_capture() from authenticated;
revoke execute on function public.replica_consumer_branch(p_device text, p_branch uuid) from authenticated;
revoke execute on function public.replica_copy_started(p_device text, p_branch uuid, p_mark bigint) from authenticated;
revoke execute on function public.replica_install_triggers() from authenticated;
revoke execute on function public.replica_prune(p_keep_days integer, p_dead_days integer, p_batch integer, p_max_rows bigint) from authenticated;
revoke execute on function public.reserve_online_stock(p_company uuid, p_order uuid, p_location uuid, p_variant uuid, p_quantity integer, p_ttl_minutes integer) from authenticated;
revoke execute on function public.returned_qty_for_sale(p_sale uuid) from authenticated;
revoke execute on function public.returns_respect_the_window() from authenticated;
revoke execute on function public.revoke_user_sessions(p_user uuid) from authenticated;
revoke execute on function public.seed_company_governance(p_company uuid) from authenticated;
revoke execute on function public.seed_company_storefront_governance(p_company uuid) from authenticated;
revoke execute on function public.void_sale_core(p_company uuid, p_branch uuid, p_sale uuid, p_reason text, p_actor uuid) from authenticated;
revoke execute on function public.write_audit(p_action text, p_entity text, p_entity_id text, p_before jsonb, p_after jsonb, p_branch uuid) from authenticated;
revoke execute on function public.write_change_log() from authenticated;

-- The storefront's two doors. Both take the company as a parameter because a visitor has no session; both are paths
-- the shop is meant to expose, and both check their own inputs.
grant execute on function public.store_catalog_page(uuid, uuid[], text, text, text, text, bigint, bigint, boolean, boolean, numeric, text, boolean, integer, integer) to anon;
grant execute on function public.create_store_order(uuid, uuid, text, text, text, text, jsonb, text, text, text, jsonb) to anon;

-- effective_permissions was answerable for any profile id. It is a console helper: an account reads its own
-- permissions, a manager reads the staff it manages, nobody reads a stranger's.
create or replace function public.effective_permissions(p_profile uuid)
returns table(permission text, allowed boolean, source text)
language sql
stable
security definer
set search_path = public
as $$
  select s.permission, s.allowed, 'custom'::text
  from public.role_permission_sets s
  join public.profiles p on p.custom_role_id = s.role_id
  where p.id = p_profile
    and p.company_id = public.current_company_id()
    and (p.id = auth.uid() or coalesce(public.current_app_role()::text, '') in ('super_admin', 'admin'))
  union all
  select rp.permission, rp.allowed, 'role'::text
  from public.role_permissions rp
  join public.profiles p on p.id = p_profile and p.custom_role_id is null
  where rp.company_id = public.current_company_id()
    and rp.role = p.role
    and (p.id = auth.uid() or coalesce(public.current_app_role()::text, '') in ('super_admin', 'admin'));
$$;

-- A reprint is counted against a sale. The till counts its own branch's sales; the office may count any of them.
create or replace function public.record_sale_print(p_sale uuid, p_kind text default 'a4')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c uuid := public.current_company_id();
  v_limit int := greatest(0, public.setting_number('returns.max_reprints', 3)::int);
  v_count int;
  v_invoice text;
  v_branch uuid;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  select invoice_no, branch_id into v_invoice, v_branch from public.sales where id = p_sale and company_id = c;
  if v_invoice is null then raise exception 'SALE_NOT_FOUND'; end if;
  if coalesce(public.current_app_role()::text, '') not in ('super_admin', 'admin', 'accountant')
     and not public.can_access_branch(v_branch) then
    raise exception 'FORBIDDEN';
  end if;
  select count(*) into v_count from public.sale_prints where sale_id = p_sale;
  if v_limit > 0 and v_count >= v_limit then
    return jsonb_build_object('allowed', false, 'printed', v_count, 'limit', v_limit, 'invoiceNo', v_invoice);
  end if;
  insert into public.sale_prints (company_id, sale_id, printed_by, kind)
  values (c, p_sale, auth.uid(), coalesce(nullif(btrim(coalesce(p_kind,'')),''), 'a4'));
  return jsonb_build_object('allowed', true, 'printed', v_count + 1, 'limit', v_limit, 'invoiceNo', v_invoice);
end $$;

-- An unmatched return names its branch. The till posts to its own branch; the office to any branch of the company.
-- Without the company check the branch id in the parameter was trusted as given.

CREATE OR REPLACE FUNCTION public.post_unmatched_return(p_branch uuid, p_invoice_no text, p_document_no text, p_reason text, p_lines jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  c uuid := public.current_company_id();
  v_invoice text := nullif(upper(btrim(coalesce(p_invoice_no,''))),'');
  v_doc text := coalesce(nullif(upper(btrim(coalesce(p_document_no,''))),''), public.next_document_no('RETURN'));
  loc uuid; rid uuid; ln jsonb; v_variant uuid; v_qty int; v_existing uuid;
begin
  if c is null then raise exception 'FORBIDDEN'; end if;
  if coalesce(public.current_app_role()::text,'') not in ('super_admin','admin','branch','cashier') then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from public.branches where id = p_branch and company_id = c and active) then
    raise exception 'INVALID_BRANCH';
  end if;
  if coalesce(public.current_app_role()::text,'') = 'branch' and not public.can_access_branch(p_branch) then
    raise exception 'FORBIDDEN_BRANCH';
  end if;
  if v_invoice is null then raise exception 'INVOICE_NO_REQUIRED'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'INVALID_LINES';
  end if;
  select id into v_existing from public.returns where branch_id = p_branch and document_no = v_doc;
  if v_existing is not null then return v_existing; end if;
  -- If the sale is here after all, this is an ordinary return and the caller should use the matched path.
  select id into v_existing from public.sales where company_id = c and branch_id = p_branch and invoice_no = v_invoice;
  if v_existing is not null then
    raise exception 'SALE_IS_PRESENT';
  end if;
  loc := public.console_branch_location(p_branch);
  if loc is null then raise exception 'BRANCH_LOCATION_NOT_CONFIGURED'; end if;
  insert into public.returns (original_sale_id, original_invoice_no, branch_id, document_no, reason)
  values (null, v_invoice, p_branch, v_doc, coalesce(nullif(btrim(coalesce(p_reason,'')),''), 'مرتجع بانتظار الفاتورة ' || v_invoice))
  returning id into rid;
  for ln in select * from jsonb_array_elements(p_lines) loop
    v_variant := nullif(ln->>'variantId','')::uuid;
    v_qty := (ln->>'quantity')::int;
    if v_variant is null or v_qty is null or v_qty < 1 then raise exception 'INVALID_LINES'; end if;
    insert into public.return_lines (return_id, variant_id, quantity, refund_minor)
    values (rid, v_variant, v_qty, coalesce((ln->>'refundMinor')::bigint, 0));
    insert into public.stock_movements (company_id, location_id, variant_id, kind, quantity_delta,
        reference_type, reference_id, created_at, reason)
    values (c, loc, v_variant, 'return_in', v_qty, 'return', rid, now(), 'مرتجع بانتظار الفاتورة ' || v_invoice);
  end loop;
  insert into public.audit_logs (company_id, branch_id, actor_id, action, entity, entity_id, after_data)
  values (c, p_branch, auth.uid(), 'return.unmatched', 'return', rid::text,
    jsonb_build_object('invoiceNo', v_invoice, 'documentNo', v_doc, 'lines', p_lines));
  return rid;
end $$
