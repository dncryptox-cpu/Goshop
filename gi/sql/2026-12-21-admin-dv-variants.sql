-- admin đọc gói nào là hàng ĐV (bảng variants chỉ cấp quyền từng cột, nên đọc qua hàm admin)
create or replace function public.admin_dv_variants() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'ADMIN_ONLY'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'pid', dv_product_id, 'stock', dv_stock)) from public.variants where dv_product_id is not null), '[]'::jsonb);
end $$;
grant execute on function public.admin_dv_variants() to authenticated;
select 'OK admin_dv' as ket_qua;
