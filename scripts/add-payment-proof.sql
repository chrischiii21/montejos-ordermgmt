-- Payment proof: the customer uploads their GCash/bank screenshot and the amount they sent
-- on the order link; the shop checks its account and confirms it from the dashboard.
-- See src/lib/payment-proof.ts and src/pages/api/payment-proof.ts.
--
-- Run this in the Supabase SQL editor BEFORE deploying the code that uses it.

alter table public.orders add column if not exists payment_proof_path   text;          -- file in the payment-proofs bucket (null = none, or cleaned up)
alter table public.orders add column if not exists payment_proof_amount numeric(10,2); -- amount the customer says they sent
alter table public.orders add column if not exists payment_proof_at     timestamptz;   -- when they uploaded it
alter table public.orders add column if not exists payment_confirmed_at timestamptz;   -- when the shop confirmed it
-- Off for suki / orders already arranged: the customer may submit without a payment screenshot.
alter table public.orders add column if not exists downpayment_required boolean not null default true;

-- Private bucket: no public URLs, and storage.objects has RLS with no policies, so only the
-- server (service-role key) can read or write it. The dashboard views a file through a
-- short-lived signed URL. 4 MB cap per file, images only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-proofs', 'payment-proofs', false, 4194304, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- The shop's GCash / Maribank QR codes, uploaded in Settings → Payment Info (src/lib/payment-methods.ts).
-- Private too: customers get them through GET /api/payment-qr. 2 MB cap, images only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-qr', 'payment-qr', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
