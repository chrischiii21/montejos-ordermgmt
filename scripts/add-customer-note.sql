-- Customer's note to the shop (special requests), typed on the order link.
-- Run this in the Supabase SQL editor BEFORE deploying the code that uses it:
-- the family calendar and calendar feed select this column by name.
alter table public.orders add column if not exists customer_note text;
