-- okshop. backend schema — Supabase Postgres
-- Run once in Supabase dashboard → SQL Editor.
-- Tables: profiles, shops, products, payments, subscriptions (+ audit events)
-- RLS on everything. Privileged writes go through Vercel /api (service role).

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- profiles
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text not null,
  display_name text,
  avatar_url  text,
  is_admin    boolean not null default false,
  created_at  timestamptz not null default now()
);

-- auto-create profile on Google signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do update
    set email = excluded.email,
        display_name = coalesce(excluded.display_name, public.profiles.display_name),
        avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- admin check used by RLS policies (security definer avoids RLS recursion)
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer set search_path = public
as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false);
$$;

-- ------------------------------------------------------------------- shops
create table if not exists public.shops (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references public.profiles (id) on delete cascade,
  slug          text not null unique
                check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  name          text not null,
  tagline       text,
  about         text,
  whatsapp      text,                       -- digits with country code, e.g. 9198xxxxxxxx
  template      text not null default 'doodle'
                check (template in ('doodle', 'boutique', 'clean', 'bold')),
  accent_color  text,
  font          text,
  logo_url      text,
  cover_url     text,
  offer_banner  text,
  timings       text,
  location      text,
  instagram     text,
  delivery_info text,
  rating        numeric(2,1),               -- display only (Google reviews later)
  sections      jsonb not null default '{}'::jsonb,  -- section on/off toggles
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists shops_owner_idx on public.shops (owner_id);

-- ---------------------------------------------------------------- products
create table if not exists public.products (
  id          uuid primary key default gen_random_uuid(),
  shop_id     uuid not null references public.shops (id) on delete cascade,
  name        text not null,
  description text,
  price_inr   integer not null check (price_inr >= 0),
  mrp_inr     integer check (mrp_inr is null or mrp_inr >= price_inr),
  category    text,
  image_url   text,
  badge       text check (badge is null or badge in ('bestseller', 'new')),
  in_stock    boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists products_shop_idx on public.products (shop_id, sort_order);

-- ---------------------------------------------------------------- payments
-- Manual UPI payments. UTR unique = same payment can't activate two shops.
create table if not exists public.payments (
  id              uuid primary key default gen_random_uuid(),
  shop_id         uuid not null references public.shops (id) on delete cascade,
  owner_id        uuid not null references public.profiles (id) on delete cascade,
  amount_inr      integer not null default 399 check (amount_inr > 0),
  upi_id          text not null default '7020672694@axl',
  utr             text not null unique check (utr ~ '^[0-9]{12}$'),
  screenshot_path text,                     -- path in private bucket payment-screenshots
  status          text not null default 'pending'
                  check (status in ('pending', 'approved', 'rejected')),
  submitted_at    timestamptz not null default now(),
  reviewed_at     timestamptz,
  reviewed_by     uuid references public.profiles (id),
  review_note     text
);
create index if not exists payments_shop_idx on public.payments (shop_id, submitted_at desc);
create index if not exists payments_status_idx on public.payments (status, submitted_at desc);

-- ------------------------------------------------------------ subscriptions
-- One row per paid period. Current period = latest row for the shop.
-- grace_until = valid_until + 2 days, stored but NEVER shown to customers.
create table if not exists public.subscriptions (
  id           uuid primary key default gen_random_uuid(),
  shop_id      uuid not null references public.shops (id) on delete cascade,
  payment_id   uuid references public.payments (id) on delete set null,
  status       text not null default 'provisional'
               check (status in ('provisional', 'active', 'paused', 'expired', 'rejected')),
  starts_at    timestamptz not null default now(),
  valid_until  timestamptz not null,        -- starts_at + 30 days (shown to owner)
  grace_until  timestamptz not null,        -- valid_until + 2 days (hidden)
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (grace_until >= valid_until)
);
create index if not exists subscriptions_shop_idx
  on public.subscriptions (shop_id, created_at desc);

-- audit trail for admin actions
create table if not exists public.subscription_events (
  id              uuid primary key default gen_random_uuid(),
  shop_id         uuid not null references public.shops (id) on delete cascade,
  subscription_id uuid references public.subscriptions (id) on delete set null,
  payment_id      uuid references public.payments (id) on delete set null,
  actor_id        uuid references public.profiles (id),
  action          text not null,  -- submitted|approved|rejected|paused|resumed|extended|expired
  note            text,
  created_at      timestamptz not null default now()
);

-- ------------------------------------------------------------- updated_at
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;
drop trigger if exists shops_touch on public.shops;
create trigger shops_touch before update on public.shops
  for each row execute function public.touch_updated_at();
drop trigger if exists products_touch on public.products;
create trigger products_touch before update on public.products
  for each row execute function public.touch_updated_at();
drop trigger if exists subscriptions_touch on public.subscriptions;
create trigger subscriptions_touch before update on public.subscriptions
  for each row execute function public.touch_updated_at();

-- ------------------------------------------------------- shop live helper
-- A shop link is live while its latest subscription is provisional/active
-- and grace has not run out. Used by RLS + the public shop page.
create or replace function public.shop_is_live(p_shop_id uuid)
returns boolean
language sql
stable
security definer set search_path = public
as $$
  select coalesce((
    select s.status in ('provisional', 'active') and s.grace_until > now()
    from public.subscriptions s
    where s.shop_id = p_shop_id
    order by s.created_at desc
    limit 1
  ), false);
$$;

-- --------------------------------------------------------------------- RLS
alter table public.profiles            enable row level security;
alter table public.shops               enable row level security;
alter table public.products            enable row level security;
alter table public.payments            enable row level security;
alter table public.subscriptions       enable row level security;
alter table public.subscription_events enable row level security;

-- profiles: own row (+ admin reads all); is_admin only changed via SQL/service role
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select using (id = auth.uid() or public.is_admin());
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update using (id = auth.uid())
  with check (id = auth.uid() and is_admin = (select is_admin from public.profiles where id = auth.uid()));

-- shops: owner full control; public can read only live shops; admin reads all
drop policy if exists shops_owner_all on public.shops;
create policy shops_owner_all on public.shops
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists shops_public_live on public.shops;
create policy shops_public_live on public.shops
  for select using (public.shop_is_live(id));
drop policy if exists shops_admin_select on public.shops;
create policy shops_admin_select on public.shops
  for select using (public.is_admin());

-- products: owner via shop; public read when shop live; admin read
drop policy if exists products_owner_all on public.products;
create policy products_owner_all on public.products
  for all using (exists (select 1 from public.shops s
                         where s.id = shop_id and s.owner_id = auth.uid()))
  with check (exists (select 1 from public.shops s
                      where s.id = shop_id and s.owner_id = auth.uid()));
drop policy if exists products_public_live on public.products;
create policy products_public_live on public.products
  for select using (public.shop_is_live(shop_id));
drop policy if exists products_admin_select on public.products;
create policy products_admin_select on public.products
  for select using (public.is_admin());

-- payments: owner reads own; inserts/reviews only via service role (/api)
drop policy if exists payments_owner_select on public.payments;
create policy payments_owner_select on public.payments
  for select using (owner_id = auth.uid());
drop policy if exists payments_admin_select on public.payments;
create policy payments_admin_select on public.payments
  for select using (public.is_admin());

-- subscriptions: owner reads own shop's; writes only via service role (/api)
drop policy if exists subscriptions_owner_select on public.subscriptions;
create policy subscriptions_owner_select on public.subscriptions
  for select using (exists (select 1 from public.shops s
                            where s.id = shop_id and s.owner_id = auth.uid()));
drop policy if exists subscriptions_admin_select on public.subscriptions;
create policy subscriptions_admin_select on public.subscriptions
  for select using (public.is_admin());

-- events: admin read only
drop policy if exists events_admin_select on public.subscription_events;
create policy events_admin_select on public.subscription_events
  for select using (public.is_admin());

-- ----------------------------------------------------------------- storage
-- payment-screenshots: private. shop-images: public read, owner write.
insert into storage.buckets (id, name, public)
values ('payment-screenshots', 'payment-screenshots', false),
       ('shop-images', 'shop-images', true)
on conflict (id) do nothing;

-- screenshot paths: <owner_id>/<payment-or-timestamp>.jpg
drop policy if exists screenshots_owner_insert on storage.objects;
create policy screenshots_owner_insert on storage.objects
  for insert with check (
    bucket_id = 'payment-screenshots'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
drop policy if exists screenshots_owner_admin_select on storage.objects;
create policy screenshots_owner_admin_select on storage.objects
  for select using (
    bucket_id = 'payment-screenshots'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );

-- shop image paths: <owner_id>/<shop_id>/<file>
drop policy if exists shop_images_public_select on storage.objects;
create policy shop_images_public_select on storage.objects
  for select using (bucket_id = 'shop-images');
drop policy if exists shop_images_owner_write on storage.objects;
create policy shop_images_owner_write on storage.objects
  for insert with check (
    bucket_id = 'shop-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
drop policy if exists shop_images_owner_update on storage.objects;
create policy shop_images_owner_update on storage.objects
  for update using (
    bucket_id = 'shop-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
drop policy if exists shop_images_owner_delete on storage.objects;
create policy shop_images_owner_delete on storage.objects
  for delete using (
    bucket_id = 'shop-images'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- After Rohan's first Google login, make him admin (edit the email):
-- update public.profiles set is_admin = true where email = 'ROHAN_LOGIN_EMAIL';

-- ------------------------------------------------- per-user isolation
-- One dashboard/shop per Google user (builder loads by owner_id).
-- Run once; if duplicate shops exist for an owner, keep the oldest and
-- delete/merge the rest first, then re-run.
create unique index if not exists shops_one_per_owner_idx
  on public.shops (owner_id);

-- ------------------------------------------------- payment hardening
-- Live = LATEST subscription only. (Any-row check meant pausing/rejecting
-- the latest period still left the shop live via an older row.)
create or replace function public.shop_is_live(p_shop_id uuid)
returns boolean
language sql
stable
security definer set search_path = public
as $$
  select coalesce((
    select s.status in ('provisional', 'active') and s.grace_until > now()
    from public.subscriptions s
    where s.shop_id = p_shop_id
    order by s.created_at desc
    limit 1
  ), false);
$$;
-- One subscription per payment (concurrent/double submit can't double-grant).
create unique index if not exists subscriptions_one_per_payment_idx
  on public.subscriptions (payment_id) where payment_id is not null;
