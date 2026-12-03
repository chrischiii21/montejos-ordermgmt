import type { APIRoute } from 'astro';
import { serviceClient } from '../../lib/family-link';
import { runCustomerEmails } from '../../lib/email';

// Vercel cron (vercel.json): 10:00 UTC = 6:00 PM Philippine time.
// Emails customers who gave an email: tomorrow's reminder, and a thank-you once the order's
// date & time has passed. See src/lib/email.ts. Each email goes out once per order.
export const GET: APIRoute = async ({ request }) => {
	const secret = process.env.CRON_SECRET || import.meta.env.CRON_SECRET;
	if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) {
		return json({ error: 'Unauthorized' }, 401);
	}
	const db = serviceClient();
	if (!db) return json({ error: 'Missing Supabase service env vars' }, 500);
	try {
		const result = await runCustomerEmails(db);
		console.log('[customer-emails]', result);
		return json({ ok: true, ...result });
	} catch (err) {
		console.error('[customer-emails] failed:', err);
		return json({ error: err instanceof Error ? err.message : String(err) }, 500);
	}
};

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
