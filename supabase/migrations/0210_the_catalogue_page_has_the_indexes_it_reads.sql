-- 0210: the indexes the store catalogue page actually reads, and nothing speculative.
--
-- The catalogue endpoint (/v1/store/catalog) makes five reads: inventory_policy by company, locations by company+active,
-- models (with categories, model_images and variants embedded) by company+published+active+audience+fit_segment ordered
-- by created_at desc, inventory_balances by company+location, and categories by company+active+storefront_visible.
--
-- What already exists and is used: models_storefront_published_idx (company_id, published, active, fit_segment,
-- created_at desc); variants_model_id_sku_key, whose leading column is the model_id the embed joins on; and for the
-- balance view, stock_movements_company_location_variant_idx and stock_reservations_active_idx. EXPLAIN on this database
-- shows every one of those queries running in single-digit milliseconds - the balance view 2.5 ms, the models join
-- 20 ms - so the seconds the endpoint takes are not spent here.
--
-- What is genuinely missing is below: the image embed has no index on model_images.model_id at all (only its primary
-- key), the category read has no index that carries its filters and its sort, and the storefront page predicate has no
-- index of its own. None of them is the cause of a slow response today - these tables are 145 and 7 rows - but each is
-- a full scan that grows with the catalogue, and each costs nothing to add now.

create index if not exists model_images_model_sort_idx
  on public.model_images (model_id, sort_order);

create index if not exists categories_storefront_idx
  on public.categories (company_id, active, storefront_visible, sort_order);

-- The exact shape of the catalogue page: one company's published mens big-and-tall products, newest first.
create index if not exists models_storefront_page_idx
  on public.models (company_id, created_at desc)
  where published and active and audience = 'men' and fit_segment = 'big_tall';

-- locations is deliberately not indexed: it holds one row per branch plus the warehouse and the online room, so the
-- company+active lookup is a single page and the planner would never choose an index over it.
