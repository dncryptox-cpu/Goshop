-- Khuyến mãi kênh Telegram (Edge Function shop-group): đặt giá giảm / trả giá cũ. Chỉ gọi được khi có khoá nối GI.
-- p_items: hàng tự bán {gv, price} hoặc trả giá {gv, price, wallet, expect} (chỉ trả khi giá vẫn đang là giá khuyến mãi);
--          hàng nguồn API {pid, price} (đổi luôn trên web, sau đó dv_sync giữ đúng giá).
create or replace function public.promo_price(p_secret text, p_items jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare it jsonb; v public.variants; r jsonb := '[]'::jsonb; p bigint;
begin
  if not public._dv_ok(p_secret) then raise exception 'DV_FORBIDDEN'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    p := (it->>'price')::bigint;
    if p is null or p <= 0 then raise exception 'BAD_PRICE'; end if;
    if it ? 'pid' then
      update public.variants set price = p where dv_product_id = it->>'pid';
    elsif it ? 'expect' then
      update public.variants set price = p, wallet_price = case when it ? 'wallet' then (it->>'wallet')::bigint else wallet_price end
        where id = (it->>'gv')::uuid and dv_product_id is null and price = (it->>'expect')::bigint;
    else
      select * into v from public.variants where id = (it->>'gv')::uuid and dv_product_id is null for update;
      if not found then raise exception 'NOT_FOUND'; end if;
      if p >= v.price then raise exception 'NOT_LOWER %', v.label; end if;
      if p <= v.cost then raise exception 'BELOW_COST %', v.label; end if;
      update public.variants set price = p, wallet_price = case when wallet_price > p then p else wallet_price end where id = v.id;
      r := r || jsonb_build_object('gv', v.id, 'old', v.price, 'wallet', v.wallet_price);
    end if;
  end loop;
  return r;
end $$;
revoke all on function public.promo_price(text, jsonb) from public;
grant execute on function public.promo_price(text, jsonb) to anon, service_role;
