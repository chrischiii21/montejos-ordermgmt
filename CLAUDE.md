# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Order management for Montejo's Lechon (Philippines; all business times are PHT, UTC+8). Astro 6 SSR app deployed on Vercel, data in Supabase.

## Commands

```bash
npm run dev        # http://localhost:4321
npm run build      # same build Vercel runs; the main compile check (no lint, type-check or test framework is configured)
```

Tests are standalone scripts in `scripts/`, run one at a time with Node (>=22.12; Node 23.6+ runs the `.ts` imports directly):

```bash
node scripts/test-reminder-skip.mjs   # offline, fakes Supabase/Telegram via assert
node scripts/test-calendar.mjs        # offline
node scripts/test-payment-proof.mjs   # offline: screenshot type, amount limits, 30-day cleanup
node scripts/test-order-unlock.mjs    # offline: "already filled up" lock, last-4-digits unlock
node scripts/test-prep-list.mjs       # offline: prep list dish totals and sections (lechon / bilao / sets / trays / combos), noon split
node scripts/test-prep-checklist.mjs # offline: Live Kitchen checklist, dishes per order and stable tick keys
node scripts/test-route-map.mjs      # offline: barangay read from the address for the Calendar route map
node scripts/test-create-order.js     # hits a running dev server on :4321
```

Others (`test-telegram`, `test-notifications-flow`, etc.) read `.env` and call real services.

Pushing to `main` deploys to production automatically.

## Architecture

**Three audiences, three entry points:**
- **Dashboard** (`src/pages/index.astro`, ~7.9k lines; most logic is one big client `<script>`) — the shop's view. Protected by `src/middleware.ts`, which checks the `dashboard_token` cookie (an HMAC of `DASHBOARD_PASSWORD`, see `isDashboardSession` in `src/lib/family-link.ts`; no fallback password) for every path not in `EXEMPT_PREFIXES`. Loads orders from `GET /api/orders`.
- **Customer order link** (`src/pages/order.astro?id=…&t=…`) — customer fills in details / adds items, loading the order from `/api/customer-order`. `t` is a server-only HMAC from `getOrderSignature` in `src/lib/order-access.ts` (secret: `ORDER_LINK_SECRET`, else the service-role key); the dashboard gets it as `link_t` from `/api/orders` and `/api/create-order`. Order ids are sequential, so never compute `t` in browser code. Once the order is submitted, the link alone shows only the first name; the details also need the order key `k` (`getOrderKey`), which the submitting browser gets, another device gets via the last 4 digits of the mobile number (`src/lib/order-unlock.ts`), and the emailed `/receipt` link carries. Old browser-hash links are accepted only via `canUseOrderLink` (before the cutoff, while the order awaits the customer). `api/update-order.ts` still restricts what customer-signed requests may change (only add items, validated by `src/lib/added-items.ts`).
- **Family calendar** (`src/pages/family/[key]*`) — secret-link PWA (data from `orders.json`) + `.ics` feed, guarded by its own key check (`src/lib/family-link.ts`), exempt from middleware.

**No browser code talks to Supabase.** RLS is on with no policies (`scripts/supabase-lockdown.sql`), so the anon key can do nothing; all reads and writes go through `src/pages/api/*` (or server-rendered pages) with `SUPABASE_SERVICE_ROLE_KEY`. All `/api` routes are exempt from the dashboard middleware, so each route must do its own auth check.

**Env access:** server code reads `process.env[name] || import.meta.env[name]` (see `src/lib/reminder-route.ts`) because Vercel functions get settings at runtime. Only `PUBLIC_*` vars are available in browser code and they must be set before build.

**Scheduled jobs** are Vercel crons in `vercel.json` (times in UTC; the README table mirrors it — update both together). Telegram reminder routes share `src/lib/reminder-route.ts` → `runOrderReminder` in `src/lib/reminders.js`. Crons check `Authorization: Bearer $CRON_SECRET` when it's set.

**Dec 24 and Dec 31** (`src/lib/manual-days.ts`): orders normally count as Completed once their time passes, but not on these two days; the shop marks them delivered in Live Kitchen → Ready. Any new "time has passed" logic must check `isManualDay`.

**Notifications:**
- Telegram to the owners: `src/lib/telegram.ts`.
- Customer emails via Resend: `src/lib/email.ts`. Its header documents each email kind and its trigger. It needs `RESEND_API_KEY`. The unique key on `order_notifications (order_id, channel, kind)` means each email sends at most once per order. Sending must never block saving an order.

**Menu & pricing:** `src/lib/menu.ts` is the source of truth in code (`MENU_ITEMS`, dessert options for Bilao packages); `montejos_menu.md` is the human-readable menu. Delivery fees: `src/lib/delivery-zones.ts` / `service-areas.ts`. Order item names encode choices inline, e.g. `"P4 Package (Bilao) [Dessert: Fruit Salad]"`.

**DB types:** `src/lib/database.types.ts` (hand-maintained; no Supabase CLI or migrations in the repo).
