-- Lưu lâu dài đơn của bot Telegram: desk-bot tự xoá đơn quá 90 ngày khỏi desk_docs cus_bot. ĐÃ CHẠY 31/12/2026 (project pxkwjxmrlucpoehpjbja).
-- Chỉ service key đọc được (có tài khoản đã giao cho khách). Khoá (ma, at): mã đơn có thể được bot dùng lại sau khi xoá.
create table if not exists public.bot_orders (
  ma text not null, at bigint not null, data jsonb not null, saved_at timestamptz not null default now(), primary key (ma, at)
);
alter table public.bot_orders enable row level security;
revoke all on public.bot_orders from anon, authenticated;
grant select, insert, update on public.bot_orders to service_role;

create or replace function public.bot_orders_save() returns integer
language sql security invoker set search_path = '' as $$
  with up as (
    insert into public.bot_orders as b (ma, at, data)
    select o.key, (o.value->>'at')::numeric::bigint, o.value
    from public.desk_docs d, jsonb_each(d.data->'orders') o
    where d.kind = 'settings' and d.key = 'cus_bot'
      and d.user_id = (select u.id from auth.users u where lower(u.email) = 'dncryptox@gmail.com')
      and jsonb_typeof(o.value->'at') = 'number'
    on conflict (ma, at) do update set data = excluded.data, saved_at = now()
    where b.data is distinct from excluded.data
    returning 1
  ) select count(*)::int from up;
$$;
revoke all on function public.bot_orders_save() from public, anon, authenticated;
select cron.schedule('bot-orders-save', '20 19 * * *', 'select public.bot_orders_save()');   -- 2h20 sáng giờ VN
