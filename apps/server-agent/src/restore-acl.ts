import type { Pool } from 'pg';

/**
 * The access rules 0246 establishes, replayed after a restore.
 *
 * A dump taken with `--no-acl` carries no grants, so a restore puts the tables back with whatever the server's
 * defaults give them - and on PostgreSQL the default for a function is EXECUTE to PUBLIC, which includes `anon`, the
 * publishable key that ships inside the storefront bundle. 0246 closed exactly that door on 37 functions, twelve of
 * which write. A restore therefore used to reopen every one of them while reporting success.
 *
 * The statements below are copied verbatim from supabase/migrations/0246_a_function_is_private_until_a_role_is_named.sql
 * and are applied in its order. If a later migration revokes something else, add it here too: the check below proves
 * only the functions it names, and a rule that is not in this list is a rule a restore loses.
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
];

/** Executable by `anon` only through the two doors 0246 names, and the calls that prove it. */
const ANON_MUST_NOT_EXECUTE: { name: string; call: string }[] = [
  { name: 'void_sale_core', call: 'select public.void_sale_core(null::uuid, null::uuid, null::uuid, null::text, null::uuid)' },
  { name: 'write_audit', call: "select public.write_audit(null::text, null::text, null::text, null::jsonb, null::jsonb, null::uuid)" },
  { name: 'next_document_no', call: 'select public.next_document_no(null::text)' },
];

const ANON_MUST_EXECUTE: { name: string; call: string }[] = [
  { name: 'store_catalog_page', call: 'select public.store_catalog_page(null::uuid, null::uuid[], null::text, null::text, null::text, null::text, null::bigint, null::bigint, null::boolean, null::boolean, null::numeric, null::text, null::boolean, null::integer, null::integer)' },
  { name: 'create_store_order', call: 'select public.create_store_order(null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::jsonb, null::text, null::text, null::text, null::jsonb)' },
];

/** Replay the rules. A function the restored database does not have is skipped, not fatal: an older dump into a
 *  newer server is a legitimate restore. */
export async function applyPostRestoreAcl(pool: Pool): Promise<{ applied: number; skipped: string[] }> {
  const skipped: string[] = [];
  let applied = 0;
  for (const statement of POST_RESTORE_ACL) {
    try {
      await pool.query(statement);
      applied += 1;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === '42883') { skipped.push(statement); continue; } // undefined_function
      throw new Error(`تعذر تطبيق قواعد الصلاحيات بعد الاسترجاع (${code || 'ERR'}): ${statement.slice(0, 120)} — ${(error as Error).message}`);
    }
  }
  return { applied, skipped };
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
