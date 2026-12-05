import type { APIRoute } from 'astro';
import { serviceClient } from '../../lib/family-link';
import { looksLikeOrderLink, canUseOrderLink } from '../../lib/order-access';

// GET ?id=…&t=… → the one order behind a customer's order link (src/pages/order.astro).
// Needs the link's server-made signature; old-style links only while the order awaits the customer.

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const GET: APIRoute = async ({ url }) => {
	const id = url.searchParams.get('id') || '';
	const t = url.searchParams.get('t') || '';
	if (!id || !looksLikeOrderLink(id, t)) return json({ error: 'invalid_link' }, 401);

	const db = serviceClient();
	if (!db) return json({ error: 'Missing Supabase service env vars' }, 500);
	const { data, error } = await db.from('orders').select('*, order_items(*)').eq('id', id).maybeSingle();
	if (error) return json({ error: 'load_failed' }, 500);
	if (!data) return json({ error: 'not_found' }, 404);
	if (!canUseOrderLink(id, t, data)) return json({ error: 'expired_link' }, 401);
	return json({ order: data });
};
