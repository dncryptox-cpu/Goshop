-- Giảm giá CTV có hạn cho hàng tự bán (Edge Function shop-group, tab Nhắn khách qua bot). Chỉ gọi được khi có khoá nối GI.
-- p_items: {gv, ctv} đặt giá giảm → trả về raw = giá CTV cũ (null = đang theo giá lẻ)
--          {gv, ctv, expect} trả giá cũ, chỉ khi giá vẫn đang là giá khuyến mãi
create or replace function public.promo_ctv(p_secret text, p_items jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare it jsonb; v public.variants; r jsonb := '[]'::jsonb; p bigint;
begin
  if not public._dv_ok(p_secret) then raise exception 'DV_FORBIDDEN'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    p := (it->>'ctv')::bigint;
    if it ? 'expect' then
      update public.variants set ctv_price = p where id = (it->>'gv')::uuid and dv_product_id is null and ctv_price = (it->>'expect')::bigint;
    else
      if p is null or p <= 0 then raise exception 'BAD_PRICE'; end if;
      select * into v from public.variants where id = (it->>'gv')::uuid and dv_product_id is null for update;
      if not found then raise exception 'NOT_FOUND'; end if;
      if p >= coalesce(nullif(v.ctv_price, 0), v.price) then raise exception 'NOT_LOWER %', v.label; end if;
      if p <= v.cost then raise exception 'BELOW_COST %', v.label; end if;
      update public.variants set ctv_price = p where id = v.id;
      r := r || jsonb_build_object('gv', v.id, 'old', coalesce(nullif(v.ctv_price, 0), v.price), 'raw', v.ctv_price);
    end if;
  end loop;
  return r;
end $$;
revoke all on function public.promo_ctv(text, jsonb) from public;
grant execute on function public.promo_ctv(text, jsonb) to anon, service_role;
