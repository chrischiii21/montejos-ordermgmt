import type { APIRoute } from 'astro';
import { serviceClient } from '../../lib/family-link';
import { looksLikeOrderLink, canUseOrderLink, isAwaitingCustomer, isValidOrderKey, getOrderKey, firstName } from '../../lib/order-access';
import { contactLast4, tryUnlock } from '../../lib/order-unlock';

// The one order behind a customer's order link (src/pages/order.astro).
// Needs the link's server-made signature; old-style links only while the order awaits the customer.
//
//   GET  ?id=…&t=…[&k=…]       → { order } while the order awaits the customer, or once submitted
//                                 with the order key `k` (see getOrderKey). Submitted without the
//                                 key → { locked: true, first_name, can_unlock, status } and nothing else,
//                                 in case the link was sent to someone else too.
//   POST { id, t, digits }     → last 4 digits of the order's mobile number → { order, key }

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

async function loadLinkedOrder(id: string, t: string) {
	if (!id || !looksLikeOrderLink(id, t)) return { res: json({ error: 'invalid_link' }, 401) };
	const db = serviceClient();
	if (!db) return { res: json({ error: 'Missing Supabase service env vars' }, 500) };
	const { data, error } = await db.from('orders').select('*, order_items(*)').eq('id', id).maybeSingle();
	if (error) return { res: json({ error: 'load_failed' }, 500) };
	if (!data) return { res: json({ error: 'not_found' }, 404) };
	if (!canUseOrderLink(id, t, data)) return { res: json({ error: 'expired_link' }, 401) };
	return { db, order: data };
}

export const GET: APIRoute = async ({ url }) => {
	const id = url.searchParams.get('id') || '';
	const { res, order } = await loadLinkedOrder(id, url.searchParams.get('t') || '');
	if (res) return res;

	if (isAwaitingCustomer(order) || isValidOrderKey(id, url.searchParams.get('k'))) return json({ order });
	return json({
		locked: true,
		first_name: firstName(order.customer),
		can_unlock: contactLast4(order.contact) !== null,
		status: order.status
	});
};

export const POST: APIRoute = async ({ request }) => {
	const body = await request.json().catch(() => null);
	const id = typeof body?.id === 'string' ? body.id : '';
	const { res, db, order } = await loadLinkedOrder(id, typeof body?.t === 'string' ? body.t : '');
	if (res) return res;
	if (isAwaitingCustomer(order)) return json({ order });

	const result = await tryUnlock(db, id, order.contact, body?.digits);
	if (result.ok) return json({ order, key: getOrderKey(id) });
	if (result.reason === 'blocked') {
		return json({ error: `Too many wrong tries. Please try again in ${result.minutes} minutes, or message our Facebook page.` }, 429);
	}
	if (result.reason === 'no_contact') return json({ error: 'Please message our Facebook page for your receipt.' }, 400);
	return json({ error: `Those digits don't match the mobile number on this order. ${result.triesLeft} ${result.triesLeft === 1 ? 'try' : 'tries'} left.` }, 403);
};
