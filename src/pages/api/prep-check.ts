import type { APIRoute } from 'astro';
import { isDashboardSession, serviceClient } from '../../lib/family-link';
import { CHECK_KEY_MAX } from '../../lib/prep-checklist';

// POST { id, key, done }: tick or untick one dish of an order in Live Kitchen. Dashboard only.
// Each dish is its own row, so two people ticking at once never overwrite each other.
const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const POST: APIRoute = async ({ request, cookies }) => {
	if (!isDashboardSession(cookies.get('dashboard_token')?.value)) return json({ error: 'Unauthorized' }, 401);
	const db = serviceClient();
	if (!db) return json({ error: 'Missing Supabase service env vars' }, 500);

	const body = await request.json().catch(() => null);
	const { id, key, done } = body ?? {};
	if (typeof id !== 'string' || !id || typeof key !== 'string' || !key || key.length > CHECK_KEY_MAX || typeof done !== 'boolean') {
		return json({ error: 'Invalid id, key or done' }, 400);
	}

	const table = db.from('order_prep_checks');
	const { error } = done
		? await table.upsert({ order_id: id, item_key: key }, { onConflict: 'order_id,item_key' })
		: await table.delete().eq('order_id', id).eq('item_key', key);
	if (error) {
		if (error.code === '42P01' || error.code === 'PGRST205') {
			return json({ error: 'The checklist is not set up yet. Run scripts/add-prep-checks.sql in Supabase.' }, 503);
		}
		if (error.code === '23503') return json({ error: 'This order no longer exists. Tap Refresh.' }, 404);
		console.error('prep-check error', error);
		return json({ error: 'Could not save. Please try again.' }, 500);
	}
	return json({ ok: true });
};
