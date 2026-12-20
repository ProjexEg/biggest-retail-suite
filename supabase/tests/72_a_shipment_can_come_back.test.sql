-- 72: the door that brings a shipment back (0260).
--
-- Dispatch takes the quantity out of the sender and receiving puts it into the receiver. Nothing in between could
-- give it back: a transfer lost in transit left the stock out of the sender's ledger and in nobody else's. The
-- function itself needs a live transfer to run against, so this pins what a fresh install must have for the console
-- to be able to call it at all - the signature, the owner's rights, and who may execute it.

select t.logout();

select t.ok(exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname = 'public' and p.proname = 'return_stock_transfer'
                      and pg_get_function_identity_arguments(p.oid) = 'p_transfer uuid, p_reason text'),
  'return_stock_transfer(uuid, text) exists');

select t.ok((select prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'return_stock_transfer'),
  'and runs as its owner, so it can write the ledger');

select t.ok(has_function_privilege('authenticated', 'public.return_stock_transfer(uuid,text)', 'execute'),
  'a signed-in account may call it');

select t.ok(not has_function_privilege('anon', 'public.return_stock_transfer(uuid,text)', 'execute'),
  'a visitor may not');
