-- Gộp kho: admin GI là gốc cho sản phẩm / giá / kho của cả web và bot Telegram
alter table public.variants add column if not exists ctv_price bigint;
alter table public.products add column if not exists bot_ytb boolean not null default false;

-- nhập kho: gói giao ngay giữ nguyên phần sau dấu | đầu tiên làm mật khẩu (để không mất 2FA / ghi chú)
create or replace function public.admin_import_stock(p_variant uuid, p_lines text) returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v public.variants; line text; parts text[]; d date; ok int := 0; bad text[] := '{}'; pw text;
begin
  if not public.is_admin() then raise exception 'ADMIN_ONLY'; end if;
  select * into v from public.variants where id = p_variant;
  if v.id is null or v.kind = 'manual' then raise exception 'VARIANT_NOT_STOCKABLE'; end if;
  for line in select trim(l) from regexp_split_to_table(coalesce(p_lines,''), E'\n') l where trim(l) <> '' loop
    parts := string_to_array(line, '|');
    d := null;
    if coalesce(trim(parts[1]),'') = '' or coalesce(trim(parts[2]),'') = '' then bad := bad || line; continue; end if;
    if v.kind = 'fixed' then
      begin d := to_date(trim(parts[3]), 'DD/MM/YYYY'); exception when others then d := null; end;
      if d is null or d <= current_date then bad := bad || line; continue; end if;
      pw := trim(parts[2]);
    else
      pw := trim(substr(line, position('|' in line) + 1));
    end if;
    insert into public.stock(variant_id, login, password, expires_at) values (v.id, trim(parts[1]), pw, d);
    ok := ok + 1;
  end loop;
  return jsonb_build_object('imported', ok, 'rejected', to_jsonb(bad));
end $function$;

-- bot đọc danh mục SP tự bán (không gồm hàng ĐV — bot tự lo phần đó)
create or replace function public.bot_catalog(p_secret text) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public._dv_ok(p_secret) then raise exception 'DV_FORBIDDEN'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'category', p.category, 'description', p.description,
      'icon_key', p.icon_key, 'is_active', p.is_active and not coalesce(p.dv_off, false), 'ytb', p.bot_ytb, 'sort', p.sort,
      'variants', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'label', v.label, 'days', v.days, 'kind', v.kind, 'require_email', v.require_email,
          'price', v.price, 'ctv_price', v.ctv_price, 'is_active', v.is_active,
          'stock', case when v.kind = 'manual' then null else (select count(*) from public.stock s where s.variant_id = v.id and s.status = 'avail' and (v.kind <> 'fixed' or s.expires_at > current_date)) end)
        order by v.sort, v.label) from public.variants v where v.product_id = p.id and v.dv_product_id is null), '[]'::jsonb)) order by p.sort, p.name)
    from public.products p where p.dv_group is null and p.name not ilike 'test%'), '[]'::jsonb);
end $$;

-- bot bán: lấy tài khoản trong kho (đánh dấu đã bán)
create or replace function public.bot_take(p_secret text, p_variant uuid, p_qty int, p_ref text) returns jsonb language plpgsql security definer set search_path = public as $$
declare v public.variants; ids bigint[]; items jsonb;
begin
  if not public._dv_ok(p_secret) then raise exception 'DV_FORBIDDEN'; end if;
  select * into v from public.variants where id = p_variant;
  if v.id is null or v.kind = 'manual' then return jsonb_build_object('ok', false, 'error', 'gói không có kho'); end if;
  select array_agg(id) into ids from (select id from public.stock where variant_id = v.id and status = 'avail' and (v.kind <> 'fixed' or expires_at > current_date)
    order by expires_at asc nulls last, id limit greatest(1, p_qty) for update skip locked) q;
  if coalesce(array_length(ids, 1), 0) < greatest(1, p_qty) then return jsonb_build_object('ok', false, 'have', coalesce(array_length(ids, 1), 0)); end if;
  update public.stock set status = 'sold', note = left('bot ' || coalesce(p_ref, ''), 200) where id = any(ids);
  select jsonb_agg(jsonb_build_object('login', login, 'password', password, 'expires_at', expires_at) order by id) into items from public.stock where id = any(ids);
  return jsonb_build_object('ok', true, 'items', items);
end $$;

-- chuyển kho bot sang (chỉ dùng 1 lần lúc gộp)
create or replace function public.bot_import(p_secret text, p_variant uuid, p_lines text[]) returns int language plpgsql security definer set search_path = public as $$
declare l text; n int := 0;
begin
  if not public._dv_ok(p_secret) then raise exception 'DV_FORBIDDEN'; end if;
  foreach l in array coalesce(p_lines, '{}') loop
    if position('|' in l) > 1 then insert into public.stock(variant_id, login, password, note) values (p_variant, trim(split_part(l, '|', 1)), trim(substr(l, position('|' in l) + 1)), 'từ kho bot'); n := n + 1; end if;
  end loop;
  return n;
end $$;
grant execute on function public.bot_catalog(text), public.bot_take(text, uuid, int, text), public.bot_import(text, uuid, text[]) to anon, authenticated;
-- admin: đọc / lưu giá CTV (bảng variants cấp quyền từng cột → qua hàm admin)
create or replace function public.admin_ctv_prices() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'ADMIN_ONLY'; end if;
  return coalesce((select jsonb_object_agg(id, ctv_price) from public.variants where ctv_price is not null), '{}'::jsonb);
end $$;
create or replace function public.admin_set_price(p_variant uuid, p_cost bigint, p_price bigint, p_wallet bigint, p_ctv bigint) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'ADMIN_ONLY'; end if;
  update public.variants set cost = p_cost, price = p_price, wallet_price = p_wallet, ctv_price = nullif(p_ctv, 0) where id = p_variant;
end $$;
grant execute on function public.admin_ctv_prices(), public.admin_set_price(uuid, bigint, bigint, bigint, bigint) to authenticated;
select 'OK kho chung' as ket_qua;
