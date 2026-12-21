-- GI v2: đồng bộ toàn bộ hàng ĐV tự động + logo hãng + tồn kho ĐV
alter table public.variants add column if not exists dv_stock int;
alter table public.products add column if not exists dv_group text;

create or replace function public.dv_sync(p_secret text, p_items jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare it jsonb; pid uuid; vid uuid; n_new int := 0; n_upd int := 0; ids text[] := '{}';
begin
  if not public._dv_ok(p_secret) then raise exception 'DV_FORBIDDEN'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    ids := ids || (it->>'pid'); vid := null; pid := null;
    select id into vid from public.variants where dv_product_id = it->>'pid' limit 1;
    if vid is not null then
      update public.variants set cost = (it->>'cost')::bigint, price = (it->>'price')::bigint, dv_stock = nullif(it->>'stock', '')::int,
        dv_type = it->>'type', require_email = (it->>'type') <> 'account', is_active = (it->>'active')::boolean where id = vid;
      n_upd := n_upd + 1;
    elsif (it->>'active')::boolean then
      select id into pid from public.products where dv_group = it->>'group' limit 1;
      if pid is null then
        insert into public.products(name, category, description, logo_text, logo_color, icon_key, sort, is_active, dv_group)
        values (it->>'group', it->>'cat', '', coalesce(it->>'mono', it->>'group'), coalesce(nullif(it->>'color', ''), '#334155'), case when coalesce(it->>'slug', '') <> '' then 'si:' || (it->>'slug') end, 60, true, it->>'group')
        returning id into pid;
      end if;
      insert into public.variants(id, product_id, label, days, cost, price, wallet_price, kind, require_email, sort, is_active, dv_product_id, dv_type, dv_stock)
      values (gen_random_uuid(), pid, it->>'label', greatest(1, (it->>'days')::int), (it->>'cost')::bigint, (it->>'price')::bigint, null, 'manual',
        (it->>'type') <> 'account', (select coalesce(max(sort), 0) + 1 from public.variants where product_id = pid), true, it->>'pid', it->>'type', nullif(it->>'stock', '')::int);
      n_new := n_new + 1;
    end if;
  end loop;
  update public.variants set is_active = false where dv_product_id is not null and not (dv_product_id = any(ids)) and is_active;
  return jsonb_build_object('new', n_new, 'updated', n_upd);
end $$;
grant execute on function public.dv_sync(text, jsonb) to anon, authenticated;

-- logo hãng cho sản phẩm có sẵn
update public.products set icon_key = 'si:openai', logo_color = coalesce(logo_color, '#10A37F') where icon_key is null and name ilike 'chatgpt%';
update public.products set icon_key = 'si:claude' where icon_key is null and name ilike 'claude%';
update public.products set icon_key = 'si:googlegemini' where icon_key is null and name ilike 'gemini%';
update public.products set icon_key = 'si:youtube' where icon_key is null and name ilike 'youtube%';
update public.products set icon_key = 'si:netflix' where icon_key is null and name ilike 'netflix%';
update public.products set icon_key = 'si:canva' where icon_key is null and name ilike 'canva%';
update public.products set icon_key = 'si:spotify' where icon_key is null and name ilike 'spotify%';

-- danh mục: gói ĐV lấy tồn kho theo ĐV, có cờ dv (giao tự động)
create or replace function public.catalog() returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare t jsonb;
begin
  t := public.tier_for((select spent from public.profiles where id = auth.uid()));
  return jsonb_build_object('tier', t, 'bank', public.setting('bank'), 'products', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'category', p.category, 'description', p.description,
      'logo_text', p.logo_text, 'logo_color', p.logo_color, 'icon_key', p.icon_key,
      'variants', (select jsonb_agg(x order by x->>'sort_key') from (
        select jsonb_build_object(
          'id', v.id, 'label', v.label, 'days', v.days, 'kind', v.kind, 'require_email', v.require_email,
          'dv', v.dv_product_id is not null, 'dv_auto', v.dv_product_id is not null and coalesce(v.dv_type, '') = 'account',
          'list_price', v.price, 'sort_key', lpad(v.sort::text, 5, '0') || v.label,
          'stock', case when v.dv_product_id is not null then v.dv_stock else st.cnt end, 'lot_expires_at', st.exp, 'age_off', public.age_off(st.exp, v.days),
          'base', public.r1k(v.price * (100 - public.age_off(st.exp, v.days)) / 100.0),
          'pay', public.r1k(v.price * (100 - public.age_off(st.exp, v.days)) / 100.0)
               - public.r1k(public.r1k(v.price * (100 - public.age_off(st.exp, v.days)) / 100.0) * (t->>'off')::numeric / 100),
          'wallet_list', v.wallet_price,
          'wallet_pay', case when v.wallet_price is null then null else
               public.r1k(v.wallet_price * (100 - public.age_off(st.exp, v.days)) / 100.0)
               - public.r1k(public.r1k(v.wallet_price * (100 - public.age_off(st.exp, v.days)) / 100.0) * (t->>'off')::numeric / 100) end
        ) x
        from public.variants v
        left join lateral (
          select count(*) cnt, min(expires_at) filter (where v.kind = 'fixed') exp
          from public.stock s
          where s.variant_id = v.id and s.status = 'avail' and (v.kind <> 'fixed' or s.expires_at > current_date)
        ) st on v.kind <> 'manual'
        where v.product_id = p.id and v.is_active
      ) q)
    ) order by p.sort, p.name)
    from public.products p
    where p.is_active and exists(select 1 from public.variants v where v.product_id = p.id and v.is_active)
  ), '[]'::jsonb));
end $function$;

-- đặt đơn: gói ĐV hết hàng thì chặn
create or replace function public.place_order(p_variant uuid, p_pay text, p_email text default null::text) returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare uid uuid := auth.uid(); v public.variants; p public.products; s public.stock;
        pr public.profiles; t jsonb; off int := 0; lp bigint; base bigint; toff bigint; amt bigint; o public.orders;
begin
  if uid is null then raise exception 'LOGIN_REQUIRED'; end if;
  p_email := nullif(lower(trim(p_email)), '');
  if p_pay not in ('wallet','qr') then raise exception 'BAD_PAY_METHOD'; end if;
  perform public.release_expired_holds();

  select * into v from public.variants where id = p_variant and is_active;
  select * into p from public.products where id = v.product_id and is_active;
  if v.id is null or p.id is null then raise exception 'VARIANT_NOT_AVAILABLE'; end if;
  if v.dv_product_id is not null and v.dv_stock is not null and v.dv_stock <= 0 then raise exception 'OUT_OF_STOCK'; end if;
  if v.require_email and (p_email is null or p_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'EMAIL_REQUIRED';
  end if;

  if v.kind <> 'manual' then
    select * into s from public.stock
    where variant_id = v.id and status = 'avail' and (v.kind <> 'fixed' or expires_at > current_date)
    order by expires_at asc nulls last, id
    limit 1 for update skip locked;
    if s.id is not null and v.kind = 'fixed' then off := public.age_off(s.expires_at, v.days); end if;
  end if;

  select * into pr from public.profiles where id = uid for update;
  t    := public.tier_for(pr.spent);
  lp   := case when p_pay = 'wallet' and v.wallet_price is not null then v.wallet_price else v.price end;
  base := public.r1k(lp * (100 - off) / 100.0);
  toff := public.r1k(base * (t->>'off')::numeric / 100);
  amt  := base - toff;

  insert into public.orders(user_id, variant_id, product_name, variant_label, list_price, age_off, tier_off,
                            amount, pay_method, customer_email, stock_id, hold_until)
  values (uid, v.id, p.name, v.label, lp, off, (t->>'off')::int, amt, p_pay,
          case when v.require_email then p_email end, s.id,
          now() + make_interval(mins => (public.setting('qr_hold_minutes'))::text::int))
  returning * into o;

  if s.id is not null then update public.stock set status = 'hold', order_id = o.id where id = s.id; end if;

  if p_pay = 'wallet' then
    if pr.balance < amt then raise exception 'INSUFFICIENT_BALANCE'; end if;
    perform public._credit(uid, -amt, 'purchase', o.code, p.name || ' · ' || v.label);
    perform public._finalize_paid(o.id);
  end if;

  select * into o from public.orders where id = o.id;
  return to_jsonb(o);
end $function$;
select 'OK v2' as ket_qua;
