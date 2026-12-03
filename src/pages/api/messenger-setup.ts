import type { APIRoute } from 'astro';
import { isDashboardSession } from '../../lib/family-link';
import { messengerConfigured, setupMessengerProfile, subscribePage, tokenPage, verifyToken } from '../../lib/messenger';

// One-time Messenger setup, run by an owner while logged in to the dashboard:
//   open https://order.montejoslechon.com/api/messenger-setup
// - checks which Messenger env vars are set and which Page the token belongs to
// - subscribes the Page to the webhook events (Meta's "Add subscriptions" next to the Page);
//   without this Facebook sends nothing, even with a verified webhook
// - adds the Page's "Get Started" button and greeting (for the fallback m.me link)
// Safe to run again.

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body, null, 2), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const GET: APIRoute = async ({ cookies }) => {
	if (!isDashboardSession(cookies.get('dashboard_token')?.value)) {
		return json({ error: 'Log in to the dashboard first, on this same address (order.montejoslechon.com/login).' }, 401);
	}

	const env = {
		MESSENGER_PAGE_TOKEN: messengerConfigured(),
		MESSENGER_APP_SECRET: !!(import.meta.env.MESSENGER_APP_SECRET ?? process.env.MESSENGER_APP_SECRET),
		MESSENGER_VERIFY_TOKEN: !!verifyToken()
	};
	if (!env.MESSENGER_PAGE_TOKEN) return json({ ok: false, env, error: 'MESSENGER_PAGE_TOKEN is not set in Vercel.' }, 400);

	const page = await tokenPage();
	const subscription = await subscribePage();
	const profile = await setupMessengerProfile();

	return json({
		ok: subscription.ok && profile.ok && env.MESSENGER_APP_SECRET && env.MESSENGER_VERIFY_TOKEN,
		env,
		page: page.error ? `token error: ${page.error}` : `${page.name} (${page.id})`,
		pageSubscribedTo: subscription.fields ?? `error: ${subscription.error}`,
		getStartedButton: profile.ok ? 'set' : profile.error
	});
};
