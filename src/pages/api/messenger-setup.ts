import type { APIRoute } from 'astro';
import { isDashboardSession } from '../../lib/family-link';
import { messengerConfigured, setupMessengerProfile, verifyToken } from '../../lib/messenger';

// One-time Messenger setup, run by an owner while logged in to the dashboard:
//   open https://order.montejoslechon.com/api/messenger-setup
// Adds the Page's "Get Started" button and greeting (needed when a customer opens the
// "Get my confirmation on Messenger" link without having chatted with the Page before),
// and reports which Messenger env vars are set. Safe to run again.

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body, null, 2), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const GET: APIRoute = async ({ cookies }) => {
	if (!isDashboardSession(cookies.get('dashboard_token')?.value)) return json({ error: 'Log in to the dashboard first.' }, 401);

	const env = {
		MESSENGER_PAGE_TOKEN: messengerConfigured(),
		MESSENGER_APP_SECRET: !!(import.meta.env.MESSENGER_APP_SECRET ?? process.env.MESSENGER_APP_SECRET),
		MESSENGER_VERIFY_TOKEN: !!verifyToken()
	};
	if (!env.MESSENGER_PAGE_TOKEN) return json({ ok: false, env, error: 'MESSENGER_PAGE_TOKEN is not set in Vercel.' }, 400);

	const profile = await setupMessengerProfile();
	return json({ ok: profile.ok, env, getStartedButton: profile.ok ? 'set' : profile.error });
};
