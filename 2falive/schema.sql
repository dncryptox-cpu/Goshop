-- godnc.com/2falive — chạy 1 lần trong Supabase SQL Editor (project pxkwjxmrlucpoehpjbja).
-- Chỉ Edge Function fam2fa (service role) đọc/ghi được. Trang web không chạm thẳng vào bảng.
create table if not exists public.fam2fa_fams (
  id         bigint generated always as identity primary key,
  label      text not null default '',
  email      text not null,
  pass       text not null default '',
  mkp        text not null default '',
  twofa      text not null default '',
  note       text not null default '',
  codes      text[] not null default '{}',      -- các mã khách được lấy fam này
  deleted    boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists fam2fa_fams_email on public.fam2fa_fams (email) where not deleted;
create index if not exists fam2fa_fams_codes on public.fam2fa_fams using gin (codes);

create table if not exists public.fam2fa_codes (
  code       text primary key,                  -- luôn chữ thường
  name       text not null default '',
  all_fams   boolean not null default false,    -- true = lấy được tất cả fam
  exp        date,                              -- hết ngày này thì mã ngưng (giờ VN); trống = không hạn
  active     boolean not null default true,
  deleted    boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.fam2fa_log (
  id     bigint generated always as identity primary key,
  at     timestamptz not null default now(),
  code   text not null default '',
  ok     boolean not null,
  what   text not null default '',
  device text not null default '',
  ip     text not null default ''
);
create index if not exists fam2fa_log_at on public.fam2fa_log (at desc);

alter table public.fam2fa_fams  enable row level security;
alter table public.fam2fa_codes enable row level security;
alter table public.fam2fa_log   enable row level security;
revoke all on public.fam2fa_fams, public.fam2fa_codes, public.fam2fa_log from anon, authenticated;
grant all on public.fam2fa_fams, public.fam2fa_codes, public.fam2fa_log to service_role;
