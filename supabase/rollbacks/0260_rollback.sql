-- Rollback for 0260. A transfer already returned keeps its stock_movements row and its cancelled status: this removes
-- the door, not the history behind it.
drop function if exists public.return_stock_transfer(uuid, text);
notify pgrst, 'reload schema';
