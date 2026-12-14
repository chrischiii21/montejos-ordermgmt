import type { APIRoute } from 'astro';
import { isDashboardSession } from '../../lib/family-link';
import { getBlockedDates, saveBlockedDates } from '../../lib/blocked-dates';

// GET:  the blocked days. Public (the customer order link greys them out), but the reasons
//       are only included for a dashboard session.
// POST: replace the whole list from the dashboard. Body: { dates: [{ date: 'YYYY-MM-DD', reason? }] }
//       (dashboard session only; /api is exempt from the middleware).

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const GET: APIRoute = async ({ cookies }) => {
	const dates = await getBlockedDates();
	const isShop = isDashboardSession(cookies.get('dashboard_token')?.value);
	return json({ dates: isShop ? dates : dates.map(d => ({ date: d.date })) });
};

export const POST: APIRoute = async ({ request, cookies }) => {
	if (!isDashboardSession(cookies.get('dashboard_token')?.value)) return json({ error: 'Unauthorized' }, 401);
	const body = await request.json().catch(() => null);
	if (!body || !Array.isArray(body.dates)) return json({ error: 'Bad request' }, 400);
	try {
		return json({ dates: await saveBlockedDates(body.dates) });
	} catch (err) {
		return json({ error: err instanceof Error ? err.message : String(err) }, 500);
	}
};
