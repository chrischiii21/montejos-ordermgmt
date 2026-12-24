-- Live Kitchen checklist: one row per dish ticked as ready (no row = not ready yet).
-- Run this once in the Supabase SQL editor. Until then the checklist shows, but ticks can't be saved.
-- Also holds the Dec 24 / Dec 31 "Delivery confirmed" switch.
-- item_key comes from src/lib/prep-checklist.ts. Deleting an order removes its ticks.
create table if not exists public.order_prep_checks (
	order_id text not null references public.orders(id) on delete cascade,
	item_key text not null,
	checked_at timestamptz not null default now(),
	primary key (order_id, item_key)
);

-- Server-only, like every other table (see supabase-lockdown.sql).
alter table public.order_prep_checks enable row level security;
revoke all on public.order_prep_checks from anon, authenticated;
grant select, insert, update, delete on public.order_prep_checks to service_role;
