-- BIGGEST 0019: enforce catalogue grants inside the SECURITY DEFINER RPC and track SEO update dates.
-- Catalogue creation is now subject to the same temporary per-group grant as edit and image upload.
create or replace function public.create_model_with_variants(
  p_code text,
  p_name text,
  p_price_minor bigint,
  p_description text,
  p_category uuid,
  p_variants jsonb
) returns jsonb
language plpgsql
security definer
set search_path=public
as $$
declare
  c uuid:=public.current_company_id();
  uid uuid:=auth.uid();
  template public.code_templates%rowtype;
  model_id uuid;
  created_count integer:=0;
  color_item record;
  variant_item jsonb;
  part jsonb;
  model_part jsonb;
  color_part jsonb;
  size_part jsonb;
  model_token text;
  color_token text;
  size_token text;
  sku_value text;
  raw_model_token text;
  next_color integer;
  color_number integer;
  alpha_index integer;
  part_count integer:=0;
  required_keys integer:=0;
  checksum_total integer:=0;
  checksum_index integer:=0;
begin
  if c is null or public.current_app_role() not in ('super_admin','admin')
     or not public.can_edit_storefront_setting(c, 'catalog') then
    raise exception 'FORBIDDEN';
  end if;
  if length(trim(coalesce(p_code,'')))<2 or length(p_code)>60
     or length(trim(coalesce(p_name,'')))<2 or length(p_name)>160
     or p_price_minor<0 or p_price_minor>100000000000 then
    raise exception 'INVALID_MODEL';
  end if;
  if jsonb_typeof(p_variants)<>'array' or jsonb_array_length(p_variants)<1 or jsonb_array_length(p_variants)>500 then
    raise exception 'INVALID_VARIANTS';
  end if;
  if p_category is not null and not exists(select 1 from public.categories where id=p_category and company_id=c and active) then
    raise exception 'INVALID_CATEGORY';
  end if;

  select * into template from public.code_templates
  where company_id=c and active=true order by version desc limit 1 for update;
  if template.id is null then raise exception 'ACTIVE_CODE_TEMPLATE_REQUIRED'; end if;

  for part in select value from jsonb_array_elements(template.parts) loop
    part_count:=part_count+1;
    if part->>'key'='model' then model_part:=part; required_keys:=required_keys+1;
    elsif part->>'key'='color' then color_part:=part; required_keys:=required_keys+1;
    elsif part->>'key'='size' then size_part:=part; required_keys:=required_keys+1;
    else raise exception 'UNSUPPORTED_CODE_TEMPLATE_KEY:%',part->>'key'; end if;
  end loop;
  if part_count<>3 or required_keys<>3 then raise exception 'PRODUCT_TEMPLATE_MUST_INCLUDE_MODEL_COLOR_SIZE'; end if;

  raw_model_token:=substring(upper(trim(p_code)) from '([0-9]+)$');
  if raw_model_token is null then raise exception 'MODEL_CODE_MUST_END_WITH_DIGITS'; end if;
  if length(raw_model_token)>coalesce((model_part->>'length')::int,0) then raise exception 'MODEL_CODE_EXCEEDS_TEMPLATE_LENGTH'; end if;
  model_token:=lpad(raw_model_token,(model_part->>'length')::int,'0');
  if model_part->>'kind' not in ('numeric','alphanumeric') or model_token !~ '^[0-9]+$' then raise exception 'INVALID_MODEL_CODE_FOR_TEMPLATE'; end if;

  insert into public.models(company_id,category_id,code,name,description,base_price_minor)
  values(c,p_category,upper(trim(p_code)),trim(p_name),nullif(trim(coalesce(p_description,'')),''),p_price_minor)
  returning id into model_id;

  -- Allocate and persist color aliases once per distinct color for this template.
  for color_item in
    select distinct trim(value->>'colorName') as color_name
    from jsonb_array_elements(p_variants)
    order by color_name
  loop
    if length(coalesce(color_item.color_name,''))<1 or length(color_item.color_name)>80 then raise exception 'INVALID_COLOR_NAME'; end if;
    select value_code into color_token from public.code_value_aliases
      where template_id=template.id and value_key='color' and label=color_item.color_name and active
      order by used desc,value_code limit 1;
    if color_token is null then
      if color_part->>'kind'='alpha' then
        -- Alpha aliases are fixed-width base-26 tokens (AA, AB, ...).
        -- Count all retained aliases so inactive codes are never reissued.
        select count(*)+1 into next_color from public.code_value_aliases
          where template_id=template.id and value_key='color';
      else
        select coalesce(max(case when value_code ~ '^[0-9]+$' then value_code::integer end),0)+1
          into next_color from public.code_value_aliases
          where template_id=template.id and value_key='color';
      end if;
      if color_part->>'kind'='alpha' then
        color_number:=next_color-1;
        color_token:='';
        for alpha_index in 1..(color_part->>'length')::int loop
          color_token:=chr(65+(color_number%26))||color_token;
          color_number:=color_number/26;
        end loop;
        if color_number>0 then raise exception 'COLOR_CODE_SPACE_EXHAUSTED'; end if;
      else
        color_token:=lpad(next_color::text,(color_part->>'length')::int,'0');
      end if;
      if length(color_token)>(color_part->>'length')::int then raise exception 'COLOR_CODE_SPACE_EXHAUSTED'; end if;
      insert into public.code_value_aliases(template_id,value_key,value_code,label,active,used)
      values(template.id,'color',color_token,color_item.color_name,true,false);
    end if;
    update public.code_value_aliases set used=true
      where template_id=template.id and value_key='color' and value_code=color_token;
  end loop;

  for variant_item in select value from jsonb_array_elements(p_variants) loop
    if length(coalesce(trim(variant_item->>'size'),''))<1 or length(coalesce(trim(variant_item->>'size'),''))>30 then raise exception 'INVALID_SIZE'; end if;
    if length(coalesce(trim(variant_item->>'colorName'),''))<1 then raise exception 'INVALID_COLOR_NAME'; end if;
    select value_code into color_token from public.code_value_aliases
      where template_id=template.id and value_key='color' and label=trim(variant_item->>'colorName') and active
      order by used desc,value_code limit 1;
    if color_token is null then raise exception 'COLOR_ALIAS_NOT_FOUND'; end if;

    select value_code into size_token from public.code_value_aliases
      where template_id=template.id and value_key='size' and label=upper(trim(variant_item->>'size')) and active
      order by used desc,value_code limit 1;
    if size_token is null then size_token:=upper(trim(variant_item->>'size')); end if;

    if (color_part->>'kind')='numeric' and color_token !~ '^[0-9]+$'
      or (color_part->>'kind')='alpha' and color_token !~ '^[A-Z]+$'
      or (color_part->>'kind')='alphanumeric' and color_token !~ '^[A-Z0-9]+$' then raise exception 'INVALID_COLOR_ALIAS_CODE'; end if;
    if (size_part->>'kind')='numeric' and size_token !~ '^[0-9]+$'
      or (size_part->>'kind')='alpha' and size_token !~ '^[A-Z]+$'
      or (size_part->>'kind')='alphanumeric' and size_token !~ '^[A-Z0-9]+$' then raise exception 'INVALID_SIZE_CODE'; end if;
    if length(color_token)>(color_part->>'length')::int or length(size_token)>(size_part->>'length')::int then raise exception 'VARIANT_CODE_EXCEEDS_TEMPLATE_LENGTH'; end if;
    color_token:=lpad(color_token,(color_part->>'length')::int,case when color_part->>'kind'='alpha' then 'A' else '0' end);
    size_token:=lpad(size_token,(size_part->>'length')::int,case when size_part->>'kind'='alpha' then 'A' else '0' end);

    sku_value:='';
    for part in select value from jsonb_array_elements(template.parts) loop
      if sku_value<>'' then sku_value:=sku_value||template.separator; end if;
      case part->>'key'
        when 'model' then sku_value:=sku_value||model_token;
        when 'color' then sku_value:=sku_value||color_token;
        when 'size' then sku_value:=sku_value||size_token;
      end case;
    end loop;
    if template.check_digit then
      checksum_total:=0;
      for checksum_index in 1..length(sku_value) loop
        checksum_total:=checksum_total+(ascii(substr(sku_value,checksum_index,1))*checksum_index);
      end loop;
      sku_value:=sku_value||template.separator||(checksum_total%10)::text;
    end if;
    if coalesce((variant_item->>'barcode'),'')<>'' and length(variant_item->>'barcode')>80 then raise exception 'INVALID_BARCODE'; end if;
    insert into public.variants(model_id,sku,template_version,size,color_code,color_name,barcode)
    values(model_id,sku_value,template.version,upper(trim(variant_item->>'size')),color_token,trim(variant_item->>'colorName'),nullif(trim(variant_item->>'barcode'),''));
    created_count:=created_count+1;
  end loop;

  insert into public.audit_logs(company_id,actor_id,action,entity,entity_id,after_data)
  values(c,uid,'model.created','model',model_id::text,
    jsonb_build_object('code',upper(trim(p_code)),'name',trim(p_name),'priceMinor',p_price_minor,'variantCount',created_count,'templateVersion',template.version));
  return jsonb_build_object('modelId',model_id,'variantCount',created_count,'templateVersion',template.version);
end $$;

revoke all on function public.create_model_with_variants(text,text,bigint,text,uuid,jsonb) from public,anon;
grant execute on function public.create_model_with_variants(text,text,bigint,text,uuid,jsonb) to authenticated;

alter table public.models add column if not exists updated_at timestamptz not null default now();
alter table public.categories add column if not exists updated_at timestamptz not null default now();
create or replace function public.set_storefront_content_updated_at()
returns trigger language plpgsql set search_path=public as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists models_set_updated_at on public.models;
create trigger models_set_updated_at before update on public.models
for each row execute function public.set_storefront_content_updated_at();
drop trigger if exists categories_set_updated_at on public.categories;
create trigger categories_set_updated_at before update on public.categories
for each row execute function public.set_storefront_content_updated_at();
notify pgrst, 'reload schema';
