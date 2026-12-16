-- 0097 — supplier returns read as documents, not as one row per variant.
--
-- The branch sends one event per variant and now sends the return's documentNo with each of them, so four variants of one
-- return arrive as four events under one number. The office needs the document: one row per number, with its lines inside.
-- Events from before the number existed have none, so each of those stays its own row under «بلا مستند» rather than being
-- lumped into one invented document.

drop view if exists public.supplier_return_documents;
create view public.supplier_return_documents
with (security_invoker = true) as
select
  r.company_id,
  r.branch_id,
  coalesce(r.document_no, 'undoc:' || r.return_id::text) as group_key,
  -- The console's table needs a stable row key, and a document is the row.
  coalesce(r.document_no, 'undoc:' || r.return_id::text) as id,
  r.document_no,
  min(r.occurred_at) as occurred_at,
  sum(r.quantity)::bigint as quantity,
  -- No known cost is not a value of zero: a return of units the cloud never priced shows «—», not 0.
  case when count(r.cost_minor) = 0 then null else sum(r.cost_minor * r.quantity)::bigint end as value_minor,
  count(*)::bigint as line_count,
  max(r.reason) as reason,
  max(r.cashier_name) as cashier_name,
  jsonb_agg(jsonb_build_object(
    'variantId', r.variant_id,
    'sku', v.sku,
    'modelName', m.name,
    'quantity', r.quantity,
    'costMinor', r.cost_minor,
    'reason', r.reason
  ) order by v.sku) as lines
from public.supplier_returns r
left join public.variants v on v.id = r.variant_id
left join public.models m on m.id = v.model_id
group by r.company_id, r.branch_id, coalesce(r.document_no, 'undoc:' || r.return_id::text), r.document_no;

grant select on public.supplier_return_documents to authenticated;
