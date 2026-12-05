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
node scripts/test-create-order.js     # hits a running dev server on :4321
```

Others (`test-telegram`, `test-notifications-flow`, etc.) read `.env` and call real services.

Pushing to `main` deploys to production automatically.

## Architecture

**Three audiences, three entry points:**
- **Dashboard** (`src/pages/index.astro`, ~7.9k lines; most logic is one big client `<script>`) — the shop's view. Protected by `src/middleware.ts`, which checks the `dashboard_token` cookie against `DASHBOARD_PASSWORD` for every path not in `EXEMPT_PREFIXES`. Reads orders directly from Supabase in the browser with the anon key (`src/lib/supabase.ts`).
- **Customer order link** (`src/pages/order.astro?id=…&t=…`) — customer fills in details / adds items. `t` is a hash signature from `getOrderSignature`, which is **duplicated in three places**: `src/lib/order-access.ts`, `index.astro`, and `order.astro`. Keep them identical. It's computed client-side so it isn't a real secret; `api/update-order.ts` therefore restricts what customer-signed requests may change (only add items, validated against the menu by `src/lib/added-items.ts`).
- **Family calendar** (`src/pages/family/[key]*`) — secret-link PWA + `.ics` feed, guarded by its own key check (`src/lib/family-link.ts`), exempt from middleware.

**Writes go through `src/pages/api/*`**, which create a Supabase client with `SUPABASE_SERVICE_ROLE_KEY` per request. All `/api` routes are exempt from the dashboard middleware, so each route must do its own auth check.

**Env access:** server code reads `process.env[name] || import.meta.env[name]` (see `src/lib/reminder-route.ts`) because Vercel functions get settings at runtime. Only `PUBLIC_*` vars are available in browser code and they must be set before build.

**Scheduled jobs** are Vercel crons in `vercel.json` (times in UTC; the README table mirrors it — update both together). Telegram reminder routes share `src/lib/reminder-route.ts` → `runOrderReminder` in `src/lib/reminders.js`. Crons check `Authorization: Bearer $CRON_SECRET` when it's set.

**Notifications:**
- Telegram to the owners: `src/lib/telegram.ts`.
- Customer emails via Resend: `src/lib/email.ts`. Its header documents each email kind and its trigger. It needs `RESEND_API_KEY`. The unique key on `order_notifications (order_id, channel, kind)` means each email sends at most once per order. Sending must never block saving an order.

**Menu & pricing:** `src/lib/menu.ts` is the source of truth in code (`MENU_ITEMS`, dessert options for Bilao packages); `montejos_menu.md` is the human-readable menu. Delivery fees: `src/lib/delivery-zones.ts` / `service-areas.ts`. Order item names encode choices inline, e.g. `"P4 Package (Bilao) [Dessert: Fruit Salad]"`.

**DB types:** `src/lib/database.types.ts` (hand-maintained; no Supabase CLI or migrations in the repo).
