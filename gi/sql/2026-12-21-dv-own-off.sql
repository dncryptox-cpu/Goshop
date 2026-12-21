-- Thay Fam chọn "Đức Vinh" cho nhóm trùng → ẩn sản phẩm tự bán tương ứng trên web (và hiện lại khi đổi ý)
alter table public.products add column if not exists dv_off boolean not null default false;
create or replace function public.dv_own_off(p_secret text, p_kw text[]) returns jsonb language plpgsql security definer set search_path = public as $$
declare n_off int; n_on int;
begin
  if not public._dv_ok(p_secret) then raise exception 'DV_FORBIDDEN'; end if;
  update public.products p set is_active = false, dv_off = true
    where p.dv_group is null and p.is_active and exists(select 1 from unnest(coalesce(p_kw, '{}')) k where lower(p.name) like '%' || k || '%');
  get diagnostics n_off = row_count;
  update public.products p set is_active = true, dv_off = false
    where p.dv_off and not exists(select 1 from unnest(coalesce(p_kw, '{}')) k where lower(p.name) like '%' || k || '%');
  get diagnostics n_on = row_count;
  return jsonb_build_object('off', n_off, 'on', n_on);
end $$;
grant execute on function public.dv_own_off(text, text[]) to anon, authenticated;
select 'OK own_off' as ket_qua;
