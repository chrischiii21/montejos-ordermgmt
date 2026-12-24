import type { APIRoute } from 'astro';
import { isDashboardSession, serviceClient } from '../../lib/family-link';
import { isManualDay } from '../../lib/manual-days';
import { getOrderSignature } from '../../lib/order-access';
import { PROOF_BUCKET } from '../../lib/payment-proof';

// Dashboard-only order access. The browser never talks to Supabase directly: the tables are
// locked with RLS, and only this server (service-role key) can read or write them.
//   GET                    → every order with its items, plus `link_t` (the customer link signature)
//                            and `prep_checks` (dishes ticked in Live Kitchen, open orders only)
//   PATCH { id, status }   → change an order's status (the dashboard's schedule-based auto-update)
//   DELETE                 → Settings → "Clear ALL orders"

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const STATUSES = ['Pending', 'Preparing', 'Completed', 'Cancelled'];

function guard(cookies: Parameters<APIRoute>[0]['cookies']) {
	if (!isDashboardSession(cookies.get('dashboard_token')?.value)) return { error: json({ error: 'Unauthorized' }, 401) };
	const db = serviceClient();
	if (!db) return { error: json({ error: 'Missing Supabase service env vars' }, 500) };
	return { db };
}

export const GET: APIRoute = async ({ cookies }) => {
	const { db, error } = guard(cookies);
	if (!db) return error;
	const [{ data, error: dbErr }, { data: checks, error: checksErr }] = await Promise.all([
		db.from('orders').select('*, order_items(*)').order('created_at', { ascending: false }),
		db.from('order_prep_checks').select('order_id, item_key, orders!inner(status)').in('orders.status', ['Pending', 'Preparing']),
	]);
	if (dbErr) return json({ error: dbErr.message }, 500);
	// The orders still load without the ticks (e.g. before scripts/add-prep-checks.sql is run).
	if (checksErr) console.error('Could not load the kitchen checklist:', checksErr.message);
	const checked = new Map<string, string[]>();
	for (const c of checks ?? []) checked.set(c.order_id, [...(checked.get(c.order_id) ?? []), c.item_key]);
	return json({ orders: (data ?? []).map((o: any) => ({ ...o, link_t: getOrderSignature(o.id), prep_checks: checked.get(o.id) ?? [] })) });
};

export const PATCH: APIRoute = async ({ request, cookies }) => {
	const { db, error } = guard(cookies);
	if (!db) return error;
	const body = await request.json().catch(() => null);
	const id = typeof body?.id === 'string' ? body.id : '';
	const status = typeof body?.status === 'string' ? body.status : '';
	if (!id || !STATUSES.includes(status)) return json({ error: 'Invalid id or status' }, 400);
	// Dec 24 / 31 orders are never completed by the clock (also stops a dashboard tab opened before this rule).
	if (status === 'Completed') {
		const { data: order } = await db.from('orders').select('delivery_date_time').eq('id', id).maybeSingle();
		if (isManualDay(order?.delivery_date_time)) return json({ error: 'Orders for this day are completed by hand' }, 409);
	}
	const { error: dbErr } = await db.from('orders').update({ status }).eq('id', id);
	if (dbErr) return json({ error: dbErr.message }, 500);
	return json({ ok: true });
};

export const DELETE: APIRoute = async ({ cookies }) => {
	const { db, error } = guard(cookies);
	if (!db) return error;
	// Payment screenshots first, while the orders still say where they are.
	const { data: proofs } = await db.from('orders').select('payment_proof_path').not('payment_proof_path', 'is', null);
	const paths = (proofs ?? []).map((o: any) => o.payment_proof_path);
	if (paths.length) {
		const { error: rmErr } = await db.storage.from(PROOF_BUCKET).remove(paths);
		if (rmErr) console.error('Could not remove payment screenshots:', rmErr.message);
	}
	const { error: itemsErr } = await db.from('order_items').delete().neq('order_id', '');
	if (itemsErr) return json({ error: itemsErr.message }, 500);
	const { error: dbErr } = await db.from('orders').delete().neq('id', '');
	if (dbErr) return json({ error: dbErr.message }, 500);
	return json({ ok: true });
};
