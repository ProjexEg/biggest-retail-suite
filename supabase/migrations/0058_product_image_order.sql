-- 0058: the order of a product's images is real data, not a display detail.
--
-- The store shows the image with the lowest sort_order as the product's cover, so an admin needs to be able to
-- move an image to the front, and to reorder the rest. One RPC sets the whole order in one transaction so a
-- half-applied reorder cannot leave two images claiming the same position.
create or replace function public.set_model_image_order(p_model uuid, p_image_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.current_company_id(); v_count integer; v_before jsonb;
begin
  if v_company is null or not public.has_permission('catalog.manage') then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from public.models where id = p_model and company_id = v_company) then
    raise exception 'MODEL_NOT_FOUND';
  end if;
  select count(*) into v_count from public.model_images where model_id = p_model;
  if coalesce(array_length(p_image_ids, 1), 0) <> v_count then
    raise exception 'IMAGE_LIST_MISMATCH';
  end if;
  if exists (
    select 1 from unnest(p_image_ids) as t(id)
     where not exists (select 1 from public.model_images mi where mi.id = t.id and mi.model_id = p_model)
  ) then
    raise exception 'IMAGE_NOT_IN_MODEL';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'sort_order', sort_order) order by sort_order), '[]'::jsonb)
    into v_before from public.model_images where model_id = p_model;
  update public.model_images mi
     set sort_order = t.pos - 1
    from (select id, ordinality as pos from unnest(p_image_ids) with ordinality as u(id, ordinality)) t
   where mi.id = t.id and mi.model_id = p_model;
  perform public.write_audit('model.images_reordered', 'model', p_model::text,
    jsonb_build_object('order', v_before),
    jsonb_build_object('order', to_jsonb(p_image_ids)));
end $$;
revoke all on function public.set_model_image_order(uuid, uuid[]) from public, anon;
grant execute on function public.set_model_image_order(uuid, uuid[]) to authenticated;
