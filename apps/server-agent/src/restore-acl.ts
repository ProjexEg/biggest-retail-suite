import type { Pool } from 'pg';

/**
 * The access rules a restore has to put back, in the order the migrations set them.
 *
 * A dump taken with `--no-acl` carries no grants, so a restore leaves PostgreSQL's default: EXECUTE on every function
 * to PUBLIC, and PUBLIC includes `anon`, the publishable key that ships inside the storefront bundle. 0246 closed that
 * door on 37 functions, and every migration after it that grants or revokes a function has been closing or opening one
 * more - 0248 handed the policy helpers back to `anon` so a visitor's row-level check can run, 0250-0285 opened the
 * console's own functions to `authenticated` and shut the rest.
 *
 * This list is every access statement from 0246 onward, in file order, and the test beside it re-scans the migrations
 * and refuses to let the two drift. It used to replay 0246 alone: a restore then reopened nothing but left `anon`
 * without the eight helpers 0248 grants, so every storefront policy that calls one of them answered "permission
 * denied" - the shop went down while the restore reported success.
 *
 * When a migration adds a grant or a revoke, add it here too; the test fails until you do.
 */
export const POST_RESTORE_ACL: string[] = [
  "revoke execute on all functions in schema public from public, anon;",
  "alter default privileges in schema public revoke execute on functions from public;",
  "alter default privileges in schema public revoke execute on functions from anon;",
  "grant execute on all functions in schema public to authenticated;",
  "revoke execute on function public.apply_sale_voided(p_company uuid, p_branch uuid, p_payload jsonb) from authenticated;",
  "revoke execute on function public.apply_stock_counted(p_company uuid, p_branch uuid, p_location uuid, p_device text, p_payload jsonb) from authenticated;",
  "revoke execute on function public.apply_stock_received(p_company uuid, p_branch uuid, p_location uuid, p_device text, p_payload jsonb) from authenticated;",
  "revoke execute on function public.apply_stock_supplier_returned(p_company uuid, p_branch uuid, p_location uuid, p_device text, p_payload jsonb) from authenticated;",
  "revoke execute on function public.assert_one_discount_per_invoice(p_sale uuid) from authenticated;",
  "revoke execute on function public.assert_open_order_is_held(p_order uuid) from authenticated;",
  "revoke execute on function public.bootstrap_first_admin(p_full_name text) from authenticated;",
  "revoke execute on function public.can_bootstrap_first_admin() from authenticated;",
  "revoke execute on function public.can_edit_storefront_setting_for(p_user uuid, p_company uuid, p_key text) from authenticated;",
  "revoke execute on function public.check_backup_freshness() from authenticated;",
  "revoke execute on function public.emit_notification(p_company uuid, p_kind text, p_severity text, p_title text, p_body text, p_roles text[], p_branch uuid, p_user uuid, p_entity text, p_entity_id text, p_module text, p_dedupe text) from authenticated;",
  "revoke execute on function public.expire_held_returns(p_branch uuid) from authenticated;",
  "revoke execute on function public.expire_held_returns_for(p_company uuid) from authenticated;",
  "revoke execute on function public.expire_store_visit_events() from authenticated;",
  "revoke execute on function public.get_catalog_upload_limit_internal(p_company uuid) from authenticated;",
  "revoke execute on function public.ingest_outbox_batch(events jsonb) from authenticated;",
  "revoke execute on function public.link_unmatched_returns(p_company uuid, p_branch uuid, p_invoice_no text) from authenticated;",
  "revoke execute on function public.next_document_no(p_kind text) from authenticated;",
  "revoke execute on function public.process_branch_outbox(p_branch uuid, p_device text) from authenticated;",
  "revoke execute on function public.profiles_privileges_stay_with_managers() from authenticated;",
  "revoke execute on function public.prune_change_log(p_batch integer, p_keep_days integer, p_device_grace_days integer) from authenticated;",
  "revoke execute on function public.record_store_visit_event(p_company uuid, p_id uuid, p_visitor uuid, p_visit uuid, p_entry text, p_path text, p_product uuid) from authenticated;",
  "revoke execute on function public.release_expired_store_reservations() from authenticated;",
  "revoke execute on function public.replica_ack(p_device text, p_branch uuid, p_watermark bigint, p_last_seen_id bigint) from authenticated;",
  "revoke execute on function public.replica_capture() from authenticated;",
  "revoke execute on function public.replica_consumer_branch(p_device text, p_branch uuid) from authenticated;",
  "revoke execute on function public.replica_copy_started(p_device text, p_branch uuid, p_mark bigint) from authenticated;",
  "revoke execute on function public.replica_install_triggers() from authenticated;",
  "revoke execute on function public.replica_prune(p_keep_days integer, p_dead_days integer, p_batch integer, p_max_rows bigint) from authenticated;",
  "revoke execute on function public.reserve_online_stock(p_company uuid, p_order uuid, p_location uuid, p_variant uuid, p_quantity integer, p_ttl_minutes integer) from authenticated;",
  "revoke execute on function public.returned_qty_for_sale(p_sale uuid) from authenticated;",
  "revoke execute on function public.returns_respect_the_window() from authenticated;",
  "revoke execute on function public.revoke_user_sessions(p_user uuid) from authenticated;",
  "revoke execute on function public.seed_company_governance(p_company uuid) from authenticated;",
  "revoke execute on function public.seed_company_storefront_governance(p_company uuid) from authenticated;",
  "revoke execute on function public.void_sale_core(p_company uuid, p_branch uuid, p_sale uuid, p_reason text, p_actor uuid) from authenticated;",
  "revoke execute on function public.write_audit(p_action text, p_entity text, p_entity_id text, p_before jsonb, p_after jsonb, p_branch uuid) from authenticated;",
  "revoke execute on function public.write_change_log() from authenticated;",
  "grant execute on function public.store_catalog_page(uuid, uuid[], text, text, text, text, bigint, bigint, boolean, boolean, numeric, text, boolean, integer, integer) to anon;",
  "grant execute on function public.create_store_order(uuid, uuid, text, text, text, text, jsonb, text, text, text, jsonb) to anon;",
  "grant execute on function public.current_company_id() to anon;",
  "grant execute on function public.current_branch_id() to anon;",
  "grant execute on function public.current_app_role() to anon;",
  "grant execute on function public.my_stock_locations() to anon;",
  "grant execute on function public.can_access_branch(uuid) to anon;",
  "grant execute on function public.can_manage_storefront_grants(uuid, text) to anon;",
  "grant execute on function public.can_edit_storefront_setting(uuid, text) to anon;",
  "grant execute on function public.can_see_notification(uuid, uuid, text[], uuid) to anon;",
  "revoke all on function public.console_post_delivery(uuid,text,text,timestamptz,jsonb,text,uuid,uuid) from public, anon;",
  "grant execute on function public.console_post_delivery(uuid,text,text,timestamptz,jsonb,text,uuid,uuid) to authenticated;",
  "revoke all on function public.transition_online_order(uuid,text) from public, anon;",
  "grant execute on function public.transition_online_order(uuid,text) to authenticated;",
  "revoke all on function public.mark_absence(uuid,date,text,text) from public, anon;",
  "grant execute on function public.mark_absence(uuid,date,text,text) to authenticated;",
  "revoke all on function public.cash_shift_one_a_day_guard() from public, anon, authenticated;",
  "revoke all on function public.return_stock_transfer(uuid,text) from public, anon;",
  "grant execute on function public.return_stock_transfer(uuid,text) to authenticated;",
  "revoke all on function public.store_catalog_page(uuid, uuid[], text, text, text, text, bigint, bigint, boolean, boolean, numeric, text, boolean, integer, integer) from public;",
  "grant execute on function public.store_catalog_page(uuid, uuid[], text, text, text, text, bigint, bigint, boolean, boolean, numeric, text, boolean, integer, integer) to anon, authenticated, service_role;",
  "revoke all on function public.close_cash_shift(uuid,bigint) from public, anon;",
  "grant execute on function public.close_cash_shift(uuid,bigint) to authenticated;",
  "revoke all on function public.force_close_cash_shift(uuid,bigint,text) from public, anon;",
  "grant execute on function public.force_close_cash_shift(uuid,bigint,text) to authenticated;",
  "revoke all on function public.returns_respect_the_window() from public, anon, authenticated;",
  "revoke all on function public.post_sale_return(uuid,text,text,jsonb) from public, anon;",
  "grant execute on function public.post_sale_return(uuid,text,text,jsonb) to authenticated;",
  "revoke all on function public.stock_balances_diff() from public, anon, authenticated;",
  "revoke all on function public.stock_rollup_diff() from public, anon, authenticated;",
  "grant execute on function public.stock_balances_diff() to service_role;",
  "grant execute on function public.stock_rollup_diff() to service_role;",
  "revoke all on function public.expire_permission_grants() from public, anon, authenticated;",
  "grant execute on function public.expire_permission_grants() to service_role;",
  "revoke all on function public.re_reserve_online_order(uuid) from public, anon;",
  "grant execute on function public.re_reserve_online_order(uuid) to authenticated;",
  "revoke all on function public.re_reserve_online_order(uuid) from public, anon;",
  "grant execute on function public.re_reserve_online_order(uuid) to authenticated;",
  "revoke all on function public.seed_company_governance(uuid) from public, anon, authenticated;",
  "revoke all on function public.create_code_template_version(text, jsonb, boolean, uuid) from public, anon;",
  "grant execute on function public.create_code_template_version(text, jsonb, boolean, uuid) to authenticated;",
  "revoke all on function public.storefront_edit_map(uuid) from public, anon;",
  "grant execute on function public.storefront_edit_map(uuid) to authenticated, service_role;",
  "revoke all on function public.force_close_cash_shift(uuid,bigint,text) from public, anon;",
  "grant execute on function public.force_close_cash_shift(uuid,bigint,text) to authenticated;",
  "revoke all on function public.cash_shift_expected(uuid, timestamptz) from public, anon;",
  "grant execute on function public.cash_shift_expected(uuid, timestamptz) to authenticated, service_role;",
  "grant execute on function public.admin_expense_report(date, date, uuid) to authenticated;",
  "grant select on public.inventory_balances_movements to authenticated;",
  "revoke all on function public.force_close_cash_shift(uuid,bigint,text) from public, anon;",
  "grant execute on function public.force_close_cash_shift(uuid,bigint,text) to authenticated;",
  "revoke all on function public.cash_shift_expected(uuid, timestamptz) from public, anon;",
  "grant execute on function public.cash_shift_expected(uuid, timestamptz) to authenticated;",
  "revoke all on function public.admin_product_sales(date,date,uuid) from public, anon;",
  "grant execute on function public.admin_product_sales(date,date,uuid) to authenticated;",
  "revoke all on function public.store_catalog_page(uuid, uuid[], text, text, text, text, bigint, bigint, boolean, boolean, numeric, text, boolean, integer, integer) from public;",
  "grant execute on function public.store_catalog_page(uuid, uuid[], text, text, text, text, bigint, bigint, boolean, boolean, numeric, text, boolean, integer, integer) to anon, authenticated, service_role;",
  "grant select on public.inventory_balances to authenticated, service_role;",
  "revoke all on function public.store_catalog_page(uuid, uuid[], text, text, text, text, bigint, bigint, boolean, boolean, numeric, text, boolean, integer, integer) from public;",
  "grant execute on function public.store_catalog_page(uuid, uuid[], text, text, text, text, bigint, bigint, boolean, boolean, numeric, text, boolean, integer, integer) to anon, authenticated, service_role;",
  "revoke all on function public.create_store_order(uuid, uuid, text, text, text, text, jsonb, text, text, text, jsonb) from public, anon, authenticated;",
  "grant execute on function public.create_store_order(uuid, uuid, text, text, text, text, jsonb, text, text, text, jsonb) to service_role;",
  "revoke all on function public.transition_online_order(uuid,text) from public, anon;",
  "grant execute on function public.transition_online_order(uuid,text) to authenticated;",
  "revoke select on public.customers from authenticated;",
  "grant select (id, company_id, name, phone_last4, address, governorate, notes, tags, source, marketing_consent, created_at, updated_at, merged_into, merged_at, name_normalized) on public.customers to authenticated;",
  "revoke all on function public.customer_phone_full(uuid) from public, anon;",
  "grant execute on function public.customer_phone_full(uuid) to authenticated;",
  "revoke all on function public.customer_lookup_by_phone(text) from public, anon;",
  "grant execute on function public.customer_lookup_by_phone(text) to authenticated;",
  "revoke all on function public.order_customer_phone(uuid) from public, anon;",
  "grant execute on function public.order_customer_phone(uuid) to authenticated;",
  "revoke all on function public.close_cash_shift(uuid,bigint) from public, anon;",
  "grant execute on function public.close_cash_shift(uuid,bigint) to authenticated;",
  "revoke all on function public.force_close_cash_shift(uuid,bigint,text) from public, anon;",
  "grant execute on function public.force_close_cash_shift(uuid,bigint,text) to authenticated;",
  "revoke all on function public.close_attendance_month(integer,integer) from public, anon;",
  "grant execute on function public.close_attendance_month(integer,integer) to authenticated;",
  "revoke all on function public.find_duplicate_customers() from public, anon;",
  "grant execute on function public.find_duplicate_customers() to authenticated;",
];

/** Executable by `anon` only through the two doors 0246 names, and the calls that prove it. */
const ANON_MUST_NOT_EXECUTE: { name: string; call: string }[] = [
  { name: 'void_sale_core', call: 'select public.void_sale_core(null::uuid, null::uuid, null::uuid, null::text, null::uuid)' },
  { name: 'write_audit', call: 'select public.write_audit(null::text, null::text, null::text, null::jsonb, null::jsonb, null::uuid)' },
  { name: 'next_document_no', call: 'select public.next_document_no(null::text)' },
];

const ANON_MUST_EXECUTE: { name: string; call: string }[] = [
  { name: 'store_catalog_page', call: 'select public.store_catalog_page(null::uuid, null::uuid[], null::text, null::text, null::text, null::text, null::bigint, null::bigint, null::boolean, null::boolean, null::numeric, null::text, null::boolean, null::integer, null::integer)' },
  { name: 'create_store_order', call: 'select public.create_store_order(null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::jsonb, null::text, null::text, null::text, null::jsonb)' },
];

/** Replay the rules. A function the restored database does not have is skipped, not fatal: an older dump into a
 *  newer server is a legitimate restore. */
export async function applyPostRestoreAcl(pool: Pool): Promise<{ applied: number; skipped: string[]; missing: string[] }> {
  const skipped: string[] = [];
  // A relation this database does not have is not a reason to abandon a restore that already wrote the data:
  // the list is built from today's migrations, and an older dump (or a database built before a migration that
  // created a view) has nothing to grant on. Stopping here left the operator reading «فشل» over a database that
  // was already restored, with half its grants applied. The statement is recorded and carried into the report.
  const missing: string[] = [];
  let applied = 0;
  for (const statement of POST_RESTORE_ACL) {
    try {
      await pool.query(statement);
      applied += 1;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === '42883') { skipped.push(statement); continue; } // undefined_function
      if (code === '42P01' || code === '3F000') { missing.push(statement); continue; } // undefined_table / undefined_schema
      throw new Error(`تعذر تطبيق قواعد الصلاحيات بعد الاسترجاع (${code || 'ERR'}): ${statement.slice(0, 120)} — ${(error as Error).message}`);
    }
  }
  return { applied, skipped, missing };
}

/**
 * Prove the result by calling the functions, not by reading a catalogue: as `anon`, a sensitive function must be
 * refused and a storefront door must open. Every call runs in a transaction that is rolled back.
 */
export async function anonAccessCheck(pool: Pool): Promise<{ leaked: string[]; closed: string[]; doorsClosed: string[] }> {
  const leaked: string[] = [];
  const closed: string[] = [];
  const doorsClosed: string[] = [];
  const asAnon = async (call: string): Promise<'blocked' | 'ran'> => {
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query('set local role anon');
      try {
        await client.query(call);
        return 'ran';
      } catch (error) {
        return (error as { code?: string }).code === '42501' ? 'blocked' : 'ran';
      } finally { await client.query('rollback').catch(() => undefined); }
    } finally { client.release(); }
  };
  for (const entry of ANON_MUST_NOT_EXECUTE) {
    if (await asAnon(entry.call) === 'ran') leaked.push(entry.name); else closed.push(entry.name);
  }
  for (const entry of ANON_MUST_EXECUTE) {
    if (await asAnon(entry.call) === 'blocked') doorsClosed.push(entry.name);
  }
  return { leaked, closed, doorsClosed };
}
