import type { APIRoute } from 'astro';
import { isValidFamilyKey, serviceClient } from '../../../lib/family-link';

// Orders for the read-only family calendar page (/family/<key>), behind the same secret key.
export const GET: APIRoute = async ({ params }) => {
	if (!(await isValidFamilyKey(params.key))) return new Response('Not found', { status: 404 });
	const db = serviceClient();
	if (!db) return new Response('Server is missing Supabase settings', { status: 503 });
	const { data, error } = await db
		.from('orders')
		.select('id, customer, facebook_name, address, contact, customer_note, delivery_date_time, fulfillment_type, status, total, downpayment, balance, order_items(name, quantity, price, custom_inclusions)')
		.not('status', 'eq', 'Cancelled')
		.not('delivery_date_time', 'is', null)
		.order('delivery_date_time', { ascending: true })
		.order('id', { ascending: true });
	if (error) return new Response(JSON.stringify({ error: 'Could not load orders' }), { status: 503 });
	return new Response(JSON.stringify({ orders: data ?? [] }), {
		headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' }
	});
};
