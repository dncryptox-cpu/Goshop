-- Đưa các gói bot đang bán mà web chưa có vào admin GI (chạy 1 lần)
update public.products set bot_ytb = true where id = '71ef3310-cadf-4943-8d4f-6a4114599d16';   -- YouTube: bot đi luồng YouTube riêng
insert into public.products (id, name, category, description, icon_key, logo_color, logo_text, is_active)
select 'c0de0000-0000-4000-8000-00000000ca01', 'Canva Pro', category, 'Canva Pro chính chủ — nâng cấp vào email của bạn.', 'si:canva', '#00C4CC', 'CV', true
  from public.products where id = '8bf8f8f1-3bdf-4665-8e35-9fe1f6ee6103' on conflict (id) do nothing;
insert into public.products (id, name, category, description, icon_key, logo_color, logo_text, is_active)
select 'c0de0000-0000-4000-8000-00000000ca02', 'Netflix Premium', category, 'Tài khoản Netflix Premium, giao ngay sau khi thanh toán.', 'si:netflix', '#E50914', 'NF', true
  from public.products where id = '71ef3310-cadf-4943-8d4f-6a4114599d16' on conflict (id) do nothing;
insert into public.variants (id, product_id, label, days, kind, require_email, cost, price, is_active) values
  ('c0de0000-0000-4000-8000-0000000000a1', '71ef3310-cadf-4943-8d4f-6a4114599d16', '3 tháng', 90, 'manual', true, 0, 130000, true),
  ('c0de0000-0000-4000-8000-0000000000a2', '71ef3310-cadf-4943-8d4f-6a4114599d16', '6 tháng', 180, 'manual', true, 0, 200000, true),
  ('c0de0000-0000-4000-8000-0000000000a3', 'c0de0000-0000-4000-8000-00000000ca01', '12 tháng', 365, 'manual', true, 0, 300000, true),
  ('c0de0000-0000-4000-8000-0000000000a4', 'c0de0000-0000-4000-8000-00000000ca02', '3 tháng', 90, 'auto', false, 0, 270000, true),
  ('c0de0000-0000-4000-8000-0000000000a5', 'b809b0a2-0074-4230-94a7-3de0b4f83ad8', '1 tháng · dùng chung', 30, 'auto', false, 0, 120000, true)
on conflict (id) do nothing;
select p.name, v.label, v.kind, v.price from public.variants v join public.products p on p.id = v.product_id where v.id::text like 'c0de%' order by 1, 2;
