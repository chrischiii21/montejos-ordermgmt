# Astro Starter Kit: Basics

```sh
bun create astro@latest -- --template basics
```

> 🧑‍🚀 **Seasoned astronaut?** Delete this file. Have fun!

## 🚀 Project Structure

Inside of your Astro project, you'll see the following folders and files:

```text
/
├── public/
│   └── favicon.svg
├── src
│   ├── assets
│   │   └── astro.svg
│   ├── components
│   │   └── Welcome.astro
│   ├── layouts
│   │   └── Layout.astro
│   └── pages
│       └── index.astro
└── package.json
```

To learn more about the folder structure of an Astro project, refer to [our guide on project structure](https://docs.astro.build/en/basics/project-structure/).

## 🧞 Commands

All commands are run from the root of the project, from a terminal:

| Command                   | Action                                           |
| :------------------------ | :----------------------------------------------- |
| `bun install`             | Installs dependencies                            |
| `bun dev`             | Starts local dev server at `localhost:4321`      |
| `bun build`           | Build your production site to `./dist/`          |
| `bun preview`         | Preview your build locally, before deploying     |
| `bun astro ...`       | Run CLI commands like `astro add`, `astro check` |
| `bun astro -- --help` | Get help using the Astro CLI                     |

## 👀 Want to learn more?

Feel free to check [our documentation](https://docs.astro.build) or jump into our [Discord server](https://astro.build/chat).

## Deployment (Vercel)

The app is deployed on Vercel with the `@astrojs/vercel` adapter (`astro.config.mjs`). Pushing to `main` deploys automatically.

### Environment variables

Set these in Vercel → Project → Settings → Environment Variables (tick **Production**), then redeploy. Never commit them.

| Variable | Used for |
|---|---|
| `PUBLIC_SUPABASE_URL` | Supabase project address (used by the server; the browser never talks to Supabase) |
| `SUPABASE_SERVICE_ROLE_KEY` | All database reads and writes (`src/pages/api/*`), settings, drafts, visit log |
| `ORDER_LINK_SECRET` | Optional. Signs customer order/receipt links; defaults to the service-role key. Changing it (or the service-role key, when unset) invalidates links already sent |
| `DASHBOARD_PASSWORD` | Dashboard login (required: there is no default password) |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Telegram alerts and reminders (group chat IDs start with `-`) |
| `CRON_SECRET` | Optional: protects the scheduled routes; Vercel cron sends it automatically |
| `RESEND_API_KEY` | Customer emails (confirmation, cancelled, reminder, thank-you); see `src/lib/email.ts` |
| `EMAIL_FROM`, `EMAIL_REPLY_TO`, `PUBLIC_SITE_URL` | Optional: email sender (default `Montejo's Lechon <orders@montejoslechon.com>`), reply-to address, and site URL used in email links (default `https://order.montejoslechon.com`) |
| `GROQ_API_KEY` (+ optional `GROQ_MODEL`) | AI delivery-fee suggestions in Settings |
| `FAMILY_LINK_KEY` | Optional: fixed family calendar link key |
| `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_CALENDAR_ID` | Optional: live Google Calendar for family (whole service-account .json key + calendar ID; setup steps in `src/lib/google-calendar.ts`) |

Settings → **Telegram Alerts** on the live site shows which of the Telegram/Supabase settings the server can see and can send a test message.

### Scheduled jobs

`vercel.json` runs these daily (on the Hobby plan a cron may run any time within its hour):

| Route | UTC | PH time | What it does |
|---|---|---|---|
| `/api/daily-reminder` | 18:00 | 2:00 AM | Telegram list of today's orders, only if an order changed after 6 PM |
| `/api/no-orders-reminder` | 21:00 | 5:00 AM | Telegram "no orders today", only on days with none |
| `/api/tomorrow-reminder` | 10:00 | 6:00 PM | Telegram list of tomorrow's orders, skipped when there are none |
| `/api/customer-emails` | 10:00 | 6:00 PM | Customer reminder and thank-you emails |
| `/api/google-calendar-sync` | 16:00 | 12:00 AM | Re-syncs the family Google Calendar to fix missed updates |
| `/api/payment-proof-cleanup` | 19:00 | 3:00 AM | Deletes customers' payment screenshots 30 days after the order date |

### Local development

```bash
npm install
npm run dev        # http://localhost:4321
npm run build      # same build Vercel runs
```


