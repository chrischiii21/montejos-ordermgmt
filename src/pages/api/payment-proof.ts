import type { APIRoute } from 'astro';
import { randomUUID } from 'node:crypto';
import { isDashboardSession, serviceClient } from '../../lib/family-link';
import { looksLikeOrderLink, canUseOrderLink, isAwaitingCustomer, isValidOrderKey } from '../../lib/order-access';
import { sendTelegramMessage, sendTelegramPhoto } from '../../lib/telegram';
import { confirmationSlip, slipCaption } from '../../lib/order-slip';
import { markOrdersChanged } from '../../lib/reminders.js';
import { syncOrderToGoogle } from '../../lib/google-calendar';
import {
	PROOF_BUCKET, MAX_PROOF_BYTES, REUPLOAD_COOLDOWN_S,
	detectImageType, cleanAmount, removeProofFile
} from '../../lib/payment-proof';

// Payment proof (see src/lib/payment-proof.ts):
//   POST   multipart { id, t, k, amount, file }  customer's order link (k: order key, see getOrderKey): upload / replace the screenshot.
//                                              Telegram: the screenshot, then the confirmation slip (first
//                                              upload only; the details submit itself sends no alert)
//   GET    ?id=…                               dashboard: short-lived URL to view the screenshot
//   PUT    { id, amount }                      dashboard: confirm, sets downpayment and balance (no Telegram)
//   DELETE { id }                              dashboard: "not received", clears it so the customer can upload again

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const ORDER_FIELDS = 'id, customer, facebook_name, delivery_date_time, status, total, downpayment, balance, payment_proof_path, payment_proof_amount, payment_proof_at, payment_confirmed_at';

function esc(text: unknown): string {
	return String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
const peso = (n: number) => `₱${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
const shortId = (id: string) => id.replace('ORD-', '');

// ── Customer upload ──────────────────────────────────────────
export const POST: APIRoute = async ({ request }) => {
	const length = Number(request.headers.get('content-length') || 0);
	if (length > MAX_PROOF_BYTES + 64 * 1024) return json({ error: 'The picture is too large. Please send a screenshot under 4 MB.' }, 413);

	const form = await request.formData().catch(() => null);
	if (!form) return json({ error: 'Invalid upload.' }, 400);
	const id = String(form.get('id') ?? '');
	const t = String(form.get('t') ?? '');
	if (!id || !looksLikeOrderLink(id, t)) return json({ error: 'Unauthorized' }, 401);

	const db = serviceClient();
	if (!db) return json({ error: 'Missing Supabase service env vars' }, 500);
	const { data: order, error: loadErr } = await db.from('orders').select('*, order_items(*)').eq('id', id).maybeSingle();
	if (loadErr) return json({ error: 'Could not load your order. Please try again.' }, 500);
	if (!order) return json({ error: 'Order not found.' }, 404);
	if (!canUseOrderLink(id, t, order)) return json({ error: 'This link has expired. Please ask us for a new link.' }, 401);
	if (isAwaitingCustomer(order)) return json({ error: 'Please submit your order details first.' }, 400);
	if (!isValidOrderKey(id, form.get('k'))) return json({ error: 'Please reopen your order link and confirm your mobile number first.' }, 401);
	if (order.status === 'Completed' || order.status === 'Cancelled') return json({ error: 'This order is already closed.' }, 400);
	if (order.payment_confirmed_at) return json({ error: 'Your payment is already confirmed.' }, 400);
	const last = Date.parse(order.payment_proof_at ?? '');
	if (Number.isFinite(last) && Date.now() - last < REUPLOAD_COOLDOWN_S * 1000) {
		return json({ error: 'Your screenshot was just sent. Please wait a minute before sending another.' }, 429);
	}

	const total = num(order.total);
	const amount = cleanAmount(form.get('amount'), total);
	if (amount === null) {
		return json({ error: total > 0 ? `Please enter the amount you sent (up to ${peso(total)}).` : 'Please enter the amount you sent.' }, 400);
	}

	const file = form.get('file');
	if (!(file instanceof File) || file.size === 0) return json({ error: 'Please choose your payment screenshot.' }, 400);
	if (file.size > MAX_PROOF_BYTES) return json({ error: 'The picture is too large. Please send a screenshot under 4 MB.' }, 413);
	const bytes = new Uint8Array(await file.arrayBuffer());
	const type = detectImageType(bytes);
	if (!type) return json({ error: 'Please upload a screenshot image (JPG, PNG or WebP).' }, 400);

	const path = `${id}/${randomUUID()}.${type.ext}`;
	const { error: upErr } = await db.storage.from(PROOF_BUCKET).upload(path, bytes, { contentType: type.mime, upsert: false });
	if (upErr) {
		console.error('[payment-proof] upload failed:', upErr.message);
		return json({ error: 'Could not upload your screenshot. Please try again.' }, 500);
	}

	const uploadedAt = new Date().toISOString();
	const { error: updErr } = await db.from('orders').update({
		payment_proof_path: path,
		payment_proof_amount: amount,
		payment_proof_at: uploadedAt
	}).eq('id', id);
	if (updErr) {
		console.error('[payment-proof] order update failed:', updErr.message);
		await removeProofFile(db, path);
		return json({ error: 'Could not save your payment. Please try again.' }, 500);
	}
	const replaced = !!order.payment_proof_path;
	await removeProofFile(db, order.payment_proof_path); // one screenshot per order

	// One Telegram message per order: the screenshot with the confirmation slip as its caption
	// (shortened to fit if needed, see slipCaption). A replacement screenshot, or one for an order with
	// the downpayment turned off (its slip went out at submit, update-order.ts), gets a short caption.
	const fb = order.facebook_name ? ` (FB: ${esc(order.facebook_name)})` : '';
	const withSlip = !replaced && order.downpayment_required !== false;
	const slip = withSlip ? slipCaption(order, amount) : null;
	const caption = slip ?? (replaced
		? `🔁 <b>NEW PAYMENT SCREENSHOT · Order #${esc(shortId(id))}</b>\n👤 ${esc(order.customer)}${fb}\n💳 Customer says they sent: <b>${peso(amount)}</b>\n\nThis replaces their earlier screenshot.`
		: `💸 <b>Payment screenshot · Order #${esc(shortId(id))}</b>\n👤 ${esc(order.customer)}${fb}\n💳 Customer says they sent: <b>${peso(amount)}</b>`);
	const photoSent = await sendTelegramPhoto(bytes, type.mime, caption);
	if (withSlip) {
		if (slip && photoSent) await markOrdersChanged(db); // what sendTelegramMessage does for the daily reminder
		// Slip too long for a caption, or the photo failed: send the full slip as text so the order isn't missed.
		else await sendTelegramMessage(confirmationSlip(order, amount));
	}

	return json({ ok: true, payment: { amount, at: uploadedAt, confirmedAt: null } });
};

// ── Dashboard ───────────────────────────────────────────────
function dashboardDb(cookies: Parameters<APIRoute>[0]['cookies']) {
	if (!isDashboardSession(cookies.get('dashboard_token')?.value)) return { error: json({ error: 'Unauthorized' }, 401) };
	const db = serviceClient();
	if (!db) return { error: json({ error: 'Missing Supabase service env vars' }, 500) };
	return { db };
}

export const GET: APIRoute = async ({ url, cookies }) => {
	const { db, error } = dashboardDb(cookies);
	if (!db) return error;
	const id = url.searchParams.get('id') || '';
	const { data: order } = await db.from('orders').select('payment_proof_path').eq('id', id).maybeSingle();
	if (!order?.payment_proof_path) return json({ error: 'No screenshot for this order (it may have been cleaned up).' }, 404);
	const { data, error: signErr } = await db.storage.from(PROOF_BUCKET).createSignedUrl(order.payment_proof_path, 300);
	if (signErr || !data?.signedUrl) return json({ error: 'Could not open the screenshot.' }, 500);
	return json({ url: data.signedUrl });
};

export const PUT: APIRoute = async ({ request, cookies }) => {
	const { db, error } = dashboardDb(cookies);
	if (!db) return error;
	const body = await request.json().catch(() => null);
	const id = typeof body?.id === 'string' ? body.id : '';
	const { data: order } = await db.from('orders').select(ORDER_FIELDS).eq('id', id).maybeSingle();
	if (!order) return json({ error: 'Order not found.' }, 404);

	const total = num(order.total);
	const amount = cleanAmount(body?.amount, total);
	if (amount === null) return json({ error: `Enter an amount above ₱0${total > 0 ? ` and up to ${peso(total)}` : ''}.` }, 400);
	const balance = Math.max(0, parseFloat((total - amount).toFixed(2)));
	const confirmedAt = new Date().toISOString();

	const { error: updErr } = await db.from('orders').update({
		downpayment: amount,
		balance,
		payment_confirmed_at: confirmedAt
	}).eq('id', id);
	if (updErr) return json({ error: updErr.message }, 500);

	await syncOrderToGoogle(db, id); // never throws
	return json({ ok: true, downpayment: amount, balance, confirmedAt });
};

export const DELETE: APIRoute = async ({ request, cookies }) => {
	const { db, error } = dashboardDb(cookies);
	if (!db) return error;
	const body = await request.json().catch(() => null);
	const id = typeof body?.id === 'string' ? body.id : '';
	const { data: order } = await db.from('orders').select(ORDER_FIELDS).eq('id', id).maybeSingle();
	if (!order) return json({ error: 'Order not found.' }, 404);
	if (order.payment_confirmed_at) return json({ error: 'This payment is already confirmed. Change the downpayment with Edit instead.' }, 400);

	const { error: updErr } = await db.from('orders').update({
		payment_proof_path: null,
		payment_proof_amount: null,
		payment_proof_at: null
	}).eq('id', id);
	if (updErr) return json({ error: updErr.message }, 500);
	await removeProofFile(db, order.payment_proof_path);
	return json({ ok: true });
};
